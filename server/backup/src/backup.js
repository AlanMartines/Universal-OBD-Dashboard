/*
 * O backup: dump do banco, papéis e .env, cifrados com age para a chave pública configurada (a privada fica
 * só com o dono; nem este servidor abre os backups), retenção local, envio ao cofre, conferência do envio e da
 * trava. Uma vez por mês, o teste: baixa do cofre o dump mais novo e confere a soma com o daqui.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { destinoPronto } from './config.js';
import { baixar, conferirEnvio, conferirTrava, enviar } from './cofre.js';
import { BANCO, iniciar, repartir, rodar } from './processos.js';
import { PASTAS, antesParaApagar, datasParaApagar, local, maisRecente } from './regras.js';

export const PASTA = process.env.BACKUP_DIR || '/backups';
const ENV_ARQ = process.env.BACKUP_ENV_FILE || '/fontes/env';

/**
 * Dump cifrado: pg_dump → age, e o começo do mesmo fluxo vai ao pg_restore --list para contar as tabelas.
 * `andamento(n)` recebe o total de bytes já copiados (o painel mostra e avisa se parar).
 */
async function dumpCifrado(destinatario, arquivo, andamento = () => {}) {
  const dump = iniciar('pg_dump', ['-Fc', '-d', BANCO.db]);
  const age = iniciar('age', ['-r', destinatario, '-o', arquivo]);
  const lista = iniciar('pg_restore', ['--list']);
  let indice = '';
  lista.stdout.on('data', (c) => { if (indice.length < 4e6) indice += c; });
  age.stdout.resume();
  let copiados = 0;
  let avisado = 0;
  dump.stdout.on('data', (c) => {
    copiados += c.length;
    if (copiados - avisado >= 256 * 1024) { avisado = copiados; andamento(copiados); }
  });
  // O --list lê só o índice e fecha o cano cedo: o pg_dump segue para o age sem ele.
  repartir(dump.stdout, age.stdin, lista.stdin);
  const [d, a] = await Promise.all([dump.fim, age.fim]);
  await lista.fim;
  if (d.codigo !== 0) throw new Error(`pg_dump saiu com ${d.codigo}: ${d.err}`);
  if (a.codigo !== 0) throw new Error(`age saiu com ${a.codigo}: ${a.err}`);
  const tabelas = (indice.match(/ TABLE DATA /g) || []).length;
  if (!tabelas) throw new Error('o dump não tem dados de tabela; nada foi trocado');
  return tabelas;
}

async function cifrarTexto(destinatario, texto, arquivo) {
  await rodar('age', ['-r', destinatario, '-o', arquivo], { entrada: texto, env: { PATH: process.env.PATH } });
}

/** Tamanho do backup mais novo guardado aqui: a estimativa do próximo (o banco muda pouco de um dia para o outro). */
async function ultimoTamanho() {
  const ultimo = await diarioMaisNovo();
  if (!ultimo) return null;
  return (await stat(join(PASTA, 'diario', ultimo)).catch(() => null))?.size ?? null;
}

/** O dump diário gravado por último (pela hora do arquivo, não pelo nome). */
async function diarioMaisNovo() {
  const arquivos = [];
  for (const nome of await nomes(join(PASTA, 'diario'))) {
    const s = await stat(join(PASTA, 'diario', nome)).catch(() => null);
    if (s) arquivos.push({ nome, mtime: s.mtimeMs });
  }
  return maisRecente(arquivos);
}

async function nomes(pasta) {
  try {
    return (await readdir(pasta)).filter((n) => n.startsWith('obd-'));
  } catch {
    return [];
  }
}

async function podar(cfg, fase) {
  const manter = { diario: cfg.manter.diarios, semanal: cfg.manter.semanais, mensal: cfg.manter.mensais };
  for (const [sub, n] of Object.entries(manter)) {
    const lista = await nomes(join(PASTA, sub));
    for (const data of datasParaApagar(lista, n)) {
      for (const nome of lista.filter((x) => x.startsWith(`obd-${data}.`))) await rm(join(PASTA, sub, nome), { force: true });
      fase(`removido ${sub}/obd-${data}`);
    }
  }
  const antes = await nomes(join(PASTA, 'antes-de-restaurar'));
  for (const nome of antesParaApagar(antes, 3)) await rm(join(PASTA, 'antes-de-restaurar', nome), { force: true });
}

/**
 * Faz o backup. `antesDeRestaurar`: guarda em "antes-de-restaurar" com data e hora, sem mexer nos diários
 * nem enviar (o próximo backup leva). Devolve o resumo para o histórico.
 */
