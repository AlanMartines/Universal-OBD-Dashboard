// Importação de DBC: lê um arquivo .dbc (formato da Vector, o mesmo do opendbc, SavvyCAN e cantools) e monta os
// sinais do bloco can_listen do perfil na forma por bits (start_bit, bit_length, byte_order, signed, factor, offset e
// multiplex), que o app lê igual. Sem dependências e sem DOM: a página /projeto/perfis/dbc usa no navegador (o arquivo
// não sai do computador) e o script server/web/scripts/dbc-para-perfil.mjs usa no Node.
// Só leitura: o DBC descreve o que a escuta recebe; nada é transmitido para o carro.

export const INTEL = 'intel';
export const MOTOROLA = 'motorola';

/**
 * Posições dos bits do campo, do mais significativo ao menos, na numeração do DBC (bit 0 = o menos significativo do
 * byte 0). No Intel, o bit inicial é o menos significativo e o campo sobe; no Motorola, o inicial é o mais
 * significativo, o campo desce dentro do byte e passa para o bit 7 do byte seguinte. null se sai dos 8 bytes.
 * A mesma conta do CanBits.field do app (o teste confere os dois).
 */
export function posicoes(startBit, length, ordem) {
  if (ordem !== INTEL && ordem !== MOTOROLA) return null;
  if (!Number.isInteger(startBit) || !Number.isInteger(length) || startBit < 0 || startBit > 63 || length < 1 || length > 64) return null;
  const pos = [];
  if (ordem === MOTOROLA) {
    let p = startBit;
    for (let i = 0; i < length; i += 1) {
      if (p < 0 || p > 63) return null;
      pos.push(p);
      p = p % 8 === 0 ? p + 15 : p - 1;
    }
  } else {
    if (startBit + length > 64) return null;
    for (let i = length - 1; i >= 0; i -= 1) pos.push(startBit + i);
  }
  return pos;
}

/** Valor bruto (BigInt, sem sinal) do campo nos bytes do quadro; null se o quadro é curto demais. */
export function bruto(bytes, pos) {
  let r = 0n;
  for (const p of pos) {
    const b = Math.floor(p / 8);
    if (b >= bytes.length) return null;
    r = (r << 1n) | BigInt((bytes[b] >> (p % 8)) & 1);
  }
  return r;
}

/** Bruto → número, com o sinal (complemento de dois) quando pedido; × fator + deslocamento. */
export function valor(raw, length, signed, factor = 1, offset = 0) {
  let r = raw;
  if (signed && ((r >> BigInt(length - 1)) & 1n) === 1n) r -= 1n << BigInt(length);
  return Number(r) * factor + offset;
}

/** Texto do arquivo: UTF-8; se não for, Windows-1252 (o comum nos DBCs da Vector). */
export function textoDoArquivo(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

const NUM = '[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?';
const RE_BO = /^BO_\s+(\d+)\s+(\w+)\s*:\s*(\d+)\s+(\w+)/;
const RE_SG = new RegExp(
  `^SG_\\s+(\\w+)\\s*(M|m\\d*M?)?\\s*:\\s*(\\d+)\\|(\\d+)@([01])([+-])\\s*\\(\\s*(${NUM})\\s*,\\s*(${NUM})\\s*\\)\\s*\\[\\s*(${NUM})\\s*\\|\\s*(${NUM})\\s*\\]\\s*"([^"]*)"`,
);
const RE_CM_SG = /CM_\s+SG_\s+(\d+)\s+(\w+)\s+"((?:[^"\\]|\\.)*)"\s*;/g;
const RE_CM_BO = /CM_\s+BO_\s+(\d+)\s+"((?:[^"\\]|\\.)*)"\s*;/g;
const RE_VAL = /VAL_\s+(\d+)\s+(\w+)\s+((?:[-\d]+\s+"(?:[^"\\]|\\.)*"\s*)*);/g;
const RE_VALTYPE = /SIG_VALTYPE_\s+(\d+)\s+(\w+)\s*:\s*([0-3])\s*;/g;

/** ID do DBC → { id, extendido, frame } (no DBC, o bit 31 marca o ID de 29 bits). */
function idDoDbc(n) {
  const extendido = n > 0x7ff || n >= 0x80000000;
  const id = n >= 0x80000000 ? n - 0x80000000 : n;
  return { id, extendido, frame: id.toString(16).toUpperCase().padStart(extendido ? 8 : 3, '0') };
}

