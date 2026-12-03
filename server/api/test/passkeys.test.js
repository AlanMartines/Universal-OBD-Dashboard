import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { purgeExpired } from '../src/db.js';
import { sha256 } from '../src/security.js';
import { fakeAuthenticator } from './fake-authenticator.js';
import { adminToken, internal, startApi, userToken, USER_PASSWORD } from './helpers.js';

const RP = { rpId: 'painel.exemplo.test', origin: 'https://painel.exemplo.test' };

describe('passkeys', () => {
  let app; let pool; let admin; let tok; let phone;
  const NAME = 'passkeydono';

  const options = async (token) => internal(app, 'POST', '/internal/account/passkeys/options', { token });
  const register = async (token, device, name = 'Celular') => {
    const { challengeToken, options: o } = (await options(token)).json();
    return internal(app, 'POST', '/internal/account/passkeys', { token, body: { challengeToken, name, credential: device.register(o) } });
  };
  const loginWith = async (device, opts) => {
    const { challengeToken, options: o } = (await internal(app, 'POST', '/internal/auth/passkey/options')).json();
    return internal(app, 'POST', '/internal/auth/passkey', { body: { challengeToken, credential: device.assert(o, opts) } });
  };
  const reauth = (token) => internal(app, 'POST', '/internal/auth/reauth', { token, body: { password: USER_PASSWORD } });

  before(async () => {
    ({ app, pool } = await startApi());
    admin = await adminToken(app);
    tok = await userToken(app, admin, NAME);
    await pool.query(`UPDATE users SET email = 'passkey@exemplo.test' WHERE username = $1`, [NAME]);
    phone = fakeAuthenticator(RP);
  });
  after(async () => {
    await app.close();
    await pool.end();
  });

  test('cadastrar pede a senha confirmada há pouco', async () => {
    await pool.query(`UPDATE sessions SET reauth_at = now() - interval '11 minutes' WHERE token_hash = $1`, [sha256(tok)]);
    assert.deepEqual((await options(tok)).json(), { error: 'reauth_required' });
    assert.equal((await reauth(tok)).statusCode, 200);
  });

  test('cadastra, avisa por e-mail e não guarda segredo', async () => {
    await pool.query('DELETE FROM mail_outbox');
    const res = await register(tok, phone, '  Celular   do dono ');
    assert.equal(res.statusCode, 200, res.body);
    const list = (await internal(app, 'GET', '/internal/account/passkeys', { token: tok })).json();
    assert.equal(list.available, true);
    assert.equal(list.passkeys.length, 1);
    assert.equal(list.passkeys[0].name, 'Celular do dono');
    const { rows } = await pool.query('SELECT credential_id, public_key FROM passkeys');
    assert.equal(rows[0].credential_id, phone.id);
    const mails = (await pool.query('SELECT subject FROM mail_outbox')).rows.map((r) => r.subject);
    assert.deepEqual(mails, [`Passkey adicionada na conta "${NAME}"`]);
    // o mesmo aparelho não entra duas vezes
    assert.equal((await register(tok, phone)).json().error, 'passkey_exists');
  });

  test('o desafio vale uma vez só e é da própria cerimônia', async () => {
    const other = fakeAuthenticator(RP);
    const { challengeToken, options: o } = (await options(tok)).json();
    const credential = other.register(o);
    // desafio de login não serve para cadastrar
    const login = (await internal(app, 'POST', '/internal/auth/passkey/options')).json();
    assert.equal((await internal(app, 'POST', '/internal/account/passkeys', { token: tok, body: { challengeToken: login.challengeToken, name: 'x', credential } })).json().error, 'passkey_expired');
    assert.equal((await internal(app, 'POST', '/internal/account/passkeys', { token: tok, body: { challengeToken, name: 'Outro', credential } })).statusCode, 200);
    assert.equal((await internal(app, 'POST', '/internal/account/passkeys', { token: tok, body: { challengeToken, name: 'Outro', credential } })).json().error, 'passkey_expired');
  });

  test('passkey criada em outro endereço é recusada', async () => {
    const fake = fakeAuthenticator({ rpId: 'painel.exemplo.test', origin: 'https://golpe.exemplo.test' });
    assert.equal((await register(tok, fake)).json().error, 'passkey_failed');
    const wrongRp = fakeAuthenticator({ rpId: 'golpe.exemplo.test', origin: RP.origin });
    assert.equal((await register(tok, wrongRp)).json().error, 'passkey_failed');
  });

  test('entra com a passkey, sem senha nem código', async () => {
    const res = await loginWith(phone);
    assert.equal(res.statusCode, 200, res.body);
    const session = await internal(app, 'GET', '/internal/auth/session', { token: res.json().token });
    assert.equal(session.json().user.username, NAME);
    const { rows } = await pool.query(`SELECT target FROM audit_log WHERE action = 'login_passkey' AND actor = $1`, [NAME]);
    assert.deepEqual(rows, [{ target: 'Celular do dono' }]);
    assert.ok((await pool.query('SELECT last_used_at FROM passkeys WHERE credential_id = $1', [phone.id])).rows[0].last_used_at);
  });

  test('assinatura repetida (contador parado) e passkey desconhecida não entram', async () => {
    assert.equal((await loginWith(phone, { replayCounter: true })).json().error, 'passkey_failed');
    assert.equal((await loginWith(fakeAuthenticator(RP))).json().error, 'passkey_unknown');
    assert.equal((await loginWith(phone, { at: 'https://golpe.exemplo.test' })).json().error, 'passkey_failed');
  });

  test('conta desativada não entra pela passkey', async () => {
    await pool.query('UPDATE users SET disabled = true WHERE username = $1', [NAME]);
    assert.equal((await loginWith(phone)).json().error, 'invalid_credentials');
    await pool.query('UPDATE users SET disabled = false WHERE username = $1', [NAME]);
    assert.equal((await loginWith(phone)).statusCode, 200);
  });

  test('confirma a senha com a passkey', async () => {
    await pool.query(`UPDATE sessions SET reauth_at = NULL WHERE token_hash = $1`, [sha256(tok)]);
    const { challengeToken, options: o } = (await internal(app, 'POST', '/internal/auth/reauth/passkey/options', { token: tok })).json();
    assert.deepEqual(o.allowCredentials.map((c) => c.id).includes(phone.id), true);
    const res = await internal(app, 'POST', '/internal/auth/reauth/passkey', { token: tok, body: { challengeToken, credential: phone.assert(o) } });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal((await options(tok)).statusCode, 200); // ação crítica liberada
  });

  test('passkey de outra pessoa não confirma a senha', async () => {
    const outro = await userToken(app, admin, 'passkeyoutro');
    const o = (await internal(app, 'POST', '/internal/auth/reauth/passkey/options', { token: outro })).json();
    assert.equal(o.error, 'passkey_none');
    await pool.query(`UPDATE sessions SET reauth_at = now() WHERE token_hash = $1`, [sha256(outro)]);
    const deles = fakeAuthenticator(RP);
    assert.equal((await register(outro, deles)).statusCode, 200);
    const { challengeToken, options: opts } = (await internal(app, 'POST', '/internal/auth/reauth/passkey/options', { token: outro })).json();
    const res = await internal(app, 'POST', '/internal/auth/reauth/passkey', { token: outro, body: { challengeToken, credential: phone.assert(opts) } });
    assert.equal(res.json().error, 'passkey_unknown');
  });

  test('remove só a própria, com aviso; depois ela não entra', async () => {
    const list = (await internal(app, 'GET', '/internal/account/passkeys', { token: tok })).json().passkeys;
    const mine = list.find((p) => p.name === 'Celular do dono');
    const outro = await userToken(app, admin, 'passkeyintruso');
    await pool.query(`UPDATE sessions SET reauth_at = now() WHERE token_hash = $1`, [sha256(outro)]);
    assert.equal((await internal(app, 'POST', `/internal/account/passkeys/${mine.id}/remove`, { token: outro })).statusCode, 404);
    await pool.query('DELETE FROM mail_outbox');
    assert.equal((await internal(app, 'POST', `/internal/account/passkeys/${mine.id}/remove`, { token: tok })).statusCode, 200);
    assert.deepEqual((await pool.query('SELECT subject FROM mail_outbox')).rows.map((r) => r.subject), [`Passkey removida da conta "${NAME}"`]);
    assert.equal((await loginWith(phone)).json().error, 'passkey_unknown');
  });

  test('desafios vencidos saem na limpeza', async () => {
    await internal(app, 'POST', '/internal/auth/passkey/options');
    await pool.query(`UPDATE webauthn_challenges SET expires_at = now() - interval '1 minute'`);
    await purgeExpired(pool, 90);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM webauthn_challenges')).rows[0].n, 0);
  });
});
