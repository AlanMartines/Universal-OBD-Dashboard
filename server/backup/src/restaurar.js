/*
 * Restauração pelo painel. O arquivo vem da pasta daqui, do cofre ou enviado pelo painel; a chave (privada do
 * age ou a frase dos backups antigos em GPG) só passa pela memória e por um arquivo 0600 no tmpfs, apagado no
 * fim. O banco restaurado nasce ao lado do atual e só então os dois trocam de nome: o atual fica guardado como
 * "<banco>_antes" para desfazer. Antes de tudo, um backup do estado atual vai para "antes-de-restaurar".
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { setTimeout as esperar } from 'node:timers/promises';
import { PASTA, fazerBackup, vigiarArquivo } from './backup.js';
import { avisarSuperAdmins, auditar } from './avisos.js';
import { baixar } from './cofre.js';
import { BANCO, ambienteBanco, iniciar, psql, rodar } from './processos.js';
import { DUMP, diferencasEnv } from './regras.js';

export const CHAVE_AGE = /^AGE-SECRET-KEY-1[02-9AC-HJ-NP-Z]{58}$/;
const NOVO = `${BANCO.db}_restauracao`;
const ANTES = `${BANCO.db}_antes`;
const TROCA = `${BANCO.db}_troca`;

export function conferirChave(tipo, chave) {
  const c = typeof chave === 'string' ? chave.trim() : '';
  if (tipo === 'age' ? !CHAVE_AGE.test(c) : !(c.length >= 1 && c.length <= 1024 && !/[\r\n]/.test(c))) {
    throw Object.assign(new Error(tipo === 'age' ? 'a chave não é uma chave privada do age (AGE-SECRET-KEY-1…)' : 'frase inválida'), { status: 400 });
  }
  return c;
}

/** Decifra um arquivo para um stream (stdout do age ou do gpg). */
function decifrar(arquivo, tipo, arquivoChave, pastaGpg) {
  if (tipo === 'age') return iniciar('age', ['-d', '-i', arquivoChave, arquivo], { PATH: process.env.PATH, HOME: '/tmp' });
  return iniciar('gpg', ['--batch', '--quiet', '--pinentry-mode', 'loopback', '--passphrase-file', arquivoChave, '-d', arquivo],
    { PATH: process.env.PATH, HOME: '/tmp', GNUPGHOME: pastaGpg });
}

async function existe(nome) {
  return (await psql('SELECT 1 FROM pg_database WHERE datname = :\'n\';', { db: 'postgres', vars: { n: nome } })) === '1';
}

/** Há um banco anterior guardado (para desfazer)? */
export async function haAnterior() {
  return existe(ANTES).catch(() => false);
}

/** Troca nomes de banco com o atual fechado para conexões; tenta de novo enquanto as conexões caem. */
async function trocarNomes(passos) {
  await psql('ALTER DATABASE :"db" WITH ALLOW_CONNECTIONS false;', { db: 'postgres', vars: { db: BANCO.db } });
  try {
    for (let i = 0; ; i += 1) {
      await psql('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = :\'db\' AND pid <> pg_backend_pid();',
        { db: 'postgres', vars: { db: BANCO.db } });
      try {
        await psql(passos, { db: 'postgres', vars: { db: BANCO.db, novo: NOVO, antes: ANTES, troca: TROCA } });
        break;
      } catch (e) {
        if (i >= 20 || !/being accessed by other users/.test(e.message)) throw e;
        await esperar(500);
      }
    }
  } finally {
    // O banco em uso (seja qual for agora) volta a aceitar conexões; o guardado fica fechado.
    await psql('ALTER DATABASE :"db" WITH ALLOW_CONNECTIONS true;', { db: 'postgres', vars: { db: BANCO.db } }).catch(() => {});
  }
}

/**
 * Restaura. `origem`: 'local' | 'remoto' (com `caminho` como diario/obd-AAAA-MM-DD.dump.age) ou 'envio' (com
 * `arquivo` já gravado aqui). Devolve o resumo, com as variáveis do .env que diferem deste servidor.
 */
