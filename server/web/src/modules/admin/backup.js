/*
 * Página Backup (só Super Admin: a API recusa os demais). Configura e acompanha o contêiner "backup" e
 * restaura o banco a partir de um backup da lista (daqui ou do cofre) ou de um arquivo enviado. A chave de
 * decriptação só passa a caminho do contêiner; a chave privada gerada aparece uma única vez.
 */
import { ApiError, message } from '../../shared/errors.js';
import { tamanho } from './routes.js';

const ROTA = '/admin/backup';
const FUSOS = [
  'America/Sao_Paulo', 'America/Bahia', 'America/Fortaleza', 'America/Recife', 'America/Belem', 'America/Manaus',
  'America/Cuiaba', 'America/Campo_Grande', 'America/Porto_Velho', 'America/Boa_Vista', 'America/Rio_Branco',
  'America/Noronha', 'UTC',
];
const TIPOS = {
  backup: ['Backup', 'fa-database'],
  teste: ['Teste do cofre', 'fa-vial-circle-check'],
  restauracao: ['Restauração', 'fa-clock-rotate-left'],
  desfazer: ['Desfazer restauração', 'fa-rotate-left'],
};
/** Nome legível de cada campo que o contêiner pode recusar. */
const CAMPOS = {
  horario: 'Horário', fuso: 'Fuso horário', travaDias: 'Dias de trava', destinatario: 'Chave pública', healthcheck: 'Aviso externo',
  'manter.diarios': 'Diários', 'manter.semanais': 'Semanais', 'manter.mensais': 'Mensais', 'destino.tipo': 'Armazenamento',
  'destino.bucket': 'Bucket', 'destino.pasta': 'Pasta', 'destino.endpoint': 'Endereço (endpoint)', 'destino.regiao': 'Região',
  'destino.chaveId': 'ID da chave', 'destino.chave': 'Chave',
};
const CAMINHO = /^(diario|semanal|mensal|antes-de-restaurar)\/obd-\d{4}-\d{2}-\d{2}(-\d{6})?\.dump\.(age|gpg)$/;

