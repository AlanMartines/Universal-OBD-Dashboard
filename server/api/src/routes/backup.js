import { audit, bootstrap } from '../db.js';
import { fail } from '../errors.js';
import { REAUTH_MINUTES } from '../session.js';

const CODIGOS = {
  backup_unconfigured: 503, backup_unavailable: 503, backup_busy: 409, backup_invalid: 400, backup_not_found: 404,
  backup_destination_missing: 400, backup_too_large: 413, backup_idle: 409, backup_not_cancellable: 409,
};
const CAMINHO = { type: 'string', pattern: '^(diario|semanal|mensal|antes-de-restaurar)/obd-[0-9]{4}-[0-9]{2}-[0-9]{2}(-[0-9]{6})?\\.dump\\.(age|gpg)$' };
const TEXTO = (max) => ({ type: 'string', maxLength: max });
const INTEIRO = (min, max) => ({ type: 'integer', minimum: min, maximum: max });

/**
 * Página Backup (só Super Admin): configuração, backup e teste na hora, trava do cofre, lista do cofre,
 * restauração (da lista ou de um arquivo enviado) e desfazer. Mudar, restaurar e desfazer pedem a senha
 * confirmada há pouco e ficam na auditoria. O trabalho roda no contêiner "backup". A chave de decriptação
 * só passa por aqui a caminho dele; nunca é gravada nem registrada.
 */
const FOLGA_SENHA_MS = 3 * 60000;

