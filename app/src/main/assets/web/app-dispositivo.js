'use strict';
/* Pronto para viajar e Bluetooth. Os arquivos app-*.js compartilham o escopo global e são carregados em ordem (index.html). */
/* ---------------------------------------------------------------- Pronto para viajar */
const READY_ACTIONS = {
  bluetooth: () => bridge.requestPermissions(), location: () => bridge.requestPermissions(),
  notifications: () => bridge.openNotificationSettings(), bgLocation: () => bridge.requestBackgroundLocation(),
  battery: () => bridge.openAppSettings(),
  adapter: () => showInSettings($('adapter-select')),
  trigger: () => showInSettings($('trigger-list')),
  companion: () => showInSettings($('companion-card')),
};

function renderReadiness() {
  const items = parse(bridge.getReadiness(), []);
  const box = $('readiness');
  box.replaceChildren();
  items.forEach((it) => {
    const row = document.createElement('div');
    row.className = 'ready-item';
    row.dataset.ok = String(!!it.ok);
    const mark = document.createElement('span');
    mark.className = 'st st-' + (it.ok ? 'ok' : 'warn');
    mark.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.textContent = it.label;
    row.append(mark, label);
    if (!it.ok && READY_ACTIONS[it.id]) {
      const b = document.createElement('button');
      b.className = 'btn btn-small';
      b.textContent = 'Corrigir';
      b.addEventListener('click', READY_ACTIONS[it.id]);
      row.appendChild(b);
    } else {
      row.appendChild(document.createElement('span'));
    }
    const hint = document.createElement('span');
    hint.className = 'hint';
    hint.textContent = it.hint || '';
    row.appendChild(hint);
    box.appendChild(row);
  });
  const missing = items.filter((it) => !it.ok && it.id !== 'trigger' && it.id !== 'companion').length;
  const pill = $('ready-summary');
  pill.textContent = missing ? `${missing} pendente${missing > 1 ? 's' : ''}` : 'Tudo pronto';
  pill.className = 'pill ' + (missing ? 'pill-warn' : 'pill-ok');
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && $('tab-settings').classList.contains('active')) renderReadiness();
});
$('idle-timeout').addEventListener('change', (e) => { bridge.setIdleTimeoutMin(Number(e.target.value)); toast('Encerramento por inatividade salvo.'); });
$('resume-window').addEventListener('change', (e) => { bridge.setResumeWindowMin(Number(e.target.value)); toast('Continuação da viagem salva.'); });
$('save-odometer').addEventListener('click', () => {
  const v = parseFloat(String($('odometer').value).replace(',', '.'));
  bridge.setOdometerKm(Number.isFinite(v) ? v : 0);
  $('odometer-result').textContent = Number.isFinite(v) && v > 0
    ? `Salvo: o Total passa a acompanhar o hodômetro (${fmt(v)} km).`
    : 'Removido: o Total volta a somar só as viagens gravadas.';
  toast(Number.isFinite(v) && v > 0 ? `Hodômetro salvo: ${fmt(v)} km.` : 'Hodômetro removido.');
});

/* ---------------------------------------------------------------- Bluetooth pareado */
const csvList = (v) => String(v || '').split(/[,;]/).map((x) => x.trim()).filter(Boolean);
const sameDevice = (entry, d) => entry.toLowerCase() === d.address.toLowerCase() || (d.name && entry.toLowerCase() === d.name.toLowerCase());
let bonded = [];
/** Adaptadores BLE da última busca; ficam na lista como "ble:<MAC>" (não precisam de pareamento). */
let bleFound = [];
const BLE_PREFIX = 'ble:';
const isBle = (v) => String(v || '').toLowerCase().startsWith(BLE_PREFIX);

function loadBluetooth(s) {
  const data = parse(bridge.getBondedDevices(), { permission: false, devices: [] });
  bonded = data.devices || [];
  const sel = $('adapter-select');
  sel.replaceChildren();
  const auto = document.createElement('option');
  auto.value = '';
  auto.textContent = `Automático (${(s && s.profileAdapterNames) || 'nomes do perfil'})`;
  sel.appendChild(auto);
  bonded.forEach((d) => {
    const o = document.createElement('option');
    o.value = d.address;
    o.textContent = `${d.name || 'Sem nome'} — ${d.address}`;
    sel.appendChild(o);
  });
  bleFound.forEach((d) => {
    const o = document.createElement('option');
    o.value = BLE_PREFIX + d.address;
    o.textContent = `${d.name} — ${d.address} (BLE)`;
    sel.appendChild(o);
  });
  const current = csvList($('adapter-names').value);
  const match = current.length === 1 ? bonded.find((d) => sameDevice(current[0], d)) : null;
  const bleCurrent = current.length === 1 && isBle(current[0]) ? current[0] : null;
  if (match) sel.value = match.address;
  else if (bleCurrent) {
    let o = [...sel.options].find((x) => x.value.toLowerCase() === bleCurrent.toLowerCase());
    if (!o) {
      o = document.createElement('option');
      o.value = bleCurrent;
      o.textContent = `Adaptador BLE — ${bleCurrent.slice(BLE_PREFIX.length)}`;
      sel.appendChild(o);
    }
    sel.value = o.value;
  } else if (current.length) {
    const o = document.createElement('option');
    o.value = '__manual';
    o.textContent = `Digitado: ${current.join(', ')}`;
    sel.appendChild(o);
    sel.value = '__manual';
  }
  sel.disabled = !data.permission;
  if (!data.permission) {
    auto.textContent = 'Permita o Bluetooth em Permissões para listar os pareados';
  }
  renderTriggers();
  renderCompanion();
}

