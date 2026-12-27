import { alertUser } from '../alerts.js';
import { saveTires, tiresSchema } from '../tires.js';
import { dashLimitsFrom } from '../dash-limits.js';
import { audit } from '../db.js';
import { fail } from '../errors.js';
import { OIL_BASES } from '../oil-life.js';
import { FUTURE_TOLERANCE_MS, MAX_AGE_MS, sampleSchema } from '../schemas.js';
import { normalizePairingCode, randomToken, sha256 } from '../security.js';
import { MAX_CORRECTIONS, MAX_KNOTS, MAX_OFFSET_DEG, offsetAt, validKnots } from '../track-corrections.js';

const LIVE_MAX_AGE_MS = 5 * 60 * 1000;

/** Métricas do computador de bordo (pc.*) guardadas para o cartão do veículo. */
const COMPUTER_KEYS = ['rangeReserveKm', 'rangeEmptyKm', 'rangeKmPerL', 'fuelUpKm', 'fuelUpKmPerL', 'recentKmPerL', 'tripAKmPerL'];

export default function deviceRoutes(app, { pool, live, limit }) {
  app.post('/api/v1/devices/register', {
    ...limit(10, '15 minutes'),
    schema: {
      body: {
        type: 'object',
        required: ['code', 'installationId'],
        additionalProperties: false,
        properties: {
          code: { type: 'string', minLength: 12, maxLength: 20 },
          installationId: { type: 'string', format: 'uuid' },
          appVersion: { type: 'string', maxLength: 32, pattern: '^[A-Za-z0-9._+-]*$' },
        },
      },
    },
  }, async (request) => {
    const { code, installationId, appVersion } = request.body;
    const token = `obd_dev_${randomToken()}`;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Código de uso único: o UPDATE atômico impede usar o mesmo código duas vezes.
      const { rows } = await client.query(
        `UPDATE devices
            SET token_hash = $1, installation_id = $2, app_version = $3, paired_at = now(), last_seen_at = now(),
                pairing_code_hash = NULL, pairing_expires_at = NULL
          WHERE pairing_code_hash = $4 AND pairing_expires_at > now() AND revoked_at IS NULL
        RETURNING id, user_id, name`,
        [sha256(token), installationId, appVersion ?? null, sha256(normalizePairingCode(code))],
      );
      if (!rows.length) {
        await client.query('ROLLBACK');
        await audit(pool, { action: 'pareamento_recusado', ip: request.clientIp });
        throw fail(401, 'invalid_code');
      }
      // A mesma instalação refez o pareamento nesta conta: o token anterior deixa de valer.
      await client.query(
        `UPDATE devices SET revoked_at = now(), token_hash = NULL
          WHERE user_id = $1 AND installation_id = $2 AND id <> $3 AND revoked_at IS NULL`,
        [rows[0].user_id, installationId, rows[0].id],
      );
      await audit(client, { action: 'dispositivo_pareado', target: rows[0].id, ip: request.clientIp });
      await alertUser(client, rows[0].user_id, 'dispositivo_pareado', { ip: request.clientIp, device: rows[0].name });
      await client.query('COMMIT');
      return { deviceId: rows[0].id, deviceName: rows[0].name, deviceToken: token };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  });

  const requireDevice = async (request) => {
    const header = request.headers.authorization;
    const match = typeof header === 'string' ? /^Bearer (obd_dev_[A-Za-z0-9_-]{20,128})$/.exec(header) : null;
    if (!match) throw fail(401, 'unauthenticated');
    const { rows } = await pool.query(
      `SELECT d.id, d.user_id FROM devices d JOIN users u ON u.id = d.user_id
        WHERE d.token_hash = $1 AND d.revoked_at IS NULL AND NOT u.disabled`,
      [sha256(match[1])],
    );
    if (!rows.length) throw fail(401, 'unauthenticated');
    request.device = rows[0];
  };

  // Único canal de entrada do aparelho. A resposta só confirma a gravação: nunca leva comandos.
  app.post('/api/v1/telemetry', {
    // Limite por token também barra um aparelho com defeito; a chave não guarda o token em claro.
    ...limit(120, '1 minute', (request) => sha256(String(request.headers.authorization ?? request.clientIp)).toString('hex')),
    preValidation: requireDevice,
    schema: {
      body: {
        type: 'object',
        required: ['samples'],
        additionalProperties: false,
        properties: { samples: { type: 'array', minItems: 1, maxItems: 500, items: sampleSchema } },
      },
    },
  }, async (request) => {
    const now = Date.now();
    const accepted = request.body.samples.filter((s) => s.ts <= now + FUTURE_TOLERANCE_MS && s.ts >= now - MAX_AGE_MS);
    const rejected = request.body.samples.length - accepted.length;
    let inserted = 0;
    if (accepted.length) {
      const payload = accepted.map((s) => ({
        seq: s.seq,
        ts: new Date(s.ts).toISOString(),
        trip_id: s.tripId ?? null,
        metrics: s.metrics,
        dtcs: s.dtcs ?? [],
        latitude: s.gps?.lat ?? null,
        longitude: s.gps?.lon ?? null,
        gps_speed: s.gps?.speedKmh ?? null,
        gps_accuracy: s.gps?.accuracyM ?? null,
      }));
      const result = await pool.query(
        `INSERT INTO telemetry_samples (device_id, seq, ts, trip_id, metrics, dtcs, latitude, longitude, gps_speed, gps_accuracy)
         SELECT $1, r.seq, r.ts, r.trip_id, r.metrics,
                ARRAY(SELECT jsonb_array_elements_text(r.dtcs)), r.latitude, r.longitude, r.gps_speed, r.gps_accuracy
           FROM jsonb_to_recordset($2::jsonb) AS r(
                seq bigint, ts timestamptz, trip_id bigint, metrics jsonb, dtcs jsonb,
                latitude double precision, longitude double precision, gps_speed double precision, gps_accuracy double precision)
         ON CONFLICT (device_id, seq) DO NOTHING`,
        [request.device.id, JSON.stringify(payload)],
      );
      inserted = result.rowCount;
      const newest = payload.reduce((a, b) => (a.ts > b.ts ? a : b));
      live.emit(request.device.id, {
        ts: newest.ts,
        metrics: newest.metrics,
        dtcs: newest.dtcs,
        gps: newest.latitude === null ? null : { lat: newest.latitude, lon: newest.longitude, speedKmh: newest.gps_speed },
      });
    }
    await pool.query('UPDATE devices SET last_seen_at = now() WHERE id = $1', [request.device.id]);
    return { received: request.body.samples.length, stored: inserted, rejected };
  });

  // Correção do percurso estimado sem GPS. O app corrige no banco dele os pontos estimados (derived.positionEstimated = 1)
  // quando o GPS volta; aqui o painel aplica a mesma correção às amostras que já tinham subido. A viagem é a do app
  // (o tripId das amostras, coluna trip_id). Cada correção vale uma vez: aparelho + viagem + from_ms + to_ms ficam
  // em track_corrections, e o reenvio (falha de rede) não desloca de novo. Só as amostras com seq (id local da
  // amostra no app) <= max_seq mudam: as de seq maior saíram do celular depois da correção e já vieram corrigidas. O encaixe nas ruas é refeito a cada pedido do percurso: nada a invalidar.
  const knot = {
    type: 'array',
    minItems: 3,
    maxItems: 3,
    items: [
      { type: 'integer', minimum: 0, maximum: 8640000000000000 },
      { type: 'number', exclusiveMinimum: -MAX_OFFSET_DEG, exclusiveMaximum: MAX_OFFSET_DEG },
      { type: 'number', exclusiveMinimum: -MAX_OFFSET_DEG, exclusiveMaximum: MAX_OFFSET_DEG },
    ],
  };
  app.post('/api/v1/track-corrections', {
    ...limit(30, '1 minute', (request) => sha256(String(request.headers.authorization ?? request.clientIp)).toString('hex')),
    bodyLimit: 512 * 1024,
    preValidation: requireDevice,
    schema: {
      body: {
        type: 'object',
        required: ['corrections'],
        additionalProperties: false,
        properties: {
          corrections: {
            type: 'array',
            minItems: 1,
            maxItems: MAX_CORRECTIONS,
            items: {
              type: 'object',
              required: ['trip_local_id', 'from_ms', 'to_ms', 'max_seq', 'knots'],
              additionalProperties: false,
              properties: {
                trip_local_id: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
                from_ms: { type: 'integer', minimum: 0, maximum: 8640000000000000 },
                to_ms: { type: 'integer', minimum: 0, maximum: 8640000000000000 },
                // Maior seq (id local da amostra) já enviado quando o app corrigiu o banco dele: as de seq maior sobem corrigidas.
                max_seq: sampleSchema.properties.seq,
                knots: { type: 'array', minItems: 1, maxItems: MAX_KNOTS, items: knot },
              },
            },
          },
        },
      },
    },
  }, async (request) => {
    const { corrections } = request.body;
    if (corrections.some((c) => !validKnots(c))) throw fail(400, 'invalid_knots');
    const keys = corrections.map((c) => `${c.trip_local_id}:${c.from_ms}:${c.to_ms}`);
    if (new Set(keys).size !== keys.length) throw fail(400, 'duplicate_correction');
    const results = [];
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const c of corrections) {
        // Primeiro a marca: a chave única serializa dois envios iguais ao mesmo tempo.
        const mark = await client.query(
          `INSERT INTO track_corrections (device_id, trip_id, from_ms, to_ms, knots, samples) VALUES ($1, $2, $3, $4, $5, 0)
           ON CONFLICT DO NOTHING`,
          [request.device.id, c.trip_local_id, c.from_ms, c.to_ms, c.knots.length],
        );
        if (!mark.rowCount) {
          results.push({ trip_local_id: c.trip_local_id, from_ms: c.from_ms, to_ms: c.to_ms, status: 'already_applied', samples: 0 });
          continue;
        }
        const { rows } = await client.query(
          `SELECT seq, (extract(epoch FROM ts) * 1000)::bigint AS ms FROM telemetry_samples
            WHERE device_id = $1 AND trip_id = $2 AND ts > to_timestamp($3 / 1000.0) AND ts <= to_timestamp($4 / 1000.0) AND seq <= $5
              AND latitude IS NOT NULL AND longitude IS NOT NULL
              AND jsonb_typeof(metrics->'derived.positionEstimated') = 'number'
              AND (metrics->>'derived.positionEstimated')::double precision = 1`,
          [request.device.id, c.trip_local_id, c.from_ms, c.to_ms, c.max_seq],
        );
        if (rows.length) {
          const shifts = rows.map((r) => {
            const [dLat, dLon] = offsetAt(c.knots, Number(r.ms));
            return { seq: r.seq, dlat: dLat, dlon: dLon };
          });
          await client.query(
            `UPDATE telemetry_samples s
                SET latitude = LEAST(90, GREATEST(-90, s.latitude + r.dlat)),
                    longitude = LEAST(180, GREATEST(-180, s.longitude + r.dlon))
               FROM jsonb_to_recordset($2::jsonb) AS r(seq bigint, dlat double precision, dlon double precision)
              WHERE s.device_id = $1 AND s.seq = r.seq`,
            [request.device.id, JSON.stringify(shifts)],
          );
          await client.query(
            'UPDATE track_corrections SET samples = $5 WHERE device_id = $1 AND trip_id = $2 AND from_ms = $3 AND to_ms = $4',
            [request.device.id, c.trip_local_id, c.from_ms, c.to_ms, rows.length],
          );
        }
        results.push({ trip_local_id: c.trip_local_id, from_ms: c.from_ms, to_ms: c.to_ms, status: 'applied', samples: rows.length });
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    return {
      received: corrections.length,
      applied: results.filter((r) => r.status === 'applied').length,
      samples: results.reduce((s, r) => s + r.samples, 0),
      results,
    };
  });

  // Lista inteira de abastecimentos do veículo. O que não vier mais foi apagado no celular: fica
  // marcado como removido (o worker apaga depois de 30 dias). Se voltar na lista, deixa de estar removido.
  app.post('/api/v1/fuel-ups', {
    ...limit(30, '1 minute', (request) => sha256(String(request.headers.authorization ?? request.clientIp)).toString('hex')),
    bodyLimit: 256 * 1024,
    preValidation: requireDevice,
    schema: {
      body: {
        type: 'object',
        required: ['items'],
        additionalProperties: false,
        properties: {
          items: {
            type: 'array',
            maxItems: 1000,
            items: {
              type: 'object',
              required: ['id', 'ts', 'liters', 'fuelType', 'fullTank'],
              additionalProperties: false,
              properties: {
                id: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
                ts: { type: 'integer', minimum: 0, maximum: 8640000000000000 },
                odometerKm: { type: ['number', 'null'], minimum: 0, maximum: 10000000 },
                liters: { type: 'number', exclusiveMinimum: 0, maximum: 1000 },
                totalPrice: { type: ['number', 'null'], minimum: 0, maximum: 100000 },
                pricePerLiter: { type: ['number', 'null'], minimum: 0, maximum: 1000 },
                fuelType: { type: 'string', enum: ['gasoline', 'gasoline_premium', 'ethanol', 'mix'] },
                ethanolPct: { type: ['number', 'null'], minimum: 0, maximum: 100 },
                fullTank: { type: 'boolean' },
              },
            },
          },
        },
      },
    },
  }, async (request) => {
    const { items } = request.body;
    const ids = items.map((f) => f.id);
    if (new Set(ids).size !== ids.length) throw fail(400, 'duplicate_id');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'UPDATE fuel_ups SET removed_at = now() WHERE device_id = $1 AND removed_at IS NULL AND NOT (local_id = ANY($2::bigint[]))',
        [request.device.id, ids],
      );
      for (const f of items) {
        await client.query(
          `INSERT INTO fuel_ups (device_id, local_id, ts, odometer_km, liters, total_price, price_per_liter, fuel_type, ethanol_pct, full_tank)
           VALUES ($1, $2, to_timestamp($3 / 1000.0), $4, $5, $6, $7, $8, $9, $10)
           ON CONFLICT (device_id, local_id) DO UPDATE SET ts = EXCLUDED.ts, odometer_km = EXCLUDED.odometer_km, liters = EXCLUDED.liters,
             total_price = EXCLUDED.total_price, price_per_liter = EXCLUDED.price_per_liter, fuel_type = EXCLUDED.fuel_type,
             ethanol_pct = EXCLUDED.ethanol_pct, full_tank = EXCLUDED.full_tank, received_at = now(), removed_at = NULL`,
          [request.device.id, f.id, f.ts, f.odometerKm ?? null, f.liters, f.totalPrice ?? null, f.pricePerLiter ?? null, f.fuelType, f.ethanolPct ?? null, f.fullTank],
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    return { stored: items.length };
  });

  // Manutenção do veículo, lista inteira (itens e registros): o painel troca tudo de uma vez, como espelho do app.
  // A observação de cada registro (oficina) não vem: fica no celular.
  app.post('/api/v1/maintenance', {
    ...limit(30, '1 minute', (request) => sha256(String(request.headers.authorization ?? request.clientIp)).toString('hex')),
    bodyLimit: 256 * 1024,
    preValidation: requireDevice,
    schema: {
      body: {
        type: 'object',
        required: ['items', 'records'],
        additionalProperties: false,
        properties: {
          items: {
            type: 'array',
            maxItems: 200,
            items: {
              type: 'object',
              required: ['id', 'name'],
              additionalProperties: false,
              properties: {
                id: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
                name: { type: 'string', minLength: 1, maxLength: 120 },
                intervalKm: { type: ['number', 'null'], exclusiveMinimum: 0, maximum: 1000000 },
                intervalMonths: { type: ['integer', 'null'], minimum: 1, maximum: 240 },
                nextKm: { type: ['number', 'null'], exclusiveMinimum: 0, maximum: 10000000 },
                nextAt: { type: ['integer', 'null'], minimum: 0, maximum: 8640000000000000 },
                notes: { type: ['string', 'null'], maxLength: 300 },
                // App 0.9.105 ou mais novo; sem o campo, é serviço
                kind: { type: 'string', enum: ['service', 'document'] },
                // Vida do óleo (app 0.9.131 ou mais novo): o item do óleo e o óleo pedido pelo manual
                wear: { type: ['string', 'null'], enum: ['engine_oil', null] },
                // Uma ou mais viscosidades aceitas pelo manual, separadas por vírgula ("5W-30,5W-40")
                oilViscosity: { type: ['string', 'null'], minLength: 1, maxLength: 60, pattern: '^[^\\u0000-\\u001f<>]*$' },
                oilApiMin: { type: ['string', 'null'], minLength: 1, maxLength: 4, pattern: '^[A-Za-z0-9+]*$' },
              },
            },
          },
          records: {
            type: 'array',
            maxItems: 5000,
            items: {
              type: 'object',
              required: ['id', 'itemId', 'ts'],
              additionalProperties: false,
              properties: {
                id: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
                itemId: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
                ts: { type: 'integer', minimum: 0, maximum: 8640000000000000 },
                odometerKm: { type: ['number', 'null'], minimum: 0, maximum: 10000000 },
                cost: { type: ['number', 'null'], minimum: 0, maximum: 1000000 },
                // Óleo colocado na troca (vida do óleo)
                oilViscosity: { type: ['string', 'null'], minLength: 1, maxLength: 20, pattern: '^[^\\u0000-\\u001f<>]*$' },
                oilBase: { type: ['string', 'null'], enum: [...OIL_BASES, null] },
                oilApi: { type: ['string', 'null'], minLength: 1, maxLength: 4, pattern: '^[A-Za-z0-9+]*$' },
              },
            },
          },
        },
      },
    },
  }, async (request) => {
    const { items, records } = request.body;
    const ids = new Set(items.map((i) => i.id));
    if (ids.size !== items.length) throw fail(400, 'duplicate_id');
    if (new Set(records.map((r) => r.id)).size !== records.length) throw fail(400, 'duplicate_id');
    if (records.some((r) => !ids.has(r.itemId))) throw fail(400, 'unknown_item');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM maintenance_records WHERE device_id = $1', [request.device.id]);
      await client.query('DELETE FROM maintenance_items WHERE device_id = $1', [request.device.id]);
      for (const it of items) {
        await client.query(
          `INSERT INTO maintenance_items (device_id, local_id, name, interval_km, interval_months, next_km, next_at, notes, kind,
                                          wear, oil_viscosity, oil_api_min)
           VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $7::bigint IS NULL THEN NULL ELSE to_timestamp($7::bigint / 1000.0) END, $8, $9,
                   $10, $11, $12)`,
          [request.device.id, it.id, it.name, it.intervalKm ?? null, it.intervalMonths ?? null, it.nextKm ?? null, it.nextAt ?? null, it.notes ?? null,
            it.kind ?? 'service', it.wear ?? null, it.oilViscosity ?? null, it.oilApiMin ?? null],
        );
      }
      for (const r of records) {
        await client.query(
          `INSERT INTO maintenance_records (device_id, local_id, item_local_id, ts, odometer_km, cost, oil_viscosity, oil_base, oil_api)
           VALUES ($1, $2, $3, to_timestamp($4 / 1000.0), $5, $6, $7, $8, $9)`,
          [request.device.id, r.id, r.itemId, r.ts, r.odometerKm ?? null, r.cost ?? null,
            r.oilViscosity ?? null, r.oilBase ?? null, r.oilApi ?? null],
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    return { stored: items.length, records: records.length };
  });

  // Saúde do adaptador (ESP32) e do app: só o estado mais recente. A resposta só confirma: nunca leva comandos.
  const safeText = (max) => ({ type: 'string', maxLength: max, pattern: '^[^\\u0000-\\u001f<>]*$' });
  const word = (max) => ({ type: 'string', maxLength: max, pattern: '^[A-Za-z0-9._+-]*$' });
  const count = { type: 'integer', minimum: 0, maximum: 1e13 };   // cabe um horário em ms
  const sensor = { enum: ['ok', 'ausente', 'sem resposta'] };
  const hex = { type: 'string', pattern: '^0x[0-9a-fA-F]{1,8}$' };
  app.post('/api/v1/device-status', {
    ...limit(30, '1 minute', (request) => sha256(String(request.headers.authorization ?? request.clientIp)).toString('hex')),
    bodyLimit: 16 * 1024,
    preValidation: requireDevice,
    schema: {
      body: {
        type: 'object',
        additionalProperties: false,
        properties: {
          appVersion: word(32),
          adapter: {
            type: ['object', 'null'],
            additionalProperties: false,
            properties: {
              firmware: word(16), bootReason: word(24), elf: { type: 'string', pattern: '^[0-9a-f]{0,16}$' },
              idf: word(32), core: word(16), uptimeS: count, restarts: count, abnormalRestarts: count,
              frames: count, lost: count, busErrors: count, rxMissed: count, rxOverrun: count,
              bmp: sensor, lsm: sensor, mag: sensor, magChip: word(16), batt: sensor,
              resting: { type: 'boolean' }, error: safeText(120), seenAt: count,
              ota: { type: 'boolean' }, particao: word(8), otaEstado: { type: 'string', enum: ['ok', 'pendente'] },
              otaVoltou: { type: 'boolean' },
              // Senha do Bluetooth da escuta (firmware 2.7): só se ainda é a de fábrica; a senha nunca vem
              senhaPadrao: { type: 'boolean' },
              // Velocidade da escuta (firmware 3.1): achada sozinha, fixada no app ou ainda procurando
              bitrateKbps: { type: 'number', minimum: 1, maximum: 1000 },
              bitrateMode: { type: 'string', enum: ['auto', 'fixa', 'procurando'] },
            },
          },
          fault: {
            type: ['object', 'null'],
            additionalProperties: false,
            properties: {
              task: word(24), pc: hex, backtrace: { type: 'array', maxItems: 16, items: hex },
              elf: { type: 'string', pattern: '^[0-9a-f]{0,16}$' }, firmware: word(16), receivedAt: count,
            },
          },
          // Cadastro do veículo no app: ano de fabricação e do modelo (a placa não vem)
          vehicle: {
            type: ['object', 'null'],
            additionalProperties: false,
            properties: {
              manufactureYear: { type: ['integer', 'null'], minimum: 1950, maximum: 2100 },
              modelYear: { type: ['integer', 'null'], minimum: 1950, maximum: 2100 },
            },
          },
          // "Pronto para viajar" do app (Ajustes): só o id e se está ok; os textos ficam no painel
          ready: {
            type: 'array',
            maxItems: 12,
            items: {
              type: 'object',
              required: ['id', 'ok'],
              additionalProperties: false,
              properties: {
                id: { type: 'string', enum: ['bluetooth', 'adapter', 'notifications', 'location', 'bgLocation', 'battery', 'companion', 'trigger'] },
                ok: { type: 'boolean' },
              },
            },
          },
          appExits: {
            type: 'array',
            maxItems: 10,
            items: {
              type: 'object',
              required: ['at', 'reason'],
              additionalProperties: false,
              properties: {
                at: count, reason: word(32), description: safeText(160), importance: { type: 'integer', minimum: 0, maximum: 1000 },
                appVersion: word(32),
              },
            },
          },
        },
      },
    },
  }, async (request) => {
    await pool.query(
      `INSERT INTO device_status (device_id, payload, updated_at) VALUES ($1, $2, now())
       ON CONFLICT (device_id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = now()`,
      [request.device.id, JSON.stringify(request.body)],
    );
    if (request.body.appVersion) {
      await pool.query('UPDATE devices SET app_version = $2 WHERE id = $1 AND app_version IS DISTINCT FROM $2', [request.device.id, request.body.appVersion]);
    }
    return { ok: true };
  });

  // Última leitura, para quem está olhando agora. Não vai ao banco; quem guarda o histórico é /telemetry.
  // A resposta só diz quantas pessoas assistem, para o app reduzir o envio: nunca leva comandos.
  app.post('/api/v1/live', {
    ...limit(240, '1 minute', (request) => sha256(String(request.headers.authorization ?? request.clientIp)).toString('hex')),
    bodyLimit: 32 * 1024,
    preValidation: requireDevice,
    schema: {
      body: {
        type: 'object',
        required: ['ts', 'metrics'],
        additionalProperties: false,
        properties: {
          ts: sampleSchema.properties.ts,
          appVersion: { type: 'string', maxLength: 32, pattern: '^[A-Za-z0-9._+-]+$' },
          // Tema, dia/noite e cor escolhidos no app: o painel web pode seguir a mesma tela.
          dash: {
            type: 'object',
            required: ['look'],
            additionalProperties: false,
            properties: {
              look: { enum: ['minimal', 'capsule', 'hud', 'sport', 'classic', 'horizon'] },
              mode: { enum: ['auto', 'day', 'night'] },
              tint: { enum: ['green', 'red'] },
            },
          },
          metrics: sampleSchema.properties.metrics,
          dtcs: sampleSchema.properties.dtcs,
          gps: sampleSchema.properties.gps,
          // Pressão dos pneus (sensores TPMS pelo app): só a roda e as medidas
          tires: tiresSchema,
          alerts: {
            type: 'array',
            maxItems: 5,
            items: {
              type: 'object',
              required: ['level', 'message'],
              additionalProperties: false,
              properties: {
                level: { type: 'string', enum: ['WARNING', 'CRITICAL'] },
                message: { type: 'string', minLength: 1, maxLength: 160, pattern: '^[^\\u0000-\\u001f<>]+$' },
              },
            },
          },
        },
      },
    },
  }, async (request) => {
    const { ts, metrics, dtcs, gps, alerts, appVersion, dash, tires } = request.body;
    if (appVersion) {
      // O pareamento grava a versão uma vez; daqui em diante, ela acompanha as atualizações do app.
      await pool.query('UPDATE devices SET app_version = $2 WHERE id = $1 AND app_version IS DISTINCT FROM $2', [request.device.id, appVersion]);
    }
    const now = Date.now();
    if (ts > now + FUTURE_TOLERANCE_MS || ts < now - LIVE_MAX_AGE_MS) return { viewers: live.listenerCount(request.device.id), accepted: false };
    // Hodômetro: o do painel (escuta CAN) vale mais que o Total calculado pelo app.
    const odometer = [metrics.odometer_km, metrics['app.odometer_km']].find((v) => typeof v === 'number' && v >= 0 && v <= 10000000);
    if (odometer !== undefined) {
      await pool.query(
        'UPDATE devices SET odometer_km = $2, odometer_at = now() WHERE id = $1 AND odometer_km IS DISTINCT FROM $2',
        [request.device.id, odometer],
      );
    }
    // Computador de bordo: guarda o último retrato (no máximo 1×/min) para a página inicial do painel.
    const computer = Object.fromEntries(COMPUTER_KEYS
      .map((k) => [k, metrics[`pc.${k}`]])
      .filter(([, v]) => typeof v === 'number' && Number.isFinite(v)));
    if (Object.keys(computer).length) {
      await pool.query(
        `UPDATE devices SET computer = $2::jsonb, computer_at = now()
          WHERE id = $1 AND (computer_at IS NULL OR computer_at < now() - interval '60 seconds')`,
        [request.device.id, JSON.stringify(computer)],
      );
    }
    const limits = dashLimitsFrom(metrics);
    if (limits) {
      // Só grava quando muda: esta rota recebe uma leitura por segundo.
      await pool.query(
        'UPDATE devices SET dash_limits = $2::jsonb WHERE id = $1 AND dash_limits IS DISTINCT FROM $2::jsonb',
        [request.device.id, JSON.stringify(limits)],
      );
    }
    const prefs = dash ? { look: dash.look, mode: dash.mode ?? 'auto', tint: dash.tint ?? 'green' } : null;
    if (prefs) {
      await pool.query(
        'UPDATE devices SET dash_prefs = $2::jsonb WHERE id = $1 AND dash_prefs IS DISTINCT FROM $2::jsonb',
        [request.device.id, JSON.stringify(prefs)],
      );
    }
    // Pneus: último retrato e o resumo do dia, no máximo 1×/min
    if (tires) await saveTires(pool, request.device.id, tires, ts);
    live.emit(request.device.id, {
      ts: new Date(ts).toISOString(),
      metrics,
      tires: tires ?? null,
      dtcs: dtcs ?? [],
      // Alertas só seguem ao vivo: não vão ao banco
      alerts: alerts ?? [],
      dash: prefs,
      gps: gps ? { lat: gps.lat, lon: gps.lon, speedKmh: gps.speedKmh ?? null } : null,
    });
    return { viewers: live.listenerCount(request.device.id), accepted: true };
  });
}
