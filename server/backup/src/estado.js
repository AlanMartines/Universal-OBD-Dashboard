/*
 * Histórico das execuções e marcas da agenda, no volume de configuração (/config). Só um trabalho por vez
 * (backup, teste, restauração ou desfazer); o andamento fica em memória para o painel acompanhar.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PASTA_CONFIG, gravarJson } from './config.js';

const ARQ = () => join(PASTA_CONFIG, 'estado.json');
const MAX_HISTORICO = 100;

let dados = null;
let trabalho = null;

export async function carregarEstado() {
  if (dados) return dados;
  try {
    dados = JSON.parse(await readFile(ARQ(), 'utf8'));
  } catch {
    dados = {};
  }
  dados.historico = Array.isArray(dados.historico) ? dados.historico : [];
  return dados;
}

export async function marcar(campos) {
  await carregarEstado();
  Object.assign(dados, campos);
  await gravarJson(ARQ(), dados);
}

export function ocupado() {
  return trabalho;
}

/**
 * Roda `fn` como o trabalho atual e guarda o resultado no histórico. `fn(fase)` chama `fase('texto')` a cada
 * etapa; o que ela devolver (bytes, tabelas, trava, avisos) vai junto. Lança se já houver trabalho.
 */
export async function executar(tipo, quem, fn) {
  if (trabalho) throw Object.assign(new Error('já há um trabalho em andamento'), { status: 409 });
  await carregarEstado();
  trabalho = { tipo, quem, inicio: new Date().toISOString(), fase: 'começando' };
  const fase = (texto) => { trabalho.fase = texto; console.log(`backup: ${tipo}: ${String(texto).replace(/[\r\n\u0000-\u001f]+/g, ' ')}`); };
  const registro = { tipo, quem, inicio: trabalho.inicio };
  try {
    Object.assign(registro, await fn(fase), { ok: true });
  } catch (e) {
    Object.assign(registro, { ok: false, mensagem: e.message });
    console.error(`backup: ${tipo} falhou: ${e.message}`);
  } finally {
    registro.fim = new Date().toISOString();
    dados.historico.unshift(registro);
    dados.historico.length = Math.min(dados.historico.length, MAX_HISTORICO);
    await gravarJson(ARQ(), dados).catch(() => {});
    trabalho = null;
  }
  return registro;
}
