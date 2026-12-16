import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApi, adminToken, userToken, pairDevice, send, sample, internal } from './helpers.js';
import { checkVehicleAlerts, VEHICLE_ALERT_IDS } from '../src/vehicle-alerts.js';

const DB_URL = process.env.TEST_DATABASE_URL;
let app; let pool; let dono; let dev; let admin;

before(async () => {
  if (!DB_URL) return;
  ({ app, pool } = await startApi());
  admin = await adminToken(app);
  dono = await userToken(app, admin, 'dono_alertas');
  dev = await pairDevice(app, dono);
  await pool.query("UPDATE users SET email = 'dono@exemplo.test' WHERE username = 'dono_alertas'");
});

after(async () => {
  await app?.close();
  await pool?.end();
});

const assuntos = async () => (await pool.query("SELECT subject FROM mail_outbox WHERE recipient = 'dono@exemplo.test' ORDER BY id")).rows.map((r) => r.subject);

test('avisos do carro: só o que é novo, um por vez, e respeitando o que a pessoa desligou', { skip: !DB_URL }, async () => {
  const t = Date.now() - 60_000;
  // O que já existia antes do primeiro passe só é marcado: nada de enxurrada de avisos antigos
  await send(app, dev.deviceToken, [
    sample(1, { ts: t, tripId: 1, dtcs: ['P0301'], metrics: { rpm: 900, speed: 30, coolant_temp: 115 } }),
    sample(2, { ts: t + 1000, metrics: { rpm: 0, esp_batt_rest: 11.8 } }),
  ]);
  assert.equal(await checkVehicleAlerts(pool), 0);
  assert.deepEqual(await assuntos(), []);
  assert.equal(await checkVehicleAlerts(pool), 0, 'o mesmo código, a mesma viagem e a bateria não repetem');

  // Código novo e uma viagem nova acima do limite: um aviso de cada
  await send(app, dev.deviceToken, [
    sample(3, { ts: t + 2000, tripId: 2, dtcs: ['P0420'], metrics: { rpm: 2000, speed: 60, coolant_temp: 120 } }),
  ]);
  assert.equal(await checkVehicleAlerts(pool), 2);
  const s = await assuntos();
  assert.ok(s.some((x) => x.startsWith('Falha P0420')));
  assert.ok(s.some((x) => x.includes('120 °C')));
  assert.equal(await checkVehicleAlerts(pool), 0);

  // Limite crítico do painel mandado pelo app vale no lugar do padrão
  await pool.query(`UPDATE devices SET dash_limits = '{"dash.criticalC": 125}'::jsonb WHERE id = $1`, [dev.id]);
  await send(app, dev.deviceToken, [sample(4, { ts: t + 3000, tripId: 3, metrics: { rpm: 2000, coolant_temp: 121 } })]);
  assert.equal(await checkVehicleAlerts(pool), 0);

  // Desliga a falha nova em Meus Dados: o código é marcado mas não vira e-mail
  const off = await internal(app, 'POST', '/internal/account/vehicle-alerts', {
    token: dono, body: { on: VEHICLE_ALERT_IDS.filter((id) => id !== 'falha_nova') },
  });
  assert.equal(off.statusCode, 200, off.body);
  const conta = (await internal(app, 'GET', '/internal/account', { token: dono })).json();
  assert.deepEqual(conta.vehicleAlerts.filter((a) => !a.on).map((a) => a.id), ['falha_nova']);
  assert.equal(conta.vehicleAlerts.length, VEHICLE_ALERT_IDS.length);
  await send(app, dev.deviceToken, [sample(5, { ts: t + 4000, dtcs: ['P0130'], metrics: { rpm: 900 } })]);
  assert.equal(await checkVehicleAlerts(pool), 0);
  assert.equal((await pool.query("SELECT 1 FROM vehicle_alerts_sent WHERE kind = 'falha_nova' AND key = 'P0130'")).rowCount, 1);
  assert.equal((await internal(app, 'POST', '/internal/account/vehicle-alerts', { token: dono, body: { on: ['inexistente'] } })).statusCode, 400);

  // Manutenção vencida pela data: um aviso por vencimento
  await pool.query(
    `INSERT INTO maintenance_items (device_id, local_id, name, next_at) VALUES ($1, 7, 'Troca de óleo', now() - interval '3 days')`,
    [dev.id],
  );
  assert.equal(await checkVehicleAlerts(pool), 1);
  assert.ok((await assuntos()).some((x) => x.includes('Troca de óleo')));
  assert.equal(await checkVehicleAlerts(pool), 0);

  // Impacto (evento 4, pancada seguida de parada): um aviso por evento, com a força e a velocidade, sem posição;
  // um evento de frenagem brusca (1) não avisa
  await send(app, dev.deviceToken, [
    sample(6, { ts: t + 5000, tripId: 4, metrics: { rpm: 900, 'event.type': 1, 'event.g': 0.5, 'event.kmh': 50 } }),
    sample(7, { ts: t + 6000, tripId: 4, metrics: { rpm: 900, 'event.type': 4, 'event.g': 3.9, 'event.kmh': 45 }, gps: { lat: -10.1234567, lon: -20.7654321, speedKmh: 0, accuracyM: 5 } }),
  ]);
  assert.equal(await checkVehicleAlerts(pool), 1);
  const batida = (await pool.query("SELECT subject, body FROM mail_outbox WHERE subject LIKE 'Possível batida%'")).rows;
  assert.equal(batida.length, 1);
  assert.match(batida[0].body, /pancada de 3,9 g a 45 km\/h e o carro parou logo depois/);
  assert.doesNotMatch(batida[0].body, /10[.,]12|20[.,]76/, 'sem a posição');
  assert.equal(await checkVehicleAlerts(pool), 0, 'o mesmo impacto não repete');

  // Aparelho calado há 8 dias: um aviso por período calado
  await pool.query("UPDATE devices SET last_seen_at = now() - interval '8 days' WHERE id = $1", [dev.id]);
  assert.equal(await checkVehicleAlerts(pool), 1);
  assert.ok((await assuntos()).some((x) => x.includes('não manda nada há 8 dias')));
  assert.equal(await checkVehicleAlerts(pool), 0);

  // Corpo sem localização e com o rodapé para desligar
  const { rows } = await pool.query("SELECT body FROM mail_outbox WHERE recipient = 'dono@exemplo.test'");
  for (const r of rows) {
    assert.match(r.body, /Avisos do carro por e-mail/);
    assert.doesNotMatch(r.body, /-?\d+\.\d{4,}/);
  }
});