/** Gatilhos: caixas para os pareados (exceto o adaptador); o campo de texto guarda o resto. */
function renderTriggers() {
  const box = $('trigger-list');
  box.replaceChildren();
  const adapter = $('adapter-select').value;
  const entries = csvList($('extra-triggers').value);
  bonded.filter((d) => d.address !== adapter).forEach((d) => {
    const label = document.createElement('label');
    label.className = 'check';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = 'trigger-' + d.address.replace(/:/g, '');
    input.checked = entries.some((e) => sameDevice(e, d));
    input.addEventListener('change', () => toggleTrigger(d, input.checked));
    const text = document.createElement('span');
    text.textContent = (d.name || 'Sem nome') + ' ';
    const mac = document.createElement('span');
    mac.className = 'mac';
    mac.textContent = d.address;
    text.appendChild(mac);
    label.append(input, text);
    box.appendChild(label);
  });
}

function toggleTrigger(d, on) {
  const rest = csvList($('extra-triggers').value).filter((e) => !sameDevice(e, d));
  if (on) rest.push(d.address);
  $('extra-triggers').value = rest.join(', ');
}

$('adapter-select').addEventListener('change', (e) => {
  const v = e.target.value;
  if (v === '__manual') return;
  $('adapter-names').value = v; // vazio = automático
  // O adaptador não pode ser também gatilho de si mesmo na lista
  const d = bonded.find((x) => x.address === v);
  if (d) toggleTrigger(d, false);
  renderTriggers();
});
$('refresh-bt').addEventListener('click', () => loadBluetooth(parse(bridge.getSettings(), {})));
$('scan-ble').addEventListener('click', async () => {
  const btn = $('scan-ble');
  btn.disabled = true;
  $('bt-result').textContent = 'Procurando adaptadores BLE por perto (8 s)…';
  try {
    const r = parse(await nativeAsync((id) => bridge.scanBleAdapters(id)), { devices: [] });
    bleFound = r.devices || [];
    loadBluetooth(parse(bridge.getSettings(), {}));
    $('bt-result').textContent = bleFound.length
      ? `${bleFound.length === 1 ? '1 aparelho BLE encontrado' : `${bleFound.length} aparelhos BLE encontrados`}. Escolha o adaptador na lista e salve.`
      : 'Nenhum aparelho BLE por perto. Ligue a chave do carro, deixe o celular perto do adaptador e tente de novo.';
  } catch (e) {
    $('bt-result').textContent = e.message || 'Não deu para buscar adaptadores BLE.';
  } finally {
    btn.disabled = false;
  }
});
$('save-bt').addEventListener('click', () => {
  bridge.setAdapterNames($('adapter-names').value);
  bridge.setExtraTriggers($('extra-triggers').value);
  renderCompanion();
  $('bt-result').textContent = 'Salvo. Vale a partir da próxima captura.';
  toast('Bluetooth salvo. Vale a partir da próxima captura.');
});

/* ---------------------------------------------------------------- Vínculo com o Android (CompanionDeviceManager) */
/** Aparelhos escolhidos (adaptador, escuta, gatilhos) e se cada um já está vinculado ao app no Android. */
function renderCompanion() {
  const data = parse(bridge.getCompanion(), { supported: false, devices: [] });
  const card = $('companion-card');
  card.hidden = !data.supported;
  if (!data.supported) return;
  const box = $('companion-list');
  box.replaceChildren();
  (data.devices || []).forEach((d) => {
    const row = document.createElement('div');
    row.className = 'companion-row';
    const name = document.createElement('span');
    name.className = 'companion-name';
    name.textContent = `${d.name || 'Sem nome'} (${d.role})`;
    const mac = document.createElement('span');
    mac.className = 'mac';
    mac.textContent = d.address;
    name.appendChild(mac);
    const pill = document.createElement('span');
    pill.className = 'pill ' + (d.linked ? 'pill-ok' : '');
    pill.textContent = d.linked ? 'Vinculado' : 'Sem vínculo';
    const b = document.createElement('button');
    b.className = 'btn btn-small';
    b.type = 'button';
    b.textContent = d.linked ? 'Desvincular' : 'Vincular';
    b.addEventListener('click', () => (d.linked ? unlinkCompanion(d) : linkCompanion(d, b)));
    row.append(name, pill, b);
    box.appendChild(row);
  });
}

