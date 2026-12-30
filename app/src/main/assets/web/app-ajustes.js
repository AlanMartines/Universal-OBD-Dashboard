'use strict';
/* Ajustes: perfil, combustível e arquivos de diagnóstico. Os arquivos app-*.js compartilham o escopo global e são carregados em ordem (index.html). */
/* ---------------------------------------------------------------- Ajustes */
/* ---------------------------------------------------------------- Veículo */
let vehicles = { list: [], selected: '' };
const VEHICLE_NEW = '__novo';

function profileLabel(p) {
  return `${p.vehicleName} (${p.ecuModel})${p.source === 'user' ? ' • importado' : ''}`;
}

function loadVehicles(profiles) {
  vehicles = parse(bridge.getVehicles(), { list: [], selected: '' });
  const sel = $('vehicle-select');
  sel.replaceChildren();
  vehicles.list.forEach((v) => {
    const o = document.createElement('option');
    o.value = v.id;
    o.textContent = [v.name, v.yearLabel, v.plate].filter(Boolean).join(' · ');
    o.selected = v.id === vehicles.selected;
    sel.appendChild(o);
  });
  // No fim da lista, "+ Novo veículo…" abre o formulário na folha (a escolha volta ao veículo em uso)
  const novo = document.createElement('option');
  novo.value = VEHICLE_NEW;
  novo.textContent = '+ Novo veículo…';
  sel.appendChild(novo);
  const cur = vehicles.list.find((v) => v.id === vehicles.selected) || {};
  $('vehicle-name').value = cur.name || '';
  $('vehicle-plate').value = cur.plate || '';
  $('vehicle-manufacture-year').value = cur.manufactureYear ?? '';
  $('vehicle-model-year').value = cur.modelYear ?? '';
  $('vehicle-delete').disabled = vehicles.list.length < 2;
  const np = $('vehicle-new-profile');
  np.replaceChildren();
  profiles.forEach((p) => {
    const o = document.createElement('option');
    o.value = p.id;
    o.textContent = profileLabel(p);
    np.appendChild(o);
  });
}

function vehicleMessage(text, isError) {
  $('vehicle-result').textContent = text;
  $('vehicle-result').style.color = isError ? 'var(--danger, #e5484d)' : '';
  toast(text, isError);
}

/** Tudo o que a tela mostra muda com o veículo: perfil, mostradores, ajustes e telemetria remota. */
function vehicleChanged(message) {
  meta = parse(bridge.getProfileMeta(), meta);
  setupGauge();
  Dash.setMeta(meta);
  loadSettings();
  if (typeof remoteRefresh === 'function') remoteRefresh();
  vehicleMessage(message, false);
}

$('vehicle-select').addEventListener('change', (e) => {
  if (e.target.value === VEHICLE_NEW) {
    e.target.value = vehicles.selected;
    sheetForm($('vehicle-new-form'), 'Novo veículo');
    return;
  }
  const res = bridge.selectVehicle(e.target.value);
  if (res !== 'ok') { vehicleMessage(res, true); loadSettings(); return; }
  vehicleChanged('Veículo trocado.');
});
$('vehicle-save').addEventListener('click', () => {
  // Os anos primeiro: com um ano inválido, nada é salvo
  const years = bridge.setVehicleYears($('vehicle-manufacture-year').value, $('vehicle-model-year').value);
  if (years !== 'ok') { vehicleMessage(years, true); return; }
  const res = bridge.renameVehicle($('vehicle-name').value, $('vehicle-plate').value);
  if (res !== 'ok') { vehicleMessage(res, true); return; }
  loadSettings();
  vehicleMessage('Salvo.', false);
});
$('vehicle-new-add').addEventListener('click', () => {
  const res = bridge.addVehicle($('vehicle-new-name').value, $('vehicle-new-profile').value, $('vehicle-new-plate').value);
  if (res !== 'ok') { vehicleMessage(res, true); return; }
  // O novo veículo já está em uso: os anos vão para ele (com ano inválido, o veículo fica sem ano e o aviso aparece)
  const years = bridge.setVehicleYears($('vehicle-new-manufacture-year').value, $('vehicle-new-model-year').value);
  closeSheetWith($('vehicle-new-form'));
  $('vehicle-new-name').value = '';
  $('vehicle-new-plate').value = '';
  $('vehicle-new-manufacture-year').value = '';
  $('vehicle-new-model-year').value = '';
  if (years !== 'ok') { vehicleChanged('Veículo adicionado e em uso. ' + years + ' Corrija os anos abaixo e salve.'); return; }
  vehicleChanged('Veículo adicionado e em uso. Informe o hodômetro, o nível do tanque e o adaptador dele abaixo.');
});
$('vehicle-delete').addEventListener('click', async () => {
  const others = vehicles.list.filter((v) => v.id !== vehicles.selected);
  if (!others.length) return;
  const names = others.map((v, i) => `${i + 1}. ${v.name}`).join('\n');
  const pick = prompt(`Qual veículo apagar? Digite o número.\n${names}\n\nO veículo em uso não pode ser apagado.`);
  const target = others[Number(pick) - 1];
  if (!target) return;
  if (!confirm(`Apagar "${target.name}" com as viagens, falhas, abastecimentos e ajustes dele? Isso não pode ser desfeito.`)) return;
  const res = await nativeAsync((id) => bridge.deleteVehicle(id, target.id)).catch((err) => err.message);
  if (res !== 'ok') { vehicleMessage(res, true); return; }
  loadSettings();
  vehicleMessage('Veículo apagado.', false);
});