/**
 * Lê o texto de um DBC: { mensagens, avisos }. Cada mensagem: { dbcId, id, frame, extendido, nome, dlc, comentario,
 * sinais }; cada sinal: { nome, startBit, bitLength, ordem, signed, factor, offset, min, max, unidade, multiplexador,
 * multiplexValor, comentario, valores, flutuante, valido }.
 */
export function lerDbc(texto) {
  const avisos = [];
  const mensagens = [];
  const porId = new Map();
  let atual = null;
  const linhas = texto.replace(/\r\n?/g, '\n').split('\n');
  linhas.forEach((bruta, i) => {
    const linha = bruta.trim();
    if (linha.startsWith('BO_ ')) {
      const m = RE_BO.exec(linha);
      if (!m) {
        avisos.push(`linha ${i + 1}: mensagem (BO_) que não deu para ler`);
        atual = null;
        return;
      }
      const dbcId = Number(m[1]);
      atual = { dbcId, ...idDoDbc(dbcId), nome: m[2], dlc: Number(m[3]), comentario: '', sinais: [] };
      // VECTOR__INDEPENDENT_SIG_MSG guarda sinais soltos, sem quadro de verdade.
      if (m[2] === 'VECTOR__INDEPENDENT_SIG_MSG') {
        atual = null;
        return;
      }
      mensagens.push(atual);
      porId.set(dbcId, atual);
    } else if (linha.startsWith('SG_ ')) {
      if (!atual) return;
      const m = RE_SG.exec(linha);
      if (!m) {
        avisos.push(`linha ${i + 1}: sinal (SG_) que não deu para ler`);
        return;
      }
      const mux = m[2] ?? '';
      const ordem = m[5] === '0' ? MOTOROLA : INTEL;
      const startBit = Number(m[3]);
      const bitLength = Number(m[4]);
      atual.sinais.push({
        nome: m[1],
        startBit,
        bitLength,
        ordem,
        signed: m[6] === '-',
        factor: Number(m[7]),
        offset: Number(m[8]),
        min: Number(m[9]),
        max: Number(m[10]),
        unidade: m[11],
        // "m" sozinho aparece em alguns DBCs no lugar do "M" do seletor.
        multiplexador: mux === 'M' || mux === 'm' || mux.endsWith('M'),
        multiplexValor: /^m\d/.test(mux) ? Number.parseInt(mux.slice(1), 10) : null,
        multiplexEstendido: /^m\d+M$/.test(mux),
        comentario: '',
        valores: null,
        flutuante: false,
        valido: posicoes(startBit, bitLength, ordem) != null,
      });
    } else if (linha && !/^\s/.test(bruta)) {
      atual = null;
    }
  });

  const tira = (s) => s.replace(/\\"/g, '"').replace(/\s+/g, ' ').trim();
  const sinal = (dbcId, nome) => porId.get(dbcId)?.sinais.find((s) => s.nome === nome);
  for (const m of texto.matchAll(RE_CM_SG)) {
    const s = sinal(Number(m[1]), m[2]);
    if (s) s.comentario = tira(m[3]);
  }
  for (const m of texto.matchAll(RE_CM_BO)) {
    const msg = porId.get(Number(m[1]));
    if (msg) msg.comentario = tira(m[2]);
  }
  for (const m of texto.matchAll(RE_VAL)) {
    const s = sinal(Number(m[1]), m[2]);
    if (!s) continue;
    s.valores = {};
    for (const v of m[3].matchAll(/([-\d]+)\s+"((?:[^"\\]|\\.)*)"/g)) s.valores[v[1]] = tira(v[2]);
  }
  for (const m of texto.matchAll(RE_VALTYPE)) {
    const s = sinal(Number(m[1]), m[2]);
    if (s && m[3] !== '0') s.flutuante = true;
  }
  if (!mensagens.length) avisos.push('nenhuma mensagem (BO_) no arquivo: é mesmo um DBC?');
  return { mensagens, avisos };
}

/** Nome do DBC → id do perfil (^[a-z_][a-z0-9_]*$): ESP_v_Signal → esp_v_signal. */
export function paraId(nome) {
  const s = nome
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/_+/g, '_');
  return /^[a-z_]/.test(s) ? s : `s_${s}`;
}

/** Casas decimais que fazem sentido pelo fator (0,1 → 1; 0,0625 → 4), até 6. */
export function casasDecimais(factor, offset = 0) {
  const casas = (n) => {
    if (Number.isInteger(n)) return 0;
    const t = String(n);
    if (t.includes('e-')) return Number(t.split('e-')[1]);
    return (t.split('.')[1] ?? '').length;
  };
  return Math.min(6, Math.max(casas(factor), casas(offset)));
}

