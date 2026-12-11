'use strict';
/* Histórico de viagens e falhas. Os arquivos app-*.js compartilham o escopo global e são carregados em ordem (index.html). */
/* ---------------------------------------------------------------- Histórico */
const REASONS = {
  user_stop: 'encerrada pelo usuário', bluetooth_disconnected: 'Bluetooth desconectado', ignition_off: 'ignição desligada',
  idle_timeout: 'inatividade', idle_confirmed: 'inatividade (confirmada)', adapter_unreachable: 'adaptador inacessível',
  ignition_not_detected: 'ignição não detectada',
  interrupted: 'interrompida',
};
const dt = (ms) => new Date(ms).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

let historySeq = 0;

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
  trips.forEach((t) => {
    const mins = t.endTime ? Math.round((t.endTime - t.startTime) / 60000) : null;
    const el = document.createElement('div');
    el.className = 'item';
    el.innerHTML = html`<b>${dt(t.startTime)}</b> · ${fmt(t.distanceKm, 1)} km${mins != null ? ` · ${mins} min` : ' · em andamento'}
      <div class="kv"><span>Vmáx ${fmt(t.maxSpeedKmh)} km/h</span><span>RPM máx ${fmt(t.maxRpm)}</span>
      <span>Temp máx ${fmt(t.maxCoolantC)} °C</span><span>Tensão mín ${fmt(t.minVoltage, 1)} V</span>
      <span>${fmt(t.fuelUsedL, 2)} L</span><span>${REASONS[t.endReason] || t.endReason || ''}</span></div>
      <div class="actions"><button class="btn btn-small" data-summary="${t.id}">Resumo</button>
      <button class="btn btn-small" data-export="csv" data-trip="${t.id}">Exportar (.csv)</button>
      <button class="btn btn-small" data-export="gpx" data-trip="${t.id}">Exportar (.gpx)</button>
      <button class="btn btn-small" data-export="vbo" data-trip="${t.id}">Exportar (.vbo)</button>
      <button class="btn btn-small" data-export="kml" data-trip="${t.id}">Exportar (.kml)</button>
      <button class="btn btn-small btn-danger-outline" data-delete-trip="${t.id}">Apagar</button></div>`;
    if (aiReady() && t.distanceKm >= 0.5) {
      const b = document.createElement('button');
      b.className = 'btn btn-small';
      b.textContent = 'Analisar com IA';
      b.addEventListener('click', () => analyzeTrip(t));
      el.querySelector('.actions').prepend(b);
    }
    box.appendChild(el);
  });

  const dtcs = parse(dtcsJson, []);
  const dbox = $('dtc-history');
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