/**
 * Ajustes em subtelas: a tela inicial (#settings-home) tem o Pronto para viajar e o menu das seções; cada
 * item abre a sua subtela (#sub-*), com voltar no topo e pelo Voltar do Android (appBack). Os cartões e
 * os campos são os mesmos de antes: só mudaram de lugar.
 */
let settingsSub = null;

function showSettingsHome() {
  document.querySelectorAll('.settings-sub').forEach((el) => { el.hidden = true; });
  $('settings-home').hidden = false;
  const voltou = settingsSub;
  settingsSub = null;
  renderSettingsMenu();
  if (voltou) {
    const item = document.querySelector(`.settings-item[data-sub="${voltou}"]`);
    if (item) item.focus({ preventScroll: true });
  }
  $('tab-settings').closest('main').scrollTop = 0;
}

function openSettingsSub(name) {
  const sub = $('sub-' + name);
  if (!sub) return;
  $('settings-home').hidden = true;
  document.querySelectorAll('.settings-sub').forEach((el) => { el.hidden = el !== sub; });
  settingsSub = name;
  $('tab-settings').closest('main').scrollTop = 0;
  const back = sub.querySelector('.sub-back');
  if (back) back.focus({ preventScroll: true });
}

/** Abre os Ajustes na subtela que tem [el] e rola até ele (roteiro de boas-vindas, "Corrigir" do Pronto para viajar). */
function showInSettings(el, block = 'center') {
  if (!el) return;
  const tab = document.querySelector('.tab[data-tab="settings"]');
  if (tab && !tab.classList.contains('active')) tab.click();
  const sub = el.closest('.settings-sub');
  if (sub) openSettingsSub(sub.id.replace(/^sub-/, '')); else showSettingsHome();
  openDetailsAround(el);
  const smooth = !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  setTimeout(() => el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block }), 60);
}

/** Linha de resumo de cada seção, com o que já está na tela (sem perguntar nada ao app). */
function renderSettingsMenu() {
  const opt = (id) => { const sel = $(id); return sel && sel.selectedOptions[0] ? sel.selectedOptions[0].textContent : ''; };
  const set = (k, text) => { const el = $('sum-' + k); if (el) el.textContent = text; };
  set('veiculo', opt('vehicle-select') || 'Veículo, hodômetro, combustível e perfis');
  const obd = $('adapter-names').value.trim();
  const esp = $('can-card').hidden ? '' : opt('can-adapter');
  set('conexoes', [obd ? 'OBD: ' + obd : 'Adaptador OBD não escolhido', esp && 'Escuta: ' + esp].filter(Boolean).join(' · '));
  const zonas = $('privacy-list').querySelectorAll('.item').length;
  set('web', [$('remote-paired').hidden ? 'Telemetria remota não pareada' : 'Telemetria remota pareada',
    zonas ? `${zonas} zona${zonas > 1 ? 's' : ''} de privacidade` : 'sem zonas de privacidade'].join(' · '));
  const alarmes = $('alarm-list').querySelectorAll('.item').length;
  set('painel', ['Tema ' + (opt('app-theme') || '').split(' (')[0].toLowerCase(), alarmes ? `${alarmes} alarme${alarmes > 1 ? 's' : ''}` : 'sem alarmes'].join(' · '));
  set('calibracao', 'Movimento, bússola, celular e bateria');
  set('diagnostico', $('diag-enabled').checked ? 'Gravação de diagnóstico ligada' : 'Gravação de diagnóstico desligada');
  set('dados', 'Backup completo e assistente IA');
}

document.querySelectorAll('.settings-item[data-sub]').forEach((b) => b.addEventListener('click', () => openSettingsSub(b.dataset.sub)));
document.querySelectorAll('.sub-back').forEach((b) => b.addEventListener('click', showSettingsHome));

/**
 * Voltar do Android (MainActivity): fecha o que estiver por cima, um passo por vez. true = tratado aqui;
 * false = nada aberto, o sistema segue (sai do app).
 */
