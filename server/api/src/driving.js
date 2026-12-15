// Direção da viagem: o que o app marca em algumas amostras (DrivingStyle.kt, SampleMarks):
// - event.type (1 frenagem, 2 aceleração, 3 curva, 4 impacto), event.g e event.kmh, só na amostra em que o evento
//   aconteceu (o impacto é uma pancada forte seguida de parada; não entra na nota);
// - perf.<faixa> (segundos) e perf.100-0.m (metros da frenagem), na amostra seguinte à corrida medida;
// - drive.* (nota de direção econômica e os descontos), a cada 30 s; vale a última da viagem.

/** Faixas das corridas, na ordem das telas (a mesma do app). */
export const RUN_BANDS = ['0-60', '0-100', '40-60', '60-80', '60-100', '80-120', '100-0'];
export const BRAKE_BAND = '100-0';
export const EVENT_TYPES = [1, 2, 3, 4];
/** Impacto: pancada forte no sensor com o carro andando, seguida de parada (possível batida). */
export const IMPACT_EVENT = 4;
const PERF_KEYS = RUN_BANDS.map((b) => `perf.${b}`);
const SCORE_KEYS = ['score', 'rpa', 'idlePct', 'highRpmPct', 'events', 'kmlDiffPct'];
const PENALTY_KEYS = ['rpa', 'idle', 'rpm', 'events', 'kml'];

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const time = (ts) => (ts instanceof Date ? ts.getTime() : new Date(ts).getTime());

/** Nota a partir das métricas de uma amostra (drive.*), ou null. */
export function scoreFrom(metrics) {
  const score = num(metrics?.['drive.score']);
  if (score === null) return null;
  const out = {};
  for (const k of SCORE_KEYS) out[k] = num(metrics[`drive.${k}`]);
  out.penalties = Object.fromEntries(PENALTY_KEYS.map((k) => [k, num(metrics[`drive.p.${k}`]) ?? 0]));
  return out;
}

/**
 * Eventos e corridas a partir das amostras marcadas, em ordem de tempo: [{ ts, metrics, latitude, longitude }].
 * Os eventos levam a posição da amostra (quem não pode ver a localização recebe sem ela: ver [withoutPositions]).
 */
export function marksFrom(rows) {
  const events = [];
  const runs = [];
  for (const r of rows) {
    const m = r.metrics ?? {};
    const type = num(m['event.type']);
    const g = num(m['event.g']);
    if (EVENT_TYPES.includes(type) && g !== null) {
      events.push({ t: time(r.ts), type, g, kmh: num(m['event.kmh']), lat: num(r.latitude), lon: num(r.longitude) });
    }
    for (const band of RUN_BANDS) {
      const s = num(m[`perf.${band}`]);
      if (s !== null && s > 0) runs.push({ t: time(r.ts), band, s, m: num(m[`perf.${band}.m`]) });
    }
  }
  return { events, runs };
}

export const withoutPositions = (driving) => (driving
  ? { ...driving, events: (driving.events ?? []).map(({ lat, lon, ...e }) => e) }
  : driving);

/** Nota, eventos e corridas de uma viagem pelas amostras (null se a viagem não tem nada disso). */
export async function tripDriving(pool, deviceId, tripId) {
  const { rows: [last] } = await pool.query(
    `SELECT metrics FROM telemetry_samples
      WHERE device_id = $1 AND trip_id = $2::bigint AND metrics ? 'drive.score' ORDER BY ts DESC LIMIT 1`,
    [deviceId, tripId],
  );
  const { rows } = await pool.query(
    `SELECT ts, metrics, latitude, longitude FROM telemetry_samples
      WHERE device_id = $1 AND trip_id = $2::bigint AND (metrics ? 'event.type' OR metrics ?| $3::text[]) ORDER BY ts`,
    [deviceId, tripId, PERF_KEYS],
  );
  const score = scoreFrom(last?.metrics);
  const { events, runs } = marksFrom(rows);
  return score || events.length || runs.length ? { score, events, runs } : null;
}

const better = (band, a, b) => {
  if (band === BRAKE_BAND && a.m !== null && b.m !== null) return a.m < b.m;
  return a.s < b.s;
};

/** Melhor e última corrida de cada faixa; a frenagem vale pela menor distância. */
export function bestRuns(runs) {
  return RUN_BANDS.map((band) => {
    const list = runs.filter((r) => r.band === band);
    if (!list.length) return { band, best: null, last: null, count: 0 };
    let best = list[0];
    let last = list[0];
    for (const r of list) {
      if (better(band, r, best)) best = r;
      if (r.t > last.t) last = r;
    }
    return { band, best, last, count: list.length };
  });
}

/**
 * Quadro Desempenho do veículo: as corridas das viagens ainda com amostras e, das outras, as guardadas em `trips`
 * (que ficam depois da limpeza). Cada corrida leva a viagem em que foi medida.
 */
export async function devicePerformance(pool, deviceId) {
  const { rows: fresh } = await pool.query(
    `SELECT trip_id, ts, metrics FROM telemetry_samples
      WHERE device_id = $1 AND trip_id IS NOT NULL AND metrics ?| $2::text[] ORDER BY ts`,
    [deviceId, PERF_KEYS],
  );
  const runs = [];
  for (const r of fresh) for (const run of marksFrom([r]).runs) runs.push({ ...run, tripId: Number(r.trip_id) });
  const { rows: kept } = await pool.query(
    `SELECT t.trip_id, t.driving->'runs' AS runs FROM trips t
      WHERE t.device_id = $1 AND jsonb_typeof(t.driving->'runs') = 'array' AND jsonb_array_length(t.driving->'runs') > 0
        AND NOT EXISTS (SELECT 1 FROM telemetry_samples x WHERE x.device_id = $1 AND x.trip_id = t.trip_id)`,
    [deviceId],
  );
  for (const k of kept) {
    for (const r of k.runs) {
      if (RUN_BANDS.includes(r?.band) && num(r.s) !== null) runs.push({ t: num(r.t) ?? 0, band: r.band, s: r.s, m: num(r.m), tripId: Number(k.trip_id) });
    }
  }
  return { bands: bestRuns(runs) };
}
