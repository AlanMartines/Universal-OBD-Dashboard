// Página /projeto/perfis/dbc: lê o DBC no navegador (nada vai ao servidor), lista as mensagens e os sinais, e monta o
// perfil com os escolhidos pelo mesmo módulo do script de linha de comando (dbc.mjs). A tabela é montada com
// createElement e textContent (CSP).
import {
  idsDoPerfil, juntarNoPerfil, lerDbc, motivoFora, paraId, paraPerfil, textoDoArquivo,
} from './dbc.mjs';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, texto) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (texto != null) e.textContent = texto;
  return e;
};

const estado = { dbc: null, nomeDbc: '', base: null, escolhidos: new Set(), linhas: [] };
const chave = (msg, s) => `${msg.dbcId}:${s.nome}`;
const num = (n) => String(n).replace('.', ',');

async function lerArquivo(input) {
  const f = input.files?.[0];
  if (!f) return null;
  return { nome: f.name, bytes: new Uint8Array(await f.arrayBuffer()) };
}

/** Perfil de partida: o escolhido ou o genérico com id e nome novos (para não tomar o lugar do genérico no app). */
async function perfilBase() {
  const arq = await lerArquivo($('dbc-perfil'));
  if (arq) return JSON.parse(textoDoArquivo(arq.bytes));
  const r = await fetch('/modules/projeto/perfis/generic_obd2.json');
  const g = await r.json();
  const nome = estado.nomeDbc.replace(/\.dbc$/i, '');
  return { ...g, profile_id: `dbc_${paraId(nome)}`.slice(0, 60), vehicle_name: `Importado de ${estado.nomeDbc}` };
}

function motivo(msg, s) {
  const fora = motivoFora(s);
  if (fora) return fora;
  if (s.multiplexValor != null && !msg.sinais.some((x) => x.multiplexador)) return 'multiplexado, mas a mensagem não tem seletor (M)';
  return null;
}

function linhaSinal(msg, s) {
  const tr = el('tr');
  const fora = motivo(msg, s);
  const tdC = el('td');
  const cb = el('input', 'form-check-input');
  cb.type = 'checkbox';
  cb.disabled = Boolean(fora);
  cb.checked = estado.escolhidos.has(chave(msg, s));
  cb.setAttribute('aria-label', `Escolher ${s.nome}`);
  cb.addEventListener('change', () => {
    if (cb.checked) estado.escolhidos.add(chave(msg, s));
    else estado.escolhidos.delete(chave(msg, s));
    atualizar();
  });
  tdC.append(cb);
  const tdQ = el('td');
  tdQ.append(el('code', 'small', msg.frame));
  const tdS = el('td');
  tdS.append(el('span', 'fw-semibold', s.nome));
  if (s.multiplexador) tdS.append(' ', el('span', 'badge text-bg-secondary', 'seletor'));
  if (s.multiplexValor != null) tdS.append(' ', el('span', 'badge text-bg-info', `m${s.multiplexValor}`));
  if (s.comentario) tdS.append(el('br'), el('span', 'small text-body-secondary', s.comentario));
  if (s.valores) tdS.append(el('br'), el('span', 'small text-body-secondary', Object.entries(s.valores).map(([k, v]) => `${k} = ${v}`).join('; ')));
  if (fora) tdS.append(el('br'), el('span', 'small text-danger', `Fica de fora: ${fora}`));
  const tdB = el('td', 'text-nowrap');
  tdB.append(el('span', 'font-telemetry', `${s.startBit}|${s.bitLength}`), el('br'), el('span', 'small text-body-secondary', s.ordem));
  const tdV = el('td', 'text-nowrap');
  tdV.append(el('span', 'font-telemetry', `× ${num(s.factor)} ${s.offset < 0 ? '−' : '+'} ${num(Math.abs(s.offset))}`));
  if (s.signed) tdV.append(el('br'), el('span', 'small text-body-secondary', 'com sinal'));
  tr.append(tdC, tdQ, tdS, tdB, tdV, el('td', null, s.unidade || '—'));
  return { tr, cb, texto: `${msg.frame} ${msg.nome} ${s.nome} ${s.comentario}`.toLowerCase(), msg, s };
}

function montarTabela() {
  const corpo = $('dbc-corpo');
  corpo.replaceChildren();
  estado.linhas = [];
  for (const msg of estado.dbc.mensagens) {
    const cab = el('tr', 'dbc-mensagem');
    const td = el('th');
    td.scope = 'rowgroup';
    td.colSpan = 6;
    td.append(el('code', null, msg.frame), ' ', el('span', null, msg.nome), ' ', el('span', 'small text-body-secondary', `${msg.dlc} bytes${msg.extendido ? ', 29 bits' : ''}${msg.comentario ? ` · ${msg.comentario}` : ''}`));
    cab.append(td);
    corpo.append(cab);
    const filhos = msg.sinais.map((s) => linhaSinal(msg, s));
    filhos.forEach((f) => corpo.append(f.tr));
    estado.linhas.push({ cab, filhos, texto: `${msg.frame} ${msg.nome}`.toLowerCase() });
  }
  filtrar();
}

