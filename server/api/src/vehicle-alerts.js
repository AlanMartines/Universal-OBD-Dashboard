// Alertas do carro por e-mail: o worker confere a cada poucos minutos o que chegou do app e põe o aviso na mesma fila
// do mailer (mail_outbox). Vão para o dono do veículo (o Usuário de atendimento sem e-mail avisa o dono da conta);
// cada pessoa desliga em Meus Dados os tipos que não quer. O texto nunca leva localização.
import { areaExits, hhmm, inQuiet, normalizeAreas, normalizeQuiet } from './alert-areas.js';
import { IMPACT_EVENT } from './driving.js';
import { maintenanceOverview } from './maintenance.js';

const TZ = 'America/Sao_Paulo';
const DAY_MS = 86_400_000;
const fmt = (d) => new Date(d).toLocaleString('pt-BR', { timeZone: TZ, dateStyle: 'short', timeStyle: 'short' });
const num = (v, d = 1) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const RODAPE = '\n\nEste é um aviso automático do carro, da Telemetria OBD. Para escolher quais avisos receber, abra '
  + 'Meus Dados → Avisos do carro por e-mail.';

/** Bateria em repouso (ESP32, antes da partida) abaixo disso: cerca de 25 % de carga. */
export const BATTERY_REST_LOW_V = 12.0;
/** Bateria pelo ELM327 com o motor parado: menos precisa, limite um pouco abaixo. */
export const BATTERY_ELM_LOW_V = 11.9;
/** Temperatura do motor sem o limite do painel (dash.criticalC) mandado pelo app. */
export const OVERHEAT_DEFAULT_C = 112;
/** Dias sem nada do aparelho para avisar que ele calou (e até quando ainda avisa). */
export const SILENT_DAYS = 7;
const SILENT_MAX_DAYS = 60;
/** O mesmo código de falha só avisa de novo depois disso, se ainda aparecer. */
const DTC_REPEAT_DAYS = 30;
/** Bateria fraca: no máximo um aviso a cada tantos dias. */
const BATTERY_REPEAT_DAYS = 3;
/** Janela das leituras conferidas a cada volta (pega o que chegou atrasado, sem reler tudo). */
const LOOKBACK_HOURS = 24;

/** Tipos, na ordem da tela de Meus Dados, com o nome mostrado. */
export const VEHICLE_ALERT_KINDS = [
  ['impacto', 'Impacto: pancada forte seguida de parada (possível batida)'],
  ['saiu_da_area', 'Saiu de uma área cadastrada (Avisos por local e horário)'],
  ['fora_do_horario', 'Andou no horário marcado (Avisos por local e horário)'],
  ['falha_nova', 'Falha nova lida da injeção (código DTC)'],
  ['superaquecimento', 'Motor acima da temperatura crítica numa viagem'],
  ['bateria_fraca', 'Bateria fraca com o carro parado'],
  ['manutencao_vencida', 'Manutenção vencida (por km ou data)'],
  ['aparelho_calado', `Celular sem mandar nada há ${SILENT_DAYS} dias`],
];
export const VEHICLE_ALERT_IDS = VEHICLE_ALERT_KINDS.map(([id]) => id);

