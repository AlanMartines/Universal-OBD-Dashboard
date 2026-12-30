'use strict';

/*
 * Painel de instrumentos com seis temas sobre a mesma base de dados:
 *   minimal  barra de RPM segmentada no topo, marcha + velocidade ao centro
 *   capsule  dois mostradores de arco preenchido e uma cápsula central com barras e células
 *   hud      moldura neon com escalas na borda e estrada em perspectiva animada pela velocidade
 *   sport    conta-giros grande em setores com a marcha ao centro, luzes de troca e células com barras
 *   classic  dois mostradores redondos com ponteiro e coluna central de dados
 *   horizon  arco largo de RPM em ciano com a velocidade ao centro, réguas curvas e painéis laterais
 *
 * Todos mostram as mesmas telas de seis campos (Estrada, Motor, Viagem), a tela cheia Dinâmica (horizonte,
 * bússola, força G, sensores do ESP32), a tela cheia Pneus (sensores TPMS, só com eles pareados), a troca automática
 * de tela, as luzes-espia, o alerta em camada própria e o modo dia/noite. Recebe o mesmo estado
 * que window.onTelemetry (MainActivity.stateJson) e os metadados do perfil (profileMetaJson).
 *
 *   Dash.mount(hostElement)  ·  Dash.setMeta(meta)  ·  Dash.update(state)
 *   Dash.setLook('minimal'|'capsule'|'hud'|'sport'|'classic'|'horizon'), Dash.setMode('auto'|'day'|'night'),
 *   Dash.setPage('road'|'engine'|'trip'|'motion'|'tires'), Dash.setAutoPage(bool), Dash.openVisual(): folha "Visual"
 *   Dash.setImuAction(fn): liga os botões Zerar nível / Calibrar frente da Dinâmica (fn('level'|'forward'))
 *   Dash.setAmbient('day'|'night'): luz do ambiente medida pelo app (sensor de luz), usada no "Luz auto"
 *   Dash.setNightDim(100|80|60|40) / Dash.onScheme(fn) / Dash.scheme: brilho dos mostradores à noite e aviso
 *   quando o dia/noite resolvido muda (o app baixa o brilho da tela à noite)
 *   Dash.prefs / Dash.applyPrefs({ look, mode, tint }) / Dash.onUserPrefs(fn): escolha de tema, dia/noite e cor,
 *   que o app manda ao painel web; fn só é chamada quando a pessoa troca pelos botões
 */
