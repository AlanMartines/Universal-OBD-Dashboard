#!/usr/bin/env node
// Monta o visualizador 3D da placa da escuta CAN como site estático, para o GitHub Pages.
// Usa os mesmos arquivos do painel (/projeto/placa): o modelo placa.hbs, os visores placa3d.mjs e placa-kicad.mjs, os
// dados gerados por gerar_3d.py, o GLB da KiCad, o CSS do painel e as bibliotecas de node_modules (sem CDN).
// Cada variante do painel vira uma página: index (ilhada TJA1050), sn65, pcb, pcb-sn65 e kicad.
//
// Uso: node scripts/pages-placa.mjs <pasta de saída>   (rodar em server/web, depois do npm ci)
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Handlebars from 'handlebars';
import { PCB_URL, PLACA_URL, REPO_URL } from '../src/modules/projeto/routes.js';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(WEB, 'src');
const NODE = join(WEB, 'node_modules');
if (!process.argv[2]) {
  console.error('Uso: node scripts/pages-placa.mjs <pasta de saída>');
  process.exit(2);
}
const OUT = resolve(process.argv[2]);

// Endereço do painel → arquivo no repositório (as mesmas pastas que o app.js serve).
const ORIGENS = [
  ['/static/', join(SRC, 'shared/public')],
  ['/assets/', join(SRC, 'shared/public/assets')],
  ['/vendor/bootstrap/', join(NODE, 'bootstrap/dist')],
  ['/vendor/fontawesome/', join(NODE, '@fortawesome/fontawesome-free')],
  ['/vendor/three/', join(NODE, 'three/build')],
  ['/vendor/inter/', join(NODE, '@fontsource-variable/inter/files')],
];
function origem(url) {
  const m = /^\/modules\/([a-z0-9-]+)\/(.+)$/.exec(url);
  if (m) return join(SRC, 'modules', m[1], 'public', m[2]);
  const o = ORIGENS.find(([prefixo]) => url.startsWith(prefixo));
  if (!o) throw new Error(`Sem origem para ${url}`);
  return join(o[1], url.slice(o[0].length));
}

// Endereço absoluto do painel → relativo a partir do arquivo em `de` (caminho do site, ex.: static/css/layout.css).
const relativo = (de, url) => posix.relative(posix.dirname(`/${de}`), url) || '.';

const copiados = new Set();
function copiar(url, transformar) {
  if (copiados.has(url)) return;
  copiados.add(url);
  const de = origem(url);
  if (!existsSync(de)) throw new Error(`Arquivo ausente: ${de} (${url})`);
  const para = join(OUT, url.slice(1));
  mkdirSync(dirname(para), { recursive: true });
  if (!transformar) { copyFileSync(de, para); return; }
  writeFileSync(para, transformar(readFileSync(de, 'utf8'), url.slice(1)));
}

