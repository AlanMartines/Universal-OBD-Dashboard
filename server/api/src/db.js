import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { hashPassword, isValidUsername, normalizeUsername, passwordProblem } from './security.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const BOOTSTRAP_LOCK = 7263001;

export function createPool(databaseUrl, log = console) {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 10,
    statement_timeout: 15000,
    idle_in_transaction_session_timeout: 15000,
    connectionTimeoutMillis: 5000,
  });
  // Conexão parada no pool que cai (banco reiniciando, rede): sem este ouvinte, o 'error' derruba o processo.
  // O pool já descarta a conexão; a próxima consulta abre outra.
  pool.on('error', (error) => log.error?.(`Banco: conexão ociosa perdida (${error.code || error.message})`));
  return pool;
}

/** Aplica migrações e cria o admin inicial. A trava evita corrida entre processos. */
export async function bootstrap(pool, config, log = console) {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [BOOTSTRAP_LOCK]);
    await migrate(client);
    await seedSettings(client, config);
    await seedAdmin(client, config, log);
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [BOOTSTRAP_LOCK]).catch(() => {});
    client.release();
  }
}

async function migrate(client) {
  await client.query(
    'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
  );
  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
  for (const name of files) {
    const { rowCount } = await client.query('SELECT 1 FROM schema_migrations WHERE name = $1', [name]);
    if (rowCount) continue;
    const sql = await readFile(join(MIGRATIONS_DIR, name), 'utf8');
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }
}

async function seedSettings(client, config) {
  await client.query(
    `INSERT INTO settings (key, value) VALUES ('signup_open', $1::jsonb) ON CONFLICT (key) DO NOTHING`,
    [JSON.stringify(config.signupDefaultOpen)],
  );
  // 2FA obrigatório para donos de conta (Admin): desligado até o Super Admin ligar.
  await client.query(`INSERT INTO settings (key, value) VALUES ('mfa_required_admins', 'false'::jsonb) ON CONFLICT (key) DO NOTHING`);
}

async function seedAdmin(client, config, log) {
  const { rowCount } = await client.query(`SELECT 1 FROM users WHERE role = 'superadmin' LIMIT 1`);
  if (rowCount) {
    if (config.adminPassword) {
      log.warn?.('Já existe administrador: ADMIN_PASSWORD foi ignorada e pode ser apagada do .env');
    }
    return;
  }
  const username = normalizeUsername(config.adminUsername);
  if (!isValidUsername(username)) {
    throw new Error('Primeira subida: defina ADMIN_USERNAME válido (3 a 32 caracteres: a-z, 0-9, ponto, _ ou -)');
  }
  const problem = passwordProblem(config.adminPassword, username);
  if (problem || /troque|change.?me|exemplo|example/i.test(config.adminPassword)) {
    throw new Error('Primeira subida: defina ADMIN_PASSWORD própria e forte, com pelo menos 15 caracteres');
  }
  const hash = await hashPassword(config.adminPassword);
  await client.query(
    `INSERT INTO users (username, password_hash, role, must_change_password) VALUES ($1, $2, 'superadmin', true)`,
    [username, hash],
  );
  await client.query(`INSERT INTO audit_log (actor, action, target) VALUES ('sistema', 'admin_inicial_criado', $1)`, [username]);
  log.info?.(`Administrador inicial criado: ${username}`);
}

export async function audit(db, { actor = null, action, target = null, ip = null }) {
  await db.query('INSERT INTO audit_log (actor, action, target, ip) VALUES ($1, $2, $3, $4)', [actor, action, target, ip]);
}

/** Dias que um abastecimento apagado no app fica no painel, marcado como removido. */
export const FUEL_REMOVED_DAYS = 30;

/** Fuso dos dias do resumo de saúde (o mesmo das datas do painel). */
export const HEALTH_TZ = 'America/Sao_Paulo';

/** Dias por consulta no resumo de saúde: o período inteiro numa consulta só passava do limite de tempo do banco. */
export const HEALTH_BLOCK_DAYS = 3;

/**
 * Resume as amostras dos últimos [days] dias em health_daily (um registro por dia e veículo), refazendo
 * os dias que já existiam. Roda antes da limpeza, para o histórico de saúde não se perder com as amostras.
 * Vai em blocos de HEALTH_BLOCK_DAYS dias inteiros, do mais antigo ao mais novo, com o mesmo resultado de uma vez só.
 */
export async function rollupHealth(pool, days) {
  // O dia de hoje sai uma vez só: se a meia-noite passar no meio, nenhum dia fica entre dois blocos
  const { rows: [{ today }] } = await pool.query(`SELECT (now() AT TIME ZONE '${HEALTH_TZ}')::date::text AS today`);
  for (let from = days; from >= 0; from -= HEALTH_BLOCK_DAYS) {
    const to = from - HEALTH_BLOCK_DAYS;
    await rollupHealthBlock(pool, today, from, to >= 0 ? to : null);
  }
}