window.appBack = function appBack() {
  const dialogs = [...document.querySelectorAll('dialog[open]')];
  if (dialogs.length) {
    const d = dialogs[dialogs.length - 1];
    if (d.dispatchEvent(new Event('cancel', { cancelable: true }))) d.close();
    return true;
  }
  // Painéis por cima da tela (Sobre, Assistente IA, Roteiro, ajuda): o próprio botão Fechar, que faz a limpeza de cada um
  const paineis = [...document.querySelectorAll('.ai-panel:not([hidden])')];
  if (paineis.length) {
    const fechar = paineis[paineis.length - 1].querySelector('[id$="-close"]');
    if (fechar) { fechar.click(); return true; }
  }
  if (typeof moreMenu !== 'undefined' && !moreMenu.hidden) { setMoreOpen(false); return true; }
  if (settingsSub && $('tab-settings').classList.contains('active')) { showSettingsHome(); return true; }
  // Fora do Painel, o Voltar leva ao Painel (a tela base); só no Painel ele fecha o app
  const dashTab = document.querySelector('.tab[data-tab="dash"]');
  if (dashTab && !dashTab.classList.contains('active')) { dashTab.click(); return true; }
  return false;
};

function loadSettings() {
  queueMicrotask(renderSettingsMenu);
  loadAiSettings();
  const profiles = parse(bridge.listProfiles(), []);
  loadVehicles(profiles);
  const sel = $('profile-select');
  sel.replaceChildren();
  profiles.forEach((p) => {
    const o = document.createElement('option');
    o.value = p.id;
    o.textContent = profileLabel(p);
    o.selected = p.selected;
    sel.appendChild(o);
  });
  $('profile-info').textContent = meta.engine ? `${meta.engine} · ${meta.protocol}` : '';

  const s = parse(bridge.getSettings(), {});
  setEthanolSelect(s.ethanolPct || 0);
  $('fuel-level').value = s.fuelLevelL != null ? s.fuelLevelL.toFixed(1) : '';
  $('adapter-names').value = s.adapterAuto ? '' : (s.adapterNames || '');
  $('adapter-names').placeholder = s.profileAdapterNames || 'OBDII';
  $('extra-triggers').value = s.extraTriggers || '';
  $('idle-timeout').value = String(s.idleTimeoutMin != null ? s.idleTimeoutMin : 15);
  $('alert-voice').value = s.alertVoice || 'all';
  if (window.loadVoiceOptions) window.loadVoiceOptions();
  $('resume-window').value = String(s.resumeWindowMin != null ? s.resumeWindowMin : 60);
  $('odometer').value = s.odometerKm != null ? String(Math.round(s.odometerKm)) : '';
  renderReadiness();
  $('bt-result').textContent = '';
  loadBluetooth(s);
  loadCanCard(s);
  if (typeof loadTpmsCard === 'function') loadTpmsCard();
  $('fuel-form').style.display = meta.fuel ? '' : 'none';
  $('ethanol').parentElement.style.display = meta.fuel && meta.fuel.flex ? '' : 'none';
  // Teor de etanol da gasolina comum: só com os dados da mistura no perfil
  const gasE = meta.fuel ? meta.fuel.gasolineEthanolPct : null;
  $('gasoline-ethanol-box').hidden = gasE == null;
  $('gasoline-ethanol-note').hidden = gasE == null;
  $('gasoline-ethanol').placeholder = gasE != null ? String(gasE) : '';
  $('gasoline-ethanol').value = s.gasolineEthanolPct != null ? String(Math.round(s.gasolineEthanolPct)) : '';
  renderPermissions(parse(bridge.getPermissions(), {}));
  renderDiagnostics();
  loadDashboardSettings();
  loadSpeedSuggestion();
  loadAlarms();
  loadTimers();
  loadSensorCal();
}

/* ---------------------------------------------------------------- Sugestão, alarmes e tempos */
let speedSuggestionPct = null;
async function loadSpeedSuggestion() {
  const s = parse(await nativeAsync((id) => bridge.getSpeedSuggestion(id)), {});
  speedSuggestionPct = s.pct != null ? s.pct : null;
  $('dash-suggestion').hidden = speedSuggestionPct == null;
  if (speedSuggestionPct != null) {
    $('dash-suggestion-text').textContent = `Pelo GPS, nos trechos estáveis gravados: ${signedPct(speedSuggestionPct)} (${fmt(s.samples)} leituras).`;
  }
}
$('dash-suggestion-use').addEventListener('click', () => {
  $('dash-correction').value = String(speedSuggestionPct);
  saveDashboard('Sugestão aplicada.');
});

