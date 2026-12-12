/*
 * Encaixe do percurso nas ruas (map matching) pelo OSRM do próprio servidor.
 *
 * Só para desenhar: os pontos gravados não mudam, e distância e consumo continuam vindo da velocidade.
 * Devolve "pernas": o caminho pelas ruas entre duas posições seguidas, com a velocidade e a hora da
 * posição de chegada (para colorir como o traço bruto). Trecho que o OSRM não consegue encaixar
 * (estacionamento, rua nova, sinal ruim) volta como linha reta entre as posições, marcado "raw".
 *
 * Perna pelas ruas muito mais longa do que o carro poderia ter andado também volta reta: parado ou
 * manobrando (na garagem, no estacionamento), o GPS oscila uns metros para trás e o OSRM, que não faz
 * meia-volta no meio da rua, dá a volta na quadra para "voltar" alguns metros.
 *
 * Posição longe da rua (garagem, dentro do lote, estacionamento) não é puxada para a rua: o trecho até
 * ela fica com o GPS cru, emendado no trecho encaixado.
 *
 * Posição estimada sem GPS (túnel, garagem; derived.positionEstimated = 1): o app segue pela velocidade e
 * pelo rumo, e a precisão dela (15 m + 5 % do que andou sem GPS) passa de MAX_ACCURACY_M depois de ~300 m.
 * Ela não sai pela precisão: tirá-la abriria um buraco justo no trecho que o app reconstruiu. Entra no
 * encaixe com o raio da própria precisão, até ESTIMATED_RADIUS_M, e a distância até a rua aceita para ela
 * é esse mesmo raio (não OFFROAD_M). O túnel e a garagem coberta costumam estar no mapa: perto da rua, o
 * ponto estimado é puxado para ela. Longe demais, o OSRM não acha rua e o trecho fica reto entre as
 * posições (como qualquer posição sem encaixe), ou seja, no traçado desenhado, sem inventar caminho.
 * O filtro de salto impossível continua valendo para ela.
 */

/** O OSRM aceita até --max-matching-size posições por pedido; o compose sobe com 500. */
const CHUNK = 100;
const PARALLEL = 4;
/** Precisão pior que isso não ajuda a achar a rua: fica de fora. */
const MAX_ACCURACY_M = 30;
/** Raio máximo de busca da rua para a posição estimada sem GPS (o OSRM aceita mais, mas erra de rua). */
const ESTIMATED_RADIUS_M = 50;
/** Salto mais rápido que isso entre duas posições é erro do GPS, não o carro. */
const MAX_JUMP_KMH = 250;
/** Perna plausível: até 3× a linha reta, ou 1,5× o que a velocidade permite (mínimo 10 km/h), mais 50 m de folga. */
const DETOUR_FACTOR = 3;
const SPEED_FACTOR = 1.5;
const MIN_KMH = 10;
const SLACK_M = 50;
/**
 * Fora da rua: o OSRM puxou a posição mais que isso. Andando, 99 % das posições ficam a até ~8 m da
 * rua; parado na garagem, de 15 a 30 m (viagens de 01 a 04/12).
 */
const OFFROAD_M = 12;

const rad = Math.PI / 180;
function meters(a, b) {
  const dx = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  const dy = (b.lat - a.lat) * rad;
  return Math.hypot(dx, dy) * 6371000;
}

/** Tira posições imprecisas e saltos impossíveis. */
export function cleanPoints(points) {
  const out = [];
  // Corte da zona de privacidade (breakBefore) num ponto descartado passa para o próximo que fica
  let pendingBreak = false;
  for (const p of points) {
    pendingBreak = pendingBreak || Boolean(p.breakBefore);
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon)) continue;
    if (!p.estimated && p.accuracy != null && p.accuracy > MAX_ACCURACY_M) continue;
    const prev = out[out.length - 1];
    if (prev) {
      const dt = (new Date(p.t) - new Date(prev.t)) / 1000;
      if (dt <= 0) continue;
      if ((meters(prev, p) / dt) * 3.6 > MAX_JUMP_KMH) continue;
    }
    out.push(pendingBreak && !p.breakBefore ? { ...p, breakBefore: true } : p);
    pendingBreak = false;
  }
  return out;
}