// CSS: cada url('/...') vira relativo, e o arquivo citado é copiado junto.
function css(texto, de) {
  return texto.replace(/url\((['"]?)(\/[^'")]+)\1\)/g, (_, aspas, url) => {
    copiar(url);
    return `url(${aspas}${relativo(de, url)}${aspas})`;
  });
}
// Módulos: o Three.js local passa a ser pedido pelo caminho relativo.
function modulo(texto, de) {
  return texto.replace(/(from\s+')(\/vendor\/three\/[^']+)(')/g, (_, a, url, b) => {
    copiar(url);
    return `${a}${relativo(de, url)}${b}`;
  });
}

// Página de cada variante, com os mesmos parâmetros da rota /projeto/placa.
const VARIANTES = [
  { arquivo: 'index.html', titulo: 'Placa ilhada (TJA1050)', dados: { sn65: false, pcb: false } },
  { arquivo: 'sn65.html', titulo: 'Placa ilhada (SN65HVD230)', dados: { sn65: true, pcb: false } },
  { arquivo: 'pcb.html', titulo: 'PCB de fábrica (TJA1050)', dados: { sn65: false, pcb: true } },
  { arquivo: 'pcb-sn65.html', titulo: 'PCB de fábrica (SN65HVD230)', dados: { sn65: true, pcb: true } },
  { arquivo: 'kicad.html', titulo: 'Placa ilhada no KiCad', dados: { kicad: true } },
];
function paginaDe(query) {
  const q = new URLSearchParams(query.replaceAll('&amp;', '&'));
  if (q.get('placa') === 'kicad') return 'kicad.html';
  const pcb = q.get('placa') === 'pcb';
  const sn65 = q.get('versao') === 'sn65';
  return VARIANTES.find((v) => !v.dados.kicad && v.dados.pcb === pcb && v.dados.sn65 === sn65).arquivo;
}

const hbs = Handlebars.create();
hbs.registerHelper('asset', (url) => {
  const texto = String(url ?? '');
  if (texto.startsWith('/')) copiar(texto);
  return texto.replace(/^\//, '');
});
const corpo = hbs.compile(readFileSync(join(SRC, 'modules/projeto/views/placa.hbs'), 'utf8'));

function pagina({ titulo, dados }) {
  const kicad = !!dados.kicad;
  const scripts = kicad ? [] : [dados.sn65 ? '/modules/projeto/modelo3d-sn65-dados.js' : '/modules/projeto/modelo3d-dados.js'];
  const modulos = [kicad ? '/modules/projeto/placa-kicad.mjs' : '/modules/projeto/placa3d.mjs'];
  scripts.forEach((s) => copiar(s));
  modulos.forEach((m) => copiar(m, modulo));
  const html = corpo({
    ...dados,
    repoUrl: REPO_URL,
    placaUrl: PLACA_URL,
    pcbUrl: PCB_URL,
    transceptor: dados.sn65 ? 'SN65HVD230' : 'TJA1050',
    ilhadaUrl: `${PCB_URL}/ilhada`,
  }).replace(/href="\/projeto\/placa(\?[^"]*)?"/g, (_, q) => `href="${paginaDe(q || '')}"`);
  if (/(href|src)="\//.test(html)) throw new Error(`Endereço absoluto sobrando em ${titulo}`);
  const rel = (url) => url.slice(1);
  return `<!doctype html>
<html lang="pt-BR" data-bs-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${titulo} · Placa da escuta CAN em 3D</title>
<meta name="description" content="Modelo 3D interativo da placa da escuta CAN do Universal OBD Dashboard: ESP32, transceptor CAN e conversor RT8272.">
<link rel="icon" type="image/svg+xml" href="assets/favicons/favicon.svg">
<link rel="icon" type="image/png" sizes="32x32" href="assets/favicons/favicon-32x32.png">
<script src="static/js/theme.js"></script>
<link rel="stylesheet" href="vendor/bootstrap/css/bootstrap.min.css">
<link rel="stylesheet" href="vendor/fontawesome/css/all.min.css">
<link rel="stylesheet" href="static/css/tokens.css">
<link rel="stylesheet" href="static/css/layout.css">
<link rel="stylesheet" href="static/css/components.css">
<link rel="stylesheet" href="modules/projeto/projeto.css">
</head>
<body>
<header class="auth-header gap-2">
  <a class="sidebar-link-plain" href="index.html"><img class="brand-logo" src="assets/logos/eletroinfo.svg" alt=""><span class="d-none d-sm-inline">Telemetria OBD</span></a>
  <nav class="public-nav ms-auto d-flex align-items-center gap-1 gap-sm-2" aria-label="Projeto">
    <a class="btn btn-sm btn-secondary" href="index.html" title="Placa 3D" aria-current="page"><i class="fa-solid fa-cube" aria-hidden="true"></i><span class="d-none d-lg-inline ms-1">Placa 3D</span></a>
    <a class="btn btn-sm btn-outline-secondary" href="${REPO_URL}" target="_blank" rel="noopener" title="GitHub"><i class="fa-brands fa-github" aria-hidden="true"></i><span class="d-none d-lg-inline ms-1">GitHub</span></a>
    <button class="btn topbar-btn" type="button" data-theme-toggle aria-label="Tema">
      <i class="fa-solid fa-fw fa-circle-half-stroke" data-theme-icon aria-hidden="true"></i>
    </button>
  </nav>
</header>
<main class="public-main">
${html}
<p class="small text-body-secondary mt-3 mb-0">Versão estática do visualizador do painel, gerada a partir do <a href="${REPO_URL}" target="_blank" rel="noopener">repositório</a>.</p>
</main>
<script src="vendor/bootstrap/js/bootstrap.bundle.min.js"></script>
${scripts.map((s) => `<script src="${rel(s)}"></script>`).join('\n')}
${modulos.map((m) => `<script type="module" src="${rel(m)}"></script>`).join('\n')}
</body>
</html>
`;
}

// Só apaga uma pasta vazia ou montada por este script (com o .nojekyll): nunca outra pasta passada por engano.
if (existsSync(OUT) && readdirSync(OUT).length && !existsSync(join(OUT, '.nojekyll'))) {
  console.error(`A pasta ${OUT} já tem arquivos e não foi montada por este script; escolha outra.`);
  process.exit(2);
}
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
// three.module.js importa ./three.core.js pelo caminho relativo: vai junto.
for (const url of ['/static/js/theme.js', '/vendor/bootstrap/js/bootstrap.bundle.min.js', '/assets/logos/eletroinfo.svg', '/vendor/three/three.core.js',
  '/assets/favicons/favicon.svg', '/assets/favicons/favicon-32x32.png']) copiar(url);
for (const url of ['/vendor/bootstrap/css/bootstrap.min.css', '/static/css/tokens.css', '/static/css/layout.css',
  '/static/css/components.css', '/modules/projeto/projeto.css']) copiar(url, css);
// Font Awesome: o CSS cita as fontes por caminho relativo (../webfonts/); vão só as .woff2, como no painel.
copiar('/vendor/fontawesome/css/all.min.css');
for (const f of readdirSync(join(NODE, '@fortawesome/fontawesome-free/webfonts')).filter((n) => n.endsWith('.woff2'))) {
  copiar(`/vendor/fontawesome/webfonts/${f}`);
}
for (const v of VARIANTES) writeFileSync(join(OUT, v.arquivo), pagina(v));
writeFileSync(join(OUT, '.nojekyll'), '');
console.log(`ok: ${VARIANTES.length} páginas e ${copiados.size} arquivos em ${OUT}`);
