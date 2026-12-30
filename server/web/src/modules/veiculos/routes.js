// Área Veículos (/projeto/veiculos): um card por carro mapeado e, em /projeto/veiculos/<carro>, tudo o que é só dele
// em abas: Resumo, Perfil (do app), Mapa da rede e Medidas (o mapa de conferência), Ligação e Notas do carro.
// Pública, como o resto da área do projeto. Os dados vêm das pastas veiculos/<carro>/ do repositório, copiadas para
// carros/<carro>/ por scripts/veiculos.mjs (ficha, notas, ligação, imagens) e tools/can-capture/mapa_conferencia.py
// (mapa.json), só com contagens e exemplos fictícios. O antigo /projeto/conferencia leva para cá.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { REPO_URL, loadPerfis } from '../projeto/routes.js';
import { renderMarkdown } from '../../shared/markdown.js';

const CARROS = new URL('./carros/', import.meta.url);
export const MODELO_URL = `${REPO_URL}/tree/master/veiculos/_modelo`;
/** O markdown do mapa de um carro, no repositório. */
export const mapaUrl = (slug) => `${REPO_URL}/blob/master/veiculos/${slug}/mapa-can.md`;

const BADGE = {
  confirmado: 'text-bg-success',
  pendente: 'text-bg-warning',
  nao_verificado: 'text-bg-danger',
  constante: 'text-bg-secondary',
  sem_dados: 'text-bg-light',
  certo: 'text-bg-success',
  ajuste_fino: 'text-bg-info',
  corrigir: 'text-bg-danger',
  andamento: 'text-bg-warning',
};
/** Letra de cada situação na grade de bits: a cor nunca é o único sinal. */
const LETRA = { confirmado: 'C', pendente: 'P', nao_verificado: '?', constante: '·', sem_dados: '–' };
const num = (v) => String(v).replace('.', ',');
const arquivo = (slug, nome) => new URL(`${slug}/${nome}`, CARROS);
const lerTexto = (slug, nome) => (existsSync(arquivo(slug, nome)) ? readFileSync(arquivo(slug, nome), 'utf8') : null);
const lerJson = (slug, nome) => {
  const t = lerTexto(slug, nome);
  return t == null ? null : JSON.parse(t);
};

/** O mapa de conferência de um carro, pronto para a página (null se o carro não tem mapa). */
export function loadMapa(slug) {
  const d = lerJson(slug, 'mapa.json');
  if (!d) return null;
  return {
    ...d,
    inventario: { ...d.inventario, horas: num(d.inventario.horas), quadros: d.inventario.quadros.toLocaleString('pt-BR') },
    naoVerificados: d.contagem.find((c) => c.situacao === 'nao_verificado')?.bits ?? 0,
    contagem: d.contagem.map((c) => ({ ...c, badge: BADGE[c.situacao], letra: LETRA[c.situacao] })),
    ids: d.ids.map((i) => ({
      ...i,
      hz: i.hz == null ? null : num(i.hz),
      tamanho: i.tamanho.join('/'),
      sinais: i.sinais.map((s) => ({ ...s, badge: BADGE[s.situacao] })),
      grade: i.grade.map((b) => ({
        ...b,
        bits: b.bits.map((x) => ({ ...x, letra: LETRA[x.situacao] })),
      })),
    })),
    medidas: d.medidas.map((m) => ({ ...m, badge: BADGE[m.situacao] })),
    medidasContagem: d.medidasContagem.map((c) => ({ ...c, badge: BADGE[c.situacao] })),
    medidasCertas: d.medidas.filter((m) => m.situacao === 'certo').length,
  };
}

/**
 * Um carro inteiro: a ficha (completada pelo perfil do app), o mapa, as notas e a ligação já em HTML, e as abas que
 * ele tem. Carro, ano, motor, central e protocolo vêm do perfil quando a ficha aponta para ele; a ficha substitui.
 */
