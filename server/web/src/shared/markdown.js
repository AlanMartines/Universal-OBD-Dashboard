// Markdown leve para as notas de cada carro (README.md e ligacao-can.md da pasta veiculos/<carro>/), renderizado no
// servidor: o painel não usa CDN nem innerHTML, e as páginas só recebem HTML pronto. Todo texto é escapado antes das
// marcações; só entram links http(s), âncoras da própria página e imagens que o gerador copiou para o painel.
// Cobre o que as notas usam: títulos, parágrafos, listas, tabelas, citações, blocos de código, linha, negrito,
// itálico, código, links e imagens. HTML cru e comentários não passam.

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const DESFAZ = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);

/** Âncora no estilo do GitHub: minúsculas, sem pontuação, espaços viram hífens (acentos ficam). */
export function ancora(texto) {
  return texto.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s/g, '-');
}

/**
 * Resolve o destino de um link ou imagem.
 * - http(s): fica como está; #âncora: fica na página;
 * - caminho relativo: a imagem copiada para o painel (imagens[caminho]) ou o arquivo no repositório (base + caminho);
 * - qualquer outro esquema (javascript:, data:, mailto:...): recusado (null).
 */
function destino(url, { base, imagens = {} }, imagem) {
  const u = url.trim().replace(/^<|>$/g, '');
  if (/^https?:\/\//i.test(u)) return imagem ? null : u;
  if (u.startsWith('#')) return imagem ? null : u;
  if (/^[a-z][a-z0-9+.-]*:/i.test(u) || u.startsWith('//')) return null;
  const [caminho, hash = ''] = u.split('#');
  const limpo = caminho.replace(/^\.\//, '');
  if (imagem) return imagens[limpo] ?? null;
  if (!base) return null;
  // Resolve ../ contra a pasta do carro no repositório
  const partes = base.replace(/\/$/, '').split('/');
  for (const p of limpo.split('/')) {
    if (p === '..') partes.pop();
    else if (p && p !== '.') partes.push(p);
  }
  return partes.join('/') + (hash ? `#${hash}` : '');
}

/** Marcações de linha sobre o texto já escapado. */
function inline(texto, opts) {
  const codigos = [];
  // Código primeiro: o que está dentro não vira marcação
  let s = escapeHtml(texto).replace(/`([^`]+)`/g, (_, c) => {
    codigos.push(`<code>${c}</code>`);
    return `\u0000${codigos.length - 1}\u0000`;
  });
  // Desfaz o escape numa passada só: "&amp;lt;" volta a "&lt;", nunca a "<"
  const desfaz = (t) => t.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => DESFAZ[e]);
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, alt, url) => {
    const src = destino(desfaz(url), opts, true);
    return src ? `<img class="md-img" src="${escapeHtml(src)}" alt="${alt}" loading="lazy">` : alt;
  });
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, rotulo, url) => {
    const href = destino(desfaz(url), opts, false);
    if (!href) return rotulo;
    const fora = /^https?:/i.test(href);
    return `<a href="${escapeHtml(href)}"${fora ? ' target="_blank" rel="noopener noreferrer"' : ''}>${rotulo}</a>`;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\w*])\*([^*\s][^*]*)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/(^|[^\w])_([^_\s][^_]*)_(?!\w)/g, '$1<em>$2</em>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => codigos[Number(i)]);
}

/** Tira os comentários HTML, inclusive um sem fechamento, até não sobrar nenhum "<!--" (o texto ainda é escapado depois). */
function semComentarios(texto) {
  let s = texto;
  let antes;
  do {
    antes = s;
    s = s.replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  } while (s !== antes);
  return s;
}

const celulas = (linha) => linha.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));

/**
 * Converte markdown em HTML seguro.
 * @param {string} md
 * @param {{ base?: string, imagens?: Record<string,string>, nivel?: number }} opts
 *   base: URL da pasta no repositório (links relativos); imagens: caminho relativo → URL servida pelo painel;
 *   nivel: quanto somar aos títulos (1 faz o "#" virar h2, porque a página já tem o h1).
 */
export function renderMarkdown(md, opts = {}) {
  const nivel = opts.nivel ?? 1;
  const linhas = semComentarios(String(md).replace(/\r\n?/g, '\n')).split('\n');
  const out = [];
  let i = 0;
  const vazia = (l) => /^\s*$/.test(l);
  const inicioBloco = (l) => /^(#{1,6}\s|```|>|\s*([-*+]|\d+[.)])\s|\|.*\||\s*(-{3,}|\*{3,})\s*$)/.test(l);
  while (i < linhas.length) {
    const l = linhas[i];
    if (vazia(l)) { i += 1; continue; }
    let m;
    if ((m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l))) {
      const n = Math.min(6, m[1].length + nivel);
      out.push(`<h${n} id="${escapeHtml(ancora(m[2]))}">${inline(m[2], opts)}</h${n}>`);
      i += 1;
    } else if (/^```/.test(l)) {
      const corpo = [];
      i += 1;
      while (i < linhas.length && !/^```/.test(linhas[i])) corpo.push(linhas[i++]);
      i += 1;
      out.push(`<pre class="md-pre"><code>${escapeHtml(corpo.join('\n'))}</code></pre>`);
    } else if (/^\s*(-{3,}|\*{3,})\s*$/.test(l)) {
      out.push('<hr>');
      i += 1;
    } else if (/^>/.test(l)) {
      const corpo = [];
      while (i < linhas.length && /^>/.test(linhas[i])) corpo.push(linhas[i++].replace(/^>\s?/, ''));
      out.push(`<blockquote class="md-quote">${renderMarkdown(corpo.join('\n'), opts)}</blockquote>`);
    } else if (/^\|.*\|\s*$/.test(l) && i + 1 < linhas.length && /^\|?\s*:?-{3,}/.test(linhas[i + 1])) {
      const cab = celulas(l);
      i += 2;
      const corpo = [];
      while (i < linhas.length && /^\|.*\|\s*$/.test(linhas[i])) corpo.push(celulas(linhas[i++]));
      out.push('<div class="table-responsive"><table class="table table-sm table-striped table-hover md-tabela">'
        + `<thead class="table-dark"><tr>${cab.map((c) => `<th scope="col">${inline(c, opts)}</th>`).join('')}</tr></thead>`
        + `<tbody>${corpo.map((r) => `<tr>${r.map((c) => `<td>${inline(c, opts)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
    } else if ((m = /^\s*([-*+]|\d+[.)])\s/.exec(l))) {
      const ordenada = /\d/.test(m[1]);
      const itens = [];
      while (i < linhas.length && !vazia(linhas[i])) {
        const item = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(linhas[i]);
        if (item) itens.push(item[1]);
        else if (itens.length && !inicioBloco(linhas[i])) itens[itens.length - 1] += ` ${linhas[i].trim()}`;
        else break;
        i += 1;
      }
      const tag = ordenada ? 'ol' : 'ul';
      out.push(`<${tag}>${itens.map((t) => `<li>${inline(t, opts)}</li>`).join('')}</${tag}>`);
    } else {
      const corpo = [];
      while (i < linhas.length && !vazia(linhas[i]) && !(corpo.length && inicioBloco(linhas[i]))) corpo.push(linhas[i++].trim());
      out.push(`<p>${inline(corpo.join(' '), opts)}</p>`);
    }
  }
  return out.join('\n');
}
