'use strict';
/* Ligações restantes e inicialização (carregado por último). Os arquivos app-*.js compartilham o escopo global e são carregados em ordem (index.html). */
$('import-profile').addEventListener('click', () => {
  const res = parse(bridge.importProfile($('profile-json').value), { ok: false, error: 'resposta inválida' });
  const out = $('import-result');
  out.textContent = res.ok ? `Perfil "${res.id}" importado.` : `Erro: ${res.error}`;
  out.style.color = res.ok ? 'var(--accent)' : 'var(--red)';
  if (res.ok) loadSettings();
});
$('trips').addEventListener('click', (e) => {
  const sum = e.target.closest('[data-summary]');
  const more = e.target.closest('[data-trip-more]');
  if (!sum && !more) return;
  e.preventDefault(); // os botões ficam no resumo da viagem: tocar neles não abre nem fecha a viagem
  if (sum) {
    const item = sum.closest('details');
    if (item) item.open = true;
    showTripSummary(sum);
    return;
  }
  const t = historyTrips[more.dataset.tripMore];
  if (t) tripMenu(t);
});
// Um .zip com o CSV de cada viagem do veículo e o GPX das que têm GPS, no menu de compartilhamento.
async function exportHistoryZip() {
  toast('Gerando o arquivo .zip…');
  const res = await nativeAsync((id) => bridge.exportAllTrips(id)).catch((err) => err.message);
  if (res !== 'ok') alert(res);
}
async function clearHistoryAsk() {
  if (!confirm('Apagar as viagens, a telemetria e as falhas deste veículo? Isso não pode ser desfeito. Os totais (km, consumo e calibrações) ficam guardados.')) return;
  const res = await nativeAsync((id) => bridge.deleteAllHistory(id)).catch((err) => err.message);
  $('history-result').textContent = res === 'ok' ? 'Histórico apagado.'
    : res === 'ok:keep' ? 'Histórico apagado. A viagem em andamento foi mantida.' : res;
  loadHistory();
}
$('history-more').addEventListener('click', () => actionMenu('Histórico', [
  { label: 'Exportar tudo (.zip)', hint: 'CSV de cada viagem e GPX das que têm GPS', action: exportHistoryZip },
  { label: 'Apagar histórico', hint: 'Os totais (km, consumo e calibrações) ficam guardados', danger: true, action: clearHistoryAsk },
]));
// Recomeço do zero: os totais guardados das viagens apagadas deixam de contar
$('clear-kept').addEventListener('click', async () => {
  if (!confirm('Zerar todos os totais guardados das viagens já apagadas? O hodômetro do app, os parciais do computador de bordo, o consumo estimado dos intervalos e a sugestão da velocidade passam a contar só as viagens gravadas. Para uma parte só, use o Zerar dela. Isso não pode ser desfeito.')) return;
  const res = await nativeAsync((id) => bridge.clearKeptHistory(id)).catch((err) => err.message);
  $('history-result').textContent = res === 'ok' ? 'Totais guardados zerados.' : res;
  loadKept();
});
$('notif-fix').addEventListener('click', () => bridge.openNotificationSettings());
$('bgloc-fix').addEventListener('click', () => bridge.requestBackgroundLocation());
$('ask-bgloc').addEventListener('click', () => bridge.requestBackgroundLocation());
$('open-app-settings').addEventListener('click', () => bridge.openAppSettings());
$('ask-permissions').addEventListener('click', () => bridge.requestPermissions());
$('toggle').addEventListener('click', () => {
  if (lastState && lastState.running) bridge.stopCapture(); else bridge.startCapture();
});
$('can-dialog-go').addEventListener('click', () => $('can-dialog').close());
// Sem resposta, o aviso fecha sozinho e a captura segue só com o OBD (o app continua tentando o ESP32)
let canDialogTimer = null;
function canDialogTick(left) {
  $('can-dialog-count').textContent = `Continua só com o OBD em ${left} s`;
  if (left <= 0) { $('can-dialog').close(); return; }
  canDialogTimer = setTimeout(() => canDialogTick(left - 1), 1000);
}
new MutationObserver(() => {
  clearTimeout(canDialogTimer);
  if (!$('can-dialog').open) return;
  $('can-dialog').style.setProperty('--dialog-ms', CAN_DIALOG_AUTO_S * 1000 + 'ms');
  canDialogTick(CAN_DIALOG_AUTO_S);
}).observe($('can-dialog'), { attributes: true, attributeFilter: ['open'] });
$('can-dialog-stop').addEventListener('click', () => {
  $('can-dialog').close();
  if (lastState && lastState.running) bridge.stopCapture();
});

setupGauge();
Dash.mount($('dash-host'));
Dash.setMeta(meta);
// Dinâmica: Zerar nível e Calibrar frente mexem só na orientação guardada no app (nada vai ao ESP32 nem ao carro)
Dash.setImuAction((kind) => bridge.imuCalibrate(kind) !== false);
// Tema, dia/noite e cor vão ao app, que os manda com a leitura ao vivo para o painel web seguir.
const sendDashPrefs = (p) => bridge.setDashPrefs(JSON.stringify(p));
Dash.onUserPrefs(sendDashPrefs);
// Dia e noite dos mostradores mudam o brilho da tela (Ajustes → Painel e alertas → Aparência)
Dash.onScheme(() => updateDashMode());
$('dash-night-dim').value = String(Dash.nightDim);
$('dash-night-dim').addEventListener('change', (e) => Dash.setNightDim(e.target.value));
$('dash-night-screen').value = String(nightScreen());
$('dash-night-screen').addEventListener('change', (e) => {
  try { localStorage.setItem(NIGHT_SCREEN_KEY, e.target.value); } catch (err) { /* vale até fechar o app */ }
  updateDashMode();
});
sendDashPrefs(Dash.prefs);
updateDashMode();
maybeWelcome();
// Manutenção vencida ou perto de vencer: faixa no alto ao abrir o app (no máximo a cada 12 h)
mtConferirAvisos('abrir').catch(() => {});
window.onTelemetry = onTelemetry;
// Luz do ambiente (sensor do celular, com histerese no app): vale para o "Luz auto" dos mostradores
window.onAmbientLight = (scheme) => { if (window.Dash && Dash.setAmbient) Dash.setAmbient(scheme); };
// Cor do sistema (Material You): lida uma vez por abertura; o tema guarda para já abrir com ela na próxima
if (window.AppTheme) AppTheme.setSystemColors(bridge.systemAccent());
// O app só envia o estado quando ele muda; com a captura parada, pede o atual ao abrir.
try { onTelemetry(JSON.parse(bridge.getState())); } catch (e) { /* pré-visualização sem estado */ }
// Firmware novo para a escuta CAN: pergunta uma vez ao abrir o app parado (espera outro aviso aberto fechar)
fwMaybeAsk();
