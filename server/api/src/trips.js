import { tripDriving } from './driving.js';
import { OIL_RULES } from './oil-life.js';

// Viagens: as contas a partir das amostras (as mesmas da aba Viagens) e o resumo guardado em `trips`, que fica
// depois que a limpeza apaga as amostras.

/** Pontos guardados por viagem, no máximo. */
export const TRIP_ROUTE_MAX = 300;
/** Tolerância inicial da simplificação, em metros (sobe até caber em TRIP_ROUTE_MAX). */
const TOLERANCE_M = 8;

// Limites da vida do óleo, números do JSON (validados em oil-life.js antes de entrar no SQL)
const ON_RPM = Number(OIL_RULES.engineOnRpm);
const IDLE_KMH = Number(OIL_RULES.idleMaxKmh);
const COLD_C = Number(OIL_RULES.coldBelowC);
const HIGH_RPM = Number(OIL_RULES.highRpm);

/** Contas de cada viagem a partir das amostras; `scope` filtra quais viagens (SQL com $1 = aparelho). */
export const TRIP_AGGREGATE = (scope) => `
  WITH s AS (
    SELECT trip_id, ts, (metrics->>'speed')::float AS speed, (metrics->>'derived.fuelLph')::float AS lph,
           -- Distância: a velocidade do carro na fonte que o app usa (escuta CAN, senão a central) vezes o fator que o
           -- app aprendeu pelo GPS para ela; crua, fica ~4 % abaixo da real e o km/l sai baixo (31/12: 370,9 × 388 km)
           coalesce((metrics->>'can_speed')::float, (metrics->>'speed')::float)
             * coalesce((metrics->>'derived.speedFactor')::float, 1) AS dist_speed,
           (metrics->>'coolant_temp')::float AS coolant,
           coalesce((metrics->>'rpm')::float, (metrics->>'can_rpm')::float) AS rpm,
           coalesce((metrics->>'coolant_temp')::float, (metrics->>'can_coolant_temp')::float) AS water,
           extract(epoch FROM ts - lag(ts) OVER (PARTITION BY trip_id ORDER BY ts)) AS dt
      FROM telemetry_samples WHERE device_id = $1 AND trip_id IS NOT NULL AND (${scope})),
  e AS (SELECT *, dt <= 30 AND rpm > ${ON_RPM} AS on_ FROM s)
  SELECT trip_id, min(ts) AS started, max(ts) AS ended, max(speed) AS max_speed, max(coolant) AS max_coolant,
         count(*)::int AS samples,
         sum(CASE WHEN dt <= 30 THEN coalesce(dist_speed, 0) * dt / 3600 END) AS km,
         sum(CASE WHEN dt <= 30 THEN coalesce(lph, 0) * dt / 3600 END) AS liters,
         -- Vida do óleo (src/oil-life.js): segundos com o motor ligado, em marcha lenta, frio e em rotação alta.
         -- Sem rotação nas amostras, NULL: a viagem conta só pelos km.
         sum(CASE WHEN on_ THEN dt END) AS engine_s,
         sum(CASE WHEN on_ THEN CASE WHEN speed < ${IDLE_KMH} THEN dt ELSE 0 END END) AS idle_s,
         sum(CASE WHEN on_ THEN CASE WHEN water < ${COLD_C} THEN dt ELSE 0 END END) AS cold_s,
         sum(CASE WHEN on_ THEN CASE WHEN rpm >= ${HIGH_RPM} THEN dt ELSE 0 END END) AS high_rpm_s
    FROM e GROUP BY trip_id`;

/**
 * Leituras de uma viagem para os arquivos exportados pelo painel (CSV, GPX, VBO e KML): todas as exportações passam
 * por aqui, então um filtro de posição (como uma zona de privacidade) entra num lugar só. Viagem longa é resumida em
 * até `max` leituras, sempre com a primeira e a última. Sem `withPosition`, as posições nem saem do banco. Devolve
 * `{ total, step, rows }`; `total` 0 quando a viagem não tem leituras.
 */
export async function tripExportPoints(pool, deviceId, tripId, { withPosition, max }) {
  const { rows: [{ total }] } = await pool.query(
    'SELECT count(*)::int AS total FROM telemetry_samples WHERE device_id = $1 AND trip_id = $2::bigint',
    [deviceId, tripId],
  );
  if (!total) return { total: 0, step: 1, rows: [] };
  const step = Math.max(1, Math.ceil(total / max));
  const position = withPosition ? 'latitude, longitude' : 'NULL::float AS latitude, NULL::float AS longitude';
  const { rows } = await pool.query(
    `SELECT ts, metrics, dtcs, gps_speed, gps_accuracy, latitude, longitude FROM (
       SELECT ts, metrics, coalesce(dtcs, '{}') AS dtcs, gps_speed, gps_accuracy, ${position},
              row_number() OVER (ORDER BY ts) AS n, count(*) OVER () AS c
         FROM telemetry_samples WHERE device_id = $1 AND trip_id = $2::bigint
     ) t WHERE n % $3 = 1 OR $3 = 1 OR n = c ORDER BY ts`,
    [deviceId, tripId, step],
  );
  return { total, step, rows };
}