window.Dash = (function () {
  const SVGNS = 'http://www.w3.org/2000/svg';
  const LOOKS = [['minimal', 'Minimal'], ['capsule', 'Cápsula'], ['hud', 'HUD'], ['sport', 'Pista'], ['classic', 'Clássico'], ['horizon', 'Horizonte']];
  const MODES = ['auto', 'day', 'night'];
  // Rótulos distintos: o rodapé também tem o botão "Telas auto" (troca automática de tela).
  // Folha "Visual": a luz na ordem da tela (Dia | Auto | Noite)
  const MODE_LABEL = [['day', 'Dia'], ['auto', 'Auto'], ['night', 'Noite']];
  const PAGES = [['road', 'Estrada'], ['engine', 'Motor'], ['trip', 'Viagem'], ['motion', 'Dinâmica'], ['tires', 'Pneus']];
  const TAU_MS = 120;            // suavização de RPM e velocidade entre leituras
  const STOP_TO_TRIP_MS = 6000;  // parado há tanto tempo → tela Viagem (com troca automática)

  /* ================================================================ Utilidades */
  const nf = {};
  const num = (v, d = 0) => {
    if (v === null || v === undefined || !Number.isFinite(v)) return '--';
    nf[d] = nf[d] || new Intl.NumberFormat('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
    return nf[d].format(v);
  };
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  /**
   * Número calmo para ler (tela Dinâmica, 01/12/2026): o sensor manda 5 leituras por segundo e o texto
   * pulava na casa decimal a cada uma. A média segue o valor em [tauMs], e o texto só troca quando ela se afasta pelo
   * menos [step] do que está escrito. Só o texto: a bolinha, o horizonte e a rosa dos ventos seguem o valor na hora.
   */
  const steadyState = {};
  const steady = (key, v, tauMs, step) => {
    if (v == null || !Number.isFinite(v)) { delete steadyState[key]; return null; }
    const now = Date.now();
    const st = steadyState[key];
    if (!st) { steadyState[key] = { avg: v, shown: v, t: now }; return v; }
    st.avg += (v - st.avg) * (1 - Math.exp(-Math.max(0, now - st.t) / tauMs));
    st.t = now;
    if (Math.abs(st.avg - st.shown) >= step) st.shown = st.avg;
    return st.shown;
  };
  const el = (tag, cls, html) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html !== undefined) e.innerHTML = html;
    return e;
  };
  const svg = (tag, attrs, parent) => {
    const e = document.createElementNS(SVGNS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  };
  const store = {
    get(k, d) { try { const v = localStorage.getItem('dash.' + k); return v === null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('dash.' + k, String(v)); } catch (e) { /* sem armazenamento */ } },
  };
  let uid = 0;

  /*
   * Números grandes sem dado: "--" na fonte de 200+ px vira dois retângulos (prints do Xiaomi,
   * viagem de teste). O atributo data-empty deixa o traço fino, menor e esmaecido via CSS.
   */
  const isEmpty = (t) => t === '--' || t === '–';
  function big(node, text) {
    if (node.textContent !== text) node.textContent = text;
    if (isEmpty(text)) node.dataset.empty = ''; else delete node.dataset.empty;
  }

  /* ================================================================ Luzes-espia (24×24) */
  const ICONS = {
    // Botão "Visual" do rodapé: três controles deslizantes (tema, luz e cor)
    look: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="15" cy="6" r="2" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="9" cy="12" r="2" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="17" cy="18" r="2" fill="none" stroke="currentColor" stroke-width="1.8"/>',
    link: '<path d="M7 4v4M17 4v4M5 8h14v4a7 7 0 0 1-14 0zM12 19v2" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
    fan: '<circle cx="12" cy="12" r="9.8" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="12" cy="12" r="2.3" fill="currentColor"/><path d="M10.94 9.09C9.68 7.02 10.06 4.76 11.29 3.93A8.1 8.1 0 0 1 19.82 9.90C17.58 11.51 15.38 10.77 13.99 9.63A3.1 3.1 0 0 0 10.94 9.09z" fill="currentColor"/><g transform="rotate(120 12 12)"><path d="M10.94 9.09C9.68 7.02 10.06 4.76 11.29 3.93A8.1 8.1 0 0 1 19.82 9.90C17.58 11.51 15.38 10.77 13.99 9.63A3.1 3.1 0 0 0 10.94 9.09z" fill="currentColor"/></g><g transform="rotate(240 12 12)"><path d="M10.94 9.09C9.68 7.02 10.06 4.76 11.29 3.93A8.1 8.1 0 0 1 19.82 9.90C17.58 11.51 15.38 10.77 13.99 9.63A3.1 3.1 0 0 0 10.94 9.09z" fill="currentColor"/></g>',
    temp: '<path d="M12 3.5a2 2 0 0 1 2 2v8.6a3.6 3.6 0 1 1-4 0V5.5a2 2 0 0 1 2-2zM12 9v7.5M16.5 6.5h3M16.5 9.5h3M3.5 20.5c1.4-1 2.8-1 4.2 0M16.3 20.5c1.4-1 2.8-1 4.2 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    oil: '<path d="M3 11h3.2l1.3-1.5h5.3l1.4 1.5 5.8-2.4-5.6 7.4H4.8L3 14z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M10.2 9.5V7.6M8.2 7.6h4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M20.6 14.4c0 .9-.5 1.5-1.1 1.5s-1.1-.6-1.1-1.5c0-.8 1.1-2.2 1.1-2.2s1.1 1.4 1.1 2.2z" fill="currentColor"/>',
    battery: '<path d="M3 8h18v11H3zM6.5 5.5h3V8M14.5 5.5h3V8M6 13.5h3.5M14.5 13.5H18M16.25 11.75v3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>',
    engine: '<path d="M2.5 11v5M2.5 13.5h2.5M5 9.5h3V7.5h5v2h2.5l2 2H20V10h1.5v7H20v-2h-1.5l-3 3H8l-3-3z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>',
    // Folha aberta do indicador de economia (desenho próprio do projeto); preenchida com a cor do estado
    leaf: '<path d="M17.4 2C20.2 4.8 20.6 10.4 16.6 13.3C14.3 15 10.7 15.2 7.8 16.2C5.4 17 3.5 19.4 2.4 22.6C2.7 18.6 4.6 15.8 7.9 14.4C10.9 13.3 14 13.5 15.9 11.8C18.2 9.7 18.4 5.9 16.6 3.1Z"/><path d="M17.4 2C13.6 3.3 10 3.4 7.6 5.5C6.1 6.8 4.9 8.6 4.4 10.6C5.5 9 7 7.8 8.7 7C11.4 5.7 14.5 5.4 16.6 3.1Z"/><path d="M15.2 7.4C14 10 11.7 10.9 9.3 12C6.9 13.1 5 14.9 3.8 17.6C5.5 15.9 7.4 14.8 9.8 13.9C12.6 12.8 14.8 10.6 15.2 7.4Z"/>',
    beam: '<path d="M11.5 5.5C7.4 5.5 4.5 8.4 4.5 12s2.9 6.5 7 6.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M14.5 7.5l6 1.6M14.5 11.2l6 1.6M14.5 14.9l6 1.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    ac: '<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M9.6 4.6 12 7l2.4-2.4M9.6 19.4 12 17l2.4 2.4M4.4 11l3.3.9-.9 3.3M19.6 13l-3.3-.9.9-3.3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
    defog: '<rect x="2.6" y="2.6" width="18.8" height="13" rx="0.8" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M7.9 22c-1.3-1.2-1.6-2.8-0.9-4.6s1.1-3.8 0.6-6.8M12.9 22c-1.3-1.2-1.6-2.8-0.9-4.6s1.1-3.8 0.6-6.8M17.9 22c-1.3-1.2-1.6-2.8-0.9-4.6s1.1-3.8 0.6-6.8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M4.6 6.4l4.3 2.5-2.6 2.6zM9.6 6.4l4.3 2.5-2.6 2.6zM14.6 6.4l4.3 2.5-2.6 2.6z" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linejoin="round"/>',
    // Pressão dos pneus (desenho próprio do projeto, como o símbolo do painel: pneu em corte com o "!")
    tpms: '<path d="M6.3 3.2c0 3.4-3.3 5.3-3.3 9.6 0 2.4 1 4.2 2.4 5.5h13.2c1.4-1.3 2.4-3.1 2.4-5.5 0-4.3-3.3-6.2-3.3-9.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M5.6 18.3v3M9.5 18.3v3M14.5 18.3v3M18.4 18.3v3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M12 6.2v6.4" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/><circle cx="12" cy="15.4" r="1.25" fill="currentColor"/>',
    alert: '<path d="M12 3.5 21.5 20h-19z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M12 10v4.5M12 17.3v.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    fuel: '<path d="M4.5 20V5.5a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1V20M3 20h12M7 8.5h4M13.5 10.5h2a1 1 0 0 1 1 1v5a1.5 1.5 0 0 0 3 0V9l-3-3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>',
  };
  const icon = (id) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[id]}</svg>`;
  /** Indicador de economia: folha verde (econômico), só o contorno (na média), vermelha (gastando), apagada (sem leitura). */
  const ECO_TITLES = ['Econômico', 'Consumo na média', 'Consumo alto'];
  const ecoLeaf = () => `<span class="eco-leaf" data-ui="eco" title="Economia: sem leitura">${icon('leaf')}</span>`;
  const LIGHTS = [
    ['link', 'OBD desconectado'], ['engine', 'Injeção (MIL)'], ['temp', 'Temperatura do motor'],
    ['battery', 'Carga da bateria'], ['oil', 'Pressão do óleo'], ['fuel', 'Reserva'], ['fan', 'Eletroventilador ligado'],
    // Da escuta CAN (somem sem ela) e o alerta ativo mais grave do app
    ['beam', 'Farol ou lanterna acesos'], ['ac', 'Ar-condicionado ligado'], ['defog', 'Desembaçador traseiro ligado'],
    // Dos sensores TPMS (some sem eles)
    ['tpms', 'Pressão dos pneus'],
    ['alert', 'Alerta ativo'],
  ];

  /* ================================================================ Estado */
  let host = null;
  let root = null;
  let theme = null;
  const ui = {};
  let meta = {};
  let state = null;
  let look = LOOKS.some((l) => l[0] === store.get('look', 'minimal')) ? store.get('look', 'minimal') : 'minimal';
  let mode = MODES.includes(store.get('mode', 'auto')) ? store.get('mode', 'auto') : 'auto';
  let userPage = PAGES.some((p) => p[0] === store.get('page', 'road')) ? store.get('page', 'road') : 'road';
  let autoPage = store.get('autoPage', '1') === '1';
  /** Cor dos mostradores da Cápsula: verde ou vermelho. */
  const TINTS = [['green', 'Verde'], ['red', 'Vermelho']];
  let onPrefs = null;
  // Noite: os mostradores podem ficar mais escuros (filtro de brilho); o app usa onScheme para baixar a tela.
  const NIGHT_DIMS = [100, 80, 60, 40];
  let focus = store.get('focus', '0') === '1';
  // Luz do ambiente (app): 'day' ou 'night'; vale por 10 min sem leitura nova (o app reenvia ao voltar à tela)
  let ambient = null;
  let ambientAt = 0;
  const AMBIENT_MAX_MS = 10 * 60000;
  let nightDim = NIGHT_DIMS.includes(Number(store.get('nightDim', '100'))) ? Number(store.get('nightDim', '100')) : 100;
  let onSchemeFn = null;
  let lastScheme = null;
  let tint = TINTS.some((t) => t[0] === store.get('tint', 'green')) ? store.get('tint', 'green') : 'green';
  let page = userPage;
  let stoppedSince = null;
  const target = { rpm: null, speed: null };
  const shown = { rpm: null, speed: null };
  let raf = 0;
  let lastFrame = 0;
  const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  const roles = () => Object.assign({
    rpm: 'rpm', speed: 'speed', coolant: 'coolant_temp', voltage: 'battery_volts', throttle: 'throttle', map: 'map',
    intake: 'intake_temp', engineLoad: 'engine_load', timing: 'timing_advance', stft: 'stft_b1', ltft: 'ltft_b1',
    lambda: 'lambda_b1s1_v', milOn: 'mil_on', dtcCount: 'dtc_count', cabinTemp: 'cabin_temp', cabinPressure: 'cabin_pressure', carTrip: 'trip_km',
    lights: 'can_lights', ac: 'can_ac', defog: 'can_defog', fuelReserve: 'can_fuel_reserve',
    oilLight: 'can_oil_light', oilSensorOff: 'can_oil_sensor_off', chargeA: 'can_warn_a', chargeB: 'can_warn_b',
  }, meta.roles || {});
  const reading = (key) => {
    const id = roles()[key];
    const v = id && state && state.readings ? state.readings[id] : undefined;
    if (!Number.isFinite(v)) return null;
    return key === 'speed' ? v * (1 + dashCfg().speedCorrectionPct / 100) : v;
  };
  const dashCfg = () => Object.assign({ rpmMax: 7000, rpmRedline: 6000, speedMax: 200, speedCorrectionPct: 0 }, meta.dashboard || {});
  const rpmTop = () => Math.ceil(dashCfg().rpmMax / 1000) * 1000;
  const speedTop = () => Math.ceil(dashCfg().speedMax / 20) * 20;
  const thermal = () => meta.thermal || null;

  /* ================================================================ Campos */
  // value(s, d) → [texto, unidade]; note → texto pequeno; state → ok|warn|bad|info;
  // bar → { frac } (da esquerda) ou { zero: -1..1, ends: [esq, dir] } (centrada no zero).
  const fuelCut = (d) => d.fuelLph === 0 && (reading('rpm') || 0) > 300;
  // Autonomia: consumo real medido nos abastecimentos; sem ele, o da viagem ou o instantâneo
  const rangeKmPerL = (d) => d.realKmPerL || d.tripKmPerL || d.instantKmPerL;
  // Reserva: com a escuta CAN, o aviso do próprio painel do carro ("FUEL"); sem ela, a estimativa do app
  const reserve = (d) => {
    const can = reading('fuelReserve');
    if (can != null) return can === 1;
    return !!(d.fuelRemainingL != null && meta.fuel && d.fuelRemainingL <= meta.fuel.reserveMaxL);
  };
  const tankFrac = (d) => d.fuelRemainingL != null && meta.fuel && meta.fuel.tankCapacityL ? d.fuelRemainingL / meta.fuel.tankCapacityL : null;
  const pct = (key) => { const v = reading(key); return v == null ? null : { frac: v / 100 }; };
  const trimTotal = () => { const a = reading('stft'); const b = reading('ltft'); return a == null && b == null ? null : (a || 0) + (b || 0); };
  const coolantFrac = (c) => { const t = thermal(); return c == null ? null : (c - 40) / ((t ? t.criticalC + 10 : 120) - 40); };
  // Sensor de movimento do ESP32 (LSM6DS3): o app aprende sozinho como o módulo está montado
  const imuNote = (d) => (d.imuStage == null ? 'sem sensor de movimento'
    : d.imuStage === 0 ? 'calibrando: pare o carro' : d.imuStage === 1 ? 'calibrando: arranque e freie' : null);
  const signed = (v, dec) => (v == null ? '--' : (v > 0.5 * Math.pow(10, -dec) ? '+' : '') + num(v, dec));

  const FIELDS = {
    kml: {
      label: 'Consumo',
      value: (s, d) => d.instantKmPerL != null ? [num(d.instantKmPerL, 1), 'km/l'] : d.fuelLph != null ? [num(d.fuelLph, 2), 'L/h'] : ['--', ''],
      note: (s, d) => fuelCut(d) ? 'corte de injeção' : d.instantKmPerL != null ? num(d.fuelLph, 2) + ' L/h' : d.fuelLph != null ? 'parado' : '',
      state: (s, d) => fuelCut(d) ? 'ok' : null,
    },
    avg: { label: 'Média', value: (s, d) => [num(d.tripKmPerL, 1), 'km/l'], note: (s, d) => num(d.tripFuelUsedL, 2) + ' L na viagem' },
    range: {
      label: 'Autonomia',
      value: (s, d) => { const kml = rangeKmPerL(d); return [d.fuelRemainingL != null && kml ? num(d.fuelRemainingL * kml, 0) : '--', 'km']; },
      note: (s, d) => d.fuelRemainingL != null ? num(d.fuelRemainingL, 1) + ' L no tanque' : 'registre um abastecimento',
      state: (s, d) => reserve(d) ? 'warn' : null,
      bar: (s, d) => { const f = tankFrac(d); return f == null ? null : { frac: f }; },
    },
    coolant: {
      label: 'Motor', value: () => [num(reading('coolant')), '°C'], note: () => tempBand(reading('coolant'))[1], state: () => tempBand(reading('coolant'))[0],
      bar: () => { const f = coolantFrac(reading('coolant')); return f == null ? null : { frac: f }; },
    },
    iat: { label: 'Ar admitido', value: () => [num(reading('intake')), '°C'], state: () => { const v = reading('intake'); return v != null && v > 60 ? 'warn' : null; } },
    volts: { label: 'Bateria', value: () => [num(reading('voltage'), 1), 'V'], note: () => voltNote()[1], state: () => voltNote()[0] },
    tps: { label: 'Acelerador', value: () => [num(reading('throttle')), '%'], bar: () => pct('throttle') },
    // Com a pressão atmosférica (sensor do ESP32 ou referência do motor parado), a faixa é relativa a ela:
    // na serra, pé no fundo também é carga plena. Sem referência, vale o MAP em kPa.
    map: {
      label: 'Coletor', value: () => [num(reading('map')), 'kPa'],
      note: (s, d) => {
        const m = reading('map');
        if (m == null) return '';
        const r = d.estimatedLoadPct != null ? d.estimatedLoadPct / 100 : m / 100;
        const faixa = r < 0.4 ? 'vácuo alto' : r > 0.85 ? 'carga plena' : 'carga parcial';
        return d.vacuumKpa != null ? faixa + ' · vácuo ' + num(d.vacuumKpa) : faixa;
      },
      bar: (s, d) => { const m = reading('map'); return m == null ? null : { frac: d.estimatedLoadPct != null ? d.estimatedLoadPct / 100 : m / 105 }; },
    },
    load: {
      label: 'Carga',
      value: (s, d) => [num(d.estimatedLoadPct != null ? d.estimatedLoadPct : reading('engineLoad')), '%'],
      note: (s, d) => (d.estimatedLoadPct != null ? 'estimada pelo coletor' : ''),
      bar: (s, d) => (d.estimatedLoadPct != null ? { frac: d.estimatedLoadPct / 100 } : pct('engineLoad')),
    },
    timing: { label: 'Avanço', value: () => [num(reading('timing'), 1), '°'] },
    lambda: {
      label: 'Sonda', value: () => [num(reading('lambda'), 2), 'V'],
      note: () => { const v = reading('lambda'); return v == null ? '' : v > 0.6 ? 'rica' : v < 0.3 ? 'pobre' : 'estequiométrica'; },
      state: () => { const v = reading('lambda'); return v == null ? null : v > 0.6 ? 'warn' : v < 0.3 ? 'info' : 'ok'; },
      bar: () => { const v = reading('lambda'); return v == null ? null : { zero: clamp((v - 0.45) / 0.45, -1, 1), ends: ['pobre', 'rica'] }; },
    },
    trim: {
      label: 'Correção',
      value: () => { const t = trimTotal(); return [t == null ? '--' : (t > 0 ? '+' : '') + num(t, 1), '%']; },
      note: () => { const b = reading('ltft'); return b == null ? '' : 'longo prazo ' + num(b, 1) + '%'; },
      state: () => { const t = trimTotal(); return t != null && Math.abs(t) > 25 ? 'warn' : null; },
      bar: () => { const t = trimTotal(); return t == null ? null : { zero: clamp(t / 25, -1, 1), ends: ['−25%', '+25%'] }; },
    },
    dist: { label: 'Distância', value: (s) => [num(s.tripDistanceKm, 1), 'km'] },
    cost: {
      label: 'Custo', value: (s, d) => [d.tripCost == null ? '--' : num(d.tripCost, 2), 'R$'],
      note: (s, d) => (d.tripCost == null ? 'sem preço do combustível' : s.tripDistanceKm > 0.5 ? 'R$ ' + num(d.tripCost / s.tripDistanceKm, 2) + ' por km' : 'estimado'),
    },
    vavg: {
      label: 'Vel. média', value: (s) => { const h = tripHours(s); return [h && s.tripDistanceKm != null ? num(s.tripDistanceKm / h) : '--', 'km/h']; },
      note: () => 'desde o início',
    },
    time: { label: 'Tempo', value: (s) => [elapsed(s), 'h'] },
    used: { label: 'Combustível', value: (s, d) => [num(d.tripFuelUsedL, 2), 'L'], note: () => 'usado na viagem' },
    tank: {
      label: 'Tanque', value: (s, d) => [num(d.fuelRemainingL, 1), 'L'], state: (s, d) => reserve(d) ? 'warn' : null,
      note: (s, d) => reserve(d) ? 'reserva' : meta.fuel ? 'de ' + num(meta.fuel.tankCapacityL) + ' L' : '',
      bar: (s, d) => { const f = tankFrac(d); return f == null ? null : { frac: f }; },
    },
    accel: {
      label: 'Aceleração', value: (s, d) => [signed(steady('long', d.accelG, 600, 0.015), 2), 'g'],
      note: (s, d) => imuNote(d) || (d.accelG == null ? '' : d.accelG < -0.3 ? 'frenagem forte' : d.accelG < -0.05 ? 'freando'
        : d.accelG > 0.05 ? 'acelerando' : 'constante'),
      state: (s, d) => (d.accelG != null && d.accelG < -0.4 ? 'warn' : null),
      bar: (s, d) => (d.accelG == null ? null : { zero: clamp(d.accelG / 0.5, -1, 1), ends: ['freio', 'acel.'] }),
    },
    lateral: {
      label: 'Curva', value: (s, d) => [d.lateralG == null ? '--' : num(Math.abs(steady('lat', d.lateralG, 600, 0.015)), 2), 'g'],
      note: (s, d) => imuNote(d) || (d.lateralG == null ? '' : Math.abs(d.lateralG) < 0.05 ? 'em linha reta' : d.lateralG > 0 ? 'para a esquerda' : 'para a direita'),
      state: (s, d) => (d.lateralG != null && Math.abs(d.lateralG) > 0.4 ? 'warn' : null),
      bar: (s, d) => (d.lateralG == null ? null : { zero: clamp(-d.lateralG / 0.5, -1, 1), ends: ['esq.', 'dir.'] }),
    },
    slope: {
      label: 'Inclinação', value: (s, d) => [signed(steady('slope', d.slopePct, 1000, 1), 0), '%'],
      note: (s, d) => imuNote(d) || (d.slopePct == null ? '' : Math.abs(d.slopePct) < 2 ? 'plano' : d.slopePct > 0 ? 'subida' : 'descida'),
      bar: (s, d) => (d.slopePct == null ? null : { zero: clamp(d.slopePct / 20, -1, 1), ends: ['desce', 'sobe'] }),
    },
    impact: {
      label: 'Impacto', value: (s, d) => [num(d.impactG, 2), 'g'],
      note: (s, d) => (d.imuStage == null ? 'sem sensor de movimento' : d.impactG == null ? '' : d.impactG >= 0.4 ? 'buraco ou lombada' : 'piso liso'),
      state: (s, d) => (d.impactG == null ? null : d.impactG >= 0.7 ? 'bad' : d.impactG >= 0.4 ? 'warn' : null),
      bar: (s, d) => (d.impactG == null ? null : { frac: clamp(d.impactG, 0, 1) }),
    },
    bumps: { label: 'Buracos', value: (s, d) => [d.bumps == null ? '--' : num(d.bumps), ''], note: () => 'nesta viagem' },
    gmax: {
      label: 'Frenagem máx.', value: (s, d) => [num(d.maxBrakeG, 2), 'g'],
      note: (s, d) => (d.maxBrakeG == null ? '' : 'arranc. ' + num(d.maxAccelG, 2) + ' · curva ' + num(d.maxLateralG, 2)),
    },
    gps: {
      label: 'Vel. GPS', value: (s) => [s.gps && s.gps.ageMs < 5000 ? num(s.gps.speedKmh) : '--', 'km/h'],
      note: (s) => s.gps && s.gps.ageMs < 5000 ? '±' + num(s.gps.accuracyM) + ' m' : 'sem sinal',
    },
  };
  /** Seis campos por tela, na ordem dos espaços de cada tema (três "esquerda", três "direita"). A Dinâmica cobre os campos. */
  const LAYOUT = {
    road: ['kml', 'avg', 'range', 'coolant', 'iat', 'volts'],
    engine: ['tps', 'map', 'load', 'timing', 'lambda', 'trim'],
    trip: ['cost', 'vavg', 'used', 'avg', 'tank', 'gps'],
    motion: ['accel', 'lateral', 'slope', 'impact', 'bumps', 'gmax'],
    tires: ['accel', 'lateral', 'slope', 'impact', 'bumps', 'gmax'],
  };
  /** A aba Pneus só aparece com sensores TPMS pareados (o app manda state.tires). */
  const hasTires = () => !!(state && state.tires);
  const pageShown = (id) => id !== 'tires' || hasTires();

  function tempBand(c) {
    const t = thermal();
    if (c == null || !t) return [null, ''];
    if (c > t.criticalC) return ['bad', 'crítico'];
    if (c >= t.fanStage2C) return ['warn', 'ventoinha 2ª'];
    if (c >= t.fanStage1C) return [null, 'ventoinha 1ª'];
    if (c >= t.thermostatOpenC - 5) return [null, 'normal'];
    return ['info', 'aquecendo'];
  }
  function voltNote() {
    const v = reading('voltage');
    const rpm = reading('rpm') || 0;
    if (v == null) return [null, ''];
    if (v > 15.0) return ['bad', 'sobretensão'];
    if (rpm > 600 && v < 12.8) return ['bad', 'sem carga'];
    if (rpm < 100 && v < 11.8) return ['warn', 'bateria fraca'];
    return [null, rpm > 600 ? 'carregando' : 'motor desligado'];
  }
  /** Hora do quadro: a da gravação quando o painel reproduz uma viagem (state.now), senão a do relógio. */
  const nowOf = (s) => (s && typeof s.now === 'number' ? s.now : Date.now());
  /** Duração da viagem; sem captura em andamento não há relógio correndo (antes seguia contando). */
  /** Horas desde o início da viagem (mínimo de 1 min, para a média não explodir na largada). */
  function tripHours(s) {
    if (!s.tripStartedAt || !s.running) return null;
    const ms = nowOf(s) - s.tripStartedAt;
    return ms >= 60000 ? ms / 3600000 : null;
  }

  function elapsed(s) {
    if (!s.tripStartedAt || !s.running) return '--';
    const m = Math.max(0, Math.floor((nowOf(s) - s.tripStartedAt) / 60000));
    return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0');
  }

  /* ================================================================ Peças comuns */
  const FIELD = '<div class="cl-field"><span class="cl-field-label"></span><span class="cl-field-value">--</span>' +
    '<span class="cl-fbar" hidden><i></i></span><span class="cl-fbar-ends" hidden><span></span><span></span></span>' +
    '<span class="cl-field-note"></span></div>';
  const fields = (n) => FIELD.repeat(n);
  const bar = (ui, iconId, ends, valueFirst) => {
    const ic = `<span class="bar-icon">${icon(iconId)}</span>`;
    const track = `<span class="bar-end">${ends[0]}</span><span class="bar-track"><i class="bar-fill"></i></span><span class="bar-end">${ends[1]}</span>`;
    const val = '<b>--</b>';
    return `<div class="dash-bar" data-ui="${ui}">${valueFirst ? val + track + ic : ic + track + val}</div>`;
  };
  function foot(opts) {
    return `<div class="cl-foot">
      <span class="cl-status" data-ui="status"><span class="cl-dot"></span><span data-ui="statusText">--</span></span>
      <span class="cl-amb" data-ui="amb" hidden title="Sensor do ESP32 (BMP180): temperatura interna e pressão do ar"></span>
      <span class="cl-rec" data-ui="rec" hidden>● REC</span>
      ${opts.lights ? '<span class="cl-lights" data-ui="lights"></span>' : ''}
      <span class="cl-spacer"></span>
      <span class="cl-pages" data-ui="pages" role="tablist"></span>
      <span class="cl-spacer"></span>
      <button type="button" class="cl-chip cl-visual-btn" id="dash-visual" data-ui="visualBtn" aria-haspopup="dialog" title="Tema, luz, cor, telas e foco">${icon('look')}<span>Visual</span></button>
    </div>`;
  }

  /* Modo foco: uma camada por cima do tema com só a velocidade, as luzes acesas e o alerta (que fica acima dela).
     Toque nela para voltar. Fica guardado. */
  const FOCUS_MARKUP = `<div class="cl-focus" data-ui="focus" hidden role="button" tabindex="0" aria-label="Sair do modo foco">
      <div class="cl-focus-lights" data-ui="focusLights" aria-label="Luzes de aviso acesas"></div>
      <div class="cl-focus-speed"><b data-ui="focusSpeed">--</b><small>km/h</small></div>
      <span class="cl-focus-hint">Foco · toque para voltar</span>
    </div>`;

  /* ================================================================ Tema: Minimal */
  const minimal = {
    segments: 48,
    markup() {
      return `
        <div class="cl-rpm" data-ui="rpm"><div class="cl-rpm-bar"><svg data-ui="rpmSvg" viewBox="0 0 1000 48" preserveAspectRatio="none" role="img" aria-label="Conta-giros"></svg>
          <div class="cl-rpm-scale" data-ui="rpmScale" aria-hidden="true"></div></div>
          <div class="cl-rpm-num"><span data-ui="rpmNum">--</span><small>RPM</small></div></div>
        <div class="cl-lights cl-lights-top" data-ui="lights" aria-label="Luzes de aviso"></div>
        <div class="cl-side cl-left">${fields(3)}</div>
        <div class="cl-center">
          <div class="cl-gear" data-ui="gear"><b data-ui="gearNum">–</b><small data-ui="gearSub">câmbio</small></div>
          <span class="cl-divider"></span>
          <div class="cl-speed"><b data-ui="speedNum">--</b><small>km/h</small></div>
          <div class="cl-eco"><span class="in-trip">Viagem <b data-ui="tripKm">--</b><em>km</em></span>${ecoLeaf()}<span class="in-trip">Tempo <b data-ui="tripTime">--</b></span></div>
        </div>
        <div class="cl-side cl-right">${fields(3)}</div>
        ${foot({})}`;
    },
    build() {
      const d = dashCfg();
      const max = rpmTop();
      const amberFrom = d.rpmRedline - 1250;
      const gap = 5;
      const w = (1000 - gap * (this.segments - 1)) / this.segments;
      this.segs = [];
      this.lit = -1;
      for (let i = 0; i < this.segments; i++) {
        const rpmAt = (i + 1) / this.segments * max;
        const cls = rpmAt > d.rpmRedline ? 'seg red' : rpmAt > amberFrom ? 'seg amber' : 'seg';
        this.segs.push(svg('rect', { class: cls, x: (i * (w + gap)).toFixed(2), y: 0, width: w.toFixed(2), height: 40 }, ui.rpmSvg));
      }
      const xr = 1000 * d.rpmRedline / max;
      svg('rect', { class: 'rz', x: xr.toFixed(1), y: 44, width: (1000 - xr).toFixed(1), height: 3 }, ui.rpmSvg);
      // Escala em HTML (o SVG é esticado na largura e deformaria o texto)
      for (let v = 0; v <= max; v += 1000) {
        const t = el('span', v >= d.rpmRedline ? 'red' : '');
        t.style.left = (100 * v / max) + '%';
        t.textContent = String(v / 1000);
        ui.rpmScale.appendChild(t);
      }
    },
    paint(sh) {
      const n = sh.rpm === null ? 0 : Math.round(clamp(sh.rpm / rpmTop(), 0, 1) * this.segments);
      if (n === this.lit) return;
      this.lit = n;
      for (let i = 0; i < this.segments; i++) this.segs[i].classList.toggle('on', i < n);
    },
    render(c) {
      big(ui.rpmNum, c.rpm == null ? '--' : String(Math.round(c.rpm)));
      ui.rpm.dataset.state = c.redline ? 'redline' : '';
    },
  };

  /* ================================================================ Faixa de arco esmaecida */
  /**
   * Faixa de arco de cor única (definida no CSS pela classe), revelada até o valor por uma máscara
   * (traço com stroke-dashoffset) que também esmaece de fora (forte) para dentro (fraco).
   * Com o.ramp, a cor vai de fraca no início da escala a forte no fim.
   * Atualizar o valor mexe só num atributo da máscara.
   */
  function heatArc(parent, defs, id, o) {
    const g = svg('g', { mask: `url(#${id}m)`, class: o.cls || '' }, parent);
    const n = o.ramp ? 48 : 1;
    for (let i = 0; i < n; i++) {
      const a0 = o.start + o.sweep * i / n;
      const a1 = o.start + o.sweep * Math.min(1, (i + 1.6) / n); // leve sobreposição: sem frestas
      const seg = svg('path', { class: 'heat-seg', d: o.arc(o.r, a0, a1), 'stroke-width': o.w }, g);
      // Cor opaca misturada ao fundo da faixa (não soma nas emendas como a transparência)
      if (o.ramp) seg.style.setProperty('--k', (100 * (o.ramp + (1 - o.ramp) * ((i + 0.5) / n) ** 1.3)).toFixed(1) + '%');
    }
    const cx = o.cx == null ? 100 : o.cx;
    const cy = o.cy == null ? 100 : o.cy;
    const fade = svg('radialGradient', { id: id + 'r', gradientUnits: 'userSpaceOnUse', cx, cy, r: o.r + o.w / 2 }, defs);
    const inner = (o.r - o.w / 2) / (o.r + o.w / 2);
    svg('stop', { offset: inner.toFixed(3), 'stop-color': '#fff', 'stop-opacity': o.innerOpacity == null ? '.28' : String(o.innerOpacity) }, fade);
    svg('stop', { offset: '1', 'stop-color': '#fff', 'stop-opacity': '1' }, fade);
    const mask = svg('mask', { id: id + 'm', maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: o.box ? o.box[0] : 200, height: o.box ? o.box[1] : 200 }, defs);
    const reveal = svg('path', {
      d: o.arc(o.r, o.start, o.start + o.sweep), fill: 'none', stroke: `url(#${id}r)`, 'stroke-width': o.w,
      pathLength: 1000, 'stroke-dasharray': '1000 1000', 'stroke-dashoffset': 1000,
    }, mask);
    return { el: g, set(frac) { reveal.setAttribute('stroke-dashoffset', (1000 * (1 - clamp(frac, 0, 1))).toFixed(1)); } };
  }

  /** Arco em qualquer centro. Ângulos em graus, 0 = 3 h, sentido horário; a1 < a0 = anti-horário. */
  function arcD(cx, cy, r, a0, a1) {
    const p = (a) => [cx + r * Math.cos(a * Math.PI / 180), cy + r * Math.sin(a * Math.PI / 180)];
    const [x0, y0] = p(a0);
    const [x1, y1] = p(a1);
    return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${Math.abs(a1 - a0) > 180 ? 1 : 0} ${a1 > a0 ? 1 : 0} ${x1.toFixed(2)} ${y1.toFixed(2)}`;
  }
  const polar = (cx, cy, r, a) => [cx + r * Math.cos(a * Math.PI / 180), cy + r * Math.sin(a * Math.PI / 180)];
  /** Escala com marcas e números ao longo de um arco (classes iguais às da Cápsula). */
  function arcScale(parent, o) {
    for (let v = o.min; v <= o.max + 1e-9; v += o.minor) {
      const major = Math.abs((v - o.min) / o.major - Math.round((v - o.min) / o.major)) < 1e-6;
      const a = o.start + o.sweep * (v - o.min) / (o.max - o.min);
      const red = o.red != null && v >= o.red;
      const [x0, y0] = polar(o.cx, o.cy, o.r, a);
      const [x1, y1] = polar(o.cx, o.cy, o.r - (major ? o.tick : o.tick * 0.5), a);
      svg('line', { class: 'cap-tick' + (major ? ' major' : '') + (red ? ' red' : ''), x1: x0, y1: y0, x2: x1, y2: y1 }, parent);
      if (major && o.labelR) {
        const [lx, ly] = polar(o.cx, o.cy, o.labelR, a);
        const t = svg('text', { class: (o.labelClass || 'cap-label') + (red ? ' red' : ''), x: lx.toFixed(1), y: ly.toFixed(1) }, parent);
        t.textContent = String(Math.round(v / o.div));
      }
    }
  }

  /* ================================================================ Tema: Cápsula */
  // Mostrador de arco preenchido. Ângulos em graus, 0 = 3 h, sentido horário; sweep negativo = anti-horário.
  function arcGauge(hostEl, o) {
    hostEl.innerHTML = '';
    const id = 'g' + (++uid);
    const root = svg('svg', { viewBox: '0 0 200 200', role: 'img', 'aria-label': o.aria }, hostEl);
    const defs = svg('defs', {}, root);
    const pt = (r, a) => { const rad = a * Math.PI / 180; return [100 + r * Math.cos(rad), 100 + r * Math.sin(rad)]; };
    const arc = (r, a0, a1) => {
      const [x0, y0] = pt(r, a0);
      const [x1, y1] = pt(r, a1);
      return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${Math.abs(a1 - a0) > 180 ? 1 : 0} ${a1 > a0 ? 1 : 0} ${x1.toFixed(2)} ${y1.toFixed(2)}`;
    };
    const ang = (v) => o.start + o.sweep * (clamp(v, o.min, o.max) - o.min) / (o.max - o.min);
    const end = o.start + o.sweep;
    const R = 80;
    svg('path', { class: 'cap-track', d: arc(R, o.start, end) }, root);
    // Faixa até o valor na cor escolhida (verde ou vermelho): fraca no início da escala, forte no fim
    const fill = heatArc(root, defs, id, { arc, r: R, w: 22, start: o.start, sweep: o.sweep, cls: 'cap-fill', innerOpacity: 0.12, ramp: 0.18 });
    svg('path', { class: 'cap-rim', d: arc(99, o.start, end) }, root);
    for (let v = o.min; v <= o.max + 1e-9; v += o.minor) {
      const major = Math.abs((v - o.min) / o.major - Math.round((v - o.min) / o.major)) < 1e-6;
      const a = ang(v);
      const [x0, y0] = pt(99, a);
      const [x1, y1] = pt(major ? 92 : 95.5, a);
      svg('line', { class: 'cap-tick' + (major ? ' major' : '') + (o.red !== null && v >= o.red ? ' red' : ''), x1: x0, y1: y0, x2: x1, y2: y1 }, root);
      if (major) {
        const [lx, ly] = pt(R, a);
        const t = svg('text', { class: 'cap-label' + (o.red !== null && v >= o.red ? ' red' : ''), x: lx.toFixed(1), y: ly.toFixed(1) }, root);
        t.textContent = String(Math.round(v / o.labelDiv));
      }
    }
    // Traço claro no valor atual, de dentro da faixa até o aro
    const needle = svg('line', { class: 'cap-needle', x1: 100 + R - 12, y1: 100, x2: 100 + 99, y2: 100 }, root);
    const main = svg('text', { class: 'cap-main', x: 100, y: 100 }, root);
    svg('line', { class: 'cap-underline', x1: 58, y1: 124, x2: 142, y2: 124 }, root);
    const sub = svg('text', { class: 'cap-sub', x: 100, y: 140 }, root);
    return {
      set(v) {
        fill.set(v === null ? 0 : (clamp(v, o.min, o.max) - o.min) / (o.max - o.min));
        needle.classList.toggle('off', v === null);
        if (v !== null) needle.setAttribute('transform', `rotate(${ang(v).toFixed(2)} 100 100)`);
      },
      text(m, s, hint) {
        if (main.textContent !== m) main.textContent = m;
        main.classList.toggle('empty', isEmpty(m));
        if (sub.textContent !== s) sub.textContent = s;
        sub.classList.toggle('hint', !!hint);
      },
    };
  }

  const capsule = {
    markup() {
      return `
        <div class="cap-g cap-speed" data-ui="speedHost"></div>
        <div class="cap-box">
          <svg class="cap-outline" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M8 1.5 H92 L98.5 22 V78 L92 98.5 H8 L1.5 78 V22 Z" vector-effect="non-scaling-stroke"/></svg>
          <div class="cap-lights" data-ui="lights"></div>
          <div class="cap-bars">${ecoLeaf()}${bar('fuelBar', 'fuel', ['E', 'F'])}<span class="cap-sep"></span>${bar('tempBar', 'temp', ['C', 'H'])}</div>
          <div class="cap-cells">${fields(6)}</div>
          <div class="cap-trip"><span>Viagem <b data-ui="tripKm">--</b> km</span><span>Tempo <b data-ui="tripTime">--</b></span><span>Total <b data-ui="totalKm">--</b> km</span></div>
        </div>
        <div class="cap-g cap-rpm" data-ui="rpmHost"></div>
        ${foot({ tint: true })}`;
    },
    build() {
      const d = dashCfg();
      this.sg = arcGauge(ui.speedHost, { aria: 'Velocímetro', min: 0, max: speedTop(), major: 20, minor: 10, labelDiv: 1, red: null, start: 60, sweep: 240 });
      this.rg = arcGauge(ui.rpmHost, { aria: 'Conta-giros', min: 0, max: rpmTop(), major: 1000, minor: 500, labelDiv: 1000, red: d.rpmRedline, start: 120, sweep: -240 });
    },
    paint(sh) { this.sg.set(sh.speed); this.rg.set(sh.rpm); },
    render(c) {
      this.sg.text(num(c.speed), 'KM/H');
      this.rg.text(c.rpm == null ? '--' : String(Math.round(c.rpm)), c.gear ? 'RPM · ' + c.gear : 'RPM');
    },
  };

  /* ================================================================ Tema: HUD */
  // Geometria em pixels do espaço disponível; refeita a cada redimensionamento.
  function polyLength(p) {
    let L = 0;
    const seg = [];
    for (let i = 1; i < p.length; i++) { const l = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); seg.push(l); L += l; }
    return { L, seg };
  }
  function polyAt(p, len, t, cx, cy) {
    let d = clamp(t, 0, 1) * len.L;
    for (let i = 0; i < len.seg.length; i++) {
      if (d <= len.seg[i] || i === len.seg.length - 1) {
        const k = len.seg[i] ? clamp(d / len.seg[i], 0, 1) : 0;
        const [ax, ay] = p[i];
        const [bx, by] = p[i + 1];
        const x = ax + (bx - ax) * k;
        const y = ay + (by - ay) * k;
        let nx = -(by - ay) / len.seg[i];
        let ny = (bx - ax) / len.seg[i];
        if ((cx - x) * nx + (cy - y) * ny < 0) { nx = -nx; ny = -ny; }
        return { x, y, nx, ny, i };
      }
      d -= len.seg[i];
    }
    return { x: p[0][0], y: p[0][1], nx: 0, ny: 0, i: 0 };
  }
  function polyPart(p, len, t, cx, cy) {
    const q = polyAt(p, len, t, cx, cy);
    const pts = p.slice(0, q.i + 1).concat([[q.x, q.y]]);
    return 'M ' + pts.map((a) => a[0].toFixed(1) + ' ' + a[1].toFixed(1)).join(' L ');
  }
  const pathOf = (pts, close) => 'M ' + pts.map((a) => a[0].toFixed(1) + ' ' + a[1].toFixed(1)).join(' L ') + (close ? ' Z' : '');

  const hud = {
    lightSlot: (id) => (['engine', 'battery', 'oil', 'temp', 'alert'].includes(id) ? 'lightsL' : 'lightsR'),
    markup() {
      return `
        <div class="hud-stage" data-ui="stage">
          <svg class="hud-road" data-ui="road" aria-hidden="true"></svg>
          <svg class="hud-frame" data-ui="frame" aria-hidden="true"></svg>
          <div class="hud-tab-top" data-ui="tabTop"><span><small>Viagem</small><b data-ui="tripKm">--</b><em>km</em></span>
            <span><small>Total</small><b data-ui="totalKm">--</b><em>km</em></span><span><small>Tempo</small><b data-ui="tripTime">--</b></span></div>
          <div class="hud-num" data-ui="rpmBox"><b data-ui="rpmNum">--</b><i></i><small>×1000 rpm</small></div>
          <div class="hud-num" data-ui="speedBox"><b data-ui="speedNum">--</b><i></i><small>km/h</small></div>
          <div class="hud-fields" data-ui="fieldsL">${fields(3)}</div>
          <div class="hud-fields hud-fields-r" data-ui="fieldsR">${fields(3)}</div>
          <div class="hud-lights" data-ui="lightsL"></div>
          <div class="hud-lights hud-lights-r" data-ui="lightsR"></div>
          <div class="hud-tab-bot" data-ui="tabBot">${bar('tempBar', 'temp', ['', ''])}
            <div class="hud-gear" data-ui="gear"><b data-ui="gearNum">–</b><small data-ui="gearSub"></small></div>
            ${bar('fuelBar', 'fuel', ['', ''], true)}${ecoLeaf()}</div>
        </div>
        ${foot({})}`;
    },
    build() {
      this.ro = new ResizeObserver(() => this.layout());
      this.ro.observe(ui.stage);
      this.layout();
    },
    destroy() { if (this.ro) this.ro.disconnect(); },
    layout() {
      const W = ui.stage.clientWidth;
      const H = ui.stage.clientHeight;
      if (W < 40 || H < 40) return;
      const tall = H > W * 1.1;
      const m = Math.max(4, Math.min(W, H) * 0.02);
      const c = W * (tall ? 0.09 : 0.11);
      const x0 = m, x1 = W - m, y0 = m, y1 = H - m, ym = H / 2;
      const tw = W * (tall ? 0.36 : 0.2), th = H * (tall ? 0.07 : 0.115);
      const bw = W * (tall ? 0.42 : 0.3), bh = H * (tall ? 0.085 : 0.135);
      const cx = W / 2, cy = H / 2;
      const fs = clamp(Math.min(W, H) * 0.045, 9, 22);
      const g = { W, H, m, c, x0, x1, y0, y1, ym, tw, th, bw, bh, cx, cy, tall };
      this.g = g;
      const f = ui.frame;
      f.setAttribute('viewBox', `0 0 ${W} ${H}`);
      f.setAttribute('width', W);
      f.setAttribute('height', H);
      f.innerHTML = '';
      // Moldura, abas e entalhe da marcha
      svg('path', { class: 'hud-line', d: pathOf([[x0 + c, y0], [x1 - c, y0], [x1, ym], [x1 - c, y1], [x0 + c, y1], [x0, ym]], true) }, f);
      svg('path', { class: 'hud-line', d: pathOf([[cx - tw, y0], [cx - tw + th * 0.9, y0 + th], [cx + tw - th * 0.9, y0 + th], [cx + tw, y0]]) }, f);
      svg('path', { class: 'hud-line', d: pathOf([[cx - bw, y1], [cx - bw + bh * 0.9, y1 - bh], [cx + bw - bh * 0.9, y1 - bh], [cx + bw, y1]]) }, f);
      const gw = Math.min(W, H) * 0.08;
      svg('path', { class: 'hud-line thin', d: pathOf([[cx - gw, y1 - bh], [cx - gw + 8, y1 - bh - 9], [cx + gw - 8, y1 - bh - 9], [cx + gw, y1 - bh]]) }, f);
      // Escalas na borda: RPM à esquerda, velocidade à direita, crescendo de baixo para cima
      const dx = W * (tall ? 0.05 : 0.07);
      const leftPoly = [[x0 + c + dx, y1], [x0 + c, y1], [x0, ym], [x0 + c, y0]];
      const rightPoly = [[x1 - c - dx, y1], [x1 - c, y1], [x1, ym], [x1 - c, y0]];
      const d = dashCfg();
      this.scales = {
        rpm: this.scale(f, leftPoly, { max: rpmTop(), major: 1000, minor: 500, div: 1000, red: d.rpmRedline }, fs),
        speed: this.scale(f, rightPoly, { max: speedTop(), major: speedTop() % 40 ? 20 : 40, minor: 10, div: 1, red: null }, fs),
      };
      // Posição dos blocos de texto
      const box = (e, left, top, width, height) => {
        e.style.left = left + 'px';
        e.style.top = top + 'px';
        e.style.width = width + 'px';
        if (height !== undefined) e.style.height = height + 'px';
      };
      const sideW = tall ? W * 0.34 : W * 0.23;
      const sideL = tall ? W * 0.14 : W * 0.1;
      // Em pé, os cantos são estreitos: as luzes vão numa linha logo abaixo da aba de cima
      const litH = tall ? clamp(Math.min(W, H) * 0.038, 12, 26) + 8 : 0;
      box(ui.rpmBox, sideL, tall ? y0 + th + litH + H * 0.02 : H * 0.2, sideW);
      box(ui.speedBox, W - sideL - sideW, tall ? y0 + th + litH + H * 0.02 : H * 0.2, sideW);
      box(ui.fieldsL, sideL, tall ? H * 0.27 : H * 0.54, sideW);
      box(ui.fieldsR, W - sideL - sideW, tall ? H * 0.27 : H * 0.54, sideW);
      box(ui.tabTop, cx - tw + th * 0.9, y0, 2 * (tw - th * 0.9), th);
      box(ui.tabBot, cx - bw + bh * 0.9, y1 - bh, 2 * (bw - bh * 0.9), bh);
      // As luzes ficam sempre à vista (apagadas em cinza): afastadas do canto, onde ficam os números das escalas
      const lm = fs * 2.6;
      if (tall) {
        box(ui.lightsL, sideL, y0 + th + 4, cx - sideL - 4);
        box(ui.lightsR, cx + 4, y0 + th + 4, cx - sideL - 4);
      } else {
        box(ui.lightsL, x0 + c + 6 + lm, y0 + 6, Math.max(40, cx - tw - x0 - c - 12 - lm));
        box(ui.lightsR, cx + tw + 6, y0 + 6, Math.max(40, x1 - c - cx - tw - 12 - lm));
      }
      this.road(g);
      this.paint(shown);
      this.render(ctxNow());
    },
    scale(f, poly, o, fs) {
      const g = this.g;
      const len = polyLength(poly);
      for (let v = 0; v <= o.max + 1e-9; v += o.minor) {
        const major = v % o.major === 0;
        const red = o.red !== null && v >= o.red;
        const p = polyAt(poly, len, v / o.max, g.cx, g.cy);
        const a = 5;
        const b = a + (major ? fs * 0.75 : fs * 0.4);
        svg('line', { class: 'hud-tick' + (major ? ' major' : '') + (red ? ' red' : ''), x1: p.x + p.nx * a, y1: p.y + p.ny * a, x2: p.x + p.nx * b, y2: p.y + p.ny * b }, f);
        if (major) {
          const t = svg('text', { class: 'hud-label' + (red ? ' red' : ''), x: (p.x + p.nx * (b + fs * 0.95)).toFixed(1), y: (p.y + p.ny * (b + fs * 0.95)).toFixed(1), 'font-size': fs.toFixed(1) }, f);
          t.textContent = String(v / o.div);
        }
      }
      const lit = svg('path', { class: 'hud-lit' }, f);
      return { poly, len, max: o.max, red: o.red, lit };
    },
    road(g) {
      const r = ui.road;
      r.setAttribute('viewBox', `0 0 ${g.W} ${g.H}`);
      r.setAttribute('width', g.W);
      r.setAttribute('height', g.H);
      r.innerHTML = '';
      const vpY = g.H * (g.tall ? 0.5 : 0.3);
      const base = g.y1 - g.bh;
      const half = g.bw * 0.58;
      const ringBase = g.tall ? g.W * 0.9 : g.H;
      [0.17, 0.28, 0.4].forEach((k) => svg('circle', { class: 'hud-ring', cx: g.cx, cy: vpY, r: ringBase * k }, r));
      svg('line', { class: 'hud-edge', x1: g.cx - g.W * 0.012, y1: vpY, x2: g.cx - half, y2: base }, r);
      svg('line', { class: 'hud-edge', x1: g.cx + g.W * 0.012, y1: vpY, x2: g.cx + half, y2: base }, r);
      svg('line', { class: 'hud-lane', x1: g.cx - g.W * 0.004, y1: vpY + g.H * 0.03, x2: g.cx - half * 0.36, y2: base }, r);
      svg('line', { class: 'hud-lane', x1: g.cx + g.W * 0.004, y1: vpY + g.H * 0.03, x2: g.cx + half * 0.36, y2: base }, r);
      const w = Math.min(g.W, g.H) * 0.09;
      const h = w * 0.62;
      const ccx = g.cx;
      const ccy = base - h * 1.15;
      svg('ellipse', { class: 'hud-glow', cx: ccx, cy: ccy + h * 0.55, rx: w * 1.1, ry: h * 0.35 }, r);
      this.chevron = svg('path', { class: 'hud-car', d: pathOf([[ccx, ccy - h], [ccx + w, ccy + h * 0.45], [ccx, ccy + h * 0.1], [ccx - w, ccy + h * 0.45]], true) }, r);
    },
    paint(sh) {
      if (!this.scales) return;
      const g = this.g;
      for (const key of ['rpm', 'speed']) {
        const s = this.scales[key];
        const v = sh[key];
        if (v === null) { s.lit.setAttribute('d', ''); continue; }
        s.lit.setAttribute('d', polyPart(s.poly, s.len, clamp(v / s.max, 0.0001, 1), g.cx, g.cy));
        s.lit.classList.toggle('hot', s.red !== null && v >= s.red);
      }
    },
    render(c) {
      if (!ui.rpmNum) return;
      big(ui.rpmNum, c.rpm == null ? '--' : num(c.rpm / 1000, 1));
      big(ui.speedNum, num(c.speed));
      // Estrada anda na velocidade real; para com o carro parado
      const moving = c.speed != null && c.speed >= 1 && !reduceMotion;
      ui.road.classList.toggle('moving', moving);
      if (moving) ui.road.style.setProperty('--road-dur', clamp(14 / c.speed, 0.12, 2.5).toFixed(2) + 's');
      if (this.chevron) this.chevron.dataset.state = c.critical ? 'bad' : '';
    },
  };

  /* ================================================================ Tema: Pista */
  // Conta-giros em setores (cada 250 rpm), marcha no miolo, luzes de troca e células com barra.
  const sport = {
    markup() {
      return `
        <div class="sp-tach" data-ui="tachHost"></div>
        <div class="sp-side">
          <div class="sp-top">
            <div class="sp-rpm"><b data-ui="rpmNum">--</b><small>rpm</small></div>
            <div class="sp-shift" data-ui="shift" aria-hidden="true"></div>
            <div class="sp-speed"><b data-ui="speedNum">--</b><small>km/h</small></div>
          </div>
          <div class="sp-lights" data-ui="lights"></div>
          <div class="sp-cells">${fields(6)}</div>
          <div class="sp-bars">${ecoLeaf()}${bar('fuelBar', 'fuel', ['E', 'F'])}${bar('tempBar', 'temp', ['C', 'H'])}</div>
          <div class="sp-trip"><span class="in-trip">Viagem <b data-ui="tripKm">--</b><em>km</em></span><span class="in-trip">Tempo <b data-ui="tripTime">--</b></span></div>
        </div>
        ${foot({})}`;
    },
    build() {
      const d = dashCfg();
      const max = rpmTop();
      const host = ui.tachHost;
      host.innerHTML = '';
      const root = svg('svg', { viewBox: '0 0 200 200', role: 'img', 'aria-label': 'Conta-giros' }, host);
      const start = 135;
      const sweep = 270;
      const step = 250;
      const n = Math.round(max / step);
      this.wedges = [];
      for (let i = 0; i < n; i++) {
        const a0 = start + sweep * i / n + 0.6;
        const a1 = start + sweep * (i + 1) / n - 0.6;
        const [ox0, oy0] = polar(100, 100, 95, a0);
        const [ox1, oy1] = polar(100, 100, 95, a1);
        const [ix1, iy1] = polar(100, 100, 58, a1);
        const [ix0, iy0] = polar(100, 100, 58, a0);
        const rpmAt = (i + 1) * step;
        const cls = rpmAt > d.rpmRedline ? 'sp-w red' : rpmAt > d.rpmRedline - 1500 ? 'sp-w warm' : 'sp-w';
        this.wedges.push(svg('path', {
          class: cls,
          d: `M ${ox0.toFixed(2)} ${oy0.toFixed(2)} A 95 95 0 0 1 ${ox1.toFixed(2)} ${oy1.toFixed(2)} L ${ix1.toFixed(2)} ${iy1.toFixed(2)} A 58 58 0 0 0 ${ix0.toFixed(2)} ${iy0.toFixed(2)} Z`,
        }, root));
      }
      arcScale(root, { cx: 100, cy: 100, r: 99.5, min: 0, max, major: 1000, minor: 500, tick: 7, labelR: 76, div: 1000, red: d.rpmRedline, start, sweep, labelClass: 'sp-label' });
      svg('circle', { class: 'sp-hub', cx: 100, cy: 100, r: 50 }, root);
      this.gear = svg('text', { class: 'sp-gear', x: 100, y: 98 }, root);
      this.gearSub = svg('text', { class: 'sp-gear-sub', x: 100, y: 134 }, root);
      this.lit = -1;
      // Luzes de troca: 10 pontos de (faixa vermelha − 2.500) até a faixa vermelha
      ui.shift.innerHTML = '';
      this.dots = [];
      for (let i = 0; i < 10; i++) this.dots.push(ui.shift.appendChild(el('i', i < 4 ? 'g' : i < 7 ? 'y' : 'r')));
    },
    paint(sh) {
      const n = sh.rpm === null ? 0 : Math.round(clamp(sh.rpm / rpmTop(), 0, 1) * this.wedges.length);
      if (n === this.lit) return;
      this.lit = n;
      this.wedges.forEach((w, i) => w.classList.toggle('on', i < n));
    },
    render(c) {
      big(ui.rpmNum, c.rpm == null ? '--' : num(c.rpm));
      big(ui.speedNum, num(c.speed));
      const g = c.gear || '–';
      if (this.gear.textContent !== g) this.gear.textContent = g;
      this.gearSub.textContent = 'câmbio';
      const red = dashCfg().rpmRedline;
      const from = red - 2500;
      const lit = c.rpm == null ? 0 : clamp(Math.floor((c.rpm - from) / 250) + 1, 0, 10);
      ui.shift.dataset.state = c.redline ? 'redline' : '';
      this.dots.forEach((d, i) => d.classList.toggle('on', c.redline || i < lit));
    },
  };

  /* ================================================================ Tema: Clássico */
  // Dois mostradores redondos: aro metálico, marcas densas, ponteiro curto junto à borda, número fino no
  // miolo com a legenda num colchete, arco de progresso à esquerda e faixa vermelha em degradê.
  function needleGauge(hostEl, o) {
    hostEl.innerHTML = '';
    const id = 'n' + (++uid);
    const root = svg('svg', { viewBox: '0 0 200 200', role: 'img', 'aria-label': o.aria }, hostEl);
    const defs = svg('defs', {}, root);
    const metal = svg('linearGradient', { id: id + 'm', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    svg('stop', { offset: '0', class: 'cl2-metal-a' }, metal);
    svg('stop', { offset: '.5', class: 'cl2-metal-b' }, metal);
    svg('stop', { offset: '1', class: 'cl2-metal-c' }, metal);
    const red = svg('radialGradient', { id: id + 'r', gradientUnits: 'userSpaceOnUse', cx: 100, cy: 100, r: 92 }, defs);
    svg('stop', { offset: '.6', class: 'cl2-red-a' }, red);
    svg('stop', { offset: '1', class: 'cl2-red-b' }, red);
    // Arcos de moldura por fora
    svg('path', { class: 'cl2-frame', d: arcD(100, 100, 106, 200, 250) }, root);
    svg('path', { class: 'cl2-frame', d: arcD(100, 100, 106, 110, 160) }, root);
    svg('path', { class: 'cl2-frame', d: arcD(100, 100, 106, 290, 340) }, root);
    svg('path', { class: 'cl2-frame', d: arcD(100, 100, 106, 20, 70) }, root);
    svg('circle', { class: 'cl2-face', cx: 100, cy: 100, r: 96 }, root);
    svg('circle', { class: 'cl2-ring', cx: 100, cy: 100, r: 96, stroke: `url(#${id}m)` }, root);
    const start = 135;
    const sweep = 270;
    const ang = (v) => start + sweep * (clamp(v, o.min, o.max) - o.min) / (o.max - o.min);
    if (o.red != null) {
      const a0 = ang(o.red);
      const a1 = start + sweep;
      const [ox0, oy0] = polar(100, 100, 92, a0);
      const [ox1, oy1] = polar(100, 100, 92, a1);
      const [ix1, iy1] = polar(100, 100, 50, a1);
      const [ix0, iy0] = polar(100, 100, 50, a0);
      svg('path', { class: 'cl2-red', fill: `url(#${id}r)`, d: `M ${ox0} ${oy0} A 92 92 0 0 1 ${ox1} ${oy1} L ${ix1} ${iy1} A 50 50 0 0 0 ${ix0} ${iy0} Z` }, root);
    }
    arcScale(root, { cx: 100, cy: 100, r: 92, min: o.min, max: o.max, major: o.major, minor: o.minor, tick: 8, labelR: o.max / o.div >= 100 ? 70 : 72, div: o.div, red: o.red, start, sweep, labelClass: o.max / o.div >= 100 ? 'cl2-label wide' : 'cl2-label' });
    svg('circle', { class: 'cl2-inner', cx: 100, cy: 100, r: 48 }, root);
    // Progresso à esquerda do círculo interno: de baixo para cima
    const ps = 125;
    const pw = 120;
    svg('path', { class: 'cl2-prog-track', d: arcD(100, 100, 44, ps, ps + pw) }, root);
    const prog = svg('path', { class: 'cl2-prog', d: arcD(100, 100, 44, ps, ps + pw), pathLength: 1000, 'stroke-dasharray': '1000 1000', 'stroke-dashoffset': 1000 }, root);
    const main = svg('text', { class: 'cl2-main', x: 100, y: 96 }, root);
    const subLabel = svg('text', { class: 'cl2-sub', x: 100, y: 133 }, root);
    const subValue = svg('text', { class: 'cl2-subval', x: 100, y: 146 }, root);
    const unit = svg('text', { class: 'cl2-unit', x: 100, y: 178 }, root);
    unit.textContent = o.unit;
    const needle = svg('line', { class: 'cl2-needle', x1: 100 + 52, y1: 100, x2: 100 + 92, y2: 100 }, root);
    return {
      set(v) { needle.setAttribute('transform', `rotate(${ang(v == null ? o.min : v).toFixed(2)} 100 100)`); },
      progress(f) { prog.setAttribute('stroke-dashoffset', (1000 * (1 - clamp(f == null ? 0 : f, 0, 1))).toFixed(1)); },
      text(m, label, value, hint) {
        if (main.textContent !== m) main.textContent = m;
        main.classList.toggle('empty', isEmpty(m));
        subLabel.textContent = label;
        subValue.textContent = value;
        subValue.classList.toggle('hint', !!hint);
      },
    };
  }
  /** Barra curva dos lados da coluna central (tanque à esquerda, temperatura à direita), enche de baixo. */
  function curvedBar(hostEl, side, o) {
    hostEl.innerHTML = '';
    const root = svg('svg', { viewBox: '0 0 44 160', preserveAspectRatio: 'xMidYMid meet', 'aria-hidden': 'true' }, hostEl);
    const d = side === 'left' ? 'M 34 148 Q 8 80 34 12' : 'M 10 148 Q 36 80 10 12';
    svg('path', { class: 'cl2-cbar-edge', d: side === 'left' ? 'M 26 152 Q -4 80 26 8' : 'M 18 152 Q 48 80 18 8' }, root);
    svg('path', { class: 'cl2-cbar-track', d }, root);
    const fill = svg('path', { class: 'cl2-cbar-fill', d, pathLength: 1000, 'stroke-dasharray': '1000 1000', 'stroke-dashoffset': 1000 }, root);
    const top = svg('text', { class: 'cl2-cbar-end', x: side === 'left' ? 40 : 4, y: 8 }, root);
    top.textContent = o.top;
    const bot = svg('text', { class: 'cl2-cbar-end', x: side === 'left' ? 40 : 4, y: 156 }, root);
    bot.textContent = o.bottom;
    return {
      set(frac, st) {
        fill.setAttribute('stroke-dashoffset', (1000 * (1 - clamp(frac == null ? 0 : frac, 0, 1))).toFixed(1));
        fill.dataset.state = st || '';
      },
    };
  }
  const classic = {
    markup() {
      return `
        <div class="cl2-g" data-ui="rpmHost"></div>
        <div class="cl2-mid">
          <div class="cl2-lights" data-ui="lights"></div>
          <div class="cl2-body">
            <div class="cl2-side"><div class="cl2-cbar" data-ui="fuelArc"></div><div class="cl2-cinfo"><em>${icon('fuel')}</em><b data-ui="fuelPct">--</b></div></div>
            <div class="cl2-list">${fields(6)}</div>
            <div class="cl2-side cl2-side-r"><div class="cl2-cinfo"><em>${icon('temp')}</em><b data-ui="tempVal">--</b></div><div class="cl2-cbar" data-ui="tempArc"></div></div>
          </div>
          <div class="cl2-trip"><span><span data-ui="carTripLabel">Trip</span> <b data-ui="carTrip">--</b> km</span>${ecoLeaf()}<span>Total <b data-ui="totalKm">--</b> km</span></div>
        </div>
        <div class="cl2-g" data-ui="speedHost"></div>
        ${foot({})}`;
    },
    build() {
      const d = dashCfg();
      this.rg = needleGauge(ui.rpmHost, { aria: 'Conta-giros', min: 0, max: rpmTop(), major: 1000, minor: 100, div: 1000, red: d.rpmRedline, unit: '1/min × 1000 RPM' });
      const top = speedTop();
      this.sg = needleGauge(ui.speedHost, { aria: 'Velocímetro', min: 0, max: top, major: 20, minor: 5, div: 1, red: null, unit: 'km/h' });
      const t = thermal();
      this.fuel = curvedBar(ui.fuelArc, 'left', { top: '100', bottom: '0' });
      this.temp = curvedBar(ui.tempArc, 'right', { top: String(t ? t.criticalC + 10 : 120), bottom: '40' });
    },
    paint(sh) { this.rg.set(sh.rpm); this.sg.set(sh.speed); },
    render(c) {
      const d = (state && state.derived) || {};
      const tps = reading('throttle');
      this.rg.text(c.rpm == null ? '--' : num(c.rpm), 'acelerador', tps == null ? '--' : num(tps, 1) + ' %');
      this.rg.progress(tps == null ? null : tps / 100);
      const tf = tankFrac(d);
      this.sg.text(num(c.speed), c.gear ? 'câmbio' : 'tanque', c.gear ? c.gear : tf == null ? '--' : num(tf * 100) + ' %');
      this.sg.progress(tf);
      const cool = reading('coolant');
      const band = tempBand(cool)[0];
      this.fuel.set(tf, reserve(d) ? 'warn' : '');
      ui.fuelPct.textContent = tf == null ? '--' : num(tf * 100) + '%';
      this.temp.set(coolantFrac(cool), band === 'bad' || band === 'warn' ? band : '');
      ui.tempVal.textContent = cool == null ? '--' : num(cool) + '°C';
    },
  };

  /* ================================================================ Tema: Horizonte */
  // Arco largo de RPM em ciano com brilho e números dentro da faixa; faixa vermelha em escada pela borda;
  // velocidade grande no centro; réguas curvas de tanque e temperatura abraçando o arco; painéis dos lados.
  const horizon = {
    markup() {
      return `
        <div class="hz-lights" data-ui="lights"></div>
        <div class="hz-panel hz-left">${fields(3)}<div class="hz-foot"><small data-ui="carTripLabel">Trip</small> <b data-ui="carTrip">--</b> km <span class="hz-eco">${ecoLeaf()}</span></div></div>
        <div class="hz-arc"><div class="hz-svg" data-ui="arcHost"></div></div>
        <div class="hz-panel hz-right">${fields(3)}<div class="hz-foot"><b data-ui="totalKm">--</b> km</div></div>
        ${foot({})}`;
    },
    build() {
      const d = dashCfg();
      const host = ui.arcHost;
      host.innerHTML = '';
      const W = 400;
      const H = 236;
      const cx = 200;
      const cy = 218;
      const R = 150;
      const BW = 40;
      const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Conta-giros e velocímetro' }, host);
      const defs = svg('defs', {}, root);
      const start = 196;
      const sweep = 148;
      const id = 'hz' + (++uid);
      const arc = (r, a0, a1) => arcD(cx, cy, r, a0, a1);
      const top = rpmTop();
      const ang = (v) => start + sweep * clamp(v / top, 0, 1);
      // Faixa, brilho ciano até o valor e bordas finas
      svg('path', { class: 'hz-band', d: arc(R, start, start + sweep), 'stroke-width': BW }, root);
      this.fill = heatArc(root, defs, id, { arc, r: R, w: BW, start, sweep, cx, cy, box: [W, H], cls: 'hz-glow', innerOpacity: 0.35 });
      svg('path', { class: 'hz-edge', d: arc(R + BW / 2 + 1, start - 2, start + sweep + 2) }, root);
      svg('path', { class: 'hz-edge thin', d: arc(R - BW / 2 - 4, start - 6, start + sweep + 6) }, root);
      // Marcas na borda de fora e números dentro da faixa
      for (let v = 0; v <= top + 1e-9; v += 250) {
        const a = ang(v);
        const major = v % 1000 === 0;
        const [x0, y0] = polar(cx, cy, R + BW / 2 - 1, a);
        const [x1, y1] = polar(cx, cy, R + BW / 2 - (major ? 9 : 4), a);
        svg('line', { class: 'hz-tick' + (major ? ' major' : ''), x1: x0, y1: y0, x2: x1, y2: y1 }, root);
        if (major) {
          const [lx, ly] = polar(cx, cy, R - 3, a);
          const t = svg('text', { class: 'hz-label', x: lx.toFixed(1), y: ly.toFixed(1) }, root);
          t.textContent = String(v / 1000);
        }
      }
      // Faixa vermelha em escada pela borda de fora
      this.ladder = [];
      const steps = Math.max(4, Math.round((top - d.rpmRedline) / 125));
      for (let i = 0; i < steps; i++) {
        const v0 = d.rpmRedline + (top - d.rpmRedline) * i / steps;
        const v1 = d.rpmRedline + (top - d.rpmRedline) * (i + 0.8) / steps;
        this.ladder.push({ v: v0, el: svg('path', { class: 'hz-ladder', d: arc(R + BW / 2 + 8, ang(v0), ang(v1)) }, root) });
      }
      // Réguas curvas: tanque (esquerda, de baixo para cima) e temperatura (direita)
      const tape = (a0, a1, ends, cls) => {
        const r = R + BW / 2 + 22;
        svg('path', { class: 'hz-bracket', d: arc(r + 8, a0, a1) }, root);
        const segs = [];
        const n = 14;
        for (let i = 0; i < n; i++) {
          const b0 = a0 + (a1 - a0) * i / n;
          const b1 = a0 + (a1 - a0) * (i + 0.6) / n;
          segs.push(svg('path', { class: 'hz-tape ' + cls, d: arc(r, b0, b1) }, root));
        }
        const [ex, ey] = polar(cx, cy, r + 22, a0);
        const [fx, fy] = polar(cx, cy, r + 22, a1);
        svg('text', { class: 'hz-tape-end', x: ex.toFixed(1), y: ey.toFixed(1) }, root).textContent = ends[0];
        svg('text', { class: 'hz-tape-end', x: fx.toFixed(1), y: fy.toFixed(1) }, root).textContent = ends[1];
        return segs;
      };
      this.fuelTape = tape(186, 222, ['E', 'F'], 'fuel');
      this.tempTape = tape(354, 318, ['C', 'H'], 'temp');
      this.fuelTxt = svg('text', { class: 'hz-tape-val', x: 34, y: 228 }, root);
      this.tempTxt = svg('text', { class: 'hz-tape-val', x: 366, y: 228 }, root);
      // Centro: km/h, velocidade, linha, RPM
      svg('text', { class: 'hz-unit', x: cx, y: 112 }, root).textContent = 'km/h';
      this.main = svg('text', { class: 'hz-main', x: cx, y: 150 }, root);
      svg('line', { class: 'hz-div', x1: cx - 64, y1: 174, x2: cx + 64, y2: 174 }, root);
      this.rpm = svg('text', { class: 'hz-rpmnum', x: cx, y: 192 }, root);
      this.rpmSub = svg('text', { class: 'hz-unit', x: cx, y: 222 }, root);
      this.rpmSub.textContent = 'RPM';
      // Linha do "capô" embaixo
      svg('path', { class: 'hz-hood', d: `M -40 ${H} C 90 ${H} 120 ${H - 8} ${cx} ${H - 8} C 280 ${H - 8} 310 ${H} 440 ${H}` }, root);
    },
    paint(sh) {
      const f = sh.rpm == null ? 0 : sh.rpm / rpmTop();
      this.fill.set(f);
      this.ladder.forEach((s) => s.el.classList.toggle('on', sh.rpm != null && sh.rpm >= s.v));
    },
    render(c) {
      const m = num(c.speed);
      if (this.main.textContent !== m) this.main.textContent = m;
      this.main.classList.toggle('empty', isEmpty(m));
      this.rpm.textContent = c.rpm == null ? '--' : num(c.rpm);
      this.rpmSub.textContent = c.gear ? 'RPM · ' + c.gear : 'RPM';
      const d = (state && state.derived) || {};
      const tf = tankFrac(d);
      const nf = tf == null ? 0 : Math.round(clamp(tf, 0, 1) * this.fuelTape.length);
      this.fuelTape.forEach((s, i) => s.classList.toggle('on', i < nf));
      this.fuelTxt.textContent = tf == null ? '--' : num(tf * 100) + '%';
      this.fuelTxt.classList.toggle('warn', reserve(d));
      const cool = reading('coolant');
      const cf = coolantFrac(cool);
      const nt = cf == null ? 0 : Math.round(clamp(cf, 0, 1) * this.tempTape.length);
      const hot = ['bad', 'warn'].includes(tempBand(cool)[0]);
      this.tempTape.forEach((s, i) => { s.classList.toggle('on', i < nt); s.classList.toggle('hot', hot); });
      this.tempTxt.textContent = cool == null ? '--' : num(cool) + '°C';
    },
  };

  const THEMES = { minimal, capsule, hud, sport, classic, horizon };

  /* ================================================================ Tela Dinâmica */
  /*
   * Ocupa a tela toda (menos o rodapé com as abas), por cima de qualquer tema, com as cores dele:
   * câmbio (P/D/R) e velocidade · inclinômetro · força G | horizonte artificial dentro da bússola |
   * estado do ESP32 · ambiente (altitude e pressão) · curva. Embaixo, Zerar nível e Calibrar frente (só no app).
   */
  const DRIVE = ['P', 'D', 'R'];
  const PX_PER_DEG = 3.2;           // escada do horizonte: 20° = 64 unidades do raio de 138
  const IMU_ACTIONS = {
    LEVEL_PENDING: ['level', 'Zerando: fique parado…', 'info'],
    LEVEL_DONE: ['level', 'Nível zerado', 'ok'],
    LEVEL_FAILED: ['level', 'Não zerou: o carro andou', 'warn'],
    FORWARD_ARMED: ['forward', 'Arranque em linha reta até 20 km/h', 'info'],
    FORWARD_CAPTURING: ['forward', 'Calibrando a frente…', 'info'],
    FORWARD_DONE: ['forward', 'Frente calibrada', 'ok'],
  };
  const GEAR_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8zm8.4 4.6l1.8 1.4-2 3.4-2.1-.8a7.6 7.6 0 0 1-2.3 1.3L15.5 21h-4l-.3-2.5a7.6 7.6 0 0 1-2.3-1.3l-2.1.8-2-3.4 1.8-1.4a7.7 7.7 0 0 1 0-2.6L4.8 9.2l2-3.4 2.1.8a7.6 7.6 0 0 1 2.3-1.3L11.5 3h4l.3 2.3a7.6 7.6 0 0 1 2.3 1.3l2.1-.8 2 3.4-1.8 1.4a7.7 7.7 0 0 1 0 2.6z" fill="currentColor" fill-rule="evenodd"/></svg>';
  const TURN_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4 3.5v4.2h4.2" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  const dyn = {
    markup() {
      const row = (label, ui, peak) => `<div class="dyn-row"><span class="dyn-k">${label}</span><b class="dyn-v" data-ui="${ui}">--</b>` +
        (peak ? `<span class="dyn-peak"><small>pico</small><i data-ui="${peak}">--</i></span>` : '') + '</div>';
      return `
        <div class="dyn" data-ui="dyn">
          <div class="dyn-gear"><b data-ui="dynGear">--</b><span><b data-ui="dynSpeed">--</b> km/h</span></div>
          <div class="dyn-status" data-ui="dynStatus"></div>
          <section class="dyn-card dyn-incl"><h3>Inclinômetro</h3>${row('Lateral', 'dynRoll', 'dynRollMax')}${row('Frontal', 'dynPitch', 'dynPitchMax')}
            <p class="dyn-note" data-ui="dynInclNote"></p></section>
          <section class="dyn-card dyn-g"><h3>Força G</h3><div class="dyn-gbox"><div>${row('Lateral', 'dynLat')}${row('Long.', 'dynLong')}</div>
            <svg class="dyn-ball" data-ui="dynBall" viewBox="-50 -50 100 100" aria-hidden="true"></svg></div></section>
          <section class="dyn-card dyn-amb"><h3>Ambiente</h3>${row('Altitude', 'dynAlt')}${row('Pressão', 'dynHpa')}
            <p class="dyn-note" data-ui="dynAltNote"></p></section>
          <section class="dyn-card dyn-turn"><h3>Curva</h3>${row('Direção', 'dynDir')}${row('Giro', 'dynYaw')}</section>
          <div class="dyn-dial">
            <svg data-ui="dynDial" viewBox="-200 -200 400 400" role="img" aria-label="Horizonte artificial e bússola"></svg>
            <div class="dyn-head" data-ui="dynHead"><b data-ui="dynHeadTxt">--</b><small data-ui="dynHeadSrc"></small></div>
          </div>
          <button type="button" class="dyn-btn dyn-btn-l" id="dyn-level" data-ui="dynLevel">${GEAR_ICON}<span>Zerar nível</span></button>
          <button type="button" class="dyn-btn dyn-btn-r" id="dyn-forward" data-ui="dynForward">${TURN_ICON}<span>Calibrar frente</span></button>
          <p class="dyn-msg" data-ui="dynMsg" role="status"></p>
        </div>`;
    },
    /** Letras e números do anel sempre de pé: cada um gira de volta o que o anel girou ([h]°), com a mesma transição. */
    uprightLabels(h) {
      if (this.cardTop === h) return;
      this.cardTop = h;
      const r = `rotate(${h.toFixed(1)}deg)`;
      for (const t of this.cardLabels) t.style.transform = r;
    },
    build() {
      this.headShown = null;
      this.trail = [];
      const s = ui.dynDial;
      s.innerHTML = '';
      const defs = svg('defs', {}, s);
      const clip = svg('clipPath', { id: 'dyn-clip' }, defs);
      svg('circle', { cx: 0, cy: 0, r: 138 }, clip);
      const grad = svg('linearGradient', { id: 'dyn-ring', x1: 0, y1: 0, x2: 1, y2: 1 }, defs);
      svg('stop', { offset: '0', class: 'dyn-ring-a' }, grad);
      svg('stop', { offset: '1', class: 'dyn-ring-b' }, grad);

      // Bússola: faixa, marcas a cada 5°, números a cada 30° e pontos cardeais. O anel gira com o rumo e a seta fica
      // fixa em cima (a frente do carro); letras e números ficam sempre de pé, para ler com o carro andando.
      svg('circle', { class: 'dyn-band', cx: 0, cy: 0, r: 166, stroke: 'url(#dyn-ring)' }, s);
      svg('circle', { class: 'dyn-rim', cx: 0, cy: 0, r: 188, stroke: 'url(#dyn-ring)' }, s);
      svg('circle', { class: 'dyn-rim in', cx: 0, cy: 0, r: 144 }, s);
      this.card = svg('g', { class: 'dyn-compass' }, s);
      this.cardLabels = [];
      this.cardTop = null;
      const ring = this.card;
      const CARD = { 0: 'N', 45: 'NE', 90: 'L', 135: 'SE', 180: 'S', 225: 'SO', 270: 'O', 315: 'NO' };
      for (let a = 0; a < 360; a += 5) {
        const major = a % 30 === 0 || a % 90 === 0;
        const [x0, y0] = polar(0, 0, 186, a - 90);
        const [x1, y1] = polar(0, 0, a % 90 === 0 ? 170 : major ? 174 : a % 15 === 0 ? 178 : 181, a - 90);
        svg('line', { class: 'dyn-tick' + (major ? ' major' : ''), x1: x0.toFixed(1), y1: y0.toFixed(1), x2: x1.toFixed(1), y2: y1.toFixed(1) }, ring);
        const label = CARD[a] || (a % 30 === 0 ? String(a) : null);
        if (!label) continue;
        const [lx, ly] = polar(0, 0, CARD[a] ? (a % 90 ? 158 : 155) : 159, a - 90);
        const cls = !CARD[a] ? 'dyn-deg' : a % 90 ? 'dyn-card-pt mid' : a === 0 ? 'dyn-card-pt n' : 'dyn-card-pt';
        const t = svg('text', { class: cls + ' dyn-upright', x: lx.toFixed(1), y: ly.toFixed(1) }, ring);
        t.textContent = label;
        this.cardLabels.push(t);
      }
      this.uprightLabels(0);
      svg('path', { class: 'dyn-north', d: 'M 0 -199 L 9 -186 L -9 -186 Z' }, ring);
      // Rumo: arco do norte (que gira com o anel) até a seta, fixa em cima
      this.headArc = svg('path', { class: 'dyn-head-arc' }, ring);
      this.headPtr = svg('g', { class: 'dyn-head-ptr' }, s);
      svg('path', { d: 'M 0 -170 L 11 -194 L -11 -194 Z' }, this.headPtr);

      // Horizonte artificial: céu e chão, linha, escada de 5 em 5° (números de 10 em 10), recortados no círculo
      const inner = svg('g', { 'clip-path': 'url(#dyn-clip)' }, s);
      this.hz = svg('g', { class: 'dyn-hz' }, inner);
      svg('rect', { class: 'dyn-sky', x: -400, y: -800, width: 800, height: 800 }, this.hz);
      svg('rect', { class: 'dyn-ground', x: -400, y: 0, width: 800, height: 800 }, this.hz);
      svg('line', { class: 'dyn-hline', x1: -400, y1: 0, x2: 400, y2: 0 }, this.hz);
      for (let p = -25; p <= 25; p += 5) {
        if (p === 0) continue;
        const y = -p * PX_PER_DEG;
        const w = p % 10 === 0 ? 46 : 22;
        const cls = p > 0 ? 'up' : 'down';
        svg('line', { class: 'dyn-rung ' + cls, x1: -w, y1: y, x2: w, y2: y }, this.hz);
        if (p % 10) continue;
        const txt = (p > 0 ? '+' : '−') + Math.abs(p) + '°';
        svg('text', { class: 'dyn-rung-t ' + cls, x: -w - 8, y, 'text-anchor': 'end' }, this.hz).textContent = txt;
        svg('text', { class: 'dyn-rung-t ' + cls, x: w + 8, y, 'text-anchor': 'start' }, this.hz).textContent = txt;
      }
      // Escala de rolagem em cima, fixa, e o ponteiro que gira junto com o horizonte
      for (const a of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
        const [x0, y0] = polar(0, 0, 134, a - 90);
        const [x1, y1] = polar(0, 0, a % 30 === 0 ? 120 : 126, a - 90);
        svg('line', { class: 'dyn-roll-tick', x1: x0.toFixed(1), y1: y0.toFixed(1), x2: x1.toFixed(1), y2: y1.toFixed(1) }, s);
      }
      this.rollPtr = svg('g', { class: 'dyn-roll-ptr' }, s);
      svg('path', { d: 'M 0 -118 L 7 -106 L -7 -106 Z' }, this.rollPtr);
      // Referência do carro, fixa no meio
      svg('path', { class: 'dyn-ref', d: 'M -78 0 H -30 L -18 12 M 78 0 H 30 L 18 12' }, s);
      svg('circle', { class: 'dyn-ref-dot', cx: 0, cy: 0, r: 4 }, s);
      // Leituras com fundo próprio, legíveis por cima da escada
      svg('rect', { class: 'dyn-hz-pill', x: -84, y: -96, width: 168, height: 30, rx: 15 }, s);
      svg('rect', { class: 'dyn-hz-pill', x: -84, y: 92, width: 168, height: 30, rx: 15 }, s);
      this.pitchTxt = svg('text', { class: 'dyn-hz-t', x: 0, y: -81 }, s);
      this.rollTxt = svg('text', { class: 'dyn-hz-t roll', x: 0, y: 107 }, s);

      // Bola da força G: anéis de 0,25 e 0,5 g, cruz, rastro e o ponto
      const b = ui.dynBall;
      b.innerHTML = '';
      svg('circle', { class: 'dyn-ball-ring', cx: 0, cy: 0, r: 20 }, b);
      svg('circle', { class: 'dyn-ball-ring', cx: 0, cy: 0, r: 40 }, b);
      svg('line', { class: 'dyn-ball-ring', x1: -48, y1: 0, x2: 48, y2: 0 }, b);
      svg('line', { class: 'dyn-ball-ring', x1: 0, y1: -48, x2: 0, y2: 48 }, b);
      this.trailDots = [];
      for (let i = 0; i < 12; i++) this.trailDots.push(svg('circle', { class: 'dyn-ball-trail', r: 3, cx: 0, cy: 0, opacity: 0 }, b));
      this.ballDot = svg('circle', { class: 'dyn-ball-dot', r: 6, cx: 0, cy: 0 }, b);

      // Segurar para confirmar (hold.js, só no app): um toque sem querer não zera nem calibra.
      // "Cancelar" (calibração em andamento) vale com um toque.
      if (window.holdToConfirm) {
        const short = () => this.flash('Segure ' + Math.round(window.HOLD_MS / 1000) + ' segundos para confirmar');
        window.holdToConfirm(ui.dynLevel, () => this.act('level'), { onShort: short });
        window.holdToConfirm(ui.dynForward, () => this.act('forward'), {
          onShort: short, quick: () => ui.dynForward.getAttribute('aria-pressed') === 'true' });
      } else {
        ui.dynLevel.addEventListener('click', () => this.act('level'));
        ui.dynForward.addEventListener('click', () => this.act('forward'));
      }
    },
    act(kind) {
      if (!onImuAction) return;
      if (onImuAction(kind) === false) this.flash('Inicie a captura para calibrar o sensor');
    },
    flash(text) {
      this.flashText = text;
      this.flashUntil = Date.now() + 4000;
      this.render(state || {});
    },
    render(s) {
      const d = (s && s.derived) || {};
      const speed = reading('speed');
      const sensor = d.imuStage != null;
      const fmtDeg = (v, dec) => (v == null ? '--' : num(Math.abs(v) < 0.05 ? 0 : v, dec) + '°');

      // Câmbio e velocidade
      const g = d.driveState == null ? '--' : DRIVE[d.driveState] || '--';
      big(ui.dynGear, g);
      ui.dynGear.dataset.state = g === 'R' ? 'warn' : g === 'D' ? 'on' : '';
      ui.dynSpeed.textContent = num(speed);

      // Estado: ESP32, sensor de movimento e bússola
      const info = s.canInfo || null;
      const parts = [];
      if (s.canLink === 'connected') parts.push(['ok', 'ESP32 conectado']);
      else if (s.canLink === 'connecting') parts.push(['warn', 'ESP32 conectando…']);
      else if (s.canLink === 'lost') parts.push(['bad', 'ESP32 sem conexão']);
      else if (s.canConfigured === false) parts.push(['', 'Sem ESP32']);
      if (d.imuSource === 'celular') parts.push(['warn', 'Movimento pelo celular']);
      else if (info && info.lsm && info.lsm !== 'ok') parts.push(['warn', 'Movimento: ' + info.lsm]);
      else if (sensor && d.imuStage < 2) parts.push(['info', d.imuStage === 0 ? 'Calibrando: pare o carro' : 'Calibrando: arranque e freie']);
      if (d.compassPct != null && !d.compassReady) parts.push(['info', 'Bússola ' + d.compassPct + '%']);
      else if (info && info.mag === 'ausente' && d.headingSource == null) parts.push(['', 'Sem bússola']);
      const key = JSON.stringify(parts);
      if (this.statusKey !== key) {
        this.statusKey = key;
        ui.dynStatus.textContent = '';
        parts.forEach(([st, t]) => { const e = el('span', 'dyn-chip'); if (st) e.dataset.state = st; e.textContent = t; ui.dynStatus.appendChild(e); });
      }

      // Inclinômetro: lateral com o lado mais baixo (E/D) e frontal com sinal (+ subida)
      // Os números passam pelo steady (média de ~1 s e troca só a partir de 0,15° ou 0,015 g); os desenhos, não
      const roll = d.rollDeg;
      const rollTxt = steady('roll', roll, 1000, 0.15);
      const pitchTxt = steady('pitch', d.pitchDeg, 1000, 0.15);
      ui.dynRoll.textContent = rollTxt == null ? '--' : num(Math.abs(rollTxt), 1) + '°' + (Math.abs(rollTxt) < 0.5 ? '' : rollTxt > 0 ? ' D' : ' E');
      ui.dynPitch.textContent = pitchTxt == null ? '--' : (pitchTxt >= 0.05 ? '+' : '') + fmtDeg(pitchTxt, 1);
      ui.dynRollMax.textContent = d.maxRollDeg == null ? '--' : num(d.maxRollDeg, 1) + '°';
      ui.dynPitchMax.textContent = d.maxPitchDeg == null ? '--' : num(d.maxPitchDeg, 1) + '°';
      ui.dynInclNote.textContent = !sensor ? 'sem sensor de movimento' : d.pitchDeg == null ? 'calibrando o sensor'
        : d.slopePct == null ? '' : 'rua ' + signed(steady('slope', d.slopePct, 1000, 1), 0) + '%';

      // Força G
      const latTxt = steady('lat', d.lateralG, 600, 0.015);
      ui.dynLat.textContent = latTxt == null ? '--' : num(Math.abs(latTxt), 2) + ' g';
      ui.dynLong.textContent = signed(steady('long', d.accelG, 600, 0.015), 2) + (d.accelG == null ? '' : ' g');
      this.ball(d.lateralG, d.accelG);

      // Ambiente: altitude (≈ sem o acerto do GPS) com a tendência, e a pressão do BMP180
      const hpa = reading('cabinPressure');
      const arrow = d.altitudeTrend > 0 ? ' ↑' : d.altitudeTrend < 0 ? ' ↓' : '';
      ui.dynAlt.textContent = d.altitudeM == null ? '--' : (d.altitudeGps ? '' : '≈ ') + num(d.altitudeM) + ' m' + arrow;
      ui.dynHpa.textContent = hpa == null ? '--' : num(hpa) + ' hPa';
      const cabin = reading('cabinTemp');
      ui.dynAltNote.textContent = hpa == null ? 'sem sensor de pressão'
        : (d.altitudeGps ? 'acertada pelo GPS' : 'pela pressão') + (cabin == null ? '' : ' · interna ' + num(cabin) + ' °C');

      // Curva: lado pelo giro (andando) e o giro em °/s
      const yaw = steady('yaw', d.yawDps, 600, 0.3);
      const turning = yaw != null && Math.abs(yaw) >= 2 && speed != null && speed >= 3;
      ui.dynDir.textContent = yaw == null ? '--' : !turning ? 'Reta' : yaw > 0 ? '← Esquerda' : 'Direita →';
      ui.dynYaw.textContent = yaw == null ? '--' : num(Math.abs(yaw), 1) + '°/s';

      // Horizonte: gira ao contrário da rolagem e desce quando a frente sobe
      const pitch = d.pitchDeg == null ? 0 : clamp(d.pitchDeg, -40, 40);
      const rl = roll == null ? 0 : clamp(roll, -60, 60);
      this.hz.style.transform = `rotate(${(-rl).toFixed(2)}deg) translateY(${(pitch * PX_PER_DEG).toFixed(1)}px)`;
      this.rollPtr.style.transform = `rotate(${(-rl).toFixed(2)}deg)`;
      this.hz.classList.toggle('off', d.pitchDeg == null);
      this.pitchTxt.textContent = 'Inclinação ' + (pitchTxt == null ? '--' : (pitchTxt >= 0.05 ? '+' : '') + fmtDeg(pitchTxt, 1));
      this.rollTxt.textContent = 'Rolagem ' + (rollTxt == null ? '--' : (rollTxt >= 0.05 ? '+' : '') + fmtDeg(rollTxt, 1));

      // Rumo: sem pular de 359° para 0° (gira pelo caminho mais curto)
      const h = d.headingDeg;
      ui.dynHead.dataset.state = h == null ? 'off' : '';
      this.headPtr.classList.toggle('off', h == null);
      if (h != null) {
        this.headShown = this.headShown == null ? h : this.headShown + ((((h - this.headShown) % 360) + 540) % 360 - 180);
        this.card.style.transform = `rotate(${(-this.headShown).toFixed(1)}deg)`;
        const hh = ((h % 360) + 360) % 360;
        this.uprightLabels(this.headShown);
        this.headArc.setAttribute('d', hh < 0.5 || hh > 359.5 ? '' : hh <= 180 ? arcD(0, 0, 188, -90, hh - 90) : arcD(0, 0, 188, -90, hh - 450));
        ui.dynHeadTxt.textContent = cardinal(hh) + ' ' + num(hh) + '°';
        ui.dynHeadSrc.textContent = HEAD_SRC[d.headingSource] || 'GPS';
      } else {
        this.headArc.setAttribute('d', '');
        ui.dynHeadTxt.textContent = '--';
        ui.dynHeadSrc.textContent = 'sem rumo';
      }

      // Botões: só no app, com o sensor; Zerar nível só parado
      const act = d.imuAction && IMU_ACTIONS[d.imuAction];
      ui.dynLevel.hidden = ui.dynForward.hidden = !onImuAction;
      ui.dynLevel.disabled = !sensor || (speed != null && speed >= 1) || d.imuAction === 'LEVEL_PENDING';
      ui.dynForward.disabled = !sensor || d.imuStage === 0;
      ui.dynForward.setAttribute('aria-pressed', String(d.imuAction === 'FORWARD_ARMED' || d.imuAction === 'FORWARD_CAPTURING'));
      ui.dynForward.querySelector('span').textContent = d.imuAction === 'FORWARD_ARMED' || d.imuAction === 'FORWARD_CAPTURING' ? 'Cancelar' : 'Calibrar frente';
      const flash = this.flashUntil > Date.now() ? this.flashText : null;
      ui.dynMsg.textContent = flash || (act ? act[1] : '');
      if (act && !flash) ui.dynMsg.dataset.state = act[2]; else delete ui.dynMsg.dataset.state;
    },
    ball(lat, lon) {
      if (lat == null || lon == null) {
        // Sem leitura: some a bolinha e o rastro (nada de valor velho na tela)
        this.ballDot.setAttribute('opacity', '0');
        this.trail.length = 0;
        this.trailDots.forEach((c) => c.setAttribute('opacity', '0'));
        return;
      }
      // Força sentida pelo motorista (pêndulo): o contrário da aceleração do carro. lateralG > 0 é curva à esquerda e
      // accelG > 0 é acelerando, então: acelerando a bolinha desce, freando sobe, curva à direita vai para a esquerda e
      // curva à esquerda vai para a direita. 80 por g (anéis de 0,25 e 0,5 g), limitada pelo raio para não sair do alvo.
      let x = lat * 80;
      let y = lon * 80;
      const r = Math.hypot(x, y);
      if (r > BALL_MAX_R) { x *= BALL_MAX_R / r; y *= BALL_MAX_R / r; }
      this.trail.push([x, y]);
      if (this.trail.length > this.trailDots.length) this.trail.shift();
      this.trailDots.forEach((c, i) => {
        const p = this.trail[this.trail.length - 1 - i];
        c.setAttribute('opacity', p ? (0.5 * (1 - i / this.trailDots.length)).toFixed(2) : '0');
        if (p) { c.setAttribute('cx', p[0].toFixed(1)); c.setAttribute('cy', p[1].toFixed(1)); }
      });
      this.ballDot.setAttribute('opacity', '1');
      this.ballDot.setAttribute('cx', x.toFixed(1));
      this.ballDot.setAttribute('cy', y.toFixed(1));
    },
  };
  /** Raio máximo da bolinha da força G no alvo (viewBox de ±50, bolinha de raio 6): ≈ 0,55 g. */
  const BALL_MAX_R = 44;
  /** De onde veio o rumo: GPS andando, magnetômetro do ESP32, bússola do celular ou as duas bússolas juntas. */
  const HEAD_SRC = { gps: 'GPS', mag: 'bússola', phone: 'celular', both: 'bússola + celular' };
  /** Pontos cardeais e colaterais (N, NE, L, SE, S, SO, O, NO). */
  const cardinal = (deg) => ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'][Math.round(deg / 45) % 8];
  /** Botões Zerar nível e Calibrar frente: o app liga (Dash.setImuAction); no painel web ficam escondidos. */
  let onImuAction = null;

  /* ================================================================ Tela Pneus */
  /*
   * Pressão dos pneus pelos sensores TPMS de bico (Bluetooth, lidos pelo app). Cobre o tema, como a Dinâmica: o carro
   * visto de cima com as rodas coloridas pelo estado e um cartão por pneu (pressão a frio, estado escrito, temperatura,
   * pilha e idade da leitura). O app manda state.tires:
   *   { unit: 'psi'|'bar'|'kpa', targetKpa: { front, rear },
   *     wheels: [{ pos: 'FL'|'FR'|'RL'|'RR', kpa, tempC, battV, battPct, ageMs, leak, lossKpaDay }] }
   * kpa é a pressão manométrica medida (quente). A tela mostra a pressão a frio, corrigida a 20 °C pela lei dos gases
   * (sobre a pressão absoluta), e compara com a recomendada a frio. Sem state.tires, a aba Pneus some.
   */
  const TIRE_POS = [['FL', 'Dianteiro esq.'], ['FR', 'Dianteiro dir.'], ['RL', 'Traseiro esq.'], ['RR', 'Traseiro dir.']];
  const TIRE_PAIR = { FL: 'FR', FR: 'FL', RL: 'RR', RR: 'RL' };
  const ATM_KPA = 101.325;
  const TIRE = {
    refC: 20,                     // temperatura de referência da pressão a frio
    lostMs: 15 * 60000,           // sem leitura há tanto tempo: sem sinal (parado, o sensor manda a cada 4 a 7 min)
    critPct: 0.8, critKpa: 150,   // Resolução Contran 913/2022 (item 3.3.2): 20 % abaixo ou 150 kPa, o que for maior. A
                                  // norma mede quente contra a pressão de serviço; aqui as duas são levadas a 20 °C
    blinkMs: 75000,               // falha do sensor: a luz pisca de 60 a 90 s e depois fica acesa (FMVSS 138, Contran 913)
    fuelPctPerPsi: 0.2,           // combustível a mais por psi abaixo da recomendada (DOE/fueleconomy.gov)
    lowPct: 0.9, highPct: 1.2,    // baixa (10 % abaixo) e alta (20 % acima) da recomendada
    hotC: 75,                     // pneu quente (freio preso, rolamento)
    axleKpa: 20.7,                // 3 psi de diferença entre os lados do mesmo eixo
    battV: 2.5, battPct: 20,      // pilha fraca
    hotGapKpa: 3.4,               // mostra a medida (quente) quando difere da fria em 0,5 psi ou mais
  };
  /** Unidade: [kPa por unidade, casas, rótulo]. */
  const TIRE_UNIT = { psi: [6.894757, 1, 'psi'], bar: [100, 2, 'bar'], kpa: [1, 0, 'kPa'] };
  const TIRE_RANK = { off: 0, ok: 0, warn: 1, bad: 2 };
  let tpFaultSince = 0;
  /** Pressão a frio (manométrica, kPa): P/T constante com a pressão absoluta; sem temperatura, a própria leitura. */
  function coldKpa(kpa, tempC) {
    if (kpa == null || !Number.isFinite(kpa)) return null;
    if (tempC == null || !Number.isFinite(tempC)) return kpa;
    return (kpa + ATM_KPA) * (TIRE.refC + 273.15) / (tempC + 273.15) - ATM_KPA;
  }
  /** Estado de um pneu: nível ('ok'|'warn'|'bad'|'off'), texto, pressão a frio e observações (pilha, eixo, vazamento). */
  function tireEval(w, target, other) {
    const notes = [];
    if (!w) return { level: 'off', text: 'Não pareado', cold: null, notes };
    // O app marca "lost" depois de 10 min rodando acima de 40 km/h sem leitura (falha do sensor), mesmo sem leitura ainda
    if (w.lost) return { level: 'off', text: 'Sem sinal', cold: w.kpa == null ? null : coldKpa(w.kpa, w.tempC), stale: true, notes: ['nenhuma leitura em 10 min rodando'] };
    // Pareado e sem leitura ainda: o sensor só transmite rodando ou quando a pressão muda
    if (w.kpa == null) return { level: 'off', text: 'Aguardando', cold: null, notes: ['transmite ao rodar ou quando a pressão muda'] };
    const cold = coldKpa(w.kpa, w.tempC);
    // Leitura velha: mostra a última, apagada, e nunca como se fosse atual
    if (w.ageMs != null && w.ageMs > TIRE.lostMs) return { level: 'off', text: 'Sem sinal', cold, stale: true, notes: ['última leitura ' + tireAge(w.ageMs)] };
    let level = 'ok';
    let text = 'Normal';
    if (target) {
      if (cold <= Math.max(target * TIRE.critPct, TIRE.critKpa)) { level = 'bad'; text = 'Muito baixa'; }
      else if (cold < target * TIRE.lowPct) { level = 'warn'; text = 'Baixa'; }
      else if (cold > target * TIRE.highPct) { level = 'warn'; text = 'Alta'; }
    }
    if (w.tempC != null && w.tempC >= TIRE.hotC) { level = 'bad'; text = 'Quente'; }
    // Vazamento lento: o app calcula pela tendência da pressão a frio ao longo dos dias
    if (w.leak) { if (level === 'ok') { level = 'warn'; text = 'Perdendo ar'; } else notes.push('perdendo ar'); }
    if (tireWeak(w)) notes.push('pilha fraca');
    const oc = other && other.kpa != null && !(other.ageMs > TIRE.lostMs) ? coldKpa(other.kpa, other.tempC) : null;
    if (oc != null && Math.abs(cold - oc) >= TIRE.axleKpa) notes.push('diferente do outro lado');
    return { level, text, cold, notes };
  }
  const tireWeak = (w) => !!w && (w.battLow === true || (w.battV != null && w.battV < TIRE.battV) || (w.battPct != null && w.battPct < TIRE.battPct));
  /** Calibragem certa para o pneu na temperatura dele agora (o inverso da pressão a frio). */
  const tireTargetAt = (target, tempC) => (target + ATM_KPA) * (tempC + 273.15) / (TIRE.refC + 273.15) - ATM_KPA;
  /**
   * Custo da pressão baixa: 0,2 % de combustível por psi abaixo da recomendada (média dos pneus pareados), sobre os
   * litros abastecidos no último mês e o último preço (só no app, que tem os abastecimentos). null abaixo de R$ 1.
   */
  function tireCost(r) {
    const f = r.t.fuel;
    if (!f || !(f.litersMonth > 0) || !(f.pricePerL > 0)) return null;
    const lows = r.list.filter((e) => e.w && e.cold != null && !e.stale).map((e) => {
      const target = e.pos[0] === 'F' ? r.tg.front : r.tg.rear;
      return target ? Math.max(0, target - e.cold) / TIRE_UNIT.psi[0] : 0;
    });
    if (!lows.length) return null;
    const psi = lows.reduce((a, b) => a + b, 0) / lows.length;
    const cost = f.litersMonth * (psi * TIRE.fuelPctPerPsi / 100) * f.pricePerL;
    return cost >= 1 ? cost : null;
  }
  /** Os quatro pneus avaliados e o pior estado (para a luz e o estado no topo). */
  function tiresEval(s) {
    const t = (s && s.tires) || {};
    const tg = t.targetKpa || {};
    const by = {};
    (t.wheels || []).forEach((w) => { if (w && TIRE_PAIR[w.pos]) by[w.pos] = w; });
    let worst = 'ok';
    const list = TIRE_POS.map(([pos, label]) => {
      const e = tireEval(by[pos], pos[0] === 'F' ? tg.front : tg.rear, by[TIRE_PAIR[pos]]);
      if (TIRE_RANK[e.level] > TIRE_RANK[worst]) worst = e.level;
      return Object.assign(e, { pos, label, w: by[pos] || null });
    });
    return { t, tg, list, worst, paired: Object.keys(by).length, fault: list.some((e) => e.w && e.w.lost) };
  }
  /** Idade da leitura: agora, há N s, há N min. */
  const tireAge = (ms) => (ms == null ? '--' : ms < 10000 ? 'agora' : ms < 60000 ? 'há ' + Math.round(ms / 1000) + ' s' : 'há ' + Math.round(ms / 60000) + ' min');
  /** Um símbolo por estado, além da cor e do texto (daltonismo): certo, pneu com "!", triângulo e círculo tracejado. */
  const TIRE_STATE_SVG = {
    ok: '<path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
    warn: ICONS.tpms,
    bad: '<path d="M12 3.2L22 20.2H2Z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><path d="M12 9.5v5M12 17.4v.2" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
    off: '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-dasharray="3.2 3"/>',
  };
  const TIRE_STATE_ICON = Object.keys(TIRE_STATE_SVG)
    .map((k) => '<svg class="tp-ico" data-ico="' + k + '" viewBox="0 0 24 24" aria-hidden="true" hidden>' + TIRE_STATE_SVG[k] + '</svg>').join('');

  /**
   * Minigráfico de 7 dias: a menor pressão a frio de cada dia (o app guarda), com a faixa ideal sombreada (de 90 % a
   * 120 % da recomendada). Some com menos de 2 dias de leitura.
   */
  function tireSpark(pos, w, target) {
    const box = ui['tp' + pos + 'K'];
    const vals = (w && Array.isArray(w.spark) ? w.spark : []).map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null));
    const pts = vals.map((v, i) => [i, v]).filter((p) => p[1] != null);
    box.hidden = pts.length < 2;
    if (box.hidden) return;
    const lo = target ? target * TIRE.lowPct : null;
    const hi = target ? target * TIRE.highPct : null;
    const all = pts.map((p) => p[1]).concat(target ? [lo, target] : []);
    let min = Math.min.apply(null, all);
    let max = Math.max.apply(null, all);
    if (max - min < 10) { const m = (max + min) / 2; min = m - 5; max = m + 5; }
    const y = (v) => 18 - ((v - min) / (max - min)) * 16;
    const x = (i) => 2 + i * (66 / Math.max(1, vals.length - 1));
    ui['tp' + pos + 'KL'].setAttribute('points', pts.map((p) => x(p[0]).toFixed(1) + ',' + y(p[1]).toFixed(1)).join(' '));
    const last = pts[pts.length - 1];
    ui['tp' + pos + 'KD'].setAttribute('cx', x(last[0]).toFixed(1));
    ui['tp' + pos + 'KD'].setAttribute('cy', y(last[1]).toFixed(1));
    const band = ui['tp' + pos + 'KB'];
    if (target) {
      const top = Math.max(0, y(Math.min(hi, max)));
      band.setAttribute('y', top.toFixed(1));
      band.setAttribute('height', Math.max(0, Math.min(20, y(Math.max(lo, min))) - top).toFixed(1));
    } else band.setAttribute('height', '0');
  }

  const tp = {
    markup() {
      const card = ([pos, label]) => `
          <section class="tp-card tp-${pos.toLowerCase()}" data-ui="tp${pos}">
            <h3>${label}</h3>
            <div class="tp-p"><b data-ui="tp${pos}P">--</b><small data-ui="tp${pos}U"></small></div>
            <p class="tp-state" data-ui="tp${pos}S">${TIRE_STATE_ICON}<span>--</span></p>
            <p class="tp-target" data-ui="tp${pos}G"></p>
            <div class="tp-trend" data-ui="tp${pos}K" hidden>
              <small>7 dias</small>
              <svg class="tp-spark" viewBox="0 0 70 20" preserveAspectRatio="none" aria-hidden="true">
                <rect class="tp-band" data-ui="tp${pos}KB" x="0" width="70"/>
                <polyline class="tp-sline" data-ui="tp${pos}KL"/>
                <circle class="tp-sdot" data-ui="tp${pos}KD" r="1.8"/>
              </svg>
            </div>
            <div class="tp-rows">
              <span><small>temperatura</small><i data-ui="tp${pos}T">--</i></span>
              <span><small>pilha</small><i data-ui="tp${pos}B">--</i></span>
              <span><small>leitura</small><i data-ui="tp${pos}A">--</i></span>
            </div>
            <p class="tp-note" data-ui="tp${pos}N"></p>
          </section>`;
      // Roda: halo (só no alerta), pneu com a cor do estado e o aro por cima
      const wheel = (pos, x, y) => `<g class="tp-w" data-ui="tpW${pos}">
              <rect class="tp-halo" x="${x - 4}" y="${y - 4}" width="25" height="48" rx="9"/>
              <rect class="tp-wheel" x="${x}" y="${y}" width="17" height="40" rx="6"/>
              <rect class="tp-rim" x="${x + 4.5}" y="${y + 7}" width="8" height="26" rx="3"/>
            </g>`;
      return `
        <div class="tp" data-ui="tp">
          <div class="tp-status" data-ui="tpStatus"></div>
          ${TIRE_POS.map(card).join('')}
          <svg class="tp-car" viewBox="0 0 120 230" role="img" aria-label="Carro visto de cima com os quatro pneus">
            <defs>
              <radialGradient id="tpShade" cx="50%" cy="50%" r="50%"><stop class="tp-shade-a" offset="0"/><stop class="tp-shade-b" offset="1"/></radialGradient>
              <linearGradient id="tpSheen" x1="0" y1="0" x2="1" y2="0"><stop class="tp-sheen-a" offset="0"/><stop class="tp-sheen-b" offset=".45"/><stop class="tp-sheen-b" offset="1"/></linearGradient>
            </defs>
            <ellipse class="tp-shade" cx="60" cy="118" rx="58" ry="114"/>
            ${wheel('FL', 7, 38)}${wheel('FR', 96, 38)}${wheel('RL', 7, 156)}${wheel('RR', 96, 156)}
            <path class="tp-body" d="M60 6C36 6 22 14 21 34L19 104L20 196C21 214 34 224 60 224C86 224 99 214 100 196L101 104L99 34C98 14 84 6 60 6Z"/>
            <path class="tp-sheen" d="M60 6C36 6 22 14 21 34L19 104L20 196C21 214 34 224 60 224C86 224 99 214 100 196L101 104L99 34C98 14 84 6 60 6Z"/>
            <path class="tp-glass" d="M30 76C38 66 82 66 90 76L86 102C72 97 48 97 34 102Z"/>
            <path class="tp-glass" d="M33 176C46 180 74 180 87 176L90 194C78 202 42 202 30 194Z"/>
            <path class="tp-line" d="M34 104L33 174M86 104L87 174M36 20C48 16 72 16 84 20"/>
          </svg>
          <p class="tp-foot"><span data-ui="tpFoot"></span><span class="tp-cost" data-ui="tpCost" hidden></span></p>
        </div>`;
    },
    render(s) {
      const r = tiresEval(s);
      const u = TIRE_UNIT[r.t.unit] || TIRE_UNIT.psi;
      const fmt = (kpa) => (kpa == null ? '--' : num(Math.max(0, kpa) / u[0], u[1]));
      r.list.forEach((e) => {
        const pos = e.pos;
        const w = e.w;
        ui['tp' + pos].dataset.state = e.level;
        ui['tpW' + pos].dataset.state = e.level;
        big(ui['tp' + pos + 'P'], fmt(e.cold));
        ui['tp' + pos + 'P'].toggleAttribute('data-stale', !!e.stale);
        ui['tp' + pos + 'U'].textContent = e.cold == null ? '' : u[2];
        const st = ui['tp' + pos + 'S'];
        st.querySelector('span').textContent = e.text;
        st.querySelectorAll('.tp-ico').forEach((ic) => ic.toggleAttribute('hidden', ic.dataset.ico !== e.level));
        // Recomendada e a diferença (só com leitura atual)
        const target = pos[0] === 'F' ? r.tg.front : r.tg.rear;
        let goal = target ? 'alvo ' + fmt(target) : '';
        if (goal && e.cold != null && !e.stale) {
          const d = (e.cold - target) / u[0];
          const step = Math.pow(10, -u[1]);
          if (Math.abs(d) >= step / 2) goal += ' · ' + (d > 0 ? '+' : '−') + num(Math.abs(d), u[1]);
        }
        ui['tp' + pos + 'G'].textContent = goal ? goal + ' ' + u[2] : '';
        tireSpark(pos, w, target);
        ui['tp' + pos + 'T'].textContent = w && w.tempC != null ? num(w.tempC) + ' °C' : '--';
        ui['tp' + pos + 'B'].textContent = !w ? '--' : w.battPct != null ? num(w.battPct) + ' %' : w.battV != null ? num(w.battV, 1) + ' V' : '--';
        const weak = tireWeak(w);
        if (weak) ui['tp' + pos + 'B'].dataset.state = 'warn'; else delete ui['tp' + pos + 'B'].dataset.state;
        ui['tp' + pos + 'A'].textContent = w ? tireAge(w.ageMs) : '--';
        // Observações, da mais importante para a menos (a linha corta no fim)
        const notes = e.notes.slice();
        // Vazamento lento: o app calcula a perda por dia pelas leituras frias dos últimos dias
        if (w && w.leak && w.lossKpaDay != null && !e.stale) {
          const i = notes.indexOf('perdendo ar');
          if (i >= 0) notes.splice(i, 1);
          notes.unshift('perdendo ' + num(w.lossKpaDay / u[0], u[1]) + ' ' + u[2] + '/dia');
        }
        if (w && w.lowDays > 0) notes.push('baixa em ' + w.lowDays + (w.lowDays === 1 ? ' dia' : ' dias') + ' do mês');
        // Calibrar agora: fora dos 20 °C, a pressão certa no calibrador é outra (com o pneu quente, mais alta)
        if (target && w && w.tempC != null && !e.stale) {
          const at = tireTargetAt(target, w.tempC);
          if (Math.abs(at - target) >= TIRE.hotGapKpa) notes.push('calibre agora com ' + fmt(at) + ' ' + u[2]);
        }
        if (e.cold != null && w && Math.abs(w.kpa - e.cold) >= TIRE.hotGapKpa) notes.push('medida ' + fmt(w.kpa) + ' ' + u[2] + ' a ' + num(w.tempC) + ' °C');
        ui['tp' + pos + 'N'].textContent = notes.join(' · ');
      });
      // Estado no topo: quantos sensores e o pior pneu
      const parts = [];
      if (!r.paired) parts.push(['', 'Nenhum sensor pareado']);
      else {
        parts.push([r.paired < 4 ? 'warn' : '', 'Sensores ' + r.paired + '/4']);
        // Diz qual pneu: com um só aviso, a roda e o estado; com mais, quantos
        const alerts = r.list.filter((e) => e.level === 'bad' || e.level === 'warn');
        const what = alerts.length === 1 ? alerts[0].label + ': ' + alerts[0].text.toLowerCase() : alerts.length + ' pneus com aviso';
        if (r.worst === 'bad') parts.push(['bad', 'Pare e confira · ' + what]);
        else if (r.worst === 'warn') parts.push(['warn', 'Confira · ' + what]);
        else if (r.list.every((e) => e.level === 'ok')) parts.push(['ok', 'Pressão em dia']);
      }
      const key = JSON.stringify(parts);
      if (this.statusKey !== key) {
        this.statusKey = key;
        ui.tpStatus.textContent = '';
        parts.forEach(([st, t]) => { const e = el('span', 'dyn-chip'); if (st) e.dataset.state = st; e.textContent = t; ui.tpStatus.appendChild(e); });
      }
      const tg = (k) => (r.tg[k] ? fmt(r.tg[k]) + ' ' + u[2] : '--');
      ui.tpFoot.textContent = 'Pressão a frio (corrigida a 20 °C) · recomendada: dianteiros ' + tg('front') + ', traseiros ' + tg('rear');
      const cost = tireCost(r);
      ui.tpCost.hidden = cost == null;
      if (cost != null) ui.tpCost.textContent = 'A pressão abaixo da recomendada gasta cerca de R$ ' + num(cost, 2) + ' a mais de combustível por mês (estimativa: 0,2 % por psi).';
    },
  };

  /* ================================================================ Montagem e controle */
  function mount(hostEl) {
    host = hostEl;
    host.classList.add('cluster-host');
    root = el('div', 'cluster');
    host.appendChild(root);
    // Deslizar para os lados troca de tela
    let x0 = null;
    root.addEventListener('pointerdown', (e) => { x0 = e.clientX; });
    root.addEventListener('pointerup', (e) => {
      if (x0 === null) return;
      const dx = e.clientX - x0;
      x0 = null;
      if (Math.abs(dx) < 60) return;
      const vis = PAGES.filter((p) => pageShown(p[0]));
      const i = vis.findIndex((p) => p[0] === page);
      setPage(vis[(i + (dx < 0 ? 1 : vis.length - 1)) % vis.length][0]);
    });
    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      (mq.addEventListener ? mq.addEventListener.bind(mq, 'change') : mq.addListener.bind(mq))(applyScheme);
    }
    new MutationObserver(applyScheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    setInterval(() => { if (mode === 'auto') applyScheme(); }, 60000);
    applyLook();
  }

  function applyLook() {
    if (theme && theme.destroy) theme.destroy();
    theme = THEMES[look];
    root.dataset.look = look;
    root.innerHTML = theme.markup() + dyn.markup() + tp.markup() + FOCUS_MARKUP + '<div class="cl-alert" data-ui="alert" role="status" hidden></div>';
    for (const k in ui) delete ui[k];
    root.querySelectorAll('[data-ui]').forEach((e) => { ui[e.dataset.ui] = e; });
    ui.fields = [...root.querySelectorAll('.cl-field')];

    PAGES.forEach(([id, label]) => {
      const b = el('button', 'cl-tab');
      b.type = 'button';
      b.id = 'dash-page-' + id;
      b.textContent = label;
      b.setAttribute('role', 'tab');
      b.addEventListener('click', () => setPage(id));
      ui['tab_' + id] = b;
      ui.pages.appendChild(b);
    });
    LIGHTS.forEach(([id, label]) => {
      const slot = ui[theme.lightSlot ? theme.lightSlot(id) : 'lights'];
      if (!slot) return;
      const l = el('span', 'cl-light', icon(id));
      l.title = label;
      l.setAttribute('aria-label', label);
      ui['light_' + id] = l;
      slot.appendChild(l);
      const f = el('span', 'cl-light', icon(id));
      f.title = label;
      ui['flight_' + id] = f;
      ui.focusLights.appendChild(f);
    });
    ui.focus.addEventListener('click', () => setFocus(false));
    ui.focus.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') { e.preventDefault(); setFocus(false); } });
    ui.focus.hidden = !focus;
    ui.visualBtn.addEventListener('click', openVisual);
    applyTint();

    theme.build();
    dyn.build();
    applyScheme();
    applyPage();
    paint();
  }

  /**
   * Auto: tema escolhido no visualizador; no app, a luz do ambiente (sensor de luz do celular, com histerese de 30 s,
   * mandada por Dash.setAmbient); sem sensor, o sistema; sem preferência, noite entre 18 h e 6 h.
   */
  function resolveScheme() {
    if (mode !== 'auto') return mode;
    const forced = document.documentElement.dataset.theme;
    if (forced === 'dark') return 'night';
    if (forced === 'light') return 'day';
    if (ambient && Date.now() - ambientAt < AMBIENT_MAX_MS) return ambient;
    if (window.matchMedia) {
      if (window.matchMedia('(prefers-color-scheme: dark)').matches) return 'night';
      if (window.matchMedia('(prefers-color-scheme: light)').matches && !window.AndroidBridge) return 'day';
    }
    const h = new Date().getHours();
    return h >= 18 || h < 6 ? 'night' : 'day';
  }
  function applyScheme() {
    if (!root) return;
    const scheme = resolveScheme();
    root.dataset.scheme = scheme;
    root.style.setProperty('--night-dim', String(nightDim / 100));
    root.classList.toggle('night-dim', scheme === 'night' && nightDim < 100);
    syncVisual();
    if (scheme !== lastScheme) {
      lastScheme = scheme;
      if (onSchemeFn) onSchemeFn(scheme);
    }
  }
  function setNightDim(v) {
    if (!NIGHT_DIMS.includes(Number(v))) return;
    nightDim = Number(v);
    store.set('nightDim', nightDim);
    applyScheme();
  }

  function setLook(l) { if (THEMES[l] && root) { look = l; store.set('look', l); applyLook(); } }
  /** Tema, dia/noite e cor da Cápsula: o app manda ao painel web, que pode seguir a mesma escolha. */
  function prefs() { return { look, mode, tint }; }
  /** Avisa só a troca feita pela pessoa nos botões (não a aplicada por applyPrefs). */
  function userPrefs() { if (onPrefs) onPrefs(prefs()); }
  function applyPrefs(p) {
    if (!p || typeof p !== 'object') return;
    if (p.look && p.look !== look) setLook(p.look);
    if (p.mode && p.mode !== mode) setMode(p.mode);
    if (p.tint && p.tint !== tint) setTint(p.tint);
  }
  function applyTint() {
    if (!root) return;
    root.dataset.tint = tint;
    syncVisual();
  }
  function setTint(t) { if (TINTS.some((x) => x[0] === t)) { tint = t; store.set('tint', t); applyTint(); } }
  function setMode(m) { if (MODES.includes(m)) { mode = m; store.set('mode', m); applyScheme(); } }
  /** Escolha manual: vira a tela "de casa" e vale até a próxima parada. */
  function setPage(p) {
    if (!LAYOUT[p]) return;
    userPage = p;
    page = p;
    stoppedSince = null;
    store.set('page', p);
    applyPage();
  }
  function setAutoPage(on) { autoPage = !!on; store.set('autoPage', on ? '1' : '0'); applyPage(); }

  function applyPage() {
    if (!root || !ui.fields) return;
    PAGES.forEach(([id]) => {
      if (id === page) ui['tab_' + id].setAttribute('aria-current', 'page'); else ui['tab_' + id].removeAttribute('aria-current');
      ui['tab_' + id].hidden = !pageShown(id);
    });
    syncVisual();
    root.dataset.page = page;
    LAYOUT[page].forEach((key, i) => {
      const node = ui.fields[i];
      if (!node) return;
      node.dataset.field = key;
      node.querySelector('.cl-field-label').textContent = FIELDS[key].label;
    });
    render();
  }

  /* ================================================================ Atualização */
  function setMeta(m) {
    meta = m || {};
    if (root) applyLook();
  }

  function update(s) {
    const hadTires = hasTires();
    state = s;
    // Sensores pareados ou retirados: mostra ou esconde a aba Pneus (e sai dela se os sensores sumirem)
    if (hadTires !== hasTires()) {
      if (!hasTires() && page === 'tires') { page = userPage === 'tires' ? 'road' : userPage; }
      applyPage();
    }
    target.rpm = reading('rpm');
    target.speed = reading('speed');
    autoSwitch();
    render();
    animate();
  }

  function autoSwitch() {
    const speed = reading('speed');
    const now = nowOf(state);
    if (speed !== null && speed < 1) {
      if (stoppedSince === null) stoppedSince = now;
      // Na Dinâmica e em Pneus fica: é parado que se zera o nível e se confere a pressão
      if (autoPage && page !== 'trip' && userPage !== 'motion' && userPage !== 'tires' && now - stoppedSince > STOP_TO_TRIP_MS) { page = 'trip'; applyPage(); }
    } else if (speed !== null && speed > 5) {
      stoppedSince = null;
      if (autoPage && page !== userPage) { page = userPage; applyPage(); }
    }
  }

  function ctxNow() {
    const d = (state && state.derived) || {};
    const rpm = reading('rpm');
    const speed = reading('speed');
    const top = ((state && state.alerts) || []).find((a) => a.level !== 'INFO');
    return {
      // Câmbio pelo sentido de movimento (P parado, D andando, R de ré), não pela marcha adivinhada
      rpm, speed, gear: d.driveState == null ? null : DRIVE[d.driveState] || null,
      redline: rpm != null && rpm >= dashCfg().rpmRedline,
      alert: top || null, critical: !!(top && top.level === 'CRITICAL'),
    };
  }

  function render() {
    if (!root || !state || !ui.fields) return;
    const s = state;
    const d = s.derived || {};
    const c = ctxNow();
    if (page === 'motion') dyn.render(s);
    if (page === 'tires') tp.render(s);

    // Marcha (Minimal e HUD) e velocidade (Minimal)
    if (ui.gearNum) {
      big(ui.gearNum, c.gear || '–');
      ui.gearSub.textContent = look === 'minimal' ? 'câmbio' : '';
      ui.gear.dataset.state = c.gear === 'R' ? 'reverse' : '';
    }
    if (ui.speedNum && look === 'minimal') big(ui.speedNum, num(c.speed));
    if (focus) big(ui.focusSpeed, num(c.speed));

    // Campos da tela atual
    ui.fields.forEach((node) => {
      const f = FIELDS[node.dataset.field];
      if (!f) return;
      const [v, unit] = f.value(s, d);
      const valueEl = node.querySelector('.cl-field-value');
      const html = unit ? `${v}<small>${unit}</small>` : v;
      if (valueEl.innerHTML !== html) valueEl.innerHTML = html;
      node.querySelector('.cl-field-note').textContent = f.note ? f.note(s, d) : '';
      const st = f.state ? f.state(s, d) : null;
      if (st) node.dataset.state = st; else delete node.dataset.state;
      drawFieldBar(node, f.bar ? f.bar(s, d) : null);
    });

    // Indicador de economia (os três temas): pelo computador de bordo
    if (ui.eco) {
      const band = s.computer && s.computer.ecoBand != null ? s.computer.ecoBand : null;
      const v = band == null ? '' : String(band);
      if (ui.eco.dataset.band !== v) {
        ui.eco.dataset.band = v;
        ui.eco.title = 'Economia: ' + (band == null ? 'sem leitura' : ECO_TITLES[band]);
      }
    }

    // Barras de combustível e temperatura (Cápsula e HUD)
    const cool = reading('coolant');
    const tf = tankFrac(d);
    if (ui.fuelBar) setBar(ui.fuelBar, tf, tf == null ? '--' : num(tf * 100) + '%', reserve(d) ? 'warn' : tf != null ? 'ok' : '');
    if (ui.tempBar) {
      const band = tempBand(cool)[0];
      setBar(ui.tempBar, coolantFrac(cool), cool == null ? '--' : num(cool) + '°C', band === 'bad' || band === 'warn' ? band : cool != null ? 'ok' : '');
    }

    // Rodapé e viagem
    const streaming = s.connection === 'STREAMING';
    ui.status.dataset.state = streaming ? 'ok' : s.connection === 'ERROR' ? 'bad' : s.running ? 'warn' : '';
    ui.statusText.textContent = streaming
      ? (s.power === 'IDLE_CONFIRMATION' ? 'Parado: encerrar captura?' : new Date(nowOf(s)).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }))
      : (s.statusMessage || 'Desconectado');
    // Ao lado do relógio, discreto: temperatura interna e pressão do ar do sensor do ESP32 (BMP180)
    const cabin = reading('cabinTemp');
    const hpa = reading('cabinPressure');
    ui.amb.hidden = cabin == null && hpa == null;
    if (!ui.amb.hidden) ui.amb.textContent = [cabin == null ? null : num(cabin) + '°C', hpa == null ? null : num(hpa) + ' hPa'].filter(Boolean).join(' · ');
    ui.rec.hidden = !(s.diagRecording && s.running);
    if (ui.tripKm) ui.tripKm.textContent = num(s.tripDistanceKm, 1);
    // Trip (Clássico e Horizonte) é o parcial do painel do carro, lido pela escuta CAN. Sem ele, o
    // rótulo vira Viagem e mostra a distância desta captura, como nos outros temas.
    if (ui.carTrip) {
      const parcial = reading('carTrip');
      ui.carTrip.textContent = num(parcial != null ? parcial : s.tripDistanceKm, 1);
      if (ui.carTripLabel) ui.carTripLabel.textContent = parcial != null ? 'Trip' : 'Viagem';
    }
    if (ui.tripTime) ui.tripTime.textContent = elapsed(s);
    if (ui.totalKm) ui.totalKm.textContent = num(s.totalKm, 0);

    // Luzes-espia: apagadas em cinza em todos os temas; somem só as que o perfil não tem
    const t = thermal();
    const mil = reading('milOn');
    const hot = cool != null && t && cool > t.criticalC;
    setLight('link', !streaming && s.running ? 'warn' : null);
    setLight('engine', mil != null && mil >= 1 ? 'warn' : null);
    setLight('temp', hot ? 'bad' : cool != null && t && cool >= t.fanStage2C ? 'warn' : null, hot);
    // Bateria: pela tensão ou pelas luzes da carga que o painel do carro manda (escuta CAN)
    const lit = (key) => { const v = reading(key); return v != null && v >= 1; };
    setLight('battery', voltNote()[0] === 'bad' || lit('chargeA') || lit('chargeB') ? 'bad' : null);
    // Óleo: só pela escuta CAN; pisca com o sensor desligado, como no painel do carro
    const oilOff = lit('oilSensorOff');
    setLight('oil', lit('oilLight') || oilOff ? 'bad' : null, oilOff, reading('oilLight') == null && reading('oilSensorOff') == null);
    setLight('fuel', reserve(d) ? 'warn' : null);
    setLight('fan', cool != null && t && cool >= t.fanStage1C ? 'fan' : null);
    // Farol, ar e desembaçador vêm da escuta CAN: sem a leitura, o ícone some em todos os temas
    const can = (key, on) => { const v = reading(key); setLight(key === 'lights' ? 'beam' : key, v != null && v >= 1 ? on : null, false, v == null); };
    can('lights', 'ok');
    can('ac', 'cool');
    can('defog', 'heat');
    // TPMS: pressão acende fixa (âmbar ou vermelha); falha do sensor pisca 75 s e depois fica acesa
    const tr = s.tires ? tiresEval(s) : null;
    const tNow = Date.now();
    if (tr && tr.fault) { if (!tpFaultSince) tpFaultSince = tNow; } else tpFaultSince = 0;
    const tw = tr ? tr.worst : null;
    setLight('tpms', tw === 'bad' ? 'bad' : tw === 'warn' || (tr && tr.fault) ? 'warn' : null,
      tw !== 'bad' && !!tpFaultSince && tNow - tpFaultSince < TIRE.blinkMs, !s.tires);
    const top = (s.alerts || []).find((a) => a.level !== 'INFO');
    setLight('alert', top ? (top.level === 'CRITICAL' ? 'bad' : 'warn') : null);

    // Alerta mais grave, por cima de qualquer tela
    ui.alert.hidden = !c.alert;
    if (c.alert) { ui.alert.textContent = c.alert.message; ui.alert.dataset.level = c.alert.level; }

    theme.render(c);
  }

  function setBar(node, frac, text, st) {
    node.querySelector('.bar-fill').style.width = frac == null ? '0' : clamp(frac, 0, 1) * 100 + '%';
    node.querySelector('b').textContent = text;
    node.dataset.state = st;
  }

  function drawFieldBar(node, b) {
    const track = node.querySelector('.cl-fbar');
    const ends = node.querySelector('.cl-fbar-ends');
    track.hidden = !b;
    ends.hidden = !(b && b.ends);
    if (!b) return;
    const fill = track.querySelector('i');
    if (b.zero !== undefined) {
      track.dataset.zero = '';
      fill.style.left = (b.zero < 0 ? 50 + b.zero * 50 : 50) + '%';
      fill.style.width = Math.abs(b.zero) * 50 + '%';
      ends.children[0].textContent = b.ends[0];
      ends.children[1].textContent = b.ends[1];
    } else {
      delete track.dataset.zero;
      fill.style.left = '0';
      fill.style.width = clamp(b.frac, 0, 1) * 100 + '%';
    }
  }

  function setLight(id, on, blink, absent) {
    [ui['light_' + id], ui['flight_' + id]].forEach((l) => {
      if (!l) return;
      l.hidden = !!absent;
      if (on) l.dataset.on = on; else delete l.dataset.on;
      if (blink) l.dataset.blink = ''; else delete l.dataset.blink;
    });
  }

  function setFocus(on) {
    focus = !!on;
    store.set('focus', focus ? '1' : '0');
    if (ui.focus) ui.focus.hidden = !focus;
    if (focus && ui.focus) ui.focus.focus();
  }

  /* ================================================================ Folha "Visual"
     Um botão no rodapé abre uma folha (<dialog>) com o tema em miniatura, a luz (Dia | Auto | Noite), a cor da
     Cápsula, a troca automática de telas e o modo foco. Montada com createElement (CSP do painel web); fica fora
     do .cluster, para a troca de tema (que remonta o cluster) não a fechar. Esc, o ✕, tocar fora e o Voltar
     do Android (app) fecham. */
  let vis = null;
  // Miniaturas dos temas: um desenho simples de cada um (viewBox 64 × 40)
  const THUMBS = {
    minimal: [['path', { d: 'M5 7h3M10 7h3M15 7h3M20 7h3M25 7h3M30 7h3M35 7h3M40 7h3', 'stroke-width': 3 }], ['rect', { x: 25, y: 16, width: 14, height: 13, rx: 2 }],
      ['path', { d: 'M6 18h10M6 24h10M6 30h10M48 18h10M48 24h10M48 30h10' }]],
    capsule: [['circle', { cx: 15, cy: 21, r: 10 }], ['circle', { cx: 49, cy: 21, r: 10 }], ['rect', { x: 27, y: 11, width: 10, height: 20, rx: 5 }],
      ['path', { d: 'M15 21l-5-5M49 21l5-5' }]],
    hud: [['path', { d: 'M4 6h56v28H4z' }], ['path', { d: 'M24 34l6-16M40 34l-6-16M32 34v-4M32 26v-3' }], ['path', { d: 'M8 10h8M48 10h8', 'stroke-width': 3 }]],
    sport: [['path', { d: 'M12 33a20 20 0 1 1 40 0', 'stroke-width': 4 }], ['rect', { x: 27, y: 20, width: 10, height: 10, rx: 2 }], ['path', { d: 'M4 37h8M52 37h8' }]],
    classic: [['circle', { cx: 17, cy: 21, r: 12 }], ['circle', { cx: 47, cy: 21, r: 12 }], ['path', { d: 'M17 21l6-6M47 21l-7-4M30 14v14M34 14v14' }]],
    horizon: [['path', { d: 'M4 30C14 8 50 8 60 30', 'stroke-width': 3 }], ['rect', { x: 25, y: 20, width: 14, height: 10, rx: 2 }], ['path', { d: 'M6 36h14M44 36h14' }]],
  };
  const thumb = (id) => {
    const s = document.createElementNS(SVGNS, 'svg');
    s.setAttribute('viewBox', '0 0 64 40');
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('class', 'clv-thumb');
    (THUMBS[id] || []).forEach(([tag, attrs]) => svg(tag, Object.assign({ fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, attrs), s));
    return s;
  };
  const vbtn = (cls, text, onClick) => {
    const b = el('button', cls);
    b.type = 'button';
    if (text) { const t = el('span'); t.textContent = text; b.appendChild(t); }
    b.addEventListener('click', onClick);
    return b;
  };
  const vgroup = (title, cls) => {
    const sec = el('section', 'clv-sec');
    const h = el('h4', 'clv-h');
    h.textContent = title;
    const g = el('div', cls);
    g.setAttribute('role', 'group');
    g.setAttribute('aria-label', title);
    sec.append(h, g);
    return [sec, g];
  };
  function buildVisual() {
    vis = el('dialog', 'cl-visual');
    vis.setAttribute('aria-labelledby', 'dash-visual-title');
    const head = el('div', 'clv-head');
    const h = el('h3');
    h.id = 'dash-visual-title';
    h.textContent = 'Visual';
    const x = vbtn('clv-close', '', () => vis.close());
    x.textContent = '✕';
    x.setAttribute('aria-label', 'Fechar');
    head.append(h, x);
    vis.appendChild(head);
    vis.refs = { looks: new Map(), modes: new Map(), tints: new Map() };
    const [secLook, looks] = vgroup('Tema', 'clv-looks');
    LOOKS.forEach(([id, label]) => {
      const b = vbtn('clv-look', '', () => { if (id !== look) { setLook(id); userPrefs(); } });
      const t = el('span');
      t.textContent = label;
      b.append(thumb(id), t);
      vis.refs.looks.set(id, b);
      looks.appendChild(b);
    });
    const [secMode, modes] = vgroup('Luz', 'clv-seg');
    MODE_LABEL.forEach(([id, label]) => {
      const b = vbtn('clv-opt', label, () => { if (id !== mode) { setMode(id); userPrefs(); } });
      vis.refs.modes.set(id, b);
      modes.appendChild(b);
    });
    const [secTint, tints] = vgroup('Cor', 'clv-seg');
    TINTS.forEach(([id, label]) => {
      const b = vbtn('clv-opt', label, () => { if (id !== tint) { setTint(id); userPrefs(); } });
      vis.refs.tints.set(id, b);
      tints.appendChild(b);
    });
    vis.refs.tintSec = secTint;
    const auto = vbtn('clv-row clv-auto', 'Telas auto', () => setAutoPage(!autoPage));
    const autoNote = el('small');
    autoNote.textContent = 'Troca de tela sozinho: Viagem quando parado';
    auto.appendChild(autoNote);
    vis.refs.auto = auto;
    const foc = vbtn('clv-row clv-focus', 'Modo foco', () => { vis.close(); setFocus(true); });
    const focNote = el('small');
    focNote.textContent = 'Só a velocidade, as luzes acesas e os alertas; toque para voltar';
    foc.appendChild(focNote);
    const rows = el('section', 'clv-sec clv-rows');
    rows.append(auto, foc);
    vis.append(secLook, secMode, secTint, rows);
    vis.addEventListener('click', (e) => { if (e.target === vis) vis.close(); });
    vis.addEventListener('close', () => { if (vis.opener && vis.opener.isConnected && vis.opener.focus) vis.opener.focus(); });
    document.body.appendChild(vis);
  }
  function syncVisual() {
    if (!vis || !root) return;
    vis.dataset.scheme = root.dataset.scheme || 'night';
    vis.refs.looks.forEach((b, id) => b.setAttribute('aria-pressed', String(id === look)));
    vis.refs.modes.forEach((b, id) => b.setAttribute('aria-pressed', String(id === mode)));
    vis.refs.tints.forEach((b, id) => b.setAttribute('aria-pressed', String(id === tint)));
    // A cor só existe na Cápsula
    vis.refs.tintSec.hidden = look !== 'capsule';
    vis.refs.auto.setAttribute('aria-pressed', String(autoPage));
  }
  function openVisual() {
    if (!root) return;
    if (!vis) buildVisual();
    if (vis.open) return;
    vis.opener = document.activeElement;
    syncVisual();
    if (vis.showModal) vis.showModal(); else vis.setAttribute('open', '');
  }

  /* ================================================================ Animação */
  function animate() {
    if (reduceMotion) { shown.rpm = target.rpm; shown.speed = target.speed; paint(); return; }
    if (!raf) { lastFrame = performance.now(); raf = requestAnimationFrame(frame); }
  }
  function frame(now) {
    const dt = Math.min(200, now - lastFrame);
    lastFrame = now;
    const k = 1 - Math.exp(-dt / TAU_MS);
    let moving = false;
    for (const key of ['rpm', 'speed']) {
      const t = target[key];
      if (t === null) { shown[key] = null; continue; }
      if (shown[key] === null) shown[key] = t;
      shown[key] += (t - shown[key]) * k;
      if (Math.abs(t - shown[key]) > (key === 'rpm' ? 5 : 0.1)) moving = true; else shown[key] = t;
    }
    paint();
    raf = moving && !document.hidden ? requestAnimationFrame(frame) : 0;
  }
  function paint() { if (theme && theme.paint) theme.paint(shown); }

  return {
    mount, setMeta, update, setLook, setMode, setPage, setAutoPage, applyPrefs, setNightDim, openVisual,
    onScheme(fn) { onSchemeFn = typeof fn === 'function' ? fn : null; },
    get scheme() { return lastScheme; }, get nightDim() { return nightDim; },
    /** Luz do ambiente medida pelo app ('day' ou 'night'); só vale no "Luz auto". */
    setAmbient(v) {
      if (v !== 'day' && v !== 'night') return;
      ambient = v;
      ambientAt = Date.now();
      if (mode === 'auto') applyScheme();
    },
    onUserPrefs(fn) { onPrefs = typeof fn === 'function' ? fn : null; },
    get prefs() { return prefs(); },
    setImuAction(fn) { onImuAction = typeof fn === 'function' ? fn : null; if (root && state) render(); },
    get look() { return look; }, get mode() { return mode; }, get page() { return page; }, get autoPage() { return autoPage; },
  };
})();