/** Dias de [from] (inclusive) a [to] (exclusive) dias antes de [today]; sem [to], até a amostra mais nova. */
async function rollupHealthBlock(pool, today, from, to) {
  await pool.query(
    `WITH s AS (
       SELECT device_id, (ts AT TIME ZONE '${HEALTH_TZ}')::date AS day, ts, trip_id,
              (metrics->>'rpm')::float AS rpm, (metrics->>'speed')::float AS speed,
              coalesce((metrics->>'can_speed')::float, (metrics->>'speed')::float)
                * coalesce((metrics->>'derived.speedFactor')::float, 1) AS dist_speed,
              (metrics->>'coolant_temp')::float AS coolant, (metrics->>'stft_b1')::float AS stft,
              (metrics->>'battery_volts')::float AS volts, (metrics->>'lambda_b1s2_v')::float AS lambda,
              (metrics->>'derived.fuelLph')::float AS lph, (metrics->>'odometer_km')::float AS odo,
              (metrics->>'mil_on')::float AS mil, (metrics->>'dtc_count')::float AS dtc,
              extract(epoch FROM ts - lag(ts) OVER (PARTITION BY device_id, trip_id ORDER BY ts)) AS dt
         FROM telemetry_samples
        -- um minuto antes do bloco, só para o intervalo da primeira amostra da viagem que passa da meia-noite
        WHERE ts >= ($1::date - make_interval(days => $2)) AT TIME ZONE '${HEALTH_TZ}' - interval '1 minute'
          AND ($3::int IS NULL OR ts < ($1::date - make_interval(days => $3)) AT TIME ZONE '${HEALTH_TZ}'))
     INSERT INTO health_daily AS h (device_id, day, samples, km, liters, coolant_warm_avg, coolant_max, stft_warm_avg,
            stft_idle_avg, idle_rpm_avg, volts_off_avg, volts_off_min, volts_running_avg, lambda_post_avg, lambda_post_sd,
            mil_on, dtc_max, updated_at)
     SELECT device_id, day, count(*)::int,
            -- km pelo hodômetro do painel quando há; senão, velocidade (com o fator do GPS) somada no tempo
            coalesce(nullif(max(odo) - min(odo), 0), sum(CASE WHEN dt <= 30 THEN coalesce(dist_speed, 0) * dt / 3600 END)),
            sum(CASE WHEN dt <= 30 THEN coalesce(lph, 0) * dt / 3600 END),
            avg(coolant) FILTER (WHERE coolant >= 80), max(coolant),
            avg(stft) FILTER (WHERE coolant >= 80 AND rpm > 400),
            avg(stft) FILTER (WHERE coolant >= 80 AND rpm > 400 AND speed < 3),
            avg(rpm) FILTER (WHERE coolant >= 80 AND rpm > 400 AND speed < 3),
            avg(volts) FILTER (WHERE (rpm IS NULL OR rpm < 100) AND volts > 5),
            min(volts) FILTER (WHERE (rpm IS NULL OR rpm < 100) AND volts > 5),
            avg(volts) FILTER (WHERE rpm > 400 AND volts > 5),
            avg(lambda) FILTER (WHERE coolant >= 80 AND speed BETWEEN 40 AND 120),
            stddev_samp(lambda) FILTER (WHERE coolant >= 80 AND speed BETWEEN 40 AND 120),
            coalesce(bool_or(mil > 0), false), max(dtc)::int, now()
       FROM s WHERE day >= $1::date - $2::int GROUP BY device_id, day
     ON CONFLICT (device_id, day) DO UPDATE SET
            samples = EXCLUDED.samples, km = EXCLUDED.km, liters = EXCLUDED.liters,
            coolant_warm_avg = EXCLUDED.coolant_warm_avg, coolant_max = EXCLUDED.coolant_max,
            stft_warm_avg = EXCLUDED.stft_warm_avg, stft_idle_avg = EXCLUDED.stft_idle_avg, idle_rpm_avg = EXCLUDED.idle_rpm_avg,
            volts_off_avg = EXCLUDED.volts_off_avg, volts_off_min = EXCLUDED.volts_off_min, volts_running_avg = EXCLUDED.volts_running_avg,
            lambda_post_avg = EXCLUDED.lambda_post_avg, lambda_post_sd = EXCLUDED.lambda_post_sd,
            mil_on = EXCLUDED.mil_on, dtc_max = EXCLUDED.dtc_max, updated_at = now()
      -- dia já sem amostras suficientes (limpeza parcial) não sobrescreve o resumo completo de antes
      WHERE EXCLUDED.samples >= h.samples OR h.day >= (now() AT TIME ZONE '${HEALTH_TZ}')::date - 2`,
    [today, from, to],
  );
}

export async function purgeExpired(pool, retentionDays) {
  await pool.query('DELETE FROM sessions WHERE expires_at < now()');
  await pool.query('DELETE FROM email_changes WHERE expires_at < now()');
  await pool.query('DELETE FROM mfa_challenges WHERE expires_at < now()');
  await pool.query('DELETE FROM webauthn_challenges WHERE expires_at < now()');
  await pool.query('DELETE FROM password_resets WHERE expires_at < now()');
  await pool.query(`DELETE FROM login_throttle WHERE updated_at < now() - interval '1 day' AND (locked_until IS NULL OR locked_until < now())`);
  await pool.query(`DELETE FROM mail_outbox WHERE created_at < now() - interval '1 day'`);
  await pool.query(`DELETE FROM telemetry_samples WHERE ts < now() - make_interval(days => $1)`, [retentionDays]);
  // Correções do percurso estimado: somem junto com as amostras do intervalo
  await pool.query(`DELETE FROM track_corrections WHERE to_timestamp(to_ms / 1000.0) < now() - make_interval(days => $1)`, [retentionDays]);
  // auditoria: pela função (a aplicação não tem DELETE na tabela depois do scripts/proteger-auditoria.sh)
  await pool.query('SELECT audit_purge()');
  await pool.query(`DELETE FROM fuel_ups WHERE removed_at < now() - interval '${FUEL_REMOVED_DAYS} days'`);
  // Avisos do carro já mandados: a marca serve para não repetir; depois de um ano não faz mais diferença
  await pool.query(`DELETE FROM vehicle_alerts_sent WHERE sent_at < now() - interval '400 days' AND kind <> 'inicio'`);
  await pool.query(
    `DELETE FROM devices WHERE paired_at IS NULL AND pairing_expires_at < now() - interval '1 day'`,
  );
}