export default function backupRoutes(app, { config, pool, backup, requireSuperadmin, requireRecentAuth }) {
  const repassar = async (acao) => {
    try {
      return await acao();
    } catch (error) {
      const code = CODIGOS[error.code] ? error.code : 'backup_unavailable';
      const erro = fail(CODIGOS[code], code);
      // Só o nome do campo recusado (ex.: destino.bucket), para o painel apontar qual corrigir.
      const campo = /valor inválido: ([A-Za-z.]{1,40})$/.exec(String(error.detail ?? ''))?.[1];
      if (campo && code === 'backup_invalid') erro.detail = campo;
      throw erro;
    }
  };
  const quem = (request) => request.session.impersonatedBy ?? request.session.user.username;
  const registrar = (request, action, target = null) => audit(pool, { actor: quem(request), action, target, ip: request.clientIp });
  const so = [requireSuperadmin];
  const sensivel = [requireSuperadmin, requireRecentAuth];

  // Depois de uma restauração (ou de desfazer), o banco em uso pode ser de uma versão mais velha: as migrações
  // rodam de novo (são idempotentes e têm trava). Vale para o que terminou depois que esta API subiu.
  const subiuEm = new Date().toISOString();
  const aplicadas = new Set();
  const conferirRestauracao = async (estado) => {
    const pendentes = (estado?.historico ?? []).filter((h) => ['restauracao', 'desfazer'].includes(h.tipo) && h.ok && h.fim > subiuEm && !aplicadas.has(h.fim));
    if (!pendentes.length) return;
    for (const h of pendentes) aplicadas.add(h.fim);
    try {
      await bootstrap(pool, config, app.log);
      app.log.info('Backup: banco restaurado; migrações conferidas');
    } catch (error) {
      app.log.error(`Backup: migrações depois da restauração falharam (${error.message})`);
    }
  };
  if (backup.enabled && config.backupWatch !== false) {
    const vigia = setInterval(() => backup.estado().then(conferirRestauracao).catch(() => {}), 30000);
    vigia.unref();
    app.addHook('onClose', async () => clearInterval(vigia));
  }

  // A página pede a senha antes de preencher (e não depois, quando o formulário se perderia): vale com folga de
  // alguns minutos para dar tempo de preencher.
  const senhaRecente = (request) => {
    const at = request.session?.reauthAt;
    return Boolean(at) && REAUTH_MINUTES * 60000 - (Date.now() - at.getTime()) > FOLGA_SENHA_MS;
  };

  app.get('/internal/admin/backup', { preValidation: so }, async (request) => {
    const estado = await repassar(() => backup.estado());
    await conferirRestauracao(estado);
    return { ...estado, senhaRecente: senhaRecente(request) };
  });

  app.put('/internal/admin/backup/config', {
    preValidation: sensivel,
    schema: {
      body: {
        type: 'object', additionalProperties: false,
        properties: {
          ativo: { type: 'boolean' },
          horario: TEXTO(5),
          fuso: TEXTO(64),
          manter: {
            type: 'object', additionalProperties: false,
            properties: { diarios: INTEIRO(1, 120), semanais: INTEIRO(1, 120), mensais: INTEIRO(1, 120) },
          },
          travaDias: INTEIRO(0, 3650),
          destinatario: TEXTO(80),
          healthcheck: TEXTO(300),
          destino: {
            type: 'object', additionalProperties: false,
            properties: {
              tipo: { enum: ['b2', 's3'] }, bucket: TEXTO(63), pasta: TEXTO(200), endpoint: TEXTO(200), regiao: TEXTO(40),
              chaveId: TEXTO(128), chave: TEXTO(256),
            },
          },
          apagar: { type: 'array', maxItems: 2, items: { enum: ['chave', 'healthcheck'] } },
        },
      },
    },
  }, async (request) => {
    const r = await repassar(() => backup.config(request.body, quem(request)));
    const segredos = [request.body.destino?.chave ? 'chave do cofre' : null, request.body.healthcheck ? 'aviso externo' : null,
      ...(request.body.apagar ?? []).map((a) => `apagou ${a}`)].filter(Boolean);
    await registrar(request, 'backup_configurado', segredos.length ? segredos.join(', ') : null);
    return r;
  });

  app.post('/internal/admin/backup/keys', { preValidation: sensivel }, async (request) => {
    const r = await repassar(() => backup.chaves(quem(request)));
    await registrar(request, 'backup_chaves_geradas', r.publica);
    return r;
  });

  app.post('/internal/admin/backup/run', { preValidation: so }, async (request, reply) => {
    await repassar(() => backup.fazer(quem(request)));
    await registrar(request, 'backup_pedido');
    reply.code(202);
    return { ok: true };
  });

  app.post('/internal/admin/backup/test', { preValidation: so }, async (request, reply) => {
    await repassar(() => backup.testar(quem(request)));
    reply.code(202);
    return { ok: true };
  });

  // Cancelar não muda nada guardado (o trabalho para antes de trocar o banco): basta ser Super Admin.
  app.post('/internal/admin/backup/cancel', { preValidation: so }, async (request, reply) => {
    await repassar(() => backup.cancelar(quem(request)));
    await registrar(request, 'backup_cancelado');
    reply.code(202);
    return { ok: true };
  });

  app.post('/internal/admin/backup/lock', { preValidation: so }, async (request) => repassar(() => backup.trava(quem(request))));

  app.get('/internal/admin/backup/remote', { preValidation: so }, async () => repassar(() => backup.remoto()));

  app.post('/internal/admin/backup/restore', {
    preValidation: sensivel,
    schema: {
      body: {
        type: 'object', required: ['origem', 'caminho', 'chave'], additionalProperties: false,
        properties: { origem: { enum: ['local', 'remoto'] }, caminho: CAMINHO, chave: { type: 'string', minLength: 1, maxLength: 1024 } },
      },
    },
  }, async (request, reply) => {
    const { origem, caminho, chave } = request.body;
    await registrar(request, 'restauracao_pedida', `${origem === 'remoto' ? 'cofre' : 'servidor'}: ${caminho}`);
    await repassar(() => backup.restaurar({ origem, caminho, chave }, quem(request)));
    reply.code(202);
    return { ok: true };
  });

  // O arquivo vem em fluxo (corpo application/octet-stream), sem passar inteiro pela memória.
  app.register(async (escopo) => {
    escopo.addContentTypeParser('application/octet-stream', (request, payload, done) => done(null, payload));
    escopo.post('/internal/admin/backup/restore-upload', {
      preValidation: sensivel,
      schema: {
        headers: {
          type: 'object', required: ['x-nome', 'x-chave'],
          properties: { 'x-nome': { type: 'string', pattern: '^[A-Za-z0-9._-]{1,120}\\.(age|gpg)$' }, 'x-chave': { type: 'string', minLength: 1, maxLength: 1500 } },
        },
      },
    }, async (request, reply) => {
      const nome = request.headers['x-nome'];
      const chave = Buffer.from(request.headers['x-chave'], 'base64').toString('utf8');
      if (!chave) throw fail(400, 'invalid_request');
      await registrar(request, 'restauracao_pedida', `arquivo enviado: ${nome}`);
      await repassar(() => backup.enviar({ nome, chave, stream: request.body, tamanho: Number(request.headers['content-length']) || 0 }, quem(request)));
      reply.code(202);
      return { ok: true };
    });
  });

  app.post('/internal/admin/backup/undo', { preValidation: sensivel }, async (request, reply) => {
    await registrar(request, 'restauracao_desfazer');
    await repassar(() => backup.desfazer(quem(request)));
    reply.code(202);
    return { ok: true };
  });

  app.delete('/internal/admin/backup/previous', { preValidation: sensivel }, async (request) => {
    await repassar(() => backup.apagarAnterior(quem(request)));
    await registrar(request, 'banco_anterior_apagado');
    return { ok: true };
  });
}