/**
 * Corta em trechos sem buraco de tempo e em pedaços de até CHUNK posições, repetindo a emenda. O corte da zona de
 * privacidade (breakBefore) também separa: o encaixe não pode atravessar a zona.
 */
export function splitRuns(points, gapMs) {
  const runs = [];
  let run = [];
  for (const p of points) {
    const prev = run[run.length - 1];
    if (prev && (p.breakBefore || new Date(p.t) - new Date(prev.t) > gapMs)) {
      runs.push(run);
      run = [];
    }
    run.push(p);
  }
  if (run.length) runs.push(run);
  const chunks = [];
  for (const r of runs) {
    if (r.length < 2) continue;
    for (let i = 0; i < r.length - 1; i += CHUNK - 1) chunks.push(r.slice(i, i + CHUNK));
  }
  return chunks.filter((c) => c.length >= 2);
}

/** A perna pelas ruas de [a] até [b] cabe no que o carro andou? (Sem a distância do OSRM, aceita.) */
export function plausibleLeg(a, b, routeM) {
  if (!Number.isFinite(routeM)) return true;
  const straight = meters(a, b);
  const dt = Math.max(0, (new Date(b.t) - new Date(a.t)) / 1000);
  const kmh = Math.max(MIN_KMH, a.speed ?? 0, b.speed ?? 0);
  return routeM <= Math.max(straight * DETOUR_FACTOR, (kmh / 3.6) * dt * SPEED_FACTOR) + SLACK_M;
}

const rawLegs = (chunk) => chunk.slice(1).map((p, i) => ({
  t: p.t, speed: p.speed ?? null, raw: true, coords: [[chunk[i].lon, chunk[i].lat], [p.lon, p.lat]],
}));

/**
 * Raio (m) mandado ao OSRM em `radiuses`. O OSRM trata o valor como o desvio-padrão do erro e procura a rua até 3 vezes
 * ele (mantenedor na lista osrm-talk, 06/2016; match.cpp): por isso vai a própria precisão do GPS, entre 5 e 25 m
 * (o dobro levava a busca a até 120 m e puxava para a rua paralela). A posição estimada (sem GPS) segue com a própria
 * precisão até ESTIMATED_RADIUS_M, que também é a distância até a rua aceita para ela.
 */
export function radiusFor(p) {
  if (p.estimated) return Math.min(ESTIMATED_RADIUS_M, Math.max(10, Math.round(p.accuracy ?? ESTIMATED_RADIUS_M)));
  return Math.min(25, Math.max(5, Math.round(p.accuracy ?? 10)));
}

const validCoord = (c) => Array.isArray(c) && c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1])
  && Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 90;

/** Converte a resposta do /match em pernas; o que não encaixou vira linha reta. */
export function legsFromMatch(chunk, body) {
  if (!body || body.code !== 'Ok' || !Array.isArray(body.matchings) || !Array.isArray(body.tracepoints)) return rawLegs(chunk);
  // Para cada encaixe, as posições na ordem do caminho.
  const byMatching = new Map();
  body.tracepoints.forEach((tp, i) => {
    if (!tp || !Number.isInteger(tp.matchings_index) || !Number.isInteger(tp.waypoint_index)) return;
    if (!byMatching.has(tp.matchings_index)) byMatching.set(tp.matchings_index, []);
    byMatching.get(tp.matchings_index)[tp.waypoint_index] = i;
  });
  // A posição estimada pode estar mais longe da rua sem ser garagem: vale o raio dela.
  const offroad = (i) => Number(body.tracepoints[i]?.distance) > (chunk[i]?.estimated ? Math.max(OFFROAD_M, radiusFor(chunk[i])) : OFFROAD_M);
  const legs = [];
  let lastMatched = null;
  const sorted = [...byMatching.keys()].sort((a, b) => a - b);
  for (const m of sorted) {
    const order = byMatching.get(m).filter((i) => i !== undefined);
    const matching = body.matchings[m];
    if (!matching || !Array.isArray(matching.legs)) continue;
    // Buraco entre um encaixe e o próximo (posições sem rua): liga em linha reta.
    if (lastMatched !== null && order.length) {
      legs.push(...rawLegs(chunk.slice(lastMatched, order[0] + 1)));
    }
    matching.legs.forEach((leg, j) => {
      const to = chunk[order[j + 1]];
      if (!to) return;
      const coords = (leg.steps || []).flatMap((s) => (s.geometry && Array.isArray(s.geometry.coordinates) ? s.geometry.coordinates : []))
        .filter(validCoord).map((c) => [c[0], c[1]]);
      if (coords.length < 2 || offroad(order[j]) || offroad(order[j + 1])) {
        legs.push(...rawLegs([chunk[order[j]], to]));
        return;
      }
      // Volta impossível: reta entre as pontas já encaixadas na rua (emenda com as pernas vizinhas)
      if (!plausibleLeg(chunk[order[j]], to, leg.distance)) {
        legs.push({ t: to.t, speed: to.speed ?? null, raw: true, coords: [coords[0], coords[coords.length - 1]] });
        return;
      }
      legs.push({ t: to.t, speed: to.speed ?? null, coords });
    });
    if (order.length) lastMatched = order[order.length - 1];
  }
  if (!legs.length) return rawLegs(chunk);
  if (lastMatched !== null && lastMatched < chunk.length - 1) legs.push(...rawLegs(chunk.slice(lastMatched)));
  return stitch(legs);
}

