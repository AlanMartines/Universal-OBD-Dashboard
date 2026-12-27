import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { loadConfig } from '../src/config.js';
import { bootstrap, HEALTH_BLOCK_DAYS, purgeExpired, rollupHealth } from '../src/db.js';
import { rollupTrips, TRIPS_BLOCK } from '../src/trips.js';
import { rollupHealthTrips } from '../src/health-trips.js';
import sharp from 'sharp';
import { resetPassword } from '../bin/user-reset-password.js';
import { base32Encode, codeForStep, generateRecoveryCodes, stepAt } from '../src/totp.js';
import { setMailReady, sendPending, mailConfig, parseTimeout } from '../src/mailer.js';
import { renderMail, renderMailHtml, splitBody, LOGO_CID } from '../src/mail-template.js';
import { processAvatar } from '../src/routes/account.js';
import { tripExportPoints } from '../src/trips.js';
import { isValidEmail } from '../src/security.js';
import { passwordProblem, sha256 } from '../src/security.js';
import {
  ADMIN, adminLogin, adminToken, enableMfa, freshDb, internal, login, pairDevice, sample, send, startApi, testConfig, userToken, KEY, USER_PASSWORD,
} from './helpers.js';

describe('configuração e admin inicial', () => {
  test('recusa segredo de exemplo ou curto', () => {
    assert.throws(() => loadConfig({ DATABASE_URL: 'x', INTERNAL_API_KEY: 'curta' }));
    assert.throws(() => loadConfig({ DATABASE_URL: 'x', INTERNAL_API_KEY: 'troque-por-um-segredo-longo-com-muitos-caracteres' }));
  });

  test('não sobe sem senha forte de admin no banco vazio', async () => {
    const pool = await freshDb();
    await assert.rejects(bootstrap(pool, testConfig({ ADMIN_PASSWORD: '' }), {}));
    await assert.rejects(bootstrap(pool, testConfig({ ADMIN_PASSWORD: 'curta' }), {}));
    await assert.rejects(bootstrap(pool, testConfig({ ADMIN_PASSWORD: 'troque-por-uma-frase-longa' }), {}));
    await pool.end();
  });

  test('segunda subida não altera nada, mesmo com outro .env', async () => {
    const pool = await freshDb();
    await bootstrap(pool, testConfig(), {});
    const first = await pool.query('SELECT password_hash FROM users');
    await bootstrap(pool, testConfig({ ADMIN_USERNAME: 'outro', ADMIN_PASSWORD: 'uma outra frase bem comprida' }), {});
    const second = await pool.query('SELECT username, password_hash FROM users');
    assert.equal(second.rowCount, 1);
    assert.equal(second.rows[0].username, ADMIN.username);
    assert.equal(second.rows[0].password_hash, first.rows[0].password_hash);
    assert.match(second.rows[0].password_hash, /^\$argon2id\$/);
    await pool.end();
  });

  test('duas subidas simultâneas criam um só admin', async () => {
    const pool = await freshDb();
    await Promise.all([bootstrap(pool, testConfig(), {}), bootstrap(pool, testConfig(), {})]);
    assert.equal((await pool.query('SELECT 1 FROM users')).rowCount, 1);
    await pool.end();
  });

  test('política de senha', () => {
    assert.equal(passwordProblem('curta'), 'password_too_short');
    assert.equal(passwordProblem('a'.repeat(257)), 'password_too_long');
    assert.equal(passwordProblem('aaaaaaaaaaaaaaaaaaaa'), 'password_common');
    assert.equal(passwordProblem('minha frase com alan dentro', 'alan'), 'password_contains_username');
    assert.equal(passwordProblem('uma frase longa qualquer'), null);
  });
});

