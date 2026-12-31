import { createMatcher } from '../map-match.js';
import { consumptionReport } from '../consumo.js';
import { fuelSummary } from '../fuel.js';
import { fuelComparison, FAST_KMH } from '../comparativo.js';
import { maintenanceOverview } from '../maintenance.js';
import { audit, FUEL_REMOVED_DAYS, HEALTH_TZ } from '../db.js';
import { fail } from '../errors.js';
import { routeThumb, TRIP_AGGREGATE, tripExportPoints } from '../trips.js';
import { HEALTH_TRIPS_PER_CHECK, HEALTH_WEAR_DAYS } from '../health-trips.js';
import { clipLegs, clipRoute, insideZones, loadZones, maskPositions } from '../privacy-zones.js';
import { devicePerformance, tripDriving, withoutPositions } from '../driving.js';
import { pageNumberSchema, pageSizeSchema, paged } from '../pagination.js';
import { deviceName, MAX_LIVE_PER_USER, PAIRING_MINUTES, uuidParam } from '../schemas.js';
import { formatPairingCode, generatePairingCode, sha256 } from '../security.js';

const ROUTE_MAX_POINTS = 2000;
/** Viagem reproduzida no painel: leituras a cada 2 s dão ~11 h antes de resumir. */
const REPLAY_MAX_SAMPLES = 20000;