function loadAlarms() {
  const sel = $('alarm-output');
  const current = sel.value;
  sel.replaceChildren();
  (meta.outputs || []).forEach((o) => {
    const opt = document.createElement('option');
    opt.value = o.id;
    opt.textContent = o.unit ? `${o.name} (${o.unit})` : o.name;
    sel.appendChild(opt);
  });
  if (current) sel.value = current;
  const box = $('alarm-list');
  box.replaceChildren();
  parse(bridge.getUserAlarms(), []).forEach((a) => {
    const row = document.createElement('div');
    row.className = 'item';
    const text = document.createElement('span');
    text.textContent = `${a.name} ${a.above ? 'acima de' : 'abaixo de'} ${fmt(a.value, Number.isInteger(a.value) ? 0 : 1)} ${a.unit}${a.critical ? ' · crítico' : ''}`;
    const del = document.createElement('button');
    del.className = 'btn btn-small btn-danger-outline';
    del.textContent = 'Apagar';
    del.addEventListener('click', () => { okOrToast(bridge.deleteUserAlarm(a.id), 'Alarme apagado.'); loadAlarms(); });
    row.append(text, del);
    box.appendChild(row);
  });
}
$('alarm-new').addEventListener('click', () => sheetForm($('alarm-form'), 'Novo alarme', { onClose: () => { $('alarm-result').textContent = ''; } }));
$('alarm-add').addEventListener('click', () => {
  const raw = $('alarm-value').value;
  const res = bridge.addUserAlarm($('alarm-output').value, $('alarm-above').value === '1', raw === '' ? NaN : Number(raw), $('alarm-critical').checked);
  $('alarm-result').textContent = res === 'ok' ? 'Adicionado.' : res;
  okOrToast(res, 'Alarme adicionado. Vale a partir da próxima captura.');
  $('alarm-result').style.color = res === 'ok' ? '' : 'var(--danger, #e5484d)';
  if (res === 'ok') { $('alarm-value').value = ''; loadAlarms(); renderSettingsMenu(); closeSheetWith($('alarm-form')); }
});

/** Mostra se a captura em andamento carregou os alarmes e quais estão disparados agora. */
let lastAlarmStatus = '';
function renderAlarmStatus(s) {
  let text = '';
  if (s && s.running && s.userAlarmsLoaded != null) {
    const firing = (s.alerts || []).filter((a) => String(a.id).startsWith('user_')).length;
    text = `Nesta captura: ${s.userAlarmsLoaded} ${s.userAlarmsLoaded === 1 ? 'alarme carregado' : 'alarmes carregados'}` +
      (firing ? `, ${firing} ${firing === 1 ? 'disparado' : 'disparados'} agora.` : '.');
  }
  if (text === lastAlarmStatus) return;
  lastAlarmStatus = text;
  $('alarm-status').textContent = text;
}

/** Faixa de uma corrida medida ("0-100" → "0 a 100 km/h"); a mesma no Resumo da viagem e no painel web. */
function runLabel(band) { return `${String(band).replace('-', ' a ')} km/h`; }

function loadTimers() {
  const box = $('timer-list');
  box.replaceChildren();
  parse(bridge.getTimedRuns(), []).forEach((r) => {
    const row = document.createElement('div');
    row.className = 'kv';
    const band = document.createElement('span');
    band.textContent = runLabel(r.band);
    const time = document.createElement('span');
    // Frenagem: tempo e distância até parar
    const m = (v) => (v != null ? ` (${fmt(v)} m)` : '');
    time.textContent = r.best != null ? `melhor ${fmt(r.best, 1)} s${m(r.bestM)} · último ${fmt(r.last, 1)} s${m(r.lastM)}` : 'sem medição';
    row.append(band, time);
    box.appendChild(row);
  });
}
holdToConfirm($('timer-clear'), () => { okOrToast(bridge.clearTimedRuns(), 'Tempos zerados.'); loadTimers(); });

/* ---------------------------------------------------------------- Mostradores */
/* Listas em vez de texto livre: a escala sempre termina numa marca do mostrador. */
const dashOptions = (id, values, label, current) => {
  const sel = $(id);
  sel.replaceChildren();
  values.forEach((v) => {
    const o = document.createElement('option');
    o.value = String(v);
    o.textContent = label(v);
    o.selected = v === current;
    sel.appendChild(o);
  });
};
const dashRange = (from, to, step) => Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step);
const signedPct = (v) => (v > 0 ? '+' : '') + String(v).replace('.', ',') + '%';

function loadDashboardSettings() {
  const d = parse(bridge.getDashboardSettings(), {});
  if (d.rpmMax == null) return;
  const speedTop = Math.ceil(d.speedMax / 20) * 20;
  const rpmTop = Math.ceil(d.rpmMax / 1000) * 1000;
  const speeds = dashRange(100, 300, 20);
  const rpms = dashRange(3000, 20000, 1000);
  const corrections = dashRange(-10, 15, 0.5);
  dashOptions('dash-speed-max', speeds.includes(speedTop) ? speeds : [speedTop, ...speeds], (v) => v + ' km/h', speedTop);
  dashOptions('dash-rpm-max', rpms.includes(rpmTop) ? rpms : [rpmTop, ...rpms], (v) => v.toLocaleString('pt-BR') + ' RPM', rpmTop);
  dashOptions('dash-correction', corrections, (v) => (v === 0 ? 'Sem correção' : signedPct(v)), d.speedCorrectionPct);
  $('dash-redline').value = String(d.rpmRedline);
  renderDashMore();
}

/** Resumo da "Escala" recolhida (C3): os três valores numa linha. */
function renderDashMore() {
  const opt = (id) => { const o = $(id).selectedOptions[0]; return o ? o.textContent : ''; };
  const red = Number($('dash-redline').value);
  setMore($('dash-more'), [opt('dash-speed-max'), opt('dash-rpm-max'), red ? 'vermelho em ' + red.toLocaleString('pt-BR') : ''].filter(Boolean).join(' · '));
}

