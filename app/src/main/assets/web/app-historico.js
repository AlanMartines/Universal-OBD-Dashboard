'use strict';
/* Histórico de viagens e falhas. Os arquivos app-*.js compartilham o escopo global e são carregados em ordem (index.html). */
/* ---------------------------------------------------------------- Histórico */
const REASONS = {
  user_stop: 'encerrada pelo usuário', bluetooth_disconnected: 'Bluetooth desconectado', ignition_off: 'ignição desligada',
  idle_timeout: 'inatividade', idle_confirmed: 'inatividade (confirmada)', adapter_unreachable: 'adaptador inacessível',
  ignition_not_detected: 'ignição não detectada', can_silent: 'rede do carro em silêncio',
  interrupted: 'interrompida',
};
const dt = (ms) => new Date(ms).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

let historySeq = 0;
/** Viagens da lista, por id (para o menu ⋯ de cada uma). */
let historyTrips = {};

/** Formatos de exportação de uma viagem (menu ⋯): extensão e para que serve. */
const TRIP_EXPORTS = [
  ['csv', 'Planilha com toda a telemetria'],
  ['gpx', 'Percurso para mapas e Strava'],
  ['vbo', 'Racelogic e Circuit Tools'],
  ['kml', 'Google Earth'],
];

/**
 * Uma viagem recolhida: no resumo a data, os km, os minutos e os litros, com Resumo e ⋯ à vista;
 * abrindo, os máximos e o motivo do fim. Montada com createElement (nada de HTML por texto).
 */
function tripItem(t) {
  const mins = t.endTime ? Math.round((t.endTime - t.startTime) / 60000) : null;
  const el = document.createElement('details');
  el.className = 'item trip';
  const sum = document.createElement('summary');
  const main = document.createElement('span');
  main.className = 'trip-main';
  const b = document.createElement('b');
  b.textContent = dt(t.startTime);
  const sub = document.createElement('span');
  sub.className = 'trip-sub';
  sub.textContent = `${fmt(t.distanceKm, 1)} km · ${mins != null ? `${mins} min` : 'em andamento'} · ${fmt(t.fuelUsedL, 2)} L`;
  main.append(b, sub);
  const acts = document.createElement('span');
  acts.className = 'trip-acts';
  const res = document.createElement('button');
  res.type = 'button';
  res.className = 'btn btn-small';
  res.dataset.summary = t.id;
  res.textContent = 'Resumo';
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'btn btn-small btn-kebab';
  more.dataset.tripMore = t.id;
  more.textContent = '⋯';
  more.setAttribute('aria-label', `Mais ações da viagem de ${dt(t.startTime)}`);
  more.setAttribute('aria-haspopup', 'dialog');
  acts.append(res, more);
  sum.append(main, acts);
  const kv = document.createElement('div');
  kv.className = 'kv';
  [`Vmáx ${fmt(t.maxSpeedKmh)} km/h`, `RPM máx ${fmt(t.maxRpm)}`, `Temp máx ${fmt(t.maxCoolantC)} °C`,
    `Tensão mín ${fmt(t.minVoltage, 1)} V`, REASONS[t.endReason] || t.endReason || '']
    .filter(Boolean).forEach((x) => { const sp = document.createElement('span'); sp.textContent = x; kv.appendChild(sp); });
  el.append(sum, kv);
  return el;
}

/** Menu ⋯ de uma viagem: exportar em cada formato, analisar com IA e apagar (separado, em vermelho). */
function tripMenu(t) {
  actionMenu(`Viagem de ${dt(t.startTime)}`, [
    ...TRIP_EXPORTS.map(([f, hint]) => ({ label: `Exportar (.${f})`, hint, action: () => exportTripAs(t.id, f) })),
    aiReady() && t.distanceKm >= 0.5 && { label: 'Analisar com IA', action: () => analyzeTrip(t) },
    { label: 'Apagar', hint: 'Com a telemetria e as falhas registradas nela', danger: true, action: () => deleteTripAsk(t.id) },
  ]);
}
async function exportTripAs(tripId, format) {
  const res = await nativeAsync((id) => bridge.exportTrip(id, Number(tripId), format)).catch((err) => err.message);
  if (res !== 'ok') alert(res);
}
async function deleteTripAsk(tripId) {
  if (!confirm('Apagar esta viagem, com a telemetria e as falhas registradas nela?')) return;
  const res = await nativeAsync((id) => bridge.deleteTrip(id, Number(tripId))).catch((err) => err.message);
  if (res !== 'ok') alert(res);
  loadHistory();
}

/* Totais guardados das viagens apagadas, por parte, cada uma com o seu Zerar (o mesmo desenho do selo) */
const KEPT_PARTS = [
  ['trips', 'Viagens guardadas', 'hodômetro do app e computador de bordo',
    (k) => `${fmt(k.trips)} ${k.trips === 1 ? 'viagem' : 'viagens'} · ${fmt(k.km, 0)} km`],
  ['fuel', 'Consumo guardado', 'consumo estimado entre tanques cheios',
    (k) => `${fmt(k.fuelLiters, 1)} L em ${fmt(k.fuelMinutes)} min de motor`],
  ['speed', 'Velocidade guardada', 'sugestão da correção da velocidade (ECU × GPS)',
    (k) => `${fmt(k.speedSamples)} leituras`],
];
const KEPT_COUNT = { trips: (k) => k.trips, fuel: (k) => k.fuelMinutes, speed: (k) => k.speedSamples };

