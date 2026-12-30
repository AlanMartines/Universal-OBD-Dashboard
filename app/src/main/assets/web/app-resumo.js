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

  // Comparativo de combustíveis (textos em comparativo-texto.js, os mesmos do painel)
  rsCompare(r.comparison);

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

const RS_TYPES = ['ethanol', 'gasoline', 'gasoline_premium'];

function rsCompare(c) {
  const T = window.FuelCompareText;
  $('rs-cmp-basis').textContent = c ? T.basis(c) : '';
  if (!c) return;
  T.rows(c).forEach((row) => {
    rsText(`rs-cmp-${row.type}`, row.kmPerL, row.missing);
    $(`rs-cmp-${row.type}-sub`).textContent = row.sub || '\u00a0';
  });
  rsFillPrices(c);
  rsLines('rs-cmp-notes', T.notes(c));
  const list = $('rs-cmp-tanks');
  list.replaceChildren();
  T.tanks(c).forEach((t) => {
    const el = document.createElement('div');
    el.className = 'item' + (t.used ? '' : ' muted');
    const b = document.createElement('b');
    b.className = 'no-num';
    b.textContent = `${t.label} · ${t.name}${t.used ? '' : ' (fora)'}`;
    const kv = document.createElement('div');
    kv.className = 'kv';
    t.parts.forEach((p) => { const sp = document.createElement('span'); sp.textContent = p; kv.appendChild(sp); });
    el.append(b, kv);
    list.appendChild(el);
  });
  if (!list.children.length) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = 'Aparece a partir de dois tanques cheios com hodômetro.';
    list.appendChild(p);
  }
  rsPriceCheck();
}

/** Uma frase por parágrafo (textContent, sem HTML). */
function rsLines(id, lines) {
  const box = $(id);
  box.replaceChildren(...lines.map((t) => { const p = document.createElement('p'); p.textContent = t; return p; }));
}

/** Preços digitados e ainda não salvos: a atualização da tela não passa por cima deles. */
let rsPriceDirty = false;

function rsSavedPrices() {
  try { return JSON.parse(localStorage.getItem(window.FuelCompareText.PRICE_KEY) || '{}') || {}; } catch (e) { return {}; }
}

/** Preenche os preços: o salvo, ou o do último abastecimento de cada combustível quando houver um mais novo. */
function rsFillPrices(c) {
  const picked = window.FuelCompareText.pickPrices(c, rsSavedPrices());
  if (!rsPriceDirty) {
    RS_TYPES.forEach((t) => { $(`rs-price-${t}`).value = picked[t].price != null ? picked[t].price.toFixed(2) : ''; });
  }
  $('rs-price-source').textContent = window.FuelCompareText.priceSource(picked);
}

function rsTypedPrices() {
  const prices = {};
  RS_TYPES.forEach((t) => { prices[t] = parseFloat($(`rs-price-${t}`).value); });
  return prices;
}

/** Barras do custo por km nos preços da tela. */
function rsCostBars(c, prices) {
  const box = $('rs-cmp-bars');
  box.replaceChildren(...window.FuelCompareText.costBars(c, prices).map((r) => {
    const row = document.createElement('div');
    row.className = 'rs-bar-row' + (r.best ? ' best' : '');
    const lab = document.createElement('span');
    lab.className = 'rs-bar-label';
    lab.textContent = r.name;
    const track = document.createElement('span');
    track.className = 'rs-bar-track';
    const bar = document.createElement('span');
    bar.className = 'rs-bar rs-' + r.type;
    bar.style.width = `${r.widthPct}%`;
    track.appendChild(bar);
    const val = document.createElement('b');
    val.textContent = r.value;
    row.append(lab, track, val);
    return row;
  }));
}

/** Preços do posto: qual sai mais barato por km com o consumo medido (texto e barras). */
function rsPriceCheck() {
  const c = rsData && rsData.comparison;
  if (!c) { $('rs-cmp-result').replaceChildren(); $('rs-cmp-bars').replaceChildren(); return; }
  const prices = rsTypedPrices();
  rsLines('rs-cmp-result', window.FuelCompareText.simulate(c, prices));
  rsCostBars(c, prices);
}
RS_TYPES.forEach((t) => $(`rs-price-${t}`).addEventListener('input', () => { rsPriceDirty = true; rsPriceCheck(); }));
$('rs-price-save').addEventListener('click', () => {
  const c = rsData && rsData.comparison;
  if (!c) { toast('O comparativo ainda não tem dados.', true); return; }
  const saved = window.FuelCompareText.savePrices(c, rsTypedPrices());
  if (!Object.keys(saved).length) { toast('Digite ao menos um preço.', true); return; }
  try { localStorage.setItem(window.FuelCompareText.PRICE_KEY, JSON.stringify(saved)); } catch (e) { toast('Não foi possível salvar os preços.', true); return; }
  rsPriceDirty = false;
  rsFillPrices(c);
  rsPriceCheck();
  toast('Preços salvos');
});