function dashboardChanged(res, message) {
  $('dash-result').textContent = res === 'ok' ? message : res;
  okOrToast(res, message === 'Salvo.' ? 'Mostradores salvos.' : message);
  $('dash-result').style.color = res === 'ok' ? '' : 'var(--danger, #e5484d)';
  if (res !== 'ok') return;
  meta = parse(bridge.getProfileMeta(), meta);
  setupGauge();
  Dash.setMeta(meta);
  loadDashboardSettings();
}

/** Escala e correção salvam ao mudar (selects sem efeito colateral; a faixa vermelha, ao sair do campo). */
function saveDashboard(message = 'Salvo.') {
  const redline = $('dash-redline').value === '' ? NaN : Number($('dash-redline').value);
  dashboardChanged(bridge.setDashboardSettings(Number($('dash-rpm-max').value), redline, Number($('dash-speed-max').value), Number($('dash-correction').value)), message);
}
['dash-speed-max', 'dash-rpm-max', 'dash-correction', 'dash-redline'].forEach((id) => $(id).addEventListener('change', () => saveDashboard()));
$('dash-reset').addEventListener('click', () => dashboardChanged(bridge.resetDashboardSettings(), 'Voltou aos valores do perfil.'));

/* ---------------------------------------------------------------- Calibração dos sensores */
let sensorCal = null;
let sensorCalAt = 0;
const scRows = {};
const degSigned = (v, d = 1) => (v > 0 ? '+' : v < 0 ? '−' : '') + fmt(Math.abs(v), d) + '°';
const dpsSigned = (v) => (v > 0.05 ? '+' : v < -0.05 ? '−' : '') + fmt(Math.abs(v) < 0.05 ? 0 : Math.abs(v), 1);

/** Uma linha "nome: valor"; criada uma vez e depois só o texto muda. */
function scRow(key, name) {
  if (scRows[key]) return scRows[key];
  const row = document.createElement('div');
  row.className = 'sc-row';
  const n = document.createElement('span');
  n.textContent = name;
  const v = document.createElement('b');
  row.append(n, v);
  $('sc-values').appendChild(row);
  scRows[key] = v;
  return v;
}
const scSet = (key, name, text) => { const el = scRow(key, name); if (el.textContent !== text) el.textContent = text; };

function loadSensorCal() {
  sensorCal = parse(bridge.getSensorCalibration(), null);
  sensorCalAt = Date.now();
  if (!sensorCal) return;
  const t = sensorCal.trims || {};
  const lim = sensorCal.limits || { tiltDeg: 15, headingDeg: 45 };
  dashOptions('sc-pitch', dashRange(-lim.tiltDeg, lim.tiltDeg, 0.5), (v) => (v === 0 ? 'Sem ajuste' : degSigned(v)), Math.round((t.pitchDeg || 0) * 2) / 2);
  dashOptions('sc-roll', dashRange(-lim.tiltDeg, lim.tiltDeg, 0.5), (v) => (v === 0 ? 'Sem ajuste' : degSigned(v)), Math.round((t.rollDeg || 0) * 2) / 2);
  dashOptions('sc-heading', dashRange(-lim.headingDeg, lim.headingDeg, 1), (v) => (v === 0 ? 'Sem ajuste' : degSigned(v, 0)), Math.round(t.headingDeg || 0));
  renderSensorCal(lastState);
}