async function loadKept() {
  const k = parse(await nativeAsync((id) => bridge.getKeptSummary(id)).catch(() => '{}'), {});
  const list = $('kept-list');
  list.textContent = '';
  for (const [id, nome, uso, quanto] of KEPT_PARTS) {
    const box = document.createElement('div');
    box.className = 'health-sub';
    const head = document.createElement('div');
    head.className = 'esp-head';
    const b = document.createElement('b');
    b.textContent = nome;
    const side = document.createElement('span');
    side.className = 'hl-side';
    const tem = (KEPT_COUNT[id](k) || 0) > 0;
    if (tem) {
      const z = document.createElement('button');
      z.className = 'pill hl-zero';
      z.dataset.keptZero = id;
      z.textContent = 'Zerar';
      z.setAttribute('aria-label', `Zerar ${nome.toLowerCase()}`);
      side.append(z);
    }
    const pill = document.createElement('span');
    pill.className = tem ? 'pill pill-ok' : 'pill';
    pill.textContent = tem ? 'Guardado' : 'Vazio';
    side.append(pill);
    head.append(b, side);
    const p = document.createElement('p');
    p.className = 'small muted';
    p.textContent = tem ? `${quanto(k)}: ${uso}.` : `Nada guardado: ${uso}.`;
    box.append(head, p);
    list.appendChild(box);
  }
}

$('kept-list').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-kept-zero]');
  if (!b) return;
  const parte = KEPT_PARTS.find((p) => p[0] === b.dataset.keptZero);
  if (!confirm(`Zerar ${parte[1].toLowerCase()}? Isso deixa de contar para ${parte[2]}; as outras partes continuam. Não pode ser desfeito.`)) return;
  const res = await nativeAsync((id) => bridge.clearKeptPart(id, parte[0])).catch((err) => err.message);
  $('history-result').textContent = res === 'ok' ? `${parte[1]}: zerado.` : res;
  loadKept();
});

async function loadHistory() {
  $('ask-ai').hidden = !aiReady();
  const seq = ++historySeq;
  const [tripsJson, dtcsJson] = await Promise.all([
    nativeAsync((id) => bridge.getTrips(id, 50)).catch(() => '[]'),
    nativeAsync((id) => bridge.getDtcHistory(id, 100)).catch(() => '[]'),
  ]);
  if (seq !== historySeq) return; // outra atualização começou depois desta
  loadKept();
  const trips = parse(tripsJson, []);
  const box = $('trips');
  box.innerHTML = html`${trips.length ? '' : emptyState('route', 'Nenhuma viagem ainda', 'Cada captura vira uma viagem aqui, com distância, consumo e percurso. Toque em Iniciar ou ligue o carro com o gatilho do Bluetooth.')}`;
  historyTrips = Object.fromEntries(trips.map((t) => [String(t.id), t]));
  trips.forEach((t) => box.appendChild(tripItem(t)));

  const dtcs = parse(dtcsJson, []);
  const dbox = $('dtc-history');
  $('dtc-history-n').hidden = !dtcs.length;
  $('dtc-history-n').textContent = String(dtcs.length);
  dbox.innerHTML = html`${dtcs.length ? '' : emptyState('check', 'Nenhuma falha registrada', 'Os códigos que a central informar durante as capturas ficam guardados aqui, com data e hora.')}`;
  dtcs.forEach((d) => {
    const el = document.createElement('div');
    el.className = 'item';
    const geo = d.lat != null ? html`<a href="https://maps.google.com/?q=${Number(d.lat)},${Number(d.lon)}">${Number(d.lat).toFixed(5)}, ${Number(d.lon).toFixed(5)}</a>` : 'sem GPS';
    const desc = dtcText(d.code);
    el.innerHTML = html`<b>${d.code}</b> · ${d.kind === 'CONFIRMED' ? 'confirmada' : 'pendente'} · ${dt(d.detectedAt)}
      ${desc ? html`<div class="small">${desc}</div>` : ''}
      <div class="kv"><span>${fmt(d.rpm)} RPM</span><span>${fmt(d.speedKmh)} km/h</span>
      <span>carga ${fmt(d.engineLoadPct)}%</span><span>${fmt(d.coolantC)} °C</span><span>${geo}</span></div>`;
    if (d.ecuFrame && Object.keys(d.ecuFrame).length) {
      const names = Object.fromEntries((meta.outputs || []).map((o) => [o.id, o]));
      const parts = Object.entries(d.ecuFrame).map(([id, v]) => {
        const o = names[id];
        return o ? `${o.name} ${fmt(v, o.decimals)} ${o.unit}` : `${id} ${fmt(v, 1)}`;
      });
      el.insertAdjacentHTML('beforeend', html`<div class="small muted">Quadro gravado pela ECU: ${parts.join(' · ')}</div>`);
    }
    if (aiReady()) {
      const b = document.createElement('button');
      b.className = 'btn btn-small';
      b.textContent = 'Analisar com IA';
      // Só os campos da falha: o GPS do item não vai junto (o app também filtra do lado nativo).
      b.addEventListener('click', () => explainDtc({ code: d.code, kind: d.kind, description: dtcText(d.code), rpm: d.rpm, speedKmh: d.speedKmh, engineLoadPct: d.engineLoadPct, coolantC: d.coolantC, ecuFrame: d.ecuFrame }));
      const actions = document.createElement('div');
      actions.className = 'actions';
      actions.appendChild(b);
      el.appendChild(actions);
    }
    dbox.appendChild(el);
  });
}