/** Distância aproximada em metros entre dois pontos [lon, lat] (equiretangular; basta para trechos curtos). */
function project(points) {
  const lat0 = (points.reduce((a, p) => a + p[1], 0) / points.length) * Math.PI / 180;
  const k = 111_320;
  return points.map((p) => [p[0] * k * Math.cos(lat0), p[1] * k]);
}

function segDist(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Douglas-Peucker sem recursão: índices dos pontos mantidos (sempre o primeiro e o último). */
function keepIndices(xy, tol) {
  const keep = new Uint8Array(xy.length);
  keep[0] = 1;
  keep[xy.length - 1] = 1;
  const stack = [[0, xy.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop();
    let max = -1;
    let at = -1;
    for (let k = i + 1; k < j; k++) {
      const d = segDist(xy[k], xy[i], xy[j]);
      if (d > max) { max = d; at = k; }
    }
    if (at > 0 && max > tol) {
      keep[at] = 1;
      stack.push([i, at], [at, j]);
    }
  }
  return keep;
}

/**
 * Simplifica o percurso [[lon, lat, ...extras]] até caber em [max] pontos, guardando curvas e paradas.
 * Lacunas longas (o carro desligado no meio da viagem) não somem: o ponto antes e o depois da lacuna ficam.
 */
export function simplifyRoute(points, max = TRIP_ROUTE_MAX, gapS = 60) {
  if (points.length <= max) return points;
  const xy = project(points);
  let tol = TOLERANCE_M;
  for (let round = 0; round < 20; round++) {
    const keep = keepIndices(xy, tol);
    for (let k = 1; k < points.length; k++) {
      if (points[k][2] - points[k - 1][2] > gapS) { keep[k] = 1; keep[k - 1] = 1; }
    }
    const out = points.filter((_, k) => keep[k]);
    if (out.length <= max) return out;
    tol *= 1.6;
  }
  // Ainda grande (muitas lacunas): pega a cada N, com o primeiro e o último
  const step = Math.ceil(points.length / max);
  return points.filter((_, k) => k % step === 0 || k === points.length - 1);
}

const round = (v, d) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

/**
 * Miniatura do percurso para a lista de viagens: só o desenho, sem coordenadas. Recebe os pontos já sem as zonas de
 * privacidade ([{ lon, lat, breakBefore }]) e devolve trechos de pontos inteiros numa caixa de [size] × [size] (proporção
 * real, centrada, norte para cima), simplificados até [max] pontos no total. null com menos de 2 pontos ou sem
 * deslocamento (o carro parado).
 */
export function routeThumb(rows, size = 100, max = 48) {
  const pts = rows.filter((r) => Number.isFinite(r.lon) && Number.isFinite(r.lat));
  if (pts.length < 2) return null;
  const xy = project(pts.map((r) => [r.lon, r.lat]));
  const xs = xy.map((p) => p[0]);
  const ys = xy.map((p) => p[1]);
  const minX = Math.min(...xs); const maxX = Math.max(...xs);
  const minY = Math.min(...ys); const maxY = Math.max(...ys);
  const span = Math.max(maxX - minX, maxY - minY);
  if (span < 50) return null; // menos de 50 m: não há desenho
  const pad = size * 0.08;
  const k = (size - 2 * pad) / span;
  const offX = pad + ((size - 2 * pad) - (maxX - minX) * k) / 2;
  const offY = pad + ((size - 2 * pad) - (maxY - minY) * k) / 2;
  const scaled = xy.map((p) => [offX + (p[0] - minX) * k, size - (offY + (p[1] - minY) * k)]);
  // Trechos separados onde a zona cortou o percurso
  const parts = [];
  pts.forEach((r, i) => {
    if (i === 0 || r.breakBefore) parts.push([]);
    parts[parts.length - 1].push(scaled[i]);
  });
  let tol = 0.6;
  for (let round = 0; round < 12; round++) {
    const out = parts.map((part) => {
      if (part.length < 3) return part;
      const keep = keepIndices(part, tol);
      return part.filter((_, k2) => keep[k2]);
    });
    const total = out.reduce((a, part) => a + part.length, 0);
    if (total <= max || round === 11) {
      return out.filter((part) => part.length >= 2).map((part) => part.map(([x, y]) => [Math.round(x), Math.round(y)]));
    }
    tol *= 1.5;
  }
  return null;
}

/** Viagens por consulta ao resumir: todas de uma vez chegavam perto do limite de tempo do banco. */
export const TRIPS_BLOCK = 25;

/**
 * Fecha em `trips` as viagens com amostras nos últimos [days] dias (todas as amostras delas, não só as do período).
 * Viagem com menos amostras do que já foi guardado (limpeza parcial) não sobrescreve o resumo completo.
 * @return quantas viagens foram gravadas
 */
export async function rollupTrips(pool, days) {
  const { rows: devices } = await pool.query(
    `SELECT DISTINCT device_id FROM telemetry_samples
      WHERE trip_id IS NOT NULL AND ts >= now() - make_interval(days => $1)`,
    [days],
  );
  let saved = 0;
  for (const { device_id: deviceId } of devices) {
    const { rows: ids } = await pool.query(
      `SELECT DISTINCT trip_id FROM telemetry_samples
        WHERE device_id = $1 AND trip_id IS NOT NULL AND ts >= now() - make_interval(days => $2) ORDER BY trip_id`,
      [deviceId, days],
    );
    const trips = [];
    for (let i = 0; i < ids.length; i += TRIPS_BLOCK) {
      const block = ids.slice(i, i + TRIPS_BLOCK).map((r) => r.trip_id);
      const { rows } = await pool.query(TRIP_AGGREGATE('trip_id = ANY($2::bigint[])'), [deviceId, block]);
      trips.push(...rows);
    }
    const { rows: known } = await pool.query(
      'SELECT trip_id, samples, engine_s FROM trips WHERE device_id = $1 AND trip_id = ANY($2::bigint[])',
      [deviceId, trips.map((t) => t.trip_id)],
    );
    const before = new Map(known.map((k) => [String(k.trip_id), k]));
    for (const t of trips) {
      const had = before.get(String(t.trip_id));
      // Nada novo (ou limpeza parcial); a não ser que o resumo seja de antes dos contadores do motor e as amostras
      // ainda os tenham (viagens resumidas antes da migração 027)
      const fillEngine = had?.engine_s == null && t.engine_s != null;
      if (had !== undefined && had.samples >= t.samples && !fillEngine) continue;
      const { rows: pts } = await pool.query(
        `SELECT longitude AS lon, latitude AS lat, extract(epoch FROM ts)::bigint AS t,
                COALESCE((metrics->>'speed')::double precision, gps_speed) AS speed, (metrics->>'rpm')::double precision AS rpm
           FROM telemetry_samples
          WHERE device_id = $1 AND trip_id = $2 AND latitude IS NOT NULL AND longitude IS NOT NULL ORDER BY ts`,
        [deviceId, t.trip_id],
      );
      const route = simplifyRoute(pts.map((p) => [round(p.lon, 6), round(p.lat, 6), Number(p.t), round(p.speed, 1), round(p.rpm, 0)]));
      const { rows: [{ dtcs }] } = await pool.query(
        `SELECT coalesce(array_agg(DISTINCT code ORDER BY code), '{}') AS dtcs
           FROM telemetry_samples, unnest(dtcs) AS code WHERE device_id = $1 AND trip_id = $2`,
        [deviceId, t.trip_id],
      );
      // Nota de direção, eventos bruscos (com a posição) e corridas medidas, para depois da limpeza
      const driving = await tripDriving(pool, deviceId, t.trip_id);
      await pool.query(
        `INSERT INTO trips AS x (device_id, trip_id, started, ended, samples, km, liters, max_speed, max_coolant, dtcs, route, driving,
                                 engine_s, idle_s, cold_s, high_rpm_s, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, now())
         ON CONFLICT (device_id, trip_id) DO UPDATE SET
           started = EXCLUDED.started, ended = EXCLUDED.ended, samples = EXCLUDED.samples, km = EXCLUDED.km,
           liters = EXCLUDED.liters, max_speed = EXCLUDED.max_speed, max_coolant = EXCLUDED.max_coolant,
           dtcs = EXCLUDED.dtcs, route = EXCLUDED.route, driving = EXCLUDED.driving, engine_s = EXCLUDED.engine_s,
           idle_s = EXCLUDED.idle_s, cold_s = EXCLUDED.cold_s, high_rpm_s = EXCLUDED.high_rpm_s, updated_at = now()
         WHERE EXCLUDED.samples >= x.samples`,
        [deviceId, t.trip_id, t.started, t.ended, t.samples, t.km, t.liters, t.max_speed, t.max_coolant, dtcs,
          route.length ? JSON.stringify(route) : null, driving ? JSON.stringify(driving) : null,
          t.engine_s, t.idle_s, t.cold_s, t.high_rpm_s],
      );
      saved += 1;
    }
  }
  return saved;
}