async function linkCompanion(d, b) {
  b.disabled = true;
  $('companion-result').textContent = 'Confirme na janela do Android. O aparelho precisa estar ligado (chave do carro).';
  try {
    await nativeAsync((id) => bridge.linkCompanion(id, d.address));
    $('companion-result').textContent = `${d.name || d.address} vinculado: a captura pode começar sozinha em segundo plano.`;
    toast('Aparelho vinculado ao Android.');
  } catch (e) {
    $('companion-result').textContent = e.message || 'Não deu para vincular.';
  } finally {
    renderCompanion();
    renderReadiness();
  }
}

function unlinkCompanion(d) {
  const ok = bridge.unlinkCompanion(d.address);
  $('companion-result').textContent = ok ? `${d.name || d.address} desvinculado (o pareamento continua).` : 'Não deu para desvincular.';
  renderCompanion();
  renderReadiness();
}

/* ---------------------------------------------------------------- Escuta CAN (ESP32) */
function loadCanCard(s) {
  $('can-card').hidden = !(s && s.canSignals > 0);
  if ($('can-card').hidden) return;
  const sel = $('can-adapter');
  const current = s.canAdapterNames || '';
  sel.replaceChildren();
  const none = document.createElement('option');
  none.value = '';
  none.textContent = 'Sem escuta CAN';
  sel.appendChild(none);
  bonded.forEach((d) => {
    const o = document.createElement('option');
    o.value = d.address;
    o.textContent = `${d.name || 'Sem nome'} — ${d.address}`;
    sel.appendChild(o);
  });
  const match = bonded.find((d) => sameDevice(current, d));
  if (match) sel.value = match.address;
  else if (current) {
    const o = document.createElement('option');
    o.value = current;
    o.textContent = `Digitado: ${current}`;
    sel.appendChild(o);
    sel.value = current;
  }
  if (lastState && lastState.running && lastState.canStatus) $('can-result').textContent = 'Nesta captura: ' + lastState.canStatus + '.';
  // Firmware do ESP32 (app-firmware.js, carregado depois deste arquivo)
  if (typeof renderFirmwareCard === 'function') renderFirmwareCard();
  // Senha do Bluetooth da escuta (app-senha.js)
  if (typeof renderSenhaCard === 'function') renderSenhaCard();
  // Velocidade da rede da escuta (app-velocidade.js)
  if (typeof renderVelocidadeCard === 'function') renderVelocidadeCard();
}

$('can-save').addEventListener('click', () => {
  if ($('can-adapter').value === $('adapter-select').value && $('can-adapter').value) {
    toast('O adaptador de escuta não pode ser o mesmo do ELM327.', true);
    return;
  }
  okOrToast(bridge.setCanAdapter($('can-adapter').value), $('can-adapter').value ? 'Escuta CAN salva. Vale a partir da próxima captura.' : 'Escuta CAN desligada.');
  renderCompanion();
});

$('can-test').addEventListener('click', async () => {
  const btn = $('can-test');
  btn.disabled = true;
  btn.textContent = 'Ouvindo…';
  const box = $('can-result');
  box.textContent = 'Conectando ao adaptador e ouvindo a rede por 15 s, com a ignição ligada…';
  const r = parse(await nativeAsync((id) => bridge.testCanListen(id, 15)).catch((e) => JSON.stringify({ ok: false, error: e.message })), { ok: false });
  btn.disabled = false;
  btn.textContent = 'Testar (15 s)';
  box.replaceChildren();
  if (!r.ok) { box.textContent = r.error || 'Falha no teste.'; toast(r.error || 'Falha no teste.', true); return; }
  const head = document.createElement('p');
  head.textContent = `${fmt(r.frames)} quadros recebidos.`;
  box.appendChild(head);
  (r.values || []).forEach((v) => {
    const row = document.createElement('div');
    row.className = 'kv';
    const name = document.createElement('span');
    name.textContent = v.name;
    const val = document.createElement('b');
    val.textContent = v.value == null ? 'sem leitura' : `${fmt(v.value, v.decimals)} ${v.unit}`;
    row.append(name, val);
    box.appendChild(row);
  });
  toast('Teste da escuta CAN concluído.');
});
