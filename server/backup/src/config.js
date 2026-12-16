/*
 * Configuração do backup, guardada só no volume deste contêiner (/config/config.json, 0600), fora do banco:
 * a restauração troca o banco inteiro e não pode levar junto o destino nem as chaves. Os segredos (a chave do
 * armazenamento e o endereço do aviso externo) entram pelo painel, mas nunca saem daqui: o painel só fica
 * sabendo se estão configurados.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const PASTA_CONFIG = process.env.BACKUP_CONF_DIR || '/config';
const ARQUIVO = () => join(PASTA_CONFIG, 'config.json');

export const PADRAO = Object.freeze({
  ativo: false,
  horario: '02:30',
  fuso: 'America/Sao_Paulo',
  manter: { diarios: 7, semanais: 4, mensais: 6 },
  destino: { tipo: 'b2', bucket: '', pasta: '', endpoint: '', regiao: '', chaveId: '', chave: '' },
  travaDias: 30,
  destinatario: '',
  healthcheck: '',
});

const HORARIO = /^([01]\d|2[0-3]):[0-5]\d$/;
const BUCKET = /^[A-Za-z0-9][A-Za-z0-9.-]{1,61}[A-Za-z0-9]$/;
const PASTA = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;
const CHAVE_ID = /^[A-Za-z0-9+/=_-]{1,128}$/;
const CHAVE = /^[\x21-\x7e]{1,256}$/;
export const DESTINATARIO = /^age1[02-9ac-hj-np-z]{58}$/;

function erro(campo) {
  return Object.assign(new Error(`valor inválido: ${campo}`), { status: 400, campo });
}

function fusoValido(fuso) {
  try {
    new Intl.DateTimeFormat('pt-BR', { timeZone: fuso });
    return true;
  } catch {
    return false;
  }
}

function urlHttps(texto, max = 300) {
  if (typeof texto !== 'string' || texto.length > max) return false;
  try {
    const u = new URL(texto);
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch {
    return false;
  }
}

function inteiro(v, min, max, campo) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw erro(campo);
  return n;
}

/**
 * Junta a mudança pedida à configuração atual e confere cada campo. Segredo vazio ou ausente mantém o atual
 * (o painel não tem como reenviar o que não vê); `apagar: ['chave' | 'healthcheck']` apaga de propósito.
 */
export function aplicarMudanca(atual, mudanca) {
  const m = mudanca && typeof mudanca === 'object' ? mudanca : {};
  const novo = structuredClone(atual);
  if ('ativo' in m) novo.ativo = m.ativo === true;
  if ('horario' in m) {
    if (!HORARIO.test(String(m.horario))) throw erro('horario');
    novo.horario = m.horario;
  }
  if ('fuso' in m) {
    if (typeof m.fuso !== 'string' || m.fuso.length > 64 || !fusoValido(m.fuso)) throw erro('fuso');
    novo.fuso = m.fuso;
  }
  if (m.manter && typeof m.manter === 'object') {
    for (const k of ['diarios', 'semanais', 'mensais']) {
      if (k in m.manter) novo.manter[k] = inteiro(m.manter[k], 1, 120, `manter.${k}`);
    }
  }
  if ('travaDias' in m) novo.travaDias = inteiro(m.travaDias, 0, 3650, 'travaDias');
  if ('destinatario' in m) {
    const d = String(m.destinatario ?? '').trim();
    if (d && !DESTINATARIO.test(d)) throw erro('destinatario');
    novo.destinatario = d;
  }
  if ('healthcheck' in m && m.healthcheck) {
    if (!urlHttps(m.healthcheck)) throw erro('healthcheck');
    novo.healthcheck = m.healthcheck;
  }
  const d = m.destino && typeof m.destino === 'object' ? m.destino : null;
  if (d) {
    if ('tipo' in d) {
      if (!['b2', 's3'].includes(d.tipo)) throw erro('destino.tipo');
      novo.destino.tipo = d.tipo;
    }
    if ('bucket' in d) {
      if (d.bucket && !BUCKET.test(d.bucket)) throw erro('destino.bucket');
      novo.destino.bucket = d.bucket || '';
    }
    if ('pasta' in d) {
      const p = String(d.pasta ?? '').replace(/^\/+|\/+$/g, '');
      if (p && (!PASTA.test(p) || p.split('/').some((s) => s === '..' || s === '.') || p.length > 200)) throw erro('destino.pasta');
      novo.destino.pasta = p;
    }
    if ('endpoint' in d) {
      if (d.endpoint && !urlHttps(d.endpoint, 200)) throw erro('destino.endpoint');
      novo.destino.endpoint = d.endpoint || '';
    }
    if ('regiao' in d) {
      if (d.regiao && !/^[a-z0-9-]{1,40}$/.test(d.regiao)) throw erro('destino.regiao');
      novo.destino.regiao = d.regiao || '';
    }
    if ('chaveId' in d) {
      if (d.chaveId && !CHAVE_ID.test(d.chaveId)) throw erro('destino.chaveId');
      novo.destino.chaveId = d.chaveId || '';
    }
    if ('chave' in d && d.chave) {
      if (!CHAVE.test(d.chave)) throw erro('destino.chave');
      novo.destino.chave = d.chave;
    }
  }
  const apagar = Array.isArray(m.apagar) ? m.apagar : [];
  if (apagar.includes('chave')) novo.destino.chave = '';
  if (apagar.includes('healthcheck')) novo.healthcheck = '';
  if (novo.destino.tipo === 's3' && novo.destino.bucket && !novo.destino.endpoint) throw erro('destino.endpoint');
  return novo;
}

/** O destino tem tudo para enviar? */
export function destinoPronto(cfg) {
  const d = cfg.destino;
  return Boolean(d.bucket && d.chaveId && d.chave && (d.tipo === 'b2' || d.endpoint));
}

/** O que o painel pode ver: sem a chave do armazenamento nem o endereço do aviso externo. */
export function publico(cfg) {
  const { chave, ...destino } = cfg.destino;
  return {
    ativo: cfg.ativo,
    horario: cfg.horario,
    fuso: cfg.fuso,
    manter: { ...cfg.manter },
    destino: { ...destino, chaveConfigurada: Boolean(chave) },
    travaDias: cfg.travaDias,
    destinatario: cfg.destinatario,
    healthcheckConfigurado: Boolean(cfg.healthcheck),
    destinoPronto: destinoPronto(cfg),
  };
}

function completar(lido) {
  const cfg = structuredClone(PADRAO);
  if (!lido || typeof lido !== 'object') return cfg;
  try {
    const junto = aplicarMudanca(cfg, lido);
    junto.healthcheck = typeof lido.healthcheck === 'string' ? lido.healthcheck : '';
    return junto;
  } catch {
    return cfg;
  }
}

export async function carregar() {
  try {
    return completar(JSON.parse(await readFile(ARQUIVO(), 'utf8')));
  } catch (e) {
    if (e.code === 'ENOENT') return structuredClone(PADRAO);
    throw e;
  }
}

/** Grava por cima de um temporário e troca, para nunca ficar meio arquivo. */
export async function gravarJson(arquivo, dados) {
  await mkdir(dirname(arquivo), { recursive: true, mode: 0o700 });
  const tmp = `${arquivo}.tmp`;
  await writeFile(tmp, JSON.stringify(dados, null, 2), { mode: 0o600 });
  await rename(tmp, arquivo);
}

export async function salvar(cfg) {
  await gravarJson(ARQUIVO(), cfg);
}