export async function restaurar(cfg, fase, { origem, caminho, arquivo, chave, quem }) {
  const tmp = await mkdtemp(join('/tmp', 'rest-'));
  const baixados = [];
  try {
    let alvo;
    let rotulo;
    if (origem === 'envio') {
      alvo = arquivo;
      rotulo = `arquivo enviado (${basename(arquivo).replace(/^[0-9a-f]{16}-/, '')})`;
    } else {
      if (!DUMP.test(caminho ?? '')) throw Object.assign(new Error('arquivo de backup inválido'), { status: 400 });
      rotulo = `${origem === 'remoto' ? 'cofre' : 'servidor'}: ${caminho}`;
      if (origem === 'local') {
        alvo = join(PASTA, caminho);
      } else {
        fase(`baixando ${caminho} do cofre`);
        alvo = join(PASTA, '.envio', `${randomBytes(8).toString('hex')}-${basename(caminho)}`);
        baixados.push(alvo);
        const parar = vigiarArquivo(alvo, fase);
        try {
          await baixar(cfg, caminho, alvo);
        } finally {
          parar();
        }
      }
    }
    await stat(alvo).catch(() => { throw Object.assign(new Error('arquivo não encontrado'), { status: 404 }); });
    const tipo = alvo.endsWith('.gpg') ? 'gpg' : 'age';
    const segredo = conferirChave(tipo, chave);
    const arquivoChave = join(tmp, 'chave');
    await writeFile(arquivoChave, `${segredo}\n`, { mode: 0o600 });

    // A chave confere antes de mexer em qualquer coisa: decifra só o começo.
    fase('conferindo a chave');
    {
      const teste = decifrar(alvo, tipo, arquivoChave, tmp);
      const primeiro = await new Promise((resolve) => {
        teste.stdout.once('data', (c) => resolve(c));
        teste.stdout.once('end', () => resolve(null));
      });
      teste.kill();
      const r = await teste.fim;
      if (!primeiro || primeiro.subarray(0, 5).toString() !== 'PGDMP') {
        throw Object.assign(new Error(`a chave não abre este arquivo${r.err ? ` (${r.err})` : ''}`), { status: 400 });
      }
    }

    // Sem a chave pública (servidor novo, ainda vazio), não há o que guardar nem como cifrar.
    let antes = { arquivo: null };
    if (cfg.destinatario) {
      fase('guardando o estado atual antes de restaurar');
      antes = await fazerBackup(cfg, () => {}, { antesDeRestaurar: true });
    }

    fase('criando o banco novo');
    await psql('DROP DATABASE IF EXISTS :"novo" WITH (FORCE);', { db: 'postgres', vars: { novo: NOVO } });
    await psql(`CREATE DATABASE :"novo" OWNER :"dono" TEMPLATE template0;
                REVOKE ALL ON DATABASE :"novo" FROM PUBLIC;
                GRANT CONNECT, TEMPORARY ON DATABASE :"novo" TO :"app";`,
    { db: 'postgres', vars: { novo: NOVO, dono: BANCO.dono, app: BANCO.app } });
    await psql('ALTER SCHEMA public OWNER TO :"app";', { db: NOVO, vars: { app: BANCO.app } });

    fase('restaurando os dados');
    fase.estimativa?.((await stat(alvo)).size);
    const dec = decifrar(alvo, tipo, arquivoChave, tmp);
    let lidos = 0;
    let avisado = 0;
    dec.stdout.on('data', (c) => {
      lidos += c.length;
      if (lidos - avisado >= 256 * 1024) { avisado = lidos; fase.bytes?.(lidos); }
    });
    const rest = iniciar('pg_restore', ['--exit-on-error', '--no-password', '-d', NOVO], ambienteBanco());
    dec.stdout.pipe(rest.stdin);
    const [d, r] = await Promise.all([dec.fim, rest.fim]);
    if (d.codigo !== 0) throw new Error(`não decifrou: ${d.err}`);
    if (r.codigo !== 0) throw new Error(`pg_restore saiu com ${r.codigo}: ${r.err}`);
    const tabelas = Number(await psql("SELECT count(*) FROM pg_tables WHERE schemaname = 'public';", { db: NOVO }));
    const essenciais = await psql("SELECT count(*) FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('users', 'schema_migrations');", { db: NOVO });
    if (essenciais !== '2') throw new Error('o arquivo não parece um backup deste painel (faltam usuários ou migrações)');
    await psql('ALTER SCHEMA public OWNER TO :"app";', { db: NOVO, vars: { app: BANCO.app } });

    // O .env que foi junto no backup: só os nomes das variáveis que mudam o que o banco precisa.
    let envDiferente = [];
    if (origem !== 'envio' && tipo === 'age') {
      const nomeEnv = caminho.replace(/\.dump\.age$/, '.env.age');
      try {
        let envBackup = join(PASTA, nomeEnv);
        if (origem === 'remoto') {
          envBackup = join(PASTA, '.envio', `${randomBytes(8).toString('hex')}-${basename(nomeEnv)}`);
          baixados.push(envBackup);
          await baixar(cfg, nomeEnv, envBackup);
        }
        const { out } = await rodar('age', ['-d', '-i', arquivoChave, envBackup], { env: { PATH: process.env.PATH } });
        const atual = await readFile(process.env.BACKUP_ENV_FILE || '/fontes/env', 'utf8');
        envDiferente = diferencasEnv(out, atual);
      } catch {
        envDiferente = [];
      }
    }

    fase('trocando o banco em uso');
    await psql('DROP DATABASE IF EXISTS :"antes" WITH (FORCE);', { db: 'postgres', vars: { antes: ANTES } });
    await trocarNomes('ALTER DATABASE :"db" RENAME TO :"antes"; ALTER DATABASE :"novo" RENAME TO :"db";');
    await auditar('banco_restaurado', rotulo, quem);
    await avisarSuperAdmins('Banco do painel restaurado', `O banco do painel foi restaurado a partir de ${rotulo}, por ${quem || 'alguém do painel'}.\n\nO banco anterior ficou guardado e pode voltar pelo botão Desfazer da página Backup.`);
    return { arquivo: rotulo, tabelas, antes: antes.arquivo, envDiferente };
  } finally {
    await rm(tmp, { recursive: true, force: true });
    for (const b of baixados) await rm(b, { force: true });
    if (origem === 'envio' && arquivo) await rm(arquivo, { force: true });
    await psql('DROP DATABASE IF EXISTS :"novo" WITH (FORCE);', { db: 'postgres', vars: { novo: NOVO } }).catch(() => {});
  }
}

/** Desfazer: o banco guardado volta a ser o atual, e o atual fica guardado (dá para desfazer o desfazer). */
export async function desfazer(fase, quem) {
  if (!(await haAnterior())) throw Object.assign(new Error('não há banco anterior guardado'), { status: 404 });
  fase('trocando o banco em uso pelo anterior');
  await trocarNomes('ALTER DATABASE :"db" RENAME TO :"troca"; ALTER DATABASE :"antes" RENAME TO :"db"; ALTER DATABASE :"troca" RENAME TO :"antes";');
  await psql('ALTER DATABASE :"antes" WITH ALLOW_CONNECTIONS false;', { db: 'postgres', vars: { antes: ANTES } }).catch(() => {});
  await auditar('restauracao_desfeita', '', quem);
  return {};
}

/** Apaga o banco anterior guardado (libera o disco). */
export async function apagarAnterior(quem) {
  await psql('DROP DATABASE IF EXISTS :"antes" WITH (FORCE);', { db: 'postgres', vars: { antes: ANTES } });
  await auditar('banco_anterior_apagado', '', quem);
}
