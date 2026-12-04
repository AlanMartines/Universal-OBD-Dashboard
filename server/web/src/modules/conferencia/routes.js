// Mapa de conferência (/projeto/conferencia): o que se sabe de cada ID, byte e bit da rede CAN do carro e a
// conferência de cada medida do app (certo, ajuste fino, corrigir, em andamento). Pública, como o resto da área do
// projeto: os dados vêm do repositório (veiculos/<carro>/mapa-conferencia.json e inventario-can.json, juntados por
// tools/can-capture/mapa_conferencia.py), só com contagens e exemplos fictícios.
import { readFileSync } from 'node:fs';
import { REPO_URL } from '../projeto/routes.js';

export const MAPA_URL = `${REPO_URL}/blob/master/veiculos/fiat-uno-vivace-2012/mapa-can.md`;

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

export function loadMapa() {
  const d = JSON.parse(readFileSync(new URL('./mapa-conferencia.json', import.meta.url), 'utf8'));
  const num = (v) => String(v).replace('.', ',');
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

export default function conferenciaRoutes(app) {
  const mapa = loadMapa();
  app.get('/projeto/conferencia', async (_request, reply) => reply.view('modules/conferencia/views/conferencia.hbs', {
    publicPage: true, repoUrl: REPO_URL, mapaUrl: MAPA_URL, title: 'Mapa de conferência', activeTab: 'conferencia',
    pageCss: ['/modules/projeto/projeto.css', '/modules/notas/notas.css', '/modules/conferencia/conferencia.css'], mapa,
  }));
}