const dataHora = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '—');
const duracao = (a, b) => {
  const s = Math.max(0, Math.round((new Date(b) - new Date(a)) / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
};

/** Linha do histórico pronta para a tabela. */
function linha(h) {
  const [rotulo, icone] = TIPOS[h.tipo] ?? [h.tipo, 'fa-circle-info'];
  const detalhes = [];
  if (h.arquivo) detalhes.push(h.arquivo);
  if (h.bytes) detalhes.push(tamanho(h.bytes));
  if (h.tabelas) detalhes.push(`${h.tabelas} tabelas`);
  if (h.trava && !h.trava.ok) detalhes.push(`trava: ${h.trava.motivo}`);
  if (h.mensagem) detalhes.push(h.mensagem);
  return {
    rotulo, icone, quem: h.quem, inicio: dataHora(h.inicio), duracao: h.fim ? duracao(h.inicio, h.fim) : '—', ok: h.ok, cancelado: Boolean(h.cancelado),
    detalhe: detalhes.join(' · '), envDiferente: h.envDiferente?.length ? h.envDiferente.join(', ') : null,
  };
}

function preparar(estado) {
  const cfg = estado.config;
  const ultimoOk = estado.historico.find((h) => h.tipo === 'backup' && h.ok);
  const ultimaRest = estado.historico.find((h) => ['restauracao', 'desfazer'].includes(h.tipo));
  return {
    ...estado,
    fusos: FUSOS.includes(cfg.fuso) ? FUSOS : [cfg.fuso, ...FUSOS],
    ultimoOk: ultimoOk ? { quando: dataHora(ultimoOk.fim), bytes: tamanho(ultimoOk.bytes) } : null,
    proximaTxt: estado.proxima ? estado.proxima.split(' ').reverse().join(' de ').replace(/^(\d\d:\d\d) de (\d{4})-(\d\d)-(\d\d)$/, '$4/$3 às $1') : null,
    historico: estado.historico.map(linha),
    ultimaRestauracao: ultimaRest ? linha(ultimaRest) : null,
    locais: estado.locais.map((l) => ({ ...l, tamanho: tamanho(l.bytes), quando: dataHora(l.data) })),
    travaTxt: estado.trava ? { ...estado.trava, quando: dataHora(estado.trava.em) } : null,
    trabalho: estado.trabalho ? { ...estado.trabalho, rotulo: (TIPOS[estado.trabalho.tipo] ?? [estado.trabalho.tipo])[0], desde: dataHora(estado.trabalho.inicio) } : null,
  };
}

/** Formulário → mudança da configuração (tipos certos; segredo vazio não vai). */
export function mudancaDoFormulario(b) {
  const num = (v) => (v === undefined || v === '' ? undefined : Number(v));
  const m = {
    ativo: b.ativo === 'on' || b.ativo === 'true',
    horario: String(b.horario ?? ''),
    fuso: String(b.fuso ?? ''),
    manter: { diarios: num(b.diarios), semanais: num(b.semanais), mensais: num(b.mensais) },
    travaDias: num(b.travaDias),
    destinatario: String(b.destinatario ?? '').trim(),
    destino: {
      tipo: b.tipo === 's3' ? 's3' : 'b2',
      bucket: String(b.bucket ?? '').trim(),
      pasta: String(b.pasta ?? '').trim(),
      endpoint: String(b.endpoint ?? '').trim(),
      regiao: String(b.regiao ?? '').trim(),
      chaveId: String(b.chaveId ?? '').trim(),
    },
  };
  if (b.chave) m.destino.chave = String(b.chave).trim();
  if (b.healthcheck) m.healthcheck = String(b.healthcheck).trim();
  const apagar = [];
  if (b.apagarHealthcheck === 'on') apagar.push('healthcheck');
  if (apagar.length) m.apagar = apagar;
  for (const k of Object.keys(m.manter)) if (m.manter[k] === undefined) delete m.manter[k];
  if (m.travaDias === undefined) delete m.travaDias;
  return m;
}

export default function backupRoutes(app, { config, api, cookieName, requireAdmin, context }) {
  const ver = async (request, reply, status = 200, extra = {}) => {
    let estado = null;
    let indisponivel = null;
    try {
      estado = preparar(await api(request, 'GET', '/internal/admin/backup'));
    } catch (error) {
      if (!(error instanceof ApiError) || error.status === 401 || error.status === 403 || error.code === 'reauth_required') throw error;
      indisponivel = message(error.code);
    }
    return reply.code(status).view('modules/admin/views/backup.hbs', context(request, {
      title: 'Backup',
      pageScripts: ['/modules/admin/backup.js'],
      pageCss: ['/modules/admin/admin.css'],
      estado,
      indisponivel,
      // Configuração em seções recolhidas: abre sozinha a que falta preencher (ou todas, se a gravação deu erro)
      abrirAgenda: Boolean(extra.error),
      abrirCofre: Boolean(extra.error) || !estado?.config?.destinoPronto,
      abrirCifra: Boolean(extra.error) || !estado?.config?.destinatario,
      ...extra,
    }));
  };

  /** Ação que chama a API e volta à página com o aviso; erro conhecido aparece na própria página. */
  const acao = (fn, aviso) => async (request, reply) => {
    try {
      const r = await fn(request);
      if (r && r.view) return ver(request, reply, 200, r.view);
      return reply.redirect(`${ROTA}?ok=${aviso}`, 303);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status === 401 || error.code === 'reauth_required') throw error;
      const texto = error.code === 'backup_invalid' && CAMPOS[error.detail] ? `${message(error.code)} Campo: ${CAMPOS[error.detail]}.` : message(error.code);
      return ver(request, reply, error.status >= 500 ? 503 : error.status, { error: texto });
    }
  };

  app.get(ROTA, { preHandler: requireAdmin }, async (request, reply) => ver(request, reply));
  // As ações são formulários (POST). Aberto direto (a volta da confirmação de senha usa o endereço da página em que
  // se estava, e a resposta de uma ação fica no endereço dela), o endereço leva de volta à página, com o aviso.
  for (const a of ['config', 'chaves', 'fazer', 'testar', 'cancelar', 'trava', 'restaurar', 'desfazer', 'apagar-anterior']) {
    app.get(`${ROTA}/${a}`, { preHandler: requireAdmin }, async (request, reply) => {
      const ok = String(request.query?.ok ?? '');
      return reply.redirect(/^[a-z_]{1,40}$/.test(ok) ? `${ROTA}?ok=${ok}` : ROTA, 303);
    });
  }
  app.get(`${ROTA}/estado.json`, { preHandler: requireAdmin }, async (request) => {
    const e = preparar(await api(request, 'GET', '/internal/admin/backup'));
    return { trabalho: e.trabalho, ultimaRestauracao: e.ultimaRestauracao };
  });
  app.get(`${ROTA}/cofre.json`, { preHandler: requireAdmin }, async (request) => {
    const { arquivos } = await api(request, 'GET', '/internal/admin/backup/remote');
    return { arquivos: arquivos.map((a) => ({ caminho: a.caminho, tamanho: tamanho(a.bytes), quando: dataHora(a.data) })) };
  });

  app.post(`${ROTA}/config`, { preHandler: requireAdmin }, acao(
    (request) => api(request, 'PUT', '/internal/admin/backup/config', { body: mudancaDoFormulario(request.body ?? {}) }),
    'backup_saved',
  ));
  app.post(`${ROTA}/chaves`, { preHandler: requireAdmin }, acao(async (request) => {
    const par = await api(request, 'POST', '/internal/admin/backup/keys');
    return { view: { chaveGerada: par } };
  }));
  app.post(`${ROTA}/fazer`, { preHandler: requireAdmin }, acao((request) => api(request, 'POST', '/internal/admin/backup/run'), 'backup_started'));
  app.post(`${ROTA}/testar`, { preHandler: requireAdmin }, acao((request) => api(request, 'POST', '/internal/admin/backup/test'), 'backup_test_started'));
  app.post(`${ROTA}/cancelar`, { preHandler: requireAdmin }, acao((request) => api(request, 'POST', '/internal/admin/backup/cancel'), 'backup_cancel_requested'));
  app.post(`${ROTA}/trava`, { preHandler: requireAdmin }, acao((request) => api(request, 'POST', '/internal/admin/backup/lock'), 'backup_lock_checked'));
  app.post(`${ROTA}/restaurar`, { preHandler: requireAdmin }, acao(async (request) => {
    const [origem, ...resto] = String(request.body?.arquivo ?? '').split(':');
    const caminho = resto.join(':');
    if (!['local', 'remoto'].includes(origem) || !CAMINHO.test(caminho) || !request.body?.chave) throw new ApiError(400, 'invalid_request');
    return api(request, 'POST', '/internal/admin/backup/restore', { body: { origem, caminho, chave: String(request.body.chave).trim() } });
  }, 'restore_started'));
  app.post(`${ROTA}/desfazer`, { preHandler: requireAdmin }, acao((request) => api(request, 'POST', '/internal/admin/backup/undo'), 'restore_undo_started'));
  app.post(`${ROTA}/apagar-anterior`, { preHandler: requireAdmin }, acao((request) => api(request, 'DELETE', '/internal/admin/backup/previous'), 'previous_deleted'));

  // Arquivo enviado: o navegador manda o arquivo como corpo (application/octet-stream), com o CSRF, o nome e a
  // chave nos cabeçalhos, e o painel repassa em fluxo à API, sem guardar nada.
  app.register(async (escopo) => {
    escopo.addContentTypeParser('application/octet-stream', (request, payload, done) => {
      done(null, { _csrf: String(request.headers['x-csrf-token'] ?? ''), arquivo: payload });
    });
    escopo.post(`${ROTA}/restaurar-arquivo`, { preHandler: requireAdmin }, async (request, reply) => {
      const nome = String(request.headers['x-nome'] ?? '');
      const chave = String(request.headers['x-chave'] ?? '');
      if (!/^[A-Za-z0-9._-]{1,120}\.(age|gpg)$/.test(nome) || !chave) return reply.code(400).send({ error: 'invalid_request', message: message('invalid_request') });
      const res = await fetch(`${config.apiUrl}/internal/admin/backup/restore-upload`, {
        method: 'POST',
        headers: {
          'x-internal-key': config.internalKey,
          'x-client-ip': request.ip,
          'x-session-token': request.cookies[cookieName],
          'content-type': 'application/octet-stream',
          ...(request.headers['content-length'] ? { 'content-length': request.headers['content-length'] } : {}),
          'x-nome': nome,
          'x-chave': chave,
        },
        body: request.body.arquivo,
        duplex: 'half',
      });
      const dados = await res.json().catch(() => ({}));
      const code = dados.error ?? (res.ok ? null : 'internal_error');
      return reply.code(res.status).send(code ? { error: code, message: message(code) } : { ok: true });
    });
  });
}
