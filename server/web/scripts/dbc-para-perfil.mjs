// Converte um DBC nos sinais do bloco can_listen do perfil (forma por bits), com o mesmo módulo da página
// /projeto/perfis/dbc (src/modules/projeto/public/dbc.mjs). Só leitura: nada é transmitido para o carro.
//
//   node scripts/dbc-para-perfil.mjs carro.dbc --lista
//       mensagens e sinais do arquivo
//   node scripts/dbc-para-perfil.mjs carro.dbc [--quadros 1A0,3C0] [--sinais ESP_v_Signal,...] [--kbps 500]
//       imprime o bloco can_listen
//   node scripts/dbc-para-perfil.mjs carro.dbc --perfil base.json --saida novo.json [--quadros ...] [--sinais ...]
//       junta os sinais num perfil e confere o resultado com o validador
//
// Os sinais saem como "provavel": confira cada um no carro antes de confiar.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { idsDoPerfil, juntarNoPerfil, lerDbc, motivoFora, paraPerfil, textoDoArquivo } from '../src/modules/projeto/public/dbc.mjs';
import { validarPerfil } from './validar-perfis.mjs';

/** Argumentos → { arquivo, lista, quadros, sinais, kbps, perfil, saida }. */
export function lerArgumentos(argv) {
  const op = { arquivo: null, lista: false, quadros: null, sinais: null, kbps: null, perfil: null, saida: null };
  const lista = (v) => new Set(String(v ?? '').split(',').map((x) => x.trim()).filter(Boolean));
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--lista') op.lista = true;
    else if (a === '--quadros') op.quadros = new Set([...lista(argv[++i])].map((x) => x.toUpperCase().replace(/^0X/, '').replace(/^0+(?=.)/, '')));
    else if (a === '--sinais') op.sinais = lista(argv[++i]);
    else if (a === '--kbps') op.kbps = Number(String(argv[++i]).replace(',', '.'));
    else if (a === '--perfil') op.perfil = argv[++i];
    else if (a === '--saida') op.saida = argv[++i];
    else if (a.startsWith('--')) throw new Error(`opção desconhecida: ${a}`);
    else op.arquivo = a;
  }
  if (!op.arquivo) throw new Error('falta o arquivo .dbc');
  if (op.kbps != null && !(op.kbps > 0 && op.kbps <= 1000)) throw new Error('--kbps fora de 0 a 1000');
  if (op.saida && !op.perfil) throw new Error('--saida precisa de --perfil');
  return op;
}

/** O que o script faz, sem ler nem gravar arquivo: { texto, perfil, avisos }. */
export function converter(textoDbc, op, perfilBase = null) {
  const dbc = lerDbc(textoDbc);
  const semZeros = (f) => f.replace(/^0+(?=.)/, '');
  const escolha = (msg, s) => (!op.quadros || op.quadros.has(semZeros(msg.frame))) && (!op.sinais || op.sinais.has(s.nome));
  if (op.lista) {
    const linhas = [];
    for (const msg of dbc.mensagens) {
      linhas.push(`${msg.frame} ${msg.nome} (${msg.dlc} bytes)${msg.comentario ? ` - ${msg.comentario}` : ''}`);
      for (const s of msg.sinais) {
        const fora = motivoFora(s);
        const mux = s.multiplexador ? ' [seletor]' : s.multiplexValor != null ? ` [m${s.multiplexValor}]` : '';
        linhas.push(`  ${s.nome}: ${s.startBit}|${s.bitLength} ${s.ordem}${s.signed ? ' com sinal' : ''} ×${s.factor} ${s.offset < 0 ? '-' : '+'}${Math.abs(s.offset)}`
          + `${s.unidade ? ` ${s.unidade}` : ''}${mux}${fora ? ` (fica de fora: ${fora})` : ''}`);
      }
    }
    return { texto: `${linhas.join('\n')}\n`, perfil: null, avisos: dbc.avisos };
  }
  const { signals, avisos } = paraPerfil(dbc, { escolha, idsOcupados: idsDoPerfil(perfilBase) });
  const todos = [...dbc.avisos, ...avisos];
  if (!signals.length) todos.push('nenhum sinal escolhido');
  if (perfilBase) {
    const perfil = juntarNoPerfil(perfilBase, signals, op.kbps);
    return { texto: `${JSON.stringify(perfil, null, 2)}\n`, perfil, avisos: todos };
  }
  const bloco = op.kbps != null ? { bitrate_kbps: op.kbps, signals } : { signals };
  return { texto: `${JSON.stringify({ can_listen: bloco }, null, 2)}\n`, perfil: null, avisos: todos };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const op = lerArgumentos(process.argv.slice(2));
    const texto = textoDoArquivo(readFileSync(op.arquivo));
    const base = op.perfil ? JSON.parse(readFileSync(op.perfil, 'utf8')) : null;
    const r = converter(texto, op, base);
    for (const a of r.avisos) console.error(`aviso: ${a}`);
    if (r.perfil) {
      const erros = validarPerfil(r.perfil);
      if (erros.length) throw new Error(`o perfil não passou no validador:\n  ${erros.join('\n  ')}`);
    }
    if (op.saida) {
      writeFileSync(op.saida, r.texto);
      console.error(`ok: ${op.saida}`);
    } else {
      process.stdout.write(r.texto);
    }
  } catch (e) {
    console.error(`erro: ${e.message}`);
    process.exit(1);
  }
}
