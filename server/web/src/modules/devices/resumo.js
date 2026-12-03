// Aba Resumo: os textos da tela Resumo do app (app-resumo.js), com os mesmos nomes, a partir do
// /internal/devices/:id/summary (contas em server/api/src/consumo.js, iguais às do ConsumptionReport.kt).

const TZ = 'America/Sao_Paulo';
const FUEL = { gasoline: 'Gasolina', ethanol: 'Etanol' };
const FUEL_TYPE = { gasoline: 'Gasolina', gasoline_premium: 'Gasolina aditivada', ethanol: 'Etanol', mix: 'Mistura' };
const DAY = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit' });
const WHEN = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

const num = (v, d = 0) => (v == null || !Number.isFinite(v) ? '--' : v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }));
const brl = (v) => (v == null ? '--' : 'R$ ' + num(v, 2));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
function hours(s) {
  const m = Math.round((s || 0) / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}

export function buildResumo(r) {
  if (!r) return null;
  const usageRow = (label, u, note) => ({
    label,
    parts: [
      `${num(u.km)} km`, plural(u.trips, 'viagem', 'viagens'), `dirigindo ${hours(u.drivingS)}`, `${num(u.litersEst, 1)} L estimados`,
      u.km > 0 && u.litersEst > 0.5 ? `${num(u.km / u.litersEst, 1)} km/l` : null,
      u.spent > 0 ? `${brl(u.spent)} abastecidos` : null,
    ].filter(Boolean),
    note,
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
      kmSub: c.kmSource === 'odometer' ? 'pelo hodômetro' : 'pelas viagens enviadas',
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

  const side = (s) => ({
    kmPerL: s.kmPerL != null ? med(s.kmPerL, 'km/l', 1) : txt('sem tanque medido'),
    sub: s.kmPerL == null ? '' : [s.estimated ? 'estimado (tanque atual)' : plural(s.tanks, 'tanque', 'tanques'),
      s.costPerKm != null ? `${brl(s.costPerKm)}/km` : null].filter(Boolean).join(' · '),
  });
  const verdict = [];
  if (r.ratio != null) {
    verdict.push(`Neste carro o etanol rende ${num(r.ratio * 100)}% da gasolina${r.ratioEstimated ? ' (estimativa, falta fechar um tanque)' : ''}.`);
    if (r.ethanolMaxPrice != null) verdict.push(`Com a gasolina a ${brl(r.gasoline.lastPricePerL)}, o etanol compensa até ${brl(r.ethanolMaxPrice)}/L.`);
    if (r.cheaper) verdict.push(`Pelos últimos preços pagos, ${r.cheaper === 'ethanol' ? 'o etanol' : 'a gasolina'} sai ${num(r.savingPct * 100)}% mais barato por km.`);
  } else {
    verdict.push('Para comparar, falta medir os dois: um tanque de cada combustível (ou 50 km do tanque atual).');
  }

  return {
    // Mesmo card numérico da Visão geral: número grande e unidade à parte
    tiles: [
      { label: '7 dias', value: num(r.week.km), unit: 'km', sub: plural(r.week.trips, 'viagem', 'viagens') },
      { label: 'No mês', value: num(r.month.km), unit: 'km', sub: r.month.spent > 0 ? `${brl(r.month.spent)} abastecidos` : 'nenhum abastecimento' },
      { label: 'Por dia', value: r.kmPerDay30 != null ? num(r.kmPerDay30) : '--', unit: r.kmPerDay30 != null ? 'km' : '', sub: 'média de 30 dias' },
    ],
    usage: [
      usageRow('Últimos 7 dias', r.week),
      usageRow('No mês', r.month),
      usageRow('Tudo', r.total, `Viagens e tempo dirigindo: dos últimos ${r.retentionDays} dias guardados no painel.`),
    ],
    current,
    gasoline: side(r.gasoline),
    ethanol: side(r.ethanol),
    verdict: verdict.join(' '),
    // Para o script da página (preços do posto e gráfico): só números
    data: JSON.stringify({
      ratio: r.ratio, gKmPerL: r.gasoline.kmPerL, eKmPerL: r.ethanol.kmPerL,
      gPrice: r.gasoline.lastPricePerL, ePrice: r.ethanol.lastPricePerL,
      chart: r.chart.slice(-12).map((p) => ({ label: `${DAY.format(new Date(p.from))}–${DAY.format(new Date(p.to))}`, kmPerL: Math.round(p.kmPerL * 10) / 10, fuel: p.fuel })),
    }),
    hasChart: r.chart.length > 0,
  };
}