/** Valores ao vivo (desvio do giroscópio, celular, bússola) vêm do estado; os guardados, a cada 5 s durante a captura. */
function renderSensorCal(s) {
  if (!sensorCal) return;
  if (s && s.running && Date.now() - sensorCalAt > 5000) { sensorCal = parse(bridge.getSensorCalibration(), sensorCal); sensorCalAt = Date.now(); }
  const d = (s && s.derived) || {};
  scSet('gyro', 'Desvio do giroscópio', d.gyroBiasX != null
    ? `X ${dpsSigned(d.gyroBiasX)} · Y ${dpsSigned(d.gyroBiasY)} · Z ${dpsSigned(d.gyroBiasZ)} °/s`
    : 'medido parado no começo de cada captura');
  const m = sensorCal.imu;
  const off = (deg) => (deg >= 1 ? ` (${fmt(deg, 0)}° fora)` : '');
  scSet('up', 'Cima do módulo', m ? `eixo ${m.upAxis}${off(m.upOffDeg)}${m.upLocked ? ' · zerado à mão' : ''}` : 'ainda não aprendido (pare o carro)');
  scSet('fwd', 'Frente do módulo', m && m.forwardAxis
    ? `eixo ${m.forwardAxis}${off(m.forwardOffDeg)}${m.forwardLocked ? ' · calibrada à mão' : ''}`
    : 'ainda não aprendida (ande e freie em reta)');
  const c = sensorCal.compass;
  const pct = d.compassPct != null ? d.compassPct : c ? c.pct : null;
  const ready = d.compassPct != null ? !!d.compassReady : !!(c && c.ready);
  scSet('mag', 'Bússola do ESP32', pct == null || pct === 0 ? 'sem calibração (aprende andando com GPS)' : ready ? `pronta · ${pct}% da volta` : `aprendendo · ${pct}% da volta`);
  scSet('phone', 'Celular no suporte', d.phoneMountDeg != null
    ? `${fmt(d.phoneMountDeg, 0)}° em relação à frente`
    : (s && s.running ? 'aprendendo (ande em reta com GPS)' : 'aprendido a cada captura'));
  const sp = sensorCal.speed;
  scSet('speed', 'Fator da velocidade (GPS)', d.speedFactor != null
    ? `${fmt(d.speedFactor, 3)} · ${fmt(d.speedFactorKm, 0)} km conferidos`
    : sp && sp.factor != null ? `${fmt(sp.factor, 3)} · ${fmt(sp.km, 0)} km conferidos`
      : `aprendendo · ${fmt((d.speedFactorKm || (sp && sp.km) || 0), 1)} de 5 km (retas acima de 30 km/h com GPS)`);
  // Bateria pelo ESP32: a leitura de agora (já com o ajuste) e a calibração do multímetro, se houver
  const bv = s && s.readings && typeof s.readings.esp_batt_v === 'number' ? s.readings.esp_batt_v : null;
  const bc = sensorCal.battery;
  scSet('batt', 'Bateria pelo ESP32', (bv != null ? `${fmt(bv, 2)} V agora` : 'sem leitura agora (precisa da captura e do divisor)')
    + (bc ? ` · ajuste ×${fmt(bc.factor, 3)} (${batOrigem(bc)})` : ' · sem ajuste'));
  $('bat-fator-atual').textContent = bc
    ? `Fator em uso: ×${fmt(bc.factor, 3)}, ${batOrigem(bc)}.`
    : 'Fator em uso: ×1,000 (sem ajuste: vale a leitura crua do ESP32).';
  const pm = sensorCal.phoneImu;
  scSet('phoneImu', 'Movimento do celular (reserva)', pm
    ? `cima no eixo ${pm.upAxis}` + (pm.forwardAxis ? `, frente no ${pm.forwardAxis}` : ' (frente ainda não aprendida)')
    : 'ainda não aprendido (vale se o ESP32 cair)');
  const t = sensorCal.trims || {};
  const parts = [];
  if (t.pitchDeg) parts.push('frontal ' + degSigned(t.pitchDeg));
  if (t.rollDeg) parts.push('lateral ' + degSigned(t.rollDeg));
  if (t.headingDeg) parts.push('rumo ' + degSigned(t.headingDeg, 0));
  scSet('trim', 'Ajuste em uso', parts.length ? parts.join(' · ') : 'nenhum');
}

// De onde veio o fator da bateria: medido com o multímetro ou digitado à mão (multímetro 0)
function batOrigem(bc) {
  const dia = new Date(bc.at).toLocaleDateString('pt-BR');
  return bc.multimeterV > 0 ? `${fmt(bc.multimeterV, 2)} V no multímetro em ${dia}` : `digitado em ${dia}`;
}

function sensorCalDone(res, message) {
  $('sc-result').textContent = res === 'ok' ? message : res;
  $('sc-result').style.color = res === 'ok' ? '' : 'var(--danger, #e5484d)';
  okOrToast(res, message);
  if (res === 'ok') loadSensorCal();
}
// O ajuste fino salva ao escolher (selects sem efeito colateral; vale na hora)
['sc-pitch', 'sc-roll', 'sc-heading'].forEach((id) => $(id).addEventListener('change', () => sensorCalDone(
  bridge.setSensorTrims(Number($('sc-pitch').value), Number($('sc-roll').value), Number($('sc-heading').value)), 'Ajuste fino salvo.')));
