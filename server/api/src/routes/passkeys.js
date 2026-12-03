// Passkeys (WebAuthn): entrar e confirmar a senha com a digital, o rosto ou o PIN do aparelho.
// A passkey já é dois fatores num gesto só (o aparelho que a pessoa tem + a biometria ou o PIN dela), resiste a
// página falsa (só funciona no endereço do painel) e não tem segredo no servidor: só a chave pública fica aqui.
// A verificação em duas etapas pelo aplicativo continua valendo para quem entra com a senha.
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { alertIfNewNetwork, alertUser } from '../alerts.js';
import { audit } from '../db.js';
import { fail } from '../errors.js';
import { uuidParam } from '../schemas.js';
import { randomToken, sha256 } from '../security.js';

const CHALLENGE_MINUTES = 5;
const MAX_PER_USER = 10;
const TIMEOUT_MS = 120000;
const RP_NAME = 'Telemetria OBD';

export default function passkeyRoutes(app, {
  config, pool, limit, requireSession, requireOwnReady, requireRecentAuth, createSession,
}) {
  const perUser = (request) => request.session?.user.id ?? request.clientIp;
  // O navegador só entrega a passkey ao endereço em que ela nasceu: o do painel (APP_URL).
  const rp = () => {
    if (!config.appUrl) throw fail(503, 'passkeys_unavailable');
    const url = new URL(config.appUrl);
    return { id: url.hostname, origin: url.origin };
  };
  const challengeToken = { type: 'string', minLength: 20, maxLength: 128 };
  // A resposta do navegador vai como texto JSON (campo escondido do formulário)
  const credentialField = { type: 'string', minLength: 2, maxLength: 12000 };

  async function newChallenge(purpose, userId, challenge) {
    const token = randomToken();
    await pool.query(
      `INSERT INTO webauthn_challenges (token_hash, user_id, purpose, challenge, expires_at)
       VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5))`,
      [sha256(token), userId, purpose, challenge, CHALLENGE_MINUTES],
    );
    return token;
  }

  /** Gasta o desafio (uso único). Devolve o desafio, ou falha se venceu, não existe ou é de outra cerimônia. */
  async function takeChallenge(token, purpose, userId = null) {
    const { rows } = await pool.query(
      `DELETE FROM webauthn_challenges WHERE token_hash = $1 RETURNING purpose, user_id, challenge, expires_at > now() AS valid`,
      [sha256(token)],
    );
    const c = rows[0];
    if (!c || !c.valid || c.purpose !== purpose || (userId && c.user_id !== userId)) throw fail(400, 'passkey_expired');
    return c.challenge;
  }

  function parseCredential(text) {
    try {
      const value = JSON.parse(text);
      if (value && typeof value === 'object' && typeof value.id === 'string' && value.response) return value;
    } catch { /* cai na falha abaixo */ }
    throw fail(400, 'passkey_failed');
  }

  const toCredential = (row) => ({
    id: row.credential_id, publicKey: new Uint8Array(row.public_key), counter: Number(row.counter), transports: row.transports,
  });

  /** Confere a assinatura de uma passkey cadastrada e atualiza o contador. Devolve a linha da passkey. */
  async function checkAssertion(credential, challenge, { userId = null } = {}) {
    const { rows } = await pool.query('SELECT * FROM passkeys WHERE credential_id = $1', [credential.id]);
    const row = rows[0];
    if (!row || (userId && row.user_id !== userId)) throw fail(400, 'passkey_unknown');
    const { id, origin } = rp();
    let result;
    try {
      result = await verifyAuthenticationResponse({
        response: credential,
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: id,
        credential: toCredential(row),
        requireUserVerification: true,
      });
    } catch {
      throw fail(400, 'passkey_failed');
    }
    if (!result.verified) throw fail(400, 'passkey_failed');
    await pool.query(
      'UPDATE passkeys SET counter = $2, backed_up = $3, last_used_at = now() WHERE id = $1',
      [row.id, result.authenticationInfo.newCounter, result.authenticationInfo.credentialBackedUp],
    );
    return row;
  }

  async function allowList(userId) {
    const { rows } = await pool.query('SELECT credential_id, transports FROM passkeys WHERE user_id = $1', [userId]);
    return rows.map((r) => ({ id: r.credential_id, transports: r.transports }));
  }

  // ---------- Meus Dados: cadastrar, listar e remover ----------

  app.get('/internal/account/passkeys', { preValidation: requireOwnReady }, async (request) => {
    const { rows } = await pool.query(
      `SELECT id, name, backed_up, created_at, last_used_at FROM passkeys WHERE user_id = $1 ORDER BY created_at`,
      [request.session.user.id],
    );
    return { passkeys: rows, available: Boolean(config.appUrl) };
  });

  app.post('/internal/account/passkeys/options', {
    ...limit(20, '1 hour', perUser),
    preValidation: [requireOwnReady, requireRecentAuth],
  }, async (request) => {
    const { user } = request.session;
    const existing = await allowList(user.id);
    if (existing.length >= MAX_PER_USER) throw fail(400, 'passkey_limit');
    const options = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID: rp().id,
      userName: user.username,
      userDisplayName: user.displayName || user.username,
      userID: new TextEncoder().encode(user.id),
      attestationType: 'none',
      excludeCredentials: existing, // o mesmo aparelho não cadastra duas vezes
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      timeout: TIMEOUT_MS,
    });
    return { challengeToken: await newChallenge('register', user.id, options.challenge), options };
  });

  app.post('/internal/account/passkeys', {
    ...limit(20, '1 hour', perUser),
    preValidation: [requireOwnReady, requireRecentAuth],
    schema: {
      body: {
        type: 'object',
        required: ['challengeToken', 'name', 'credential'],
        additionalProperties: false,
        properties: { challengeToken, name: { type: 'string', maxLength: 60 }, credential: credentialField },
      },
    },
  }, async (request) => {
    const { user } = request.session;
    const challenge = await takeChallenge(request.body.challengeToken, 'register', user.id);
    const name = request.body.name.trim().replace(/\s+/g, ' ') || 'Passkey';
    const { id, origin } = rp();
    let result;
    try {
      result = await verifyRegistrationResponse({
        response: parseCredential(request.body.credential),
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: id,
        requireUserVerification: true,
      });
    } catch (error) {
      if (error.statusCode) throw error;
      throw fail(400, 'passkey_failed');
    }
    if (!result.verified) throw fail(400, 'passkey_failed');
    const { credential, credentialBackedUp } = result.registrationInfo;
    if ((await allowList(user.id)).length >= MAX_PER_USER) throw fail(400, 'passkey_limit');
    const { rowCount } = await pool.query(
      `INSERT INTO passkeys (user_id, credential_id, public_key, counter, transports, name, backed_up)
       VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (credential_id) DO NOTHING`,
      [user.id, credential.id, Buffer.from(credential.publicKey), credential.counter, credential.transports ?? [], name, credentialBackedUp],
    );
    if (!rowCount) throw fail(400, 'passkey_exists');
    await audit(pool, { actor: user.username, action: 'passkey_adicionada', target: user.username, ip: request.clientIp });
    await alertUser(pool, user.id, 'passkey_adicionada', { ip: request.clientIp, name });
    return { ok: true };
  });

  app.post('/internal/account/passkeys/:id/remove', {
    ...limit(30, '1 hour', perUser),
    preValidation: [requireOwnReady, requireRecentAuth],
    schema: { params: uuidParam },
  }, async (request) => {
    const { user } = request.session;
    const { rows } = await pool.query('DELETE FROM passkeys WHERE id = $1 AND user_id = $2 RETURNING name', [request.params.id, user.id]);
    if (!rows.length) throw fail(404, 'not_found');
    await audit(pool, { actor: user.username, action: 'passkey_removida', target: user.username, ip: request.clientIp });
    await alertUser(pool, user.id, 'passkey_removida', { ip: request.clientIp, name: rows[0].name });
    return { ok: true };
  });

  // ---------- Entrar com passkey ----------

  app.post('/internal/auth/passkey/options', { ...limit(20, '1 minute') }, async () => {
    // Sem lista de passkeys: o aparelho mostra as que tem para este endereço (não revela quem tem conta)
    const options = await generateAuthenticationOptions({ rpID: rp().id, userVerification: 'required', timeout: TIMEOUT_MS });
    return { challengeToken: await newChallenge('login', null, options.challenge), options };
  });

  app.post('/internal/auth/passkey', {
    ...limit(10, '1 minute'),
    schema: {
      body: {
        type: 'object',
        required: ['challengeToken', 'credential'],
        additionalProperties: false,
        properties: { challengeToken, credential: credentialField },
      },
    },
  }, async (request) => {
    const challenge = await takeChallenge(request.body.challengeToken, 'login');
    const credential = parseCredential(request.body.credential);
    let row;
    try {
      row = await checkAssertion(credential, challenge);
    } catch (error) {
      await audit(pool, { actor: '(passkey)', action: 'login_recusado', ip: request.clientIp });
      throw error;
    }
    // As mesmas portas do login com senha: conta ativa, dono ativo, sem mecânico do link nem acesso vencido
    const { rows } = await pool.query(
      `SELECT u.id, u.username, u.role FROM users u LEFT JOIN users owner ON owner.id = u.account_id
        WHERE u.id = $1 AND NOT u.disabled AND NOT COALESCE(owner.disabled, false)
          AND NOT u.via_link AND (u.access_until IS NULL OR u.access_until > now())`,
      [row.user_id],
    );
    const user = rows[0];
    if (!user) {
      await audit(pool, { actor: '(passkey)', action: 'login_recusado', ip: request.clientIp });
      throw fail(401, 'invalid_credentials');
    }
    await alertIfNewNetwork(pool, user, request.clientIp);
    await audit(pool, { actor: user.username, action: 'login_passkey', target: row.name, ip: request.clientIp });
    return { token: await createSession(user.id, { request }) };
  });

  // ---------- Confirmar a senha com passkey (ações críticas) ----------

  // No modo suporte, quem confirma é o Super Admin, com a passkey dele (como na senha).
  const whoOf = (session) => ({ id: session.impersonatorId ?? session.user.id, name: session.impersonatedBy ?? session.user.username });

  app.post('/internal/auth/reauth/passkey/options', {
    ...limit(20, '15 minutes', perUser),
    preValidation: requireSession,
  }, async (request) => {
    const who = whoOf(request.session);
    const allowCredentials = await allowList(who.id);
    if (!allowCredentials.length) throw fail(400, 'passkey_none');
    const options = await generateAuthenticationOptions({ rpID: rp().id, allowCredentials, userVerification: 'required', timeout: TIMEOUT_MS });
    return { challengeToken: await newChallenge('reauth', who.id, options.challenge), options };
  });

  app.post('/internal/auth/reauth/passkey', {
    ...limit(10, '15 minutes', perUser),
    preValidation: requireSession,
    schema: {
      body: {
        type: 'object',
        required: ['challengeToken', 'credential'],
        additionalProperties: false,
        properties: { challengeToken, credential: credentialField },
      },
    },
  }, async (request) => {
    const { session } = request;
    const who = whoOf(session);
    const challenge = await takeChallenge(request.body.challengeToken, 'reauth', who.id);
    try {
      await checkAssertion(parseCredential(request.body.credential), challenge, { userId: who.id });
    } catch (error) {
      await audit(pool, { actor: who.name, action: 'reautenticacao_recusada', ip: request.clientIp });
      throw error;
    }
    await pool.query('UPDATE sessions SET reauth_at = now() WHERE token_hash = $1', [session.tokenHash]);
    await audit(pool, { actor: who.name, action: 'reautenticacao', ip: request.clientIp });
    return { ok: true };
  });
}
