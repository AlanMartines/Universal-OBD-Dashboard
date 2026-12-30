'use strict';
/* Painel de instrumentos, conta-giros, sensores e atualização em tempo real (Detalhes). Os arquivos app-*.js compartilham o escopo global e são carregados em ordem (index.html). */
/* ---------------------------------------------------------------- Painel de instrumentos (dash.js) */
const landscape = window.matchMedia('(orientation: landscape)');
let dashMode = '';

/** Paisagem com o Painel aberto → tela cheia; Painel aberto durante a captura → tela sempre ligada. */
/** Tela do celular à noite (Ajustes → Painel e alertas → Aparência): 0 = brilho do sistema; senão, a porcentagem. */
const NIGHT_SCREEN_KEY = 'dash.nightScreen';
function nightScreen() {
  try { return [30, 15, 5].includes(Number(localStorage.getItem(NIGHT_SCREEN_KEY))) ? Number(localStorage.getItem(NIGHT_SCREEN_KEY)) : 0; } catch (e) { return 0; }
}
let screenDim = null;
function updateDashMode() {
  const onDash = $('tab-dash').classList.contains('active');
  // À noite, com o Painel aberto, a tela baixa para o brilho escolhido; fora disso, volta ao do sistema.
  const dim = onDash && window.Dash && Dash.scheme === 'night' ? nightScreen() : 0;
  if (dim !== screenDim) { screenDim = dim; bridge.setScreenBrightness(dim ? dim / 100 : -1); }
  const full = onDash && landscape.matches;
  // O roteiro de captura também mantém a tela ligada: os passos são conduzidos por ela.
  const keepOn = (onDash && !!(lastState && lastState.running)) || window.scriptPanelOpen === true;
  $('tab-dash').parentElement.classList.toggle('dash-active', onDash);
  document.body.classList.toggle('dash-fullscreen', full);
  const key = full + '/' + keepOn;
  if (key !== dashMode) { dashMode = key; bridge.setDashMode(full, keepOn); }
}
(landscape.addEventListener ? landscape.addEventListener.bind(landscape, 'change') : landscape.addListener.bind(landscape))(updateDashMode);

/* ---------------------------------------------------------------- Conta-giros SVG */
const ARC = { cx: 100, cy: 95, r: 70, start: 160, sweep: 220 };

function arcPath(from, to) {
  const a0 = (ARC.start + ARC.sweep * from) * Math.PI / 180;
  const a1 = (ARC.start + ARC.sweep * to) * Math.PI / 180;
  const p = (a) => `${(ARC.cx + ARC.r * Math.cos(a)).toFixed(2)} ${(ARC.cy + ARC.r * Math.sin(a)).toFixed(2)}`;
  const large = ARC.sweep * (to - from) > 180 ? 1 : 0;
  return `M ${p(a0)} A ${ARC.r} ${ARC.r} 0 ${large} 1 ${p(a1)}`;
}

function setupGauge() {
  const d = meta.dashboard || { rpmMax: 7000, rpmRedline: 6000 };
  $('rpm-track').setAttribute('d', arcPath(0, 1));
  $('rpm-red').setAttribute('d', arcPath(d.rpmRedline / d.rpmMax, 1));
  $('rpm-value').setAttribute('d', arcPath(0, 0.0001));

  const t = meta.thermal;
  const marks = $('thermo-marks');
  marks.replaceChildren();
  if (t) {
    [t.thermostatOpenC, t.fanStage1C, t.fanStage2C, t.criticalC].forEach((c) => {
      const m = document.createElement('div');
      m.className = 'mark';
      m.style.left = thermoPct(c) + '%';
      m.title = c + ' °C';
      marks.appendChild(m);
    });
  }
  $('vehicle').textContent = meta.vehicleName || 'Universal OBD';
  buildSensorGrid();
}

const THERMO_MIN = 40, THERMO_MAX = 120;
const thermoPct = (c) => Math.max(0, Math.min(100, (c - THERMO_MIN) / (THERMO_MAX - THERMO_MIN) * 100));

/* ---------------------------------------------------------------- Sensores (agnóstico) */
/** Fonte de cada valor, para o filtro: a esteira 'can' é a escuta (ESP32 na rede do carro); as outras vêm do OBD. */
const SENS_SOURCES = [['all', 'Todos'], ['obd', 'OBD'], ['can', 'CAN'], ['esp', 'ESP32'], ['phone', 'Celular']];
const sensSource = (o) => {
  const lane = String(o.lane || '').toLowerCase();
  if (lane === 'can') return 'can';
  if (/esp/.test(lane)) return 'esp';
  if (/phone|celular|gps/.test(lane)) return 'phone';
  return 'obd';
};
let sensFilter = null;
let sensLive = false;
try { sensLive = localStorage.getItem('sensores-so-leitura') === '1'; } catch (e) { /* sem armazenamento */ }
/** Mostra só os sensores da fonte escolhida e, com "Só com leitura", só os que têm valor agora. */
function applySensFilter() {
  const f = sensFilter ? sensFilter.value() : 'all';
  let shown = 0;
  let total = 0;
  $('sensor-grid').querySelectorAll('.sensor').forEach((el) => {
    total++;
    const hide = (f !== 'all' && el.dataset.src !== f) || (sensLive && el.classList.contains('stale'));
    if (el.hidden !== hide) el.hidden = hide;
    if (!hide) shown++;
  });
  $('sens-empty').hidden = !total || shown > 0;
}
$('sens-live').setAttribute('aria-pressed', String(sensLive));
$('sens-live').addEventListener('click', () => {
  sensLive = !sensLive;
  $('sens-live').setAttribute('aria-pressed', String(sensLive));
  try { localStorage.setItem('sensores-so-leitura', sensLive ? '1' : '0'); } catch (e) { /* sem armazenamento */ }
  applySensFilter();
});