/**
 * Emenda as pernas: cada uma começa onde a anterior terminou. A perna encaixada acaba na posição
 * puxada para a rua e a reta seguinte começava na posição crua do GPS, deixando um vão no desenho.
 */
export function stitch(legs) {
  for (let i = 1; i < legs.length; i += 1) {
    const end = legs[i - 1].coords[legs[i - 1].coords.length - 1];
    const start = legs[i].coords[0];
    if (end[0] !== start[0] || end[1] !== start[1]) legs[i] = { ...legs[i], coords: [end, ...legs[i].coords] };
  }
  return legs;
}

/**
 * [url]: endereço do OSRM (vazio desliga). match() devolve as pernas, ou lança erro se o OSRM
 * não respondeu (o painel então mostra o traço bruto e avisa).
 */
export function createMatcher({ url, fetchImpl = fetch, timeoutMs = 5000 }) {
  const base = (url || '').replace(/\/+$/, '');
  async function matchChunk(chunk) {
    const coords = chunk.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
    const query = new URLSearchParams({
      timestamps: chunk.map((p) => Math.floor(new Date(p.t).getTime() / 1000)).join(';'),
      radiuses: chunk.map((p) => String(radiusFor(p))).join(';'),
      steps: 'true',
      geometries: 'geojson',
      overview: 'false',
      gaps: 'split',
      tidy: 'false',
    });
    const res = await fetchImpl(`${base}/match/v1/driving/${coords}?${query}`, { signal: AbortSignal.timeout(timeoutMs) });
    // 400 com NoMatch/NoSegment é resposta válida ("não achei rua"), não falha do serviço.
    if (!res.ok && res.status !== 400) throw new Error(`osrm ${res.status}`);
    return legsFromMatch(chunk, await res.json().catch(() => null));
  }
  return {
    enabled: Boolean(base),
    async match(points, gapMs) {
      const chunks = splitRuns(cleanPoints(points), gapMs);
      const out = new Array(chunks.length);
      let next = 0;
      async function worker() {
        while (next < chunks.length) {
          const i = next;
          next += 1;
          out[i] = await matchChunk(chunks[i]);
        }
      }
      await Promise.all(Array.from({ length: Math.min(PARALLEL, chunks.length) }, worker));
      // Pedaço que continua o anterior (mesma posição na emenda) também se emenda no desenho;
      // depois de um buraco de tempo, não.
      const legs = [];
      out.forEach((chunkLegs, i) => {
        if (i > 0 && chunks[i][0] === chunks[i - 1][chunks[i - 1].length - 1] && legs.length && chunkLegs.length) {
          [, chunkLegs[0]] = stitch([legs[legs.length - 1], chunkLegs[0]]);
        }
        legs.push(...chunkLegs);
      });
      return legs;
    },
  };
}
