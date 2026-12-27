/**
 * "Baixar meus dados" (LGPD, direito de acesso e portabilidade): tudo o que o painel guarda da pessoa, num JSON só,
 * comprimido em gzip. Sai em pedaços (gerador), com as leituras em lotes: muitas leituras não enchem a memória.
 * Fica de fora o que é segredo de acesso: hash da senha, segredo do 2FA, códigos de recuperação, tokens de sessão,
 * de pareamento e de link, e as chaves das passkeys.
 */

export const EXPORT_FORMAT = 'telemetria-obd/meus-dados';
export const EXPORT_VERSION = 1;
const BATCH = 5000;
const AUDIT_MAX = 5000;

const ABOUT = [
  'Arquivo com tudo o que o painel guarda de você, em JSON (abre em qualquer editor de texto depois de descompactar o .gz).',
  'conta: seus dados de cadastro (sem senha, 2FA, códigos de recuperação nem chaves de passkey).',
  'passkeys, sessoes e acessos: aparelhos de entrada, sessões abertas e o registro de acessos e ações da sua conta.',
  'veiculos e, de cada um, abastecimentos, manutencao, saudeDiaria, estadoAdaptador, viagens, avisosEnviados, correcoesPercurso e linksOficina.',
  'leituras: todas as leituras enviadas pelo app (sensores, horário, viagem e, se você ligou a opção, a posição do GPS), completas, mesmo dentro da zona de privacidade.',
].join(' ');

/** Linhas de uma consulta, em lotes por chave crescente (keyset): nada de OFFSET em tabela grande. */
async function* batches(pool, sql, params, key) {
  let after = null;
  for (;;) {
    const { rows } = await pool.query(sql, [...params, after, BATCH]);
    for (const r of rows) yield r;
    if (rows.length < BATCH) return;
    after = key(rows[rows.length - 1]);
  }
}

async function* array(name, rows, first = false) {
  yield `${first ? '' : ',\n'}${JSON.stringify(name)}: [`;
  let n = 0;
  for await (const r of rows) {
    yield `${n ? ',' : ''}\n  ${JSON.stringify(r)}`;
    n += 1;
  }
  yield n ? '\n]' : ']';
}

async function* list(pool, sql, params) {
  const { rows } = await pool.query(sql, params);
  yield* rows;
}

