/*
 * API interna do contêiner "backup": só a API do painel fala com ela, pela rede interna "cofre" do Compose
 * (sem porta publicada), e toda rota menos /saude pede o BACKUP_API_KEY. Sem acesso ao Docker.
 *
 *   GET    /saude                     vivo?
 *   GET    /estado                    configuração (sem segredos), trabalho, histórico, arquivos daqui, agenda
 *   PUT    /config                    muda a configuração (segredo vazio mantém o atual)
 *   POST   /chaves                    gera um par de chaves age: guarda a pública e devolve a privada UMA vez
 *   POST   /backups                   faz um backup agora
 *   POST   /trabalho/cancelar         encerra o trabalho em andamento (menos na troca do banco)
 *   POST   /teste                     testa o cofre agora (baixa o dump mais novo e compara)
 *   POST   /trava                     confere a trava do cofre agora
 *   GET    /remoto                    lista os backups do cofre
 *   POST   /restauracoes              { origem: 'local'|'remoto', caminho, chave } → restaura
 *   POST   /restauracoes/envio        corpo = o arquivo; cabeçalhos x-nome, x-chave (base64)
 *   POST   /restauracoes/desfazer     o banco anterior volta
 *   DELETE /anterior                  apaga o banco anterior guardado
 *
 * O cabeçalho x-quem (o usuário do painel) vai para a auditoria e para o histórico.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { PASTA, fazerBackup, listarLocais, testarCofre } from './backup.js';
import { avisarSuperAdmins, ping } from './avisos.js';
import { conferirTrava, listar } from './cofre.js';
import { aplicarMudanca, carregar, destinoPronto, publico, salvar } from './config.js';
import { cancelar, carregarEstado, executar, marcar, ocupado } from './estado.js';
import { pararTodos, rodar } from './processos.js';
import { DUMP, ENVIO, devido, local, proxima } from './regras.js';
import { apagarAnterior, desfazer, haAnterior, restaurar } from './restaurar.js';

// Tudo o que este serviço grava (e os programas que ele chama) nasce só para o dono: 0600 e 0700.
process.umask(0o077);

const PORTA = Number(process.env.BACKUP_PORT || 28474);
const TOKEN = process.env.BACKUP_API_KEY || '';
const MAX_ENVIO = 8 * 1024 ** 3;

function responder(res, status, corpo) {
  const texto = JSON.stringify(corpo);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(texto) });
  res.end(texto);
}

function autorizado(req) {
  if (TOKEN.length < 32) return false;
  const veio = Buffer.from(String(req.headers.authorization ?? ''));
  const certo = Buffer.from(`Bearer ${TOKEN}`);
  return veio.length === certo.length && timingSafeEqual(veio, certo);
}

function lerCorpo(req, max = 16384) {
  return new Promise((resolve, reject) => {
    let dados = '';
    req.on('data', (pedaco) => {
      dados += pedaco;
      if (dados.length > max) { reject(Object.assign(new Error('corpo grande demais'), { status: 413 })); req.destroy(); }
    });
    req.on('end', () => {
      try { resolve(dados ? JSON.parse(dados) : {}); } catch { reject(Object.assign(new Error('JSON inválido'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

const quem = (req) => String(req.headers['x-quem'] ?? '').slice(0, 64) || null;

/** Faz o backup e trata os avisos (e-mail na falha e na trava fora do pedido; ping externo). */
async function backupComAvisos(origem, usuario) {
  const cfg = await carregar();
  await ping(cfg, 'start');
  const r = await executar('backup', usuario ?? origem, (fase) => fazerBackup(cfg, fase));
  await ping(cfg, r.ok && r.trava?.ok !== false ? '0' : '1');
  if (!r.ok && !r.cancelado) {
    await avisarSuperAdmins('Falha no backup do banco', `O backup do banco do painel falhou: ${r.mensagem}\n\nVeja a página Backup do painel.`);
  } else if (r.trava && !r.trava.ok) {
    await avisarSuperAdmins('Cofre do backup sem a trava pedida', `O backup foi enviado, mas o cofre não está protegido como pedido: ${r.trava.motivo}.\n\nSem a trava, quem tiver a chave do armazenamento consegue apagar os backups. Veja a página Backup do painel.`);
  }
  if (r.trava) await marcar({ trava: r.trava });
  return r;
}