describe('API', () => {
  let app; let pool; let admin; let alice; let bob;

  before(async () => {
    ({ app, pool } = await startApi());
    admin = await adminToken(app);
    alice = await userToken(app, admin, 'alice');
    bob = await userToken(app, admin, 'bob');
  });
  after(async () => {
    await app.close();
    await pool.end();
  });

  describe('fronteira interna', () => {
    test('rota interna sem a chave responde como inexistente', async () => {
      const res = await app.inject({ method: 'GET', url: '/internal/signup' });
      assert.equal(res.statusCode, 404);
      const wrong = await app.inject({ method: 'GET', url: '/internal/signup', headers: { 'x-internal-key': `${KEY}x` } });
      assert.equal(wrong.statusCode, 404);
    });

    test('rotas exigem sessão e erros não vazam detalhes', async () => {
      assert.equal((await internal(app, 'GET', '/internal/devices')).statusCode, 401);
      const bad = await internal(app, 'POST', '/internal/auth/login', { body: { username: 'x' } });
      assert.equal(bad.statusCode, 400);
      assert.deepEqual(bad.json(), { error: 'invalid_request' });
    });

    test('resposta não fica em cache', async () => {
      const res = await internal(app, 'GET', '/internal/signup');
      assert.equal(res.headers['cache-control'], 'no-store');
    });
  });

  describe('login', () => {
    test('usuário inexistente e senha errada são indistinguíveis', async () => {
      const a = await internal(app, 'POST', '/internal/auth/login', { body: { username: 'ninguem', password: 'x' } });
      const b = await internal(app, 'POST', '/internal/auth/login', { body: { username: 'bob', password: 'x' } });
      assert.equal(a.statusCode, 401);
      assert.equal(a.statusCode, b.statusCode);
      assert.equal(a.body, b.body);
      await pool.query(`UPDATE users SET failed_logins = 0, locked_until = NULL`);
    });

    test('bloqueia após tentativas erradas, mesmo com a senha certa, e a resposta é igual', async () => {
      const t = await internal(app, 'POST', '/internal/admin/users', { token: admin, body: { username: 'travado', role: 'admin' } });
      const { password } = t.json();
      for (let i = 0; i < 5; i += 1) await login(app, 'travado', 'errada');
      const res = await internal(app, 'POST', '/internal/auth/login', { body: { username: 'travado', password } });
      assert.equal(res.statusCode, 401);
      assert.deepEqual(res.json(), { error: 'invalid_credentials' });
    });

    test('injeção SQL no login não passa e não quebra a tabela', async () => {
      for (const username of ["' OR '1'='1", "admin'--", "x'; DROP TABLE users;--"]) {
        const res = await internal(app, 'POST', '/internal/auth/login', { body: { username, password: "' OR '1'='1" } });
        assert.equal(res.statusCode, 401);
      }
      assert.ok((await pool.query('SELECT count(*) FROM users')).rows[0].count > 0);
    });

    test('senha nova é obrigatória antes de usar o sistema', async () => {
      const c = await internal(app, 'POST', '/internal/admin/users', { token: admin, body: { username: 'novato', role: 'admin' } });
      const token = await login(app, 'novato', c.json().password);
      const res = await internal(app, 'GET', '/internal/devices', { token });
      assert.equal(res.statusCode, 403);
      assert.deepEqual(res.json(), { error: 'password_change_required' });
    });

    test('token e senha não ficam em claro no banco', async () => {
      const token = await adminLogin(app);
      const raw = await pool.query('SELECT 1 FROM sessions WHERE token_hash = $1', [sha256(token)]);
      assert.equal(raw.rowCount, 1);
      const dump = JSON.stringify((await pool.query('SELECT * FROM sessions')).rows);
      assert.ok(!dump.includes(token));
    });

    test('trocar a senha encerra as outras sessões', async () => {
      const c = await internal(app, 'POST', '/internal/admin/users', { token: admin, body: { username: 'dupla', role: 'admin' } });
      const a = await login(app, 'dupla', c.json().password);
      const b = await login(app, 'dupla', c.json().password);
      await internal(app, 'POST', '/internal/auth/password', { token: a, body: { currentPassword: c.json().password, newPassword: 'frase nova bem comprida aqui' } });
      assert.equal((await internal(app, 'GET', '/internal/auth/session', { token: b })).statusCode, 401);
      assert.equal((await internal(app, 'GET', '/internal/auth/session', { token: a })).statusCode, 200);
    });

    test('logout invalida a sessão', async () => {
      const token = await login(app, 'bob', USER_PASSWORD);
      await internal(app, 'POST', '/internal/auth/logout', { token });
      assert.equal((await internal(app, 'GET', '/internal/auth/session', { token })).statusCode, 401);
    });
  });

  describe('cadastro', () => {
    const body = { username: 'visitante', password: 'uma frase longa para entrar' };

    test('fechado por padrão', async () => {
      const res = await internal(app, 'POST', '/internal/auth/register', { body });
      assert.deepEqual(res.json(), { error: 'signup_closed' });
    });

    test('aberto pelo admin; usuário comum não consegue abrir', async () => {
      const denied = await internal(app, 'POST', '/internal/admin/signup', { token: alice, body: { open: true } });
      assert.equal(denied.statusCode, 403);
      await internal(app, 'POST', '/internal/admin/signup', { token: admin, body: { open: true } });
      assert.equal((await internal(app, 'POST', '/internal/auth/register', { body })).statusCode, 200);
      assert.equal((await internal(app, 'POST', '/internal/auth/register', { body })).statusCode, 409);
      const weak = await internal(app, 'POST', '/internal/auth/register', { body: { username: 'fraco', password: 'curta' } });
      assert.deepEqual(weak.json(), { error: 'password_too_short' });
      const role = await internal(app, 'POST', '/internal/auth/register', { body: { ...body, username: 'esperto', role: 'admin' } });
      assert.equal(role.statusCode, 400);
      await internal(app, 'POST', '/internal/admin/signup', { token: admin, body: { open: false } });
    });
  });

  describe('dispositivos', () => {
    test('código serve uma só vez e o token não fica em claro', async () => {
      const { pairingCode, deviceToken, res } = await pairDevice(app, alice);
      assert.equal(res.statusCode, 200);
      assert.match(deviceToken, /^obd_dev_/);
      const again = await app.inject({ method: 'POST', url: '/api/v1/devices/register', payload: { code: pairingCode, installationId: '11111111-1111-4111-8111-111111111111' } });
      assert.equal(again.statusCode, 401);
      const dump = JSON.stringify((await pool.query('SELECT * FROM devices')).rows);
      assert.ok(!dump.includes(deviceToken));
    });

    test('código vencido é recusado', async () => {
      const created = await internal(app, 'POST', '/internal/devices', { token: alice, body: { name: 'Vencido' } });
      await pool.query(`UPDATE devices SET pairing_expires_at = now() - interval '1 minute' WHERE id = $1`, [created.json().id]);
      const res = await app.inject({ method: 'POST', url: '/api/v1/devices/register', payload: { code: created.json().pairingCode, installationId: '22222222-2222-4222-8222-222222222222' } });
      assert.equal(res.statusCode, 401);
    });

    test('ID de instalação sozinho não dá acesso e precisa ser UUID', async () => {
      const res = await app.inject({ method: 'POST', url: '/api/v1/devices/register', payload: { code: 'AAAA-BBBB-CCCC', installationId: 'imei-123' } });
      assert.equal(res.statusCode, 400);
    });

    test('novo código no mesmo dispositivo: app novo assume, histórico fica e o token antigo cai', async () => {
      const old = await pairDevice(app, alice, '44444444-4444-4444-8444-444444444444');
      assert.equal((await send(app, old.deviceToken, [sample(1)])).statusCode, 200);
      const fresh = await internal(app, 'POST', `/internal/devices/${old.id}/pairing-code`, { token: alice });
      assert.equal(fresh.statusCode, 200);
      assert.equal(fresh.json().id, old.id);
      // Até o app novo parear, o atual continua enviando.
      assert.equal((await send(app, old.deviceToken, [sample(2)])).statusCode, 200);
      const reg = await app.inject({ method: 'POST', url: '/api/v1/devices/register', payload: { code: fresh.json().pairingCode, installationId: '55555555-5555-4555-8555-555555555555' } });
      assert.equal(reg.statusCode, 200);
      assert.equal(reg.json().deviceId, old.id);
      assert.equal((await send(app, old.deviceToken, [sample(3)])).statusCode, 401);
      assert.equal((await send(app, reg.json().deviceToken, [sample(3)])).statusCode, 200);
      const { rows } = await pool.query('SELECT count(*)::int AS n FROM telemetry_samples WHERE device_id = $1', [old.id]);
      assert.equal(rows[0].n, 3);
      // Só quem gerencia, e não para revogado.
      assert.equal((await internal(app, 'POST', `/internal/devices/${old.id}/pairing-code`, { token: bob })).statusCode >= 400, true);
      await internal(app, 'POST', `/internal/devices/${old.id}/revoke`, { token: alice });
      assert.deepEqual((await internal(app, 'POST', `/internal/devices/${old.id}/pairing-code`, { token: alice })).json(), { error: 'device_is_revoked' });
    });

    test('reparear a mesma instalação invalida o token anterior', async () => {
      const install = '33333333-3333-4333-8333-333333333333';
      const first = await pairDevice(app, alice, install);
      const second = await pairDevice(app, alice, install);
      assert.equal((await send(app, first.deviceToken, [sample(1)])).statusCode, 401);
      assert.equal((await send(app, second.deviceToken, [sample(1)])).statusCode, 200);
    });

    test('nome com HTML é recusado na entrada', async () => {
      const res = await internal(app, 'POST', '/internal/devices', { token: alice, body: { name: '<script>alert(1)</script>' } });
      assert.equal(res.statusCode, 400);
    });
  });

  describe('telemetria', () => {
    let dev;
    before(async () => { dev = await pairDevice(app, alice, '44444444-4444-4444-8444-444444444444'); });

    test('sem token ou com token inválido é recusada', async () => {
      assert.equal((await send(app, null, [sample(1)])).statusCode, 401);
      assert.equal((await send(app, 'obd_dev_tokeninvalidotokeninvalido', [sample(1)])).statusCode, 401);
    });

    test('resposta só confirma a gravação, sem comandos', async () => {
      const res = await send(app, dev.deviceToken, [sample(1), sample(2)]);
      assert.equal(res.statusCode, 200);
      assert.deepEqual(res.json(), { received: 2, stored: 2, rejected: 0 });
    });

    test('reenvio não duplica', async () => {
      const res = await send(app, dev.deviceToken, [sample(1), sample(3)]);
      assert.deepEqual(res.json(), { received: 2, stored: 1, rejected: 0 });
    });

    test('campo fora do contrato é recusado', async () => {
      for (const bad of [
        sample(9, { vin: '9BD00000000000000' }),
        sample(9, { metrics: { rpm: 'texto' } }),
        sample(9, { metrics: { "x'; DROP TABLE users;--": 1 } }),
        sample(9, { gps: { lat: 91, lon: 0 } }),
        sample(9, { dtcs: ['<img>'] }),
      ]) {
        assert.equal((await send(app, dev.deviceToken, [bad])).statusCode, 400);
      }
    });

    test('horário absurdo é descartado sem travar o resto do pacote', async () => {
      const res = await send(app, dev.deviceToken, [
        sample(10),
        sample(11, { ts: Date.now() + 86400000 }),
        sample(12, { ts: 1000 }),
      ]);
      assert.deepEqual(res.json(), { received: 3, stored: 1, rejected: 2 });
    });

    test('até 200 métricas por amostra (a Dinâmica soma campos), mais que isso é recusado', async () => {
      const many = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => ['m' + i, i]));
      assert.equal((await send(app, dev.deviceToken, [sample(60, { metrics: many(200) })])).statusCode, 200);
      assert.equal((await send(app, dev.deviceToken, [sample(61, { metrics: many(201) })])).statusCode, 400);
    });

    test('pacote grande demais é recusado', async () => {
      const samples = Array.from({ length: 501 }, (_, i) => sample(i + 100));
      assert.equal((await send(app, dev.deviceToken, samples)).statusCode, 400);
    });

    test('leitura ao vivo: chega a quem assiste, não vai ao banco e não leva comandos', async () => {
      const post = (token, payload) => app.inject({ method: 'POST', url: '/api/v1/live', headers: token ? { authorization: `Bearer ${token}` } : {}, payload });
      assert.equal((await post(null, { ts: Date.now(), metrics: { rpm: 1 } })).statusCode, 401);
      const before2 = (await pool.query('SELECT count(*)::int n FROM telemetry_samples WHERE device_id = $1', [dev.id])).rows[0].n;
      const noOne = await post(dev.deviceToken, { ts: Date.now(), metrics: { rpm: 1000 } });
      assert.deepEqual(noOne.json(), { viewers: 0, accepted: true });
      const got = [];
      const listener = (s) => got.push(s);
      app.liveBus.on(dev.id, listener);
      const one = await post(dev.deviceToken, { ts: Date.now(), metrics: { rpm: 1500, speed: 60 } });
      app.liveBus.off(dev.id, listener);
      assert.equal(one.json().viewers, 1);
      assert.equal(got[0].metrics.rpm, 1500);
      assert.equal((await pool.query('SELECT count(*)::int n FROM telemetry_samples WHERE device_id = $1', [dev.id])).rows[0].n, before2);
      assert.equal((await post(dev.deviceToken, { ts: Date.now(), metrics: { rpm: 'x' } })).statusCode, 400);
      assert.equal((await post(dev.deviceToken, { ts: Date.now(), metrics: {}, comando: 'x' })).statusCode, 400);
      assert.equal((await post(dev.deviceToken, { ts: Date.now() - 3600000, metrics: { rpm: 1 } })).json().accepted, false);
      // Alertas do app seguem ao vivo, só com nível e texto conhecidos
      const seen = [];
      const onSample = (s) => seen.push(s);
      app.liveBus.on(dev.id, onSample);
      await post(dev.deviceToken, { ts: Date.now(), metrics: { rpm: 6600 }, alerts: [{ level: 'CRITICAL', message: 'Rotação: 6600 RPM' }] });
      app.liveBus.off(dev.id, onSample);
      assert.deepEqual(seen[0].alerts, [{ level: 'CRITICAL', message: 'Rotação: 6600 RPM' }]);
      assert.equal((await post(dev.deviceToken, { ts: Date.now(), metrics: {}, alerts: [{ level: 'INFO', message: 'x' }] })).statusCode, 400);
      assert.equal((await post(dev.deviceToken, { ts: Date.now(), metrics: {}, alerts: [{ level: 'WARNING', message: '<b>x</b>' }] })).statusCode, 400);
    });

    test('pneus ao vivo: esquema estrito, retrato no aparelho e resumo do dia por roda', async () => {
      const post = (tires, ts = Date.now()) => app.inject({ method: 'POST', url: '/api/v1/live', headers: { authorization: `Bearer ${dev.deviceToken}` }, payload: { ts, metrics: { rpm: 900 }, tires } });
      const wheel = (pos, kpa, tempC = 20, extra = {}) => ({ pos, kpa, tempC, battV: 2.9, battPct: null, ageMs: 4000, alarm: false, leak: false, lossKpaDay: null, spark: [200, null, 205], ...extra });
      const tires = { unit: 'psi', targetKpa: { front: 206.8, rear: 206.8 }, wheels: [wheel('FL', 207), wheel('RL', 180, 50, { lost: false, lowDays: 4, battLow: true })] };
      const seen = [];
      const on = (x) => seen.push(x);
      app.liveBus.on(dev.id, on);
      const t0 = Date.now() - 120_000;
      assert.equal((await post(tires, t0)).json().accepted, true);
      app.liveBus.off(dev.id, on);
      assert.deepEqual(seen[0].tires, tires);
      // Gravou o retrato e o dia, com a pressão corrigida a 20 °C (180 kPa a 50 °C ≈ 153,9 kPa a frio)
      const r = await internal(app, 'GET', `/internal/devices/${dev.id}/tires`, { token: alice });
      assert.equal(r.statusCode, 200);
      const body = r.json();
      assert.equal(body.tires.wheels.length, 2);
      const rl = body.days.find((d) => d.pos === 'RL');
      assert.ok(Math.abs(rl.minKpa - 153.9) < 0.1, String(rl.minKpa));
      assert.equal(rl.maxTempC, 50);
      // Menos de 1 min depois: não grava de novo; passado 1 min, o dia guarda a menor e a maior
      await post({ ...tires, wheels: [wheel('FL', 190)] }, t0 + 30_000);
      await post({ ...tires, wheels: [wheel('FL', 220)] }, t0 + 90_000);
      const fl = (await internal(app, 'GET', `/internal/devices/${dev.id}/tires`, { token: alice })).json().days.find((d) => d.pos === 'FL');
      assert.equal(fl.minKpa, 207);
      assert.equal(fl.maxKpa, 220);
      // Leitura velha (mais de 15 min) não entra no dia
      await post({ ...tires, wheels: [wheel('FR', 150, 20, { ageMs: 16 * 60_000 })] }, t0 + 160_000);
      const days = (await internal(app, 'GET', `/internal/devices/${dev.id}/tires`, { token: alice })).json().days;
      assert.equal(days.some((d) => d.pos === 'FR'), false);
      // Esquema estrito: roda desconhecida, campo a mais (como o endereço do sensor) e valores absurdos são recusados
      assert.equal((await post({ ...tires, wheels: [wheel('XX', 200)] })).statusCode, 400);
      assert.equal((await post({ ...tires, wheels: [wheel('FL', 200, 20, { id: 'AA:BB:CC:DD:EE:FF' })] })).statusCode, 400);
      assert.equal((await post({ ...tires, wheels: [wheel('FL', 5000)] })).statusCode, 400);
      assert.equal((await post({ ...tires, unit: 'atm' })).statusCode, 400);
      assert.equal((await post({ ...tires, wheels: [wheel('FL', 200, 20, { lowDays: 31 })] })).statusCode, 400);
      assert.equal((await post({ ...tires, wheels: [wheel('FL', 200, 20, { lost: 'sim' })] })).statusCode, 400);
    });

    test('abastecimentos: a lista do app substitui a do servidor e o resumo calcula o consumo', async () => {
      const send = (items) => app.inject({ method: 'POST', url: '/api/v1/fuel-ups', headers: { authorization: `Bearer ${dev.deviceToken}` }, payload: { items } });
      const day = 86400000;
      const t0 = Date.now() - 10 * day;
      const full1 = { id: 1, ts: t0, odometerKm: 1000, liters: 30, totalPrice: 180, pricePerLiter: 6, fuelType: 'gasoline', ethanolPct: null, fullTank: true };
      const part = { id: 2, ts: t0 + day, odometerKm: null, liters: 10, totalPrice: 60, pricePerLiter: 6, fuelType: 'gasoline_premium', ethanolPct: null, fullTank: false };
      const full2 = { id: 3, ts: t0 + 2 * day, odometerKm: 1400, liters: 20, totalPrice: 120, pricePerLiter: 6, fuelType: 'gasoline', ethanolPct: null, fullTank: true };
      assert.equal((await send([full1, part, full2])).statusCode, 200);
      const read = async () => (await internal(app, 'GET', `/internal/devices/${dev.id}/fuel-ups`, { token: alice })).json();
      let data = await read();
      assert.equal(data.items.length, 3);
      assert.equal(data.items[0].id, 3, 'mais recente primeiro');
      // 400 km com 10 + 20 L entre os dois tanques cheios
      assert.equal(data.summary.intervals.length, 1);
      assert.equal(data.summary.intervals[0].kmPerL, 400 / 30);
      assert.equal(data.summary.intervals[0].fuelType, 'gasoline');
      // Resumo: o mesmo tanque no gráfico; o tanque atual começa no último abastecimento
      const summary = (await internal(app, 'GET', `/internal/devices/${dev.id}/summary`, { token: alice })).json();
      assert.equal(summary.chart.length, 1);
      assert.equal(summary.chart[0].fuel, 'gasoline');
      assert.equal(summary.gasoline.tanks, 1);
      assert.equal(summary.current.since, full2.ts);
      assert.equal(summary.current.fuel, 'gasoline');
      assert.equal(summary.ethanol.kmPerL, null);
      assert.equal(typeof summary.total.trips, 'number');
      // Comparativo: comum com parcial de aditivada é tanque misturado (fora da comparação)
      assert.equal(summary.comparison.tanks.length, 1);
      assert.equal(summary.comparison.tanks[0].type, 'mix');
      assert.equal(summary.comparison.excludedMix, 1);
      assert.equal(summary.comparison.basis, null);
      // O uso do tanque sai das amostras da viagem: 20 s a 80 km/h com o ar ligado, cada amostra até a seguinte
      const tripTs = t0 + day / 2;
      for (let i = 0; i < 3; i++) {
        await pool.query(
          `INSERT INTO telemetry_samples (device_id, seq, ts, trip_id, metrics) VALUES ($1, $2, $3, 9001, $4)`,
          [dev.id, 990000 + i, new Date(tripTs + i * 10000), { speed: 80, rpm: 2500, can_ac: 1 }],
        );
      }
      const used = (await internal(app, 'GET', `/internal/devices/${dev.id}/summary`, { token: alice })).json().comparison.tanks[0];
      assert.equal(used.acPct, 1);
      assert.equal(used.fastPct, 1);
      assert.equal(used.idlePct, 0);
      await pool.query('DELETE FROM telemetry_samples WHERE device_id = $1 AND trip_id = 9001', [dev.id]);
      // Edição no celular (parcial vira cheio) e exclusão: a lista nova vale
      assert.equal((await send([full1, { ...part, fullTank: true, odometerKm: 1200 }])).statusCode, 200);
      data = await read();
      // O 3 foi apagado no app: continua listado, marcado, e fora das contas
      assert.deepEqual(data.items.map((f) => [f.id, f.removedAt !== null]), [[3, true], [2, false], [1, false]]);
      assert.equal(data.summary.count, 2);
      assert.equal(data.summary.intervals[0].kmPerL, 200 / 10);
      // Volta na lista: deixa de estar removido
      assert.equal((await send([full1, { ...part, fullTank: true, odometerKm: 1200 }, full2])).statusCode, 200);
      assert.equal((await read()).items.find((f) => f.id === 3).removedAt, null);
      // Depois de 30 dias marcado, a limpeza apaga de vez
      assert.equal((await send([full1])).statusCode, 200);
      await pool.query(`UPDATE fuel_ups SET removed_at = now() - interval '31 days' WHERE device_id = $1 AND local_id = 3`, [dev.id]);
      await purgeExpired(pool, 90);
      assert.deepEqual((await read()).items.map((f) => f.id), [2, 1]);
      assert.equal((await send([{ ...full1, station: 'posto' }])).statusCode, 400, 'campo fora da lista é recusado');
      assert.equal((await send([full1, full1])).statusCode, 400, 'id repetido');
      assert.equal((await app.inject({ method: 'POST', url: '/api/v1/fuel-ups', payload: { items: [] } })).statusCode, 401);
      assert.equal((await send([])).statusCode, 200);
      assert.equal((await read()).summary.count, 0, 'lista vazia marca todos como removidos');
    });

    test('visão geral, viagens e falhas montadas das amostras', async () => {
      const t0 = Date.now() - 60 * 60000;
      const samples = Array.from({ length: 31 }, (_, i) => sample(5000 + i, {
        ts: t0 + i * 2000, tripId: 77,
        metrics: {
          rpm: 2000, speed: 36, 'derived.fuelLph': 3.6, coolant_temp: 80 + (i === 15 ? 10 : 0),
          // Prontidão só em algumas amostras (o ciclo de diagnóstico): vale a mais recente
          ...(i === 10 ? { readiness_b: 7, readiness_c: 97, readiness_d: 1 } : {}),
          ...(i === 20 ? { readiness_b: 5, readiness_c: 97, readiness_d: 0 } : {}),
        },
        ...(i >= 29 ? { dtcs: ['P0171'] } : {}),
      }));
      assert.equal((await send(app, dev.deviceToken, samples)).statusCode, 200);
      const { trips } = (await internal(app, 'GET', `/internal/devices/${dev.id}/trips`, { token: alice })).json();
      const trip = trips.find((t) => t.id === 77);
      // 60 s a 36 km/h = 0,6 km; 3,6 L/h por 60 s = 0,06 L
      assert.ok(Math.abs(trip.km - 0.6) < 1e-6, String(trip.km));
      assert.ok(Math.abs(trip.liters - 0.06) < 1e-6, String(trip.liters));
      assert.equal(trip.maxCoolant, 90);
      assert.equal(trip.minutes, 1);
      // Leituras da viagem para reproduzir no painel, em ordem
      const replay = (await internal(app, 'GET', `/internal/devices/${dev.id}/trips/77/samples`, { token: alice })).json();
      assert.equal(replay.samples.length, 31);
      assert.equal(replay.trip.total, 31);
      assert.equal(replay.samples[0].metrics.rpm, 2000);
      assert.ok(new Date(replay.samples[30].ts) > new Date(replay.samples[0].ts));
      assert.deepEqual(replay.samples[30].dtcs, ['P0171']);
      assert.ok(replay.samples.every((s) => !s.gps || (s.gps.lat === undefined && s.gps.lon === undefined)), 'sem posição');
      assert.equal((await internal(app, 'GET', `/internal/devices/${dev.id}/trips/999/samples`, { token: alice })).statusCode, 404);
      assert.equal((await internal(app, 'GET', `/internal/devices/${dev.id}/trips/abc/samples`, { token: alice })).statusCode, 400);
      assert.notEqual((await internal(app, 'GET', `/internal/devices/${dev.id}/trips/77/samples`, { token: bob })).statusCode, 200, 'outro usuário não vê');
      const { faults, readiness } = (await internal(app, 'GET', `/internal/devices/${dev.id}/faults`, { token: alice })).json();
      assert.deepEqual({ b: readiness.b, c: readiness.c, d: readiness.d }, { b: 5, c: 97, d: 0 }, 'prontidão da leitura mais recente');
      assert.equal(new Date(readiness.at).getTime(), t0 + 20 * 2000);
      const p0171 = faults.find((f) => f.code === 'P0171');
      assert.equal(p0171.readings, 2);
      let overview = (await internal(app, 'GET', '/internal/devices/overview', { token: alice })).json();
      assert.ok(overview.vehicles.some((v) => v.id === dev.id));
      // O Total do app chega pela leitura ao vivo e fica guardado no dispositivo
      const live = await app.inject({ method: 'POST', url: '/api/v1/live', headers: { authorization: `Bearer ${dev.deviceToken}` }, payload: { ts: Date.now(), appVersion: '9.9.9', metrics: { 'app.odometer_km': 123456.7 } } });
      assert.equal(live.statusCode, 200);
      // A versão do app acompanha as atualizações, não fica a do pareamento
      assert.equal((await internal(app, 'GET', `/internal/devices/${dev.id}`, { token: alice })).json().device.appVersion, '9.9.9');
      overview = (await internal(app, 'GET', '/internal/devices/overview', { token: alice })).json();
      const mine = overview.vehicles.find((v) => v.id === dev.id);
      assert.equal(mine.odometerKm, 123456.7);
      assert.equal(mine.odometerFromFuelUp, false);
      assert.match(overview.month, /^\d{4}-\d{2}$/);
      assert.equal(mine.computer, null);
      // Último valor válido de cada sinal: o zero do motor desligado não apaga a última velocidade
      await send(app, dev.deviceToken, [sample(900, { ts: Date.now() - 60000, metrics: { can_speed: 42, can_rpm: 2100 } }), sample(901, { ts: Date.now() - 59500, metrics: { can_rpm: 120 } }), sample(902, { ts: Date.now() - 59000, metrics: { can_speed: 0, can_rpm: 0, can_voltage: 13.9 } })]);
      const detail = (await internal(app, 'GET', `/internal/devices/${dev.id}`, { token: alice })).json();
      assert.equal(detail.lastValid.can_speed.v, 42);
      assert.equal(detail.lastValid.can_rpm.v, 2100);
      assert.equal(detail.lastValid.can_voltage.v, 13.9);
      // Computador de bordo: o último retrato ao vivo fica para o cartão da página inicial (no máximo 1×/min)
      const pc = (metrics) => app.inject({ method: 'POST', url: '/api/v1/live', headers: { authorization: `Bearer ${dev.deviceToken}` }, payload: { ts: Date.now(), metrics } });
      assert.equal((await pc({ 'pc.rangeReserveKm': 412.5, 'pc.fuelUpKmPerL': 11.2, 'pc.fuelUpKm': 38 })).statusCode, 200);
      await pc({ 'pc.rangeReserveKm': 1 });
      const card = (await internal(app, 'GET', '/internal/devices/overview', { token: alice })).json().vehicles.find((v) => v.id === dev.id);
      assert.equal(card.computer.rangeReserveKm, 412.5);
      assert.equal(card.computer.fuelUpKmPerL, 11.2);
      assert.ok(card.computer.at);
    });

    test('escalas dos mostradores ficam salvas no dispositivo, sem dados fora da lista ou da faixa', async () => {
      const post = (metrics) => app.inject({ method: 'POST', url: '/api/v1/live', headers: { authorization: `Bearer ${dev.deviceToken}` }, payload: { ts: Date.now(), metrics } });
      const saved = async () => (await pool.query('SELECT dash_limits FROM devices WHERE id = $1', [dev.id])).rows[0].dash_limits;
      await post({ rpm: 1000, 'dash.rpmMax': 7000, 'dash.rpmRedline': 6000, 'dash.speedMax': 180, 'dash.speedCorrectionPct': 3, 'dash.outro': 5, 'dash.tankL': 9999 });
      assert.deepEqual(await saved(), { 'dash.rpmMax': 7000, 'dash.rpmRedline': 6000, 'dash.speedMax': 180, 'dash.speedCorrectionPct': 3 });
      await post({ rpm: 1000 });
      assert.equal((await saved())['dash.speedMax'], 180, 'leitura sem escalas não apaga as salvas');
      await post({ 'dash.rpmMax': 8000 });
      assert.deepEqual(await saved(), { 'dash.rpmMax': 8000 });
    });

    test('tema do app fica salvo no dispositivo e segue ao vivo; valor fora da lista é recusado', async () => {
      const post = (dash) => app.inject({ method: 'POST', url: '/api/v1/live', headers: { authorization: `Bearer ${dev.deviceToken}` }, payload: { ts: Date.now(), metrics: { rpm: 900 }, dash } });
      const seen = [];
      const ouvir = (msg) => seen.push(msg.dash);
      app.liveBus.on(dev.id, ouvir);
      assert.equal((await post({ look: 'sport', mode: 'night', tint: 'red' })).statusCode, 200);
      app.liveBus.off(dev.id, ouvir);
      assert.deepEqual(seen, [{ look: 'sport', mode: 'night', tint: 'red' }]);
      const res = await internal(app, 'GET', `/internal/devices/${dev.id}`, { token: alice });
      assert.deepEqual(res.json().device.dashPrefs, { look: 'sport', mode: 'night', tint: 'red' });
      assert.equal((await post({ look: 'hud' })).statusCode, 200);
      assert.deepEqual((await pool.query('SELECT dash_prefs FROM devices WHERE id = $1', [dev.id])).rows[0].dash_prefs, { look: 'hud', mode: 'auto', tint: 'green' });
      assert.equal((await post({ look: '<script>' })).statusCode, 400);
      assert.equal((await post({ look: 'hud', extra: 1 })).statusCode, 400);
    });

    test('GPS e falhas são gravados', async () => {
      await send(app, dev.deviceToken, [sample(20, { dtcs: ['P0301'], gps: { lat: -10.5, lon: -20.5, speedKmh: 12, accuracyM: 5 } })]);
      const res = await internal(app, 'GET', `/internal/devices/${dev.id}`, { token: alice });
      assert.deepEqual(res.json().latest.dtcs, ['P0301']);
      assert.equal(res.json().latest.gps.lat, -10.5);
    });

    test('histórico agrega e não aceita SQL no sinal', async () => {
      const ok = await internal(app, 'GET', `/internal/devices/${dev.id}/history?metric=rpm&hours=1`, { token: alice });
      assert.equal(ok.statusCode, 200);
      assert.ok(ok.json().points.length >= 1);
      const bad = await internal(app, 'GET', `/internal/devices/${dev.id}/history?metric=${encodeURIComponent("rpm' OR 1=1--")}&hours=1`, { token: alice });
      assert.equal(bad.statusCode, 400);
      const hours = await internal(app, 'GET', `/internal/devices/${dev.id}/history?metric=rpm&hours=99999`, { token: alice });
      const short = await internal(app, 'GET', `/internal/devices/${dev.id}/history?metric=rpm&minutes=5`, { token: alice });
      assert.equal(short.json().bucketSeconds, 1);
      assert.ok(short.json().points.length >= 1);
      assert.equal((await internal(app, 'GET', `/internal/devices/${dev.id}/history?metric=rpm&minutes=7`, { token: alice })).statusCode, 400);
      assert.equal((await internal(app, 'GET', `/internal/devices/${dev.id}/history?metric=rpm`, { token: alice })).statusCode, 400);
      assert.equal(hours.statusCode, 400);
    });
  });

  describe('isolamento entre contas', () => {
    test('uma conta não vê nem altera dispositivo de outra', async () => {
      const dev = await pairDevice(app, alice, '55555555-5555-4555-8555-555555555555');
      for (const [method, url] of [
        ['GET', `/internal/devices/${dev.id}`],
        ['GET', `/internal/devices/${dev.id}/history?metric=rpm&hours=1`],
        ['GET', `/internal/devices/${dev.id}/live`],
        ['POST', `/internal/devices/${dev.id}/revoke`],
        ['POST', `/internal/devices/${dev.id}/delete`],
      ]) {
        const token = await login(app, 'bob', USER_PASSWORD);
        assert.equal((await internal(app, method, url, { token })).statusCode, 404, url);
      }
      const token = await login(app, 'bob', USER_PASSWORD);
      const list = await internal(app, 'GET', '/internal/devices', { token });
      assert.ok(!list.body.includes(dev.id));
      assert.equal((await send(app, dev.deviceToken, [sample(1)])).statusCode, 200);
    });

    test('super admin vê todos; admin só a própria conta', async () => {
      const dev = await pairDevice(app, alice, '66666666-6666-4666-8666-666666666666');
      assert.equal((await internal(app, 'GET', `/internal/devices/${dev.id}`, { token: admin })).statusCode, 200);
      const own = await internal(app, 'GET', '/internal/admin/overview', { token: alice });
      assert.equal(own.statusCode, 200);
      assert.equal(own.json().audit, undefined);
      assert.ok(own.json().users.every((u) => u.account === 'alice'));
    });

    test('revogar corta o envio na hora', async () => {
      const dev = await pairDevice(app, alice, '77777777-7777-4777-8777-777777777777');
      await internal(app, 'POST', `/internal/devices/${dev.id}/revoke`, { token: alice });
      assert.equal((await send(app, dev.deviceToken, [sample(1)])).statusCode, 401);
    });

    test('desativar usuário corta sessões e aparelhos', async () => {
      const tok = await userToken(app, admin, 'carlos');
      const dev = await pairDevice(app, tok, '88888888-8888-4888-8888-888888888888');
      const { rows } = await pool.query(`SELECT id FROM users WHERE username = 'carlos'`);
      await internal(app, 'POST', `/internal/admin/users/${rows[0].id}/disabled`, { token: admin, body: { disabled: true } });
      assert.equal((await internal(app, 'GET', '/internal/devices', { token: tok })).statusCode, 401);
      assert.equal((await send(app, dev.deviceToken, [sample(1)])).statusCode, 401);
    });

    test('excluir a conta apaga aparelhos e telemetria', async () => {
      const tok = await userToken(app, admin, 'dora');
      const dev = await pairDevice(app, tok, '99999999-9999-4999-8999-999999999999');
      await send(app, dev.deviceToken, [sample(1)]);
      const wrong = await internal(app, 'POST', '/internal/account/delete', { token: tok, body: { password: 'errada' } });
      assert.equal(wrong.statusCode, 400);
      await internal(app, 'POST', '/internal/account/delete', { token: tok, body: { password: USER_PASSWORD } });
      assert.equal((await pool.query('SELECT 1 FROM telemetry_samples WHERE device_id = $1', [dev.id])).rowCount, 0);
    });

    test('admin não altera a própria conta pelo painel', async () => {
      const { rows } = await pool.query(`SELECT id FROM users WHERE username = $1`, [ADMIN.username]);
      const res = await internal(app, 'POST', `/internal/admin/users/${rows[0].id}/delete`, { token: admin });
      assert.equal(res.statusCode, 400);
    });
  });

  describe('perfis', () => {
    let dono; let outroDono; let dev; let atendente; let donoId; let atendenteId;
    const create = (token, body) => internal(app, 'POST', '/internal/admin/users', { token, body });
    async function makeAttendant(creator, username, extra = {}) {
      const res = await create(creator, { username, role: 'user', ...extra });
      assert.equal(res.statusCode, 200, res.body);
      const token = await login(app, username, res.json().password);
      await internal(app, 'POST', '/internal/auth/password', { token, body: { currentPassword: res.json().password, newPassword: USER_PASSWORD } });
      return token;
    }

    before(async () => {
      dono = await userToken(app, admin, 'dono');
      outroDono = await userToken(app, admin, 'outrodono');
      dev = await pairDevice(app, dono, 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa');
      donoId = (await pool.query(`SELECT id FROM users WHERE username = 'dono'`)).rows[0].id;
      atendente = await makeAttendant(dono, 'atendente');
      atendenteId = (await pool.query(`SELECT id FROM users WHERE username = 'atendente'`)).rows[0].id;
    });

    test('super admin precisa informar a conta ao criar Usuário', async () => {
      assert.deepEqual((await create(admin, { username: 'semconta', role: 'user' })).json(), { error: 'account_required' });
      const superId = (await pool.query(`SELECT id FROM users WHERE role = 'superadmin'`)).rows[0].id;
      assert.deepEqual((await create(admin, { username: 'contaruim', role: 'user', accountId: superId })).json(), { error: 'account_invalid' });
      assert.deepEqual((await create(admin, { username: 'admincomconta', role: 'admin', accountId: donoId })).json(), { error: 'account_invalid' });
      await makeAttendant(admin, 'vinculado', { accountId: donoId });
      const { rows } = await pool.query(`SELECT account_id FROM users WHERE username = 'vinculado'`);
      assert.equal(rows[0].account_id, donoId);
    });

    test('admin só cria Usuário na própria conta', async () => {
      assert.equal((await create(dono, { username: 'novoadmin', role: 'admin' })).statusCode, 403);
      assert.equal((await create(dono, { username: 'novosuper', role: 'superadmin' })).statusCode, 403);
      const outroId = (await pool.query(`SELECT id FROM users WHERE username = 'outrodono'`)).rows[0].id;
      assert.equal((await create(dono, { username: 'infiltrado', role: 'user', accountId: outroId })).statusCode, 403);
    });

    test('Usuário visualiza a conta, mas não altera nada', async () => {
      assert.equal((await internal(app, 'GET', `/internal/devices/${dev.id}`, { token: atendente })).statusCode, 200);
      assert.equal((await internal(app, 'GET', `/internal/devices/${dev.id}/history?metric=rpm&hours=1`, { token: atendente })).statusCode, 200);
      assert.ok((await internal(app, 'GET', '/internal/devices', { token: atendente })).body.includes(dev.id));
      for (const [url, body] of [
        ['/internal/devices', { name: 'Novo' }],
        [`/internal/devices/${dev.id}/revoke`, undefined],
        [`/internal/devices/${dev.id}/delete`, undefined],
        ['/internal/admin/users', { username: 'sub', role: 'user' }],
        ['/internal/admin/signup', { open: true }],
        [`/internal/admin/users/${donoId}/delete`, undefined],
      ]) {
        assert.equal((await internal(app, 'POST', url, { token: atendente, body })).statusCode, 403, url);
      }
      assert.equal((await internal(app, 'GET', '/internal/admin/overview', { token: atendente })).statusCode, 403);
      assert.equal((await internal(app, 'POST', '/internal/account/delete', { token: atendente, body: { password: USER_PASSWORD } })).statusCode, 400);
    });

    test('Usuário e Admin não enxergam outras contas', async () => {
      const outroDev = await pairDevice(app, outroDono, 'bbbbbbbb-1111-4111-8111-bbbbbbbbbbbb');
      assert.equal((await internal(app, 'GET', `/internal/devices/${outroDev.id}`, { token: atendente })).statusCode, 404);
      assert.equal((await internal(app, 'POST', `/internal/admin/users/${atendenteId}/delete`, { token: outroDono })).statusCode, 404);
      assert.equal((await internal(app, 'POST', `/internal/admin/users/${donoId}/disabled`, { token: outroDono, body: { disabled: true } })).statusCode, 404);
      assert.equal((await internal(app, 'POST', '/internal/admin/signup', { token: dono, body: { open: true } })).statusCode, 403);
    });

    test('desativar o dono corta os usuários vinculados; excluir apaga junto', async () => {
      const tempDono = await userToken(app, admin, 'tempdono');
      const tempAt = await makeAttendant(tempDono, 'tempatendente');
      const id = (await pool.query(`SELECT id FROM users WHERE username = 'tempdono'`)).rows[0].id;
      await internal(app, 'POST', `/internal/admin/users/${id}/disabled`, { token: admin, body: { disabled: true } });
      assert.equal((await internal(app, 'GET', '/internal/devices', { token: tempAt })).statusCode, 401);
      assert.equal(await login(app, 'tempatendente', USER_PASSWORD), null);
      await internal(app, 'POST', `/internal/admin/users/${id}/delete`, { token: admin });
      assert.equal((await pool.query(`SELECT 1 FROM users WHERE username = 'tempatendente'`)).rowCount, 0);
    });

    test('cadastro público cria dono de conta, nunca super admin', async () => {
      await internal(app, 'POST', '/internal/admin/signup', { token: admin, body: { open: true } });
      await internal(app, 'POST', '/internal/auth/register', { body: { username: 'publico', password: 'uma frase longa para entrar' } });
      await internal(app, 'POST', '/internal/admin/signup', { token: admin, body: { open: false } });
      const { rows } = await pool.query(`SELECT role, account_id FROM users WHERE username = 'publico'`);
      assert.deepEqual(rows[0], { role: 'admin', account_id: null });
    });
  });

  describe('dois fatores', () => {
    let tok;
    const NAME = 'doisfatores';
    let secret; let recovery;
    const now = (delta = 0) => codeForStep(secret, stepAt(Date.now()) + delta);
    const log = (username, password = USER_PASSWORD) => internal(app, 'POST', '/internal/auth/login', { body: { username, password } });
    const mfa = (mfaToken, code) => internal(app, 'POST', '/internal/auth/mfa', { body: { mfaToken, code } });

    before(async () => { tok = await userToken(app, admin, NAME); });

    test('código segue a RFC 6238', () => {
      const s = base32Encode(Buffer.from('12345678901234567890'));
      assert.equal(s, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
      assert.equal(codeForStep(s, Math.floor(59 / 30)), '287082');
      assert.equal(codeForStep(s, Math.floor(1111111109 / 30)), '081804');
      assert.equal(generateRecoveryCodes().length, 10);
    });

    test('ativar exige senha e um código válido; segredo fica cifrado', async () => {
      assert.equal((await internal(app, 'POST', '/internal/account/mfa/setup', { token: tok, body: { currentPassword: 'errada' } })).statusCode, 400);
      assert.equal((await internal(app, 'POST', '/internal/account/mfa/setup', { token: tok, body: { currentPassword: USER_PASSWORD } })).statusCode, 200);
      ({ secret } = (await internal(app, 'GET', '/internal/account/mfa/pending', { token: tok })).json());
      const stored = (await pool.query('SELECT totp_pending FROM users WHERE username = $1', [NAME])).rows[0].totp_pending;
      assert.ok(!stored.includes(secret));
      assert.equal((await log(NAME)).json().mfaRequired, undefined);
      assert.equal((await internal(app, 'POST', '/internal/account/mfa/enable', { token: tok, body: { code: '000000' } })).statusCode, 400);
      const on = await internal(app, 'POST', '/internal/account/mfa/enable', { token: tok, body: { code: now() } });
      assert.equal(on.statusCode, 200);
      recovery = on.json().recoveryCodes;
      assert.equal(recovery.length, 10);
      assert.ok(!JSON.stringify((await pool.query('SELECT * FROM recovery_codes')).rows).includes(recovery[0]));
    });

    test('senha sozinha não abre sessão; código repetido não vale', async () => {
      const first = await log(NAME);
      assert.equal(first.json().mfaRequired, true);
      assert.equal(first.json().token, undefined);
      assert.equal((await internal(app, 'GET', '/internal/auth/session', { token: first.json().mfaToken })).statusCode, 401);
      const used = now();
      const again = await mfa(first.json().mfaToken, used);
      assert.deepEqual(again.json(), { error: 'mfa_code_invalid' });
      const ok = await mfa(first.json().mfaToken, now(1));
      assert.ok(ok.json().token);
      assert.equal((await mfa(first.json().mfaToken, now(1))).statusCode, 401);
    });

    test('tentativas erradas derrubam o desafio', async () => {
      const { mfaToken } = (await log(NAME)).json();
      for (let i = 0; i < 5; i += 1) assert.deepEqual((await mfa(mfaToken, '111111')).json(), { error: 'mfa_code_invalid' });
      assert.deepEqual((await mfa(mfaToken, '111111')).json(), { error: 'mfa_expired' });
    });

    test('código de recuperação entra uma vez só', async () => {
      const a1 = (await log(NAME)).json().mfaToken;
      await pool.query(`UPDATE users SET email = 'doisfatores@exemplo.test' WHERE username = $1`, [NAME]);
      await pool.query('DELETE FROM mail_outbox');
      const entrou = (await mfa(a1, recovery[0].toLowerCase())).json();
      assert.ok(entrou.token);
      assert.equal(entrou.recoveryLeft, 9);
      // Aviso por e-mail e registro na auditoria, com quantos restam; o código nunca vai no texto
      const { rows: mails } = await pool.query('SELECT subject, body FROM mail_outbox');
      assert.equal(mails.length, 1);
      assert.match(mails[0].subject, /Código de recuperação usado/);
      assert.match(mails[0].body, /restam 9 códigos/);
      assert.ok(!mails[0].body.includes(recovery[0]));
      assert.equal((await pool.query(`SELECT 1 FROM audit_log WHERE action = 'codigo_recuperacao_usado' AND actor = $1`, [NAME])).rowCount, 1);
      const a2 = (await log(NAME)).json().mfaToken;
      assert.equal((await mfa(a2, recovery[0])).statusCode, 401);
      const acc = await internal(app, 'GET', '/internal/account', { token: tok });
      assert.equal(acc.statusCode, 200);
      assert.equal(acc.json().recoveryLeft, 9);
    });

    test('desafio vencido não vale', async () => {
      const { mfaToken } = (await log(NAME)).json();
      await pool.query(`UPDATE mfa_challenges SET expires_at = now() - interval '1 minute'`);
      assert.deepEqual((await mfa(mfaToken, recovery[1])).json(), { error: 'mfa_expired' });
    });

    test('comando do servidor desativa em caso de perda', async () => {
      const t2 = await userToken(app, admin, 'perdeu2fa');
      await internal(app, 'POST', '/internal/account/mfa/setup', { token: t2, body: { currentPassword: USER_PASSWORD } });
      const p = (await internal(app, 'GET', '/internal/account/mfa/pending', { token: t2 })).json();
      await internal(app, 'POST', '/internal/account/mfa/enable', { token: t2, body: { code: codeForStep(p.secret, stepAt(Date.now())) } });
      await resetPassword(pool, 'perdeu2fa', 'senha nova pelo terminal', { disableMfa: true });
      const res = await log('perdeu2fa', 'senha nova pelo terminal');
      assert.ok(res.json().token);
      assert.equal((await pool.query(`SELECT 1 FROM recovery_codes r JOIN users u ON u.id = r.user_id WHERE u.username = 'perdeu2fa'`)).rowCount, 0);
    });
  });

  describe('2FA obrigatório', () => {
    const devices = (token) => internal(app, 'GET', '/internal/devices', { token });
    const setMfaAdmins = (token, required) => internal(app, 'POST', '/internal/admin/mfa-admins', { token, body: { required } });

    test('Super Admin sem 2FA só consegue configurá-lo; depois não consegue desligar', async () => {
      const created = await internal(app, 'POST', '/internal/admin/users', { token: admin, body: { username: 'outroraiz', role: 'superadmin' } });
      assert.equal(created.statusCode, 200);
      const tok = await login(app, 'outroraiz', created.json().password);
      // A troca de senha vem antes do 2FA.
      assert.deepEqual((await devices(tok)).json(), { error: 'password_change_required' });
      assert.equal((await internal(app, 'POST', '/internal/account/mfa/setup', { token: tok, body: { currentPassword: created.json().password } })).statusCode, 403);
      await internal(app, 'POST', '/internal/auth/password', { token: tok, body: { currentPassword: created.json().password, newPassword: USER_PASSWORD } });
      const session = (await internal(app, 'GET', '/internal/auth/session', { token: tok })).json();
      assert.equal(session.user.mfaSetupRequired, true);
      const blocked = await devices(tok);
      assert.equal(blocked.statusCode, 403);
      assert.deepEqual(blocked.json(), { error: 'mfa_setup_required' });
      assert.equal((await internal(app, 'GET', '/internal/admin/overview', { token: tok })).statusCode, 403);
      assert.equal((await internal(app, 'GET', '/internal/account', { token: tok })).statusCode, 200);
      const { secret } = await enableMfa(app, tok, USER_PASSWORD);
      assert.equal((await devices(tok)).statusCode, 200);
      const off = await internal(app, 'POST', '/internal/account/mfa/disable', {
        token: tok, body: { currentPassword: USER_PASSWORD, code: codeForStep(secret, stepAt(Date.now()) + 1) },
      });
      assert.deepEqual(off.json(), { error: 'mfa_required' });
      assert.ok((await pool.query(`SELECT 1 FROM users WHERE username = 'outroraiz' AND totp_enabled_at IS NOT NULL`)).rowCount);
    });

    test('ajuste dos donos de conta: desligado por padrão, só o Super Admin muda, Usuário não é afetado', async () => {
      const dono = await userToken(app, admin, 'donomfa');
      const atend = await internal(app, 'POST', '/internal/admin/users', { token: dono, body: { username: 'atendmfa', role: 'user' } });
      const atendTok = await login(app, 'atendmfa', atend.json().password);
      await internal(app, 'POST', '/internal/auth/password', { token: atendTok, body: { currentPassword: atend.json().password, newPassword: USER_PASSWORD } });
      assert.equal((await internal(app, 'GET', '/internal/admin/overview', { token: admin })).json().mfaRequiredAdmins, false);
      assert.equal((await devices(dono)).statusCode, 200);
      assert.equal((await setMfaAdmins(dono, true)).statusCode, 403);

      assert.equal((await setMfaAdmins(admin, true)).statusCode, 200);
      assert.equal((await internal(app, 'GET', '/internal/admin/overview', { token: admin })).json().mfaRequiredAdmins, true);
      assert.deepEqual((await devices(dono)).json(), { error: 'mfa_setup_required' });
      assert.equal((await devices(atendTok)).statusCode, 200);
      assert.equal((await devices(admin)).statusCode, 200);
      const { secret } = await enableMfa(app, dono, USER_PASSWORD);
      assert.equal((await devices(dono)).statusCode, 200);
      const code = codeForStep(secret, stepAt(Date.now()) + 1);
      const off = (body) => internal(app, 'POST', '/internal/account/mfa/disable', { token: dono, body });
      assert.deepEqual((await off({ currentPassword: USER_PASSWORD, code })).json(), { error: 'mfa_required' });

      assert.equal((await setMfaAdmins(admin, false)).statusCode, 200);
      assert.equal((await off({ currentPassword: USER_PASSWORD, code })).statusCode, 200);
      const actions = (await pool.query(`SELECT action FROM audit_log WHERE action LIKE '2fa_admins_%' ORDER BY id`)).rows.map((r) => r.action);
      assert.deepEqual(actions, ['2fa_admins_obrigatorio', '2fa_admins_opcional']);
    });
  });

  describe('papéis em cada rota de administração', () => {
    test('Usuário (atendimento), Mecânico e Admin são recusados onde não podem, antes de qualquer outra conferência', async () => {
      const dono = await userToken(app, admin, 'papeldono');
      const atend = await internal(app, 'POST', '/internal/admin/users', { token: dono, body: { username: 'papelatend', role: 'user' } });
      const atendTok = await login(app, 'papelatend', atend.json().password);
      await internal(app, 'POST', '/internal/auth/password', { token: atendTok, body: { currentPassword: atend.json().password, newPassword: USER_PASSWORD } });
      const dev = (await internal(app, 'POST', '/internal/devices', { token: dono, body: { name: 'Carro dos papéis' } })).json();
      const alvo = (await pool.query(`SELECT id FROM users WHERE username = 'papelatend'`)).rows[0].id;
      // Mecânico com um veículo pareado liberado: mesmo nele, nada de gestão
      const pareado = await pairDevice(app, dono, 'cdcdcdcd-1111-4111-8111-cdcdcdcdcdcd');
      const mec = await internal(app, 'POST', '/internal/admin/users', { token: dono, body: { username: 'papelmec', role: 'mechanic', deviceIds: [pareado.id] } });
      const mecPrimeiro = await login(app, 'papelmec', mec.json().password);
      await internal(app, 'POST', '/internal/auth/password', { token: mecPrimeiro, body: { currentPassword: mec.json().password, newPassword: USER_PASSWORD } });
      const mecTok = await login(app, 'papelmec', USER_PASSWORD);
      const mecId = (await pool.query(`SELECT id FROM users WHERE username = 'papelmec'`)).rows[0].id;

      // rotas de quem gerencia (Super Admin e Admin): o Usuário só visualiza
      const deGestor = [
        ['GET', '/internal/admin/overview'],
        ['POST', '/internal/admin/users', { username: 'papelnovo', role: 'user' }],
        ['POST', `/internal/admin/users/${alvo}/disabled`, { disabled: true }],
        ['POST', `/internal/admin/users/${alvo}/delete`],
        ['POST', '/internal/devices', { name: 'Não pode' }],
        ['POST', `/internal/devices/${dev.id}/pairing-code`],
        ['POST', `/internal/devices/${dev.id}/revoke`],
        ['POST', `/internal/devices/${dev.id}/delete`],
        ['POST', `/internal/admin/users/${mecId}/mechanic`, { deviceIds: [pareado.id] }],
        ['GET', `/internal/devices/${pareado.id}/shares`],
        ['POST', `/internal/devices/${pareado.id}/shares`, { days: 1 }],
        ['POST', `/internal/devices/${pareado.id}/pairing-code`],
      ];
      // rotas só do Super Admin: nem o dono de conta entra
      const deSuper = [
        ['POST', '/internal/admin/signup', { open: true }],
        ['POST', '/internal/admin/mfa-admins', { required: true }],
        ['POST', `/internal/admin/users/${alvo}/impersonate`],
      ];
      const chama = ([method, url, body], token) => internal(app, method, url, { token, ...(body ? { body } : {}) });
      for (const [quem, token] of [['Usuário', atendTok], ['Mecânico', mecTok]]) {
        for (const rota of [...deGestor, ...deSuper]) {
          const res = await chama(rota, token);
          assert.equal(res.statusCode, 403, `${quem} em ${rota[1]}`);
          assert.deepEqual(res.json(), { error: 'forbidden' }, `${quem} em ${rota[1]}`);
        }
      }
      for (const rota of deSuper) {
        const res = await chama(rota, dono);
        assert.deepEqual(res.json(), { error: 'forbidden' }, `Admin em ${rota[1]}`);
      }
      // nada mudou: o atendente segue ativo, o dispositivo segue lá e o cadastro segue fechado
      assert.equal((await pool.query(`SELECT disabled FROM users WHERE username = 'papelatend'`)).rows[0].disabled, false);
      assert.equal((await internal(app, 'GET', `/internal/devices/${dev.id}`, { token: dono })).statusCode, 200);
      assert.equal((await internal(app, 'GET', '/internal/signup')).json().open, false);
    });
  });

  describe('confirmar a senha em ações críticas', () => {
    const vence = (token) => pool.query(`UPDATE sessions SET reauth_at = now() - interval '11 minutes' WHERE token_hash = $1`, [sha256(token)]);
    const reauth = (token, body) => internal(app, 'POST', '/internal/auth/reauth', { token, body });

    test('login vale por 10 min; depois, ações críticas pedem a senha (e o 2FA) de novo', async () => {
      const created = await internal(app, 'POST', '/internal/admin/users', { token: admin, body: { username: 'reauthraiz', role: 'superadmin' } });
      let tok = await login(app, 'reauthraiz', created.json().password);
      await internal(app, 'POST', '/internal/auth/password', { token: tok, body: { currentPassword: created.json().password, newPassword: USER_PASSWORD } });
      const { secret, recoveryCodes } = await enableMfa(app, tok, USER_PASSWORD);
      const dev = (await internal(app, 'POST', '/internal/devices', { token: tok, body: { name: 'Celular reauth' } })).json();
      // logo depois do login, a ação crítica passa
      assert.equal((await internal(app, 'POST', `/internal/devices/${dev.id}/pairing-code`, { token: tok })).statusCode, 200);

      await vence(tok);
      for (const [url, body] of [
        [`/internal/devices/${dev.id}/pairing-code`], [`/internal/devices/${dev.id}/revoke`], [`/internal/devices/${dev.id}/delete`],
        ['/internal/admin/signup', { open: false }], ['/internal/admin/mfa-admins', { required: false }],
        ['/internal/admin/users', { username: 'reauthnovo', role: 'admin' }],
      ]) {
        assert.deepEqual((await internal(app, 'POST', url, { token: tok, ...(body ? { body } : {}) })).json(), { error: 'reauth_required' }, url);
      }
      // ações comuns seguem livres
      assert.equal((await internal(app, 'GET', '/internal/devices', { token: tok })).statusCode, 200);

      assert.deepEqual((await reauth(tok, { password: 'senha errada mesmo' })).json(), { error: 'reauth_failed' });
      assert.deepEqual((await reauth(tok, { password: USER_PASSWORD })).json(), { error: 'reauth_failed' });            // falta o código
      assert.deepEqual((await reauth(tok, { password: USER_PASSWORD, code: '000000' })).json(), { error: 'reauth_failed' });
      assert.equal((await reauth(tok, { password: USER_PASSWORD, code: codeForStep(secret, stepAt(Date.now()) + 1) })).statusCode, 200);
      assert.equal((await internal(app, 'POST', `/internal/devices/${dev.id}/revoke`, { token: tok })).statusCode, 200);

      await vence(tok);
      assert.equal((await reauth(tok, { password: USER_PASSWORD, code: recoveryCodes[0] })).statusCode, 200);   // código de recuperação também vale
      assert.equal((await internal(app, 'POST', `/internal/devices/${dev.id}/delete`, { token: tok })).statusCode, 200);
      const acoes = (await pool.query(`SELECT action FROM audit_log WHERE actor = 'reauthraiz' AND action LIKE 'reautenticacao%' ORDER BY id`)).rows.map((r) => r.action);
      assert.deepEqual(acoes, ['reautenticacao_recusada', 'reautenticacao_recusada', 'reautenticacao_recusada', 'reautenticacao', 'reautenticacao']);
      tok = null;
    });

    test('conta sem 2FA confirma só com a senha', async () => {
      const tok = await userToken(app, admin, 'reauthdono');
      const dev = (await internal(app, 'POST', '/internal/devices', { token: tok, body: { name: 'Carro do dono' } })).json();
      await vence(tok);
      assert.deepEqual((await internal(app, 'POST', `/internal/devices/${dev.id}/delete`, { token: tok })).json(), { error: 'reauth_required' });
      assert.equal((await reauth(tok, { password: USER_PASSWORD })).statusCode, 200);
      assert.equal((await internal(app, 'POST', `/internal/devices/${dev.id}/delete`, { token: tok })).statusCode, 200);
    });

    test('modo suporte: quem confirma é o Super Admin, e a volta não conta como confirmação', async () => {
      const created = await internal(app, 'POST', '/internal/admin/users', { token: admin, body: { username: 'reauthsup', role: 'superadmin' } });
      const sup = await login(app, 'reauthsup', created.json().password);
      await internal(app, 'POST', '/internal/auth/password', { token: sup, body: { currentPassword: created.json().password, newPassword: USER_PASSWORD } });
      const { secret, recoveryCodes } = await enableMfa(app, sup, USER_PASSWORD);
      await userToken(app, admin, 'reauthalvo');
      const alvo = (await pool.query(`SELECT id FROM users WHERE username = 'reauthalvo'`)).rows[0].id;

      await vence(sup);
      assert.deepEqual((await internal(app, 'POST', `/internal/admin/users/${alvo}/impersonate`, { token: sup })).json(), { error: 'reauth_required' });
      assert.equal((await reauth(sup, { password: USER_PASSWORD, code: codeForStep(secret, stepAt(Date.now()) + 1) })).statusCode, 200);
      const visita = (await internal(app, 'POST', `/internal/admin/users/${alvo}/impersonate`, { token: sup })).json().token;
      assert.ok(visita);
      const dev = (await internal(app, 'POST', '/internal/devices', { token: visita, body: { name: 'Carro visitado' } })).json();
      // a sessão de suporte nasce sem confirmação; a senha do visitado não vale, a do Super Admin (com 2FA) sim
      assert.deepEqual((await internal(app, 'POST', `/internal/devices/${dev.id}/revoke`, { token: visita })).json(), { error: 'reauth_required' });
      assert.deepEqual((await reauth(visita, { password: USER_PASSWORD })).json(), { error: 'reauth_failed' });
      // o código do app desta janela já foi gasto (não vale duas vezes): o de recuperação serve
      assert.equal((await reauth(visita, { password: USER_PASSWORD, code: recoveryCodes[0] })).statusCode, 200);
      assert.equal((await internal(app, 'POST', `/internal/devices/${dev.id}/revoke`, { token: visita })).statusCode, 200);

      const volta = (await internal(app, 'POST', '/internal/auth/impersonate/stop', { token: visita })).json().token;
      assert.deepEqual((await internal(app, 'POST', '/internal/admin/signup', { token: volta, body: { open: false } })).json(), { error: 'reauth_required' });
    });
  });

  describe('bloqueio por rede', () => {
    const tenta = (username, password, ip) => internal(app, 'POST', '/internal/auth/login', { body: { username, password }, ip });
    const entrou = async (username, password, ip) => Boolean((await tenta(username, password, ip)).json().token);

    test('erros de uma rede só bloqueiam aquela rede; o dono segue entrando das outras', async () => {
      await userToken(app, admin, 'bloqrede');   // primeiro login, de 127.0.0.1: rede conhecida
      for (let i = 0; i < 6; i += 1) await tenta('bloqrede', 'senha errada de propósito', '203.0.113.10');
      // a rede do ataque fica bloqueada até com a senha certa, e a resposta é a mesma de senha errada
      const bloqueado = await tenta('bloqrede', USER_PASSWORD, '203.0.113.99');
      assert.equal(bloqueado.statusCode, 401);
      assert.deepEqual(bloqueado.json(), (await tenta('bloqrede', 'outra errada qualquer', '198.51.100.1')).json());
      assert.equal(await entrou('bloqrede', USER_PASSWORD, '127.0.0.1'), true);       // rede conhecida
      assert.equal(await entrou('bloqrede', USER_PASSWORD, '192.0.2.50'), true);      // outra rede, sem trava de conta
      const linhas = (await pool.query(`SELECT net, failures FROM login_throttle t JOIN users u ON u.id = t.user_id WHERE u.username = 'bloqrede' ORDER BY net`)).rows;
      assert.deepEqual(linhas.map((r) => r.net), ['198.51.100.0/24', '203.0.113.0/24']);
    });

    test('muitos erros espalhados fecham a conta só para redes novas; das conhecidas o dono entra', async () => {
      await userToken(app, admin, 'bloqespalhado');
      await pool.query(`UPDATE users SET email = 'bloqespalhado@exemplo.test' WHERE username = 'bloqespalhado'`);
      for (let rede = 1; rede <= 5; rede += 1) {
        for (let i = 0; i < 4; i += 1) await tenta('bloqespalhado', 'senha errada de propósito', `198.18.${rede}.7`);   // 4 por rede: nenhuma rede trava
      }
      assert.equal(await entrou('bloqespalhado', USER_PASSWORD, '198.18.99.1'), false);   // rede nova: fechada
      assert.equal(await entrou('bloqespalhado', USER_PASSWORD, '127.0.0.5'), true);      // rede conhecida: abre e zera
      assert.equal(await entrou('bloqespalhado', USER_PASSWORD, '198.18.99.1'), true);    // depois do login certo, reabre
      const assuntos = (await pool.query(`SELECT subject FROM mail_outbox WHERE recipient = 'bloqespalhado@exemplo.test'`)).rows.map((r) => r.subject);
      assert.equal(assuntos.filter((x) => /fechada para redes novas/.test(x)).length, 1);
      assert.equal(assuntos.filter((x) => /bloqueada por tentativas/.test(x)).length, 0);
    });

    test('redefinir a senha (tela ou servidor) limpa os bloqueios', async () => {
      await userToken(app, admin, 'bloqreset');
      for (let i = 0; i < 5; i += 1) await tenta('bloqreset', 'senha errada de propósito', '203.0.113.20');
      await resetPassword(pool, 'bloqreset', 'senha nova pelo terminal 3');
      assert.equal((await pool.query(`SELECT count(*)::int AS n FROM login_throttle t JOIN users u ON u.id = t.user_id WHERE u.username = 'bloqreset'`)).rows[0].n, 0);
      assert.equal(await entrou('bloqreset', 'senha nova pelo terminal 3', '203.0.113.20'), true);
    });
  });

  describe('auditoria protegida', () => {
    test('o papel da aplicação registra e limpa o que passou de 1 ano, mas não apaga, altera, esvazia nem derruba', async () => {
      const sql = readFileSync(new URL('../../scripts/proteger-auditoria.sql', import.meta.url), 'utf8');
      const c = await pool.connect();
      const recusa = async (q) => {
        await c.query('SAVEPOINT s');
        try {
          await c.query(q);
          assert.fail(`deveria recusar: ${q}`);
        } catch (error) {
          if (error.code === 'ERR_ASSERTION') throw error;
          await c.query('ROLLBACK TO SAVEPOINT s');
          return error.message;
        }
      };
      try {
        // como na produção: o papel da aplicação é dono do schema, da tabela e da função (aplicou as migrações)
        await c.query('DROP ROLE IF EXISTS app_auditoria');
        await c.query('CREATE ROLE app_auditoria NOLOGIN');
        await c.query('ALTER SCHEMA public OWNER TO app_auditoria');
        await c.query('ALTER TABLE audit_log OWNER TO app_auditoria');
        await c.query('ALTER FUNCTION audit_purge() OWNER TO app_auditoria');
        await c.query(sql);
        await c.query(`INSERT INTO audit_log (actor, action, at) VALUES ('teste', 'antigo', now() - interval '400 days'), ('teste', 'recente', now() - interval '10 days')`);

        await c.query('BEGIN');
        await c.query('SET LOCAL ROLE app_auditoria');
        await c.query(`INSERT INTO audit_log (actor, action) VALUES ('teste', 'novo')`);
        assert.ok((await c.query('SELECT count(*)::int AS n FROM audit_log')).rows[0].n >= 3);
        assert.match(await recusa('DELETE FROM audit_log'), /permission denied/);
        assert.match(await recusa(`UPDATE audit_log SET actor = 'outro'`), /permission denied/);
        assert.match(await recusa('TRUNCATE audit_log'), /permission denied/);
        // quem não é dono pode até pedir GRANT: o Postgres só avisa e não concede nada
        await c.query('GRANT ALL ON audit_log TO app_auditoria');
        assert.match(await recusa('DELETE FROM audit_log'), /permission denied/);
        assert.match(await recusa('DROP TABLE audit_log'), /protegida/);
        assert.match(await recusa('DROP EVENT TRIGGER protege_auditoria'), /must be owner|permission denied/);
        assert.equal((await c.query('SELECT audit_purge() AS n')).rows[0].n, '1');
        const sobrou = (await c.query(`SELECT action FROM audit_log WHERE actor = 'teste' ORDER BY id`)).rows.map((r) => r.action);
        assert.deepEqual(sobrou, ['recente', 'novo']);
        await c.query('COMMIT');
      } finally {
        await c.query('ROLLBACK').catch(() => {});
        await c.query('DROP EVENT TRIGGER IF EXISTS protege_auditoria');
        await c.query('ALTER SCHEMA public OWNER TO CURRENT_USER');
        await c.query('REASSIGN OWNED BY app_auditoria TO CURRENT_USER');
        await c.query('DROP OWNED BY app_auditoria');
        await c.query('DROP ROLE IF EXISTS app_auditoria');
        c.release();
      }
    });
  });

  describe('trocar o aplicativo autenticador', () => {
    const replace = (token, body) => internal(app, 'POST', '/internal/account/mfa/replace', { token, body });

    test('pede senha e código atual; o antigo vale até confirmar o novo; códigos e sessões renovados', async () => {
      const tok = await userToken(app, admin, 'trocamfa');
      await pool.query(`UPDATE users SET email = 'trocamfa@exemplo.test' WHERE username = 'trocamfa'`);
      assert.deepEqual((await replace(tok, { currentPassword: USER_PASSWORD, code: '123456' })).json(), { error: 'mfa_not_enabled' });
      const { secret: antigo, recoveryCodes } = await enableMfa(app, tok, USER_PASSWORD);
      const outra = (await internal(app, 'POST', '/internal/auth/login', { body: { username: 'trocamfa', password: USER_PASSWORD } })).json();
      const outraTok = (await internal(app, 'POST', '/internal/auth/mfa', { body: { mfaToken: outra.mfaToken, code: recoveryCodes[0] } })).json().token;
      assert.ok(outraTok);

      assert.equal((await replace(tok, { currentPassword: 'senha errada mesmo', code: codeForStep(antigo, stepAt(Date.now())) })).statusCode, 400);
      assert.deepEqual((await replace(tok, { currentPassword: USER_PASSWORD, code: '000000' })).json(), { error: 'mfa_code_invalid' });
      assert.equal((await replace(tok, { currentPassword: USER_PASSWORD, code: recoveryCodes[1] })).statusCode, 200);
      const pend = (await internal(app, 'GET', '/internal/account/mfa/pending', { token: tok })).json();
      assert.equal(pend.replacing, true);
      assert.notEqual(pend.secret, antigo);
      // antes de confirmar, o antigo continua valendo
      assert.equal((await pool.query(`SELECT 1 FROM users WHERE username = 'trocamfa' AND totp_enabled_at IS NOT NULL AND totp_pending IS NOT NULL`)).rowCount, 1);

      const on = await internal(app, 'POST', '/internal/account/mfa/enable', { token: tok, body: { code: codeForStep(pend.secret, stepAt(Date.now())) } });
      assert.equal(on.statusCode, 200);
      assert.equal(on.json().recoveryCodes.length, 10);
      assert.equal((await internal(app, 'GET', '/internal/devices', { token: outraTok })).statusCode, 401);   // outras sessões caem
      const l = (await internal(app, 'POST', '/internal/auth/login', { body: { username: 'trocamfa', password: USER_PASSWORD } })).json();
      assert.equal((await internal(app, 'POST', '/internal/auth/mfa', { body: { mfaToken: l.mfaToken, code: recoveryCodes[2] } })).statusCode, 401);   // código antigo não vale
      const ok = await internal(app, 'POST', '/internal/auth/mfa', { body: { mfaToken: l.mfaToken, code: on.json().recoveryCodes[0] } });
      assert.ok(ok.json().token);
      const acoes = (await pool.query(`SELECT action FROM audit_log WHERE target = 'trocamfa' AND action LIKE '2fa_%' ORDER BY id`)).rows.map((r) => r.action);
      assert.deepEqual(acoes, ['2fa_ativado', '2fa_trocado']);
      const mails = (await pool.query(`SELECT subject FROM mail_outbox WHERE recipient = 'trocamfa@exemplo.test'`)).rows;
      assert.equal(mails.filter((m) => /autenticador trocado/.test(m.subject)).length, 1);
    });

    test('Super Admin com 2FA obrigatório também troca', async () => {
      const created = await internal(app, 'POST', '/internal/admin/users', { token: admin, body: { username: 'trocaraiz', role: 'superadmin' } });
      const tok = await login(app, 'trocaraiz', created.json().password);
      await internal(app, 'POST', '/internal/auth/password', { token: tok, body: { currentPassword: created.json().password, newPassword: USER_PASSWORD } });
      const { recoveryCodes } = await enableMfa(app, tok, USER_PASSWORD);
      assert.equal((await replace(tok, { currentPassword: USER_PASSWORD, code: recoveryCodes[0] })).statusCode, 200);
      const pend = (await internal(app, 'GET', '/internal/account/mfa/pending', { token: tok })).json();
      const on = await internal(app, 'POST', '/internal/account/mfa/enable', { token: tok, body: { code: codeForStep(pend.secret, stepAt(Date.now())) } });
      assert.equal(on.statusCode, 200);
      assert.equal((await internal(app, 'GET', '/internal/devices', { token: tok })).statusCode, 200);
    });
  });

  describe('alertas por e-mail', () => {
    const outbox = async (recipient) => (await pool.query(
      'SELECT subject, body FROM mail_outbox WHERE recipient = $1 ORDER BY id', [recipient],
    )).rows;
    const setEmail = (username, email) => pool.query('UPDATE users SET email = $2 WHERE username = $1', [username, email]);
    const tryLogin = (username, password, ip) => internal(app, 'POST', '/internal/auth/login', { body: { username, password }, ip });

    test('conta bloqueada: um aviso por sequência, com o IP e sem a senha', async () => {
      await userToken(app, admin, 'alertabloq');
      await setEmail('alertabloq', 'alertabloq@exemplo.test');
      for (let i = 0; i < 7; i += 1) await tryLogin('alertabloq', 'senha errada de propósito', '203.0.113.5');
      const mails = await outbox('alertabloq@exemplo.test');
      assert.equal(mails.length, 1);
      assert.match(mails[0].subject, /bloqueada/);
      assert.ok(mails[0].body.includes('203.0.113.5'));
      assert.ok(!mails[0].body.includes('senha errada de propósito'));
    });

    test('Usuário sem e-mail avisa o dono da conta; sem e-mail nenhum, nada sai', async () => {
      const dono = await userToken(app, admin, 'alertadono');
      await setEmail('alertadono', 'alertadono@exemplo.test');
      const atend = await internal(app, 'POST', '/internal/admin/users', { token: dono, body: { username: 'alertaatend', role: 'user' } });
      assert.equal(atend.statusCode, 200);
      for (let i = 0; i < 5; i += 1) await tryLogin('alertaatend', 'senha errada de propósito', '203.0.113.6');
      const mails = await outbox('alertadono@exemplo.test');
      assert.equal(mails.length, 1);
      assert.ok(mails[0].subject.includes('alertaatend'));
      await userToken(app, admin, 'alertasem');
      const before = (await pool.query('SELECT count(*)::int AS n FROM mail_outbox')).rows[0].n;
      for (let i = 0; i < 5; i += 1) await tryLogin('alertasem', 'senha errada de propósito', '203.0.113.7');
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM mail_outbox')).rows[0].n, before);
    });

    test('login de administração de rede nova avisa; mesma rede e perfil Usuário não', async () => {
      await userToken(app, admin, 'alertaip');   // primeiro login, de 127.0.0.1
      await setEmail('alertaip', 'alertaip@exemplo.test');
      assert.ok((await tryLogin('alertaip', USER_PASSWORD, '127.0.0.9')).json().token);
      assert.equal((await outbox('alertaip@exemplo.test')).length, 0);
      assert.ok((await tryLogin('alertaip', USER_PASSWORD, '198.51.100.10')).json().token);
      assert.ok((await tryLogin('alertaip', USER_PASSWORD, '198.51.100.20')).json().token);
      assert.ok((await tryLogin('alertaip', USER_PASSWORD, '::ffff:198.51.100.30')).json().token);
      const mails = await outbox('alertaip@exemplo.test');
      assert.equal(mails.length, 1);
      assert.match(mails[0].subject, /endereço novo/);
      assert.ok(mails[0].body.includes('198.51.100.10'));

      const dono = await userToken(app, admin, 'alertaip2');
      await setEmail('alertaip2', 'alertaip2@exemplo.test');
      const at = await internal(app, 'POST', '/internal/admin/users', { token: dono, body: { username: 'alertaipuser', role: 'user' } });
      const first = await tryLogin('alertaipuser', at.json().password, '127.0.0.1');
      await internal(app, 'POST', '/internal/auth/password', { token: first.json().token, body: { currentPassword: at.json().password, newPassword: USER_PASSWORD } });
      assert.ok((await tryLogin('alertaipuser', USER_PASSWORD, '192.0.2.44')).json().token);
      assert.equal((await outbox('alertaip2@exemplo.test')).length, 0);
    });

    test('código do autenticador errado até o fim e 2FA desligado avisam', async () => {
      const tok = await userToken(app, admin, 'alertamfa');
      await setEmail('alertamfa', 'alertamfa@exemplo.test');
      const { secret } = await enableMfa(app, tok, USER_PASSWORD);
      const { mfaToken } = (await tryLogin('alertamfa', USER_PASSWORD, '203.0.113.8')).json();
      for (let i = 0; i < 6; i += 1) {
        await internal(app, 'POST', '/internal/auth/mfa', { body: { mfaToken, code: '000000' }, ip: '203.0.113.8' });
      }
      let mails = await outbox('alertamfa@exemplo.test');
      assert.equal(mails.length, 1);
      assert.match(mails[0].subject, /código errado/);
      const off = await internal(app, 'POST', '/internal/account/mfa/disable', {
        token: tok, body: { currentPassword: USER_PASSWORD, code: codeForStep(secret, stepAt(Date.now()) + 1) },
      });
      assert.equal(off.statusCode, 200);
      mails = await outbox('alertamfa@exemplo.test');
      assert.equal(mails.length, 2);
      assert.match(mails[1].subject, /desligada/);
    });

    test('2FA desligado pela linha de comando avisa só se estava ligado', async () => {
      const tok = await userToken(app, admin, 'alertacli');
      await setEmail('alertacli', 'alertacli@exemplo.test');
      await resetPassword(pool, 'alertacli', 'senha nova pelo terminal 1', { disableMfa: true });
      assert.equal((await outbox('alertacli@exemplo.test')).length, 0);
      const t2 = await login(app, 'alertacli', 'senha nova pelo terminal 1');
      await internal(app, 'POST', '/internal/auth/password', { token: t2, body: { currentPassword: 'senha nova pelo terminal 1', newPassword: USER_PASSWORD } });
      await enableMfa(app, t2, USER_PASSWORD);
      await resetPassword(pool, 'alertacli', 'senha nova pelo terminal 2', { disableMfa: true });
      const mails = await outbox('alertacli@exemplo.test');
      assert.equal(mails.length, 1);
      assert.ok(mails[0].body.includes('administrador do servidor'));
      assert.ok(tok);
    });

    test('novo aparelho pareado avisa o dono com o nome do dispositivo', async () => {
      const tok = await userToken(app, admin, 'alertapar');
      await setEmail('alertapar', 'alertapar@exemplo.test');
      await pairDevice(app, tok, '0b6d2c3b-4a59-4e6f-8a7b-0c1d2e3f4a5c');
      const mails = await outbox('alertapar@exemplo.test');
      assert.equal(mails.length, 1);
      assert.match(mails[0].subject, /aparelho pareado/);
      assert.ok(mails[0].body.includes('Celular de teste'));
    });
  });

  describe('sessões ativas', () => {
    test('lista as próprias e encerra sem atingir outras contas', async () => {
      const t1 = await userToken(app, admin, 'sessoes1');
      const t2 = await login(app, 'sessoes1', USER_PASSWORD);
      const list = (await internal(app, 'GET', '/internal/account/sessions', { token: t1 })).json().sessions;
      assert.equal(list.length, 2);
      assert.equal(list.filter((x) => x.current).length, 1);
      assert.ok(!JSON.stringify(list).includes('token_hash'));
      const other = list.find((x) => !x.current);
      const intruso = await userToken(app, admin, 'sessoes2');
      assert.equal((await internal(app, 'POST', `/internal/account/sessions/${other.id}/revoke`, { token: intruso })).statusCode, 404);
      const me = list.find((x) => x.current);
      assert.equal((await internal(app, 'POST', `/internal/account/sessions/${me.id}/revoke`, { token: t1 })).statusCode, 404);
      assert.equal((await internal(app, 'POST', `/internal/account/sessions/${other.id}/revoke`, { token: t1 })).statusCode, 200);
      assert.equal((await internal(app, 'GET', '/internal/auth/session', { token: t2 })).statusCode, 401);
      assert.equal((await internal(app, 'GET', '/internal/auth/session', { token: t1 })).statusCode, 200);
    });
  });

  describe('esqueci a senha', () => {
    const lastLink = async (to) => /token=([A-Za-z0-9_-]+)/.exec((await pool.query('SELECT body FROM mail_outbox WHERE recipient = $1 ORDER BY id DESC LIMIT 1', [to])).rows[0]?.body ?? '')?.[1];
    const forgot = (email) => internal(app, 'POST', '/internal/auth/forgot', { body: { email } });
    const reset = (token, newPassword) => internal(app, 'POST', '/internal/auth/reset', { body: { token, newPassword } });
    let tok;

    before(async () => {
      await setMailReady(pool, true);
      tok = await userToken(app, admin, 'esquecida');
      await pool.query(`UPDATE users SET email = 'esquecida@exemplo.test' WHERE username = 'esquecida'`);
    });

    test('e-mail desconhecido responde igual e nada é enviado', async () => {
      const a = await forgot('ninguem-aqui@exemplo.test');
      const b = await forgot('esquecida@exemplo.test');
      assert.equal(a.statusCode, b.statusCode);
      assert.equal(a.body, b.body);
      assert.equal((await pool.query(`SELECT 1 FROM mail_outbox WHERE recipient = 'ninguem-aqui@exemplo.test'`)).rowCount, 0);
    });

    test('senha fraca não gasta o link; troca encerra sessões; link vale uma vez', async () => {
      const token = await lastLink('esquecida@exemplo.test');
      assert.ok(!JSON.stringify((await pool.query('SELECT * FROM password_resets')).rows).includes(token));
      assert.deepEqual((await reset(token, 'curta')).json(), { error: 'password_too_short' });
      assert.equal((await reset(token, 'uma nova frase bem comprida aqui')).statusCode, 200);
      assert.equal((await reset(token, 'outra nova frase bem comprida')).statusCode, 400);
      assert.equal((await internal(app, 'GET', '/internal/auth/session', { token: tok })).statusCode, 401);
      assert.ok(await login(app, 'esquecida', 'uma nova frase bem comprida aqui'));
      assert.equal(await login(app, 'esquecida', USER_PASSWORD), null);
    });

    test('link vencido e pedido repetido são barrados', async () => {
      await pool.query('DELETE FROM password_resets');
      await forgot('esquecida@exemplo.test');
      const before2 = (await pool.query('SELECT count(*)::int n FROM mail_outbox')).rows[0].n;
      await forgot('esquecida@exemplo.test');
      assert.equal((await pool.query('SELECT count(*)::int n FROM mail_outbox')).rows[0].n, before2);
      const token = await lastLink('esquecida@exemplo.test');
      await pool.query(`UPDATE password_resets SET expires_at = now() - interval '1 minute'`);
      assert.deepEqual((await reset(token, 'uma nova frase bem comprida aqui')).json(), { error: 'reset_link_invalid' });
    });
  });

  describe('personificação', () => {
    let alvo; let alvoId; let superTok;

    before(async () => {
      alvo = await userToken(app, admin, 'alvo');
      alvoId = (await pool.query(`SELECT id FROM users WHERE username = 'alvo'`)).rows[0].id;
      await pairDevice(app, alvo, 'cccccccc-1111-4111-8111-cccccccccccc');
      superTok = await adminLogin(app);
    });
    const go = (token, id = alvoId) => internal(app, 'POST', `/internal/admin/users/${id}/impersonate`, { token });

    test('só super admin, e nunca contra outro super admin', async () => {
      assert.equal((await go(alvo)).statusCode, 403);
      const superId = (await pool.query(`SELECT id FROM users WHERE role = 'superadmin'`)).rows[0].id;
      assert.equal((await go(superTok, superId)).statusCode, 404);
    });

    test('vê a conta, não toca em dados pessoais, fica na auditoria e volta', async () => {
      const { token } = (await go(superTok)).json();
      assert.equal((await internal(app, 'GET', '/internal/auth/session', { token: superTok })).statusCode, 401);
      const s = (await internal(app, 'GET', '/internal/auth/session', { token })).json();
      assert.equal(s.user.username, 'alvo');
      assert.equal(s.user.impersonatedBy, ADMIN.username);
      assert.ok((await internal(app, 'GET', '/internal/devices', { token })).json().devices.length >= 1);
      for (const [url, body] of [
        ['/internal/auth/password', { currentPassword: USER_PASSWORD, newPassword: 'frase nova bem comprida aqui' }],
        ['/internal/account/email', { newEmail: 'x@exemplo.test', currentPassword: USER_PASSWORD }],
        ['/internal/account/mfa/setup', { currentPassword: USER_PASSWORD }],
        ['/internal/account/delete', { password: USER_PASSWORD }],
        ['/internal/account/profile', { displayName: 'x' }],
        ['/internal/account/sessions/revoke-others', undefined],
      ]) {
        assert.equal((await internal(app, 'POST', url, { token, body })).statusCode, 403, url);
      }
      const logged = await pool.query(`SELECT actor, target FROM audit_log WHERE action = 'personificacao_iniciada' ORDER BY id DESC LIMIT 1`);
      assert.deepEqual(logged.rows[0], { actor: ADMIN.username, target: 'alvo' });
      await pool.query(`UPDATE sessions SET expires_at = expires_at`);
      const expires = (await pool.query(`SELECT expires_at < now() + interval '61 minutes' AS short FROM sessions WHERE impersonator_id IS NOT NULL`)).rows[0];
      assert.equal(expires.short, true);
      const back = await internal(app, 'POST', '/internal/auth/impersonate/stop', { token });
      assert.equal((await internal(app, 'GET', '/internal/auth/session', { token: back.json().token })).json().user.role, 'superadmin');
      assert.equal((await internal(app, 'GET', '/internal/auth/session', { token })).statusCode, 401);
    });

    test('quem não está personificando não pode usar o retorno', async () => {
      assert.equal((await internal(app, 'POST', '/internal/auth/impersonate/stop', { token: alvo })).statusCode, 400);
    });
  });

  describe('percurso', () => {
    let dono; let dev;
    const route = (token, q = 'minutes=1440', id = dev.id) => internal(app, 'GET', `/internal/devices/${id}/route?${q}`, { token });

    before(async () => {
      dono = await userToken(app, admin, 'donorota');
      dev = await pairDevice(app, dono, 'dddddddd-1111-4111-8111-dddddddddddd');
      const now = Date.now();
      const samples = [];
      for (let i = 1; i <= 30; i += 1) samples.push(sample(i, { ts: now - (40 - i) * 1000, tripId: i <= 20 ? 1 : 2, metrics: { speed: i, rpm: 1000 + i, ...(i === 1 ? { 'derived.instantKmPerL': 12.5 } : {}) }, gps: { lat: -10 - i / 1000, lon: -20 - i / 1000 } }));
      samples.push(sample(31, { ts: now - 5000, tripId: 2, metrics: { speed: 9 } }));
      await send(app, dev.deviceToken, samples);
    });

    test('dono vê o traçado em ordem, por período e por viagem', async () => {
      const all = (await route(dono)).json();
      assert.equal(all.total, 30);
      assert.equal(all.points[0].lat, -10.001);
      // Rotação e consumo seguem com cada posição, para o gráfico ligado ao mapa
      assert.equal(all.points[0].rpm, 1001);
      assert.equal(all.points[0].kmpl, 12.5);
      assert.equal(all.points[1].kmpl, null);
      assert.equal(all.trips.length, 2);
      assert.equal((await route(dono, 'minutes=1440&tripId=1')).json().total, 20);
    });

    test('uma viagem só (com as falhas lidas nela) e exportação sem posição para quem não pode ver', async () => {
      await send(app, dev.deviceToken, [sample(60, { ts: Date.now() - 3000, tripId: 2, dtcs: ['P0301'], metrics: { speed: 5 }, gps: { lat: -10.1, lon: -20.1 } })]);
      const uma = (await internal(app, 'GET', `/internal/devices/${dev.id}/trips?tripId=2`, { token: dono })).json();
      assert.equal(uma.trips.length, 1);
      assert.equal(uma.trips[0].id, 2);
      assert.deepEqual(uma.dtcs, ['P0301']);
      assert.equal((await internal(app, 'GET', `/internal/devices/${dev.id}/trips?tripId=x`, { token: dono })).statusCode, 400);
      const exp = (await internal(app, 'GET', `/internal/devices/${dev.id}/trips/1/export`, { token: dono })).json();
      assert.equal(exp.locationAllowed, true);
      assert.equal(exp.samples.length, 20);
      assert.equal(exp.samples[0].lat, -10.001);
      assert.equal(exp.samples[0].metrics.speed, 1);
      assert.equal((await internal(app, 'GET', `/internal/devices/${dev.id}/trips/999/export`, { token: dono })).statusCode, 404);
      const superTok = await adminLogin(app);
      const semPosicao = (await internal(app, 'GET', `/internal/devices/${dev.id}/trips/1/export`, { token: superTok })).json();
      assert.equal(semPosicao.locationAllowed, false);
      assert.ok(!('lat' in semPosicao.samples[0]));
      // Consulta central das exportações: sem permissão, as posições nem saem do banco; resume em até `max` leituras.
      const pontos = await tripExportPoints(pool, dev.id, '1', { withPosition: false, max: 5 });
      assert.equal(pontos.total, 20);
      assert.equal(pontos.step, 4);
      assert.ok(pontos.rows.every((r) => r.latitude === null && r.longitude === null));
      assert.equal(pontos.rows.at(-1).metrics.speed, 20, 'a última leitura sempre entra');
      assert.equal((await tripExportPoints(pool, dev.id, '999', { withPosition: true, max: 5 })).total, 0);
    });

    test('super admin não vê localização de outra conta, em nenhum caminho', async () => {
      const superTok = await adminLogin(app);
      const res = await route(superTok);
      assert.equal(res.statusCode, 403);
      assert.deepEqual(res.json(), { error: 'location_restricted' });
      await send(app, dev.deviceToken, [sample(40, { gps: { lat: -11, lon: -21 } })]);
      const detail = (await internal(app, 'GET', `/internal/devices/${dev.id}`, { token: superTok })).json();
      assert.equal(detail.locationAllowed, false);
      assert.equal(detail.latest.gps, null);
      assert.equal((await internal(app, 'GET', `/internal/devices/${dev.id}`, { token: dono })).json().latest.gps.lat, -11);
    });

    test('outra conta não acessa e parâmetros estranhos são recusados', async () => {
      const outro = await userToken(app, admin, 'outrorota');
      assert.equal((await route(outro)).statusCode, 404);
      assert.equal((await route(dono, 'minutes=7')).statusCode, 400);
      assert.equal((await route(dono, "minutes=60&tripId=1'%20OR%201=1")).statusCode, 400);
    });

    test('percurso longo é reduzido sem perder o último ponto', async () => {
      const big = await userToken(app, admin, 'grande');
      const d = await pairDevice(app, big, 'eeeeeeee-1111-4111-8111-eeeeeeeeeeee');
      const { rows } = await pool.query(`SELECT 1`);
      assert.equal(rows.length, 1);
      await pool.query(
        `INSERT INTO telemetry_samples (device_id, seq, ts, metrics, latitude, longitude)
         SELECT $1, g, now() - make_interval(secs => 5000 - g), '{}'::jsonb, -10 - g / 100000.0, -20 FROM generate_series(1, 4500) g`,
        [d.id],
      );
      const r = (await route(big, 'minutes=1440', d.id)).json();
      assert.equal(r.total, 4500);
      assert.ok(r.points.length <= 2001);
      assert.ok(Math.abs(r.points.at(-1).lat - (-10 - 4500 / 100000)) < 1e-9);
    });

    test('viagem guardada em trips: segue na lista, na página e no mapa depois da limpeza das amostras', async () => {
      const { simplifyRoute } = await import('../src/trips.js');
      assert.ok(await rollupTrips(pool, 3) >= 2);
      assert.equal(await rollupTrips(pool, 3), 0, 'sem amostra nova, nada a regravar');
      await pool.query('DELETE FROM telemetry_samples WHERE device_id = $1 AND trip_id = 1', [dev.id]);
      const lista = (await internal(app, 'GET', `/internal/devices/${dev.id}/trips`, { token: dono })).json();
      assert.deepEqual(lista.trips.map((t) => [t.id, t.stored]).sort(), [[1, true], [2, false]]);
      assert.equal(lista.pagination.total, 2);
      const uma = (await internal(app, 'GET', `/internal/devices/${dev.id}/trips?tripId=1`, { token: dono })).json();
      assert.equal(uma.trips[0].stored, true);
      assert.ok(uma.trips[0].km > 0);
      const mapa = (await route(dono, 'minutes=1440&tripId=1')).json();
      assert.equal(mapa.stored, true);
      assert.equal(mapa.points.length, 20);
      assert.equal(mapa.points[0].lat, -10.001);
      assert.equal(mapa.points[0].rpm, 1001);
      // limpeza parcial não apaga o resumo completo
      await rollupTrips(pool, 3);
      assert.equal((await pool.query('SELECT samples FROM trips WHERE device_id = $1 AND trip_id = 1', [dev.id])).rows[0].samples, 20);
      // simplificação: reta vira 2 pontos; uma lacuna longa no meio fica marcada
      const reta = Array.from({ length: 1000 }, (_, k) => [-20 - k / 1e5, -10, k, 30, 2000]);
      assert.equal(simplifyRoute(reta, 300).length, 2);
      const comLacuna = reta.map((p, k) => (k >= 500 ? [p[0], p[1], p[2] + 600, p[3], p[4]] : p));
      assert.equal(simplifyRoute(comLacuna, 300).length, 4);
    });
  });

  describe('direção da viagem e desempenho', () => {
    let dono; let dev;
    before(async () => {
      dono = await userToken(app, admin, 'donodirecao');
      dev = await pairDevice(app, dono, 'dbdbdbdb-1111-4111-8111-dbdbdbdbdbdb');
      const now = Date.now();
      const at = (i) => now - (60 - i) * 1000;
      const gps = (i) => ({ lat: -10 - i / 1000, lon: -20 });
      await send(app, dev.deviceToken, [
        sample(1, { ts: at(1), tripId: 3, metrics: { speed: 40, coolant_temp: 88 }, gps: gps(1) }),
        sample(2, { ts: at(2), tripId: 3, metrics: { speed: 50, 'event.type': 1, 'event.g': 0.46, 'event.kmh': 52, 'drive.score': 90, 'drive.p.events': 5 }, gps: gps(2) }),
        sample(3, { ts: at(3), tripId: 3, metrics: { speed: 60, 'perf.0-100': 15.2, 'perf.100-0': 3.6, 'perf.100-0.m': 46 }, gps: gps(3) }),
        sample(4, { ts: at(4), tripId: 3, metrics: { speed: 30, 'event.type': 3, 'event.g': 0.4, 'drive.score': 84, 'drive.rpa': 0.2, 'drive.p.rpa': 11.1, 'drive.p.events': 5 }, gps: gps(4) }),
        sample(5, { ts: at(5), tripId: 4, metrics: { speed: 20, 'perf.0-100': 14.1, 'perf.100-0': 3.4, 'perf.100-0.m': 48 } }),
      ]);
    });

    test('página da viagem: nota (a última), eventos sem posição e corridas; mapa com os eventos', async () => {
      const uma = (await internal(app, 'GET', `/internal/devices/${dev.id}/trips?tripId=3`, { token: dono })).json();
      assert.equal(uma.driving.score.score, 84);
      assert.equal(uma.driving.score.rpa, 0.2);
      assert.equal(uma.driving.score.penalties.rpa, 11.1);
      assert.equal(uma.driving.score.penalties.kml, 0);
      assert.deepEqual(uma.driving.events.map((e) => [e.type, e.g, e.kmh]), [[1, 0.46, 52], [3, 0.4, null]]);
      assert.ok(!('lat' in uma.driving.events[0]), 'a posição só vai pelo percurso');
      assert.deepEqual(uma.driving.runs.map((r) => [r.band, r.s, r.m]), [['0-100', 15.2, null], ['100-0', 3.6, 46]]);
      const mapa = (await internal(app, 'GET', `/internal/devices/${dev.id}/route?minutes=1440&tripId=3`, { token: dono })).json();
      assert.equal(mapa.events.length, 2);
      assert.equal(mapa.events[0].lat, -10.002);
      assert.equal(mapa.points[0].coolant, 88);
      const sem = (await internal(app, 'GET', `/internal/devices/${dev.id}/trips?tripId=4`, { token: dono })).json();
      assert.equal(sem.driving.score, null);
      const superTok = await adminLogin(app);
      assert.equal((await internal(app, 'GET', `/internal/devices/${dev.id}/route?minutes=1440&tripId=3`, { token: superTok })).statusCode, 403);
    });

    test('quadro Desempenho: melhor e última de cada faixa; a frenagem pela menor distância; fica depois da limpeza', async () => {
      const ver = async () => (await internal(app, 'GET', `/internal/devices/${dev.id}/performance`, { token: dono })).json();
      const p = await ver();
      const b = Object.fromEntries(p.bands.map((x) => [x.band, x]));
      assert.equal(b['0-100'].best.s, 14.1);
      assert.equal(b['0-100'].best.tripId, 4);
      assert.equal(b['0-100'].count, 2);
      assert.equal(b['100-0'].best.m, 46, 'frenagem: a menor distância, não o menor tempo');
      assert.equal(b['100-0'].last.m, 48);
      assert.equal(b['60-100'].best, null);
      await rollupTrips(pool, 3);
      await pool.query('DELETE FROM telemetry_samples WHERE device_id = $1 AND trip_id = 3', [dev.id]);
      const depois = Object.fromEntries((await ver()).bands.map((x) => [x.band, x]));
      assert.equal(depois['100-0'].best.m, 46);
      assert.equal(depois['0-100'].count, 2);
      const guardada = (await internal(app, 'GET', `/internal/devices/${dev.id}/trips?tripId=3`, { token: dono })).json();
      assert.equal(guardada.trips[0].stored, true);
      assert.equal(guardada.driving.score.score, 84);
      assert.ok(!('lat' in guardada.driving.events[0]));
      const mapa = (await internal(app, 'GET', `/internal/devices/${dev.id}/route?minutes=1440&tripId=3`, { token: dono })).json();
      assert.equal(mapa.stored, true);
      assert.equal(mapa.events[1].lat, -10.004);
      const outro = await userToken(app, admin, 'outrodirecao');
      assert.equal((await internal(app, 'GET', `/internal/devices/${dev.id}/performance`, { token: outro })).statusCode, 404);
    });
  });

  describe('correção do percurso estimado', () => {
    let dono; let dev; let outro;
    const T0 = Date.now() - 120000;
    const post = (token, body) => app.inject({ method: 'POST', url: '/api/v1/track-corrections', headers: token ? { authorization: `Bearer ${token}` } : {}, payload: body });
    const est = { 'derived.positionEstimated': 1, 'derived.estDistanceM': 50 };
    const pos = async (d, seq) => (await pool.query('SELECT latitude, longitude FROM telemetry_samples WHERE device_id = $1 AND seq = $2', [d.id, seq])).rows[0];
    const correction = { trip_local_id: 7, from_ms: T0, to_ms: T0 + 4000, max_seq: 9, knots: [[T0, 0, 0], [T0 + 2000, 0.002, 0], [T0 + 4000, 0.002, -0.004]] };

    before(async () => {
      dono = await userToken(app, admin, 'donocorrecao');
      dev = await pairDevice(app, dono, 'cccccccc-1111-4111-8111-cccccccccccc');
      outro = await pairDevice(app, dono, 'cccccccc-2222-4222-8222-cccccccccccc');
      const at = (seq, ms, extra) => sample(seq, { ts: T0 + ms, tripId: 7, gps: { lat: -10, lon: -20, accuracyM: 40 }, ...extra });
      await send(app, dev.deviceToken, [
        at(1, 0, { metrics: { speed: 30, ...est } }), // no início do intervalo: fica de fora (from_ms < t)
        at(2, 1000, { metrics: { speed: 30, ...est } }),
        at(3, 2000, { metrics: { speed: 30, ...est } }),
        at(4, 3000, { metrics: { speed: 30, ...est } }),
        at(5, 3500, { metrics: { speed: 30 }, gps: { lat: -10, lon: -20, accuracyM: 5 } }), // GPS de verdade: não muda
        at(6, 4000, { metrics: { speed: 30, ...est } }),
        at(7, 6000, { metrics: { speed: 30, ...est } }), // depois do intervalo
        at(8, 2000, { tripId: 8, metrics: { speed: 30, ...est } }), // outra viagem
        sample(9, { ts: T0 + 2500, tripId: 7, metrics: { speed: 30, ...est } }), // sem posição
        at(10, 3800, { metrics: { speed: 30, ...est } }), // seq > max_seq: subiu já corrigida pelo app
      ]);
      await send(app, outro.deviceToken, [at(1, 2000, { metrics: { speed: 30, ...est } })]);
    });

    test('desloca só os pontos estimados da viagem e do intervalo, pelos nós', async () => {
      const res = await post(dev.deviceToken, { corrections: [correction] });
      assert.equal(res.statusCode, 200);
      assert.deepEqual(res.json(), {
        received: 1, applied: 1, samples: 4,
        results: [{ trip_local_id: 7, from_ms: T0, to_ms: T0 + 4000, status: 'applied', samples: 4 }],
      });
      const near = (a, b) => Math.abs(a - b) < 1e-9;
      assert.deepEqual(await pos(dev, 1), { latitude: -10, longitude: -20 });
      let p = await pos(dev, 2); // metade do primeiro trecho
      assert.ok(near(p.latitude, -9.999) && near(p.longitude, -20), JSON.stringify(p));
      p = await pos(dev, 3); // em cima do nó do meio
      assert.ok(near(p.latitude, -9.998) && near(p.longitude, -20), JSON.stringify(p));
      p = await pos(dev, 4); // metade do segundo trecho
      assert.ok(near(p.latitude, -9.998) && near(p.longitude, -20.002), JSON.stringify(p));
      assert.deepEqual(await pos(dev, 5), { latitude: -10, longitude: -20 });
      p = await pos(dev, 6);
      assert.ok(near(p.latitude, -9.998) && near(p.longitude, -20.004), JSON.stringify(p));
      assert.deepEqual(await pos(dev, 7), { latitude: -10, longitude: -20 });
      assert.deepEqual(await pos(dev, 8), { latitude: -10, longitude: -20 });
      assert.deepEqual(await pos(dev, 9), { latitude: null, longitude: null });
      assert.deepEqual(await pos(dev, 10), { latitude: -10, longitude: -20 }, 'seq acima de max_seq não muda');
      assert.deepEqual(await pos(outro, 1), { latitude: -10, longitude: -20 }, 'outro aparelho não muda');
    });

    test('reenvio da mesma correção não desloca de novo', async () => {
      const before2 = await pos(dev, 4);
      const res = await post(dev.deviceToken, { corrections: [correction, { ...correction, trip_local_id: 8 }] });
      assert.equal(res.statusCode, 200);
      const body = res.json();
      assert.equal(body.applied, 1);
      assert.deepEqual(body.results.map((r) => r.status), ['already_applied', 'applied']);
      assert.deepEqual(await pos(dev, 4), before2);
      // A viagem 8 recebeu a dela, uma vez só
      const p = await pos(dev, 8);
      assert.ok(Math.abs(p.latitude - -9.998) < 1e-9);
      assert.equal((await post(dev.deviceToken, { corrections: [{ ...correction, trip_local_id: 8 }] })).json().applied, 0);
      assert.ok(Math.abs((await pos(dev, 8)).latitude - -9.998) < 1e-9);
    });

    test('limites e contrato', async () => {
      const c = (extra) => ({ ...correction, trip_local_id: 99, ...extra });
      assert.equal((await post(null, { corrections: [c()] })).statusCode, 401);
      assert.equal((await post('obd_dev_tokeninvalidotokeninvalido', { corrections: [c()] })).statusCode, 401);
      assert.equal((await post(dev.deviceToken, { corrections: [] })).statusCode, 400);
      const many = Array.from({ length: 51 }, (_, i) => c({ trip_local_id: 100 + i }));
      assert.equal((await post(dev.deviceToken, { corrections: many })).statusCode, 400, 'no máximo 50 correções');
      const knots = Array.from({ length: 201 }, (_, i) => [T0 + i, 0, 0]);
      assert.equal((await post(dev.deviceToken, { corrections: [c({ to_ms: T0 + 1000, knots })] })).statusCode, 400, 'no máximo 200 nós');
      assert.equal((await post(dev.deviceToken, { corrections: [c({ knots: [[T0, 0.1, 0]] })] })).statusCode, 400, '|dLat| < 0,1°');
      assert.equal((await post(dev.deviceToken, { corrections: [c({ knots: [[T0, 0, -0.1]] })] })).statusCode, 400, '|dLon| < 0,1°');
      assert.equal((await post(dev.deviceToken, { corrections: [c({ knots: [[T0, 0, 0, 0]] })] })).statusCode, 400);
      const bad = async (extra) => {
        const res = await post(dev.deviceToken, { corrections: [c(extra)] });
        assert.equal(res.statusCode, 400);
        assert.deepEqual(res.json(), { error: 'invalid_knots' });
      };
      await bad({ knots: [[T0 + 1, 0, 0]] }); // primeiro nó fora de from_ms
      await bad({ knots: [[T0, 0, 0], [T0, 0.001, 0]] }); // t não cresce
      await bad({ knots: [[T0, 0, 0], [T0 + 5000, 0.001, 0]] }); // passa de to_ms
      await bad({ to_ms: T0 }); // intervalo vazio
      await bad({ to_ms: T0 + 7 * 3600000 }); // mais de 6 h
      const dup = await post(dev.deviceToken, { corrections: [c(), c()] });
      assert.deepEqual([dup.statusCode, dup.json().error], [400, 'duplicate_correction']);
      assert.equal((await post(dev.deviceToken, { corrections: [c({ extra: 1 })] })).statusCode, 400);
      assert.equal((await post(dev.deviceToken, { corrections: [c({ max_seq: undefined })] })).statusCode, 400, 'max_seq é obrigatório');
      assert.equal((await post(dev.deviceToken, { corrections: [c({ max_seq: 0 })] })).statusCode, 400);
      // Nada do que foi recusado ficou marcado como aplicado
      assert.equal((await pool.query('SELECT count(*)::int n FROM track_corrections WHERE device_id = $1 AND trip_id >= 99', [dev.id])).rows[0].n, 0);
    });

    test('a marca da correção some com a retenção da telemetria', async () => {
      const old = Date.now() - 100 * 86400000;
      await pool.query('INSERT INTO track_corrections (device_id, trip_id, from_ms, to_ms, knots, samples) VALUES ($1, 50, $2, $3, 1, 0)', [dev.id, old, old + 1000]);
      await purgeExpired(pool, 90);
      const { rows } = await pool.query('SELECT trip_id FROM track_corrections WHERE device_id = $1 ORDER BY trip_id', [dev.id]);
      assert.deepEqual(rows.map((r) => Number(r.trip_id)), [7, 8]);
    });
  });

  describe('manutenção espelhada do app', () => {
    const post = (token, body) => app.inject({ method: 'POST', url: '/api/v1/maintenance', headers: { authorization: `Bearer ${token}` }, payload: body });
    const DAY = 864e5;

    test('recebe a lista, calcula a situação pelo hodômetro e troca tudo no envio seguinte', async () => {
      const dono = await userToken(app, admin, 'manut');
      const d = await pairDevice(app, dono, 'aaaaaaaa-3333-4333-8333-aaaaaaaaaaaa');
      await pool.query('UPDATE devices SET odometer_km = 189600 WHERE id = $1', [d.id]);
      const now = Date.now();
      const body = {
        items: [
          { id: 1, name: 'Troca de óleo e filtro de óleo', intervalKm: 7000, intervalMonths: null, nextKm: 190000, nextAt: null, notes: '5W30' },
          { id: 2, name: 'Correia dentada', intervalKm: null, intervalMonths: null, nextKm: 230000, nextAt: null, notes: null },
          { id: 3, name: 'Fluido de freio', intervalKm: null, intervalMonths: 24, nextKm: null, nextAt: now - 5 * DAY, notes: null },
        ],
        records: [
          { id: 10, itemId: 1, ts: now - 100 * DAY, odometerKm: 183000, cost: 230 },
          { id: 11, itemId: 1, ts: now - 400 * DAY, odometerKm: 176000, cost: 210 },
          { id: 12, itemId: 3, ts: now - 735 * DAY, odometerKm: null, cost: null },
        ],
      };
      assert.equal((await post(d.deviceToken, body)).statusCode, 200);
      const r = (await internal(app, 'GET', `/internal/devices/${d.id}/maintenance`, { token: dono })).json();
      assert.deepEqual(r.items.map((i) => [i.name, i.status.level]), [
        ['Fluido de freio', 'DUE'], ['Troca de óleo e filtro de óleo', 'SOON'], ['Correia dentada', 'OK'],
      ]);
      const oleo = r.items.find((i) => i.id === 1);
      assert.equal(oleo.status.remainingKm, 400);
      assert.equal(oleo.records.length, 2);
      assert.equal(oleo.records[0].odometerKm, 183000);   // mais novo primeiro
      assert.equal(r.totalCost, 440);
      assert.equal(r.due, 1);
      assert.equal(r.soon, 1);
      assert.equal(r.odometerKm, 189600);
      const ov = (await internal(app, 'GET', '/internal/devices/overview', { token: dono })).json();
      assert.equal(ov.vehicles.find((v) => v.id === d.id).maintenanceDue, 1);
      // envio seguinte sem a correia: ela some do painel
      body.items = body.items.filter((i) => i.id !== 2);
      assert.equal((await post(d.deviceToken, body)).statusCode, 200);
      assert.equal((await internal(app, 'GET', `/internal/devices/${d.id}/maintenance`, { token: dono })).json().items.length, 2);
      const outro = await userToken(app, admin, 'manutoutro');
      assert.equal((await internal(app, 'GET', `/internal/devices/${d.id}/maintenance`, { token: outro })).statusCode, 404);
    });

    test('recusa registro de item que não veio, id repetido, campo a mais e sem token', async () => {
      const dono = await userToken(app, admin, 'manut2');
      const d = await pairDevice(app, dono, 'aaaaaaaa-4444-4444-8444-aaaaaaaaaaaa');
      const it = { id: 1, name: 'Velas' };
      assert.equal((await post(d.deviceToken, { items: [it], records: [{ id: 1, itemId: 9, ts: 1 }] })).statusCode, 400);
      assert.equal((await post(d.deviceToken, { items: [it, it], records: [] })).statusCode, 400);
      assert.equal((await post(d.deviceToken, { items: [{ ...it, oficina: 'x' }], records: [] })).statusCode, 400);
      assert.equal((await post(d.deviceToken, { items: [it], records: [{ id: 1, itemId: 1, ts: 1, notes: 'oficina' }] })).statusCode, 400);
      assert.equal((await post(null, { items: [], records: [] })).statusCode, 401);
      const vazio = (await internal(app, 'GET', `/internal/devices/${d.id}/maintenance`, { token: dono })).json();
      assert.deepEqual([vazio.items.length, vazio.totalCost], [0, 0]);
    });
  });

  describe('vida do óleo pelo uso', () => {
    const post = (token, body) => app.inject({ method: 'POST', url: '/api/v1/maintenance', headers: { authorization: `Bearer ${token}` }, payload: body });
    const DAY = 864e5;

    test('contadores do motor nas viagens, campos do óleo no envio e a vida na situação do item', async () => {
      const dono = await userToken(app, admin, 'oleovida');
      const d = await pairDevice(app, dono, 'aaaaaaaa-5555-4555-8555-aaaaaaaaaaaa');
      await pool.query('UPDATE devices SET odometer_km = 50001 WHERE id = $1', [d.id]);
      const now = Date.now();
      // Viagem 701: 40 s em marcha lenta com o motor frio, depois 60 s a 60 km/h em rotação alta (1 km)
      const t0 = now - 200_000;
      await send(app, d.deviceToken, Array.from({ length: 11 }, (_, i) => sample(i + 1, {
        ts: t0 + i * 10_000, tripId: 701,
        metrics: i < 5 ? { rpm: 900, speed: 0, coolant_temp: 50 } : { rpm: 4500, speed: 60, coolant_temp: 90 },
      })));
      // Viagem 702: sem rotação (só GPS): conta só pelos km
      await send(app, d.deviceToken, [sample(20, { ts: now - 50_000, tripId: 702, metrics: { speed: 36 } }),
        sample(21, { ts: now - 40_000, tripId: 702, metrics: { speed: 36 } })]);
      await rollupTrips(pool, 3);
      const { rows } = await pool.query(
        'SELECT trip_id, km, engine_s, idle_s, cold_s, high_rpm_s FROM trips WHERE device_id = $1 ORDER BY trip_id', [d.id]);
      assert.deepEqual(rows.map((r) => [Number(r.trip_id), r.engine_s, r.idle_s, r.cold_s, r.high_rpm_s]),
        [[701, 100, 40, 40, 60], [702, null, null, null, null]]);
      assert.ok(Math.abs(rows[0].km - 1) < 1e-9);
      // Viagem resumida antes da migração 027 (contadores vazios) é completada pelas amostras que ainda existem
      await pool.query('UPDATE trips SET engine_s = NULL, idle_s = NULL, cold_s = NULL, high_rpm_s = NULL WHERE device_id = $1 AND trip_id = 701', [d.id]);
      await rollupTrips(pool, 3);
      assert.equal((await pool.query('SELECT engine_s FROM trips WHERE device_id = $1 AND trip_id = 701', [d.id])).rows[0].engine_s, 100);

      const body = {
        items: [
          { id: 1, name: 'Troca de óleo e filtro de óleo', intervalKm: 10000, intervalMonths: 12, wear: 'engine_oil', oilViscosity: '5W-30, 10W-30', oilApiMin: 'SL' },
          { id: 2, name: 'Velas', intervalKm: 30000 },
        ],
        records: [
          { id: 10, itemId: 1, ts: now - DAY, odometerKm: 50000, cost: 200, oilViscosity: '20W-50', oilBase: 'semissintetico', oilApi: 'SN' },
          { id: 11, itemId: 2, ts: now - DAY, odometerKm: 50000 },
        ],
      };
      assert.equal((await post(d.deviceToken, body)).statusCode, 200);
      const r = (await internal(app, 'GET', `/internal/devices/${d.id}/maintenance`, { token: dono })).json();
      const oleo = r.items.find((i) => i.id === 1);
      assert.equal(oleo.wear, 'engine_oil');
      assert.equal(oleo.oilApiMin, 'SL');
      assert.equal(oleo.records[0].oilBase, 'semissintetico');
      const o = oleo.status.oil;
      // (1 km + 40 s de marcha lenta) × (1 + (40 + 60) / 100, limitado a 2) + 0,1 km da viagem sem rotação
      const used = (1 + (53 * 40) / 3600) * 2 + 0.1;
      assert.ok(Math.abs(o.usedKm - used) < 1e-6, String(o.usedKm));
      assert.ok(Math.abs(o.realKm - 1.1) < 1e-6);
      assert.equal(o.factor, 1, 'poucos km: sem fator');
      assert.ok(Math.abs(o.lifePct - 100 * (1 - used / 10000)) < 1e-6);
      assert.deepEqual([o.intervalKm, o.intervalMonths, o.base, o.viscosity, o.api, o.specOk], [10000, 12, 'semissintetico', '20W-50', 'SN', false]);
      assert.equal(oleo.status.level, 'OK');
      assert.equal(r.items.find((i) => i.id === 2).status.oil, undefined);

      // Campos novos opcionais (app antigo) e valores fora do esperado recusados
      assert.equal((await post(d.deviceToken, { items: [{ id: 1, name: 'Óleo' }], records: [{ id: 1, itemId: 1, ts: now }] })).statusCode, 200);
      const ruim = async (it, rec = {}) => (await post(d.deviceToken, { items: [{ id: 1, name: 'Óleo', ...it }], records: [{ id: 1, itemId: 1, ts: now, ...rec }] })).statusCode;
      assert.equal(await ruim({ wear: 'pneu' }), 400);
      assert.equal(await ruim({}, { oilBase: 'vegetal' }), 400);
      assert.equal(await ruim({}, { oilApi: 'SN-PLUS' }), 400);
      assert.equal(await ruim({ oilViscosity: 'x'.repeat(61) }), 400);
      assert.equal(await ruim({ wear: null, oilViscosity: null, oilApiMin: null }, { oilViscosity: null, oilBase: null, oilApi: null }), 200);
    });
  });

  describe('saúde ao longo do tempo', () => {
    test('resume por dia, sobrevive à limpeza e só o dono vê', async () => {
      const dono = await userToken(app, admin, 'saude');
      const d = await pairDevice(app, dono, 'dddddddd-2222-4222-8222-dddddddddddd');
      // Dia 1 (3 dias atrás, 12h): motor quente em marcha lenta e em cruzeiro, depois desligado
      // Dia 2 (ontem, 12h): igual, com mistura mais rica
      const ins = (daysAgo, base, rows) => pool.query(
        `INSERT INTO telemetry_samples (device_id, seq, ts, trip_id, metrics)
         SELECT $1, $2 + i, date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo'
                - make_interval(days => $3) + make_interval(hours => 12, secs => i * 2), 1, (r)::jsonb
           FROM jsonb_array_elements($4::jsonb) WITH ORDINALITY AS t(r, i)`,
        [d.id, base, daysAgo, JSON.stringify(rows)],
      );
      const day = (stft) => [
        ...Array.from({ length: 10 }, () => ({ rpm: 850, speed: 0, coolant_temp: 90, stft_b1: stft, battery_volts: 14.1 })),
        ...Array.from({ length: 10 }, (_, i) => ({ rpm: 2500, speed: 80, coolant_temp: 92, stft_b1: stft, battery_volts: 14.0, lambda_b1s2_v: i % 2 ? 0.7 : 0.6 })),
        ...Array.from({ length: 3 }, () => ({ rpm: 0, speed: 0, coolant_temp: 95, battery_volts: 12.5 })),
      ];
      await ins(3, 0, day(2));
      await ins(1, 100, day(-4));
      await rollupHealth(pool, 10);
      const res = await internal(app, 'GET', `/internal/devices/${d.id}/health?days=30`, { token: dono });
      assert.equal(res.statusCode, 200, res.body);
      const r = res.json();
      assert.equal(r.days.length, 2);
      const [a, b] = r.days;
      assert.equal(a.samples, 23);
      assert.ok(Math.abs(a.stftIdleAvg - 2) < 1e-9);
      assert.ok(Math.abs(b.stftWarmAvg + 4) < 1e-9);
      assert.ok(Math.abs(a.voltsOffAvg - 12.5) < 1e-9);
      assert.ok(Math.abs(a.voltsRunningAvg - 14.05) < 1e-9);
      assert.equal(a.coolantMax, 95);
      assert.ok(a.lambdaPostSd > 0.04 && a.lambdaPostSd < 0.06);
      assert.ok(a.km > 0.3 && a.km < 0.6);   // 80 km/h por ~20 s
      // A limpeza apaga as amostras, mas o resumo fica
      await pool.query('DELETE FROM telemetry_samples WHERE device_id = $1', [d.id]);
      await rollupHealth(pool, 10);
      assert.equal((await internal(app, 'GET', `/internal/devices/${d.id}/health`, { token: dono })).json().days.length, 2);
      const outro = await userToken(app, admin, 'saudeoutro');
      assert.equal((await internal(app, 'GET', `/internal/devices/${d.id}/health`, { token: outro })).statusCode, 404);
      assert.equal((await internal(app, 'GET', `/internal/devices/${d.id}/health?days=2`, { token: dono })).statusCode, 400);
    });

    test('período longo vai em blocos: nenhum dia falta e a viagem que passa da meia-noite entre dois blocos conta inteira', async () => {
      const dono = await userToken(app, admin, 'saudeblocos');
      const d = await pairDevice(app, dono, 'dddddddd-3333-4333-8333-dddddddddddd');
      // 72 km/h, uma amostra a cada 2 s (0,04 km por intervalo), de `start` a `end` segundos da meia-noite
      const ins = (daysAgo, trip, start, end) => pool.query(
        `INSERT INTO telemetry_samples (device_id, seq, ts, trip_id, metrics)
         SELECT $1, $3 * 1000 + g, ((now() AT TIME ZONE 'America/Sao_Paulo')::date - make_interval(days => $2)) AT TIME ZONE 'America/Sao_Paulo'
                + make_interval(secs => g * 2), $3, '{"rpm":2000,"speed":72}'::jsonb
           FROM generate_series($4::int / 2, $5::int / 2) g`,
        [d.id, daysAgo, trip, start, end],
      );
      for (let day = 1; day <= 10; day += 1) await ins(day, 100 + day, 43200, 43210);   // meio-dia: 6 amostras, 0,2 km
      assert.equal((10 - 7) % HEALTH_BLOCK_DAYS, 0, 'a meia-noite de 7 dias atrás é a divisa de dois blocos');
      await ins(7, 200, -10, 10);   // 5 amostras num dia (0,16 km) e 6 no outro (0,24 km)
      await rollupHealth(pool, 10);
      const { rows } = await pool.query(
        `SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date - day AS ago, samples, km FROM health_daily WHERE device_id = $1 ORDER BY day`,
        [d.id],
      );
      assert.deepEqual(rows.map((r) => r.ago), [10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
      assert.deepEqual(rows.map((r) => r.samples), [6, 6, 11, 12, 6, 6, 6, 6, 6, 6]);
      assert.deepEqual(rows.map((r) => Math.round(r.km * 100) / 100), [0.2, 0.2, 0.36, 0.44, 0.2, 0.2, 0.2, 0.2, 0.2, 0.2]);
      // As viagens também vão em blocos: mais viagens do que cabem numa consulta, todas guardadas
      for (let t = 0; t < TRIPS_BLOCK + 5; t += 1) await ins(2, 1000 + t, 50000 + t * 60, 50010 + t * 60);
      await rollupTrips(pool, 11);
      const { rows: [{ n }] } = await pool.query('SELECT count(*)::int AS n FROM trips WHERE device_id = $1', [d.id]);
      assert.equal(n, 11 + TRIPS_BLOCK + 5);
      await pool.query('DELETE FROM telemetry_samples WHERE device_id = $1', [d.id]);
    });
  });

  describe('pré-diagnóstico por viagem', () => {
    test('fecha as observações da amostra mais nova de cada viagem, guarda as partes zeradas e sobrevive à limpeza', async () => {
      const dono = await userToken(app, admin, 'saudeviagem');
      const d = await pairDevice(app, dono, 'dddddddd-3333-4333-8333-dddddddddddd');
      const t0 = Date.now() - 3600_000;
      const res = await send(app, d.deviceToken, [
        // viagem 7: primeira gravação (vai ser trocada pela mais nova)
        sample(1, { ts: t0, tripId: 7, metrics: { rpm: 900, 'ht.trip': 7, 'ht.at': t0, 'hv.charging': 13.0, 'hf.charging': 1 } }),
        // mais nova da viagem 7, levada pela primeira amostra da viagem 8 (o fim da viagem segue na próxima)
        sample(2, { ts: t0 + 120_000, tripId: 8, metrics: { rpm: 900, 'ht.trip': 7, 'ht.at': t0 + 60_000, 'hv.charging': 14.1,
          'hv.overheat': 107, 'hf.overheat': 2, 'hv.crank_v': 9.4, 'hf.crank_v': 1, 'hr.electric': t0 - 1000, 'hv.Nome-Ruim': 1 } }),
        // amostra comum: nada de pré-diagnóstico
        sample(3, { ts: t0 + 125_000, tripId: 8, metrics: { rpm: 900 } }),
      ]);
      assert.equal(res.statusCode, 200, res.body);
      assert.equal(await rollupHealthTrips(pool, 5), 3);
      // de novo: idempotente
      await rollupHealthTrips(pool, 5);
      const h = (await internal(app, 'GET', `/internal/devices/${d.id}/health`, { token: dono })).json();
      const by = Object.fromEntries(h.trips.map((t) => [t.check, t]));
      assert.deepEqual(Object.keys(by).sort(), ['charging', 'crank_v', 'overheat']);
      assert.deepEqual([by.charging.trip, by.charging.at, by.charging.value, by.charging.flagged], [7, t0 + 60_000, 14.1, false]);
      assert.deepEqual([by.overheat.flagged, by.overheat.severe], [true, true]);
      assert.deepEqual([by.crank_v.flagged, by.crank_v.severe], [true, false]);
      assert.deepEqual(h.resets, { electric: t0 - 1000 });
      assert.equal(h.wear.length, 3);
      assert.equal(h.wear.find((w) => w.check === 'charging').median, 14.1);
      // Uma gravação mais velha que chegue atrasada não troca a guardada
      await send(app, d.deviceToken, [sample(4, { ts: t0 + 130_000, tripId: 8, metrics: { 'ht.trip': 7, 'ht.at': t0 + 1000, 'hv.charging': 12 } })]);
      await rollupHealthTrips(pool, 5);
      // A limpeza das amostras não apaga o pré-diagnóstico
      await pool.query('DELETE FROM telemetry_samples WHERE device_id = $1', [d.id]);
      const depois = (await internal(app, 'GET', `/internal/devices/${d.id}/health`, { token: dono })).json();
      assert.equal(depois.trips.find((t) => t.check === 'charging').value, 14.1);
      const outro = await userToken(app, admin, 'saudeviagemoutro');
      assert.equal((await internal(app, 'GET', `/internal/devices/${d.id}/health`, { token: outro })).statusCode, 404);
    });
  });

  describe('paginação', () => {
    test('divide, informa o total, ajusta página além da última e recusa valor estranho', async () => {
      const dono = await userToken(app, admin, 'paginas');
      for (let i = 0; i < 5; i += 1) await internal(app, 'POST', '/internal/devices', { token: dono, body: { name: `Aparelho ${i}` } });
      const first = (await internal(app, 'GET', '/internal/devices?page=1&pageSize=2', { token: dono })).json();
      assert.equal(first.devices.length, 2);
      assert.deepEqual(first.pagination, { page: 1, pageSize: 2, total: 5, totalPages: 3 });
      const last = (await internal(app, 'GET', '/internal/devices?page=999&pageSize=2', { token: dono })).json();
      assert.equal(last.pagination.page, 3);
      assert.equal(last.devices.length, 1);
      const ids = new Set();
      for (const page of [1, 2, 3]) {
        const r = (await internal(app, 'GET', `/internal/devices?page=${page}&pageSize=2`, { token: dono })).json();
        r.devices.forEach((d) => ids.add(d.id));
      }
      assert.equal(ids.size, 5);
      for (const bad of ['0', '-1', 'abc', "1'%20OR%201=1"]) {
        assert.equal((await internal(app, 'GET', `/internal/devices?page=${bad}`, { token: dono })).statusCode, 400, bad);
      }
      const big = (await internal(app, 'GET', '/internal/devices?pageSize=999', { token: dono })).json();
      assert.equal(big.pagination.pageSize, 100);
    });

    test('admin pagina só os usuários da própria conta; auditoria é só do super admin', async () => {
      const dono = await userToken(app, admin, 'paginas2');
      await internal(app, 'POST', '/internal/admin/users', { token: dono, body: { username: 'pag-atendente', role: 'user' } });
      const own = (await internal(app, 'GET', '/internal/admin/overview?pageSize=1', { token: dono })).json();
      assert.equal(own.usersPagination.total, 1);
      assert.equal(own.auditPagination, undefined);
      const all = (await internal(app, 'GET', '/internal/admin/overview?pageSize=2&auditPage=2', { token: admin })).json();
      assert.ok(all.usersPagination.total > 2);
      assert.equal(all.auditPagination.page, 2);
    });
  });

  describe('Meus Dados', () => {
    let tok;
    const PW = USER_PASSWORD;
    const askEmail = (newEmail, currentPassword = PW, token = tok) => internal(app, 'POST', '/internal/account/email', { token, body: { newEmail, currentPassword } });
    const tokenOf = (body) => /token=([A-Za-z0-9_-]+)/.exec(body)[1];
    const lastMail = async (to) => (await pool.query('SELECT body FROM mail_outbox WHERE recipient = $1 ORDER BY id DESC LIMIT 1', [to])).rows[0]?.body;
    const allowResend = () => pool.query(`UPDATE email_changes SET created_at = now() - interval '1 hour'`);

    before(async () => { tok = await userToken(app, admin, 'perfil'); await setMailReady(pool, true); });

    test('nome: salva e aparece na sessão', async () => {
      await internal(app, 'POST', '/internal/account/profile', { token: tok, body: { displayName: '  Maria <b>Silva</b> ' } });
      const s = await internal(app, 'GET', '/internal/auth/session', { token: tok });
      assert.equal(s.json().user.displayName, 'Maria <b>Silva</b>');
    });

    test('e-mail só vale depois do link, e o token não fica em claro', async () => {
      assert.equal((await askEmail('nova@exemplo.test', 'errada')).statusCode, 400);
      assert.equal((await askEmail('invalido')).statusCode, 400);
      assert.equal((await askEmail('nova@exemplo.test')).statusCode, 200);
      const pending = await internal(app, 'GET', '/internal/account', { token: tok });
      assert.equal(pending.json().email, null);
      assert.equal(pending.json().pendingEmail, 'nova@exemplo.test');
      assert.equal(await login(app, 'nova@exemplo.test', PW), null);
      const token = tokenOf(await lastMail('nova@exemplo.test'));
      assert.ok(!JSON.stringify((await pool.query('SELECT * FROM email_changes')).rows).includes(token));
      assert.equal((await internal(app, 'POST', '/internal/account/email/confirm', { body: { token } })).statusCode, 200);
      assert.equal((await internal(app, 'POST', '/internal/account/email/confirm', { body: { token } })).statusCode, 400);
      assert.ok(await login(app, 'NOVA@exemplo.test', PW));
      assert.ok(await login(app, 'perfil', PW));
    });

    test('login por e-mail: erro igual e sem injeção', async () => {
      const a = await internal(app, 'POST', '/internal/auth/login', { body: { username: 'nova@exemplo.test', password: 'errada' } });
      const b = await internal(app, 'POST', '/internal/auth/login', { body: { username: 'ninguem@exemplo.test', password: 'errada' } });
      assert.equal(a.statusCode, b.statusCode);
      assert.equal(a.body, b.body);
      const sql = await internal(app, 'POST', '/internal/auth/login', { body: { username: "x@y' OR '1'='1", password: 'errada' } });
      assert.equal(sql.statusCode, 401);
      await pool.query(`UPDATE users SET failed_logins = 0, locked_until = NULL WHERE username = 'perfil'`);
    });

    test('e-mail em uso: mesma resposta e nada é enviado ao dono', async () => {
      const outro = await userToken(app, admin, 'outro');
      const before2 = (await pool.query(`SELECT count(*)::int AS n FROM mail_outbox WHERE recipient = 'nova@exemplo.test'`)).rows[0].n;
      assert.equal((await askEmail('nova@exemplo.test', PW, outro)).statusCode, 200);
      const after2 = (await pool.query(`SELECT count(*)::int AS n FROM mail_outbox WHERE recipient = 'nova@exemplo.test'`)).rows[0].n;
      assert.equal(after2, before2);
    });

    test('nova troca avisa o endereço antigo; link vencido não vale', async () => {
      assert.equal((await askEmail('terceira@exemplo.test')).statusCode, 200);
      const token = tokenOf(await lastMail('terceira@exemplo.test'));
      await pool.query(`UPDATE email_changes SET expires_at = now() - interval '1 minute' WHERE new_email = 'terceira@exemplo.test'`);
      assert.equal((await internal(app, 'POST', '/internal/account/email/confirm', { body: { token } })).statusCode, 400);
      await pool.query('DELETE FROM email_changes');
      assert.equal((await askEmail('quarta@exemplo.test')).statusCode, 200);
      await internal(app, 'POST', '/internal/account/email/confirm', { body: { token: tokenOf(await lastMail('quarta@exemplo.test')) } });
      assert.match(await lastMail('nova@exemplo.test'), /foi alterado/);
    });

    test('pedidos seguidos são barrados', async () => {
      assert.equal((await askEmail('quinta@exemplo.test')).statusCode, 200);
      assert.equal((await askEmail('sexta@exemplo.test')).statusCode, 429);
      await allowResend();
    });

    test('sem SMTP pronto, responde indisponível e não enfileira', async () => {
      await setMailReady(pool, false);
      const n = (await pool.query('SELECT count(*)::int AS n FROM mail_outbox')).rows[0].n;
      assert.deepEqual((await askEmail('setima@exemplo.test')).json(), { error: 'mail_unavailable' });
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM mail_outbox')).rows[0].n, n);
      await setMailReady(pool, true);
    });

    test('foto: regrava, tira metadados, serve só para o dono e aceita remover', async () => {
      const jpg = await sharp({ create: { width: 900, height: 500, channels: 3, background: '#336699' } })
        .withExif({ IFD3: { GPSLatitude: '10/1 0/1 0/1' } }).jpeg().toBuffer();
      assert.ok((await sharp(jpg).metadata()).exif);
      const up = await internal(app, 'POST', '/internal/account/avatar', { token: tok, body: { imageBase64: jpg.toString('base64') } });
      assert.equal(up.statusCode, 200);
      const got = await internal(app, 'GET', '/internal/account/avatar', { token: tok });
      assert.equal(got.headers['content-type'], 'image/webp');
      const meta = await sharp(got.rawPayload).metadata();
      assert.equal(meta.width, 256);
      assert.equal(meta.height, 256);
      assert.equal(meta.exif, undefined);
      assert.equal((await internal(app, 'GET', '/internal/account/avatar')).statusCode, 401);
      const other = await login(app, 'bob', PW);
      assert.equal((await internal(app, 'GET', '/internal/account/avatar', { token: other })).statusCode, 404);
      await internal(app, 'POST', '/internal/account/avatar/delete', { token: tok });
      assert.equal((await internal(app, 'GET', '/internal/account/avatar', { token: tok })).statusCode, 404);
    });

    test('foto grande de celular (vários MB) é aceita', async () => {
      const jpg = await sharp({ create: { width: 2500, height: 2000, channels: 3, background: "#808080", noise: { type: 'gaussian', mean: 128, sigma: 60 } } }).jpeg({ quality: 90 }).toBuffer();
      assert.ok(jpg.length > 2 * 1024 * 1024 && jpg.length < 5 * 1024 * 1024, `tamanho ${jpg.length}`);
      const up = await internal(app, 'POST', '/internal/account/avatar', { token: tok, body: { imageBase64: jpg.toString('base64') } });
      assert.equal(up.statusCode, 200);
      await internal(app, 'POST', '/internal/account/avatar/delete', { token: tok });
    });

    test('arquivo disfarçado de imagem é recusado', async () => {
      for (const fake of ['<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>', '<?php echo 1;', 'GIF89a']) {
        const res = await internal(app, 'POST', '/internal/account/avatar', { token: tok, body: { imageBase64: Buffer.from(fake).toString('base64') } });
        assert.deepEqual(res.json(), { error: 'image_invalid' });
      }
      await assert.rejects(processAvatar(Buffer.from('nada')));
    });

    test('mailer: envia e apaga da fila; falha tenta de novo sem perder', async () => {
      await pool.query('DELETE FROM mail_outbox');
      await pool.query(`INSERT INTO mail_outbox (recipient, subject, body) VALUES ('a@exemplo.test', 's', 'b')`);
      const quiet = { error() {} };
      assert.equal(await sendPending(pool, { sendMail: async () => { const e = new Error('x'); e.code = 'ECONNECTION'; throw e; } }, 'de@exemplo.test', quiet), 0);
      const row = (await pool.query('SELECT attempts, next_try > now() AS later FROM mail_outbox')).rows[0];
      assert.equal(row.attempts, 1);
      assert.equal(row.later, true);
      await pool.query('UPDATE mail_outbox SET next_try = now()');
      const sent = [];
      assert.equal(await sendPending(pool, { sendMail: async (m) => { sent.push(m); } }, 'de@exemplo.test', quiet), 1);
      assert.equal(sent[0].to, 'a@exemplo.test');
      assert.equal(sent[0].text, 'b');
      assert.match(sent[0].html, /<h1[^>]*>s<\/h1>/);
      assert.equal(sent[0].attachments[0].cid, LOGO_CID);
      assert.ok(sent[0].attachments[0].content.length > 100);
      assert.equal((await pool.query('SELECT 1 FROM mail_outbox')).rowCount, 0);
    });

    test('modelo do e-mail: parágrafos, botão do link, rodapé e texto escapado', () => {
      const body = [
        'Foi pedida a inclusão deste e-mail na conta "<b>x</b>" & outra.',
        '',
        'Para confirmar, abra este link em até 1 hora:',
        'https://painel.exemplo.test/meus-dados/email/confirmar?token=abc&x=1',
        '',
        'Endereço de origem: 192.0.2.10',
        '',
        'Este é um aviso automático de segurança da Telemetria OBD.',
      ].join('\n');
      const html = renderMailHtml('Assunto <script>', body);
      assert.ok(!html.includes('<script>'));
      assert.ok(!html.includes('<b>x</b>'));
      assert.match(html, /&quot;&lt;b&gt;x&lt;\/b&gt;&quot; &amp; outra/);
      assert.match(html, /<title>Assunto &lt;script&gt;<\/title>/);
      assert.match(html, /href="https:\/\/painel\.exemplo\.test\/meus-dados\/email\/confirmar\?token=abc&amp;x=1"[^>]*>Abrir o link<\/a>/);
      assert.match(html, /Endereço de origem:<\/span> <span[^>]*>192\.0\.2\.10<\/span>/);
      assert.match(html, /class="muted"[^]*Este é um aviso automático de segurança/);
      assert.match(html, new RegExp(`src="cid:${LOGO_CID}"`));
      // Só http(s) vira botão; outro esquema fica como texto.
      assert.ok(!renderMailHtml('s', 'javascript:alert(1)').includes('href="javascript'));
      assert.deepEqual(splitBody('a\n\n\nb\r\n\r\nEste é um aviso automático.'), { paragraphs: ['a', 'b'], footer: 'Este é um aviso automático.' });
      assert.deepEqual(splitBody(''), { paragraphs: [], footer: null });
      const mail = renderMail('s', 'corpo');
      assert.equal(mail.text, 'corpo');
      assert.equal(mail.attachments.length, 1);
    });

    test('valores de exemplo do SMTP não contam como configurado', () => {
      assert.equal(mailConfig({ SMTP_HOST: 'smtp.gmail.com', SMTP_USER: 'seuemail@gmail.com', SMTP_PASSWORD: 'sua_senha_de_app', SMTP_FROM: 'seuemail@gmail.com' }), null);
      assert.equal(mailConfig({ SMTP_HOST: '', SMTP_USER: '', SMTP_PASSWORD: '', SMTP_FROM: '' }), null);
      const ok = mailConfig({ SMTP_HOST: 'smtp.provedor.test', SMTP_USER: 'u@provedor.test', SMTP_PASSWORD: 'segredo', SMTP_FROM: 'u@provedor.test', SMTP_TIMEOUT: '30s' });
      assert.equal(ok.transport.requireTLS, true);
      assert.equal(ok.transport.connectionTimeout, 30000);
      assert.equal(parseTimeout('500ms'), 500);
      assert.equal(parseTimeout('1m'), 60000);
      assert.equal(parseTimeout('15'), 15000);
      assert.equal(parseTimeout('xyz'), 10000);
    });

    test('validação de e-mail', () => {
      for (const good of ['a@b.co', 'nome.sobre+tag@sub.dominio.com']) assert.equal(isValidEmail(good), true, good);
      for (const bad of ['a', 'a@b', 'a b@c.com', 'a@b.com\r\nBcc:x@y.com', '<a>@b.com', 'a@-b.com']) assert.equal(isValidEmail(bad), false, bad);
    });
  });

  describe('mecânico e link para a oficina', () => {
    let dono; let carro; let outro; let mecToken; let mecId;
    const comoMec = (method, url, body) => internal(app, method, url, { token: mecToken, body });

    before(async () => {
      dono = await userToken(app, admin, 'donooficina');
      carro = await pairDevice(app, dono, 'eeeeeeee-1111-4111-8111-eeeeeeeeeeee');
      outro = await pairDevice(app, dono, 'eeeeeeee-2222-4222-8222-eeeeeeeeeeee');
      await send(app, carro.deviceToken, [sample(1, { gps: { lat: -10, lon: -20 } })]);
    });

    test('dono cria o mecânico só com os veículos da conta, que só lê, só o liberado e sem localização', async () => {
      const ruim = await internal(app, 'POST', '/internal/admin/users', { token: dono, body: { username: 'mecruim', role: 'mechanic' } });
      assert.equal(ruim.statusCode, 400);
      assert.equal(ruim.json().error, 'mechanic_devices_required');
      // Veículo que não é da conta (aqui, um id qualquer) é recusado
      const alheio = await internal(app, 'POST', '/internal/admin/users', { token: dono, body: { username: 'mecruim', role: 'mechanic', deviceIds: [carro.id, 'ffffffff-1111-4111-8111-ffffffffffff'] } });
      assert.equal(alheio.statusCode, 400);
      assert.equal(alheio.json().error, 'mechanic_devices_invalid');
      const criado = await internal(app, 'POST', '/internal/admin/users', { token: dono, body: { username: 'mecanico1', role: 'mechanic', deviceIds: [carro.id], accessDays: 7 } });
      assert.equal(criado.statusCode, 200);
      const primeiro = await login(app, 'mecanico1', criado.json().password);
      await internal(app, 'POST', '/internal/auth/password', { token: primeiro, body: { currentPassword: criado.json().password, newPassword: USER_PASSWORD } });
      mecToken = await login(app, 'mecanico1', USER_PASSWORD);
      assert.ok(mecToken);
      const lista = (await comoMec('GET', '/internal/devices')).json().devices.map((d) => d.id);
      assert.deepEqual(lista, [carro.id]);
      assert.deepEqual((await comoMec('GET', '/internal/devices/overview')).json().vehicles.map((v) => v.id), [carro.id]);
      assert.equal((await comoMec('GET', `/internal/devices/${outro.id}`)).statusCode, 404);
      const detalhe = (await comoMec('GET', `/internal/devices/${carro.id}`)).json();
      assert.equal(detalhe.locationAllowed, false);
      assert.equal(detalhe.latest.gps, null);
      assert.equal((await comoMec('GET', `/internal/devices/${carro.id}/route?minutes=60`)).statusCode, 403);
      assert.equal((await comoMec('GET', `/internal/devices/${carro.id}/faults`)).statusCode, 200);
      assert.equal((await comoMec('POST', `/internal/devices/${carro.id}/pairing-code`)).statusCode, 403);
      assert.equal((await comoMec('GET', '/internal/admin/overview')).statusCode, 403);
      const usuarios = (await internal(app, 'GET', '/internal/admin/overview', { token: dono })).json().users;
      const mec = usuarios.find((u) => u.username === 'mecanico1');
      mecId = mec.id;
      assert.equal(mec.role, 'mechanic');
      assert.deepEqual(mec.mechanic_devices.map((d) => d.id), [carro.id]);
      assert.ok(new Date(mec.access_until) > new Date());
    });

    test('documentos do carro: o dono vê, o mecânico não (nem nas contagens nem no gasto)', async () => {
      const dia = 86400000;
      const body = {
        items: [
          { id: 1, name: 'Troca de óleo do motor', nextAt: Date.now() + 100 * dia, kind: 'service' },
          { id: 2, name: 'IPVA', intervalMonths: 12, nextAt: Date.now() - dia, kind: 'document' },
          { id: 3, name: 'Filtro de ar' },
        ],
        records: [{ id: 9, itemId: 2, ts: Date.now() - 400 * dia, cost: 812.5 }],
      };
      const post = await app.inject({ method: 'POST', url: '/api/v1/maintenance', headers: { authorization: `Bearer ${carro.deviceToken}` }, payload: body });
      assert.equal(post.statusCode, 200);
      const ruim = await app.inject({ method: 'POST', url: '/api/v1/maintenance', headers: { authorization: `Bearer ${carro.deviceToken}` },
        payload: { items: [{ id: 1, name: 'x', kind: 'outro' }], records: [] } });
      assert.equal(ruim.statusCode, 400);
      const doDono = (await internal(app, 'GET', `/internal/devices/${carro.id}/maintenance`, { token: dono })).json();
      assert.deepEqual(doDono.items.map((i) => [i.name, i.kind]).sort(), [['Filtro de ar', 'service'], ['IPVA', 'document'], ['Troca de óleo do motor', 'service']]);
      assert.equal(doDono.due, 1);
      assert.equal(doDono.totalCost, 812.5);
      const doMec = (await comoMec('GET', `/internal/devices/${carro.id}/maintenance`)).json();
      assert.deepEqual(doMec.items.map((i) => i.name).sort(), ['Filtro de ar', 'Troca de óleo do motor']);
      assert.equal(doMec.due, 0);
      assert.equal(doMec.totalCost, 0);
      const visao = (await comoMec('GET', '/internal/devices/overview')).json().vehicles.find((v) => v.id === carro.id);
      assert.equal(visao.maintenanceDue, 0);
      assert.equal((await internal(app, 'GET', '/internal/devices/overview', { token: dono })).json().vehicles.find((v) => v.id === carro.id).maintenanceDue, 1);
    });

    test('saúde do adaptador e do app: guarda o último estado e recusa campo estranho', async () => {
      const url = '/api/v1/device-status';
      const headers = { authorization: `Bearer ${carro.deviceToken}` };
      const antes = (await internal(app, 'GET', `/internal/devices/${carro.id}/status`, { token: dono })).json();
      assert.equal(antes.updatedAt, null);
      const body = {
        appVersion: '0.9.119',
        adapter: { firmware: '2.5', bootReason: 'energia', elf: '1a2b3c4d', idf: 'v5.1.4', core: '3.0.7', uptimeS: 3600,
          restarts: 0, abnormalRestarts: 1, lost: 0, bmp: 'ok', lsm: 'ok', mag: 'ausente', batt: 'ok', resting: false, seenAt: Date.now(),
          ota: true, particao: 'app0', otaEstado: 'ok', otaVoltou: false, senhaPadrao: true, bitrateKbps: 33.3, bitrateMode: 'auto' },
        fault: { task: 'can', pc: '0x400d1234', backtrace: ['0x400d1234', '0x400d5678'], elf: '1a2b3c4d', receivedAt: Date.now() },
        appExits: [{ at: Date.now(), reason: 'LOW_MEMORY', description: 'pouca memória', importance: 125 }],
      };
      const ok = await app.inject({ method: 'POST', url, headers, payload: body }); assert.equal(ok.statusCode, 200, ok.body);
      const depois = (await internal(app, 'GET', `/internal/devices/${carro.id}/status`, { token: dono })).json();
      assert.equal(depois.adapter.firmware, '2.5');
      assert.equal(depois.adapter.senhaPadrao, true);
      assert.equal(depois.adapter.bitrateKbps, 33.3);
      assert.equal(depois.adapter.bitrateMode, 'auto');
      assert.equal(depois.fault.pc, '0x400d1234');
      assert.equal(depois.appExits[0].reason, 'LOW_MEMORY');
      assert.ok(depois.updatedAt);
      // Anos do cadastro do veículo no app
      const anos = await app.inject({ method: 'POST', url, headers, payload: { ...body, vehicle: { manufactureYear: 2012, modelYear: 2013 } } });
      assert.equal(anos.statusCode, 200, anos.body);
      assert.deepEqual((await internal(app, 'GET', `/internal/devices/${carro.id}/status`, { token: dono })).json().vehicle, { manufactureYear: 2012, modelYear: 2013 });
      // Pronto para viajar do app: só id da lista e ok
      const pronto = await app.inject({ method: 'POST', url, headers, payload: { ...body, ready: [{ id: 'companion', ok: true }, { id: 'battery', ok: false }] } });
      assert.equal(pronto.statusCode, 200, pronto.body);
      assert.deepEqual((await internal(app, 'GET', `/internal/devices/${carro.id}/status`, { token: dono })).json().ready, [{ id: 'companion', ok: true }, { id: 'battery', ok: false }]);
      assert.equal((await app.inject({ method: 'POST', url, headers, payload: { ready: [{ id: 'outro', ok: true }] } })).statusCode, 400, 'id fora da lista');
      assert.equal((await app.inject({ method: 'POST', url, headers, payload: { ready: [{ id: 'battery', ok: true, hint: 'x' }] } })).statusCode, 400, 'só id e ok');
      const placa = await app.inject({ method: 'POST', url, headers, payload: { vehicle: { modelYear: 2013, plate: 'ABC1D23' } } });
      assert.equal(placa.statusCode, 400);
      const anoRuim = await app.inject({ method: 'POST', url, headers, payload: { vehicle: { modelYear: 1800 } } });
      assert.equal(anoRuim.statusCode, 400);
      const ruim = await app.inject({ method: 'POST', url, headers, payload: { adapter: { firmware: '2.5', comando: 'x' } } });
      const estadoRuim = await app.inject({ method: 'POST', url, headers, payload: { adapter: { firmware: '2.6', otaEstado: 'talvez' } } });
      assert.equal(estadoRuim.statusCode, 400, 'estado da atualização fora da lista');
      // Só o booleano: a senha em si nunca é aceita
      const senha = await app.inject({ method: 'POST', url, headers, payload: { adapter: { firmware: '2.7', senha: '1234' } } });
      assert.equal(senha.statusCode, 400, 'a senha não entra');
      const senhaTexto = await app.inject({ method: 'POST', url, headers, payload: { adapter: { firmware: '2.7', senhaPadrao: 'sim' } } });
      assert.equal(senhaTexto.statusCode, 400, 'senhaPadrao só booleano');
      // Velocidade da escuta (firmware 3.1): número numa faixa e modo da lista
      const modo = await app.inject({ method: 'POST', url, headers, payload: { adapter: { firmware: '3.1', bitrateMode: 'outro' } } });
      assert.equal(modo.statusCode, 400, 'modo da velocidade fora da lista');
      const kbps = await app.inject({ method: 'POST', url, headers, payload: { adapter: { firmware: '3.1', bitrateKbps: 5000 } } });
      assert.equal(kbps.statusCode, 400, 'velocidade fora da faixa');
      assert.equal(ruim.statusCode, 400);
      const html = await app.inject({ method: 'POST', url, headers, payload: { fault: { pc: '<script>' } } });
      assert.equal(html.statusCode, 400);
      const semToken = await app.inject({ method: 'POST', url, payload: body });
      assert.equal(semToken.statusCode, 401);
    });

    test('dono troca os veículos do mecânico; prazo vencido derruba a sessão e o login', async () => {
      const troca = await internal(app, 'POST', `/internal/admin/users/${mecId}/mechanic`, { token: dono, body: { deviceIds: [outro.id], accessDays: null } });
      assert.equal(troca.statusCode, 200);
      assert.deepEqual((await comoMec('GET', '/internal/devices')).json().devices.map((d) => d.id), [outro.id]);
      await pool.query(`UPDATE users SET access_until = now() - interval '1 minute' WHERE id = $1`, [mecId]);
      assert.equal((await comoMec('GET', '/internal/devices')).statusCode, 401);
      assert.equal(await login(app, 'mecanico1', USER_PASSWORD), null);
    });

    test('link da oficina: abre numa sessão só de leitura do veículo, sem localização, e cancelar derruba', async () => {
      const criado = await internal(app, 'POST', `/internal/devices/${carro.id}/shares`, { token: dono, body: { days: 3, label: 'Oficina do Zé' } });
      assert.equal(criado.statusCode, 201);
      const { token, link } = criado.json();
      assert.ok(token.length >= 40);
      assert.equal(link.active, true);
      assert.equal((await internal(app, 'GET', `/internal/devices/${carro.id}/shares`, { token: dono })).json().links.length, 1);
      // Outra conta não cria link de veículo alheio
      assert.equal((await internal(app, 'POST', `/internal/devices/${carro.id}/shares`, { token: alice, body: { days: 3 } })).statusCode, 404);
      const aberto = await internal(app, 'POST', '/internal/shares/open', { body: { token } });
      assert.equal(aberto.statusCode, 200);
      assert.equal(aberto.json().deviceId, carro.id);
      const sessao = aberto.json().token;
      const ver = (method, url, body) => internal(app, method, url, { token: sessao, body });
      assert.equal((await ver('GET', `/internal/devices/${carro.id}`)).json().locationAllowed, false);
      assert.equal((await ver('GET', `/internal/devices/${outro.id}`)).statusCode, 404);
      assert.equal((await ver('GET', `/internal/devices/${carro.id}/route?minutes=60`)).statusCode, 403);
      assert.equal((await ver('POST', '/internal/account/profile', { displayName: 'x' })).statusCode, 403);
      assert.equal((await ver('POST', '/internal/auth/password', { currentPassword: 'x', newPassword: USER_PASSWORD })).statusCode, 403);
      // O mecânico do link não aparece na lista de usuários do dono
      assert.ok(!(await internal(app, 'GET', '/internal/admin/overview', { token: dono })).json().users.some((u) => u.username.startsWith('oficina-')));
      const cancelar = await internal(app, 'POST', `/internal/devices/${carro.id}/shares/${link.id}/revoke`, { token: dono });
      assert.equal(cancelar.statusCode, 200);
      assert.equal((await ver('GET', `/internal/devices/${carro.id}`)).statusCode, 401);
      assert.equal((await internal(app, 'POST', '/internal/shares/open', { body: { token } })).statusCode, 404);
      assert.equal((await internal(app, 'POST', '/internal/shares/open', { body: { token: 'x'.repeat(43) } })).statusCode, 404);
    });
  });

  describe('reset de senha pela linha de comando', () => {
    test('troca, encerra sessões, exige nova troca e libera o bloqueio', async () => {
      const tok = await userToken(app, admin, 'esquecido');
      await pool.query(`UPDATE users SET failed_logins = 9, locked_until = now() + interval '1 hour' WHERE username = 'esquecido'`);
      assert.equal(await resetPassword(pool, 'esquecido', 'senha nova pelo terminal'), true);
      assert.equal((await internal(app, 'GET', '/internal/auth/session', { token: tok })).statusCode, 401);
      const novo = await login(app, 'esquecido', 'senha nova pelo terminal');
      assert.ok(novo);
      const s = await internal(app, 'GET', '/internal/auth/session', { token: novo });
      assert.equal(s.json().user.mustChangePassword, true);
      const log = await pool.query(`SELECT * FROM audit_log WHERE action = 'senha_resetada'`);
      assert.ok(!JSON.stringify(log.rows).includes('senha nova pelo terminal'));
    });

    test('usuário inexistente não é criado', async () => {
      assert.equal(await resetPassword(pool, 'fantasma', 'senha nova pelo terminal'), false);
      assert.equal((await pool.query(`SELECT 1 FROM users WHERE username = 'fantasma'`)).rowCount, 0);
    });
  });
});

describe('limites por IP', () => {
  test('login limitado por IP real informado pela web', async () => {
    const { app, pool } = await startApi({ RATE_LIMIT_FACTOR: '1' });
    let last;
    for (let i = 0; i < 11; i += 1) {
      last = await internal(app, 'POST', '/internal/auth/login', { ip: '198.51.100.7', body: { username: 'x', password: 'y' } });
    }
    assert.equal(last.statusCode, 429);
    const other = await internal(app, 'POST', '/internal/auth/login', { ip: '198.51.100.8', body: { username: 'x', password: 'y' } });
    assert.equal(other.statusCode, 401);
    await app.close();
    await pool.end();
  });

  test('sem a chave interna, X-Client-IP é ignorado na rota pública', async () => {
    const { app, pool } = await startApi({ RATE_LIMIT_FACTOR: '1' });
    let last;
    for (let i = 0; i < 11; i += 1) {
      last = await app.inject({ method: 'POST', url: '/api/v1/devices/register', headers: { 'x-client-ip': `203.0.113.${i}` }, payload: { code: 'AAAABBBBCCCC', installationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' } });
    }
    assert.equal(last.statusCode, 429);
    await app.close();
    await pool.end();
  });
});
