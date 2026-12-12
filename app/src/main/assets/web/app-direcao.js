'use strict';
/* Ao dirigir (Ajustes → Painel e alertas): avisos falados e telas travadas com o carro andando.
   A partir de DRIVE_MOVING_KMH, só o Painel e os Detalhes ficam abertos; as outras abas (formulários, listas,
   assistente) dão lugar a um cartão com botões grandes. Voltam quando o carro fica DRIVE_STOPPED_MS parado.
   "Sou passageiro" libera até o fim da viagem. O roteiro de captura aberto não trava (tem passos andando). */
const DRIVE_LOCK_KEY = 'drive_lock';
const DRIVE_FREE_TABS = new Set(['dash', 'panel']);
const DRIVE_MOVING_KMH = 10;
const DRIVE_STOPPED_KMH = 3;
const DRIVE_STOPPED_MS = 10000;
const DRIVE_GPS_MAX_AGE_MS = 5000;

let driveMoving = false;
let driveStoppedSince = null;
let drivePassengerTrip = null;

function driveLockEnabled() {
  try { return localStorage.getItem(DRIVE_LOCK_KEY) !== '0'; } catch (e) { return true; }
}

/** Velocidade do carro (OBD ou rede CAN, pelo papel do perfil); sem ela, a do GPS recente. */
function driveSpeedKmh(s) {
  const r = s.readings || {};
  const v = r[(meta.roles || {}).speed || 'speed'];
  if (Number.isFinite(v)) return v;
  if (s.gps && s.gps.ageMs < DRIVE_GPS_MAX_AGE_MS && Number.isFinite(s.gps.speedKmh)) return s.gps.speedKmh;
  return null;
}

/** Chamado a cada atualização do app: decide se o carro está andando, com folga para não piscar no trânsito. */
function updateDriveState(s, now = Date.now()) {
  if (!s || !s.running) {
    driveMoving = false;
    driveStoppedSince = null;
    drivePassengerTrip = null;
  } else {
    const v = driveSpeedKmh(s);
    if (v != null && v >= DRIVE_MOVING_KMH) {
      driveMoving = true;
      driveStoppedSince = null;
    } else if (v != null && v < DRIVE_STOPPED_KMH) {
      if (driveStoppedSince == null) driveStoppedSince = now;
      if (now - driveStoppedSince >= DRIVE_STOPPED_MS) driveMoving = false;
    } else {
      driveStoppedSince = null; // entre 3 e 10 km/h (ou sem velocidade), fica como estava
    }
    if (drivePassengerTrip != null && s.tripId != null && drivePassengerTrip !== s.tripId) drivePassengerTrip = null;
  }
  applyDriveLock();
}

function applyDriveLock() {
  const active = document.querySelector('.tab.active');
  const tab = active ? active.dataset.tab : 'dash';
  const scriptOpen = !$('script-run').hidden;
  const locked = driveLockEnabled() && driveMoving && drivePassengerTrip == null && !scriptOpen && !DRIVE_FREE_TABS.has(tab);
  const panel = $('drive-lock');
  if (panel.hidden === !locked) return;
  panel.hidden = !locked;
  document.body.classList.toggle('drive-locked', locked);
  if (locked) {
    // Teclado aberto num campo da aba some junto com ela
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    const main = document.querySelector('main');
    if (main) main.scrollTop = 0;
  }
}

$('drive-lock-dash').addEventListener('click', () => {
  const dash = document.querySelector('.tab[data-tab="dash"]');
  if (dash) dash.click();
});
$('drive-lock-passenger').addEventListener('click', () => {
  drivePassengerTrip = (lastState && lastState.tripId != null) ? lastState.tripId : 'captura';
  applyDriveLock();
});
document.querySelectorAll('.tab').forEach((btn) => btn.addEventListener('click', () => applyDriveLock()));

/* Ajustes → Painel e alertas → Ao dirigir */
$('drive-lock-on').checked = driveLockEnabled();
$('drive-lock-on').addEventListener('change', (e) => {
  try { localStorage.setItem(DRIVE_LOCK_KEY, e.target.checked ? '1' : '0'); } catch (err) { /* vale até fechar o app */ }
  toast(e.target.checked ? 'Telas travadas com o carro andando.' : 'Telas liberadas com o carro andando.');
  applyDriveLock();
});
$('alert-voice').addEventListener('change', (e) => {
  bridge.setAlertVoice(e.target.value);
  toast('Avisos falados salvos.');
});
$('alert-voice-test').addEventListener('click', () => bridge.testAlertVoice());