async function testeComAvisos(usuario) {
  const cfg = await carregar();
  const r = await executar('teste', usuario ?? 'agenda', (fase) => testarCofre(cfg, fase));
  if (!r.ok && !r.cancelado) await avisarSuperAdmins('Falha no teste do backup', `O teste mensal do backup falhou: ${r.mensagem}\n\nVeja a página Backup do painel.`);
  return r;
}

/** Roda em segundo plano: o painel acompanha pelo /estado. */
function emFundo(promessa) {
  promessa.catch((e) => console.error(`backup: ${e.message}`));
}

async function estado() {
  const cfg = await carregar();
  const est = await carregarEstado();
  const agora = new Date();
  return {
    config: publico(cfg),
    trabalho: ocupado(),
    historico: est.historico.slice(0, 30),
    trava: est.trava ?? null,
    proxima: proxima(agora, cfg, est.ultimoDia),
    ultimoTeste: est.ultimoTeste ?? null,
    locais: await listarLocais(),
    anterior: await haAnterior(),
    agora: local(agora, cfg.fuso),
  };
}

async function rotear(req, res) {
  const url = new URL(req.url, 'http://backup');
  const caminho = url.pathname;
  if (req.method === 'GET' && caminho === '/saude') return responder(res, 200, { ok: true });
  if (!autorizado(req)) return responder(res, 401, { error: 'unauthorized' });

  if (req.method === 'GET' && caminho === '/estado') return responder(res, 200, await estado());
  if (req.method === 'PUT' && caminho === '/config') {
    const novo = aplicarMudanca(await carregar(), await lerCorpo(req));
    await salvar(novo);
    return responder(res, 200, { config: publico(novo) });
  }
  if (req.method === 'POST' && caminho === '/chaves') {
    const { out } = await rodar('age-keygen', [], { env: { PATH: process.env.PATH } });
    const privada = /^AGE-SECRET-KEY-1\S+$/m.exec(out)?.[0];
    const publica = /public key: (age1\S+)/.exec(out)?.[1];
    if (!privada || !publica) throw new Error('age-keygen não gerou a chave');
    const cfg = aplicarMudanca(await carregar(), { destinatario: publica });
    await salvar(cfg);
    return responder(res, 200, { publica, privada });
  }
  if (req.method === 'POST' && caminho === '/backups') {
    if (ocupado()) return responder(res, 409, { error: 'busy' });
    emFundo(backupComAvisos('painel', quem(req)));
    return responder(res, 202, { ok: true });
  }
  if (req.method === 'POST' && caminho === '/trabalho/cancelar') {
    const r = cancelar(quem(req), pararTodos);
    if (!r.ok) return responder(res, 409, { error: r.motivo === 'idle' ? 'backup_idle' : 'backup_not_cancellable' });
    return responder(res, 202, { ok: true });
  }
  if (req.method === 'POST' && caminho === '/teste') {
    if (ocupado()) return responder(res, 409, { error: 'busy' });
    if (!destinoPronto(await carregar())) return responder(res, 400, { error: 'destination_missing' });
    emFundo(testeComAvisos(quem(req)));
    return responder(res, 202, { ok: true });
  }
  if (req.method === 'POST' && caminho === '/trava') {
    const cfg = await carregar();
    if (!destinoPronto(cfg)) return responder(res, 400, { error: 'destination_missing' });
    const trava = await conferirTrava(cfg);
    await marcar({ trava });
    return responder(res, 200, { trava });
  }
  if (req.method === 'GET' && caminho === '/remoto') {
    const cfg = await carregar();
    if (!destinoPronto(cfg)) return responder(res, 400, { error: 'destination_missing' });
    const arquivos = (await listar(cfg)).filter((f) => DUMP.test(f.caminho)).sort((a, b) => b.caminho.localeCompare(a.caminho));
    return responder(res, 200, { arquivos });
  }
  if (req.method === 'POST' && caminho === '/restauracoes') {
    const { origem, caminho: arq, chave } = await lerCorpo(req);
    if (!['local', 'remoto'].includes(origem) || !DUMP.test(String(arq ?? ''))) return responder(res, 400, { error: 'invalid_request' });
    if (ocupado()) return responder(res, 409, { error: 'busy' });
    const cfg = await carregar();
    if (origem === 'remoto' && !destinoPronto(cfg)) return responder(res, 400, { error: 'destination_missing' });
    emFundo(executar('restauracao', quem(req), (fase) => restaurar(cfg, fase, { origem, caminho: arq, chave, quem: quem(req) })));
    return responder(res, 202, { ok: true });
  }
  if (req.method === 'POST' && caminho === '/restauracoes/envio') {
    const nome = String(req.headers['x-nome'] ?? '');
    const chave = Buffer.from(String(req.headers['x-chave'] ?? ''), 'base64').toString('utf8');
    if (!ENVIO.test(nome) || !chave) return responder(res, 400, { error: 'invalid_request' });
    if (Number(req.headers['content-length'] || 0) > MAX_ENVIO) return responder(res, 413, { error: 'too_large' });
    if (ocupado()) return responder(res, 409, { error: 'busy' });
    await mkdir(join(PASTA, '.envio'), { recursive: true, mode: 0o700 });
    const arquivo = join(PASTA, '.envio', `${randomBytes(8).toString('hex')}-${nome}`);
    let recebidos = 0;
    req.on('data', (c) => {
      recebidos += c.length;
      if (recebidos > MAX_ENVIO) req.destroy(new Error('arquivo grande demais'));
    });
    try {
      await pipeline(req, createWriteStream(arquivo, { mode: 0o600 }));
    } catch (e) {
      await rm(arquivo, { force: true });
      throw Object.assign(e, { status: 400 });
    }
    const cfg = await carregar();
    emFundo(executar('restauracao', quem(req), (fase) => restaurar(cfg, fase, { origem: 'envio', arquivo, chave, quem: quem(req) })));
    return responder(res, 202, { ok: true });
  }
  if (req.method === 'POST' && caminho === '/restauracoes/desfazer') {
    if (ocupado()) return responder(res, 409, { error: 'busy' });
    emFundo(executar('desfazer', quem(req), (fase) => desfazer(fase, quem(req))));
    return responder(res, 202, { ok: true });
  }
  if (req.method === 'DELETE' && caminho === '/anterior') {
    if (ocupado()) return responder(res, 409, { error: 'busy' });
    await apagarAnterior(quem(req));
    return responder(res, 200, { ok: true });
  }
  return responder(res, 404, { error: 'not_found' });
}