function filtrar() {
  const q = $('dbc-filtro').value.trim().toLowerCase();
  for (const g of estado.linhas) {
    const msgBate = !q || g.texto.includes(q);
    let algum = false;
    for (const f of g.filhos) {
      const ver = msgBate || f.texto.includes(q);
      f.tr.hidden = !ver;
      algum ||= ver;
    }
    g.cab.hidden = !algum;
  }
}

function resultado() {
  const escolha = (msg, s) => estado.escolhidos.has(chave(msg, s));
  const { signals, avisos } = paraPerfil(estado.dbc, { escolha, idsOcupados: idsDoPerfil(estado.base) });
  const kbps = $('dbc-kbps').value ? Number($('dbc-kbps').value) : null;
  return { perfil: juntarNoPerfil(estado.base, signals, kbps), signals, avisos: [...estado.dbc.avisos, ...avisos] };
}

function atualizar() {
  $('dbc-contagem').textContent = String(estado.escolhidos.size);
  const r = resultado();
  const lista = $('dbc-avisos');
  lista.replaceChildren(...r.avisos.map((a) => el('li', null, a)));
  lista.hidden = !r.avisos.length;
  const vazio = !r.signals.length;
  for (const id of ['dbc-baixar', 'dbc-copiar', 'dbc-baixar-bloco']) $(id).disabled = vazio;
  $('dbc-situacao').textContent = vazio
    ? 'Escolha ao menos um sinal na tabela.'
    : `${r.signals.length} ${r.signals.length === 1 ? 'sinal' : 'sinais'} no perfil ${r.perfil.profile_id} (${r.perfil.vehicle_name}).`;
}

function baixar(nome, texto) {
  const url = URL.createObjectURL(new Blob([texto], { type: 'application/json' }));
  const a = el('a');
  a.href = url;
  a.download = nome;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function carregar() {
  const situacao = $('dbc-situacao');
  try {
    const arq = await lerArquivo($('dbc-arquivo'));
    if (!arq) return;
    estado.nomeDbc = arq.nome;
    estado.dbc = lerDbc(textoDoArquivo(arq.bytes));
    estado.base = await perfilBase();
    estado.escolhidos.clear();
    montarTabela();
    $('dbc-sinais').hidden = false;
    $('dbc-resultado').hidden = false;
    atualizar();
  } catch (e) {
    $('dbc-resultado').hidden = false;
    situacao.textContent = `Não deu para ler: ${e.message}`;
  }
}

$('dbc-arquivo').addEventListener('change', carregar);
$('dbc-perfil').addEventListener('change', async () => {
  if (!estado.dbc) return;
  try {
    estado.base = await perfilBase();
    atualizar();
  } catch (e) {
    $('dbc-situacao').textContent = `O perfil não é um JSON válido: ${e.message}`;
  }
});
$('dbc-kbps').addEventListener('change', () => estado.dbc && atualizar());
$('dbc-filtro').addEventListener('input', filtrar);
$('dbc-marcar').addEventListener('click', () => {
  for (const g of estado.linhas) {
    for (const f of g.filhos) {
      if (!f.tr.hidden && !f.cb.disabled) {
        f.cb.checked = true;
        estado.escolhidos.add(chave(f.msg, f.s));
      }
    }
  }
  atualizar();
});
$('dbc-desmarcar').addEventListener('click', () => {
  estado.escolhidos.clear();
  for (const g of estado.linhas) g.filhos.forEach((f) => { f.cb.checked = false; });
  atualizar();
});
$('dbc-baixar').addEventListener('click', () => {
  const { perfil } = resultado();
  baixar(`${perfil.profile_id}.json`, `${JSON.stringify(perfil, null, 2)}\n`);
});
$('dbc-baixar-bloco').addEventListener('click', () => {
  const { perfil } = resultado();
  baixar(`${perfil.profile_id}-can_listen.json`, `${JSON.stringify({ can_listen: perfil.can_listen }, null, 2)}\n`);
});
$('dbc-copiar').addEventListener('click', async () => {
  const { perfil } = resultado();
  try {
    await navigator.clipboard.writeText(JSON.stringify(perfil, null, 2));
    $('dbc-situacao').textContent = 'Perfil copiado. Cole no app em Importar perfil JSON.';
  } catch {
    $('dbc-situacao').textContent = 'O navegador não deixou copiar: use Baixar o perfil.';
  }
});
