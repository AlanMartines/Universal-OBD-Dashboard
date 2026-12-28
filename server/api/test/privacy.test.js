import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { startApi, adminToken, userToken, pairDevice, send, internal, login, USER_PASSWORD } from './helpers.js';
import { clipLegs, clipRoute, distanceM, insideZones, maskPositions, normalizeZones, segmentCrossesZones } from '../src/privacy-zones.js';
import { cleanPoints, splitRuns } from '../src/map-match.js';
import { routeThumb } from '../src/trips.js';
import { randomToken, sha256 } from '../src/security.js';

const DB_URL = process.env.TEST_DATABASE_URL;

// Coordenadas de teste (fictícias): uma reta de oeste para leste em lat −10, de lon −20,02 a −19,98 (≈ 110 m por passo)
const ZONA = { name: 'Casa', lat: -10, lon: -20, radiusM: 300 };
const lonAt = (i) => Math.round((-20.02 + i * 0.001) * 1e6) / 1e6;

describe('zona de privacidade (cálculo)', () => {
  test('distância e dentro/fora', () => {
    assert.ok(Math.abs(distanceM(-10, -20, -10, -19.999) - 109.6) < 1);
    assert.equal(insideZones(-10, -20.002, [ZONA]), true);
    assert.equal(insideZones(-10, -20.003, [ZONA]), false);
    assert.equal(insideZones(null, null, [ZONA]), false);
    assert.equal(insideZones(-10, -20, []), false);
  });

  test('reta que passa por dentro da zona conta como corte', () => {
    assert.equal(segmentCrossesZones({ lat: -10, lon: -20.01 }, { lat: -10, lon: -19.99 }, [ZONA]), true);
    assert.equal(segmentCrossesZones({ lat: -10.01, lon: -20.01 }, { lat: -10.01, lon: -19.99 }, [ZONA]), false);
  });

  test('percurso: tira os pontos de dentro e marca o corte', () => {
    const pts = Array.from({ length: 41 }, (_, i) => ({ lat: -10, lon: lonAt(i), t: i }));
    const out = clipRoute(pts, [ZONA]);
    assert.ok(out.length < pts.length);
    assert.ok(out.every((p) => !insideZones(p.lat, p.lon, [ZONA])));
    const breaks = out.filter((p) => p.breakBefore);
    assert.equal(breaks.length, 1);
    assert.ok(breaks[0].lon > -20, 'o corte fica no primeiro ponto depois da zona');
    // Percurso simplificado: só as pontas, com a reta passando por dentro
    const twoPts = clipRoute([pts[0], pts[40]], [ZONA]);
    assert.equal(twoPts.length, 2);
    assert.equal(twoPts[1].breakBefore, true);
    // Sem zona, nada muda
    assert.equal(clipRoute(pts, []), pts);
  });

  test('exportação: mantém as leituras e tira só a posição', () => {
    const rows = Array.from({ length: 41 }, (_, i) => ({ ts: i, lat: -10, lon: lonAt(i), metrics: { speed: 40 } }));
    const out = maskPositions(rows, [ZONA]);
    assert.equal(out.length, rows.length);
    assert.ok(out.filter((r) => r.lat === null).length >= 5);
    assert.ok(out.every((r) => r.lat === null || !insideZones(r.lat, r.lon, [ZONA])));
    assert.equal(out.filter((r) => r.breakBefore).length, 1);
  });

  test('ruas encaixadas: a perna é partida na zona', () => {
    const coords = Array.from({ length: 41 }, (_, i) => [lonAt(i), -10]);
    const legs = clipLegs([{ t: 1, speed: 40, coords }], [ZONA]);
    assert.equal(legs.length, 2);
    assert.ok(legs.flatMap((l) => l.coords).every(([lon, lat]) => !insideZones(lat, lon, [ZONA])));
  });

  test('encaixe nas ruas não emenda os dois lados da zona', () => {
    const pts = [0, 1, 2, 3].map((i) => ({ t: new Date(i * 60000), lat: -10, lon: lonAt(i * 10), breakBefore: i === 2 }));
    const runs = splitRuns(cleanPoints(pts), 600000);
    assert.equal(runs.length, 2);
  });

  test('miniatura do percurso: pontos inteiros na caixa, trechos separados e nada para percurso curto', () => {
    const reta = [0, 10, 20, 30, 40].map((i) => ({ lat: -10 + i * 0.0002, lon: lonAt(i) }));
    const um = routeThumb(reta);
    assert.equal(um.length, 1);
    assert.ok(um[0].length >= 2);
    assert.ok(um[0].flat().every((v) => Number.isInteger(v) && v >= 0 && v <= 100), 'só números da caixa, sem coordenadas');
    const cortado = routeThumb(reta.map((p, i) => ({ ...p, breakBefore: i === 3 })));
    assert.equal(cortado.length, 2, 'a zona separa o desenho em dois');
    assert.equal(routeThumb([{ lat: -10, lon: -20 }]), null);
    assert.equal(routeThumb([{ lat: -10, lon: -20 }, { lat: -10, lon: -20.0001 }]), null, 'menos de 50 m: sem desenho');
    assert.equal(routeThumb([]), null);
  });

  test('zonas inválidas ficam de fora', () => {
    assert.deepEqual(normalizeZones([{ name: 'x', lat: 95, lon: 0, radiusM: 300 }, { name: 'y', lat: 0, lon: 0, radiusM: 50 }]), []);
    assert.equal(normalizeZones([ZONA, ZONA, ZONA, ZONA]).length, 3);
  });
});

