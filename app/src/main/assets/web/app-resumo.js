'use strict';
/* Resumo: tanque atual, gasolina × etanol, uso do carro e consumo de cada tanque (cálculo em ConsumptionReport.kt;
   o painel web mostra o mesmo, com os mesmos nomes). Os arquivos app-*.js compartilham o escopo global e são
   carregados em ordem (index.html). */
const RS_FUEL = { gasoline: 'Gasolina', ethanol: 'Etanol' };
let rsSeq = 0;
let rsData = null;

/* Uso: um período só (7 dias | Mês | Tudo), guardado no localStorage ('periodo-resumo', entra no backup) */
const RS_PERIODS = [{ value: 'week', label: '7 dias' }, { value: 'month', label: 'Mês' }, { value: 'total', label: 'Tudo' }];
const rsPeriod = periodBar($('rs-period'), { key: 'resumo', options: RS_PERIODS, value: 'month', label: 'Período do uso', onChange: () => rsUsage() });

/** Faixa de números do período escolhido: rodados, dirigindo, consumo, abastecidos e média por dia. */
function rsUsage() {
  const r = rsData;
  const box = $('rs-usage');
  if (!r) { box.replaceChildren(); return; }
  const per = rsPeriod.value();
  const u = r[per] || r.month;
  const kmPerL = u.km > 0 && u.litersEst > 0.5 ? u.km / u.litersEst : null;
  const now = new Date();
  // Média por dia: 7 dias corridos, os dias do mês até hoje, ou a dos últimos 30 dias (Tudo)
  const perDay = per === 'week' ? [u.km / 7, 'média dos 7 dias']
    : per === 'month' ? [u.km / now.getDate(), 'média do mês']
      : [r.kmPerDay30, 'média de 30 dias'];
  const cells = [
    ['Rodados', `${fmt(u.km, 0)} km`, `${u.trips} ${u.trips === 1 ? 'viagem' : 'viagens'}`],
    ['Dirigindo', rsHours(u.drivingS), null],
    ['Consumo', kmPerL != null ? `${fmt(kmPerL, 1)} km/l` : null, `${fmt(u.litersEst, 1)} L estimados`, 'poucos km'],
    ['Abastecidos', u.spent > 0 ? brl(u.spent) : null, null, 'nenhum'],
    ['Por dia', perDay[0] != null ? `${fmt(perDay[0], 0)} km` : null, perDay[1]],
  ];
  box.replaceChildren(...cells.map(([label, value, sub, missing]) => {
    const cell = document.createElement('div');
    cell.className = 'pc-cell';
    const l = document.createElement('span');
    l.className = 'label';
    l.textContent = label;
    const b = document.createElement('b');
    setNum(b, value != null ? value : (missing || '--'));
    b.classList.toggle('missing', value == null);
    const sm = document.createElement('small');
    sm.textContent = sub || '\u00a0';
    cell.append(l, b, sm);
    return cell;
  }));
}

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
  // Desempenho (arrancadas, retomadas e frenagem) mora no Resumo; os tempos vêm da ponte, sem esperar o relatório
  if (typeof loadTimers === 'function') loadTimers();
  const odo = currentOdometerKm();
  const json = await nativeAsync((id) => bridge.getConsumptionReport(id, odo != null ? odo : -1)).catch(() => null);
  if (seq !== rsSeq) return;
  const r = parse(json, null);
  rsData = r;
  if (!r) { rsText('rs-cur-since', 'Resumo indisponível.'); return; }

  rsUsage();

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
    $('rs-cur-km-sub').textContent = (c.kmSource === 'odometer' ? 'pelo hodômetro' : 'pelas viagens gravadas')
      + (c.uncoveredKm > 0 ? ` · ${fmt(c.uncoveredKm, 0)} km sem captura (litros estimados)` : '');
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
    bar.className = 'rs-bar rs-' + rsTankType(p, r.comparison);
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
  if (!c) { rsPriceLine(); return; }
  T.rows(c).forEach((row) => {
    rsText(`rs-cmp-${row.type}`, row.kmPerL, row.missing);
    $(`rs-cmp-${row.type}-sub`).textContent = row.sub || '\u00a0';
  });
  rsFillPrices(c);
  const notes = T.notes(c);
  rsLines('rs-cmp-notes', notes);
  setMore($('rs-cmp-how'), notes.length ? `${notes.length} ${notes.length === 1 ? 'aviso' : 'avisos'}` : '');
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
  const src = RS_TYPES.map((t) => picked[t].source);
  setMore($('rs-price-edit'), rsPriceDirty ? 'não salvos'
    : src.includes('saved') && src.includes('refuel') ? 'salvos e do abastecimento'
      : src.includes('saved') ? 'salvos por você' : src.includes('refuel') ? 'do último abastecimento' : 'sem preços', rsPriceDirty);
}

/** Rótulos curtos da linha de preços (leitura em uma linha; editar fica em "Editar preços"). */
const RS_SHORT = { ethanol: 'Etanol', gasoline: 'Comum', gasoline_premium: 'Aditivada' };
/** Preços da tela numa linha: "Etanol R$ 4,19 · Comum R$ 6,29 · Aditivada R$ 6,55". */
function rsPriceLine() {
  const box = $('rs-price-line');
  const prices = rsTypedPrices();
  const parts = RS_TYPES.filter((t) => prices[t] > 0);
  if (!parts.length) { box.textContent = 'Sem preços: toque em Editar preços.'; box.classList.add('muted'); return; }
  box.classList.remove('muted');
  const out = [];
  parts.forEach((t, i) => {
    if (i) out.push(' · ');
    const name = document.createElement('span');
    name.textContent = RS_SHORT[t] + ' ';
    const v = document.createElement('span');
    v.className = 'num';
    v.textContent = brl(prices[t]);
    out.push(name, v);
  });
  box.replaceChildren(...out);
}

function rsTypedPrices() {
  const prices = {};
  RS_TYPES.forEach((t) => { prices[t] = parseFloat($(`rs-price-${t}`).value); });
  return prices;
}

/** Cor da barra de cada tanque: o tipo do tanque no comparativo (comum, aditivada ou etanol); mistura ou tanque fora do comparativo fica pelo combustível. */
function rsTankType(p, c) {
  const t = c && c.tanks ? c.tanks.find((k) => k.from === p.from) : null;
  return t && RS_TYPES.includes(t.type) ? t.type : p.fuel;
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
  if (!c) { $('rs-cmp-result').replaceChildren(); $('rs-cmp-bars').replaceChildren(); rsPriceLine(); return; }
  const prices = rsTypedPrices();
  rsPriceLine();
  rsLines('rs-cmp-result', window.FuelCompareText.simulate(c, prices));
  rsCostBars(c, prices);
}
RS_TYPES.forEach((t) => $(`rs-price-${t}`).addEventListener('input', () => {
  rsPriceDirty = true;
  setMore($('rs-price-edit'), 'não salvos', true);
  rsPriceCheck();
}));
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
