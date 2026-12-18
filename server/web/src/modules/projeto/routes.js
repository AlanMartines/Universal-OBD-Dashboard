// Área pública do projeto: apresentação (/projeto), propósito (/sobre), a placa da escuta CAN em 3D (/projeto/placa) e
// a galeria dos perfis de carro (/projeto/perfis) com a importação de DBC (/projeto/perfis/dbc).
// Não pede login e não mostra dado de ninguém: só o que já está no repositório público.
import { readFileSync } from 'node:fs';

export const REPO_URL = 'https://github.com/AlanMartines/Universal-OBD-Dashboard';
export const PLACA_URL = `${REPO_URL}/tree/master/veiculos/fiat-uno-vivace-2012/placa`;
export const PCB_URL = `${REPO_URL}/tree/master/veiculos/fiat-uno-vivace-2012/placa-pcb`;

// Formulário de contribuição (issue form) e guia do formato dos perfis.
export const PERFIL_FORM_URL = `${REPO_URL}/issues/new?template=novo-perfil.yml`;
export const PERFIL_GUIA_URL = `${REPO_URL}/blob/master/docs/criar-perfil.md`;

const PAGE = { publicPage: true, repoUrl: REPO_URL, placaUrl: PLACA_URL, pcbUrl: PCB_URL, pageCss: ['/modules/projeto/projeto.css'] };

/** Galeria gerada por scripts/galeria-perfis.mjs a partir de app/src/main/assets/profiles (o teste confere a cópia). */
export function loadPerfis() {
  const lista = JSON.parse(readFileSync(new URL('./perfis.json', import.meta.url), 'utf8'));
  return lista.map((p) => ({
    ...p,
    download: `/modules/projeto/perfis/${p.arquivo}`,
    // A página do carro na área Veículos (/projeto/veiculos/<pasta do carro>) e a aba do mapa da rede
    pastaUrl: p.pasta ? `/projeto/veiculos/${p.pasta}` : null,
    mapaCanUrl: p.mapaCan && p.pasta ? `/projeto/veiculos/${p.pasta}#mapa` : null,
    tanque: p.tanqueL == null ? null : String(p.tanqueL).replace('.', ','),
  }));
}

export default function projetoRoutes(app) {
  const perfis = loadPerfis();
  app.get('/projeto', async (_request, reply) => reply.view('modules/projeto/views/projeto.hbs', {
    ...PAGE, title: 'O projeto', activeTab: 'projeto',
  }));

  app.get('/sobre', async (_request, reply) => reply.view('modules/projeto/views/sobre.hbs', {
    ...PAGE, title: 'Sobre', activeTab: 'sobre',
  }));

  app.get('/projeto/perfis', async (_request, reply) => reply.view('modules/projeto/views/perfis.hbs', {
    ...PAGE,
    title: 'Perfis de carro',
    activeTab: 'perfis',
    pageCss: ['/modules/projeto/projeto.css', '/modules/notas/notas.css'],
    perfis,
    totalPids: perfis.reduce((t, p) => t + p.pids, 0),
    comCan: perfis.filter((p) => p.can).length,
    formUrl: PERFIL_FORM_URL,
    guiaUrl: PERFIL_GUIA_URL,
  }));

  // Importação de DBC: o arquivo é lido no navegador (public/dbc.mjs, o mesmo módulo do scripts/dbc-para-perfil.mjs);
  // nada é enviado ao servidor. Sai um perfil para colar no app (Ajustes → Veículo → Importar perfil JSON).
  app.get('/projeto/perfis/dbc', async (_request, reply) => reply.view('modules/projeto/views/dbc.hbs', {
    ...PAGE,
    title: 'Importar DBC',
    opendbcUrl: 'https://github.com/commaai/opendbc',
    activeTab: 'perfis',
    pageModules: ['/modules/projeto/dbc-pagina.mjs'],
    guiaUrl: PERFIL_GUIA_URL,
    velocidades: ['33.3', '50', '83.3', '95.2', '100', '125', '250', '500'].map((v) => ({ valor: v, texto: v.replace('.', ',') })),
  }));

  // ?versao=sn65 mostra a versão alternativa, com o SN65HVD230 no lugar do TJA1050; qualquer outro valor, a principal.
  // ?placa=pcb troca a placa perfurada pela PCB de duas faces (versão 2, para fábrica): na versão TJA1050, a PCB do
  // KiCad (placa-pcb/); com ?versao=sn65, a PCB do KiCad da versão SN65HVD230 (placa-pcb/sn65/).
  // ?placa=kicad mostra a placa ilhada desenhada no KiCad (placa-pcb/ilhada/, versão TJA1050): o modelo fiel para
  // soldar, com cada peça no furo exato, as trilhas e os fios, exportado pelo próprio projeto KiCad.
  app.get('/projeto/placa', async (request, reply) => {
    const kicad = request.query?.placa === 'kicad';
    const pcb = request.query?.placa === 'pcb';
    const sn65 = !kicad && request.query?.versao === 'sn65';
    if (kicad) {
      return reply.view('modules/projeto/views/placa.hbs', {
        ...PAGE,
        title: 'Placa em 3D',
        activeTab: 'placa',
        kicad,
        transceptor: 'TJA1050',
        ilhadaUrl: `${PCB_URL}/ilhada`,
        pageModules: ['/modules/projeto/placa-kicad.mjs'],
      });
    }
    return reply.view('modules/projeto/views/placa.hbs', {
      ...PAGE,
      title: 'Placa em 3D',
      activeTab: 'placa',
      sn65,
      pcb,
      transceptor: sn65 ? 'SN65HVD230' : 'TJA1050',
      // Posições geradas por veiculos/fiat-uno-vivace-2012/placa/gerar_3d.py (o teste confere se a cópia está igual);
      // placa3d.mjs monta as peças com detalhe usando o Three.js local.
      pageScripts: [sn65 ? '/modules/projeto/modelo3d-sn65-dados.js' : '/modules/projeto/modelo3d-dados.js'],
      pageModules: ['/modules/projeto/placa3d.mjs'],
    });
  });
}