function buildSensorGrid() {
  const grid = $('sensor-grid');
  grid.replaceChildren();
  const counts = {};
  (meta.outputs || []).forEach((o) => {
    const el = document.createElement('div');
    el.className = 'sensor stale';
    el.id = 'sensor-' + o.id;
    el.dataset.src = sensSource(o);
    counts[el.dataset.src] = (counts[el.dataset.src] || 0) + 1;
    el.innerHTML = html`<div class="lane">${String(o.lane).replace('_', ' ')}</div><div class="name"></div><div class="val">--</div>`;
    el.querySelector('.name').textContent = o.name;
    grid.appendChild(el);
  });
  // Perfil sem saídas (ou ainda sem perfil): explica em vez de deixar a aba em branco
  if (!grid.childElementCount) grid.innerHTML = html`${emptyState('pulse', 'Nenhum sensor para mostrar', 'Os sensores vêm do perfil do veículo (Ajustes → Veículo) e ganham valores durante a captura.')}`;
  // Chips por fonte (só as que o perfil tem, com o número de sensores); com uma fonte só, basta o "Só com leitura"
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const options = SENS_SOURCES.filter(([v]) => v === 'all' || counts[v]).map(([v, label]) => ({ value: v, label, count: v === 'all' ? total : counts[v] }));
  const box = $('sens-filter');
  box.hidden = options.length <= 2;
  sensFilter = periodBar(box, { key: 'sensores', label: 'Fonte', options: options.length <= 2 ? [options[0]] : options, value: 'all', onChange: applySensFilter });
  $('sens-live').hidden = !total;
  applySensFilter();
}

/** Estado das fontes (ESP32, fontes cruzadas, adaptador) recolhido abaixo da grade; abre sozinho com problema. */
let lastSensStateKey = '';
function renderSensState() {
  const cards = [['esp-card', 'esp-pill', 'ESP32'], ['cross-card', 'cross-pill', 'Fontes'], ['adapter-card', 'adapter-pill', 'Adaptador']];
  const vis = cards.filter(([c]) => !$(c).hidden);
  const parts = vis.map(([, p, n]) => { const t = $(p).textContent.trim(); return t ? n + ': ' + t : n; });
  const bad = vis.some(([, p]) => $(p).classList.contains('pill-bad'));
  const key = parts.join('|') + bad;
  if (key === lastSensStateKey) return;
  lastSensStateKey = key;
  $('sens-state').hidden = !vis.length;
  setMore($('sens-state'), parts.join(' · '), bad);
}

/* ---------------------------------------------------------------- Atualização em tempo real */
const STATUS = {
  IDLE: ['Parado', 'pill'], STOPPED: ['Parado', 'pill'], CONNECTING: ['Conectando', 'pill pill-warn'],
  INITIALIZING: ['Inicializando', 'pill pill-warn'], STREAMING: ['Capturando', 'pill pill-ok'],
  RECONNECTING: ['Reconectando', 'pill pill-warn'], ERROR: ['Erro', 'pill pill-bad'],
};

/* ---------------------------------------------------------------- Etiqueta CAN e aviso do ESP32 */
const CAN_PILL = {
  connected: ['CAN · conectado', 'pill pill-ok'],
  connecting: ['CAN · conectando', 'pill pill-warn'],
  lost: ['CAN · sem conexão', 'pill pill-bad'],
};
/** Tempo para o ESP32 conectar depois de iniciar antes de perguntar se segue só com o OBD. Ele acorda junto
 * com a rede (~2 s) e o app tenta de novo em 5 s e 10 s: 30 s cobre duas tentativas que falharem (14/11: 13,7 s). */
const CAN_WARN_AFTER_MS = 30000;
/** Sem resposta, o aviso fecha sozinho depois deste tempo e a captura segue só com o OBD. */
const CAN_DIALOG_AUTO_S = 15;
/** Só pergunta no começo da captura: depois disso, o ESP32 cair é o fim natural da viagem (carro desligado). */
const CAN_WARN_WINDOW_MS = 60000;
let canWarnedFor = null;
/** Captura em que o ESP32 já conectou: se cair depois, não pergunta. */
let canSeenFor = null;
/** Quando esta tela viu a captura começar (a viagem pode ser retomada, com início antigo). */
let runningSince = null;

