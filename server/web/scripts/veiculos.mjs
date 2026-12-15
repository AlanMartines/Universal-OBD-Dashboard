// Regrava a área Veículos do painel (/projeto/veiculos) a partir das pastas veiculos/<carro>/ do repositório. O
// contêiner web só enxerga server/web: cada carro com veiculo.json ganha src/modules/veiculos/carros/<carro>/ com a
// ficha (veiculo.json), as notas (README.md → notas.md), a ligação (ligacao-can.md → ligacao.md) e a lista das
// imagens que essas notas usam, copiadas para src/modules/veiculos/public/carros/<carro>/. O mapa.json da mesma
// pasta sai de tools/can-capture/mapa_conferencia.py. Pastas que começam com "_" são modelos. Rodar a cada mudança
// numa pasta de carro:
//   node scripts/veiculos.mjs
// O teste do painel falha se a cópia ficar diferente do que este script gera.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const RAIZ = resolve(here, '../../..');
export const VEICULOS = join(RAIZ, 'veiculos');
export const PASTA_CARROS = resolve(here, '../src/modules/veiculos/carros');
export const PASTA_IMAGENS = resolve(here, '../src/modules/veiculos/public/carros');
const URL_IMAGENS = '/modules/veiculos/carros';
const IMAGEM = /\.(svg|png|jpe?g|webp)$/i;
/** Os textos da pasta que viram abas: arquivo no repositório → nome da cópia. */
const TEXTOS = [['README.md', 'notas.md'], ['ligacao-can.md', 'ligacao.md']];

/** Pastas de carro: com veiculo.json, fora as de modelo ("_"). */
export function carros() {
  return readdirSync(VEICULOS).sort()
    .filter((n) => !n.startsWith('_') && existsSync(join(VEICULOS, n, 'veiculo.json')));
}

/** Imagens locais que um markdown usa (só dentro da pasta do carro e que existem). */
function imagensDe(md, pasta) {
  const achadas = [];
  for (const [, url] of md.matchAll(/!\[[^\]]*\]\(([^)\s]+)/g)) {
    const caminho = normalize(url.replace(/^\.\//, '')).split(sep).join('/');
    if (!IMAGEM.test(caminho) || caminho.startsWith('..') || /^[a-z]+:/i.test(caminho)) continue;
    const arquivo = join(pasta, caminho);
    if (existsSync(arquivo) && statSync(arquivo).isFile()) achadas.push(caminho);
  }
  return [...new Set(achadas)].sort();
}

/**
 * O que o script grava, por caminho absoluto: as cópias de cada carro (texto ou Buffer).
 * Recusa ficha sem nome: o card ficaria vazio.
 */
export function montarVeiculos() {
  const saida = new Map();
  for (const slug of carros()) {
    const pasta = join(VEICULOS, slug);
    const ficha = JSON.parse(readFileSync(join(pasta, 'veiculo.json'), 'utf8'));
    if (typeof ficha.nome !== 'string' || !ficha.nome.trim()) throw new Error(`veiculos/${slug}/veiculo.json sem "nome"`);
    const destino = join(PASTA_CARROS, slug);
    saida.set(join(destino, 'veiculo.json'), `${JSON.stringify(ficha, null, 1)}\n`);
    const imagens = {};
    for (const [origem, copia] of TEXTOS) {
      if (!existsSync(join(pasta, origem))) continue;
      const md = readFileSync(join(pasta, origem), 'utf8');
      saida.set(join(destino, copia), md);
      for (const img of imagensDe(md, pasta)) {
        imagens[img] = `${URL_IMAGENS}/${slug}/${img}`;
        saida.set(join(PASTA_IMAGENS, slug, img), readFileSync(join(pasta, img)));
      }
    }
    saida.set(join(destino, 'imagens.json'), `${JSON.stringify(imagens, null, 1)}\n`);
  }
  return saida;
}

/** Arquivos já gravados nas pastas do painel (fora o mapa.json, que é do mapa_conferencia.py). */
export function arquivosAtuais() {
  const lista = [];
  const andar = (d) => {
    if (!existsSync(d)) return;
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) andar(p);
      else if (n !== 'mapa.json' || !p.startsWith(PASTA_CARROS)) lista.push(p);
    }
  };
  andar(PASTA_CARROS);
  andar(PASTA_IMAGENS);
  return lista.sort();
}

/** Diferenças entre o que está gravado e o que o script geraria. */
export function conferir(saida = montarVeiculos()) {
  const velhos = [...saida].filter(([p, c]) => !existsSync(p) || !readFileSync(p).equals(Buffer.from(c))).map(([p]) => p);
  const sobrando = arquivosAtuais().filter((p) => !saida.has(p));
  return { velhos, sobrando };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const saida = montarVeiculos();
  const slugs = new Set(carros());
  for (const p of arquivosAtuais().filter((x) => !saida.has(x))) rmSync(p);
  // Pastas de carro que saíram do repositório (o mapa.json também vai junto)
  for (const base of [PASTA_CARROS, PASTA_IMAGENS]) {
    if (!existsSync(base)) continue;
    for (const n of readdirSync(base)) if (!slugs.has(n)) rmSync(join(base, n), { recursive: true, force: true });
  }
  for (const [p, c] of saida) {
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, c);
  }
  console.log('ok:', PASTA_CARROS, `(${slugs.size} ${slugs.size === 1 ? 'carro' : 'carros'})`);
}