test('áreas e horário: contas puras', async () => {
  const { areaExits, inQuiet, localMinute, normalizeAreas, normalizeQuiet, hhmm } = await import('../src/alert-areas.js');
  const casa = { name: 'Casa', lat: -10, lon: -20, radiusM: 500 };
  // ~111 m por milésimo de grau de latitude: 0,003 = ~333 m (dentro), 0,006 = ~667 m (fora com a folga de 50 m)
  const pts = [
    { ts: 1, lat: -10.003, lon: -20 }, { ts: 2, lat: -10.0049, lon: -20 }, { ts: 3, lat: -10.006, lon: -20 }, { ts: 4, lat: -10.02, lon: -20 },
  ];
  assert.deepEqual(areaExits(pts, [casa]).map((e) => e.at), [3], 'a primeira leitura fora, uma vez só');
  assert.deepEqual(areaExits(pts.slice(2), [casa]), [], 'começou fora: não é saída');
  assert.deepEqual(areaExits([{ ts: 1, lat: -10.003, lon: -20 }, { ts: 2, lat: -10.0048, lon: -20 }], [casa]), [], 'na borda, dentro da folga');
  assert.equal(normalizeAreas([casa, { ...casa, radiusM: 100 }, { name: ' ', lat: 1, lon: 2, radiusM: 1000 }]).length, 2);
  assert.equal(normalizeAreas([{ name: ' ', lat: 1, lon: 2, radiusM: 1000 }])[0].name, 'Área');
  assert.equal(normalizeQuiet({ from: 60, to: 60 }), null);
  assert.deepEqual(normalizeQuiet({ from: 1320, to: 300 }), { from: 1320, to: 300 });
  assert.equal(hhmm(330), '05:30');
  // 03:30 em Brasília = 06:30 UTC
  const madrugada = Date.parse('2026-12-10T06:30:00Z');
  assert.equal(localMinute(madrugada), 210);
  assert.equal(inQuiet(madrugada, { from: 1320, to: 300 }), true, 'faixa que passa da meia-noite');
  assert.equal(inQuiet(Date.parse('2026-12-10T15:00:00Z'), { from: 1320, to: 300 }), false);
  assert.equal(inQuiet(madrugada, { from: 120, to: 240 }), true);
  assert.equal(inQuiet(madrugada, null), false);
});