/** Etiqueta do OBD sempre; a do CAN só com a escuta em uso (perfil com sinais e ESP32 escolhido). */
/* Estado do adaptador de escuta (ESP32), das linhas "# ..." do firmware: aba Sensores. */
const ESP_SENSOR = { ok: 'ok', ausente: 'não encontrado', 'sem resposta': 'sem resposta' };
// Velocidade da rede da escuta (firmware 3.1): os mesmos textos do painel
const VEL_MODO = { auto: 'automática', fixa: 'fixa' };
/** 33.3 → "33,3 kbps"; 50 → "50 kbps". */
function velocidadeTexto(kbps) {
  return (Number.isInteger(kbps) ? String(kbps) : kbps.toFixed(1).replace('.', ',')) + ' kbps';
}
function renderEspCard(s) {
  const i = s.running ? s.canInfo : null;
  $('esp-card').hidden = !i;
  if (!i) return;
  const stale = i.statsAt != null && Date.now() - i.statsAt > 25000;
  const [txt, cls] = i.error ? ['Erro', 'pill-bad'] : i.resting ? ['Descanso', 'pill-warn']
    : stale ? ['Sem contadores', 'pill-warn'] : i.framesPerSec > 0 ? ['Recebendo', 'pill-ok'] : ['Sem quadros', 'pill-warn'];
  $('esp-pill').textContent = txt;
  $('esp-pill').className = 'pill ' + cls;
  const parts = [
    'Firmware ' + (i.firmware || '?'),
    // Velocidade da rede (firmware 3.1: achada sozinha, fixa ou ainda procurando)
    i.bitrateMode === 'procurando' ? 'Procurando a velocidade da rede' : i.bitrateKbps ? velocidadeTexto(i.bitrateKbps) + (VEL_MODO[i.bitrateMode] ? ' (' + VEL_MODO[i.bitrateMode] + ')' : '') : null,
    i.framesPerSec != null ? fmt(i.framesPerSec, 0) + ' quadros/s' : null,
    i.frames != null ? fmt(i.frames, 0) + ' quadros no ESP32' : null,
    'App recebeu ' + fmt(i.appFrames, 0),
    i.lost != null ? (i.lost ? fmt(i.lost, 0) + ' perdidos' : 'nenhum perdido') : null,
    i.busErrors ? fmt(i.busErrors, 0) + ' erros na rede' : null,
    // Contadores do driver da rede (firmware 2.4): fila cheia ou quadro descartado pela correção da errata do ESP32
    i.rxMissed ? fmt(i.rxMissed, 0) + ' descartados pelo driver' : null,
    i.rxOverrun ? fmt(i.rxOverrun, 0) + ' estouros da FIFO' : null,
    'BMP180: ' + (ESP_SENSOR[i.bmp] || '?'),
    'LSM6DS3: ' + (ESP_SENSOR[i.lsm] || '?'),
    // Bússola só a partir do firmware 1.5; antes disso a linha não existe
    i.mag ? 'Bússola' + (i.magChip ? ' (' + i.magChip.toUpperCase() + ')' : '') + ': ' + (ESP_SENSOR[i.mag] || '?') : null,
    // Divisor da bateria só a partir do firmware 1.6
    i.batt ? 'Bateria: ' + (ESP_SENSOR[i.batt] || '?') : null,
    i.restarts ? `reiniciou ${i.restarts}×` : null,
    // Firmware 2.5: motivo do último início e identidade do build (os mesmos textos do painel)
    i.bootReason ? 'Último início: ' + (BOOT_REASON[i.bootReason] || i.bootReason) : null,
    i.abnormalRestarts ? `reinícios anormais: ${i.abnormalRestarts}` : null,
    i.core ? 'core ' + i.core + (i.idf ? ' · IDF ' + i.idf : '') + (i.elf ? ' · build ' + i.elf : '') : null,
    // Bluetooth da escuta: o que o celular recebe (linhas/s, maior pausa) e o que o ESP32 sente ao enviar
    i.linkLinesPerSec != null ? 'Bluetooth: ' + fmt(i.linkLinesPerSec, 0) + ' linhas/s' : null,
    i.linkGapMaxMs != null ? 'maior pausa ' + fmt(i.linkGapMaxMs, 0) + ' ms' : null,
    i.btCongPerSec != null ? 'engasgos ' + fmt(i.btCongPerSec, 1) + '/s' : null,
    i.btWaitMaxMs != null ? 'espera máx. ' + fmt(i.btWaitMaxMs, 0) + ' ms' : null,
    i.btFailBytes ? fmt(i.btFailBytes, 0) + ' bytes não enviados' : null,
    i.linkDropped ? fmt(i.linkDropped, 0) + ' linhas descartadas no app' : null,
  ].filter(Boolean);
  const kv = $('esp-kv');
  kv.textContent = '';
  for (const p of parts) { const sp = document.createElement('span'); sp.textContent = p; kv.appendChild(sp); }
  const note = i.error ? `O ESP32 parou: ${i.error}. Ele não enviou nada à rede e tenta de novo em 10 min.`
    : i.resting ? 'A rede do carro parou e o ESP32 entrou em descanso; acorda sozinho quando a rede voltar.'
      : i.lost ? 'Quadros perdidos: o ESP32 não deu conta de tudo que passou na rede (fila cheia).'
        : i.btFailBytes || i.linkDropped ? 'Dados perdidos no Bluetooth: o celular não recebeu a tempo.' : '';
  $('esp-note').textContent = note;
  $('esp-note').hidden = !note;
}