/**
 * Agenda: a cada minuto, se passou do horário e o backup de hoje não rodou, roda. No dia 2, depois do
 * backup, o teste do cofre (uma vez por mês).
 */
async function agenda() {
  if (ocupado()) return;
  const cfg = await carregar();
  const est = await carregarEstado();
  const agora = new Date();
  if (!devido(agora, cfg, est.ultimoDia)) return;
  const hoje = local(agora, cfg.fuso);
  await marcar({ ultimoDia: hoje.data });
  const r = await backupComAvisos('agenda');
  const mes = hoje.data.slice(0, 7);
  if (r.ok && hoje.dia >= 2 && est.ultimoTeste?.mes !== mes) {
    const t = await testeComAvisos();
    await marcar({ ultimoTeste: { mes, ok: t.ok, em: t.fim } });
  }
}

if (TOKEN.length < 32) console.error('backup: BACKUP_API_KEY ausente ou curta (mínimo 32 caracteres); o painel não vai conseguir falar com este serviço');
// Sobras de um envio interrompido (o arquivo enviado e os baixados para restaurar).
await rm(join(PASTA, '.envio'), { recursive: true, force: true }).catch(() => {});
// Pastas de trabalho de um backup interrompido (o contêiner parou no meio): nada nelas vale.
for (const nome of await readdir(PASTA).catch(() => [])) {
  if (nome.startsWith('.tmp.')) await rm(join(PASTA, nome), { recursive: true, force: true }).catch(() => {});
}
setInterval(() => agenda().catch((e) => console.error(`backup: agenda: ${e.message}`)), 60 * 1000).unref();
setTimeout(() => agenda().catch(() => {}), 15 * 1000).unref();

createServer((req, res) => {
  rotear(req, res).catch((erro) => {
    const status = erro.status ?? 500;
    if (!res.headersSent) {
      responder(res, status, {
        error: status === 409 ? 'busy' : status === 404 ? 'not_found' : status >= 500 ? 'internal_error' : 'invalid_request',
        message: erro.message,
      });
    }
  });
}).listen(PORTA, '0.0.0.0', () => console.log(`backup: ouvindo na porta ${PORTA}`));