/** Assunto e corpo de cada aviso. */
export const VEHICLE_ALERTS = {
  impacto: ({ device, g, kmh, at }) => [
    `Possível batida no veículo "${device}"`,
    `Em ${fmt(at)}, o sensor de movimento do veículo "${device}" sentiu uma pancada de ${num(g, 1)} g `
      + `${kmh != null ? `a ${num(kmh, 0)} km/h ` : ''}e o carro parou logo depois.\n\n`
      + 'Pode ter sido uma batida, um buraco muito forte ou uma freada contra algo. Se não era você ao volante, '
      + 'confirme com quem dirigia. A hora e o ponto aparecem no painel, na viagem (mapa e lista de eventos).',
  ],
  saiu_da_area: ({ device, area, radiusM, at }) => [
    `O veículo "${device}" saiu da área "${area}"`,
    `Em ${fmt(at)}, o veículo "${device}" saiu da área "${area}" (raio de ${num(radiusM / 1000, radiusM < 1000 ? 1 : 0)} km), `
      + 'cadastrada em Meus Dados → Avisos por local e horário.\n\nO percurso aparece no painel, na viagem.',
  ],
  fora_do_horario: ({ device, from, to, at }) => [
    `O veículo "${device}" andou às ${new Date(at).toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' })}`,
    `Em ${fmt(at)}, o veículo "${device}" estava andando no horário marcado em Meus Dados → Avisos por local e `
      + `horário (das ${from} às ${to}).\n\nSe não era você ao volante, confirme com quem dirigia. A viagem aparece no painel.`,
  ],
  falha_nova: ({ device, code, at }) => [
    `Falha ${code} no veículo "${device}"`,
    `Em ${fmt(at)}, o app leu o código de falha ${code} na injeção do veículo "${device}".\n\n`
      + 'Veja a descrição e se ele continua ativo no painel, aba Falhas. Uma falha com a luz da injeção acesa '
      + 'merece atenção logo; sem a luz, acompanhe se ela volta.',
  ],
  superaquecimento: ({ device, maxC, limitC, at }) => [
    `Motor do veículo "${device}" chegou a ${num(maxC, 0)} °C`,
    `Na viagem de ${fmt(at)}, a temperatura do motor do veículo "${device}" chegou a ${num(maxC, 0)} °C, acima `
      + `do limite crítico de ${num(limitC, 0)} °C.\n\nConfira o nível do líquido de arrefecimento (com o motor frio), `
      + 'a ventoinha e vazamentos. Se o ponteiro subir de novo, pare o carro e desligue o motor.',
  ],
  bateria_fraca: ({ device, volts, source, at }) => [
    `Bateria fraca no veículo "${device}": ${num(volts, 2)} V`,
    `Em ${fmt(at)}, a bateria do veículo "${device}" estava com ${num(volts, 2)} V com o carro parado `
      + `(${source}), o que indica pouca carga.\n\nSe o carro ficou muitos dias parado, rode uns 30 min ou use um `
      + 'carregador. Se acontecer de novo logo depois de rodar, a bateria ou o alternador podem estar fracos: '
      + 'peça um teste numa autoelétrica.',
  ],
  manutencao_vencida: ({ device, item, how }) => [
    `Manutenção vencida no veículo "${device}": ${item}`,
    `O item "${item}" do veículo "${device}" está vencido (${how}).\n\nQuando fizer, registre no app, em `
      + 'Manutenção: o painel e os avisos acompanham.',
  ],
  aparelho_calado: ({ device, lastSeen, days }) => [
    `O veículo "${device}" não manda nada há ${days} dias`,
    `O celular do veículo "${device}" mandou dados pela última vez em ${fmt(lastSeen)}.\n\nSe o carro rodou nesse `
      + 'tempo, confira no celular se o app está aberto e com a telemetria remota ligada, se a economia de bateria '
      + 'não está fechando o app e se ele ainda está pareado (aba Ajustes).',
  ],
};

/** Põe o aviso na fila e marca como avisado. Sem e-mail ou com o tipo desligado, só marca (não avisa depois). */
async function deliver(pool, dev, kind, key, info) {
  const { rowCount } = await pool.query(
    `INSERT INTO vehicle_alerts_sent (device_id, kind, key) VALUES ($1, $2, $3)
     ON CONFLICT (device_id, kind, key) DO NOTHING`,
    [dev.id, kind, key],
  );
  if (!rowCount) return false;
  if (!dev.email || dev.off.includes(kind)) return false;
  const [subject, body] = VEHICLE_ALERTS[kind]({ ...info, device: dev.name });
  await pool.query('INSERT INTO mail_outbox (recipient, subject, body) VALUES ($1, $2, $3)', [dev.email, subject, body + RODAPE]);
  return true;
}