/* Saúde do adaptador e do app (os mesmos textos do painel, aba Saúde → "Adaptador (ESP32) e app"). */
const BOOT_REASON = {
  energia: 'ligou pela energia', pino_en: 'botão EN', programa: 'reinício pelo programa', sono: 'acordou do descanso',
  queda_de_tensao: 'queda de tensão', travamento: 'travamento', cao_de_guarda: 'cão de guarda (travou e reiniciou)', desconhecido: 'desconhecido',
};
const APP_EXIT = {
  USER_REQUESTED: ['Fechado pela pessoa', 'normal'], USER_STOPPED: ['Forçado a parar pela pessoa', 'normal'],
  EXIT_SELF: ['O app se encerrou', 'normal'], PACKAGE_UPDATED: ['Atualização do app', 'normal'],
  PACKAGE_STATE_CHANGE: ['App desativado ou alterado', 'normal'], PERMISSION_CHANGE: ['Permissão alterada', 'normal'],
  LOW_MEMORY: ['Falta de memória', 'system'],
  SIGNALED: ['Encerrado pelo sistema (em geral, a economia de bateria do fabricante)', 'system'],
  FREEZER: ['Congelado pelo Android', 'system'], EXCESSIVE_RESOURCE_USAGE: ['Uso excessivo de recursos', 'system'],
  DEPENDENCY_DIED: ['Parou um serviço de que dependia', 'system'], OTHER: ['Outro motivo do sistema', 'system'],
  UNKNOWN: ['Motivo desconhecido', 'system'], ANR: ['Travou sem responder (ANR)', 'bug'], CRASH: ['Erro do app', 'bug'],
  CRASH_NATIVE: ['Erro nativo do app', 'bug'], INITIALIZATION_FAILURE: ['Falha ao iniciar', 'bug'],
};
const EXIT_KIND = { bug: 'Erro', system: 'Sistema' };
const whenFmt = (ms) => new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
let adapterKey = null;
function renderAdapterCard(s) {
  const f = s.espFault || null;
  const exits = Array.isArray(s.appExits) ? s.appExits : [];
  const key = JSON.stringify([f, exits]);
  if (key === adapterKey) return;
  adapterKey = key;
  $('adapter-card').hidden = !f && !exits.length;
  if (!f && !exits.length) return;
  const bugs = exits.filter((e) => (APP_EXIT[e.reason] || [])[1] === 'bug').length;
  $('adapter-pill').textContent = f || bugs ? 'Atenção' : 'Tudo certo';
  $('adapter-pill').className = 'pill ' + (f || bugs ? 'pill-warn' : 'pill-ok');
  $('adapter-fault').textContent = f
    ? `Recebida em ${whenFmt(f.receivedAt)}` + (f.task ? `, na tarefa ${f.task}` : '') + (f.firmware ? `, firmware ${f.firmware}` : '')
      + `. Endereços: ${[f.pc, ...(f.backtrace || [])].filter(Boolean).join(' ')}` + (f.elf ? ` (build ${f.elf})` : '')
    : 'Nenhuma falha gravada pelo ESP32 (firmware 2.5 ou mais novo).';
  const list = $('adapter-exits');
  list.textContent = '';
  if (!exits.length) {
    const p = document.createElement('div');
    p.className = 'muted';
    p.textContent = 'Nenhum fechamento registrado (Android 11 ou mais novo).';
    list.appendChild(p);
  }
  for (const e of exits) {
    const [label, kind] = APP_EXIT[e.reason] || [e.reason, 'system'];
    const row = document.createElement('div');
    row.className = 'sc-row';
    const n = document.createElement('span');
    n.textContent = whenFmt(e.at);
    const b = document.createElement('b');
    b.textContent = (EXIT_KIND[kind] ? EXIT_KIND[kind] + ' · ' : '') + label;
    row.append(n, b);
    list.appendChild(row);
  }
}

