import { ago, describeAgent } from './user-agent.js';
import QRCode from 'qrcode';
import { Readable } from 'node:stream';
import { ApiError, message } from '../../shared/errors.js';
import { safePath } from '../../shared/protection.js';
import { requireUuid } from '../devices/routes.js';

/**
 * Aba de Meus Dados que abre quando a página volta com erro de um formulário (o endereço do POST não tem #âncora):
 * Perfil | Avisos | Privacidade e dados | Segurança.
 */
export function abaDaConta(url, extra = {}, user = {}) {
  const path = String(url ?? '').split('?')[0];
  if (extra.mfaOpen || extra.mfaSwapOpen || user?.mfaSetupRequired) return 'seguranca';
  if (/^\/meus-dados\/(avisos-do-carro|areas-de-aviso|horario-de-aviso)/.test(path)) return 'avisos';
  if (/^\/meus-dados\/(zona-de-privacidade|baixar|excluir)/.test(path)) return 'privacidade';
  if (/^\/meus-dados\/(2fa|passkeys|sessoes)/.test(path)) return 'seguranca';
  return 'perfil';
}

export default function accountRoutes(app, {
  api, apiBinary, config, cookieName, cookieOptions, clearSession, requireUser, context, pwnedPassword,
}) {
  // Desafio da passkey: cookie curto, só das rotas da cerimônia (a API confere e gasta)
  const PASSKEY_COOKIE = 'obd_passkey';
  const passkeyCookie = (path) => ({ path, httpOnly: true, secure: config.cookieSecure, sameSite: 'strict', maxAge: 300 });

  /** Opções da cerimônia em JSON para o passkey.js: { options }, { reauth: url } ou { error: texto }. */
  async function passkeyOptions(request, reply, apiPath, cookiePath, volta) {
    try {
      const { challengeToken, options } = await api(request, 'POST', apiPath);
      reply.setCookie(PASSKEY_COOKIE, challengeToken, passkeyCookie(cookiePath));
      return { options };
    } catch (error) {
      if (error instanceof ApiError && error.code === 'reauth_required') return { reauth: `/confirmar-senha?volta=${encodeURIComponent(volta)}` };
      if (!(error instanceof ApiError) || error.status >= 500 || error.status === 401) throw error;
      return reply.code(error.status).send({ error: message(error.status === 429 ? 'too_many_requests' : error.code) });
    }
  }
  const takePasskeyChallenge = (request, reply, cookiePath) => {
    const token = request.cookies[PASSKEY_COOKIE];
    reply.clearCookie(PASSKEY_COOKIE, passkeyCookie(cookiePath));
    return token;
  };

  const passwordView = (request, reply, status = 200, error = null) => reply.code(status).view('modules/account/views/password.hbs', context(request, {
    title: 'Trocar senha',
    error,
    required: request.user.mustChangePassword,
  }));

  // Endereço antigo (/conta): favoritos e links de e-mail já enviados continuam funcionando.
  const legacy = async (request, reply) => reply.redirect(request.url.replace(/^\/conta/, '/meus-dados'), 301);
  app.get('/conta', legacy);
  app.get('/conta/*', legacy);

  app.get('/meus-dados/senha', { preHandler: requireUser }, async (request, reply) => passwordView(request, reply));

  app.post('/meus-dados/senha', { preHandler: requireUser }, async (request, reply) => {
    const { currentPassword, newPassword, confirm } = request.body ?? {};
    if (newPassword !== confirm) return passwordView(request, reply, 400, message('password_mismatch'));
    if (await pwnedPassword(newPassword)) return passwordView(request, reply, 400, message('password_pwned'));
    try {
      await api(request, 'POST', '/internal/auth/password', {
        body: { currentPassword: String(currentPassword ?? ''), newPassword: String(newPassword ?? '') },
      });
      return reply.redirect('/painel?ok=password_saved', 303);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status >= 500) throw error;
      return passwordView(request, reply, error.status, message(error.code));
    }
  });

  const accountView = async (request, reply, status = 200, extra = {}) => {
    const account = await api(request, 'GET', '/internal/account');
    // Passkeys: só da própria pessoa (não no modo suporte nem com a senha ou o 2FA pendentes)
    const passkeys = await api(request, 'GET', '/internal/account/passkeys').catch((error) => {
      if (error instanceof ApiError && error.status === 403) return null;
      throw error;
    });
    // Poucos códigos de recuperação: o card avisa para gerar novos.
    account.recoveryLow = Boolean(account.mfaEnabled) && Number(account.recoveryLeft) <= 3;
    account.privacyZonesFull = (account.privacyZones ?? []).length >= 3;
    account.alertAreasFull = (account.alertAreas ?? []).length >= 5;
    const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    account.alertQuietText = account.alertQuiet ? { from: hm(account.alertQuiet.from), to: hm(account.alertQuiet.to) } : null;
    // Sessões ativas na aba Segurança (a página /meus-dados/sessoes continua existindo)
    const sessions = await api(request, 'GET', '/internal/account/sessions')
      .then((r) => (r.sessions ?? []).map((sess) => ({ ...sess, device: describeAgent(sess.user_agent), activeAgo: ago(sess.last_seen_at) })))
      .catch((error) => { if (error instanceof ApiError && error.status < 500) return null; throw error; });
    return reply.code(status).view('modules/account/views/account.hbs', context(request, {
      title: 'Meus Dados', account, passkeys, sessions, hasOthers: (sessions ?? []).some((x) => !x.current), sessoesVolta: 'conta',
      abaInicial: abaDaConta(request.url, extra, request.user), pageCss: ['/modules/account/account.css'], pageScripts: ['/static/js/tabs.js', '/modules/account/account.js', '/static/js/passkey.js'], ...extra,
    }));
  };
  const clientError = (error) => error instanceof ApiError && error.status < 500 && error.status !== 401
    && !['password_change_required', 'mfa_setup_required', 'reauth_required'].includes(error.code);

  const REDIRECT_ERRORS = ['image_too_large'];

  app.get('/meus-dados', { preHandler: requireUser }, async (request, reply) => accountView(request, reply, 200, {
    error: REDIRECT_ERRORS.includes(request.query.erro) ? message(request.query.erro) : undefined,
  }));

  app.post('/meus-dados/perfil', { preHandler: requireUser }, async (request, reply) => {
    try {
      await api(request, 'POST', '/internal/account/profile', { body: { displayName: String(request.body?.displayName ?? '') } });
      return reply.redirect('/meus-dados?ok=profile_saved', 303);
    } catch (error) {
      if (!clientError(error)) throw error;
      return accountView(request, reply, error.status, { error: message(error.code) });
    }
  });

  app.post('/meus-dados/avisos-do-carro', { preHandler: requireUser }, async (request, reply) => {
    const raw = request.body?.on;
    const on = (Array.isArray(raw) ? raw : raw == null ? [] : [raw]).map(String);
    try {
      await api(request, 'POST', '/internal/account/vehicle-alerts', { body: { on: [...new Set(on)] } });
      return reply.redirect('/meus-dados?ok=vehicle_alerts_saved#avisos-carro', 303);
    } catch (error) {
      if (!clientError(error)) throw error;
      return accountView(request, reply, error.status, { error: message(error.code) });
    }
  });

  // ---------- Zona de privacidade ----------

  /** "-10.12345, -20.12345" (como o Google Maps e outros copiam) → { lat, lon }, ou null. */
  const parseCenter = (text) => {
    // Tamanho limitado e espaços das pontas tirados antes: a expressão fica linear (sem \s* dos dois lados de um \s)
    const t = String(text ?? '').slice(0, 64).trim();
    const m = /^(-?\d{1,3}(?:\.\d+)?)(?:\s*[,;]\s*|\s+)(-?\d{1,3}(?:\.\d+)?)$/.exec(t);
    if (!m) return null;
    const lat = Number(m[1]);
    const lon = Number(m[2]);
    return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
  };
  const zoneBack = '/meus-dados?ok=privacy_zones_saved#zona-privacidade';
  const zoneError = (request, reply, error) => {
    if (!clientError(error)) throw error;
    return accountView(request, reply, error.status, { error: message(error.code) });
  };

  app.post('/meus-dados/zona-de-privacidade', { preHandler: requireUser }, async (request, reply) => {
    const center = parseCenter(request.body?.center);
    if (!center) return accountView(request, reply, 400, { error: message('privacy_center_invalid') });
    try {
      const { privacyZones } = await api(request, 'GET', '/internal/account');
      if (privacyZones.length >= 3) return accountView(request, reply, 400, { error: message('privacy_zone_limit') });
      const zone = { name: String(request.body?.name ?? '').trim() || 'Zona', ...center, radiusM: Number(request.body?.radiusM) };
      await api(request, 'POST', '/internal/account/privacy-zones', { body: { zones: [...privacyZones, zone] } });
      return reply.redirect(zoneBack, 303);
    } catch (error) {
      return zoneError(request, reply, error);
    }
  });

  app.post('/meus-dados/zona-de-privacidade/:indice/remover', { preHandler: requireUser }, async (request, reply) => {
    const index = Number(request.params.indice);
    try {
      const { privacyZones } = await api(request, 'GET', '/internal/account');
      if (!Number.isInteger(index) || !privacyZones[index]) throw new ApiError(404, 'not_found');
      await api(request, 'POST', '/internal/account/privacy-zones', { body: { zones: privacyZones.filter((_, i) => i !== index) } });
      return reply.redirect(zoneBack, 303);
    } catch (error) {
      return zoneError(request, reply, error);
    }
  });

  // ---------- Avisos por local e horário ----------

  const areaBack = '/meus-dados?ok=alert_areas_saved#areas-aviso';
  app.post('/meus-dados/areas-de-aviso', { preHandler: requireUser }, async (request, reply) => {
    const center = parseCenter(request.body?.center);
    if (!center) return accountView(request, reply, 400, { error: message('privacy_center_invalid') });
    try {
      const { alertAreas } = await api(request, 'GET', '/internal/account');
      if (alertAreas.length >= 5) return accountView(request, reply, 400, { error: message('alert_area_limit') });
      const area = { name: String(request.body?.name ?? '').trim() || 'Área', ...center, radiusM: Number(request.body?.radiusM) };
      await api(request, 'POST', '/internal/account/alert-areas', { body: { areas: [...alertAreas, area] } });
      return reply.redirect(areaBack, 303);
    } catch (error) {
      return zoneError(request, reply, error);
    }
  });

  app.post('/meus-dados/areas-de-aviso/:indice/remover', { preHandler: requireUser }, async (request, reply) => {
    const index = Number(request.params.indice);
    try {
      const { alertAreas } = await api(request, 'GET', '/internal/account');
      if (!Number.isInteger(index) || !alertAreas[index]) throw new ApiError(404, 'not_found');
      await api(request, 'POST', '/internal/account/alert-areas', { body: { areas: alertAreas.filter((_, i) => i !== index) } });
      return reply.redirect(areaBack, 303);
    } catch (error) {
      return zoneError(request, reply, error);
    }
  });

  /** "22:30" → 1350 (minutos do dia), ou null. */
  const parseTime = (text) => {
    const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(text ?? '').trim());
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  app.post('/meus-dados/horario-de-aviso', { preHandler: requireUser }, async (request, reply) => {
    const off = request.body?.off === '1';
    const from = parseTime(request.body?.from);
    const to = parseTime(request.body?.to);
    if (!off && (from === null || to === null || from === to)) return accountView(request, reply, 400, { error: message('quiet_invalid') });
    try {
      await api(request, 'POST', '/internal/account/alert-quiet', { body: { quiet: off ? null : { from, to } } });
      return reply.redirect('/meus-dados?ok=alert_quiet_saved#areas-aviso', 303);
    } catch (error) {
      return zoneError(request, reply, error);
    }
  });

  // Da página da viagem: o centro é o ponto de início dela (a API confere que o veículo é da pessoa)
  app.post('/meus-dados/zona-de-privacidade/viagem', { preHandler: requireUser }, async (request, reply) => {
    const tripId = String(request.body?.tripId ?? '');
    if (!/^[0-9]{1,15}$/.test(tripId)) throw new ApiError(404, 'not_found');
    try {
      await api(request, 'POST', '/internal/account/privacy-zones/from-trip', {
        body: {
          deviceId: requireUuid({ params: { id: request.body?.deviceId } }),
          tripId,
          name: String(request.body?.name ?? '').trim() || 'Início da viagem',
          radiusM: Number(request.body?.radiusM),
        },
      });
      return reply.redirect(zoneBack, 303);
    } catch (error) {
      return zoneError(request, reply, error);
    }
  });

  // ---------- Baixar meus dados ----------

  // O arquivo passa direto da API para o navegador, sem juntar tudo na memória.
  app.post('/meus-dados/baixar', { preHandler: requireUser }, async (request, reply) => {
    const abort = new AbortController();
    reply.raw.once('close', () => abort.abort());
    const upstream = await fetch(`${config.apiUrl}/internal/account/export`, {
      headers: {
        'x-internal-key': config.internalKey,
        'x-client-ip': request.ip,
        'x-session-token': request.cookies[cookieName],
      },
      signal: abort.signal,
    });
    if (!upstream.ok) {
      const data = await upstream.json().catch(() => ({}));
      const error = new ApiError(upstream.status, upstream.status === 429 && data.error !== 'export_limit' ? 'too_many_requests' : data.error ?? 'internal_error');
      if (!clientError(error)) throw error;
      return accountView(request, reply, error.status, { error: message(error.code) });
    }
    const name = /^attachment; filename="[A-Za-z0-9._-]+"$/.test(upstream.headers.get('content-disposition') ?? '')
      ? upstream.headers.get('content-disposition') : 'attachment; filename="meus-dados.json.gz"';
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'application/gzip',
      'Content-Disposition': name,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    const stream = Readable.fromWeb(upstream.body);
    stream.on('error', () => reply.raw.destroy());
    stream.pipe(reply.raw);
  });

  app.post('/meus-dados/email', { preHandler: requireUser }, async (request, reply) => {
    const { newEmail, confirmEmail, currentPassword } = request.body ?? {};
    if (String(newEmail ?? '').trim().toLowerCase() !== String(confirmEmail ?? '').trim().toLowerCase()) {
      return accountView(request, reply, 400, { error: message('email_mismatch') });
    }
    try {
      await api(request, 'POST', '/internal/account/email', {
        body: { newEmail: String(newEmail ?? ''), currentPassword: String(currentPassword ?? '') },
      });
      return reply.redirect('/meus-dados?ok=email_sent', 303);
    } catch (error) {
      if (!clientError(error) && error.code !== 'mail_unavailable') throw error;
      return accountView(request, reply, error.status, { error: message(error.code) });
    }
  });

  // Abrir o link não altera nada: leitores de e-mail costumam abrir links sozinhos.
  app.get('/meus-dados/email/confirmar', { logLevel: 'warn' }, async (request, reply) => {
    const token = String(request.query.token ?? '');
    return reply.view('modules/account/views/confirm-email.hbs', {
      title: 'Confirmar e-mail',
      token,
      error: token ? null : message('email_link_invalid'),
    });
  });

  app.post('/meus-dados/email/confirmar', { logLevel: 'warn' }, async (request, reply) => {
    try {
      await api(request, 'POST', '/internal/account/email/confirm', { body: { token: String(request.body?.token ?? '') } });
      return reply.view('modules/account/views/confirm-email.hbs', { title: 'E-mail confirmado', confirmed: true });
    } catch (error) {
      if (!(error instanceof ApiError) || error.status >= 500) throw error;
      const code = error.status === 429 ? 'too_many_requests' : 'email_link_invalid';
      return reply.code(error.status).view('modules/account/views/confirm-email.hbs', { title: 'Confirmar e-mail', error: message(code) });
    }
  });

  // ---------- Confirmar a senha (ações críticas) ----------

  const reauthView = (request, reply, status = 200, error = null) => reply.code(status).view('modules/account/views/reauth.hbs', context(request, {
    title: 'Confirme sua senha', volta: safePath(request.query?.volta ?? request.body?.volta), error, pageScripts: ['/static/js/passkey.js'],
  }));
  app.get('/confirmar-senha', { preHandler: requireUser }, async (request, reply) => reauthView(request, reply));
  app.post('/confirmar-senha', { preHandler: requireUser }, async (request, reply) => {
    try {
      await api(request, 'POST', '/internal/auth/reauth', {
        body: { password: String(request.body?.password ?? ''), ...(request.body?.code ? { code: String(request.body.code).trim() } : {}) },
      });
      const volta = safePath(request.body?.volta);
      return reply.redirect(`${volta}${volta.includes('?') ? '&' : '?'}ok=reauth_ok`, 303);
    } catch (error) {
      if (!clientError(error)) throw error;
      return reauthView(request, reply, error.status, message(error.code === 'invalid_request' ? 'reauth_failed' : error.code));
    }
  });

  // Confirmar com a passkey, no lugar da senha e do código
  app.post('/confirmar-senha/passkey/opcoes', { preHandler: requireUser }, async (request, reply) => passkeyOptions(
    request, reply, '/internal/auth/reauth/passkey/options', '/confirmar-senha/passkey', '/painel',
  ));
  app.post('/confirmar-senha/passkey', { preHandler: requireUser }, async (request, reply) => {
    const challengeToken = takePasskeyChallenge(request, reply, '/confirmar-senha/passkey');
    if (!challengeToken) return reauthView(request, reply, 400, message('passkey_expired'));
    try {
      await api(request, 'POST', '/internal/auth/reauth/passkey', { body: { challengeToken, credential: String(request.body?.credential ?? '') } });
      const volta = safePath(request.body?.volta);
      return reply.redirect(`${volta}${volta.includes('?') ? '&' : '?'}ok=reauth_ok`, 303);
    } catch (error) {
      if (!clientError(error)) throw error;
      return reauthView(request, reply, error.status, message(error.code === 'invalid_request' ? 'passkey_failed' : error.code));
    }
  });

  // ---------- Passkeys (Meus Dados) ----------

  app.post('/meus-dados/passkeys/opcoes', { preHandler: requireUser }, async (request, reply) => passkeyOptions(
    request, reply, '/internal/account/passkeys/options', '/meus-dados/passkeys', '/meus-dados',
  ));
  app.post('/meus-dados/passkeys', { preHandler: requireUser }, async (request, reply) => {
    const challengeToken = takePasskeyChallenge(request, reply, '/meus-dados/passkeys');
    if (!challengeToken) return accountView(request, reply, 400, { error: message('passkey_expired') });
    try {
      await api(request, 'POST', '/internal/account/passkeys', {
        body: { challengeToken, name: String(request.body?.name ?? '').slice(0, 60), credential: String(request.body?.credential ?? '') },
      });
      return reply.redirect('/meus-dados?ok=passkey_added#passkeys', 303);
    } catch (error) {
      if (!clientError(error)) throw error;
      return accountView(request, reply, error.status, { error: message(error.code === 'invalid_request' ? 'passkey_failed' : error.code) });
    }
  });
  app.post('/meus-dados/passkeys/:id/remover', { preHandler: requireUser }, async (request, reply) => {
    await api(request, 'POST', `/internal/account/passkeys/${requireUuid(request)}/remove`);
    return reply.redirect('/meus-dados?ok=passkey_removed#passkeys', 303);
  });

  // ---------- Dois fatores ----------

  const setupView = async (request, reply, status = 200, error = null) => {
    const { secret, uri, replacing } = await api(request, 'GET', '/internal/account/mfa/pending');
    return reply.code(status).view('modules/account/views/mfa-setup.hbs', context(request, {
      title: replacing ? 'Trocar o aplicativo autenticador' : 'Verificação em duas etapas',
      replacing, secret, qr: await QRCode.toDataURL(uri, { width: 220, margin: 1 }), error, pageCss: ['/modules/account/account.css'],
    }));
  };

  app.get('/meus-dados/2fa', { preHandler: requireUser }, async (request, reply) => setupView(request, reply));

  app.post('/meus-dados/2fa/iniciar', { preHandler: requireUser }, async (request, reply) => {
    try {
      await api(request, 'POST', '/internal/account/mfa/setup', { body: { currentPassword: String(request.body?.currentPassword ?? '') } });
      return reply.redirect('/meus-dados/2fa', 303);
    } catch (error) {
      if (!clientError(error)) throw error;
      return accountView(request, reply, error.status, { error: message(error.code), mfaOpen: true });
    }
  });

  // Celular novo: confirma a senha e um código do aplicativo atual (ou de recuperação) e mostra o QR novo.
  app.post('/meus-dados/2fa/trocar', { preHandler: requireUser }, async (request, reply) => {
    try {
      await api(request, 'POST', '/internal/account/mfa/replace', {
        body: { currentPassword: String(request.body?.currentPassword ?? ''), code: String(request.body?.code ?? '').trim() },
      });
      return reply.redirect('/meus-dados/2fa', 303);
    } catch (error) {
      if (!clientError(error)) throw error;
      return accountView(request, reply, error.status, { error: message(error.code === 'invalid_request' ? 'mfa_code_invalid' : error.code), mfaSwapOpen: true });
    }
  });

  app.post('/meus-dados/2fa/ativar', { preHandler: requireUser }, async (request, reply) => {
    try {
      const { recoveryCodes } = await api(request, 'POST', '/internal/account/mfa/enable', { body: { code: String(request.body?.code ?? '').trim() } });
      return reply.view('modules/account/views/mfa-codes.hbs', context(request, { title: 'Códigos de recuperação', codes: recoveryCodes, pageCss: ['/modules/account/account.css'] }));
    } catch (error) {
      if (!clientError(error)) throw error;
      return setupView(request, reply, error.status, message(error.code === 'invalid_request' ? 'mfa_code_invalid' : error.code));
    }
  });

  app.post('/meus-dados/2fa/desativar', { preHandler: requireUser }, async (request, reply) => {
    try {
      await api(request, 'POST', '/internal/account/mfa/disable', {
        body: { currentPassword: String(request.body?.currentPassword ?? ''), code: String(request.body?.code ?? '').trim() },
      });
      return reply.redirect('/meus-dados?ok=mfa_disabled', 303);
    } catch (error) {
      if (!clientError(error)) throw error;
      return accountView(request, reply, error.status, { error: message(error.code === 'invalid_request' ? 'mfa_code_invalid' : error.code), mfaOpen: true });
    }
  });

  // ---------- Sessões ativas ----------

  app.get('/meus-dados/sessoes', { preHandler: requireUser }, async (request, reply) => {
    const { sessions } = await api(request, 'GET', '/internal/account/sessions');
    const shown = sessions.map((sess) => ({ ...sess, device: describeAgent(sess.user_agent), activeAgo: ago(sess.last_seen_at) }));
    return reply.view('modules/account/views/sessions.hbs', context(request, { title: 'Sessões ativas', sessions: shown, hasOthers: shown.some((x) => !x.current), pageCss: ['/modules/account/account.css'] }));
  });

  app.post('/meus-dados/sessoes/encerrar-outras', { preHandler: requireUser }, async (request, reply) => {
    await api(request, 'POST', '/internal/account/sessions/revoke-others');
    if (request.body?.volta === 'conta') return reply.redirect('/meus-dados?ok=sessions_revoked#sessoes', 303);
    return reply.redirect('/meus-dados/sessoes?ok=sessions_revoked', 303);
  });

  app.post('/meus-dados/sessoes/:id/encerrar', { preHandler: requireUser }, async (request, reply) => {
    await api(request, 'POST', `/internal/account/sessions/${requireUuid(request)}/revoke`);
    if (request.body?.volta === 'conta') return reply.redirect('/meus-dados?ok=session_revoked#sessoes', 303);
    return reply.redirect('/meus-dados/sessoes?ok=session_revoked', 303);
  });

  // ---------- Fim da personificação ----------

  app.post('/meus-dados/personificacao/sair', { preHandler: requireUser }, async (request, reply) => {
    const { token } = await api(request, 'POST', '/internal/auth/impersonate/stop');
    reply.setCookie(cookieName, token, cookieOptions);
    return reply.redirect('/admin', 303);
  });

  app.get('/meus-dados/foto', { preHandler: requireUser }, async (request, reply) => {
    const image = await apiBinary(request, '/internal/account/avatar');
    reply.header('Cache-Control', 'private, max-age=86400');
    return reply.type('image/webp').send(image);
  });

  app.post('/meus-dados/foto', { preHandler: requireUser, bodyLimit: 6 * 1024 * 1024 }, async (request, reply) => {
    const file = request.body?.avatar;
    if (!Buffer.isBuffer(file) || !file.length) {
      return accountView(request, reply, 400, { error: message('image_invalid') });
    }
    try {
      await api(request, 'POST', '/internal/account/avatar', { body: { imageBase64: file.toString('base64') } });
      return reply.redirect('/meus-dados?ok=photo_saved', 303);
    } catch (error) {
      if (!clientError(error)) throw error;
      return accountView(request, reply, error.status, { error: message(error.code) });
    }
  });

  app.post('/meus-dados/foto/remover', { preHandler: requireUser }, async (request, reply) => {
    await api(request, 'POST', '/internal/account/avatar/delete');
    return reply.redirect('/meus-dados?ok=photo_removed', 303);
  });

  app.post('/meus-dados/excluir', { preHandler: requireUser }, async (request, reply) => {
    try {
      await api(request, 'POST', '/internal/account/delete', { body: { password: String(request.body?.password ?? '') } });
      clearSession(reply);
      return reply.redirect('/login', 303);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status >= 500 || error.status === 401) throw error;
      return accountView(request, reply, error.status, { error: message(error.code) });
    }
  });
}