test('áreas e horário: avisos da saída e do horário, só depois de cadastrar', { skip: !DB_URL }, async () => {
  const dona = await userToken(app, admin, 'dona_areas');
  const carro = await pairDevice(app, dona);
  await pool.query("UPDATE users SET email = 'areas@exemplo.test' WHERE username = 'dona_areas'");
  const caixa = async () => (await pool.query("SELECT subject, body FROM mail_outbox WHERE recipient = 'areas@exemplo.test' ORDER BY id")).rows;
  assert.equal(await checkVehicleAlerts(pool), 0); // marca de início

  // Viagem de antes de cadastrar a área: não avisa depois
  const antes = Date.now() - 30 * 60_000;
  const viagem = (seq, ts, trip, lat, speed = 30) => sample(seq, { ts, tripId: trip, metrics: { rpm: 1500, speed }, gps: { lat, lon: -20, speedKmh: speed, accuracyM: 5 } });
  await send(app, carro.deviceToken, [viagem(1, antes, 1, -10.001), viagem(2, antes + 2000, 1, -10.02)]);

  const salvar = await internal(app, 'POST', '/internal/account/alert-areas', { token: dona, body: { areas: [{ name: 'Casa', lat: -10, lon: -20, radiusM: 500 }] } });
  assert.equal(salvar.statusCode, 200, salvar.body);
  assert.equal((await internal(app, 'POST', '/internal/account/alert-areas', { token: dona, body: { areas: [{ name: 'X', lat: -10, lon: -20, radiusM: 100 }] } })).statusCode, 400, 'raio mínimo');
  assert.equal(await checkVehicleAlerts(pool), 0, 'a viagem de antes não avisa');

  // Viagem nova: sai da área
  const t = Date.now() + 1000;
  await send(app, carro.deviceToken, [viagem(3, t, 2, -10.001), viagem(4, t + 2000, 2, -10.002), viagem(5, t + 4000, 2, -10.02)]);
  assert.equal(await checkVehicleAlerts(pool), 1);
  let mails = await caixa();
  assert.match(mails.at(-1).subject, /^O veículo ".+" saiu da área "Casa"$/);
  assert.match(mails.at(-1).body, /raio de 0,5 km/);
  assert.doesNotMatch(mails.at(-1).body, /-10[.,]0|-20[.,]0/, 'sem a posição');
  assert.equal(await checkVehicleAlerts(pool), 0, 'uma vez por viagem');

  // Horário: o dia inteiro menos os minutos da viagem 2 (de t a t + 4 s). As leituras dela estão no futuro e
  // podem passar da hora em que a regra é salva; se o minuto virasse no meio, ela também avisaria (2 em vez de 1).
  const { localMinute } = await import('../src/alert-areas.js');
  const quiet = { from: (localMinute(t + 4000) + 1) % 1440, to: localMinute(t) };
  assert.equal((await internal(app, 'POST', '/internal/account/alert-quiet', { token: dona, body: { quiet: { from: 60, to: 60 } } })).statusCode, 400);
  assert.equal((await internal(app, 'POST', '/internal/account/alert-quiet', { token: dona, body: { quiet } })).statusCode, 200);
  const conta = (await internal(app, 'GET', '/internal/account', { token: dona })).json();
  assert.deepEqual(conta.alertQuiet, quiet);
  assert.equal(conta.alertAreas.length, 1);
  const t2 = Date.now() + 120_000;
  await send(app, carro.deviceToken, [viagem(6, t2, 3, -10.001, 2), viagem(7, t2 + 2000, 3, -10.0012, 40)]);
  assert.equal(await checkVehicleAlerts(pool), 1);
  mails = await caixa();
  assert.match(mails.at(-1).subject, /andou às \d\d:\d\d$/);
  assert.match(mails.at(-1).body, /das \d\d:\d\d às \d\d:\d\d/);
  assert.equal(await checkVehicleAlerts(pool), 0);
  assert.equal((await internal(app, 'POST', '/internal/account/alert-quiet', { token: dona, body: { quiet: null } })).statusCode, 200);
  assert.equal((await internal(app, 'GET', '/internal/account', { token: dona })).json().alertQuiet, null);
});