/* Fontes cruzadas: de onde vem cada valor e as conferências entre o carro, o ESP32 e o celular. */
const crossRows = {};
function crossSet(key, name, text) {
  let el = crossRows[key];
  if (!el) {
    const row = document.createElement('div');
    row.className = 'sc-row';
    const n = document.createElement('span');
    n.textContent = name;
    el = document.createElement('b');
    row.append(n, el);
    $('cross-values').appendChild(row);
    crossRows[key] = el;
  }
  el.parentNode.hidden = text == null;
  if (text != null && el.textContent !== text) el.textContent = text;
}
const SRC = { esp32: 'ESP32', celular: 'celular (reserva)' };
const ENGINE_SRC = { rpm: 'pela rotação', tensao: 'pela tensão', vibracao: 'pela vibração' };
function renderCrossCard(s) {
  $('cross-card').hidden = !s.running;
  if (!s.running) return;
  const d = s.derived || {};
  const r = s.readings || {};
  const v = (id) => (typeof r[id] === 'number' ? r[id] : null);
  // Peças recomendadas que faltam: tudo funciona, mas com menos informação ou menos precisão
  const info = s.canInfo || {};
  const off = (v) => v === 'ausente' || v === 'sem resposta';
  const espOff = !s.canConfigured || s.canLink === 'lost';
  const missing = {
    esp: espOff ? 'só o ELM327 (mais lento); sem os sensores do ESP32' : null,
    lsm: !espOff && off(info.lsm) ? 'movimento pelo celular, menos preciso' : null,
    bmp: !espOff && off(info.bmp) ? (d.pressureSource ? 'altitude pelo barômetro do celular' : 'sem altitude e sem as conferências do MAP e da inclinação') : null,
    mag: !espOff && off(info.mag) ? 'parado ou sem GPS, rumo só pela bússola do celular' : null,
    batt: !espOff && info.firmware && (off(info.batt) || info.batt == null)
      ? (info.batt == null ? 'grave o firmware 1.6 e monte o divisor para ver a bateria pelo ESP32' : 'sem tensão em repouso e sem a queda na partida')
      : null,
  };
  const lacking = Object.values(missing).some((x) => x);
  const warn = d.slopeSuspicious || d.positionEstimated || d.imuSource === 'celular';
  $('cross-pill').textContent = warn ? 'Atenção' : lacking ? 'Menos preciso' : 'Tudo certo';
  $('cross-pill').className = 'pill ' + (warn || lacking ? 'pill-warn' : 'pill-ok');
  crossSet('pos', 'Posição', d.positionEstimated
    ? `estimada sem GPS · ${fmt(d.estDistanceM || 0, 0)} m · ±${fmt(d.estAccuracyM || 0, 0)} m`
    : s.gps ? 'GPS' : 'sem GPS');
  crossSet('factor', 'Fator da velocidade (GPS)', d.speedFactor != null
    ? `${fmt(d.speedFactor, 3)} · ${fmt(d.speedFactorKm, 0)} km conferidos`
    : `aprendendo · ${fmt(d.speedFactorKm || 0, 1)} de 5 km (retas acima de 30 km/h)`);
  crossSet('speedsrc', 'Fonte da velocidade', d.speedSource === 2 ? 'Rede CAN (painel)' : d.speedSource === 1 ? 'OBD (010D)' : null);
  crossSet('fuelsrc', 'Fonte do consumo', d.fuelSource === 1 ? 'Injeção (rede CAN)' : d.fuelSource === 2 ? 'Cálculo pelo MAP' : null);
  crossSet('ve', 'Tabela de eficiência', d.veCellsPct != null ? `${fmt(d.veCellsPct, 0)}% aprendida contra a injeção` : null);
  crossSet('imucal', 'Calibração do sensor', d.imuCalState == null ? null
    : ['Aprendendo', 'Pronto', 'Recalibrando (módulo mexido)'][d.imuCalState] || String(d.imuCalState));
  crossSet('imutemp', 'Temperatura do sensor', d.imuTempC != null
    ? `${fmt(d.imuTempC, 1)} °C` + (d.gyroTempComp ? ' · desvio do giroscópio pela temperatura' : '')
    : null);
  crossSet('rough', 'Aspereza da rua', d.roughnessG != null ? `${fmt(d.roughnessG, 3)} g` : null);
  crossSet('engine', 'Motor', d.engineOn == null ? 'sem fonte' : (d.engineOn ? 'ligado ' : 'desligado ') + (ENGINE_SRC[d.engineSource] || ''));
  crossSet('imu', 'Movimento', d.imuSource ? SRC[d.imuSource] || d.imuSource : 'sem sensor');
  crossSet('press', 'Pressão e altitude', d.pressureSource ? SRC[d.pressureSource] || d.pressureSource : 'sem sensor');
  crossSet('slope', 'Inclinação conferida pela altitude', d.slopeDiffDeg != null
    ? `diferença de ${fmt(Math.abs(d.slopeDiffDeg), 1)}°` + (d.slopeSuspicious ? ': refaça Zerar nível e Calibrar frente' : ' · ok')
    : d.imuSource && d.pressureSource ? 'conferindo (precisa de uns 2 km andando)' : null);
  crossSet('amb', 'Temperatura de fora (estimada)', d.ambientC != null
    ? `${fmt(d.ambientC, 0)} °C · ${d.ambientSource === 'partida' ? 'pela admissão, na partida a frio' : 'pela admissão, andando'}`
    : null);
  const bv = v('esp_batt_v');
  const parts = [];
  if (bv != null) parts.push(`${fmt(bv, 2)} V agora`);
  if (d.battRestV != null) parts.push(`repouso ${fmt(d.battRestV, 2)} V` + (d.battRestSocPct != null ? ` (carga ≈ ${fmt(d.battRestSocPct, 0)}%)` : ''));
  if (d.battCrankV != null) parts.push(`partida ${fmt(d.battCrankV, 2)} V` + (d.battCrankV < 9.6 ? ' (fraca)' : ''));
  if (d.battDiffV != null) parts.push(`${d.battDiffV >= 0 ? '+' : '−'}${fmt(Math.abs(d.battDiffV), 2)} V do carro`);
  crossSet('batt', 'Bateria pelo ESP32', parts.length ? parts.join(' · ') : null);
  // Partida pela linha do ESP32 (firmware 2.4): tempo girando, tentativas e quando o alternador começou a carregar
  const crank = [];
  if (d.battCrankS != null) crank.push(`${fmt(d.battCrankS, 1)} s girando` + (d.battCrankAttempts > 1 ? ` em ${d.battCrankAttempts} tentativas` : ''));
  if (d.battCrankPeakV != null) crank.push(`pico ${fmt(d.battCrankPeakV, 2)} V`);
  if (d.battCrankRecoverS != null) crank.push(`alternador carregando ${fmt(d.battCrankRecoverS, 1)} s depois`);
  crossSet('crank', 'Partida', crank.length ? crank.join(' · ') : null);
  crossSet('relearn', 'Mistura depois do abastecimento', d.fuelRelearnPct != null
    ? `central reaprendendo · ${fmt(d.fuelRelearnPct, 0)}% (3,8 km ou 1,2 L); a mistura e a tabela de eficiência esperam`
    : null);
  crossSet('battgain', 'Fator aprendido da bateria', d.battGainAuto != null
    ? `×${fmt(d.battGainAuto, 3)} sobre o fator em uso (sugestão; a calibração fica em Ajustes)`
    : null);
  // Recomendadas que faltam, com o que se perde
  crossSet('miss-esp', 'Falta o ESP32 (recomendado)', missing.esp);
  crossSet('miss-lsm', 'Falta o LSM6DS3 (recomendado)', missing.lsm);
  crossSet('miss-bmp', 'Falta o BMP180 (recomendado)', missing.bmp);
  crossSet('miss-mag', 'Falta o GY-273 (recomendado)', missing.mag);
  crossSet('miss-batt', 'Divisor da bateria (recomendado)', missing.batt);
}

