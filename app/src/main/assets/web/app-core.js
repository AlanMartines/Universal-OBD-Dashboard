'use strict';
/* Ponte nativa, utilitários e abas. Os arquivos app-*.js compartilham o escopo global e são carregados em ordem (index.html). */
/* Ponte nativa: um objeto por assunto (pacote bridge do app). Cada chamada à `bridge` acha o método no objeto
   que o tem. Fora do app (navegador) usa um simulador para pré-visualização. */
const NATIVE_BRIDGES = ['AndroidBridge', 'AndroidHistory', 'AndroidFuel', 'AndroidDiag', 'AndroidAi', 'AndroidRemote', 'AndroidCapture', 'AndroidMaintenance', 'AndroidFirmware', 'AndroidTpms']
  .map((n) => window[n]).filter(Boolean);
const bridge = NATIVE_BRIDGES.length ? new Proxy({}, {
  get: (_, name) => {
    const target = NATIVE_BRIDGES.find((o) => typeof o[name] === 'function');
    return target ? (...args) => target[name](...args) : undefined;
  },
}) : {
  getRemoteStatus: () => '{"paired":false,"installationId":"pré-visualização"}',
  remotePair: () => '{"ok":false,"error":"Pareamento disponível só no app"}',
  remoteSave: () => 'ok', remoteSendNow: () => '{"ok":true,"message":"Disponível só no app"}', remoteUnpair: () => 'ok',
  getPrivacyZones: () => '{"zones":[],"max":3,"minRadiusM":100,"maxRadiusM":2000,"here":null}', setPrivacyZones: () => 'ok',
  startCapture() {}, stopCapture() {}, requestPermissions() {}, imuCalibrate: () => true, setDashPrefs: () => true, setScreenBrightness() {},
  systemAccent: () => '{}',
  getPermissions: () => '{}',
  getProfileMeta: () => JSON.stringify({ vehicleName: 'Pré-visualização', outputs: [], dashboard: { rpmMax: 7000, rpmRedline: 6250 },
    thermal: { thermostatOpenC: 87, fanStage1C: 97, fanStage2C: 103, criticalC: 105 }, fuel: { tankCapacityL: 48, flex: true }, roles: {} }),
  listProfiles: () => '[]', selectProfile: () => 'ok', importProfile: () => '{"ok":false,"error":"sem app"}',
  getSettings: () => '{"ethanolPct":0}', getAppInfo: () => '{"versionName":"pré-visualização","versionCode":0,"buildType":"debug"}', setEthanolPercent() {}, setGasolineEthanolPercent() {}, setFuelLevel() {}, markTankFull: () => 48,
  setAdapterNames() {}, setExtraTriggers() {},
  getCompanion: () => JSON.stringify({ supported: true, devices: [
    { address: 'AA:BB:CC:DD:EE:01', name: 'OBDII', role: 'adaptador OBD', linked: true },
    { address: 'A4:5E:60:11:22:33', name: 'Multimídia do carro', role: 'gatilho', linked: false }] }),
  linkCompanion: () => '{}', unlinkCompanion: () => true,
  getTpms: () => JSON.stringify({ unit: 'psi', targetFrontKpa: 206.8, targetRearKpa: 206.8, sensors: [{ pos: 'FL', id: '…A1B2C3', format: 'SYTPMS', kpa: 210, tempC: 26, ageMs: 40000 }] }),
  setTpms: () => 'ok', startTpmsPair: () => 'ok', stopTpmsPair() {}, pickTpms: () => 'ok',
  listTpmsPair: () => JSON.stringify({ active: true, elapsedMs: 12000, failed: null, suggest: 's1', sensors: [
    { token: 's1', shortId: '…334466', format: 'SYTPMS', kpa: 196, firstKpa: 205, tempC: 25, rssi: -48, wheelHint: null, ageMs: 2000 },
    { token: 's2', shortId: '…9A0B1C', format: 'SYTPMS', kpa: 214, firstKpa: 214, tempC: 31, rssi: -79, wheelHint: null, ageMs: 9000 }] }),
  unpairTpms: () => 'ok', swapTpms: () => 'ok',
  scanBleAdapters: () => JSON.stringify({ devices: [{ name: 'OBDII BLE', address: '00:11:22:33:44:55', rssi: -58 }] }), getTrips: () => '[]', getDtcHistory: () => '[]',
  exportTrip: () => 'Exportação disponível só no app', exportAllTrips: () => 'Exportação disponível só no app', setFuelCorrectionEthanol: () => 'ok',
  exportAllDiagnostics: () => 'Exportação disponível só no app', exportCandump: () => 'Exportação disponível só no app', exportCanDbc: () => 'Exportação disponível só no app',
  deleteTrip: () => 'ok', deleteAllHistory: () => 'ok', clearKeptHistory: () => 'ok', clearKeptPart: () => 'ok', getKeptSummary: () => '{}', openNotificationSettings() {},
  requestBackgroundLocation() {}, openAppSettings() {}, setIdleTimeoutMin() {}, setAlertVoice() {}, testAlertVoice() {}, alertVoiceOptions: () => '{"loading":false,"engines":[],"voices":[]}', setAlertVoiceOptions() {}, installAlertVoices: () => false, setResumeWindowMin() {}, setDashMode() {},
  setOdometerKm: () => 'ok',
  setCanAdapter: () => 'ok', testCanListen: () => '{"ok":true,"frames":1234,"values":[{"id":"can_speed","name":"Velocidade (painel)","unit":"km/h","decimals":0,"value":0},{"id":"fuel_level_pct","name":"Nível do tanque","unit":"%","decimals":0,"value":39}]}',
  faultScanReadiness: () => '{"ready":true,"reason":"Com a ignição ligada, o app conecta, lê e desconecta."}',
  scanFaults: () => '{"ok":true,"viaCapture":false,"milOn":false,"storedCount":1,"confirmed":["P0171"],"pending":[],"permanent":null,"freezeCode":"P0171"}',
  getState: () => '{"connection":"IDLE","running":false,"readings":{},"derived":{},"alerts":[],"confirmedDtcs":[],"pendingDtcs":[]}',
  getVehicles: () => '{"selected":"v1","capturing":false,"list":[{"id":"v1","name":"Pré-visualização","plate":"","profileId":"x","profileName":"Perfil"}]}',
  selectVehicle: () => 'ok', addVehicle: () => 'ok', renameVehicle: () => 'ok', setVehicleYears: () => 'ok', deleteVehicle: () => 'ok',
  getSpeedSuggestion: () => '{"pct":4.5,"samples":320}', getUserAlarms: () => '[]', addUserAlarm: () => 'ok', deleteUserAlarm: () => 'ok',
  getTimedRuns: () => '[{"band":"0-60","best":null,"last":null},{"band":"100-0","best":3.4,"last":3.6,"bestM":44,"lastM":47}]', clearTimedRuns: () => 'ok',
  getSensorCalibration: () => '{"running":false,"trims":{"pitchDeg":0,"rollDeg":0,"headingDeg":0},"limits":{"tiltDeg":15,"headingDeg":45},"imu":{"upAxis":"−X","upOffDeg":15,"upLocked":true,"forwardAxis":"+Z","forwardOffDeg":4,"forwardLocked":false},"compass":null}',
  setSensorTrims: () => 'ok', forgetSensorCalibration: () => 'ok', calibrateBattery: () => 'ok', clearBatteryCalibration: () => 'ok', applyBatteryFactor: () => 'ok',
  getDashboardSettings: () => '{"rpmMax":7000,"rpmRedline":6250,"speedMax":200,"speedCorrectionPct":0}', setDashboardSettings: () => 'ok', resetDashboardSettings: () => 'ok',
  getConsumptionReport: () => JSON.stringify({ current: { since: Date.now() - 4 * 864e5, fuel: 'ethanol', fuelType: 'ethanol', pricePerL: 4.15, km: 163, kmSource: 'odometer', litersEst: 22.7, kmPerL: 7.2, costEst: 94.2, fullTankKm: 345, otherKmPerL: 9.7, ratioToOther: 0.74 },
    gasoline: { tanks: 2, km: 777, liters: 80, kmPerL: 9.7, costPerKm: 0.68, lastPricePerL: 6.55, estimated: false }, ethanol: { tanks: 0, km: 163, liters: 22.7, kmPerL: 7.2, costPerKm: 0.58, lastPricePerL: 4.15, estimated: true },
    ratio: 0.74, ratioEstimated: true, ethanolMaxPrice: 4.85, cheaper: 'ethanol', savingPct: 0.15, kmPerDay30: 34, capacityL: 48,
    week: { km: 240, trips: 22, drivingS: 26000, litersEst: 31, spent: 0 }, month: { km: 90, trips: 9, drivingS: 9000, litersEst: 12, spent: 0 }, total: { km: 3100, trips: 175, drivingS: 330000, litersEst: 320, spent: 2100 },
    comparison: { basis: 'city', excludedMix: 0, excludedUse: 1, acNote: null, ethanolRatio: { gasoline: 0.75, gasoline_premium: 0.75 },
      fuels: { ethanol: { tanks: 2, km: 690, liters: 94, kmPerL: 7.3, costPerKm: 0.57, acPct: 0.3, idlePct: 0.2, avgKmh: 30, lastPricePerL: 4.15, estimatedFrom: null },
        gasoline: { tanks: 0, km: 0, liters: 0, kmPerL: 9.7, costPerKm: null, acPct: null, idlePct: null, avgKmh: null, lastPricePerL: null, estimatedFrom: 'gasoline_premium' },
        gasoline_premium: { tanks: 2, km: 777, liters: 80, kmPerL: 9.7, costPerKm: 0.67, acPct: 0.25, idlePct: 0.2, avgKmh: 31, lastPricePerL: 6.55, estimatedFrom: null } },
      tanks: [{ from: Date.now() - 30 * 864e5, to: Date.now() - 17 * 864e5, km: 388, liters: 39, cost: 255, kmPerL: 9.95, type: 'gasoline_premium', ethanolPct: 0, use: 'city', useSource: 'trips', coverage: 0.95, idlePct: 0.2, acPct: 0.2, fastPct: 0.12, avgKmh: 32 }] },
    chart: [{ from: Date.now() - 30 * 864e5, to: Date.now() - 17 * 864e5, kmPerL: 9.95, fuel: 'gasoline' }, { from: Date.now() - 17 * 864e5, to: Date.now() - 5 * 864e5, kmPerL: 9.5, fuel: 'gasoline' }] }),
  getFuelUps: () => '{"items":[],"summary":{"count":0},"intervals":[]}', addFuelUp: () => 'ok', deleteFuelUp: () => 'ok', updateFuelUp: () => 'ok',
  getFuelSyncStatus: () => '{"paired":true,"inSync":false,"sentAt":null}', sendFuelUpsNow: () => 'ok',
  setFuelCorrection: () => 'ok',
  exportBackup: () => 'Backup disponível só no app', pickBackup() {},
  exportFuelUps: () => 'Exportação disponível só no app', importFuelUps: () => '{"ok":false,"error":"sem app"}', pickFuelCsv() {},
  getReadiness: () => JSON.stringify([
    { id: 'bluetooth', label: 'Permissão de Bluetooth', ok: true, hint: '' },
    { id: 'bgLocation', label: 'Localização "o tempo todo"', ok: false, hint: 'Mantém o GPS quando a captura começa sozinha.' }]),
  getDiagnostics: () => '{"enabled":false,"files":[]}', setDiagnosticRecording() {},
  getBondedDevices: () => JSON.stringify({ permission: true, devices: [
    { name: 'OBDII', address: 'AA:BB:CC:DD:EE:01' }, { name: 'ESP32-CAN', address: 'AA:BB:CC:DD:EE:02' },
    { name: 'Multimídia do carro', address: 'A4:5E:60:11:22:33', audio: true },
    { name: 'Fone Bluetooth', address: '5C:F3:70:AA:BB:CC', audio: true }] }),
  exportDiagnostic: () => 'Exportação disponível só no app', deleteDiagnostic: () => 'ok', deleteAllDiagnostics: () => '{"deleted":0,"bytes":0,"kept":0}',
  consoleStart: () => 'Console disponível só no app', consoleIdentify: () => 'Console disponível só no app', consoleStop() {},
  getAiSettings: () => JSON.stringify({ enabled: false, provider: 'OPENAI', baseUrl: 'https://api.openai.com/v1/', model: '', consents: [], ready: false, keyMasked: null, online: true,
    providers: [{ id: 'OPENAI', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1/', modelHint: 'gpt-4o-mini' }, { id: 'CUSTOM', label: 'Personalizado', baseUrl: '', modelHint: '' }] }),
  saveAiSettings: () => 'ok', setAiConsent() {}, aiListModels: () => '{"ok":true,"models":["modelo-a","modelo-b"]}', aiPreviewDtc: () => '{"ok":true,"text":"(pré-visualização)"}',
  aiExplainDtc() {}, aiTest() {}, aiSavedAnswer: () => 'null', aiPreviewTrip: () => '{"ok":true,"text":"(pré-visualização)"}', aiAnalyzeTrip() {},
  aiPreviewAsk: () => '{"ok":true,"text":"(pré-visualização)"}', aiAsk() {},
  consolePoll: () => '{"running":false,"seq":0,"lines":[]}', readDiagnostic: () => '{"lines":[]}',
  getCaptureScript: () => JSON.stringify({ ok: true, diagEnabled: true, recording: true, script: { title: 'Mapeamento da rede do carro', groups: [
    { id: 'ignition', title: 'Ignição ligada, motor desligado', place: 'stopped', steps: [
      { id: 'door_driver', title: 'Porta do motorista', priority: true, engine: 'off', pattern: { on: 'Abra a porta', off: 'Feche a porta', on_s: 3, off_s: 3, repeat: 2 } }] }] } }),
  captureMark: () => 'ok', captureSpeak() {}, captureVibrate() {}, captureKeepAlive() {},
  getHealth: () => JSON.stringify({ window: 5, repeat: 3, central: { at: Date.now() - 3600e3, mil: false, confirmed: [], pending: [], incomplete: ['Catalisador'] }, subsystems: [
    { id: 'central', level: 'OK', checks: [] },
    { id: 'cooling', level: 'OK', checks: [{ id: 'warmup', level: 'OK', flagged: 0, recent: 4, value: 7.5, lastFlagged: false, at: Date.now() }, { id: 'road_cool', level: 'OK', flagged: 0, recent: 3, value: 0, lastFlagged: false, at: Date.now() }, { id: 'overheat', level: 'OK', flagged: 0, recent: 5, value: 98, lastFlagged: false, at: Date.now() }] },
    { id: 'electric', level: 'WATCH', checks: [{ id: 'charging', level: 'WATCH', flagged: 3, recent: 5, value: 13.05, lastFlagged: true, at: Date.now() }, { id: 'rest_v', level: 'NO_DATA', flagged: 0, recent: 0, value: null, lastFlagged: false, at: null }, { id: 'crank_v', level: 'NO_DATA', flagged: 0, recent: 0, value: null, lastFlagged: false, at: null }] },
    { id: 'intake', level: 'OK', checks: [{ id: 'idle_vacuum', level: 'OK', flagged: 0, recent: 4, value: 0.33, lastFlagged: false, at: Date.now() }, { id: 'map_offset', level: 'OK', flagged: 0, recent: 5, value: -0.8, lastFlagged: false, at: Date.now() }] },
    { id: 'idle', level: 'NO_DATA', checks: [{ id: 'idle_rpm', level: 'NO_DATA', flagged: 0, recent: 0, value: null, lastFlagged: false, at: null }] },
  ] }),
  shareHealth() {}, clearHealth: () => 'ok', clearHealthPart: () => 'ok',
  getMaintenance: () => JSON.stringify({ totalKm: 183200, presetsFromProfile: true, items: [
    { id: 1, name: 'Troca de óleo e filtro de óleo', intervalKm: 15000, intervalMonths: 12, notes: '5W30, 2,7 L', wear: 'engine_oil', oilViscosity: '5W-30', oilApiMin: 'SL', status: { level: 'SOON', nextKm: 183900, remainingKm: 700, nextAt: Date.now() + 90 * 864e5, remainingDays: 90 }, oil: { lifePct: 7, usedKm: 9300, realKm: 5800, factor: 1.6, intervalKm: 10000, intervalMonths: 12, base: 'semissintetico', viscosity: '10W-40', api: 'SN', specOk: false }, records: [{ id: 1, timestamp: Date.now() - 275 * 864e5, odometerKm: 168900, cost: 230, notes: null, oilViscosity: '10W-40', oilBase: 'semissintetico', oilApi: 'SN' }] },
    { id: 2, name: 'Fluido de freio', intervalKm: null, intervalMonths: 24, notes: null, status: { level: 'DUE', nextKm: null, remainingKm: null, nextAt: Date.now() - 10 * 864e5, remainingDays: -10 }, records: [{ id: 2, timestamp: Date.now() - 740 * 864e5, odometerKm: null, cost: null, notes: null }] },
    { id: 3, name: 'Correia dentada', intervalKm: 60000, intervalMonths: 36, notes: null, status: { level: 'UNKNOWN' }, records: [] },
    { id: 4, kind: 'document', name: 'Licenciamento (CRLV)', intervalKm: null, intervalMonths: 12, notes: null, status: { level: 'SOON', nextKm: null, remainingKm: null, nextAt: Date.now() + 18 * 864e5, remainingDays: 18 }, records: [{ id: 4, timestamp: Date.now() - 347 * 864e5, odometerKm: null, cost: 160.2, notes: null }] },
    { id: 5, kind: 'document', name: 'CNH do motorista', intervalKm: null, intervalMonths: null, notes: 'Vale a data de validade impressa na CNH', status: { level: 'OK', nextKm: null, remainingKm: null, nextAt: Date.now() + 900 * 864e5, remainingDays: 900 }, records: [] }],
    docPresets: [{ name: 'Licenciamento (CRLV)', intervalMonths: 12 }, { name: 'IPVA', intervalMonths: 12 }, { name: 'Seguro do carro', intervalMonths: 12 }, { name: 'CNH do motorista', intervalMonths: null, notes: 'Vale a data de validade impressa na CNH' }],
    oilOptions: { bases: [{ id: 'mineral', label: 'Mineral', km: 5000, months: 6 }, { id: 'semissintetico', label: 'Semissintético', km: 10000, months: 12 }, { id: 'sintetico', label: 'Sintético', km: 15000, months: 12 }], viscosities: ['0W-20', '5W-30', '10W-40', '15W-40', '20W-50'], apiGrades: ['SJ', 'SL', 'SM', 'SN', 'SP'] },
    presets: [{ name: 'Troca de óleo e filtro de óleo', intervalKm: 15000, intervalMonths: 12, notes: '5W30, 2,7 L', wear: 'engine_oil', oilViscosity: '5W-30', oilApiMin: 'SL' }, { name: 'Velas de ignição', intervalKm: 30000, intervalMonths: null, notes: 'NGK BKR6E' }, { name: 'Correia dentada', intervalKm: 60000, intervalMonths: 36 }, { name: 'Fluido de freio', intervalKm: 45000, intervalMonths: 24 }] }),
  saveMaintenanceItem: () => '{"ok":true}', deleteMaintenanceItem: () => '{"ok":true}', addMaintenanceRecord: () => '{"ok":true}',
  deleteMaintenanceRecord: () => '{"ok":true}',
  getFirmwareStatus: () => JSON.stringify({ noApp: '2.6', noEsp32: '2.6', aceitaOta: true, conhecido: true, podeAtualizar: true, oferecer: false,
    invalida: null, voltouPara: null, voltou: false, emAndamento: false, configurado: true, capturando: false, problema: null }),
  getFirmwareProgress: () => '{"fase":"parado","pct":null,"enviados":0,"total":0,"mensagem":"","ativo":false,"ok":null,"em":0}',
  startFirmwareUpdate: () => '{"ok":false,"mensagem":"Gravação do firmware disponível só no app."}',
  getEscutaSenha: () => JSON.stringify({ estado: 'aceita', esperaS: null, padrao: false, pedeSenha: true, conectada: true, podeTrocar: true, appPadrao: false, configurado: true }),
  setEscutaSenhaApp: () => '{"ok":true,"mensagem":"Senha salva. O app usa esta senha na próxima conexão com a escuta."}',
  trocarEscutaSenha: () => '{"ok":false,"mensagem":"Troca da senha disponível só no app."}',
  getEscutaVelocidade: () => JSON.stringify({ kbps: 50, modo: 'auto', perfilKbps: 50, conectada: true, podeMudar: true, firmware: '3.1' }),
  mudarEscutaVelocidade: () => '{"ok":false,"mensagem":"Mudança da velocidade disponível só no app."}',
  resetTripA: () => 'ok', getTripSummary: () => JSON.stringify({ ok: true, samples: 400, km: 12.3, liters: 1.1, kmPerL: 11.2, cost: 7.1, costPerKm: 0.58, movingS: 1320, idleS: 300, idleFuelL: 0.08, idleCost: 0.5, avgMovingKmh: 33, fuelCutKm: 0.9, ecoPct: [55, 20, 25], durationS: 1680, maxSpeedKmh: 74, maxCoolantC: 96, imu: { maxBrakeG: 0.38, maxAccelG: 0.21, maxLateralG: 0.29, bumps: 3 }, driving: { score: { score: 78, rpa: 0.19, idlePct: 18, highRpmPct: 4, events: 2, kmlDiffPct: -6, 'p.rpa': 9.7, 'p.idle': 0.9, 'p.rpm': 3.2, 'p.events': 5, 'p.kml': 4.8 }, events: [{ at: 0, type: 1, g: 0.41, kmh: 52 }, { at: 0, type: 3, g: 0.38, kmh: 40 }], runs: [{ at: 0, band: '0-100', s: 15.2, m: null }] } }),
};

/* Consultas ao banco respondem depois, em window.onBridgeResult, para não prender a tela enquanto o banco trabalha.
   nativeAsync((id) => bridge.getTrips(id, 50)) devolve uma Promise com o texto da resposta. O simulador do
   navegador devolve o valor na hora, e o retorno direto também resolve a Promise. */
const bridgePending = new Map();
let bridgeSeq = 0;
function nativeAsync(call) {
  return new Promise((resolve, reject) => {
    const id = 'b' + (++bridgeSeq);
    const direct = call(id);
    if (direct !== undefined && direct !== null) resolve(direct);
    else bridgePending.set(id, { resolve, reject });
  });
}
window.onBridgeResult = (r) => {
  const p = bridgePending.get(r.id);
  if (!p) return;
  bridgePending.delete(r.id);
  if (r.ok) p.resolve(r.value); else p.reject(new Error(r.error));
};

const $ = (id) => document.getElementById(id);
const nf = (d) => new Intl.NumberFormat('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmt = (v, d = 0) => (v === null || v === undefined || Number.isNaN(v)) ? '--' : nf(d).format(v);
/** Número de telemetria com a unidade à parte, como no painel: "7,2 km/l" vira 7,2 (Chakra Petch, largura fixa)
 *  e <small class="u">km/l</small> (fonte do texto). Frase ou valor sem unidade no fim fica como veio. */
function setNum(el, text) {
  const m = typeof text === 'string' ? /^(.*\d)\s+([^\d\s]\S*)$/.exec(text) : null;
  if (!m) { el.textContent = text; return; }
  const u = document.createElement('small');
  u.className = 'u';
  u.textContent = m[2];
  el.replaceChildren(m[1], ' ', u);
}
/** Números no meio das linhas das listas (abastecimentos, viagens, uso, histórico): cada valor ganha
 *  <span class="num"> com a fonte de telemetria; palavras, datas, horários e versões ficam como estão.
 *  Só mexe em nós de texto (nunca monta HTML) e roda sozinho quando uma lista muda. */
const NUM_RE = /(?<![\p{L}\d/:.,-])(?:R\$\s?)?[+−-]?\d{1,3}(?:\.\d{3})*(?:,\d+)?(?:\d*)(?![\p{L}\d:]|\/\d|,\d|\.\d)/gu;
function markNums(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (!n.parentElement || n.parentElement.closest('.num, .no-num, button, input, select, textarea, code, .dtc, svg')
      ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  nodes.forEach((n) => {
    const t = n.textContent;
    NUM_RE.lastIndex = 0;
    if (!NUM_RE.test(t)) return;
    NUM_RE.lastIndex = 0;
    const frag = document.createDocumentFragment();
    let last = 0;
    let m;
    while ((m = NUM_RE.exec(t))) {
      if (m.index > last) frag.append(t.slice(last, m.index));
      const span = document.createElement('span');
      span.className = 'num';
      span.textContent = m[0];
      frag.append(span);
      last = m.index + m[0].length;
    }
    if (last < t.length) frag.append(t.slice(last));
    n.replaceWith(frag);
  });
}
function watchNums() {
  const lists = document.querySelectorAll('.list:not(.no-num)');
  const obs = new MutationObserver((muts) => {
    const roots = new Set();
    muts.forEach((m) => { if (!(m.target.closest && m.target.closest('.num'))) roots.add(m.target); });
    obs.disconnect();
    roots.forEach((r) => markNums(r));
    lists.forEach((l) => obs.observe(l, { childList: true, subtree: true, characterData: true }));
  });
  lists.forEach((l) => { markNums(l); obs.observe(l, { childList: true, subtree: true, characterData: true }); });
}
document.addEventListener('DOMContentLoaded', watchNums);

const parse = (s, fallback) => { try { return JSON.parse(s); } catch (e) { return fallback; } };

/*
 * HTML com dados. Tudo o que entra por ${...} em html`...` é escapado: nomes de dispositivo Bluetooth,
 * perfis importados, backups, códigos de falha e respostas da IA nunca viram marcação. Fragmentos
 * feitos com html`...` (ou listas deles) entram como estão. Regra conferida no WebAssetsTest.
 */
class SafeHtml { constructor(s) { this.s = s; } toString() { return this.s; } }
const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const htmlPart = (v) => (v instanceof SafeHtml ? v.s : Array.isArray(v) ? v.map(htmlPart).join('') : esc(v));
const html = (strings, ...values) => new SafeHtml(strings.reduce((out, s, i) => out + s + (i < values.length ? htmlPart(values[i]) : ''), ''));

/** Lista vazia: ícone, o que vai aparecer ali e como começar (os desenhos são fixos, do próprio app). */
const EMPTY_ICON = {
  route: '<circle cx="6" cy="18" r="2"/><circle cx="18" cy="6" r="2"/><path d="M8 18h7.5a3.5 3.5 0 0 0 0-7h-7a3.5 3.5 0 0 1 0-7H16"/>',
  fuel: '<path d="M4.5 20V5.5a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1V20M3 20h12M7 8.5h4M13.5 10.5h2a1 1 0 0 1 1 1v5a1.5 1.5 0 0 0 3 0V9l-3-3"/>',
  maint: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z"/>',
  file: '<path d="M14 3.5H6.5a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V8z"/><path d="M14 3.5V8h4.5M9 13h6M9 16.5h4"/>',
  check: '<circle cx="12" cy="12" r="8.5"/><path d="M8.3 12.2l2.5 2.5 5-5"/>',
  pulse: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
};
const emptyState = (icon, title, text) => html`<div class="empty"><svg class="empty-icon" viewBox="0 0 24 24" fill="none"
  stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${new SafeHtml(EMPTY_ICON[icon])}</svg>
  <b>${title}</b><p>${text}</p></div>`;
/** Marca de estado no lugar de emoji: ok, warn, bad ou wait (desenho em style.css). */
const mark = (kind) => html`<span class="st st-${kind}" aria-hidden="true"></span>`;

/*
 * Avisos rápidos na parte de baixo da tela, empilhados (até 3; o mais novo embaixo). Cada um tem ícone
 * pelo tipo, barra do tempo que falta e some sozinho; tocar fecha, arrastar para o lado dispensa e
 * segurar o dedo pausa. O texto entra como texto, nunca como HTML.
 */
const TOAST_MAX = 3;
const TOAST_ICON = {
  ok: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16zm-1.3-4.2-3.1-3.1 1.4-1.4 1.7 1.7 4.5-4.5 1.4 1.4z',
  error: 'M11 7h2v6h-2zm0 8h2v2h-2zM12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16z',
};
function toast(text, isError) {
  if (!text) return;
  const box = $('toasts');
  const kind = isError ? 'error' : 'ok';
  const ms = isError ? 5000 : 3000;
  const el = document.createElement('div');
  el.className = 'toast toast-' + kind;
  el.setAttribute('role', isError ? 'alert' : 'status');
  el.style.setProperty('--toast-ms', ms + 'ms');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('toast-icon');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', TOAST_ICON[kind]);
  svg.append(path);
  const msg = document.createElement('span');
  msg.className = 'toast-text';
  msg.textContent = text;
  const bar = document.createElement('i');
  bar.className = 'toast-bar';
  el.append(svg, msg, bar);
  box.append(el);
  while (box.children.length > TOAST_MAX) box.firstElementChild.remove();
  requestAnimationFrame(() => el.classList.add('show'));

  let left = ms; let started = Date.now(); let timer = setTimeout(close, left);
  function close(dx) {
    clearTimeout(timer);
    if (el.classList.contains('leaving')) return;
    el.classList.add('leaving');
    if (dx) el.style.transform = `translateX(${dx > 0 ? 120 : -120}%)`;
    setTimeout(() => el.remove(), 220);
  }
  // Segurar pausa o tempo; arrastar mais de 70 px dispensa; um toque simples fecha.
  let x0 = null; let moved = 0;
  el.addEventListener('pointerdown', (e) => {
    x0 = e.clientX; moved = 0;
    clearTimeout(timer); left -= Date.now() - started; el.classList.add('paused');
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', (e) => {
    if (x0 === null) return;
    moved = e.clientX - x0;
    el.classList.add('dragging');
    el.style.transform = `translateX(${moved}px)`;
    el.style.opacity = String(Math.max(0.2, 1 - Math.abs(moved) / 200));
  });
  const release = () => {
    if (x0 === null) return;
    x0 = null;
    el.classList.remove('dragging');
    if (Math.abs(moved) > 70) return close(moved);
    if (Math.abs(moved) < 6) return close();
    el.style.transform = ''; el.style.opacity = '';
    el.classList.remove('paused');
    started = Date.now(); timer = setTimeout(close, Math.max(left, 800));
  };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
}
/** Mostra o resultado no cartão e no aviso. "ok" vira [okText]; qualquer outra resposta é erro. */
const okOrToast = (res, okText) => { const ok = res === 'ok'; toast(ok ? okText : res, !ok); return ok; };

let meta = parse(bridge.getProfileMeta(), {});
let lastState = null;

/* ---------------------------------------------------------------- Abas */
// Barra embaixo: quatro abas e o "Mais", que abre as outras quatro num menu e fica marcado quando uma delas está aberta.
const navMore = $('nav-more');
const moreMenu = $('more-menu');
const setMoreOpen = (open) => {
  moreMenu.hidden = !open;
  navMore.setAttribute('aria-expanded', String(open));
};
navMore.addEventListener('click', (e) => { e.stopPropagation(); setMoreOpen(moreMenu.hidden); });
document.addEventListener('click', (e) => { if (!moreMenu.hidden && !moreMenu.contains(e.target)) setMoreOpen(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !moreMenu.hidden) { setMoreOpen(false); navMore.focus(); } });

// Diagnóstico: Detalhes, Sensores e Falhas são abas internas (#diag-bar, ainda .tab com o mesmo data-tab); o "Mais"
// tem um item só, que reabre a última delas (guardada no localStorage, que vai no backup).
const DIAG_TABS = ['panel', 'sensors', 'faults'];
const DIAG_KEY = 'diag-aba';
const diagLast = () => { try { const v = localStorage.getItem(DIAG_KEY); return DIAG_TABS.includes(v) ? v : 'panel'; } catch (e) { return 'panel'; } };
$('nav-diag').addEventListener('click', () => {
  const b = document.querySelector(`.diag-tab[data-tab="${diagLast()}"]`);
  if (b) b.click();
});

document.querySelectorAll('.tab').forEach((btn) => btn.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b === btn));
  const inDiag = DIAG_TABS.includes(btn.dataset.tab);
  navMore.classList.toggle('active', moreMenu.contains(btn) || inDiag);
  $('nav-diag').classList.toggle('active', inDiag);
  $('diag-bar').hidden = !inDiag;
  document.querySelectorAll('.diag-tab').forEach((b) => { if (b === btn) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  if (inDiag) { try { localStorage.setItem(DIAG_KEY, btn.dataset.tab); } catch (e) { /* sem armazenamento */ } }
  setMoreOpen(false);
  document.querySelectorAll('.tab-page').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + btn.dataset.tab));
  if (btn.dataset.tab === 'history' || btn.dataset.tab === 'faults') loadHistory();
  if (btn.dataset.tab === 'settings') { showSettingsHome(); loadSettings(); }
  if (btn.dataset.tab === 'fuel') loadFuel();
  if (btn.dataset.tab === 'summary') loadSummary();
  if (btn.dataset.tab === 'maint') loadMaintenance();
  updateDashMode();
}));
