/**
 * Zona de privacidade: até 3 círculos (centro e raio) em que o percurso não aparece. Vale em tudo o que o painel mostra
 * ou entrega com posição (percurso, posição ao vivo, exportações); os pontos de dentro perdem a posição e o traço é
 * cortado na borda, então a viagem parece começar e terminar fora da zona. Km e litros não mudam: vêm da velocidade.
 * O banco guarda tudo como chegou: a zona vale na leitura, e mudar ou apagar uma zona vale também para o passado.
 */

export const MAX_ZONES = 3;
export const MIN_RADIUS_M = 100;
export const MAX_RADIUS_M = 2000;

const EARTH_M = 6371008.8;
const rad = Math.PI / 180;

export const zoneSchema = {
  type: 'object',
  required: ['name', 'lat', 'lon', 'radiusM'],
  additionalProperties: false,
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 40, pattern: '^[^<>\\u0000-\\u001f]*$' },
    lat: { type: 'number', minimum: -90, maximum: 90 },
    lon: { type: 'number', minimum: -180, maximum: 180 },
    radiusM: { type: 'integer', minimum: MIN_RADIUS_M, maximum: MAX_RADIUS_M },
  },
};

export const zonesSchema = { type: 'array', maxItems: MAX_ZONES, items: zoneSchema };

/** Distância em metros entre dois pontos (haversine). */
export function distanceM(lat1, lon1, lat2, lon2) {
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Só as zonas válidas, com os números arredondados (o que vem do banco ou da pessoa). */
export function normalizeZones(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((z) => z && Number.isFinite(z.lat) && Number.isFinite(z.lon) && Math.abs(z.lat) <= 90 && Math.abs(z.lon) <= 180
    && Number.isFinite(z.radiusM) && z.radiusM >= MIN_RADIUS_M && z.radiusM <= MAX_RADIUS_M)
    .slice(0, MAX_ZONES)
    .map((z) => ({
      name: String(z.name ?? '').trim().slice(0, 40) || 'Zona',
      lat: Math.round(z.lat * 1e6) / 1e6,
      lon: Math.round(z.lon * 1e6) / 1e6,
      radiusM: Math.round(z.radiusM),
    }));
}

/** A posição está dentro de alguma zona? Sem posição, não está. */
export function insideZones(lat, lon, zones) {
  if (!zones?.length || !Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  return zones.some((z) => distanceM(lat, lon, z.lat, z.lon) <= z.radiusM);
}

/**
 * O trecho reto entre dois pontos de fora corta alguma zona? Sem isso, um percurso simplificado (poucos pontos) ou
 * com pontos tirados desenharia a reta por dentro dela. Projeção plana local: os trechos são curtos.
 */
export function segmentCrossesZones(a, b, zones) {
  if (!zones?.length) return false;
  return zones.some((z) => {
    const k = Math.cos(z.lat * rad) * rad * EARTH_M;
    const ax = (a.lon - z.lon) * k;
    const ay = (a.lat - z.lat) * rad * EARTH_M;
    const bx = (b.lon - z.lon) * k;
    const by = (b.lat - z.lat) * rad * EARTH_M;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    return Math.hypot(ax + t * dx, ay + t * dy) <= z.radiusM;
  });
}

/**
 * Tira do percurso os pontos dentro das zonas. [lat]/[lon] leem a posição de cada item. O primeiro ponto depois de um
 * corte (pontos tirados, ou reta que passaria por dentro de uma zona) recebe `breakBefore: true`: o desenho não liga
 * os dois lados da zona.
 */
export function clipRoute(rows, zones, lat = (r) => r.lat, lon = (r) => r.lon) {
  if (!zones?.length) return rows;
  const out = [];
  let cut = false;
  for (const r of rows) {
    if (insideZones(lat(r), lon(r), zones)) {
      cut = true;
      continue;
    }
    const prev = out[out.length - 1];
    const crosses = prev && segmentCrossesZones({ lat: lat(prev), lon: lon(prev) }, { lat: lat(r), lon: lon(r) }, zones);
    out.push(prev && (cut || crosses) ? { ...r, breakBefore: true } : r);
    cut = false;
  }
  return out;
}

/**
 * Como [clipRoute], mas mantendo todas as leituras (exportações): as de dentro das zonas ficam sem `lat`/`lon` (null) e
 * a primeira com posição depois de um corte recebe `breakBefore: true` (o GPX começa outro trecho).
 */
export function maskPositions(items, zones) {
  if (!zones?.length) return items;
  let prev = null;
  let cut = false;
  return items.map((s) => {
    if (!Number.isFinite(s.lat) || !Number.isFinite(s.lon)) return s;
    if (insideZones(s.lat, s.lon, zones)) {
      cut = true;
      return { ...s, lat: null, lon: null };
    }
    const brk = prev && (cut || segmentCrossesZones(prev, s, zones));
    prev = s;
    cut = false;
    return brk ? { ...s, breakBefore: true } : s;
  });
}

/** Pernas encaixadas nas ruas: corta as coordenadas de dentro das zonas, partindo a perna em pedaços. */
export function clipLegs(legs, zones) {
  if (!zones?.length || !Array.isArray(legs)) return legs;
  const out = [];
  for (const leg of legs) {
    let run = [];
    const flush = () => {
      if (run.length >= 2) out.push({ ...leg, coords: run });
      run = [];
    };
    for (const c of leg.coords) {
      const inside = insideZones(c[1], c[0], zones);
      const prev = run[run.length - 1];
      if (inside || (prev && segmentCrossesZones({ lat: prev[1], lon: prev[0] }, { lat: c[1], lon: c[0] }, zones))) flush();
      if (!inside) run.push(c);
    }
    flush();
  }
  return out;
}

/** Zonas da conta dona do veículo (quem vê o veículo vê com as zonas do dono). */
export async function loadZones(pool, ownerId) {
  const { rows } = await pool.query('SELECT privacy_zones FROM users WHERE id = $1', [ownerId]);
  return normalizeZones(rows[0]?.privacy_zones);
}