describe('zona de privacidade e "baixar meus dados" (API)', { skip: !DB_URL }, () => {
  let app; let pool; let admin; let dono; let outro; let dev; let outroDev; let atendente;

  before(async () => {
    ({ app, pool } = await startApi());
    admin = await adminToken(app);
    dono = await userToken(app, admin, 'dono_zona');
    outro = await userToken(app, admin, 'outro_zona');
    dev = await pairDevice(app, dono, 'aaaaaaaa-2222-4222-8222-aaaaaaaaaaaa');
    outroDev = await pairDevice(app, outro, 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb');
    const t0 = Date.now() - 10 * 60_000;
    // Viagem 1: 41 leituras de oeste para leste, passando pelo centro da zona; a última termina dentro dela (viagem 2)
    const samples = Array.from({ length: 41 }, (_, i) => ({
      seq: i + 1, ts: t0 + i * 2000, tripId: 1, metrics: { rpm: 1500, speed: 40 }, gps: { lat: -10, lon: lonAt(i), speedKmh: 40, accuracyM: 5 },
    }));
    samples.push({ seq: 42, ts: t0 + 100_000, tripId: 2, metrics: { rpm: 800, speed: 0 }, gps: { lat: -10, lon: -20, speedKmh: 0, accuracyM: 5 } });
    assert.equal((await send(app, dev.deviceToken, samples)).statusCode, 200);
    await send(app, outroDev.deviceToken, [{ seq: 1, ts: t0, tripId: 1, metrics: { rpm: 900, speed: 10 }, gps: { lat: -11, lon: -21 } }]);
    // Atendimento (perfil Usuário) da conta do dono: vê o veículo, com a zona do dono
    const created = await internal(app, 'POST', '/internal/admin/users', { token: dono, body: { username: 'atende_zona', role: 'user' } });
    atendente = await login(app, 'atende_zona', created.json().password);
    await internal(app, 'POST', '/internal/auth/password', { token: atendente, body: { currentPassword: created.json().password, newPassword: USER_PASSWORD } });
  });

  after(async () => {
    await app?.close();
    await pool?.end();
  });

  const route = (token, q = 'minutes=60&tripId=1') => internal(app, 'GET', `/internal/devices/${dev.id}/route?${q}`, { token });
  const save = (token, zones) => internal(app, 'POST', '/internal/account/privacy-zones', { token, body: { zones } });

  test('configuração em Meus Dados: valida, guarda e só o dono dos veículos define', async () => {
    const before = (await route(dono)).json();
    assert.equal(before.points.length, 41);
    assert.equal((await save(dono, [{ ...ZONA, radiusM: 50 }])).statusCode, 400);
    assert.equal((await save(dono, [ZONA, ZONA, ZONA, ZONA])).statusCode, 400);
    assert.equal((await save(dono, [{ ...ZONA, name: '<b>' }])).statusCode, 400);
    const ok = await save(dono, [ZONA]);
    assert.equal(ok.statusCode, 200, ok.body);
    const conta = (await internal(app, 'GET', '/internal/account', { token: dono })).json();
    assert.deepEqual(conta.privacyZones, [ZONA]);
    assert.equal(conta.canSetPrivacyZones, true);
    // Atendimento não define zona (os veículos são do dono)
    assert.equal((await internal(app, 'GET', '/internal/account', { token: atendente })).json().canSetPrivacyZones, false);
    assert.equal((await save(atendente, [ZONA])).statusCode, 403);
    const log = await pool.query(`SELECT target FROM audit_log WHERE action = 'zona_privacidade_alterada' AND actor = 'dono_zona'`);
    assert.equal(log.rows[0].target, '1 zona(s)', 'a auditoria não guarda o lugar');
  });

  test('percurso da viagem sem os pontos da zona, para o dono e para o atendimento', async () => {
    for (const token of [dono, atendente]) {
      const data = (await route(token)).json();
      assert.ok(data.points.length < 41 && data.points.length >= 30);
      assert.ok(data.points.every((p) => !insideZones(p.lat, p.lon, [ZONA])));
      assert.equal(data.points.filter((p) => p.breakBefore).length, 1);
      assert.equal(data.total, 41, 'as leituras continuam todas no banco');
    }
    // Viagem que termina dentro da zona: sem ponto nenhum
    assert.equal((await route(dono, 'minutes=60&tripId=2')).json().points.length, 0);
  });

  test('percurso guardado em trips (depois da limpeza) também passa pela zona', async () => {
    const pts = [0, 10, 20, 30, 40].map((i) => [lonAt(i), -10, 1_700_000_000 + i, 40, 1500]);
    await pool.query(
      `INSERT INTO trips (device_id, trip_id, started, ended, samples, route) VALUES ($1, 9, now(), now(), 5, $2::jsonb)`,
      [dev.id, JSON.stringify(pts)],
    );
    const data = (await route(dono, 'minutes=60&tripId=9')).json();
    assert.equal(data.stored, true);
    assert.equal(data.points.length, 4, 'o ponto do centro some');
    assert.equal(data.points[2].breakBefore, true);
    // Miniatura na lista e na viagem: dois trechos (a zona corta o meio), só números de 0 a 100
    const lista = (await internal(app, 'GET', `/internal/devices/${dev.id}/trips`, { token: dono })).json();
    const nove = lista.trips.find((t) => String(t.id) === '9');
    assert.equal(nove.thumb.length, 2);
    assert.ok(nove.thumb.flat(2).every((v) => Number.isInteger(v) && v >= 0 && v <= 100));
    const uma = (await internal(app, 'GET', `/internal/devices/${dev.id}/trips?tripId=9`, { token: dono })).json();
    assert.deepEqual(uma.trips[0].thumb, nove.thumb);
  });

  test('posição mais recente e exportação da viagem respeitam a zona', async () => {
    const latest = (await internal(app, 'GET', `/internal/devices/${dev.id}`, { token: dono })).json().latest;
    assert.equal(latest.gps, null, 'a última leitura está dentro da zona');
    const exp = (await internal(app, 'GET', `/internal/devices/${dev.id}/trips/1/export`, { token: dono })).json();
    assert.equal(exp.samples.length, 41, 'km e litros não mudam: as leituras continuam');
    const hidden = exp.samples.filter((s) => s.lat === null);
    assert.ok(hidden.length >= 5);
    assert.ok(hidden.every((s) => s.lon === null && s.metrics.speed === 40));
    assert.ok(exp.samples.filter((s) => s.lat !== null).every((s) => !insideZones(s.lat, s.lon, [ZONA])));
  });

  test('link da oficina continua sem localização nenhuma', async () => {
    const criado = await internal(app, 'POST', `/internal/devices/${dev.id}/shares`, { token: dono, body: { days: 1 } });
    assert.equal(criado.statusCode, 201, criado.body);
    const sessao = (await internal(app, 'POST', '/internal/shares/open', { body: { token: criado.json().token } })).json().token;
    assert.equal((await route(sessao)).statusCode, 403);
    const lista = (await internal(app, 'GET', `/internal/devices/${dev.id}/trips`, { token: sessao })).json();
    assert.ok(lista.trips.length && lista.trips.every((t) => !t.thumb), 'sem miniatura do percurso no link da oficina');
    const uma = (await internal(app, 'GET', `/internal/devices/${dev.id}/trips?tripId=9`, { token: sessao })).json();
    assert.equal(uma.trips[0]?.thumb ?? null, null);
    const exp = (await internal(app, 'GET', `/internal/devices/${dev.id}/trips/1/export`, { token: sessao })).json();
    assert.ok(exp.samples.every((s) => !('lat' in s)));
    assert.equal((await internal(app, 'GET', '/internal/account/export', { token: sessao })).statusCode, 403);
  });

  test('zona pelo início de uma viagem; viagem de outra pessoa não serve', async () => {
    await save(dono, []);
    const body = { deviceId: dev.id, tripId: '1', name: 'Trabalho', radiusM: 200 };
    const res = await internal(app, 'POST', '/internal/account/privacy-zones/from-trip', { token: dono, body });
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(res.json().zones, [{ name: 'Trabalho', lat: -10, lon: -20.02, radiusM: 200 }]);
    const alheia = await internal(app, 'POST', '/internal/account/privacy-zones/from-trip', { token: outro, body: { ...body, deviceId: dev.id } });
    assert.deepEqual(alheia.json(), { error: 'trip_no_position' });
    assert.deepEqual((await internal(app, 'GET', '/internal/account', { token: outro })).json().privacyZones, []);
    await save(dono, [ZONA]);
  });

  test('baixar meus dados: tudo da pessoa, sem segredos, sem dados de outra conta', async () => {
    const res = await internal(app, 'GET', '/internal/account/export', { token: dono });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.headers['content-type'], 'application/gzip');
    assert.match(res.headers['content-disposition'], /attachment; filename="meus-dados-dono_zona-\d{4}-\d{2}-\d{2}\.json\.gz"/);
    const text = gunzipSync(res.rawPayload).toString('utf8');
    const data = JSON.parse(text);
    assert.equal(data.formato, 'telemetria-obd/meus-dados');
    assert.equal(data.conta.username, 'dono_zona');
    assert.deepEqual(data.conta.zonasDePrivacidade, [ZONA]);
    assert.equal(data.veiculos.length, 1);
    assert.equal(data.veiculos[0].id, dev.id);
    assert.equal(data.leituras.length, 42);
    assert.ok(data.leituras.some((l) => l.latitude === -10 && l.longitude === -20), 'o próprio arquivo vem completo');
    assert.equal(data.viagens.length, 1);
    assert.ok(data.sessoes.length >= 1);
    assert.ok(data.acessos.some((a) => a.acao === 'dados_baixados'));
    for (const key of ['passkeys', 'abastecimentos', 'manutencaoItens', 'manutencaoRegistros', 'saudeDiaria', 'estadoAdaptador', 'avisosEnviados', 'linksOficina']) {
      assert.ok(Array.isArray(data[key]), key);
    }
    // Segredos: nem o nome dos campos nem os valores
    const { rows: [u] } = await pool.query(`SELECT password_hash, totp_secret FROM users WHERE username = 'dono_zona'`);
    assert.ok(!text.includes(u.password_hash));
    for (const word of ['password', 'totp_secret', 'token_hash', 'csrf', 'public_key', 'credential_id', 'pairing_code', 'code_hash']) {
      assert.ok(!text.includes(word), word);
    }
    // Outra conta: só o que é dela
    const dele = JSON.parse(gunzipSync((await internal(app, 'GET', '/internal/account/export', { token: outro })).rawPayload).toString('utf8'));
    assert.equal(dele.conta.username, 'outro_zona');
    assert.deepEqual(dele.veiculos.map((v) => v.id), [outroDev.id]);
    assert.equal(dele.leituras.length, 1);
    assert.ok(!JSON.stringify(dele).includes(dev.id));
    const log = await pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'dados_baixados'`);
    assert.equal(log.rows[0].n, 2);
  });

  test('baixar meus dados: nunca no "acessar como" e com limite por dia', async () => {
    const { rows: [alvo] } = await pool.query(`SELECT id FROM users WHERE username = 'dono_zona'`);
    const { rows: [sup] } = await pool.query(`SELECT id FROM users WHERE role = 'superadmin' LIMIT 1`);
    const visita = randomToken();
    await pool.query(
      `INSERT INTO sessions (token_hash, user_id, csrf_token, expires_at, impersonator_id) VALUES ($1, $2, 'x', now() + interval '1 hour', $3)`,
      [sha256(visita), alvo.id, sup.id],
    );
    assert.deepEqual((await internal(app, 'GET', '/internal/account/export', { token: visita })).json(), { error: 'forbidden' });
    assert.equal((await save(visita, [])).statusCode, 403);
    assert.equal((await internal(app, 'GET', '/internal/account/export', { token: dono })).statusCode, 200);
    assert.equal((await internal(app, 'GET', '/internal/account/export', { token: dono })).statusCode, 200);
    assert.deepEqual((await internal(app, 'GET', '/internal/account/export', { token: dono })).json(), { error: 'export_limit' });
  });
});