holdToConfirm($('sc-zero'), () => sensorCalDone(bridge.setSensorTrims(0, 0, 0), 'Ajuste fino zerado.'));
holdToConfirm($('bat-calibrar'), () => {
  const v = parseFloat(String($('bat-multimetro').value).replace(',', '.'));
  sensorCalDone(bridge.calibrateBattery(Number.isFinite(v) ? v : 0), 'Bateria calibrada: a leitura do ESP32 já está corrigida.');
});
$('bat-aplicar').addEventListener('click', () => {
  const f = parseFloat(String($('bat-fator').value).replace(',', '.'));
  if (!Number.isFinite(f)) { sensorCalDone('Digite o fator, por exemplo 1,00.', ''); return; }
  if (Math.abs(f - 1) < 0.0005) { sensorCalDone(bridge.clearBatteryCalibration(), 'Fator ×1,00: vale a leitura crua do ESP32.'); return; }
  sensorCalDone(bridge.applyBatteryFactor(f, 0, 0), `Fator ×${fmt(f, 3)} aplicado à bateria do ESP32.`);
});
holdToConfirm($('bat-zerar'), () => sensorCalDone(bridge.clearBatteryCalibration(), 'Fator ×1,00: vale a leitura crua do ESP32.'));
$('sc-help-open').addEventListener('click', () => { $('sc-help').hidden = false; });
$('sc-help-close').addEventListener('click', () => { $('sc-help').hidden = true; });
/** "Recomeçar o aprendizado de": uma escolha e um botão de segurar 3 s (as mesmas mensagens de antes). */
const SC_FORGET = {
  imu: 'Nível e frente esquecidos. O app aprende de novo: pare o carro alguns segundos e depois ande, acelerando e freando em reta. Se quiser, refaça Zerar nível e Calibrar frente na aba Dinâmica.',
  compass: 'Bússola zerada. Ela aprende de novo andando com GPS, com curvas para todos os lados.',
  speed: 'O fator da velocidade será reaprendido. Até conferir 5 km de novo (retas acima de 30 km/h com GPS), vale o fator do perfil; a sugestão da correção também recomeça.',
  phone: 'O celular será reaprendido andando em reta com GPS.',
};
holdToConfirm($('sc-forget'), () => {
  const what = $('sc-forget-what').value;
  if (SC_FORGET[what]) sensorCalDone(bridge.forgetSensorCalibration(what), SC_FORGET[what]);
});

/* ---------------------------------------------------------------- Sobre */
const appInfo = parse(bridge.getAppInfo(), {});
const appVersion = appInfo.versionName ? `Versão ${appInfo.versionName} (build ${appInfo.versionCode}${appInfo.buildType === 'release' ? '' : ', ' + appInfo.buildType})` : '';
$('about-version').textContent = appVersion;
$('about-version-full').textContent = appVersion;
$('about-open').addEventListener('click', () => { $('about-panel').hidden = false; });
$('about-close').addEventListener('click', () => { $('about-panel').hidden = true; });

/* ---------------------------------------------------------------- Diagnóstico */
const mb = (bytes) => fmt(bytes / 1048576, bytes < 10485760 ? 1 : 0) + ' MB';

let diagFiles = [];

function renderDiagnostics() {
  const d = parse(bridge.getDiagnostics(), { enabled: false, files: [] });
  $('diag-enabled').checked = !!d.enabled;
  $('script-entry').hidden = !d.enabled;
  const box = $('diag-files');
  box.innerHTML = html`${d.files.length ? '' : emptyState('file', 'Nenhum arquivo gravado', 'As gravações de diagnóstico aparecem aqui depois da primeira captura.')}`;
  diagFiles = d.files;
  // Exportar tudo vale com qualquer gravação; apagar todas, só se houver alguma parada.
  $('diag-clear-row').hidden = !d.files.length;
  $('diag-clear').hidden = !d.files.some((f) => !f.active);
  // Rede CAN em formatos abertos (candump e DBC): só para perfis com sinais da escuta CAN.
  $('diag-can-row').hidden = !(d.canSignals > 0);
  d.files.forEach((f) => {
    const el = document.createElement('div');
    el.className = 'item';
    const label = document.createElement('b');
    label.textContent = f.name;
    el.appendChild(label);
    const info = document.createElement('div');
    info.className = 'kv';
    info.innerHTML = html`<span>${mb(f.size)}</span><span>${dt(f.modified)}</span>${f.active ? html`<span class="rec">● gravando</span>` : ''}`;
    el.appendChild(info);
    const actions = document.createElement('div');
    actions.className = 'actions';
    actions.innerHTML = html`<button class="btn btn-small" data-diag-export>Exportar (.gz)</button>${
      d.canSignals > 0 && f.name.endsWith('.jsonl') ? html`<button class="btn btn-small" data-diag-candump>Exportar rede CAN (.log)</button>` : ''}${
      f.active ? '' : html`<button class="btn btn-small btn-danger-outline" data-diag-delete>Apagar</button>`}`;
    actions.querySelectorAll('button').forEach((b) => { b.dataset.name = f.name; });
    el.appendChild(actions);
    box.appendChild(el);
  });
}