function renderCanPill(s, status) {
  if (s.running && runningSince === null) runningSince = Date.now();
  if (!s.running) runningSince = null;
  const pill = $('can-pill');
  // O OBD (ELM327) é obrigatório: a etiqueta dele aparece sempre; a do CAN, só com a escuta em uso.
  status.textContent = 'OBD · ' + status.textContent;
  pill.hidden = !s.canConfigured;
  if (!s.canConfigured) return;
  const ativo = s.running && s.power !== 'SHUTTING_DOWN';   // encerrando: já mostra desligado
  const [text, cls] = ativo ? (CAN_PILL[s.canLink] || CAN_PILL.connecting) : ['CAN · desligado', 'pill'];
  pill.textContent = text;
  pill.className = cls;
  pill.title = s.canStatus || '';

  const dialog = $('can-dialog');
  if (s.running && s.canLink === 'connected' && dialog.open) dialog.close();
  if (s.running && s.canLink === 'connected') canSeenFor = runningSince;
  // Uma pergunta por captura, só no começo e só se o ESP32 ainda não conectou nenhuma vez. Se ele conectou e caiu
  // depois (carro desligado, USB da multimídia sem energia), a etiqueta mostra "sem conexão" e pronto.
  if (!s.running || canWarnedFor === runningSince || canSeenFor === runningSince || s.canLink === 'connected') return;
  if (Date.now() - runningSince < CAN_WARN_AFTER_MS) return;
  // Viagem retomada ou tela aberta no meio da captura: o começo já passou
  if (Date.now() - (s.tripStartedAt || runningSince) > CAN_WARN_WINDOW_MS) return;
  canWarnedFor = runningSince;
  if (!dialog.open && typeof dialog.showModal === 'function') dialog.showModal();
}

