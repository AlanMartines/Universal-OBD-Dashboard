'use strict';
/* Resumo: tanque atual, gasolina × etanol, uso do carro e consumo de cada tanque (cálculo em ConsumptionReport.kt;
   o painel web mostra o mesmo, com os mesmos nomes). Os arquivos app-*.js compartilham o escopo global e são
   carregados em ordem (index.html). */
const RS_FUEL = { gasoline: 'Gasolina', ethanol: 'Etanol' };
let rsSeq = 0;
let rsData = null;

function rsDay(ms) { return new Date(ms).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }); }
function rsHours(s) {
  const m = Math.round((s || 0) / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}
function rsText(id, text, missing) {
  const el = $(id);
  setNum(el, text != null ? text : (missing || '--'));
  el.classList.toggle('missing', text == null && !!missing);
}

async function loadSummary() {
  const seq = ++rsSeq;
  const odo = currentOdometerKm();
  const json = await nativeAsync((id) => bridge.getConsumptionReport(id, odo != null ? odo : -1)).catch(() => null);
  if (seq !== rsSeq) return;
  const r = parse(json, null);
  rsData = r;
  if (!r) { rsText('rs-cur-since', 'Resumo indisponível.'); return; }

  // Uso
  rsText('rs-week-km', `${fmt(r.week.km)} km`);
  $('rs-week-sub').textContent = `${r.week.trips} ${r.week.trips === 1 ? 'viagem' : 'viagens'}`;
  rsText('rs-month-km', `${fmt(r.month.km)} km`);
  $('rs-month-sub').textContent = r.month.spent > 0 ? `${brl(r.month.spent)} abastecidos` : 'nenhum abastecimento';
  rsText('rs-day-km', r.kmPerDay30 != null ? `${fmt(r.kmPerDay30)} km` : null);
  const usage = $('rs-usage');
  usage.replaceChildren();
  [['Últimos 7 dias', r.week], ['No mês', r.month], ['Tudo', r.total]].forEach(([label, u]) => {
    const el = document.createElement('div');
    el.className = 'item';
    const b = document.createElement('b');
    b.className = 'no-num'; // rótulo ("Últimos 7 dias"), não valor
    b.textContent = label;
    const kv = document.createElement('div');
    kv.className = 'kv';
    [
      `${fmt(u.km, 0)} km`,
      `${u.trips} ${u.trips === 1 ? 'viagem' : 'viagens'}`,
      `dirigindo ${rsHours(u.drivingS)}`,
      `${fmt(u.litersEst, 1)} L estimados`,
      u.km > 0 && u.litersEst > 0.5 ? `${fmt(u.km / u.litersEst, 1)} km/l` : null,
      u.spent > 0 ? `${brl(u.spent)} abastecidos` : null,
    ].filter(Boolean).forEach((t) => { const sp = document.createElement('span'); sp.textContent = t; kv.appendChild(sp); });
    el.append(b, kv);
    usage.appendChild(el);
  });

  // Tanque atual
  const c = r.current;
  const pill = $('rs-cur-fuel');
  if (!c) {
    pill.textContent = '';
    pill.className = 'pill';
    $('rs-cur-since').textContent = 'Registre um abastecimento na aba Abastecer para acompanhar o tanque.';
    ['rs-cur-km', 'rs-cur-kml', 'rs-cur-cost', 'rs-cur-full'].forEach((id) => rsText(id, null));
    ['rs-cur-km-sub', 'rs-cur-l', 'rs-cur-price', 'rs-cur-full-sub', 'rs-cur-compare'].forEach((id) => { $(id).textContent = ''; });
  } else {
    pill.textContent = RS_FUEL[c.fuel];
    pill.className = 'pill ' + (c.fuel === 'ethanol' ? 'pill-warn' : 'pill-ok');
    $('rs-cur-since').textContent = `Desde o abastecimento de ${new Date(c.since).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} (${FUEL_NAMES[c.fuelType] || c.fuelType}).`;
    rsText('rs-cur-km', `${fmt(c.km, 0)} km`);
    $('rs-cur-km-sub').textContent = c.kmSource === 'odometer' ? 'pelo hodômetro' : 'pelas viagens gravadas';
    rsText('rs-cur-kml', c.kmPerL != null ? `${fmt(c.kmPerL, 1)} km/l` : null, 'poucos km ainda');
    $('rs-cur-l').textContent = `${fmt(c.litersEst, 1)} L estimados`;
    rsText('rs-cur-cost', c.costEst != null ? brl(c.costEst) : null, 'sem o preço');
    $('rs-cur-price').textContent = c.pricePerL != null ? `${brl(c.pricePerL)}/L` : '';
    rsText('rs-cur-full', c.fullTankKm != null ? `${fmt(c.fullTankKm, 0)} km` : null, 'poucos km ainda');
    $('rs-cur-full-sub').textContent = c.fullTankKm != null ? `${fmt(r.capacityL, 0)} L nesta média` : '';
    const other = c.fuel === 'ethanol' ? 'gasolina' : 'etanol';
    $('rs-cur-compare').textContent = c.ratioToOther != null
      ? `Rendendo ${fmt(c.ratioToOther * 100, 0)}% do que a ${other} rendeu (${fmt(c.otherKmPerL, 1)} km/l nos tanques fechados).`
      : c.otherKmPerL != null ? `A ${other} rendeu ${fmt(c.otherKmPerL, 1)} km/l nos tanques fechados; a comparação aparece depois de ${fmt(50)} km.`
        : '';
  }

  // Gasolina × etanol
  const side = (k, s) => {
    rsText(`rs-${k}-kml`, s.kmPerL != null ? `${fmt(s.kmPerL, 1)} km/l` : null, 'sem tanque medido');
    $(`rs-${k}-sub`).textContent = s.kmPerL == null ? ''
      : [s.estimated ? 'estimado (tanque atual)' : `${s.tanks} ${s.tanks === 1 ? 'tanque' : 'tanques'}`,
        s.costPerKm != null ? `${brl(s.costPerKm)}/km` : null].filter(Boolean).join(' · ');
  };
  side('g', r.gasoline);
  side('e', r.ethanol);
  const v = [];
  if (r.ratio != null) {
    v.push(`Neste carro o etanol rende ${fmt(r.ratio * 100, 0)}% da gasolina${r.ratioEstimated ? ' (estimativa, falta fechar um tanque)' : ''}.`);
    if (r.ethanolMaxPrice != null) v.push(`Com a gasolina a ${brl(r.gasoline.lastPricePerL)}, o etanol compensa até ${brl(r.ethanolMaxPrice)}/L.`);
    if (r.cheaper) v.push(`Pelos últimos preços pagos, ${r.cheaper === 'ethanol' ? 'o etanol' : 'a gasolina'} sai ${fmt(r.savingPct * 100, 0)}% mais barato por km.`);
  } else {
    v.push('Para comparar, falta medir os dois: um tanque de cada combustível (ou 50 km do tanque atual).');
  }
  $('rs-verdict').textContent = v.join(' ');
  if (!$('rs-price-g').value && r.gasoline.lastPricePerL != null) $('rs-price-g').value = r.gasoline.lastPricePerL.toFixed(2);
  if (!$('rs-price-e').value && r.ethanol.lastPricePerL != null) $('rs-price-e').value = r.ethanol.lastPricePerL.toFixed(2);
  rsPriceCheck();

  // Consumo de cada tanque: barras na mesma escala
  const chart = $('rs-chart');
  chart.replaceChildren();
  const pts = r.chart.slice(-12);
  if (!pts.length) {
    const p = document.createElement('p');
    p.className = 'small muted';
    p.textContent = 'Aparece a partir de dois tanques cheios com hodômetro.';
    chart.appendChild(p);
  }
  const max = Math.max(1, ...pts.map((p) => p.kmPerL));
  pts.forEach((p) => {
    const row = document.createElement('div');
    row.className = 'rs-bar-row';
    const lab = document.createElement('span');
    lab.className = 'rs-bar-label';
    lab.textContent = `${rsDay(p.from)}–${rsDay(p.to)}`;
    const track = document.createElement('span');
    track.className = 'rs-bar-track';
    const bar = document.createElement('span');
    bar.className = 'rs-bar rs-' + p.fuel;
    bar.style.width = `${Math.round((p.kmPerL / max) * 100)}%`;
    track.appendChild(bar);
    const val = document.createElement('b');
    val.textContent = `${fmt(p.kmPerL, 1)} km/l`;
    row.append(lab, track, val);
    chart.appendChild(row);
  });
}

/** Preços digitados no posto: qual sai mais barato por km com o consumo medido. */
function rsPriceCheck() {
  const r = rsData;
  const out = $('rs-price-result');
  const g = parseFloat($('rs-price-g').value);
  const e = parseFloat($('rs-price-e').value);
  if (!r || r.ratio == null || !(g > 0) || !(e > 0)) {
    out.textContent = r && r.ratio == null ? '' : 'Digite os dois preços do posto para comparar.';
    return;
  }
  const rel = e / g;
  const gKm = g / r.gasoline.kmPerL;
  const eKm = e / r.ethanol.kmPerL;
  const best = eKm < gKm ? 'etanol' : 'gasolina';
  const diff = 1 - Math.min(gKm, eKm) / Math.max(gKm, eKm);
  out.textContent = `Etanol a ${fmt(rel * 100, 0)}% da gasolina: abasteça com ${best} (${brl(Math.min(gKm, eKm))}/km, ${fmt(diff * 100, 0)}% mais barato por km). Limite para o etanol: ${brl(g * r.ratio)}/L.`;
}
$('rs-price-g').addEventListener('input', rsPriceCheck);
$('rs-price-e').addEventListener('input', rsPriceCheck);