export async function fazerBackup(cfg, fase, { antesDeRestaurar = false } = {}) {
  if (!cfg.destinatario) throw new Error('falta a chave pública (destinatário age) na configuração');
  if (!antesDeRestaurar && !destinoPronto(cfg)) throw new Error('falta configurar o destino (bucket e chave)');
  for (const p of PASTAS) await mkdir(join(PASTA, p), { recursive: true, mode: 0o700 });
  const agora = local(new Date(), cfg.fuso);
  const base = antesDeRestaurar ? `obd-${agora.marca}` : `obd-${agora.data}`;
  const tmp = await mkdtemp(join(PASTA, '.tmp.'));
  try {
    fase('copiando o banco');
    fase.estimativa?.(await ultimoTamanho());
    const tabelas = await dumpCifrado(cfg.destinatario, join(tmp, `${base}.dump.age`), (n) => fase.bytes?.(n));
    fase('copiando os papéis do banco');
    const { out: papeis } = await rodar('pg_dumpall', ['--globals-only', '--no-role-passwords']);
    await cifrarTexto(cfg.destinatario, papeis, join(tmp, `${base}.papeis.sql.age`));
    const env = await readFile(ENV_ARQ, 'utf8').catch(() => null);
    if (env !== null) await cifrarTexto(cfg.destinatario, env, join(tmp, `${base}.env.age`));
    const bytes = (await stat(join(tmp, `${base}.dump.age`))).size;
    fase('guardando os arquivos');
    const destino = join(PASTA, antesDeRestaurar ? 'antes-de-restaurar' : 'diario');
    for (const n of await readdir(tmp)) await rename(join(tmp, n), join(destino, n));
    if (antesDeRestaurar) {
      await podar(cfg, fase);
      return { bytes, tabelas, arquivo: `antes-de-restaurar/${base}.dump.age` };
    }
    if (agora.semana === 7 || agora.dia === 1) {
      for (const n of (await nomes(destino)).filter((x) => x.startsWith(`${base}.`))) {
        if (agora.semana === 7) await copyFile(join(destino, n), join(PASTA, 'semanal', n));
        if (agora.dia === 1) await copyFile(join(destino, n), join(PASTA, 'mensal', n));
      }
    }
    await podar(cfg, fase);
    // Lido pelo monitor do servidor (date -d): ISO com fuso, sem depender do fuso do servidor.
    await writeFile(join(PASTA, 'ULTIMO_OK'), `${new Date().toISOString()}\n`, { mode: 0o644 });
    fase('enviando ao cofre');
    await enviar(cfg);
    fase('conferindo o envio');
    await conferirEnvio(cfg);
    fase('conferindo a trava do cofre');
    const trava = await conferirTrava(cfg);
    return { bytes, tabelas, arquivo: `diario/${base}.dump.age`, trava };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

/** Enquanto um arquivo é baixado, informa o tamanho dele a cada 2 s. Devolve a função que para. */
export function vigiarArquivo(caminho, fase) {
  if (!fase.bytes) return () => {};
  const t = setInterval(() => {
    stat(caminho).then((s) => fase.bytes(s.size), () => {});
  }, 2000);
  return () => clearInterval(t);
}

async function sha256(arquivo) {
  const h = createHash('sha256');
  for await (const c of createReadStream(arquivo)) h.update(c);
  return h.digest('hex');
}

/** Teste mensal: o dump mais novo baixa do cofre e tem a mesma soma do daqui. */
export async function testarCofre(cfg, fase) {
  const ultimo = await diarioMaisNovo();
  if (!ultimo) throw new Error('nenhum backup diário para testar');
  const tmp = await mkdtemp(join(PASTA, '.tmp.'));
  try {
    fase(`baixando diario/${ultimo} do cofre`);
    fase.estimativa?.((await stat(join(PASTA, 'diario', ultimo))).size);
    const parar = vigiarArquivo(join(tmp, ultimo), fase);
    try {
      await baixar(cfg, `diario/${ultimo}`, join(tmp, ultimo));
    } finally {
      parar();
    }
    fase('comparando as somas');
    const [a, b] = await Promise.all([sha256(join(PASTA, 'diario', ultimo)), sha256(join(tmp, ultimo))]);
    if (a !== b) throw new Error(`o arquivo do cofre não bate com o daqui (diario/${ultimo})`);
    return { arquivo: `diario/${ultimo}`, bytes: (await stat(join(tmp, ultimo))).size };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

/** Arquivos daqui, por pasta, só os dumps (o que se restaura). */
export async function listarLocais() {
  const lista = [];
  for (const p of PASTAS) {
    for (const n of await nomes(join(PASTA, p))) {
      if (!/\.dump\.(age|gpg)$/.test(n)) continue;
      const s = await stat(join(PASTA, p, n)).catch(() => null);
      if (s) lista.push({ caminho: `${p}/${n}`, bytes: s.size, data: s.mtime.toISOString() });
    }
  }
  return lista.sort((a, b) => b.caminho.localeCompare(a.caminho));
}
