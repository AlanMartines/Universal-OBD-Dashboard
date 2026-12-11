import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApi, adminToken, userToken, pairDevice, send, sample, internal } from './helpers.js';
import { checkVehicleAlerts, VEHICLE_ALERT_IDS } from '../src/vehicle-alerts.js';

const DB_URL = process.env.TEST_DATABASE_URL;
let app; let pool; let dono; let dev;

before(async () => {
  if (!DB_URL) return;
  ({ app, pool } = await startApi());
  const admin = await adminToken(app);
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
