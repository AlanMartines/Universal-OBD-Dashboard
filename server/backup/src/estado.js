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

/**
 * Etapas de cada tipo de trabalho, para o painel mostrar a lista: `prefixo` casa com o texto de `fase()`. Textos
 * que não casam (ex.: "removido diario/...") só trocam a linha de detalhe. `sem` = não dá para cancelar nesta etapa.
 */
export const ETAPAS = {
  backup: [
    { prefixo: 'copiando o banco', rotulo: 'Copiar e cifrar o banco' },
    { prefixo: 'copiando os papéis', rotulo: 'Cifrar os papéis do banco e o .env' },
    { prefixo: 'guardando', rotulo: 'Guardar aqui e apagar os antigos' },
    { prefixo: 'enviando ao cofre', rotulo: 'Enviar ao cofre' },
    { prefixo: 'conferindo o envio', rotulo: 'Conferir o envio' },
    { prefixo: 'conferindo a trava', rotulo: 'Conferir a trava do cofre' },
  ],
  teste: [
    { prefixo: 'baixando', rotulo: 'Baixar do cofre o backup mais novo' },
    { prefixo: 'comparando', rotulo: 'Comparar com o daqui' },
  ],
  restauracao: [
    { prefixo: 'baixando', rotulo: 'Baixar do cofre' },
    { prefixo: 'conferindo a chave', rotulo: 'Conferir a chave' },
    { prefixo: 'guardando o estado atual', rotulo: 'Guardar o banco atual' },
    { prefixo: 'criando o banco novo', rotulo: 'Criar o banco novo' },
    { prefixo: 'restaurando os dados', rotulo: 'Restaurar os dados' },
    { prefixo: 'trocando o banco em uso', rotulo: 'Trocar o banco em uso', sem: true },
  ],
  desfazer: [
    { prefixo: 'trocando', rotulo: 'Trocar o banco em uso pelo anterior', sem: true },
  ],
};

const agoraIso = () => new Date().toISOString();

/** Cópia do trabalho para o painel, com a hora daqui (o navegador calcula o tempo sem depender do relógio dele). */
export function ocupado() {
  if (!trabalho) return null;
  const atual = trabalho.etapas[trabalho.etapa];
  return {
    ...trabalho,
    etapas: trabalho.etapas.map((e) => ({ ...e })),
    cancelavel: !trabalho.cancelado && !atual?.sem,
    agora: agoraIso(),
  };
}

/**
 * Pede o cancelamento do trabalho atual: os programas em andamento são encerrados e a próxima chamada de `fase`
 * interrompe o resto. Na troca do banco (rápida e que não pode ficar pela metade), recusa.
 */
export function cancelar(quem, parar) {
  if (!trabalho) return { ok: false, motivo: 'idle' };
  if (trabalho.etapas[trabalho.etapa]?.sem || trabalho.cancelado) return { ok: false, motivo: 'not_cancellable' };
  trabalho.cancelado = { quem: quem || 'painel', em: agoraIso() };
  trabalho.fase = 'cancelando';
  console.log(`backup: ${trabalho.tipo}: cancelamento pedido`);
  parar();
  return { ok: true };
}

/**
 * Roda `fn` como o trabalho atual e guarda o resultado no histórico. `fn(fase)` chama `fase('texto')` a cada
 * etapa e `fase.bytes(n)` com o quanto já passou na etapa (o painel mostra e avisa se parar de crescer);
 * `fase.estimativa(n)` diz o total esperado. O que `fn` devolver (bytes, tabelas, trava, avisos) vai junto.
 * Lança se já houver trabalho.
 */
export async function executar(tipo, quem, fn) {
  if (trabalho) throw Object.assign(new Error('já há um trabalho em andamento'), { status: 409 });
  await carregarEstado();
  const inicio = agoraIso();
  trabalho = {
    tipo, quem, inicio, fase: 'começando', faseEm: inicio, etapa: -1, detalhe: null,
    etapas: (ETAPAS[tipo] ?? []).map((e) => ({ rotulo: e.rotulo, estado: 'pendente', ...(e.sem ? { sem: true } : {}) })),
    bytes: null, bytesEm: null, estimativa: null, cancelado: null,
  };
  const meu = trabalho;
  const fase = (texto) => {
    if (meu.cancelado) throw new Error('cancelado');
    const agora = agoraIso();
    meu.fase = texto;
    meu.faseEm = agora;
    const i = (ETAPAS[tipo] ?? []).findIndex((e) => String(texto).startsWith(e.prefixo));
    // O que não é uma das etapas (ex.: "removido diario/...") aparece como detalhe da etapa atual.
    meu.detalhe = i < 0 ? String(texto) : null;
    if (i > meu.etapa) {
      if (meu.etapa >= 0) Object.assign(meu.etapas[meu.etapa], { estado: 'feita', fim: agora });
      for (let j = Math.max(meu.etapa + 1, 0); j < i; j += 1) meu.etapas[j].estado = 'pulada';
      Object.assign(meu.etapas[i], { estado: 'atual', inicio: agora });
      meu.etapa = i;
      meu.bytes = null;
      meu.bytesEm = null;
      meu.estimativa = null;
    }
    console.log(`backup: ${tipo}: ${String(texto).replace(/[\r\n\u0000-\u001f]+/g, ' ')}`);
  };
  fase.bytes = (n) => { meu.bytes = n; meu.bytesEm = agoraIso(); };
  fase.estimativa = (n) => { meu.estimativa = Number.isFinite(n) && n > 0 ? n : null; };
  const registro = { tipo, quem, inicio };
  try {
    Object.assign(registro, await fn(fase), { ok: true });
  } catch (e) {
    const mensagem = meu.cancelado ? `cancelado no painel por ${meu.cancelado.quem}` : e.message;
    Object.assign(registro, { ok: false, mensagem, ...(meu.cancelado ? { cancelado: true } : {}) });
    console.error(`backup: ${tipo} ${meu.cancelado ? 'cancelado' : `falhou: ${e.message}`}`);
  } finally {
    registro.fim = agoraIso();
    dados.historico.unshift(registro);
    dados.historico.length = Math.min(dados.historico.length, MAX_HISTORICO);
    await gravarJson(ARQ(), dados).catch(() => {});
    trabalho = null;
  }
  return registro;
}