/** Chamado pelo app a cada atualização (ligado em app-main.js, depois de tudo carregado). */
let endedTripId = null;
function onTelemetry(s) {
  if (lastState && lastState.profileId !== s.profileId && s.profileId) {
    meta = parse(bridge.getProfileMeta(), meta);
    setupGauge();
    Dash.setMeta(meta);
  }
  const wasRunning = lastState && lastState.running;
  // Resumo ao encerrar: guarda a viagem em andamento e, quando a captura termina, mostra o resumo dela
  if (s.running && s.tripId) endedTripId = s.tripId;
  if (wasRunning && !s.running && endedTripId) { scheduleTripSummary(endedTripId); endedTripId = null; }
  lastState = s;
  updateDriveState(s);
  // Firmware do ESP32: fecha a pergunta com o carro andando e pergunta quando a captura termina
  if (typeof fwOnState === 'function') fwOnState(s, wasRunning);
  // Senha do Bluetooth da escuta: o cartão acompanha a conexão (aceita, recusada)
  if (typeof senhaOnState === 'function') senhaOnState(s);
  // Velocidade da rede da escuta: o cartão acompanha a procura e a conexão
  if (typeof velocidadeOnState === 'function') velocidadeOnState(s);
  // Ajustes: com a captura rodando, o nível acompanha a estimativa (exceto enquanto é editado).
  const fl = $('fuel-level');
  if (s.running && s.derived && s.derived.fuelRemainingL != null && document.activeElement !== fl) fl.value = s.derived.fuelRemainingL.toFixed(1);
  // Ajustes: com a escuta CAN, o hodômetro acompanha o painel do carro (exceto enquanto é editado).
  const odo = s.running && s.readings ? s.readings.odometer_km : null;
  if (Number.isFinite(odo) && document.activeElement !== $('odometer')) $('odometer').value = String(Math.round(odo));
  $('odometer-source').hidden = !Number.isFinite(odo);
  Dash.update(s);
  renderComputer(s);
  if (!!wasRunning !== !!s.running) updateDashMode();
  $('notif-warning').hidden = s.notificationsEnabled !== false;
  $('bgloc-warning').hidden = s.backgroundLocation !== false;
  const roles = meta.roles || {};
  const r = s.readings || {};
  const dash = meta.dashboard || { rpmMax: 7000, rpmRedline: 6000 };

  // Cabeçalho
  const [label, cls] = STATUS[s.connection] || ['--', 'pill'];
  const status = $('status');
  status.textContent = s.power === 'IDLE_CONFIRMATION' ? 'Parado — confirmar' : label;
  status.className = s.power === 'IDLE_CONFIRMATION' ? 'pill pill-warn' : cls;
  status.title = s.statusMessage || '';
  if (s.diagRecording && s.running) status.textContent += ' ● REC';
  renderCanPill(s, status);
  renderEspCard(s);
  renderCrossCard(s);
  renderAdapterCard(s);
  const toggle = $('toggle');
  const encerrando = s.running && s.power === 'SHUTTING_DOWN';
  toggle.textContent = encerrando ? 'Encerrando…' : s.running ? 'Encerrar' : 'Iniciar';
  toggle.className = 'btn ' + (s.running ? 'btn-danger' : 'btn-primary');
  toggle.disabled = encerrando;

  // RPM
  const rpm = r[roles.rpm || 'rpm'];
  $('rpm-text').textContent = fmt(rpm);
  const frac = rpm == null ? 0.0001 : Math.max(0.0001, Math.min(1, rpm / dash.rpmMax));
  const arc = $('rpm-value');
  arc.setAttribute('d', arcPath(0, frac));
  arc.classList.toggle('redline', rpm != null && rpm >= dash.rpmRedline);

  // Câmbio: P parado, D andando, R de ré (a marcha estimada e o aviso de troca saíram)
  const d = s.derived || {};
  const gear = $('gear');
  gear.textContent = d.driveState == null ? '' : ['P', 'D', 'R'][d.driveState] || '';
  gear.className = 'gear';

  // Velocidade
  const rawSpeed = r[roles.speed || 'speed'];
  $('speed').textContent = fmt(Number.isFinite(rawSpeed) ? rawSpeed * (1 + (dash.speedCorrectionPct || 0) / 100) : rawSpeed);
  $('gps-speed').textContent = s.gps && s.gps.ageMs < 5000 ? fmt(s.gps.speedKmh) : '--';
  $('trip-line').textContent = `${fmt(s.tripDistanceKm, 1)} km nesta viagem`;

  // Temperatura
  const ct = r[roles.coolant || 'coolant_temp'];
  $('coolant').textContent = fmt(ct);
  const fill = $('thermo-fill');
  const t = meta.thermal;
  fill.style.width = ct == null ? '0' : thermoPct(ct) + '%';
  let band = '', color = 'var(--blue)';
  if (t && ct != null) {
    if (ct > t.criticalC) { band = 'CRÍTICO'; color = 'var(--red)'; }
    else if (ct >= t.fanStage2C) { band = 'ventoinha 2ª'; color = 'var(--yellow)'; }
    else if (ct >= t.fanStage1C) { band = 'ventoinha 1ª'; color = 'var(--accent)'; }
    else if (ct >= t.thermostatOpenC) { band = 'normal'; color = 'var(--accent)'; }
    else { band = 'aquecendo'; }
  }
  fill.style.background = color;
  $('temp-band').textContent = band;

  // Consumo e elétrica
  setNum($('kml'), d.instantKmPerL != null ? fmt(d.instantKmPerL, 1) + ' km/l' : (d.fuelLph === 0 && rpm > 300 ? 'corte' : '--'));
  $('lph').textContent = `${fmt(d.fuelLph, 2)} L/h`;
  setNum($('avg-kml'), d.tripKmPerL != null ? fmt(d.tripKmPerL, 1) + ' km/l' : '--');
  $('fuel-used').textContent = `${fmt(d.tripFuelUsedL, 2)} L usados` + (d.tripCost != null ? ` · R$ ${fmt(d.tripCost, 2)}` : '');
  $('fuel-left').textContent = fmt(d.fuelRemainingL, 1);
  $('volts').textContent = fmt(r[roles.voltage || 'battery_volts'], 1);
  $('tps').textContent = fmt(r[roles.throttle || 'throttle'], 0);
  $('map').textContent = fmt(r[roles.map || 'map'], 0);

  // Alertas
  renderAlerts(s.alerts || []);

  // DTCs
  const mil = r.mil_on;
  const milEl = $('mil');
  milEl.textContent = mil == null ? 'MIL --' : (mil >= 1 ? 'MIL ACESA' : 'MIL apagada');
  milEl.className = 'pill ' + (mil >= 1 ? 'pill-bad' : mil == null ? '' : 'pill-ok');
  const dtcs = $('dtcs');
  const conf = s.confirmedDtcs || [], pend = s.pendingDtcs || [];
  const dtcKey = conf.join() + '|' + pend.join() + '|' + aiReady() + '|' + s.connection;
  if (dtcKey === lastDtcKey) {
    // nada mudou: não recria a lista (os botões continuam clicáveis)
  } else if (conf.length + pend.length === 0) {
    dtcs.className = 'dtc-list muted';
    dtcs.textContent = s.connection === 'STREAMING' ? 'Nenhuma falha ativa.' : 'Nenhuma falha lida ainda.';
  } else {
    dtcs.className = 'dtc-list';
    dtcs.replaceChildren();
    conf.forEach((c) => dtcs.appendChild(chip(c, 'confirmed')));
    pend.forEach((c) => dtcs.appendChild(chip(c, 'pending')));
    if (aiReady()) {
      [...conf.map((c) => [c, 'confirmed']), ...pend.map((c) => [c, 'pending'])].forEach(([c, k]) => {
        const b = document.createElement('button');
        b.className = 'btn btn-small dtc-ai';
        b.textContent = 'Analisar ' + c + ' com IA';
        b.addEventListener('click', () => explainDtc({ code: c, kind: k, description: dtcText(c) }));
        dtcs.appendChild(b);
      });
    }
  }
  lastDtcKey = dtcKey;
  renderFaultsNow(conf, pend, s);
  renderAlarmStatus(s);
  renderSensorCal(s);

  renderMonitors(s.readiness);

  // Sensores
  (meta.outputs || []).forEach((o) => {
    const el = document.getElementById('sensor-' + o.id);
    if (!el) return;
    const v = r[o.id];
    el.classList.toggle('stale', v == null);
    setNum(el.querySelector('.val'), v == null ? '--' : `${fmt(v, o.decimals)} ${o.unit}`);
  });
  applySensFilter();
  renderSensState();
  $('disabled-pids').textContent = (s.disabledPids || []).length
    ? 'Não suportados pela ECU: ' + s.disabledPids.join(', ')
    : (s.adapterVersion ? 'Adaptador: ' + s.adapterVersion : '');
};

