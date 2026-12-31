// Aba Resumo: os textos da tela Resumo do app (app-resumo.js), com os mesmos nomes, a partir do
// /internal/devices/:id/summary (contas em server/api/src/consumo.js, iguais às do ConsumptionReport.kt).

// Textos do comparativo de combustíveis: o mesmo arquivo do app (window.FuelCompareText no navegador e no Node)
import './public/comparativo-texto.js';

const TZ = 'America/Sao_Paulo';
const FUEL = { gasoline: 'Gasolina', ethanol: 'Etanol' };
const FUEL_TYPE = { gasoline: 'Gasolina comum', gasoline_premium: 'Gasolina aditivada', ethanol: 'Etanol', mix: 'Mistura' };
// Rótulos curtos dos preços do comparativo (os mesmos do app)
const SHORT = { ethanol: 'Etanol', gasoline: 'Comum', gasoline_premium: 'Aditivada' };
const DAY = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit' });
const WHEN = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

const num = (v, d = 0) => (v == null || !Number.isFinite(v) ? '--' : v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }));
const brl = (v) => (v == null ? '--' : 'R$ ' + num(v, 2));
function hours(s) {
  const m = Math.round((s || 0) / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}

export function buildResumo(r) {
  if (!r) return null;
  // Faixa de números de um período (seletor 7 dias | Mês | Tudo): o mesmo card numérico da Visão geral
  const periodo = (valor, rotulo, u, padrao, note) => ({
    valor,
    rotulo,
    padrao,
    note,
    tiles: [
      { label: 'Distância', value: num(u.km), unit: 'km', sub: 'rodados' },
      { label: 'Viagens', value: String(u.trips ?? 0), unit: '', sub: u.trips === 1 ? 'viagem gravada' : 'viagens gravadas' },
      { label: 'Dirigindo', value: hours(u.drivingS), unit: '', sub: 'tempo dirigindo' },
      { label: 'Combustível', value: num(u.litersEst, 1), unit: 'L', sub: u.km > 0 && u.litersEst > 0.5 ? `${num(u.km / u.litersEst, 1)} km/l estimados` : 'estimados pelo app' },
      { label: 'Abastecido', value: u.spent > 0 ? brl(u.spent) : '--', unit: '', sub: u.spent > 0 ? 'nos abastecimentos' : 'nenhum abastecimento' },
      { label: 'Por dia', value: r.kmPerDay30 != null ? num(r.kmPerDay30) : '--', unit: r.kmPerDay30 != null ? 'km' : '', sub: 'média de 30 dias' },
    ],
  });

  // Valor em destaque: número (fonte de telemetria) e unidade à parte; sem número, uma frase na fonte do texto.
  const med = (v, unit = '', dec = 0) => ({ value: typeof v === 'number' ? num(v, dec) : v, unit });
  const txt = (value) => ({ value, text: true });

  const c = r.current;
  let current = null;
  if (c) {
    const other = c.fuel === 'ethanol' ? 'gasolina' : 'etanol';
    current = {
      fuel: FUEL[c.fuel],
      tone: c.fuel === 'ethanol' ? 'warning' : 'success',
      since: `Desde o abastecimento de ${WHEN.format(new Date(c.since))} (${FUEL_TYPE[c.fuelType] ?? c.fuelType}).`,
      km: med(c.km, 'km'),
      kmSub: (c.kmSource === 'odometer' ? 'pelo hodômetro' : 'pelas viagens enviadas')
        + (c.uncoveredKm > 0 ? ` · ${num(c.uncoveredKm)} km sem captura (litros estimados)` : ''),
      kmPerL: c.kmPerL != null ? med(c.kmPerL, 'km/l', 1) : txt('poucos km ainda'),
      liters: `${num(c.litersEst, 1)} L estimados`,
      cost: c.costEst != null ? med(brl(c.costEst)) : txt('sem o preço'),
      price: c.pricePerL != null ? `${brl(c.pricePerL)}/L` : '',
      fullTank: c.fullTankKm != null ? med(c.fullTankKm, 'km') : txt('poucos km ainda'),
      fullTankSub: c.fullTankKm != null ? `${num(r.capacityL)} L nesta média` : '',
      compare: c.ratioToOther != null
        ? `Rendendo ${num(c.ratioToOther * 100)}% do que a ${other} rendeu (${num(c.otherKmPerL, 1)} km/l nos tanques fechados).`
        : c.otherKmPerL != null ? `A ${other} rendeu ${num(c.otherKmPerL, 1)} km/l nos tanques fechados; a comparação aparece depois de 50 km.` : '',
    };
  }

  // Comparativo de combustíveis: as frases fixas aqui; a conta com os preços digitados, no navegador
  const T = globalThis.FuelCompareText;
  const cmp = r.comparison;
  const compare = cmp ? {
    basis: T.basis(cmp),
    rows: T.rows(cmp).map((row) => ({ ...row, short: SHORT[row.type] ?? row.name, priceValue: row.price != null ? row.price.toFixed(2) : '', value: row.kmPerL != null ? med(cmp.fuels[row.type].kmPerL, 'km/l', 1) : txt(row.missing) })),
    notes: T.notes(cmp),
    tanks: T.tanks(cmp, TZ),
  } : null;

  // Cor de cada tanque: o tipo no comparativo (comum, aditivada ou etanol); mistura ou fora dele, pelo combustível
  const tankType = (p) => {
    const t = cmp?.tanks?.find((k) => k.from === p.from);
    return t && ['gasoline', 'gasoline_premium', 'ethanol'].includes(t.type) ? t.type : p.fuel;
  };
  const last = r.chart.slice(-12);
  const chart = last.map((p) => ({ label: `${DAY.format(new Date(p.from))}–${DAY.format(new Date(p.to))}`, kmPerL: Math.round(p.kmPerL * 10) / 10, fuel: p.fuel, type: tankType(p) }));
  // Média de cada combustível pelos km somados ÷ litros somados dos tanques do gráfico (como o quadro e o app), não
  // a média simples dos km/l já arredondados: um tanque curto pesava igual a um longo
  const avg = ['gasoline', 'ethanol'].map((fuel) => {
    const v = last.filter((p) => (p.fuel === 'ethanol') === (fuel === 'ethanol'));
    const km = v.reduce((a, p) => a + (p.km ?? 0), 0);
    const liters = v.reduce((a, p) => a + (p.liters ?? 0), 0);
    const kmPerL = liters > 0 ? km / liters : (v.length ? v.reduce((a, p) => a + p.kmPerL, 0) / v.length : null);
    return kmPerL != null ? { fuel, name: FUEL[fuel].toLowerCase(), kmPerL: Math.round(kmPerL * 10) / 10 } : null;
  }).filter(Boolean).map((a) => ({ ...a, text: num(a.kmPerL, 1) }));

  return {
    // Um seletor de período (parcial {{> periodo}}) e uma faixa de números por período
    periodos: [
      periodo('semana', '7 dias', r.week, true),
      periodo('mes', 'Mês', r.month, false),
      periodo('tudo', 'Tudo', r.total, false, `Viagens e tempo dirigindo: dos últimos ${r.retentionDays} dias guardados no painel.`),
    ],
    // Média de cada combustível nos tanques do gráfico (linha tracejada e texto do título)
    avg,
    current,
    compare,
    // Para o script da página (preços do posto e gráfico): só números
    data: JSON.stringify({
      comparison: cmp ? { fuels: cmp.fuels, ethanolRatio: cmp.ethanolRatio } : null,
      chart,
      avg: Object.fromEntries(avg.map((a) => [a.fuel, a.kmPerL])),
    }),
    hasChart: r.chart.length > 0,
  };
}