export function loadVeiculo(slug, perfis = loadPerfis()) {
  const ficha = lerJson(slug, 'veiculo.json');
  if (!ficha) return null;
  const perfil = ficha.perfil ? perfis.find((p) => p.id === ficha.perfil) ?? null : null;
  const mapa = loadMapa(slug);
  const opts = { base: `${REPO_URL}/blob/master/veiculos/${slug}`, imagens: lerJson(slug, 'imagens.json') ?? {} };
  const notas = lerTexto(slug, 'notas.md');
  const ligacaoMd = lerTexto(slug, 'ligacao.md');
  const v = {
    ...ficha,
    slug,
    carro: ficha.carro || perfil?.carro || ficha.nome,
    ano: ficha.ano || perfil?.ano || '',
    motor: ficha.motor || perfil?.motor || '',
    central: ficha.central || perfil?.central || '',
    protocolo: ficha.protocolo || perfil?.protocolo?.nome || '',
    comando: ficha.protocolo ? '' : perfil?.protocolo?.comando || '',
  };
  const notasHtml = notas ? renderMarkdown(notas, opts) : '';
  const ligacaoHtml = ligacaoMd ? renderMarkdown(ligacaoMd, opts) : '';
  const ligacao = Boolean(ficha.ligacao || ligacaoHtml);
  const abas = [
    { id: 'resumo', rotulo: 'Resumo', icone: 'fa-gauge' },
    perfil && { id: 'perfil', rotulo: 'Perfil', icone: 'fa-file-code' },
    mapa && { id: 'mapa', rotulo: 'Mapa da rede', icone: 'fa-network-wired' },
    mapa && { id: 'medidas', rotulo: 'Medidas', icone: 'fa-scale-balanced' },
    ligacao && { id: 'ligacao', rotulo: 'Ligação', icone: 'fa-plug' },
    notasHtml && { id: 'notas', rotulo: 'Notas do carro', icone: 'fa-book-open' },
  ].filter(Boolean);
  return { v, perfil, mapa, notasHtml, ligacaoHtml, ligacao, abas };
}

/** Resumo de um carro para o card do índice. */
function cartao({ v, perfil, mapa, abas }) {
  return {
    slug: v.slug,
    url: `/projeto/veiculos/${v.slug}`,
    nome: v.nome,
    carro: v.carro,
    ano: v.ano,
    central: v.central,
    rede: v.rede ?? '',
    situacao: v.situacao ?? '',
    perfil: perfil ? perfil.id : '',
    mapa: mapa ? {
      atualizado: mapa.atualizado,
      atualizadoIso: mapa.atualizadoIso,
      confirmados: mapa.sinais.confirmado,
      pendentes: mapa.sinais.pendente,
      naoVerificados: mapa.naoVerificados,
      medidasCertas: mapa.medidasCertas,
      medidas: mapa.medidas.length,
    } : null,
    abas: abas.map((a) => a.rotulo),
  };
}

/** Os carros com ficha copiada no painel. */
export function slugs() {
  if (!existsSync(CARROS)) return [];
  return readdirSync(CARROS).filter((n) => existsSync(arquivo(n, 'veiculo.json'))).sort();
}

/** Todos os carros: o mapa mais recente primeiro; os sem mapa no fim, por nome. */
export function loadVeiculos() {
  const perfis = loadPerfis();
  const lista = slugs().map((s) => loadVeiculo(s, perfis));
  const cards = lista.map(cartao).sort((a, b) => (b.mapa?.atualizadoIso ?? '').localeCompare(a.mapa?.atualizadoIso ?? '')
    || a.nome.localeCompare(b.nome, 'pt-BR'));
  return { lista, cards };
}

const PAGE = {
  publicPage: true, repoUrl: REPO_URL, activeTab: 'veiculos',
  pageCss: ['/modules/projeto/projeto.css', '/modules/notas/notas.css', '/modules/veiculos/veiculos.css'],
};

export default function veiculosRoutes(app) {
  const { lista, cards } = loadVeiculos();
  // Só os carros conhecidos: o parâmetro da URL nunca vira caminho de arquivo
  const porSlug = new Map(lista.map((x) => [x.v.slug, x]));
  const soma = (f) => cards.reduce((t, c) => t + (c.mapa ? f(c.mapa) : 0), 0);
  const INDICE = {
    ...PAGE, title: 'Veículos', modeloUrl: MODELO_URL, carros: cards,
    totais: { confirmados: soma((m) => m.confirmados), medidasCertas: soma((m) => m.medidasCertas) },
  };

  app.get('/projeto/veiculos', async (_request, reply) => reply.view('modules/veiculos/views/veiculos.hbs', INDICE));

  app.get('/projeto/veiculos/:carro', async (request, reply) => {
    const x = porSlug.get(request.params.carro);
    // Carro sem página: 404 com a lista dos já mapeados
    if (!x) return reply.code(404).view('modules/veiculos/views/veiculos.hbs', { ...INDICE, naoAchado: true });
    return reply.view('modules/veiculos/views/carro.hbs', {
      ...PAGE, ...x, title: x.v.carro, mapaUrl: mapaUrl(x.v.slug),
      pastaUrl: `${REPO_URL}/tree/master/veiculos/${x.v.slug}`, pageScripts: ['/static/js/tabs.js', '/modules/veiculos/conf-mapa.js'],
    });
  });

  // O Mapa de conferência virou as abas Mapa da rede e Medidas de cada carro: os links antigos continuam valendo
  app.get('/projeto/conferencia', async (_request, reply) => reply.redirect('/projeto/veiculos', 301));
  app.get('/projeto/conferencia/:carro', async (request, reply) => (porSlug.has(request.params.carro)
    ? reply.redirect(`/projeto/veiculos/${request.params.carro}#mapa`, 301)
    : reply.redirect('/projeto/veiculos', 301)));
}