export default function devicesRoutes(app, { config, pool, live, limit, maps, requireReady, requireManager, requireRecentAuth, loadDevice, publicDevice, locationAllowed }) {
  const matcher = createMatcher({ url: config.osrmUrl });
  app.get('/internal/devices', {
    preValidation: requireReady,
    schema: {
      querystring: {
        type: 'object',
        additionalProperties: false,
        properties: { page: pageNumberSchema, pageSize: pageSizeSchema },
      },
    },
  }, async (request) => {
    const { user } = request.session;
    const scope = `(d.user_id = $1 OR $2) AND (d.paired_at IS NOT NULL OR d.pairing_expires_at > now())
      AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM mechanic_devices m WHERE m.user_id = $3 AND m.device_id = d.id))`;
    const { rows, pagination } = await paged(pool, {
      countSql: `SELECT count(*)::int AS total FROM devices d WHERE ${scope}`,
      listSql: `SELECT d.id, d.name, d.installation_id, d.app_version, d.created_at, d.paired_at, d.last_seen_at, d.revoked_at, u.username AS owner
         FROM devices d JOIN users u ON u.id = d.user_id
        WHERE ${scope}
        ORDER BY d.revoked_at NULLS FIRST, d.last_seen_at DESC NULLS LAST, d.created_at DESC, d.id`,
      params: [user.tenantId, user.role === 'superadmin', user.role === 'mechanic' ? user.id : null],
      page: request.query.page,
      pageSize: request.query.pageSize,
    });
    return { devices: rows.map(publicDevice), pagination };
  });

  app.post('/internal/devices', {
    ...limit(20, '1 hour'),
    preValidation: requireManager,
    schema: {
      body: { type: 'object', required: ['name'], additionalProperties: false, properties: { name: deviceName } },
    },
  }, async (request) => {
    const { user } = request.session;
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM devices WHERE user_id = $1 AND revoked_at IS NULL`,
      [user.id],
    );
    if (rows[0].n >= config.maxDevicesPerUser) throw fail(409, 'device_limit');
    const code = generatePairingCode();
    const created = await pool.query(
      `INSERT INTO devices (user_id, name, pairing_code_hash, pairing_expires_at)
       VALUES ($1, $2, $3, now() + make_interval(mins => $4)) RETURNING id`,
      [user.id, request.body.name.trim(), sha256(code), PAIRING_MINUTES],
    );
    await audit(pool, { actor: user.username, action: 'dispositivo_criado', target: created.rows[0].id, ip: request.clientIp });
    return { id: created.rows[0].id, pairingCode: formatPairingCode(code), expiresInMinutes: PAIRING_MINUTES };
  });

  app.get('/internal/devices/:id', { preValidation: requireReady, schema: { params: uuidParam } }, async (request) => {
    const device = await loadDevice(request);
    const { rows } = await pool.query(
      `SELECT ts, metrics, dtcs, latitude, longitude, gps_speed
         FROM telemetry_samples WHERE device_id = $1 ORDER BY ts DESC LIMIT 1`,
      [device.id],
    );
    const s = rows[0];
    const allowed = locationAllowed(request.session, device);
    // Zona de privacidade do dono: a última posição dentro dela não aparece
    const hidden = allowed && s && insideZones(s.latitude, s.longitude, await loadZones(pool, device.user_id));
    // Último valor válido (número diferente de zero; rotação a partir de 300) de cada sinal nas últimas 24 h: com o carro sem
    // transmitir, a tela mostra estes em vez de "—" ou do zero do motor desligado, com o horário.
    const { rows: valid } = await pool.query(
      `SELECT DISTINCT ON (e.key) e.key, (e.value #>> '{}')::float AS v, t.ts
         FROM (SELECT ts, metrics FROM telemetry_samples
                WHERE device_id = $1 AND ts > now() - interval '24 hours'
                ORDER BY ts DESC LIMIT 20000) t,
              jsonb_each(t.metrics) e
        WHERE jsonb_typeof(e.value) = 'number' AND (e.value #>> '{}')::float <> 0
          -- Rotação abaixo da marcha lenta é o motor parando, não um valor útil
          AND NOT (e.key IN ('rpm', 'can_rpm') AND (e.value #>> '{}')::float < 300)
        ORDER BY e.key, t.ts DESC`,
      [device.id],
    );
    return {
      locationAllowed: allowed,
      device: publicDevice(device),
      lastValid: Object.fromEntries(valid.map((r) => [r.key, { v: r.v, t: r.ts }])),
      latest: s ? {
        ts: s.ts,
        metrics: s.metrics,
        dtcs: s.dtcs,
        gps: !allowed || hidden || s.latitude === null ? null : { lat: s.latitude, lon: s.longitude, speedKmh: s.gps_speed },
      } : null,
    };
  });

  /**
   * Itens, registros e hodômetro atual de cada veículo: Map(id → maintenanceOverview). Os documentos do carro só vão
   * para quem pode ver os dados pessoais do veículo ([docsFor], a mesma regra da localização).
   */
  /** Viagens guardadas desde a troca de óleo mais antiga entre os itens do óleo (vazio se não houver item do óleo). */
  async function oilTrips(deviceId, its, recs) {
    const oilIds = new Set(its.filter((i) => i.wear === 'engine_oil').map((i) => i.id));
    const lastChanges = [...oilIds].map((id) => Math.max(-Infinity, ...recs.filter((r) => r.itemId === id).map((r) => r.ts)))
      .filter(Number.isFinite);
    if (!lastChanges.length) return [];
    const { rows } = await pool.query(
      `SELECT (extract(epoch FROM started) * 1000)::bigint AS started, km, engine_s, idle_s, cold_s, high_rpm_s
         FROM trips WHERE device_id = $1 AND started >= to_timestamp($2 / 1000.0)`,
      [deviceId, Math.min(...lastChanges)],
    );
    return rows.map((r) => ({
      started: Number(r.started), km: r.km, engineS: r.engine_s, idleS: r.idle_s, coldS: r.cold_s, highS: r.high_rpm_s,
    }));
  }

  async function loadMaintenance(ids, docsFor = () => false) {
    if (!ids.length) return new Map();
    const [items, records, odo] = await Promise.all([
      pool.query(`SELECT device_id, local_id, name, interval_km, interval_months, next_km, next_at, notes, kind,
                         wear, oil_viscosity, oil_api_min
                    FROM maintenance_items WHERE device_id = ANY($1::uuid[])`, [ids]),
      pool.query(`SELECT device_id, local_id, item_local_id, ts, odometer_km, cost, oil_viscosity, oil_base, oil_api
                    FROM maintenance_records WHERE device_id = ANY($1::uuid[])`, [ids]),
      pool.query(`SELECT d.id, coalesce(d.odometer_km, (s.metrics->>'odometer_km')::float) AS km
                    FROM devices d LEFT JOIN LATERAL (
                      SELECT metrics FROM telemetry_samples t WHERE t.device_id = d.id AND t.metrics ? 'odometer_km' ORDER BY ts DESC LIMIT 1
                    ) s ON true WHERE d.id = ANY($1::uuid[])`, [ids]),
    ]);
    const out = new Map();
    for (const id of ids) {
      const docs = docsFor(id);
      const mine = items.rows.filter((r) => r.device_id === id && (docs || r.kind !== 'document'));
      if (!mine.length) continue;
      const its = mine.map((r) => ({
        id: Number(r.local_id), name: r.name, intervalKm: r.interval_km, intervalMonths: r.interval_months,
        nextKm: r.next_km, nextAt: r.next_at ? r.next_at.getTime() : null, notes: r.notes, kind: r.kind,
        wear: r.wear, oilViscosity: r.oil_viscosity, oilApiMin: r.oil_api_min,
      }));
      const kept = new Set(its.map((i) => i.id));
      const recs = records.rows.filter((r) => r.device_id === id && kept.has(Number(r.item_local_id))).map((r) => ({
        id: Number(r.local_id), itemId: Number(r.item_local_id), ts: r.ts.getTime(), odometerKm: r.odometer_km, cost: r.cost,
        oilViscosity: r.oil_viscosity, oilBase: r.oil_base, oilApi: r.oil_api,
      }));
      const km = odo.rows.find((r) => r.id === id)?.km ?? null;
      out.set(id, { ...maintenanceOverview(its, recs, km, Date.now(), await oilTrips(id, its, recs)), odometerKm: km });
    }
    return out;
  }

  // Resumo de cada veículo para a página inicial: situação, falhas e abastecimentos do mês.
  app.get('/internal/devices/overview', { preValidation: requireReady }, async (request) => {
    const { user } = request.session;
    const { rows } = await pool.query(
      `SELECT d.id, d.user_id, d.name, d.last_seen_at, u.username AS owner, d.odometer_km AS device_odometer, d.computer, d.computer_at,
              s.ts AS latest_ts, coalesce(s.dtcs, '{}') AS dtcs,
              (s.metrics->>'odometer_km')::float AS odometer_km
         FROM devices d JOIN users u ON u.id = d.user_id
         LEFT JOIN LATERAL (
           SELECT ts, dtcs, metrics FROM telemetry_samples t WHERE t.device_id = d.id ORDER BY ts DESC LIMIT 1
         ) s ON true
        WHERE (d.user_id = $1 OR $2) AND d.paired_at IS NOT NULL AND d.revoked_at IS NULL
          AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM mechanic_devices m WHERE m.user_id = $3 AND m.device_id = d.id))
        ORDER BY d.last_seen_at DESC NULLS LAST LIMIT 24`,
      [user.tenantId, user.role === 'superadmin', user.role === 'mechanic' ? user.id : null],
    );
    const ids = rows.map((r) => r.id);
    const fuel = ids.length ? (await pool.query(
      `SELECT device_id, local_id, ts, odometer_km, liters, total_price, fuel_type, full_tank, removed_at
         FROM fuel_ups WHERE device_id = ANY($1::uuid[]) ORDER BY ts`,
      [ids],
    )).rows : [];
    const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit' }).format(new Date());
    const owners = new Map(rows.map((r) => [r.id, r.user_id]));
    const maint = await loadMaintenance(ids, (id) => locationAllowed(request.session, { user_id: owners.get(id) }));
    return {
      month,
      vehicles: rows.map((r) => {
        const mine = fuel.filter((f) => f.device_id === r.id && f.removed_at === null);
        const lastFuelOdometer = [...mine].reverse().find((f) => f.odometer_km !== null)?.odometer_km ?? null;
        const items = mine.map((f) => ({
          ts: f.ts.getTime(), odometerKm: f.odometer_km, liters: f.liters, totalPrice: f.total_price, fuelType: f.fuel_type, fullTank: f.full_tank,
        }));
        const summary = fuelSummary(items);
        return {
          id: r.id, name: r.name, owner: r.owner, lastSeenAt: r.last_seen_at, latestTs: r.latest_ts,
          dtcs: r.dtcs,
          // Hodômetro atual (painel ou app); sem ele, o do último abastecimento, marcado como tal.
          odometerKm: r.device_odometer ?? r.odometer_km ?? lastFuelOdometer,
          odometerFromFuelUp: r.device_odometer === null && r.odometer_km === null && lastFuelOdometer !== null,
          avgKmPerL: summary.avgKmPerL, monthCost: summary.costByMonth[month] ?? 0,
          // Último retrato do computador de bordo enviado pelo app (null se nunca enviou).
          computer: r.computer ? { ...r.computer, at: r.computer_at } : null,
          maintenanceDue: maint.get(r.id)?.due ?? 0,
          maintenanceSoon: maint.get(r.id)?.soon ?? 0,
        };
      }),
    };
  });

  // Viagens: as recentes (ainda com amostras) montadas na hora; as demais, do resumo guardado em `trips`, que fica
  // depois da limpeza das amostras. `stored` = a viagem não tem mais as leituras (só o resumo e o percurso simplificado).
  app.get('/internal/devices/:id/trips', {
    preValidation: requireReady,
    schema: {
      params: uuidParam,
      querystring: {
        type: 'object',
        additionalProperties: false,
        properties: {
          // tripId: só aquela viagem (a página da viagem)
          tripId: { type: 'string', pattern: '^[0-9]{1,15}$' },
          page: pageNumberSchema,
          pageSize: pageSizeSchema,
        },
      },
    },
  }, async (request) => {
    const device = await loadDevice(request);
    const tripId = request.query.tripId ?? null;
    const toTrip = (r) => {
      const km = r.km ?? 0;
      const liters = r.liters ?? 0;
      return {
        id: Number(r.trip_id), start: r.started, end: r.ended,
        minutes: Math.round((r.ended - r.started) / 60000), km, liters,
        kmPerL: liters > 0.05 && km > 0.5 ? km / liters : null, maxSpeed: r.max_speed, maxCoolant: r.max_coolant,
        stored: Boolean(r.stored),
      };
    };
    const thumbFor = async (id) => {
      if (!locationAllowed(request.session, device)) return null;
      const { rows: [r] } = await pool.query('SELECT route FROM trips WHERE device_id = $1 AND trip_id = $2::bigint', [device.id, id]);
      if (!Array.isArray(r?.route)) return null;
      return routeThumb(clipRoute(r.route.map(([lon, lat]) => ({ lon, lat })), await loadZones(pool, device.user_id)));
    };
    if (tripId) {
      // Uma viagem só: das amostras, se ainda existirem; senão, do resumo guardado. Junto vão as falhas lidas nela.
      const live = (await pool.query(TRIP_AGGREGATE('trip_id = $2::bigint'), [device.id, tripId])).rows;
      if (live.length) {
        const dtcs = (await pool.query(
          `SELECT DISTINCT unnest(dtcs) AS code FROM telemetry_samples WHERE device_id = $1 AND trip_id = $2::bigint ORDER BY code`,
          [device.id, tripId],
        )).rows.map((r) => r.code);
        // Nota de direção, eventos e corridas; a posição dos eventos só vai pelo percurso (que confere a permissão)
        const one = live.map(toTrip);
        if (one[0]) one[0].thumb = await thumbFor(tripId);
        return { dtcs, trips: one, driving: withoutPositions(await tripDriving(pool, device.id, tripId)) };
      }
      const kept = (await pool.query(
        `SELECT trip_id, started, ended, km, liters, max_speed, max_coolant, dtcs, driving, true AS stored
           FROM trips WHERE device_id = $1 AND trip_id = $2::bigint`,
        [device.id, tripId],
      )).rows;
      const one = kept.map(toTrip);
      if (one[0]) one[0].thumb = await thumbFor(tripId);
      return { dtcs: kept[0]?.dtcs ?? [], trips: one, driving: withoutPositions(kept[0]?.driving ?? null) };
    }
    // Lista: as viagens com amostras nos últimos 2 dias saem na hora (o worker resume as dos últimos 3 a cada hora);
    // as outras, do resumo guardado, marcadas se as amostras já foram apagadas.
    const recent = `trip_id IN (SELECT DISTINCT trip_id FROM telemetry_samples
      WHERE device_id = $1 AND trip_id IS NOT NULL AND ts > now() - interval '2 days')`;
    const union = `WITH live AS (${TRIP_AGGREGATE(recent)}),
      kept AS (
        SELECT t.trip_id, t.started, t.ended, t.max_speed, t.max_coolant, t.samples, t.km, t.liters,
               NOT EXISTS (SELECT 1 FROM telemetry_samples x WHERE x.device_id = $1 AND x.trip_id = t.trip_id) AS stored
          FROM trips t WHERE t.device_id = $1 AND t.trip_id NOT IN (SELECT trip_id FROM live)),
      todas AS (
        SELECT trip_id, started, ended, max_speed, max_coolant, km, liters, false AS stored FROM live
        UNION ALL SELECT trip_id, started, ended, max_speed, max_coolant, km, liters, stored FROM kept)`;
    const { rows, pagination } = await paged(pool, {
      countSql: `${union} SELECT count(*)::int AS total FROM todas`,
      listSql: `${union} SELECT * FROM todas ORDER BY started DESC`,
      params: [device.id],
      page: request.query.page,
      pageSize: request.query.pageSize ?? '50',
    });
    const trips = rows.map(toTrip);
    // Miniatura do percurso de cada viagem (do resumo guardado): só o desenho, sem coordenadas, sem as zonas de
    // privacidade do dono e só para quem pode ver a posição
    if (trips.length && locationAllowed(request.session, device)) {
      const zones = await loadZones(pool, device.user_id);
      const { rows: routes } = await pool.query(
        'SELECT trip_id, route FROM trips WHERE device_id = $1 AND trip_id = ANY($2::bigint[]) AND route IS NOT NULL',
        [device.id, trips.map((t) => t.id)],
      );
      const byId = new Map(routes.map((r) => [Number(r.trip_id), r.route]));
      trips.forEach((t) => {
        const route = byId.get(t.id);
        if (!Array.isArray(route)) return;
        const pts = clipRoute(route.map(([lon, lat]) => ({ lon, lat })), zones);
        t.thumb = routeThumb(pts);
      });
    }
    return { trips, pagination };
  });

  // Quadro Desempenho do veículo: melhor e última corrida de cada faixa (0 a 100 km/h, retomadas, frenagem de 100 a 0).
  app.get('/internal/devices/:id/performance', { preValidation: requireReady, schema: { params: uuidParam } }, async (request) => {
    const device = await loadDevice(request);
    return devicePerformance(pool, device.id);
  });

  // Pressão dos pneus: o último retrato mandado pelo app e o resumo de cada dia por roda (pressão a frio, kPa).
  app.get('/internal/devices/:id/tires', {
    preValidation: requireReady,
    schema: {
      params: uuidParam,
      querystring: {
        type: 'object',
        additionalProperties: false,
        properties: { days: { type: 'string', pattern: '^[0-9]{1,4}$' } },
      },
    },
  }, async (request) => {
    const days = request.query.days === undefined ? 30 : Number(request.query.days);
    if (days < 7 || days > 1100) throw fail(400, 'invalid_request');
    const device = await loadDevice(request);
    const [snap, rows] = await Promise.all([
      pool.query('SELECT tires, (extract(epoch FROM tires_at) * 1000)::bigint AS at FROM devices WHERE id = $1', [device.id]),
      pool.query(
        `SELECT to_char(day, 'YYYY-MM-DD') AS day, pos, min_kpa, max_kpa, max_temp_c
           FROM tire_days WHERE device_id = $1 AND day >= current_date - make_interval(days => $2) ORDER BY day, pos`,
        [device.id, days],
      ),
    ]);
    const s = snap.rows[0];
    return {
      tires: s?.tires ?? null,
      at: s?.at == null ? null : Number(s.at),
      days: rows.rows.map((r) => ({ day: r.day, pos: r.pos, minKpa: r.min_kpa, maxKpa: r.max_kpa, maxTempC: r.max_temp_c })),
    };
  });

  // Saúde do carro ao longo do tempo: o resumo diário (guardado além da limpeza das amostras).
  app.get('/internal/devices/:id/health', {
    preValidation: requireReady,
    schema: {
      params: uuidParam,
      querystring: {
        type: 'object',
        additionalProperties: false,
        properties: { days: { type: 'string', pattern: '^[0-9]{1,4}$' } },
      },
    },
  }, async (request) => {
    const days = request.query.days === undefined ? 365 : Number(request.query.days);
    if (days < 7 || days > 1100) throw fail(400, 'invalid_request');
    const device = await loadDevice(request);
    const { rows } = await pool.query(
      `SELECT to_char(day, 'YYYY-MM-DD') AS day, samples, km, liters, coolant_warm_avg, coolant_max, stft_warm_avg, stft_idle_avg,
              idle_rpm_avg, volts_off_avg, volts_off_min, volts_running_avg, lambda_post_avg, lambda_post_sd, mil_on, dtc_max
         FROM health_daily WHERE device_id = $1 AND day >= current_date - make_interval(days => $2) ORDER BY day`,
      [device.id, days],
    );
    // Pré-diagnóstico por viagem (as mais recentes de cada checagem), as partes zeradas e o resumo diário de cada
    // checagem (mediana e viagens) para o desgaste lento
    const [checks, resets, wear] = await Promise.all([
      pool.query(
        `SELECT check_id, trip_id, (extract(epoch FROM at) * 1000)::bigint AS at, value, flagged, severe FROM (
           SELECT *, row_number() OVER (PARTITION BY check_id ORDER BY at DESC) AS n FROM health_trips WHERE device_id = $1) x
          WHERE n <= $2 ORDER BY check_id, at`,
        [device.id, HEALTH_TRIPS_PER_CHECK],
      ),
      pool.query('SELECT subsystem, (extract(epoch FROM at) * 1000)::bigint AS at FROM health_resets WHERE device_id = $1', [device.id]),
      pool.query(
        `SELECT check_id, to_char((at AT TIME ZONE '${HEALTH_TZ}')::date, 'YYYY-MM-DD') AS day,
                percentile_cont(0.5) WITHIN GROUP (ORDER BY value) AS median, count(*)::int AS trips
           FROM health_trips WHERE device_id = $1 AND at >= now() - make_interval(days => $2)
          GROUP BY check_id, 2 ORDER BY check_id, 2`,
        [device.id, HEALTH_WEAR_DAYS],
      ),
    ]);
    const n = (v) => (v == null ? null : Number(v));
    return {
      trips: checks.rows.map((r) => ({
        check: r.check_id, trip: Number(r.trip_id), at: Number(r.at), value: r.value, flagged: r.flagged, severe: r.severe,
      })),
      resets: Object.fromEntries(resets.rows.map((r) => [r.subsystem, Number(r.at)])),
      wear: wear.rows.map((r) => ({ check: r.check_id, day: r.day, median: r.median, trips: r.trips })),
      days: rows.map((r) => ({
        day: r.day, samples: r.samples, km: n(r.km), liters: n(r.liters),
        coolantWarmAvg: n(r.coolant_warm_avg), coolantMax: n(r.coolant_max),
        stftWarmAvg: n(r.stft_warm_avg), stftIdleAvg: n(r.stft_idle_avg), idleRpmAvg: n(r.idle_rpm_avg),
        voltsOffAvg: n(r.volts_off_avg), voltsOffMin: n(r.volts_off_min), voltsRunningAvg: n(r.volts_running_avg),
        lambdaPostAvg: n(r.lambda_post_avg), lambdaPostSd: n(r.lambda_post_sd), milOn: r.mil_on, dtcMax: r.dtc_max,
      })),
    };
  });

  // Saúde do adaptador (ESP32) e do app: o último estado mandado pelo app (null se ainda não mandou).
  app.get('/internal/devices/:id/status', {
    preValidation: requireReady,
    schema: { params: uuidParam },
  }, async (request) => {
    const device = await loadDevice(request);
    const { rows } = await pool.query('SELECT payload, updated_at FROM device_status WHERE device_id = $1', [device.id]);
    return rows.length ? { ...rows[0].payload, updatedAt: rows[0].updated_at } : { updatedAt: null };
  });

  // Manutenção espelhada do app, com a situação de cada item pelo hodômetro mais recente.
  app.get('/internal/devices/:id/maintenance', { preValidation: requireReady, schema: { params: uuidParam } }, async (request) => {
    const device = await loadDevice(request);
    const data = await loadMaintenance([device.id], () => locationAllowed(request.session, device));
    return data.get(device.id) ?? maintenanceOverview([], [], null);
  });

  // Leituras de uma viagem, em ordem, para reproduzir nos mostradores do painel (só leitura).
  // Viagem longa é resumida: no máximo REPLAY_MAX_SAMPLES leituras, sempre com a primeira e a última.
  app.get('/internal/devices/:id/trips/:tripId/samples', {
    preValidation: requireReady,
    schema: {
      params: {
        type: 'object',
        required: ['id', 'tripId'],
        additionalProperties: false,
        properties: { id: uuidParam.properties.id, tripId: { type: 'string', pattern: '^[0-9]{1,15}$' } },
      },
    },
  }, async (request) => {
    const device = await loadDevice(request);
    const tripId = request.params.tripId;
    const { rows: [{ total }] } = await pool.query(
      'SELECT count(*)::int AS total FROM telemetry_samples WHERE device_id = $1 AND trip_id = $2::bigint',
      [device.id, tripId],
    );
    if (!total) throw fail(404, 'not_found');
    const step = Math.max(1, Math.ceil(total / REPLAY_MAX_SAMPLES));
    const { rows } = await pool.query(
      `SELECT ts, metrics, dtcs, gps_speed, gps_accuracy FROM (
         SELECT ts, metrics, coalesce(dtcs, '{}') AS dtcs, gps_speed, gps_accuracy, row_number() OVER (ORDER BY ts) AS n, count(*) OVER () AS c
           FROM telemetry_samples WHERE device_id = $1 AND trip_id = $2::bigint
       ) t WHERE n % $3 = 1 OR $3 = 1 OR n = c ORDER BY ts`,
      [device.id, tripId, step],
    );
    return {
      trip: { id: Number(tripId), start: rows[0].ts, end: rows[rows.length - 1].ts, total },
      step,
      // Do GPS só a velocidade e a precisão (sem posição): servem ao campo "Vel. GPS".
      samples: rows.map((r) => ({
        ts: r.ts, metrics: r.metrics, dtcs: r.dtcs,
        gps: r.gps_speed === null ? null : { speedKmh: r.gps_speed, accuracyM: r.gps_accuracy },
      })),
    };
  });

  // Exportar a viagem (CSV, GPX, VBO e KML, montados pelo painel): as leituras inteiras, até o mesmo limite da simulação.
  // As posições só vão para quem pode ver a localização (nunca para o mecânico nem para o Super Admin em conta alheia).
  app.get('/internal/devices/:id/trips/:tripId/export', {
    preValidation: requireReady,
    schema: {
      params: {
        type: 'object',
        required: ['id', 'tripId'],
        additionalProperties: false,
        properties: { id: uuidParam.properties.id, tripId: { type: 'string', pattern: '^[0-9]{1,15}$' } },
      },
    },
  }, async (request) => {
    const device = await loadDevice(request);
    const allowed = locationAllowed(request.session, device);
    const tripId = request.params.tripId;
    const { total, step, rows } = await tripExportPoints(pool, device.id, tripId, { withPosition: allowed, max: REPLAY_MAX_SAMPLES });
    if (!total) throw fail(404, 'not_found');
    const samples = rows.map((r) => ({
      ts: r.ts, metrics: r.metrics, dtcs: r.dtcs, gpsSpeed: r.gps_speed, gpsAccuracy: r.gps_accuracy,
      ...(allowed ? { lat: r.latitude, lon: r.longitude } : {}),
    }));
    return {
      trip: { id: Number(tripId), start: rows[0].ts, end: rows[rows.length - 1].ts, total },
      step,
      locationAllowed: allowed,
      // Leitura central das exportações (CSV, GPX e o que vier): a zona de privacidade vale para qualquer formato
      samples: allowed ? maskPositions(samples, await loadZones(pool, device.user_id)) : samples,
    };
  });

  // Códigos de falha que o app enviou: quando apareceram e se ainda estão na leitura mais recente.
  app.get('/internal/devices/:id/faults', { preValidation: requireReady, schema: { params: uuidParam } }, async (request) => {
    const device = await loadDevice(request);
    const { rows } = await pool.query(
      `SELECT code, min(ts) AS first_seen, max(ts) AS last_seen, count(*)::int AS readings
         FROM telemetry_samples, unnest(dtcs) AS code
        WHERE device_id = $1 GROUP BY code ORDER BY last_seen DESC LIMIT 100`,
      [device.id],
    );
    const latest = (await pool.query('SELECT dtcs FROM telemetry_samples WHERE device_id = $1 ORDER BY ts DESC LIMIT 1', [device.id])).rows[0];
    const active = new Set(latest?.dtcs ?? []);
    // Monitores de prontidão (0101, bytes B, C e D): a leitura mais recente que os trouxe (o app lê no ciclo de
    // diagnóstico, não em toda amostra); o painel decodifica com os mesmos nomes do app
    const ready = (await pool.query(
      `SELECT ts, metrics->'readiness_b' AS b, metrics->'readiness_c' AS c, metrics->'readiness_d' AS d
         FROM telemetry_samples WHERE device_id = $1 AND metrics ? 'readiness_b' AND metrics ? 'readiness_c' AND metrics ? 'readiness_d'
        ORDER BY ts DESC LIMIT 1`,
      [device.id],
    )).rows[0];
    const byte = (v) => (Number.isInteger(v) && v >= 0 && v <= 255 ? v : null);
    const readiness = ready && [ready.b, ready.c, ready.d].every((v) => byte(v) != null)
      ? { b: ready.b, c: ready.c, d: ready.d, at: ready.ts }
      : null;
    return {
      faults: rows.map((r) => ({ code: r.code, firstSeen: r.first_seen, lastSeen: r.last_seen, readings: r.readings, active: active.has(r.code) })),
      readiness,
    };
  });

  app.get('/internal/devices/:id/fuel-ups', { preValidation: requireReady, schema: { params: uuidParam } }, async (request) => {
    const device = await loadDevice(request);
    const { rows } = await pool.query(
      `SELECT local_id, ts, odometer_km, liters, total_price, price_per_liter, fuel_type, ethanol_pct, full_tank, removed_at
         FROM fuel_ups WHERE device_id = $1 ORDER BY ts`,
      [device.id],
    );
    const items = rows.map((r) => ({
      id: Number(r.local_id), ts: r.ts.getTime(), odometerKm: r.odometer_km, liters: r.liters, totalPrice: r.total_price,
      pricePerLiter: r.price_per_liter, fuelType: r.fuel_type, ethanolPct: r.ethanol_pct, fullTank: r.full_tank,
      removedAt: r.removed_at ? r.removed_at.getTime() : null,
    }));
    // Os removidos no app aparecem na lista, marcados, mas não entram nas contas.
    const summary = fuelSummary(items.filter((f) => f.removedAt === null));
    return { items: items.reverse().slice(0, 100), summary, removedDays: FUEL_REMOVED_DAYS };
  });

  // Resumo: tanque atual, gasolina × etanol e uso (as mesmas contas da tela Resumo do app).
  app.get('/internal/devices/:id/summary', { preValidation: requireReady, schema: { params: uuidParam } }, async (request) => {
    const device = await loadDevice(request);
    const [fuel, trips, health, info] = await Promise.all([
      pool.query(
        `SELECT ts, odometer_km, liters, total_price, price_per_liter, fuel_type, ethanol_pct, full_tank
           FROM fuel_ups WHERE device_id = $1 AND removed_at IS NULL ORDER BY ts`,
        [device.id],
      ),
      // Viagens montadas das amostras guardadas: distância e combustível somados no tempo (como a aba Viagens).
      // Para o comparativo de combustíveis, o uso de cada viagem: cada amostra vale até a seguinte (em até 30 s) com o
      // motor ligado, as mesmas regras do app (FuelComparison.useFromSamples).
      pool.query(
        `WITH s AS (
           SELECT trip_id, ts, (metrics->>'derived.fuelLph')::float AS lph,
                  -- Velocidade do carro (escuta CAN, senão a central) vezes o fator do GPS, como na aba Viagens
                  coalesce((metrics->>'can_speed')::float, (metrics->>'speed')::float)
                    * coalesce((metrics->>'derived.speedFactor')::float, 1) AS speed,
                  coalesce((metrics->>'rpm')::float, (metrics->>'can_rpm')::float) AS rpm, (metrics->>'can_ac')::float AS ac,
                  extract(epoch FROM ts - lag(ts) OVER (PARTITION BY trip_id ORDER BY ts)) AS dt,
                  extract(epoch FROM lead(ts) OVER (PARTITION BY trip_id ORDER BY ts) - ts) AS dn
             FROM telemetry_samples WHERE device_id = $1 AND trip_id IS NOT NULL)
         SELECT min(ts) AS started, max(ts) AS ended,
                coalesce(sum(CASE WHEN dt <= 30 THEN coalesce(speed, 0) * dt / 3600 END), 0) AS km,
                coalesce(sum(CASE WHEN dt <= 30 THEN coalesce(lph, 0) * dt / 3600 END), 0) AS liters,
                coalesce(sum(CASE WHEN dn > 0 AND dn <= 30 AND rpm > 300 THEN dn END), 0) AS engine_s,
                coalesce(sum(CASE WHEN dn > 0 AND dn <= 30 AND rpm > 300 AND coalesce(speed, 0) < 1 THEN dn END), 0) AS idle_s,
                CASE WHEN bool_or(ac IS NOT NULL) THEN
                  coalesce(sum(CASE WHEN dn > 0 AND dn <= 30 AND rpm > 300 AND ac >= 0.5 THEN dn END), 0) END AS ac_s,
                CASE WHEN bool_or(speed IS NOT NULL) THEN
                  coalesce(sum(CASE WHEN dn > 0 AND dn <= 30 AND rpm > 300 AND speed >= ${FAST_KMH} THEN speed * dn / 3600 END), 0) END AS fast_km
           FROM s GROUP BY trip_id`,
        [device.id],
      ),
      pool.query('SELECT coalesce(sum(km), 0) AS km, coalesce(sum(liters), 0) AS liters FROM health_daily WHERE device_id = $1', [device.id]),
      pool.query(
        `SELECT coalesce(d.odometer_km, (SELECT (metrics->>'odometer_km')::float FROM telemetry_samples
                  WHERE device_id = d.id AND metrics ? 'odometer_km' ORDER BY ts DESC LIMIT 1)) AS odometer,
                (SELECT (metrics->>'dash.tankL')::float FROM telemetry_samples
                  WHERE device_id = d.id AND metrics ? 'dash.tankL' ORDER BY ts DESC LIMIT 1) AS tank,
                extract(epoch FROM date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo') * 1000 AS month_start
           FROM devices d WHERE d.id = $1`,
        [device.id],
      ),
    ]);
    const items = fuel.rows.map((r) => ({
      ts: r.ts.getTime(), odometerKm: r.odometer_km, liters: r.liters, totalPrice: r.total_price,
      pricePerLiter: r.price_per_liter, fuelType: r.fuel_type, ethanolPct: r.ethanol_pct, fullTank: r.full_tank,
    }));
    const now = Date.now();
    const list = trips.rows.map((r) => ({ start: r.started.getTime(), end: r.ended.getTime(), km: r.km, liters: r.liters }));
    const period = (from) => {
      const t = list.filter((x) => x.start >= from);
      return {
        km: t.reduce((s, x) => s + x.km, 0), trips: t.length,
        drivingS: t.reduce((s, x) => s + (x.end - x.start) / 1000, 0), litersEst: t.reduce((s, x) => s + x.liters, 0),
      };
    };
    const monthStart = Number(info.rows[0].month_start);
    const since = items.length ? items[items.length - 1].ts : null;
    // Tudo: km e litros do resumo diário (guardado além da limpeza); viagens e tempo, das amostras guardadas
    const kept = period(-Infinity);
    const usage = {
      week: period(now - 7 * 864e5), month: period(monthStart), monthStart,
      total: { ...kept, km: Math.max(kept.km, Number(health.rows[0].km)), litersEst: Math.max(kept.litersEst, Number(health.rows[0].liters)) },
      km30: period(now - 30 * 864e5).km,
      firstTripTs: list.length ? Math.min(...list.map((x) => x.start)) : null,
      kmSinceFuelUpTrips: since === null ? null : period(since).km,
    };
    const litersSince = since === null ? 0 : list.filter((x) => x.start >= since).reduce((s, x) => s + x.liters, 0);
    const capacity = info.rows[0].tank > 0 ? info.rows[0].tank : 48;
    const uses = trips.rows.map((r) => ({
      start: r.started.getTime(), km: r.km, engineS: r.engine_s, idleS: r.idle_s, acS: r.ac_s, fastKm: r.fast_km,
    }));
    return {
      ...consumptionReport(items, usage, info.rows[0].odometer, litersSince, capacity, now),
      comparison: fuelComparison(items, uses, capacity),
      retentionDays: config.retentionDays,
    };
  });

  app.get('/internal/devices/:id/history', {
    preValidation: requireReady,
    schema: {
      params: uuidParam,
      querystring: {
        type: 'object',
        required: ['metric'],
        additionalProperties: false,
        properties: {
          metric: { type: 'string', pattern: '^[A-Za-z0-9_.-]{1,48}$' },
          hours: { type: 'string', pattern: '^(1|6|24|168)$' },
          minutes: { type: 'string', pattern: '^(5|15|60|360|1440|10080)$' },
        },
      },
    },
  }, async (request) => {
    const device = await loadDevice(request);
    const minutes = request.query.minutes ? Number(request.query.minutes) : Number(request.query.hours) * 60;
    if (!minutes) throw fail(400, 'invalid_request');
    const bucketSeconds = Math.max(1, Math.ceil((minutes * 60) / 300));
    const { rows } = await pool.query(
      `SELECT date_bin(make_interval(secs => $3), ts, 'epoch'::timestamptz) AS bucket,
              avg((metrics->>$2)::double precision) AS value
         FROM telemetry_samples
        WHERE device_id = $1 AND ts > now() - make_interval(mins => $4) AND metrics ? $2
        GROUP BY bucket ORDER BY bucket`,
      [device.id, request.query.metric, bucketSeconds, minutes],
    );
    return { bucketSeconds, points: rows.map((r) => ({ t: r.bucket, v: r.value })) };
  });

  app.get('/internal/devices/:id/route', {
    preValidation: requireReady,
    schema: {
      params: uuidParam,
      querystring: {
        type: 'object',
        required: ['minutes'],
        additionalProperties: false,
        properties: {
          minutes: { type: 'string', pattern: '^(60|1440|10080)$' },
          tripId: { type: 'string', pattern: '^[0-9]{1,15}$' },
          snap: { type: 'string', pattern: '^(0|1)$' },
        },
      },
    },
  }, async (request) => {
    const device = await loadDevice(request);
    if (!locationAllowed(request.session, device)) throw fail(403, 'location_restricted');
    const minutes = Number(request.query.minutes);
    const tripId = request.query.tripId ?? null;
    const { rows: trips } = await pool.query(
      `SELECT trip_id AS id, min(ts) AS start FROM telemetry_samples
        WHERE device_id = $1 AND latitude IS NOT NULL AND trip_id IS NOT NULL AND ts > now() - make_interval(mins => $2)
        GROUP BY trip_id ORDER BY start DESC LIMIT 100`,
      [device.id, minutes],
    );
    // Sem viagem escolhida vale o período; com viagem, ela inteira dentro da retenção.
    const scope = `device_id = $1 AND latitude IS NOT NULL AND longitude IS NOT NULL
      AND ($2::bigint IS NULL OR trip_id = $2::bigint) AND ($2::bigint IS NOT NULL OR ts > now() - make_interval(mins => $3))`;
    const { rows: [{ total }] } = await pool.query(`SELECT count(*)::int AS total FROM telemetry_samples WHERE ${scope}`, [device.id, tripId, minutes]);
    const step = Math.max(1, Math.ceil(total / ROUTE_MAX_POINTS));
    let { rows } = await pool.query(
      `SELECT ts, latitude, longitude, speed, accuracy, estimated, rpm, kmpl, coolant FROM (
         SELECT ts, latitude, longitude, COALESCE((metrics->>'speed')::double precision, gps_speed) AS speed,
                COALESCE(gps_accuracy, CASE WHEN jsonb_typeof(metrics->'derived.estAccuracyM') = 'number'
                  THEN (metrics->>'derived.estAccuracyM')::double precision END) AS accuracy,
                (jsonb_typeof(metrics->'derived.positionEstimated') = 'number'
                  AND (metrics->>'derived.positionEstimated')::double precision = 1) IS TRUE AS estimated,
                (metrics->>'rpm')::double precision AS rpm, (metrics->>'derived.instantKmPerL')::double precision AS kmpl,
                (metrics->>'coolant_temp')::double precision AS coolant,
                row_number() OVER (ORDER BY ts) AS n, count(*) OVER () AS c
           FROM telemetry_samples WHERE ${scope}
       ) t WHERE n % $4 = 1 OR $4 = 1 OR n = c ORDER BY ts`,
      [device.id, tripId, minutes, step],
    );
    // Viagem cujas amostras a limpeza já apagou: o percurso simplificado guardado em `trips`.
    let stored = false;
    // Eventos de direção da viagem (marcadores no mapa): todos, mesmo com o traço reduzido
    let events = [];
    if (tripId && total) events = (await tripDriving(pool, device.id, tripId))?.events ?? [];
    if (tripId && !total) {
      const kept = (await pool.query('SELECT route, driving FROM trips WHERE device_id = $1 AND trip_id = $2::bigint', [device.id, tripId])).rows[0];
      events = kept?.driving?.events ?? [];
      if (kept?.route?.length) {
        stored = true;
        rows = kept.route.map(([lon, lat, t, speed, rpm]) => ({
          ts: new Date(t * 1000), latitude: lat, longitude: lon, speed, accuracy: null, estimated: false, rpm, kmpl: null, coolant: null,
        }));
      }
    }
    const gapSeconds = Math.max(60, step * 10);
    // Zona de privacidade do dono: os pontos de dentro somem e o traço é cortado na borda (vale também para o
    // percurso guardado em `trips` e para o encaixe nas ruas, que só recebe os pontos de fora).
    const zones = await loadZones(pool, device.user_id);
    rows = clipRoute(rows, zones, (r) => r.latitude, (r) => r.longitude);
    // Rotação e consumo instantâneo vão junto para o gráfico do trajeto, ligado ao mapa.
    const points = rows.map((r) => ({
      t: r.ts, lat: r.latitude, lon: r.longitude, speed: r.speed, rpm: r.rpm, kmpl: r.kmpl, coolant: r.coolant,
      ...(r.breakBefore ? { breakBefore: true } : {}),
    }));
    // Encaixe nas ruas, só para desenhar. Sem OSRM configurado: "off"; fora do ar: "unavailable".
    let snapped = null;
    let snapStatus = 'off';
    // Com o serviço de mapas, o encaixe só vale com um mapa instalado (sem ele o OSRM fica parado).
    const snapOn = matcher.enabled && (await maps.encaixeInstalado()) !== false;
    if (request.query.snap === '1' && snapOn && rows.length > 1) {
      try {
        // Posição estimada sem GPS entra no encaixe pelo raio da própria precisão (ver map-match.js).
        snapped = clipLegs(await matcher.match(rows.map((r) => ({
          t: r.ts, lat: r.latitude, lon: r.longitude, speed: r.speed, accuracy: r.accuracy, estimated: r.estimated, breakBefore: r.breakBefore,
        })), gapSeconds * 1000), zones);
        snapStatus = 'ok';
      } catch (error) {
        request.log.warn({ err: error }, 'osrm indisponível');
        snapStatus = 'unavailable';
      }
    } else if (request.query.snap === '1' && snapOn) {
      snapStatus = 'ok';
      snapped = [];
    }
    // Eventos de direção: só os com posição, e nenhum dentro da zona de privacidade
    events = events.filter((e) => Number.isFinite(e.lat) && Number.isFinite(e.lon) && !insideZones(e.lat, e.lon, zones));
    return { total: stored ? rows.length : total, stored, gapSeconds, trips, points, events, snapped, snapStatus, snapAvailable: snapOn };
  });

  // Novo código para um dispositivo que já existe (troca de celular, app reinstalado, identificador novo):
  // o histórico continua no mesmo dispositivo. O app atual segue enviando até o novo parear, e aí o
  // token antigo deixa de valer (o pareamento grava um token novo).
  app.post('/internal/devices/:id/pairing-code', { preValidation: [requireManager, requireRecentAuth], schema: { params: uuidParam } }, async (request) => {
    const device = await loadDevice(request);
    if (device.revoked_at) throw fail(409, 'device_is_revoked');
    const code = generatePairingCode();
    await pool.query(
      `UPDATE devices SET pairing_code_hash = $2, pairing_expires_at = now() + make_interval(mins => $3) WHERE id = $1`,
      [device.id, sha256(code), PAIRING_MINUTES],
    );
    await audit(pool, { actor: request.session.impersonatedBy ?? request.session.user.username, action: 'codigo_pareamento_gerado', target: device.id, ip: request.clientIp });
    return { id: device.id, name: device.name, pairingCode: formatPairingCode(code), expiresInMinutes: PAIRING_MINUTES, repair: true };
  });

  app.post('/internal/devices/:id/revoke', { preValidation: [requireManager, requireRecentAuth], schema: { params: uuidParam } }, async (request) => {
    const device = await loadDevice(request);
    await pool.query(
      `UPDATE devices SET revoked_at = COALESCE(revoked_at, now()), token_hash = NULL, pairing_code_hash = NULL WHERE id = $1`,
      [device.id],
    );
    await audit(pool, { actor: request.session.impersonatedBy ?? request.session.user.username, action: 'dispositivo_revogado', target: device.id, ip: request.clientIp });
    return { ok: true };
  });

  app.post('/internal/devices/:id/delete', { preValidation: [requireManager, requireRecentAuth], schema: { params: uuidParam } }, async (request) => {
    const device = await loadDevice(request);
    await pool.query('DELETE FROM devices WHERE id = $1', [device.id]);
    await audit(pool, { actor: request.session.impersonatedBy ?? request.session.user.username, action: 'dispositivo_excluido', target: device.id, ip: request.clientIp });
    return { ok: true };
  });

  const liveCount = new Map();

  // Tempo real via SSE: canal só de descida para o navegador.
  app.get('/internal/devices/:id/live', {
    config: { rateLimit: { max: 60 * config.rateLimitMax, timeWindow: '1 minute' } },
    preValidation: requireReady,
    schema: { params: uuidParam },
  }, async (request, reply) => {
    const device = await loadDevice(request);
    const { user, tokenHash } = request.session;
    const allowed = locationAllowed(request.session, device);
    // Zona de privacidade do dono, relida a cada minuto junto com a sessão
    let zones = allowed ? await loadZones(pool, device.user_id) : [];
    const open = liveCount.get(user.id) ?? 0;
    if (open >= MAX_LIVE_PER_USER) throw fail(429, 'too_many_requests');
    liveCount.set(user.id, open + 1);

    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
      Connection: 'keep-alive',
    });
    // Envia os cabeçalhos já: sem isso, a conexão só abre quando chega o primeiro dado.
    reply.raw.write(': conectado\n\n');
    const send = (sample) => {
      const hidden = allowed && sample.gps && insideZones(sample.gps.lat, sample.gps.lon, zones);
      // gpsHidden: o mapa ao vivo corta o traço em vez de ligar os dois lados da zona
      const out = allowed && !hidden ? sample : { ...sample, gps: null, ...(hidden ? { gpsHidden: true } : {}) };
      reply.raw.write(`event: sample\ndata: ${JSON.stringify(out)}\n\n`);
    };
    live.on(device.id, send);
    const heartbeat = setInterval(() => reply.raw.write(': ping\n\n'), 25000);
    // Logout, revogação de sessão ou conta desativada encerram a transmissão aberta.
    const recheck = setInterval(async () => {
      try {
        const { rowCount } = await pool.query(
          `SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id
            WHERE s.token_hash = $1 AND s.expires_at > now() AND NOT u.disabled`,
          [tokenHash],
        );
        if (!rowCount) reply.raw.destroy();
        else if (allowed) zones = await loadZones(pool, device.user_id);
      } catch { /* banco indisponível: tenta de novo no próximo ciclo */ }
    }, 60000);
    let closed = false;
    reply.raw.on('close', () => {
      if (closed) return;
      closed = true;
      live.off(device.id, send);
      clearInterval(heartbeat);
      clearInterval(recheck);
      const remaining = (liveCount.get(user.id) ?? 1) - 1;
      if (remaining > 0) liveCount.set(user.id, remaining); else liveCount.delete(user.id);
    });
  });
}
