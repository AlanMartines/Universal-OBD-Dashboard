// Pré-diagnóstico por viagem: o app manda, numa amostra de vez em quando, as observações da viagem (ht.trip, ht.at,
// hv.<checagem> com o valor e hf.<checagem> = 1 marcada ou 2 grave) e a hora em que cada parte foi zerada
// (hr.<parte>). O worker fecha isso em `health_trips` e `health_resets`, que ficam depois da limpeza das amostras.

/** Nome aceito para checagem e parte (o resto é ignorado). */
const ID = '^[a-z0-9_]{1,32}$';
/** Checagens por viagem, no máximo (o app tem 17). */
const MAX_CHECKS = 40;

/**
 * Fecha as observações mandadas nos últimos [days] dias. De cada viagem vale a amostra mais nova (o app regrava a viagem
 * a cada minuto); uma observação mais velha não troca a guardada.
 * @return quantas observações foram gravadas
 */
export async function rollupHealthTrips(pool, days) {
  const { rowCount } = await pool.query(
    `WITH s AS (
       SELECT DISTINCT ON (device_id, trip) device_id, trip, metrics,
              CASE WHEN at_ms BETWEEN 1262304000000 AND extract(epoch FROM now() + interval '1 day') * 1000
                   THEN to_timestamp(at_ms / 1000.0) ELSE ts END AS at
         FROM (SELECT device_id, ts, metrics, (metrics->>'ht.trip')::numeric::bigint AS trip,
                      CASE WHEN jsonb_typeof(metrics->'ht.at') = 'number' THEN (metrics->>'ht.at')::double precision END AS at_ms
                 FROM telemetry_samples
                WHERE ts >= now() - make_interval(days => $1) AND jsonb_typeof(metrics->'ht.trip') = 'number'
                  AND (metrics->>'ht.trip')::double precision BETWEEN 0 AND 9007199254740991) x
        ORDER BY device_id, trip, at_ms DESC NULLS LAST, ts DESC),
     o AS (
       SELECT s.device_id, s.trip, substr(e.key, 4) AS check_id, s.at, (e.value)::text::double precision AS value,
              CASE WHEN jsonb_typeof(s.metrics->('hf.' || substr(e.key, 4))) = 'number'
                   THEN (s.metrics->>('hf.' || substr(e.key, 4)))::double precision ELSE 0 END AS mark,
              row_number() OVER (PARTITION BY s.device_id, s.trip ORDER BY e.key) AS n
         FROM s, jsonb_each(s.metrics) AS e
        WHERE e.key LIKE 'hv.%' AND jsonb_typeof(e.value) = 'number' AND substr(e.key, 4) ~ '${ID}')
     INSERT INTO health_trips AS h (device_id, trip_id, check_id, at, value, flagged, severe)
     SELECT device_id, trip, check_id, at, value, mark >= 1, mark >= 2 FROM o WHERE n <= ${MAX_CHECKS}
     ON CONFLICT (device_id, trip_id, check_id) DO UPDATE SET
            at = EXCLUDED.at, value = EXCLUDED.value, flagged = EXCLUDED.flagged, severe = EXCLUDED.severe
      WHERE EXCLUDED.at >= h.at`,
    [days],
  );
  await pool.query(
    `INSERT INTO health_resets AS r (device_id, subsystem, at)
     SELECT device_id, substr(e.key, 4), to_timestamp(max((e.value)::text::double precision) / 1000.0)
       FROM telemetry_samples, jsonb_each(metrics) AS e
      WHERE ts >= now() - make_interval(days => $1) AND metrics ? 'ht.trip'
        AND e.key LIKE 'hr.%' AND jsonb_typeof(e.value) = 'number' AND substr(e.key, 4) ~ '${ID}'
        AND (e.value)::text::double precision BETWEEN 1262304000000 AND extract(epoch FROM now() + interval '1 day') * 1000
      GROUP BY device_id, substr(e.key, 4)
     ON CONFLICT (device_id, subsystem) DO UPDATE SET at = GREATEST(r.at, EXCLUDED.at)`,
    [days],
  );
  return rowCount;
}

/** Viagens mais recentes de cada checagem devolvidas ao painel (o app guarda 25; a regra fica no painel). */
export const HEALTH_TRIPS_PER_CHECK = 50;
/** Dias do resumo diário por checagem, para o desgaste lento (últimos 30 × 60 a 180 dias atrás). */
export const HEALTH_WEAR_DAYS = 200;