/** Por que o sinal não entra no perfil; null se entra. */
export function motivoFora(s) {
  if (!s.valido) return 'campo fora dos 8 bytes do quadro';
  if (s.flutuante) return 'valor em ponto flutuante (IEEE), que o app não lê';
  if (s.multiplexEstendido) return 'multiplex estendido (seletor dentro de outro seletor)';
  if (!Number.isFinite(s.factor) || s.factor === 0 || !Number.isFinite(s.offset)) return 'fator ou deslocamento inválido';
  return null;
}

/**
 * Sinais escolhidos → { signals, avisos } no formato do perfil. escolha(msg, sinal) diz se entra (padrão: todos).
 * Os ids saem do nome do sinal; se repetirem, ganham o nome da mensagem na frente. Todos vêm como "provavel": o
 * DBC é de outra pessoa e o sinal ainda precisa ser conferido neste carro.
 */
export function paraPerfil(dbc, { escolha = () => true, idsOcupados = [] } = {}) {
  const avisos = [];
  const signals = [];
  const usados = new Set(idsOcupados);
  for (const msg of dbc.mensagens) {
    const seletor = msg.sinais.find((s) => s.multiplexador && !s.multiplexEstendido);
    for (const s of msg.sinais) {
      if (!escolha(msg, s)) continue;
      const fora = motivoFora(s);
      if (fora) {
        avisos.push(`${msg.nome}.${s.nome} ficou de fora: ${fora}`);
        continue;
      }
      if (s.multiplexValor != null && !seletor) {
        avisos.push(`${msg.nome}.${s.nome} ficou de fora: multiplexado, mas a mensagem não tem seletor (M)`);
        continue;
      }
      if (s.bitLength > 52) avisos.push(`${msg.nome}.${s.nome}: ${s.bitLength} bits passam da precisão de um número decimal (52 bits)`);
      let id = paraId(s.nome);
      if (usados.has(id)) id = paraId(`${msg.nome}_${s.nome}`);
      for (let n = 2; usados.has(id); n += 1) id = `${paraId(`${msg.nome}_${s.nome}`)}_${n}`;
      usados.add(id);
      const nome = s.comentario && s.comentario.length <= 60 ? s.comentario : s.nome;
      const sig = { id, name: nome, frame: msg.frame, start_bit: s.startBit, bit_length: s.bitLength };
      if (s.ordem !== INTEL) sig.byte_order = s.ordem;
      if (s.signed) sig.signed = true;
      if (s.factor !== 1) sig.factor = s.factor;
      if (s.offset !== 0) sig.offset = s.offset;
      if (s.multiplexValor != null) {
        sig.multiplex = { start_bit: seletor.startBit, bit_length: seletor.bitLength, value: s.multiplexValor };
        if (seletor.ordem !== INTEL) sig.multiplex.byte_order = seletor.ordem;
      }
      if (s.unidade) sig.unit = s.unidade;
      const casas = casasDecimais(s.factor, s.offset);
      if (casas) sig.decimals = casas;
      // [0|0] no DBC quer dizer "sem faixa".
      if (!(s.min === 0 && s.max === 0) && s.min < s.max) {
        sig.min = s.min;
        sig.max = s.max;
      }
      sig.status = 'provavel';
      signals.push(sig);
    }
  }
  return { signals, avisos };
}

/**
 * Junta os sinais num perfil (cópia): acrescenta ao can_listen que já existe, sem repetir id, e põe a velocidade da
 * rede se ela for dada e o perfil não tiver.
 */
export function juntarNoPerfil(perfil, signals, kbps = null) {
  const novo = structuredClone(perfil);
  const atual = novo.can_listen ?? {};
  novo.can_listen = { ...atual, signals: [...(atual.signals ?? []), ...signals] };
  if (kbps != null && atual.bitrate_kbps == null) novo.can_listen = { bitrate_kbps: kbps, ...novo.can_listen };
  return novo;
}

/** Ids de saída que o perfil já usa (PIDs e sinais CAN), para os sinais novos não repetirem. */
export function idsDoPerfil(perfil) {
  const ids = [];
  for (const lista of Object.values(perfil?.pids ?? {})) {
    for (const p of Array.isArray(lista) ? lista : []) {
      if (p.formula != null) ids.push(p.id);
      for (const o of p.outputs ?? []) ids.push(o.id);
    }
  }
  for (const s of perfil?.can_listen?.signals ?? []) ids.push(s.id);
  return ids;
}