/** Monitores de prontidão da ECU (0101) em Detalhes. */
let lastMonitorsKey = null;
function renderMonitors(r) {
  const key = JSON.stringify(r || null);
  if (key === lastMonitorsKey) return;
  lastMonitorsKey = key;
  const pill = $('monitors-pill');
  if (!r) { pill.textContent = '--'; pill.className = 'pill'; return; }
  const pending = r.monitors.filter((m) => !m.complete).length;
  pill.textContent = r.allComplete ? 'Todos completos' : `${pending} em teste`;
  pill.className = 'pill ' + (r.allComplete ? 'pill-ok' : '');
  const box = $('monitors');
  box.className = 'monitors';
  box.innerHTML = html`${r.monitors.length ? r.monitors.map((m) =>
    html`<span class="mon ${m.complete ? 'ok' : 'pending'}">${mark(m.complete ? 'ok' : 'wait')} ${m.name}</span>`) : 'A ECU não informa monitores.'}`;
}

const dtcText = (code) => dtcDescribe(code, meta.dtcDescriptions).text;

function chip(code, kind) {
  const el = document.createElement('span');
  el.className = 'dtc ' + kind;
  const desc = dtcText(code);
  el.textContent = code + (kind === 'pending' ? ' (pend.)' : '') + (desc ? ' · ' + desc : '');
  return el;
}

/* ---------------------------------------------------------------- Alertas de Detalhes: o mais grave e "+N" */
const ALERT_RANK = { CRITICAL: 0, WARNING: 1, INFO: 2 };
let lastAlertsKey = '';
let alertsOpen = false;
function renderAlerts(list) {
  const sorted = [...list].sort((a, b) => (ALERT_RANK[a.level] ?? 3) - (ALERT_RANK[b.level] ?? 3));
  const key = JSON.stringify(sorted.map((a) => [a.level, a.message]));
  if (key === lastAlertsKey) return;
  lastAlertsKey = key;
  const box = $('alerts');
  box.replaceChildren();
  if (!sorted.length) { alertsOpen = false; return; }
  const item = (a) => {
    const el = document.createElement('div');
    el.className = 'alert ' + a.level;
    el.textContent = a.message;
    return el;
  };
  const row = document.createElement('div');
  row.className = 'alert-row';
  row.appendChild(item(sorted[0]));
  box.appendChild(row);
  if (sorted.length < 2) return;
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'btn btn-small alert-more';
  more.setAttribute('aria-expanded', String(alertsOpen));
  more.setAttribute('aria-label', alertsOpen ? 'Mostrar só o mais grave' : `Mostrar mais ${sorted.length - 1} ${sorted.length - 1 === 1 ? 'alerta' : 'alertas'}`);
  more.textContent = alertsOpen ? '−' : '+' + (sorted.length - 1);
  row.appendChild(more);
  const rest = document.createElement('div');
  rest.className = 'alert-rest';
  rest.hidden = !alertsOpen;
  sorted.slice(1).forEach((a) => rest.appendChild(item(a)));
  box.appendChild(rest);
  more.addEventListener('click', () => {
    alertsOpen = !alertsOpen;
    lastAlertsKey = '';
    renderAlerts(list);
    const b = box.querySelector('.alert-more');
    if (b) b.focus();
  });
}

/* ---------------------------------------------------------------- Avisos do alto numa faixa de 1 linha */
// Os cartões de #notices (manutenção, notificações, GPS) continuam com os mesmos ids; a faixa só conta os visíveis
// e mostra o primeiro. Tocar abre ou fecha a lista. Vale enquanto o app está aberto (sem preferência guardada).
let noticesOpen = false;
function renderNotices() {
  const cards = [...$('notices-list').children].filter((c) => c.classList.contains('notice') && !c.hidden);
  const strip = $('notices-strip');
  if (strip.hidden !== !cards.length) strip.hidden = !cards.length;
  if (!cards.length) noticesOpen = false;
  // O vencido da manutenção é o mais grave; depois a ordem da tela
  const first = cards.find((c) => c.classList.contains('due')) || cards[0];
  $('notices-strip-n').textContent = cards.length === 1 ? '1 aviso' : cards.length + ' avisos';
  const title = first ? first.querySelector('b') : null;
  $('notices-strip-text').textContent = title ? title.textContent : '';
  strip.dataset.level = first && first.classList.contains('due') ? 'bad' : 'warn';
  strip.setAttribute('aria-expanded', String(noticesOpen));
  // Só muda quando precisa: o observador abaixo também vê o próprio #notices-list
  if ($('notices-list').hidden !== !noticesOpen) $('notices-list').hidden = !noticesOpen;
}
$('notices-strip').addEventListener('click', () => { noticesOpen = !noticesOpen; renderNotices(); });
new MutationObserver(renderNotices).observe($('notices-list'), { subtree: true, attributes: true, attributeFilter: ['hidden', 'class'], childList: true, characterData: true });
renderNotices();