/** Já avisou este tipo e chave depois de [days] dias atrás? (Para repetir só depois de um tempo.) */
async function sentWithin(pool, deviceId, kind, key, days) {
  const { rowCount } = await pool.query(
    `SELECT 1 FROM vehicle_alerts_sent WHERE device_id = $1 AND kind = $2 AND key = $3 AND sent_at > now() - make_interval(days => $4)`,
    [deviceId, kind, key, days],
  );
  return rowCount > 0;
}

/** Libera uma chave antiga para poder avisar de novo (falha que voltou, bateria fraca de novo). */
async function release(pool, deviceId, kind, key) {
  await pool.query('DELETE FROM vehicle_alerts_sent WHERE device_id = $1 AND kind = $2 AND key = $3', [deviceId, kind, key]);
}

/**
 * Confere todos os veículos ativos e põe na fila os avisos novos. Na primeira vez de cada veículo (nada avisado
 * ainda), só marca o que já existe: quem liga o recurso não recebe uma enxurrada de avisos antigos.
 * @return quantos e-mails entraram na fila
 */
export async function checkVehicleAlerts(pool, now = Date.now()) {
  const { rows: devices } = await pool.query(
    `SELECT d.id, d.name, d.last_seen_at, d.dash_limits, COALESCE(u.email, owner.email) AS email, u.vehicle_alerts_off AS off,
            CASE WHEN u.account_id IS NULL THEN u.alert_areas ELSE owner.alert_areas END AS areas,
            CASE WHEN u.account_id IS NULL THEN u.alert_quiet ELSE owner.alert_quiet END AS quiet,
            CASE WHEN u.account_id IS NULL THEN u.alert_rules_at ELSE owner.alert_rules_at END AS rules_at,
            EXISTS (SELECT 1 FROM vehicle_alerts_sent s WHERE s.device_id = d.id) AS seen
       FROM devices d JOIN users u ON u.id = d.user_id LEFT JOIN users owner ON owner.id = u.account_id
      WHERE d.revoked_at IS NULL AND d.paired_at IS NOT NULL AND NOT u.disabled`,
  );
  let queued = 0;
  for (const dev of devices) {
    const fresh = !dev.seen;
    const send = async (kind, key, info) => {
      if (fresh) {
        await pool.query('INSERT INTO vehicle_alerts_sent (device_id, kind, key) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [dev.id, kind, key]);
        return;
      }
      if (await deliver(pool, dev, kind, key, info)) queued += 1;
    };
    // Marca de início: com ela, um veículo sem nada para avisar deixa de ser "novo" na próxima volta.
    if (fresh) await pool.query(`INSERT INTO vehicle_alerts_sent (device_id, kind, key) VALUES ($1, 'inicio', 'inicio') ON CONFLICT DO NOTHING`, [dev.id]);

    // Falha nova: códigos que chegaram nas últimas horas e não foram avisados nos últimos DTC_REPEAT_DAYS
    const { rows: codes } = await pool.query(
      `SELECT code, min(ts) AS at FROM telemetry_samples, unnest(dtcs) AS code
        WHERE device_id = $1 AND received_at > now() - make_interval(hours => $2) GROUP BY code`,
      [dev.id, LOOKBACK_HOURS],
    );
    for (const c of codes) {
      if (await sentWithin(pool, dev.id, 'falha_nova', c.code, DTC_REPEAT_DAYS)) continue;
      await release(pool, dev.id, 'falha_nova', c.code);
      await send('falha_nova', c.code, { code: c.code, at: c.at });
    }

    // Impacto: o app marca a pancada seguida de parada como evento 4 da viagem; um aviso por evento
    const { rows: hits } = await pool.query(
      `SELECT ts, (metrics->>'event.g')::float AS g,
              CASE WHEN jsonb_typeof(metrics->'event.kmh') = 'number' THEN (metrics->>'event.kmh')::float END AS kmh
         FROM telemetry_samples
        WHERE device_id = $1 AND received_at > now() - make_interval(hours => $2)
          AND jsonb_typeof(metrics->'event.type') = 'number' AND (metrics->>'event.type')::float = $3
          AND jsonb_typeof(metrics->'event.g') = 'number'
        ORDER BY ts`,
      [dev.id, LOOKBACK_HOURS, IMPACT_EVENT],
    );
    for (const h of hits) await send('impacto', new Date(h.ts).toISOString(), { g: h.g, kmh: h.kmh, at: h.ts });

    // Avisos por local e horário (do dono da conta): saída de uma área cadastrada e carro andando no horário marcado
    const areas = normalizeAreas(dev.areas);
    if (areas.length) {
      const { rows: pts } = await pool.query(
        `SELECT trip_id, ts, latitude AS lat, longitude AS lon FROM telemetry_samples
          WHERE device_id = $1 AND trip_id IS NOT NULL AND received_at > now() - make_interval(hours => $2)
            AND latitude IS NOT NULL AND longitude IS NOT NULL AND ts > coalesce($3, '-infinity'::timestamptz)
          ORDER BY trip_id, ts`,
        [dev.id, LOOKBACK_HOURS, dev.rules_at],
      );
      const byTrip = new Map();
      for (const p of pts) {
        if (!byTrip.has(p.trip_id)) byTrip.set(p.trip_id, []);
        byTrip.get(p.trip_id).push(p);
      }
      for (const [trip, list] of byTrip) {
        for (const e of areaExits(list, areas)) {
          await send('saiu_da_area', `${trip}:${e.index}:${e.area.name}`, { area: e.area.name, radiusM: e.area.radiusM, at: e.at });
        }
      }
    }
    const quiet = normalizeQuiet(dev.quiet);
    if (quiet) {
      // Andando: velocidade de 5 km/h ou mais (OBD ou GPS); a primeira leitura de cada viagem dentro da faixa
      const { rows: moving } = await pool.query(
        `SELECT trip_id, ts FROM telemetry_samples
          WHERE device_id = $1 AND trip_id IS NOT NULL AND received_at > now() - make_interval(hours => $2)
            AND (CASE WHEN jsonb_typeof(metrics->'speed') = 'number' THEN (metrics->>'speed')::float END >= 5 OR gps_speed >= 5)
            AND ts > coalesce($3, '-infinity'::timestamptz)
          ORDER BY trip_id, ts`,
        [dev.id, LOOKBACK_HOURS, dev.rules_at],
      );
      const done = new Set();
      for (const m of moving) {
        if (done.has(m.trip_id) || !inQuiet(m.ts, quiet)) continue;
        done.add(m.trip_id);
        await send('fora_do_horario', `${m.trip_id}:${quiet.from}-${quiet.to}`, { from: hhmm(quiet.from), to: hhmm(quiet.to), at: m.ts });
      }
    }

    // Superaquecimento: viagem com o motor acima do limite crítico do painel (o do perfil do carro)
    const limitC = Number(dev.dash_limits?.['dash.criticalC']) || OVERHEAT_DEFAULT_C;
    const { rows: hot } = await pool.query(
      `SELECT trip_id, max((metrics->>'coolant_temp')::float) AS max_c, min(ts) AS at FROM telemetry_samples
        WHERE device_id = $1 AND trip_id IS NOT NULL AND received_at > now() - make_interval(hours => $2)
          AND jsonb_typeof(metrics->'coolant_temp') = 'number'
        GROUP BY trip_id HAVING max((metrics->>'coolant_temp')::float) >= $3`,
      [dev.id, LOOKBACK_HOURS, limitC],
    );
    for (const h of hot) await send('superaquecimento', String(h.trip_id), { maxC: h.max_c, limitC, at: h.at });

    // Bateria fraca com o carro parado: repouso medido pelo ESP32 antes da partida, ou o ELM327 sem o motor girando
    const { rows: [low] } = await pool.query(
      `SELECT v, ts, src FROM (
         SELECT (metrics->>'esp_batt_rest')::float AS v, ts, 'medida em repouso pelo ESP32' AS src FROM telemetry_samples
          WHERE device_id = $1 AND received_at > now() - make_interval(hours => $2) AND jsonb_typeof(metrics->'esp_batt_rest') = 'number'
            AND (metrics->>'esp_batt_rest')::float BETWEEN 6 AND $3
         UNION ALL
         SELECT (metrics->>'battery_volts')::float, ts, 'pelo ELM327, com o motor parado' FROM telemetry_samples
          WHERE device_id = $1 AND received_at > now() - make_interval(hours => $2) AND jsonb_typeof(metrics->'battery_volts') = 'number'
            AND (metrics->>'battery_volts')::float BETWEEN 6 AND $4
            AND coalesce((metrics->>'rpm')::float, 0) < 100) b
        ORDER BY v LIMIT 1`,
      [dev.id, LOOKBACK_HOURS, BATTERY_REST_LOW_V, BATTERY_ELM_LOW_V],
    );
    if (low && !(await sentWithin(pool, dev.id, 'bateria_fraca', 'bateria', BATTERY_REPEAT_DAYS))) {
      await release(pool, dev.id, 'bateria_fraca', 'bateria');
      await send('bateria_fraca', 'bateria', { volts: low.v, source: low.src, at: low.ts });
    }

    // Manutenção vencida: um aviso por item e por vencimento (a próxima data ou km muda a chave)
    for (const it of await dueMaintenance(pool, dev.id, now)) {
      const how = [it.status.remainingKm != null && it.status.remainingKm <= 0 ? `passou ${num(-it.status.remainingKm, 0)} km` : null,
        it.status.remainingDays != null && it.status.remainingDays < 0 ? `venceu há ${-it.status.remainingDays} dias` : null]
        .filter(Boolean).join(' e ') || 'vencido';
      await send('manutencao_vencida', `${it.id}:${it.status.nextKm ?? ''}:${it.status.nextAt ?? ''}`, { item: it.name, how });
    }

    // Aparelho calado: nada há SILENT_DAYS (até SILENT_MAX_DAYS); um aviso por período calado
    const last = dev.last_seen_at ? new Date(dev.last_seen_at).getTime() : null;
    if (last && now - last >= SILENT_DAYS * DAY_MS && now - last <= SILENT_MAX_DAYS * DAY_MS) {
      await send('aparelho_calado', new Date(last).toISOString(), { lastSeen: last, days: Math.floor((now - last) / DAY_MS) });
    }
  }
  return queued;
}

async function dueMaintenance(pool, deviceId, now) {
  const [items, records, odo] = await Promise.all([
    pool.query(`SELECT local_id, name, interval_km, interval_months, next_km, next_at, kind
                  FROM maintenance_items WHERE device_id = $1`, [deviceId]),
    pool.query('SELECT local_id, item_local_id, ts, odometer_km, cost FROM maintenance_records WHERE device_id = $1', [deviceId]),
    pool.query(`SELECT coalesce(d.odometer_km, (SELECT (metrics->>'odometer_km')::float FROM telemetry_samples t
                  WHERE t.device_id = d.id AND t.metrics ? 'odometer_km' ORDER BY ts DESC LIMIT 1)) AS km
                  FROM devices d WHERE d.id = $1`, [deviceId]),
  ]);
  if (!items.rows.length) return [];
  const its = items.rows.map((r) => ({
    id: Number(r.local_id), name: r.name, intervalKm: r.interval_km, intervalMonths: r.interval_months,
    nextKm: r.next_km, nextAt: r.next_at ? r.next_at.getTime() : null, kind: r.kind,
  }));
  const recs = records.rows.map((r) => ({
    id: Number(r.local_id), itemId: Number(r.item_local_id), ts: r.ts.getTime(), odometerKm: r.odometer_km, cost: r.cost,
  }));
  return maintenanceOverview(its, recs, odo.rows[0]?.km ?? null, now).items.filter((i) => i.status.level === 'DUE');
}
