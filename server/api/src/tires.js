// Pressão dos pneus (sensores TPMS de bico lidos pelo app). Mesmo formato do state.tires da tela Pneus (dash.js) e as
// mesmas regras (TireRules no app): o painel e o app dizem a mesma coisa. Nunca chega o endereço dos sensores.

export const TIRE_POS = ['FL', 'FR', 'RL', 'RR'];
const ATM_KPA = 101.325;
const REF_C = 20;
/** Leitura com mais de 15 min não entra no resumo do dia (o sensor parado manda a cada 4 a 7 min). */
export const TIRE_LOST_MS = 15 * 60_000;

const num = (min, max) => ({ type: ['number', 'null'], minimum: min, maximum: max });

/** Esquema estrito de state.tires no envio ao vivo. */
export const tiresSchema = {
  type: 'object',
  required: ['unit', 'targetKpa', 'wheels'],
  additionalProperties: false,
  properties: {
    unit: { enum: ['psi', 'bar', 'kpa'] },
    targetKpa: {
      type: 'object',
      required: ['front', 'rear'],
      additionalProperties: false,
      properties: { front: num(50, 600), rear: num(50, 600) },
    },
    wheels: {
      type: 'array',
      maxItems: 4,
      items: {
        type: 'object',
        required: ['pos'],
        additionalProperties: false,
        properties: {
          pos: { enum: TIRE_POS },
          kpa: num(-20, 1000),
          tempC: num(-40, 130),
          battV: num(0, 5),
          battPct: { type: ['integer', 'null'], minimum: 0, maximum: 100 },
          ageMs: { type: ['integer', 'null'], minimum: 0, maximum: 365 * 86_400_000 },
          alarm: { type: 'boolean' },
          leak: { type: 'boolean' },
          lossKpaDay: num(0, 100),
          lost: { type: 'boolean' },
          lowDays: { type: 'integer', minimum: 0, maximum: 30 },
          battLow: { type: 'boolean' },
          spark: { type: 'array', maxItems: 7, items: num(-20, 1000) },
        },
      },
    },
  },
};

/** Pressão manométrica a 20 °C (P/T constante com a pressão absoluta); sem temperatura, a própria leitura. */
export function coldKpa(kpa, tempC) {
  if (typeof kpa !== 'number' || !Number.isFinite(kpa)) return null;
  if (typeof tempC !== 'number' || !Number.isFinite(tempC)) return kpa;
  return (kpa + ATM_KPA) * (REF_C + 273.15) / (tempC + 273.15) - ATM_KPA;
}

/** Rodas com leitura atual (até 15 min) para o resumo do dia: [{ pos, cold, tempC }]. */
export function freshWheels(tires) {
  return (tires?.wheels ?? [])
    .filter((w) => typeof w.kpa === 'number' && (w.ageMs == null || w.ageMs <= TIRE_LOST_MS))
    .map((w) => ({ pos: w.pos, cold: coldKpa(w.kpa, w.tempC), tempC: typeof w.tempC === 'number' ? w.tempC : null }))
    .filter((w) => w.cold != null && w.cold >= -20 && w.cold <= 1000);
}

/**
 * Guarda o retrato (no máximo 1×/min) e, junto, a menor e a maior pressão a frio do dia por roda (dia de São Paulo).
 * @returns true se gravou
 */
export async function saveTires(pool, deviceId, tires, ts) {
  const { rowCount } = await pool.query(
    `UPDATE devices SET tires = $2::jsonb, tires_at = to_timestamp($3 / 1000.0)
      WHERE id = $1 AND (tires_at IS NULL OR tires_at < to_timestamp($3 / 1000.0) - interval '60 seconds')`,
    [deviceId, JSON.stringify(tires), ts],
  );
  if (!rowCount) return false;
  for (const w of freshWheels(tires)) {
    await pool.query(
      `INSERT INTO tire_days (device_id, day, pos, min_kpa, max_kpa, max_temp_c)
       VALUES ($1, (to_timestamp($2 / 1000.0) AT TIME ZONE 'America/Sao_Paulo')::date, $3, $4, $4, $5)
       ON CONFLICT (device_id, day, pos) DO UPDATE SET
         min_kpa = least(tire_days.min_kpa, excluded.min_kpa),
         max_kpa = greatest(tire_days.max_kpa, excluded.max_kpa),
         max_temp_c = CASE WHEN excluded.max_temp_c IS NULL THEN tire_days.max_temp_c
                           ELSE greatest(coalesce(tire_days.max_temp_c, excluded.max_temp_c), excluded.max_temp_c) END`,
      [deviceId, ts, w.pos, w.cold, w.tempC],
    );
  }
  return true;
}