/** O arquivo inteiro, em pedaços de texto. [userId]: só a própria pessoa (a rota garante). */
export async function* exportUserData(pool, userId) {
  const { rows: [u] } = await pool.query(
    `SELECT id, username, display_name AS "nome", email, role AS "perfil", created_at AS "criadaEm",
            account_id AS "contaVinculada", disabled AS "desativada", must_change_password AS "trocaDeSenhaPendente",
            totp_enabled_at IS NOT NULL AS "verificacaoEmDuasEtapas", totp_enabled_at AS "verificacaoAtivadaEm",
            access_until AS "acessoAte", vehicle_alerts_off AS "avisosDesligados", privacy_zones AS "zonasDePrivacidade", alert_areas AS "areasDeAviso", alert_quiet AS "horarioDeAviso",
            avatar_updated_at AS "fotoAtualizadaEm", encode(avatar, 'base64') AS "fotoWebpBase64"
       FROM users WHERE id = $1`,
    [userId],
  );
  yield `{\n"formato": ${JSON.stringify(EXPORT_FORMAT)},\n"versao": ${EXPORT_VERSION},\n"geradoEm": ${JSON.stringify(new Date())},\n`;
  yield `"sobre": ${JSON.stringify(ABOUT)},\n"conta": ${JSON.stringify(u)}`;

  yield* array('passkeys', list(pool,
    `SELECT name AS "nome", backed_up AS "sincronizada", transports AS "tipos", created_at AS "criadaEm", last_used_at AS "ultimoUso"
       FROM passkeys WHERE user_id = $1 ORDER BY created_at`, [userId]));
  yield* array('sessoes', list(pool,
    `SELECT s.id, s.created_at AS "criadaEm", s.last_seen_at AS "ultimoUso", s.expires_at AS "venceEm", s.ip,
            s.user_agent AS "navegador", imp.username AS "suporte"
       FROM sessions s LEFT JOIN users imp ON imp.id = s.impersonator_id
      WHERE s.user_id = $1 AND s.expires_at > now() ORDER BY s.created_at`, [userId]));
  yield* array('acessos', list(pool,
    `SELECT at AS "quando", actor AS "quem", action AS "acao", target AS "alvo", ip
       FROM audit_log WHERE actor = $1 OR target = $1 ORDER BY at DESC LIMIT ${AUDIT_MAX}`, [u.username]));

  const own = 'device_id IN (SELECT id FROM devices WHERE user_id = $1)';
  yield* array('veiculos', list(pool,
    `SELECT id, name AS "nome", installation_id AS "instalacao", app_version AS "versaoApp", created_at AS "criadoEm",
            paired_at AS "pareadoEm", last_seen_at AS "ultimoEnvio", revoked_at AS "revogadoEm", odometer_km AS "hodometroKm",
            odometer_at AS "hodometroEm", computer AS "computadorDeBordo", computer_at AS "computadorEm",
            dash_limits AS "limitesMostradores", dash_prefs AS "temaMostradores", tires AS "pneus", tires_at AS "pneusEm"
       FROM devices WHERE user_id = $1 ORDER BY created_at`, [userId]));
  yield* array('abastecimentos', list(pool,
    `SELECT device_id AS "veiculo", local_id AS "id", ts AS "quando", odometer_km AS "hodometroKm", liters AS "litros",
            total_price AS "valorTotal", price_per_liter AS "precoPorLitro", fuel_type AS "combustivel", ethanol_pct AS "etanolPct",
            full_tank AS "tanqueCheio", received_at AS "recebidoEm", removed_at AS "removidoEm"
       FROM fuel_ups WHERE ${own} ORDER BY device_id, ts`, [userId]));
  yield* array('manutencaoItens', list(pool,
    `SELECT device_id AS "veiculo", local_id AS "id", kind AS "tipo", name AS "nome", interval_km AS "intervaloKm",
            interval_months AS "intervaloMeses", next_km AS "proximoKm", next_at AS "proximaData", notes AS "observacoes"
       FROM maintenance_items WHERE ${own} ORDER BY device_id, local_id`, [userId]));
  yield* array('manutencaoRegistros', list(pool,
    `SELECT device_id AS "veiculo", local_id AS "id", item_local_id AS "item", ts AS "quando", odometer_km AS "hodometroKm", cost AS "custo"
       FROM maintenance_records WHERE ${own} ORDER BY device_id, ts`, [userId]));
  yield* array('saudeDiaria', list(pool,
    `SELECT * FROM health_daily WHERE ${own} ORDER BY device_id, day`, [userId]));
  yield* array('pneusDiario', list(pool,
    `SELECT device_id AS "veiculo", day AS "dia", pos AS "roda", min_kpa AS "menorKpa", max_kpa AS "maiorKpa", max_temp_c AS "maiorTemperatura"
       FROM tire_days WHERE ${own} ORDER BY device_id, day, pos`, [userId]));
  yield* array('estadoAdaptador', list(pool,
    `SELECT device_id AS "veiculo", payload AS "estado", updated_at AS "atualizadoEm" FROM device_status WHERE ${own}`, [userId]));
  const { rows: devices } = await pool.query('SELECT id FROM devices WHERE user_id = $1 ORDER BY created_at', [userId]);
  // Viagens (com o percurso simplificado guardado) e leituras: veículo por veículo, em lotes
  async function* perDevice(sql, key) {
    for (const d of devices) yield* batches(pool, sql, [d.id], key);
  }
  yield* array('viagens', perDevice(
    `SELECT device_id AS "veiculo", trip_id AS "viagem", started AS "inicio", ended AS "fim", samples AS "leituras", km,
            liters AS "litros", max_speed AS "velocidadeMax", max_coolant AS "temperaturaMax", dtcs AS "falhas", route AS "percurso"
       FROM trips WHERE device_id = $1 AND ($2::bigint IS NULL OR trip_id > $2) ORDER BY trip_id LIMIT $3`,
    (r) => r.viagem));
  yield* array('avisosEnviados', list(pool,
    `SELECT device_id AS "veiculo", kind AS "tipo", key AS "chave", sent_at AS "enviadoEm" FROM vehicle_alerts_sent WHERE ${own} ORDER BY sent_at`, [userId]));
  yield* array('correcoesPercurso', list(pool,
    `SELECT device_id AS "veiculo", trip_id AS "viagem", from_ms AS "deMs", to_ms AS "ateMs", knots AS "pontos", samples AS "leituras",
            applied_at AS "aplicadaEm" FROM track_corrections WHERE ${own} ORDER BY applied_at`, [userId]));
  yield* array('linksOficina', list(pool,
    `SELECT device_id AS "veiculo", label AS "nome", created_at AS "criadoEm", expires_at AS "venceEm", revoked_at AS "canceladoEm",
            last_used_at AS "ultimoUso", uses AS "usos" FROM share_links WHERE ${own} ORDER BY created_at`, [userId]));

  // Leituras: pela ordem de chegada do app (seq), por último por serem a maior parte
  yield* array('leituras', perDevice(
    `SELECT device_id AS "veiculo", seq, ts AS "quando", trip_id AS "viagem", metrics AS "medidas", dtcs AS "falhas",
            latitude, longitude, gps_speed AS "velocidadeGps", gps_accuracy AS "precisaoGps", received_at AS "recebidaEm"
       FROM telemetry_samples WHERE device_id = $1 AND ($2::bigint IS NULL OR seq > $2) ORDER BY seq LIMIT $3`,
    (r) => r.seq));
  yield '\n}\n';
}