$('diag-export-all').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  btn.textContent = 'Gerando…';
  const res = await nativeAsync((id) => bridge.exportAllDiagnostics(id)).catch((err) => err.message);
  btn.disabled = false;
  btn.textContent = 'Exportar tudo (.zip)';
  if (res !== 'ok') alert(res);
});
$('diag-clear').addEventListener('click', () => {
  const gone = diagFiles.filter((f) => !f.active);
  if (!gone.length) return;
  const size = mb(gone.reduce((sum, f) => sum + f.size, 0));
  const keep = diagFiles.length - gone.length ? '\n\nA gravação em andamento será mantida.' : '';
  if (!confirm(`Apagar ${gone.length === 1 ? 'a gravação' : `as ${gone.length} gravações`} de diagnóstico (${size})? Isso não pode ser desfeito.${keep}`)) return;
  const r = parse(bridge.deleteAllDiagnostics(), { error: 'erro' });
  if (r.error) { alert(r.error); renderDiagnostics(); return; }
  let text = r.deleted === 1 ? `1 gravação apagada (${mb(r.bytes)}).` : `${r.deleted} gravações apagadas (${mb(r.bytes)}).`;
  if (r.kept) text += r.kept === 1 ? ' 1 em uso foi mantida.' : ` ${r.kept} em uso foram mantidas.`;
  toast(text);
  renderDiagnostics();
});
$('diag-enabled').addEventListener('change', (e) => { bridge.setDiagnosticRecording(e.target.checked); $('script-entry').hidden = !e.target.checked; });
$('diag-export-dbc').addEventListener('click', () => {
  const res = bridge.exportCanDbc();
  if (res !== 'ok') alert(res);
});
$('diag-files').addEventListener('click', async (e) => {
  const dump = e.target.closest('[data-diag-candump]');
  if (dump) {
    dump.disabled = true;
    dump.textContent = 'Gerando…';
    const res = await nativeAsync((id) => bridge.exportCandump(id, dump.dataset.name)).catch((err) => err.message);
    dump.disabled = false;
    dump.textContent = 'Exportar rede CAN (.log)';
    if (res !== 'ok') alert(res);
    return;
  }
  const exp = e.target.closest('[data-diag-export]');
  const del = e.target.closest('[data-diag-delete]');
  if (exp) {
    const res = bridge.exportDiagnostic(exp.dataset.name);
    if (res !== 'ok') alert(res);
  } else if (del && confirm('Apagar ' + del.dataset.name + '?')) {
    const res = bridge.deleteDiagnostic(del.dataset.name);
    if (res !== 'ok') alert(res);
    renderDiagnostics();
  }
});

/* ---------------------------------------------------------------- Zona de privacidade */
/* Mesmo ajuste do painel (Meus Dados): dentro das zonas, o que sai do celular vai sem a posição. */
let privacy = { zones: [], max: 3, here: null };

function privacyMessage(text, isError) {
  $('privacy-result').textContent = text;
  $('privacy-result').style.color = isError ? 'var(--danger, #e5484d)' : '';
}

function loadPrivacyZones() {
  privacy = parse(bridge.getPrivacyZones(), { zones: [], max: 3, here: null });
  const box = $('privacy-list');
  box.replaceChildren();
  privacy.zones.forEach((z, i) => {
    const row = document.createElement('div');
    row.className = 'item';
    const text = document.createElement('span');
    const name = document.createElement('b');
    name.textContent = z.name;
    const nums = document.createElement('span');
    nums.textContent = ` ${fmt(z.lat, 5)}, ${fmt(z.lon, 5)} · raio ${fmt(z.radiusM)} m`;
    markNums(nums);
    text.append(name, nums);
    const del = document.createElement('button');
    del.className = 'btn btn-small btn-danger-outline';
    del.textContent = 'Remover';
    del.addEventListener('click', () => {
      if (!confirm(`Remover a zona "${z.name}"? O percurso volta a sair nesse lugar.`)) return;
      savePrivacyZones(privacy.zones.filter((_, j) => j !== i), 'Zona de privacidade atualizada.');
    });
    row.append(text, del);
    box.appendChild(row);
  });
  $('privacy-form').hidden = privacy.zones.length >= privacy.max;
  if (privacy.zones.length >= privacy.max) privacyMessage('Limite de 3 zonas. Remova uma para adicionar outra.', false);
}

function savePrivacyZones(zones, okText) {
  const res = bridge.setPrivacyZones(JSON.stringify(zones));
  privacyMessage(res === 'ok' ? okText : res, res !== 'ok');
  okOrToast(res, okText);
  loadPrivacyZones();
  return res === 'ok';
}

/** "-10.12345, -20.12345" (como os mapas copiam) → { lat, lon }, ou null. */
function parseCenter(text) {
  const m = /^\s*(-?\d{1,3}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(String(text || ''));
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

$('privacy-here').addEventListener('click', () => {
  loadPrivacyZones();
  if (!privacy.here) { privacyMessage('Sem posição do GPS agora. Comece uma captura com a localização ligada, ou digite o centro.', true); return; }
  $('privacy-center').value = `${privacy.here.lat.toFixed(5)}, ${privacy.here.lon.toFixed(5)}`;
  privacyMessage('Posição atual no centro. Dê um nome e toque em Adicionar zona.', false);
});
$('privacy-add').addEventListener('click', () => {
  const center = parseCenter($('privacy-center').value);
  if (!center) { privacyMessage('Informe o centro como latitude e longitude separadas por vírgula, com ponto nos decimais (ex.: -10.12345, -20.12345).', true); return; }
  const name = $('privacy-name').value.trim();
  if (!name) { privacyMessage('Dê um nome à zona.', true); return; }
  const zone = { name, lat: center.lat, lon: center.lon, radiusM: Number($('privacy-radius').value) };
  if (savePrivacyZones(privacy.zones.concat([zone]), 'Zona de privacidade atualizada.')) {
    $('privacy-name').value = '';
    $('privacy-center').value = '';
  }
});
loadPrivacyZones();
