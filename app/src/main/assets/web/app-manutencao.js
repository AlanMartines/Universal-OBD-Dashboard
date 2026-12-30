'use strict';
/* Manutenção: cada item com a próxima troca que o mecânico passou (km e, se quiser, data) e o registro de cada vez
   feita. Os itens do manual do veículo só sugerem valores no select. Os arquivos app-*.js compartilham o escopo
   global e são carregados em ordem (index.html). */
const MT_LEVEL = {
  DUE: { text: 'Vencido', cls: 'pill-bad' },
  SOON: { text: 'Perto de vencer', cls: 'pill-warn' },
  OK: { text: 'Em dia', cls: 'pill-ok' },
  UNKNOWN: { text: 'Sem registro', cls: '' },
};
const MT_OUTRO = '__outro__';
const dateOnly = (ms) => new Date(ms).toLocaleDateString('pt-BR');
const dateInput = (ms) => { const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000); return d.toISOString().slice(0, 10); };
/** "2026-11-11" do campo de data → meio-dia local (evita cair no dia anterior pelo fuso). */
const fromDateInput = (v) => (v ? new Date(v + 'T12:00:00').getTime() : null);
/** Data em que foi feito (hoje ou antes): hoje vira o instante atual, porque o meio-dia de hoje ainda é futuro de manhã. */
const doneDateInput = (v) => { const t = fromDateInput(v); return t == null ? null : (v === dateInput(Date.now()) ? Math.min(t, Date.now()) : t); };
const numOrNull = (v) => { const n = parseFloat(String(v).replace(',', '.')); return Number.isFinite(n) ? n : null; };
const addMonthsMs = (ms, n) => { const d = new Date(ms); d.setMonth(d.getMonth() + n); return d.getTime(); };

let mtSeq = 0;
let mtItems = {};
let mtPresets = [];
let mtEditingId = null;
let mtRecordingId = null;
let mtTotalKm = null;
let docPresets = [];
let docEditingId = null;
let docRenewingId = null;
const isDoc = (it) => it.kind === 'document';

/* ---------------------------------------------------------------- próxima troca: "daqui a" ↔ "no km / na data" */
/**
 * Liga os campos da próxima troca de um formulário (prefixo pfx) à última vez (baseKm/baseDate: ids dos campos).
 * Digitando "daqui a", o "no km"/"na data" é calculado; digitando o valor final, o "daqui a" acompanha.
 */
function mtLinkNext(pfx, baseKmId, baseDateId) {
  const inKm = $(pfx + '-in-km'), nextKm = $(pfx + '-next-km');
  const inMo = $(pfx + '-in-months'), nextDate = $(pfx + '-next-date');
  const result = $(pfx + '-next-result'), exact = $(pfx + '-next-exact');
  const baseKm = () => numOrNull($(baseKmId).value);
  const baseDate = () => fromDateInput($(baseDateId).value) || Date.now();
  // Resultado calculado à vista ("Próxima troca: aos 190.000 km · em 30/06/2027"); o km e a data exatos ficam recolhidos
  const paint = () => {
    const km = numOrNull(nextKm.value), at = fromDateInput(nextDate.value);
    const parts = [];
    if (km != null) { const n = document.createElement('span'); n.className = 'num'; n.textContent = fmt(km, 0); parts.push('aos ', n, ' km'); }
    if (at) parts.push(...(parts.length ? [' · '] : []), 'em ' + dateOnly(at));
    result.replaceChildren(...(parts.length ? ['Próxima troca: ', ...parts] : ['Sem próxima troca anotada.']));
    result.classList.toggle('muted', !parts.length);
    setMore(exact, [km != null ? fmt(km, 0) + ' km' : '', at ? dateOnly(at) : ''].filter(Boolean).join(' · '));
  };
  const fromInKm = () => { const b = baseKm(), d = numOrNull(inKm.value); if (b != null && d != null) nextKm.value = Math.round(b + d); };
  const fromNextKm = () => { const b = baseKm(), n = numOrNull(nextKm.value); inKm.value = b != null && n != null && n > b ? Math.round(n - b) : ''; };
  const fromInMo = () => { const m = numOrNull(inMo.value); nextDate.value = m ? dateInput(addMonthsMs(baseDate(), Math.round(m))) : ''; };
  const fromNextDate = () => {
    const t = fromDateInput(nextDate.value);
    inMo.value = t && t > baseDate() ? Math.max(1, Math.round((t - baseDate()) / (30.44 * 864e5))) : '';
  };
  const then = (f) => () => { f(); paint(); };
  inKm.addEventListener('input', then(fromInKm));
  nextKm.addEventListener('input', then(fromNextKm));
  inMo.addEventListener('input', then(fromInMo));
  nextDate.addEventListener('input', then(fromNextDate));
  $(baseKmId).addEventListener('input', then(() => { if (inKm.value) fromInKm(); else fromNextKm(); }));
  $(baseDateId).addEventListener('input', then(() => { if (inMo.value) fromInMo(); }));
  return {
    /** Preenche pela sugestão (intervalos) ou por valores já anotados. */
    set({ km = null, months = null, nextKmV = null, nextAtV = null } = {}) {
      inKm.value = km ? Math.round(km) : ''; nextKm.value = nextKmV ? Math.round(nextKmV) : '';
      inMo.value = months || ''; nextDate.value = nextAtV ? dateInput(nextAtV) : '';
      if (!nextKmV && km) fromInKm(); else if (nextKmV) fromNextKm();
      if (!nextAtV && months) fromInMo(); else if (nextAtV) fromNextDate();
      // Valor exato sem o "daqui a" correspondente (sem a última vez, ou data já passada): abre os exatos
      exact.open = !!((nextKm.value && !inKm.value) || (nextDate.value && !inMo.value));
      paint();
    },
    /** {nextKm, nextAt} para enviar. Data ou km já passados valem: o item fica vencido e o app avisa. */
    read() {
      const at = fromDateInput(nextDate.value);
      return { nextKm: numOrNull(nextKm.value), nextAt: at || null };
    },
  };
}
const mtNext = mtLinkNext('mt', 'mt-last-km', 'mt-last-when');
const mtRecNext = mtLinkNext('mt-rec', 'mt-rec-km', 'mt-rec-when');

/* ---------------------------------------------------------------- lista */
function mtWhenText(s) {
  if (!s || s.level === 'UNKNOWN') return 'Registre a última vez e a próxima troca.';
  const p = [];
  if (s.remainingKm != null) p.push(s.remainingKm <= 0 ? `vencido há ${fmt(-s.remainingKm, 0)} km (era aos ${fmt(s.nextKm, 0)} km)` : `faltam ${fmt(s.remainingKm, 0)} km (aos ${fmt(s.nextKm, 0)} km)`);
  else if (s.nextKm != null) p.push(`aos ${fmt(s.nextKm, 0)} km`);
  if (s.remainingDays != null) p.push(s.remainingDays < 0 ? `vencido há ${-s.remainingDays} dias` : `até ${dateOnly(s.nextAt)} (${s.remainingDays} dias)`);
  return p.join(' · ') || 'Sem próxima troca anotada.';
}

/* ---------------------------------------------------------------- óleo do motor (vida pelo uso) */
const WEAR_OIL = 'engine_oil';
let mtOil = { bases: [], viscosities: [], apiGrades: [] };
const oilBaseLabel = (id) => (mtOil.bases.find((b) => b.id === id) || {}).label || '';

/** Preenche um select do óleo mantendo o valor escolhido; a primeira opção é "não sei". */
function oilFill(id, values, blank) {
  const sel = $(id);
  const cur = sel.value;
  sel.textContent = '';
  const add = (v, t) => { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); };
  add('', blank);
  values.forEach(([v, t]) => add(v, t));
  if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;
}

function oilFillAll() {
  const visc = mtOil.viscosities.map((v) => [v, v]);
  const bases = mtOil.bases.map((b) => [b.id, b.label]);
  const api = mtOil.apiGrades.map((a) => [a, 'API ' + a]);
  for (const id of ['mt-oil-visc', 'mt-rec-oil-visc']) oilFill(id, visc, 'Não sei');
  for (const id of ['mt-oil-base', 'mt-rec-oil-base']) oilFill(id, bases, 'Não sei');
  for (const id of ['mt-oil-api', 'mt-rec-oil-api']) oilFill(id, api, 'Não sei');
  oilFill('mt-oil-spec-visc', visc, 'Não informado');
  oilFill('mt-oil-spec-api', api, 'Não informada');
}

/** Rótulo do fator de uso, o mesmo do painel. */
const oilFactorLabel = (f) => (f >= 1.3 ? 'Uso severo' : f > 1.05 ? 'Uso moderado' : 'Uso normal');

/** "5W-30 API SL ou superior" do manual, para os avisos. */
function oilSpecText(it) {
  const p = [];
  if (it.oilViscosity) p.push(it.oilViscosity);
  if (it.oilApiMin) p.push(`API ${it.oilApiMin} ou superior`);
  return p.join(' ');
}

/** Bloco da vida do óleo no item (barra, km de uso e o óleo da última troca). */
function oilBlock(it, lv) {
  const o = it.oil;
  if (!o) return '';
  const used = [o.viscosity, oilBaseLabel(o.base), o.api ? 'API ' + o.api : ''].filter(Boolean).join(' · ');
  const life = o.lifePct != null
    ? html`<div class="oil-life-head"><span>Vida do óleo</span><b>${fmt(o.lifePct, 0)}%</b></div>
      <progress class="fw-progress oil-life ${lv}" max="100" value="${Math.round(o.lifePct)}"></progress>
      <div class="small">${fmt(o.usedKm, 0)} km de uso em ${fmt(o.realKm, 0)} km rodados · ${oilFactorLabel(o.factor)} ${fmt(o.factor, 1)}× · troca aos ${fmt(o.intervalKm, 0)} km de uso</div>`
    : html`<div class="small muted">Vida do óleo: aparece depois das primeiras viagens com o motor lido pelo app.</div>`;
  return html`<div class="oil-life-box">${life}
    ${used ? html`<div class="small">Óleo colocado: <span class="no-num">${used}</span></div>` : ''}
    ${o.specOk ? '' : html`<div class="small flag-warn">Óleo colocado fora do manual. O manual pede ${oilSpecText(it)}.</div>`}</div>`;
}

function mtOilShow() {
  $('mt-oil').hidden = !$('mt-wear').checked;
  $('mt-oil-placed').hidden = mtEditingId != null;
}
$('mt-wear').addEventListener('change', mtOilShow);

/** Nome comparável (sem acento, caixa e espaços extras), para saber se o item do manual já está na lista. */
const mtKey = (n) => String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Valor da opção "Outro…" no select dos itens. */
const MT_SEL_OUTRO = 'outro';

/** Índice do item do manual com o mesmo nome do item em edição (-1 sem ele). */
const mtOwnPreset = () => (mtEditingId != null && mtItems[mtEditingId] ? mtPresets.findIndex((p) => mtKey(p.name) === mtKey(mtItems[mtEditingId].name)) : -1);

/** Opção de um select de vários itens. */
function mtOption(value, text, { selected = false, disabled = false } = {}) {
  const o = document.createElement('option');
  o.value = value;
  o.textContent = text;
  o.selected = selected && !disabled;
  o.disabled = disabled;
  return o;
}

/** Escolhidos do select em chips com ✕ logo abaixo (app-ui.js); no Android o select fechado nem sempre mostra todos. */
const mtSelChips = (selId) => multiPick($(selId)).refresh();

/**
 * Itens do manual num select de várias opções: dá para criar vários de uma vez (troca de óleo com os filtros, por exemplo).
 * Os que já estão na lista ficam apagados (o registro deles é pelo "Feito"), menos o próprio item em edição.
 * Mantém o que estava escolhido.
 */
function mtFillSelect(selected) {
  const box = $('mt-sel');
  const marked = new Set((selected || [...box.selectedOptions].map((o) => o.value)).map(String));
  const own = mtOwnPreset();
  const taken = new Set(Object.values(mtItems).filter((it) => !isDoc(it) && it.id !== mtEditingId).map((it) => mtKey(it.name)));
  box.textContent = '';
  // Grupos: os que dá para escolher, os que já estão na lista (apagados) e o "Outro…"
  const group = (label) => { const g = document.createElement('optgroup'); g.label = label; return g; };
  const livres = group('Disponíveis');
  const tomados = group('Já na lista');
  mtPresets.forEach((p, i) => {
    const isTaken = taken.has(mtKey(p.name)) && i !== own;
    (isTaken ? tomados : livres).appendChild(mtOption(String(i), p.name, { selected: marked.has(String(i)), disabled: isTaken }));
  });
  if (mtEditingId == null) {
    const outro = group('Outro');
    outro.appendChild(mtOption(MT_SEL_OUTRO, 'Outro…', { selected: marked.has(MT_SEL_OUTRO) }));
    [livres, tomados, outro].forEach((g) => { if (g.children.length) box.appendChild(g); });
  } else {
    [livres, tomados].forEach((g) => { if (g.children.length) box.appendChild(g); });
  }
  mtSelChips('mt-sel');
}

/** Índices dos itens do manual escolhidos (sem o "Outro"). */
function mtChecked() {
  return [...$('mt-sel').selectedOptions].map((o) => o.value).filter((v) => v !== MT_SEL_OUTRO).map(Number);
}
/** "Outro…" escolhido (só no item novo). */
const mtOutro = () => [...$('mt-sel').selectedOptions].some((o) => o.value === MT_SEL_OUTRO);
/** Na edição: os itens do manual escolhidos além do próprio item, que viram itens novos. */
const mtExtras = () => { const own = mtOwnPreset(); return mtChecked().filter((i) => i !== own); };

/* ---------------------------------------------------------------- Saúde do carro (pré-diagnóstico) */
const HL_LEVEL = { NO_DATA: ['Sem dados', 'pill'], LEARNING: ['Aprendendo', 'pill'], OK: ['Normal', 'pill pill-ok'], WATCH: ['Atenção', 'pill pill-warn'], ALERT: ['Verificar', 'pill pill-bad'] };
const HL_SUB = {
  central: 'Central (injeção)', cooling: 'Arrefecimento', electric: 'Elétrica', intake: 'Admissão', idle: 'Marcha lenta',
  mixture: 'Mistura', exhaust: 'Escape', sensors: 'Sensores de temperatura', clutch: 'Embreagem',
};
/** Texto de cada checagem: o valor da última viagem e, fora do normal, o que olhar. */
const HL_CHECK = {
  warmup: (v, f) => (f ? `Demorou ${fmt(v, 0)} min para chegar a 80 °C: a válvula termostática pode estar presa aberta (ou o dia estava muito frio).` : `Chegou a 80 °C em ${fmt(v, 0)} min depois da partida a frio.`),
  road_cool: (v, f) => (f ? 'Esfriou abaixo de 75 °C na estrada com o motor já quente: a válvula termostática pode estar presa aberta.' : 'Manteve a temperatura na estrada.'),
  overheat: (v, f) => (f ? `Chegou a ${fmt(v, 0)} °C e passou um tempo acima da 2ª velocidade da ventoinha: confira o nível do líquido, a ventoinha e a termostática.` : `Máxima de ${fmt(v, 0)} °C.`),
  charging: (v, f) => (f ? `${fmt(v, 2)} V acima de 1.500 rpm: ${v < 13.5 ? 'o alternador pode não estar carregando bem' : 'acima do normal, verifique o regulador do alternador'} (o normal é 13,5 a 14,7 V).` : `${fmt(v, 2)} V acima de 1.500 rpm.`),
  rest_v: (v, f) => (f ? `${fmt(v, 2)} V em repouso, antes da partida: bateria descarregada ou fraca.` : `${fmt(v, 2)} V em repouso${hlSoc(v)}.`),
  crank_v: (v, f) => (f ? `Caiu a ${fmt(v, 2)} V na partida, abaixo do normal deste carro ou de 9,6 V: bateria perdendo força ou motor de partida puxando demais.` : `${fmt(v, 2)} V na partida.`),
  crank_s: (v, f) => (f ? `A partida levou ${fmt(v, 1)} s girando (somando as tentativas), mais que o normal: bateria, motor de partida, bomba de combustível ou ignição.` : `Pegou em ${fmt(v, 1)} s.`),
  idle_vacuum: (v, f) => (f ? `MAP em marcha lenta a ${fmt(v * 100, 0)}% da pressão do ar, acima do normal deste carro: vácuo fraco. Vale olhar entrada de ar falso, mangueiras, cânister e compressão.` : `MAP em marcha lenta a ${fmt(v * 100, 0)}% da pressão do ar.`),
  map_offset: (v, f) => (f ? `O sensor MAP marca ${fmt(Math.abs(v), 1)} kPa ${v > 0 ? 'acima' : 'abaixo'} da pressão do ar com o motor parado: sensor desregulado ou mangueira obstruída.` : `Sensor MAP a ${fmt(v, 1)} kPa da pressão do ar com o motor parado.`),
  idle_rpm: (v, f) => (f ? `A rotação oscila ±${fmt(v, 0)} rpm em marcha lenta quente: corpo de borboleta sujo, ar falso ou vela/cabo.` : `Rotação estável em marcha lenta (±${fmt(v, 0)} rpm).`),
  idle_level: (v, f) => (f ? `Marcha lenta quente em ${fmt(v, 0)} rpm, longe do que o manual do motor pede ou do normal deste carro: corpo de borboleta sujo, pedal do acelerador ou ar falso.` : `Marcha lenta quente em ${fmt(v, 0)} rpm.`),
  stft_idle: (v, f) => (f
    ? `Em marcha lenta a injeção ${v > 0 ? 'acrescenta' : 'tira'} ${fmt(Math.abs(v), 1)}% de combustível, fora do normal (${v > 0 ? 'mistura pobre: o mais comum é ar falso' : 'mistura rica: cânister, bico pingando ou pressão alta'}).`
    : `Mistura em marcha lenta com correção de ${fmt(v, 1)}%.`),
  stft_cruise: (v, f) => (f
    ? `Rodando, a injeção ${v > 0 ? 'acrescenta' : 'tira'} ${fmt(Math.abs(v), 1)}% de combustível, fora do normal (mistura ${v > 0 ? 'pobre' : 'rica'}).`
    : `Mistura rodando com correção de ${fmt(v, 1)}%.`),
  o2_post: (v, f) => (f
    ? `A sonda depois do catalisador fica em ${fmt(v, 2)} V, baixa demais com o motor quente: costuma ser ar entrando no escapamento antes dela (junta ou furo) ou a própria sonda.`
    : `Sonda depois do catalisador em ${fmt(v, 2)} V (catalisador trabalhando).`),
  temp_plaus: (v, f) => (f
    ? `Logo depois da partida a frio, o ar admitido estava ${fmt(Math.abs(v), 0)} °C ${v > 0 ? 'mais quente' : 'mais frio'} que a água; parados há horas, os dois deveriam estar perto. Um dos sensores pode estar errado (ou o carro ficou ao sol).`
    : `Sensores de temperatura batendo na partida a frio (diferença de ${fmt(Math.abs(v), 0)} °C).`),
  clutch_slip: (v, f) => (f
    ? `Sob carga, a rotação sobe ${fmt(v, 1)}% acima do que a marcha pede: a embreagem pode estar patinando (disco gasto, platô ou ajuste do cabo).`
    : `Embreagem segurando sob carga (diferença de ${fmt(v, 1)}%).`),
};
const HL_EMPTY = {
  warmup: 'Ainda sem partida a frio.', road_cool: 'Ainda sem trecho de estrada com o motor quente.', overheat: 'Ainda sem motor aquecido.',
  charging: 'Ainda sem trecho acima de 1.500 rpm.', rest_v: 'Tensão em repouso: precisa do divisor da bateria no ESP32.', crank_v: 'Queda na partida: precisa do divisor da bateria e do firmware 1.7 no ESP32.',
  crank_s: 'Tempo de partida: precisa do divisor da bateria e do firmware 2.4 no ESP32.',
  idle_level: 'Ainda sem marcha lenta quente.',
  idle_vacuum: 'Ainda sem marcha lenta quente (parado, sem A/C).', map_offset: 'Ainda sem leitura com a chave ligada e o motor parado.', idle_rpm: 'Ainda sem marcha lenta quente.',
  stft_idle: 'Ainda sem marcha lenta quente.', stft_cruise: 'Ainda sem trecho rodando leve com o motor quente.',
  o2_post: 'Ainda sem 5 min de motor quente (ou o perfil não lê a sonda depois do catalisador).',
  temp_plaus: 'Ainda sem partida a frio, depois de o carro ficar parado por horas.',
  clutch_slip: 'Ainda sem aceleração forte numa marcha (ou o perfil não tem as relações das marchas).',
};
// Na mistura, a atenção vem da mediana das últimas viagens (não de uma viagem só): o texto segue o estado da checagem.
const HL_ROLLING = new Set(['stft_idle', 'stft_cruise']);
const hlFlagged = (c) => c.lastFlagged || (HL_ROLLING.has(c.id) && c.level === 'WATCH');
/** Valor de cada checagem com CUSUM (mudança pequena e constante): [unidade, casas, multiplicador], como o painel. */
const HL_DRIFT_UNIT = { rest_v: [' V', 2, 1], crank_v: [' V', 2, 1], crank_s: [' s', 1, 1], charging: [' V', 2, 1], idle_vacuum: ['%', 0, 100], idle_level: [' rpm', 0, 1] };
function hlDriftText(id, d) {
  const [unit, digits, mult] = HL_DRIFT_UNIT[id] || ['', 2, 1];
  return ` Mudando aos poucos: o normal deste carro era ${fmt(d.from * mult, digits)}${unit} e as últimas viagens ficam em ${fmt(d.to * mult, digits)}${unit}.`;
}
/** Carga estimada pela tensão em repouso (%; tabela BCI, vale com a bateria parada há horas), como socPct do painel. */
function hlSocPct(v) {
  const t = [[11.89, 0], [12.06, 25], [12.24, 50], [12.45, 75], [12.65, 100]];
  if (v == null || v < 10 || v > 13.5) return null;
  if (v <= t[0][0]) return 0;
  if (v >= t[4][0]) return 100;
  const i = t.findIndex((x) => x[0] >= v);
  return t[i - 1][1] + (v - t[i - 1][0]) / (t[i][0] - t[i - 1][0]) * (t[i][1] - t[i - 1][1]);
}
function hlSoc(v) {
  const p = hlSocPct(v);
  return p == null ? '' : ` (carga ≈ ${fmt(p, 0)}%, se a bateria estava parada há horas)`;
}
/** Limite da mediana da mistura (health-rules.json, rollingRules) e o que conta como normal rodando no padrão. */
const HL_MIX_LIMIT = 15;
const HL_MIX_CALM = 10;
/**
 * Padrão da mistura pelas duas faixas (medianas das últimas viagens), igual a mixtureText do painel: o teor de etanol
 * aprendido errado mexe nas duas faixas; só na marcha lenta aponta uma causa da lenta. null sem padrão.
 */
function hlMixtureText(idle, cruise) {
  const off = (v) => v != null && Math.abs(v) > HL_MIX_LIMIT;
  const calm = (v) => v != null && Math.abs(v) <= HL_MIX_CALM;
  const pct = (v) => `${fmt(Math.abs(v), 1)}%`;
  if (off(idle) && calm(cruise)) {
    return idle < 0
      ? `Rica só na marcha lenta: a injeção tira ${pct(idle)} parada e ${pct(cruise)} rodando. Teor de etanol aprendido errado mexeria nas duas faixas; só na lenta, o mais comum é a válvula do cânister presa aberta (vapor do tanque entrando na lenta), bico pingando ou pressão de combustível alta. Peça para medir a válvula do cânister (30 a 40 Ω, e se ela veda desligada) e a pressão da linha.`
      : `Pobre só na marcha lenta: a injeção acrescenta ${pct(idle)} parada e ${pct(cruise)} rodando. O mais comum é ar falso (mangueira de vácuo, junta do coletor, válvula do cânister ou do servofreio), que pesa mais quando entra pouco ar pela borboleta.`;
  }
  if (off(idle) && off(cruise) && Math.sign(idle) === Math.sign(cruise)) {
    return idle < 0
      ? `Rica parada e rodando (a injeção tira ${pct(idle)} e ${pct(cruise)}): pressão de combustível alta, sonda lambda lenta ou teor de etanol aprendido errado (se abasteceu há pouco, rode mais para a central reaprender).`
      : `Pobre parada e rodando (a injeção acrescenta ${pct(idle)} e ${pct(cruise)}): pressão de combustível baixa (bomba ou filtro), bicos entupidos ou teor de etanol aprendido errado.`;
  }
  if (off(cruise) && calm(idle)) {
    return `Fora do normal só rodando (a injeção ${cruise > 0 ? 'acrescenta' : 'tira'} ${pct(cruise)}, parada ${pct(idle)}): bicos, pressão de combustível com vazão alta (bomba ou filtro) ou sensor de pressão do coletor (MAP) e de temperatura.`;
  }
  return null;
}
/** Queda na partida com a carga da mesma viagem, igual a crankText do painel: separa falta de carga de bateria fraca. */
function hlCrankText(v, flagged, restV) {
  const p = hlSocPct(restV);
  if (flagged && p != null && p < 75) {
    return `Caiu a ${fmt(v, 2)} V na partida com a bateria em ≈ ${fmt(p, 0)}% de carga. Com pouca carga essa queda é esperada e não prova bateria fraca: carregue por completo e veja as próximas partidas; abaixo de 9,6 V com ela cheia, aí é a bateria (ou o motor de partida).`;
  }
  if (flagged && p != null && p >= 90) {
    return `Caiu a ${fmt(v, 2)} V na partida com a bateria carregada (≈ ${fmt(p, 0)}%): bateria fraca ou motor de partida puxando demais. Vale o teste de carga.`;
  }
  return HL_CHECK.crank_v(v, flagged);
}
/** Bateria que vive com pouca carga com o alternador em ordem, igual a batteryText do painel. null fora disso. */
function hlBatteryText(restMedian, chargingMedian) {
  const p = hlSocPct(restMedian);
  if (p == null || p >= 75 || (chargingMedian != null && chargingMedian < 13.5)) return null;
  const ch = chargingMedian != null ? `, com o alternador carregando bem (${fmt(chargingMedian, 2)} V)` : '';
  return `A bateria vive com pouca carga: o repouso das últimas viagens fica em ${fmt(restMedian, 2)} V (≈ ${fmt(p, 0)}%)${ch}. Trajetos curtos não repõem o que a partida gasta. Uma carga completa com carregador (ou uma estrada longa) e um teste de carga dizem se a bateria ainda segura carga.`;
}
/** Texto de uma checagem: nas de mediana vale a mediana das últimas viagens; a partida usa a carga da mesma viagem. */
function hlCheckText(c, sub) {
  const rolling = HL_ROLLING.has(c.id);
  const v = rolling && c.median != null ? c.median : c.value;
  if (c.id === 'crank_v') {
    const rest = sub.checks.find((x) => x.id === 'rest_v');
    return hlCrankText(v, hlFlagged(c), rest && rest.value != null && rest.at === c.at ? rest.value : null);
  }
  const txt = HL_CHECK[c.id] ? HL_CHECK[c.id](v, hlFlagged(c)) : String(v);
  return rolling && c.median != null && c.recent > 1 ? `${txt} Mediana das últimas ${c.recent} viagens.` : txt;
}
/** Linha do padrão da parte (mistura pelas duas faixas, bateria com pouca carga) e se ela marca atenção. */
function hlPatternLine(sub) {
  const med = (id) => { const c = sub.checks.find((x) => x.id === id); return c && c.median != null ? c.median : null; };
  if (sub.id === 'mixture') { const t = hlMixtureText(med('stft_idle'), med('stft_cruise')); return t ? [t, sub.level === 'WATCH' || sub.level === 'ALERT'] : null; }
  if (sub.id === 'electric') { const t = hlBatteryText(med('rest_v'), med('charging')); return t ? [t, true] : null; }
  return null;
}
let hlData = null;
/** Partes da Saúde abertas ou fechadas pela pessoa (vale até fechar o app; o resto segue o estado). */
const hlOpen = new Map();

/** Bateria do ESP32 fora da rede do carro na última viagem: o repouso e a partida dela foram descartados. */
function hlEspBattLine(e) {
  if (!e || !e.off) return null;
  return `A bateria lida pelo ESP32 ficou ${fmt(Math.abs(e.diff), 1)} V ${e.diff < 0 ? 'abaixo' : 'acima'} da rede do carro na última viagem: repouso e partida descartados. Não é defeito do carro; confira a alimentação da placa (fusível, emendas e terra).`;
}

function hlCentralLines(c) {
  if (!c) return ['Ainda sem leitura da central.'];
  const out = [];
  if (c.mil) out.push('Luz de injeção acesa.');
  if (c.confirmed.length) out.push('Códigos confirmados: ' + c.confirmed.join(', ') + ' (veja a aba Falhas).');
  if (c.pending.length) out.push('Códigos pendentes: ' + c.pending.join(', ') + '.');
  if (!out.length) out.push('Sem luz de injeção e sem códigos.');
  if (c.incomplete && c.incomplete.length) out.push('Testes da própria central ainda não concluídos: ' + c.incomplete.join(', ') + ' (normal depois de desligar a bateria ou apagar códigos).');
  return out;
}

function renderHealth() {
  hlData = parse(bridge.getHealth(), null);
  // O assistente (app-assistente.js) carrega depois: sem ele pronto, o botão fica escondido
  $('hl-ask').hidden = !(typeof aiReady === 'function' && aiReady());
  const list = $('hl-list');
  list.textContent = '';
  if (!hlData) return;
  const order = ['NO_DATA', 'LEARNING', 'OK', 'WATCH', 'ALERT'];
  const worst = hlData.subsystems.reduce((w, s) => (order.indexOf(s.level) > order.indexOf(w) ? s.level : w), 'NO_DATA');
  $('hl-pill').textContent = HL_LEVEL[worst][0];
  $('hl-pill').className = HL_LEVEL[worst][1];
  for (const sub of hlData.subsystems) {
    // Cada parte recolhida (nome e selo à vista); só Atenção e Verificar abrem sozinhas, a não ser que a pessoa mude
    const box = document.createElement('details');
    box.className = 'health-sub';
    box.dataset.level = sub.level;
    box.open = hlOpen.has(sub.id) ? hlOpen.get(sub.id) : (sub.level === 'WATCH' || sub.level === 'ALERT');
    const head = document.createElement('summary');
    head.className = 'esp-head';
    head.addEventListener('click', () => hlOpen.set(sub.id, !box.open));
    const name = document.createElement('b');
    name.textContent = HL_SUB[sub.id] || sub.id;
    const pill = document.createElement('span');
    pill.className = HL_LEVEL[sub.level][1];
    pill.textContent = HL_LEVEL[sub.level][0];
    const side = document.createElement('span');
    side.className = 'hl-side';
    side.append(pill);
    head.append(name, side);
    const ul = document.createElement('ul');
    const lines = sub.id === 'central'
      ? hlCentralLines(hlData.central).map((t) => [t, sub.level !== 'OK'])
      : sub.checks.map((c) => {
        if (c.value == null) return [HL_EMPTY[c.id] || 'Sem dados.', false];
        const txt = hlCheckText(c, sub);
        const rep = c.flagged ? ` Fora do normal em ${c.flagged} das últimas ${c.recent} viagens.`
          : c.drift ? hlDriftText(c.id, c.drift)
            : c.level === 'LEARNING' ? ' Aprendendo o normal deste carro (5 viagens).' : '';
        return [txt + rep, c.level === 'WATCH' || c.level === 'ALERT'];
      });
    const pattern = hlPatternLine(sub);
    if (pattern) lines.push(pattern);
    const espLine = sub.id === 'electric' ? hlEspBattLine(hlData.espBatt) : null;
    if (espLine) lines.push([espLine, true]);
    for (const [t, flag] of lines) {
      const li = document.createElement('li');
      li.textContent = t;
      if (flag) li.className = 'flag';
      ul.appendChild(li);
    }
    box.append(head, ul);
    // Zerar só esta parte, dentro dela (a Central vem da própria central: não tem o que zerar)
    if (sub.id !== 'central' && sub.level !== 'NO_DATA') {
      const z = document.createElement('button');
      z.type = 'button';
      z.className = 'btn btn-small hl-zero';
      z.dataset.hlZero = sub.id;
      z.textContent = 'Zerar';
      z.setAttribute('aria-label', `Zerar ${HL_SUB[sub.id] || sub.id}`);
      box.append(z);
    }
    list.appendChild(box);
  }
}

$('hl-share').addEventListener('click', () => {
  if (!hlData) return;
  const lines = ['Saúde do carro (pré-diagnóstico do app; sugere verificar, não é diagnóstico)', ''];
  for (const sub of hlData.subsystems) {
    lines.push(`${HL_SUB[sub.id] || sub.id}: ${HL_LEVEL[sub.level][0]}`);
    if (sub.id === 'central') hlCentralLines(hlData.central).forEach((t) => lines.push('- ' + t));
    else sub.checks.filter((c) => c.value != null).forEach((c) => lines.push('- ' + hlCheckText(c, sub)));
    const pattern = sub.id === 'central' ? null : hlPatternLine(sub);
    if (pattern) lines.push('- ' + pattern[0]);
    if (sub.id === 'electric' && hlEspBattLine(hlData.espBatt)) lines.push('- ' + hlEspBattLine(hlData.espBatt));
  }
  bridge.shareHealth(lines.join('\n'));
});
$('hl-list').addEventListener('click', (e) => {
  const b = e.target.closest('[data-hl-zero]');
  if (!b) return;
  const nome = HL_SUB[b.dataset.hlZero] || b.dataset.hlZero;
  if (!confirm(`Zerar ${nome}? Só o histórico desta parte é apagado e ela volta a observar do zero; as outras continuam. Faça com o carro parado: uma viagem em andamento volta a contar.`)) return;
  okOrToast(bridge.clearHealthPart(b.dataset.hlZero), `${nome}: zerado.`);
  renderHealth();
});
/** Recomeçar todo o pré-diagnóstico: fica no ⋯ da Saúde, separado e em vermelho. */
function hlResetAll() {
  if (!confirm('Recomeçar todo o pré-diagnóstico? O histórico de todas as partes é apagado e o app volta a observar do zero (bom depois de um conserto grande). Para uma parte só, use o Zerar dela.')) return;
  okOrToast(bridge.clearHealth(), 'Pré-diagnóstico recomeçado.');
  renderHealth();
}
$('hl-more').addEventListener('click', () => actionMenu('Saúde do carro', [
  { label: 'Recomeçar tudo (depois de um conserto)', hint: 'Apaga o histórico de todas as partes', danger: true, action: hlResetAll },
]));

/* ---------------------------------------------------------------- filtro e ordem por urgência */
/** Vencidos primeiro, depois perto de vencer, sem registro e em dia; dentro de cada um, o que vence antes. */
const MT_URGENCY = { DUE: 0, SOON: 1, UNKNOWN: 2, OK: 3 };
function mtByUrgency(a, b) {
  const la = MT_URGENCY[a.status.level] ?? 2, lb = MT_URGENCY[b.status.level] ?? 2;
  if (la !== lb) return la - lb;
  const big = Number.POSITIVE_INFINITY;
  const ka = a.status.remainingKm ?? big, kb = b.status.remainingKm ?? big;
  if (ka !== kb) return ka - kb;
  const da = a.status.remainingDays ?? big, db = b.status.remainingDays ?? big;
  if (da !== db) return da - db;
  return String(a.name).localeCompare(String(b.name), 'pt-BR');
}
const MT_FILTER_LEVEL = { due: 'DUE', soon: 'SOON' };
const MT_FILTER_EMPTY = { due: 'Nenhum vencido.', soon: 'Nenhum perto de vencer.' };
/** Chips Vencidos · Perto · Todos (C5): a escolha fica em 'periodo-manutencao', que entra no backup. */
const mtFilter = periodBar($('mt-filter'), {
  key: 'manutencao', label: 'Filtrar itens e documentos', value: 'all',
  options: [{ value: 'due', label: 'Vencidos' }, { value: 'soon', label: 'Perto' }, { value: 'all', label: 'Todos' }],
  onChange: () => { mtApplyFilter('mt-list'); mtApplyFilter('doc-list'); },
});
/** Mostra só os do filtro; sem nenhum, uma linha curta no lugar (o aviso de lista vazia continua como está). */
function mtApplyFilter(listId) {
  const box = $(listId);
  const want = MT_FILTER_LEVEL[mtFilter.value()];
  const items = [...box.querySelectorAll(':scope > .mt-item')];
  let shown = 0;
  items.forEach((el) => { el.hidden = !!want && el.dataset.level !== want; if (!el.hidden) shown++; });
  let note = box.querySelector(':scope > .mt-filter-empty');
  if (!note) { note = document.createElement('p'); note.className = 'small muted mt-filter-empty'; box.append(note); }
  note.textContent = MT_FILTER_EMPTY[mtFilter.value()] || '';
  note.hidden = !items.length || shown > 0;
}

/** Histórico de um item: as 2 vezes mais recentes à vista e "Ver todos (N)" para o resto. */
function mtHistory(records, row) {
  if (!records.length) return '';
  const first = records.slice(0, 2), rest = records.slice(2);
  return html`<div class="mt-hist">${first.map(row)}${rest.length ? html`<div class="mt-hist-rest" hidden>${rest.map(row)}</div>
    <button class="btn btn-small mt-hist-all" type="button" data-mt-hist>Ver todos (${records.length})</button>` : ''}</div>`;
}
const mtRecDel = (r) => html`<button class="btn btn-small btn-danger-outline" data-mt-rdel="${r.id}" aria-label="Apagar o registro de ${dateOnly(r.timestamp)}">Apagar</button>`;

async function loadMaintenance() {
  renderHealth();
  const seq = ++mtSeq;
  const json = await nativeAsync((id) => bridge.getMaintenance(id)).catch((e) => { toast(e.message, true); return null; });
  if (seq !== mtSeq) return;
  const data = parse(json, { items: [], presets: [] });
  mtTotalKm = Number.isFinite(data.totalKm) ? data.totalKm : null;
  mtPresets = data.presets || [];
  if (data.oilOptions) mtOil = data.oilOptions;
  oilFillAll();
  if (mtEditingId == null && !$('mt-last-km').value && mtTotalKm != null) $('mt-last-km').value = Math.round(mtTotalKm);
  if (mtEditingId == null && !$('mt-last-when').value) $('mt-last-when').value = dateInput(Date.now());
  $('mt-km').textContent = mtTotalKm != null ? fmt(mtTotalKm, 0) : '--';
  const count = (lv) => data.items.filter((i) => i.status.level === lv).length;
  mtFilter.setCounts({ due: count('DUE'), soon: count('SOON'), all: data.items.length });
  docPresets = data.docPresets || [];
  docFillSelect();
  mtItems = {};
  const services = data.items.filter((i) => !isDoc(i)).sort(mtByUrgency);
  const lb = $('mt-list');
  lb.innerHTML = html`${services.length ? '' : emptyState('maint', 'Nenhum item ainda', 'Toque em "+ Novo item" e anote a próxima troca: o app avisa pelo hodômetro ou pela data.')}`;
  renderDocs(data.items.filter(isDoc).sort(mtByUrgency));
  services.forEach((it) => {
    mtItems[it.id] = it;
    const lv = MT_LEVEL[it.status.level] || MT_LEVEL.UNKNOWN;
    const last = it.records[0];
    const lastText = last ? 'última: ' + dateOnly(last.timestamp) + (last.odometerKm != null ? ' · ' + fmt(last.odometerKm, 0) + ' km' : '') : 'nunca registrado';
    const oilLife = it.oil && it.oil.lifePct != null ? `vida do óleo ${fmt(it.oil.lifePct, 0)}%` : '';
    const el = document.createElement('div');
    el.className = 'item mt-item';
    el.dataset.level = it.status.level;
    // Linha compacta (nome, selo, quando vence, Feito e ⋯); o detalhe (óleo, observação, histórico) fica recolhido
    el.innerHTML = html`<div class="mt-head"><div class="mt-main"><b class="no-num">${it.name}</b> <span class="pill ${lv.cls}">${lv.text}</span>
        <div class="small">${mtWhenText(it.status)}</div></div>
      <div class="mt-acts"><button class="btn btn-small btn-primary" data-mt-done="${it.id}" aria-haspopup="dialog">Feito</button>
        <button class="btn btn-small btn-kebab" data-mt-more="${it.id}" aria-label="Mais ações de ${it.name}" aria-haspopup="dialog">⋯</button></div></div>
      <details class="more mt-detail"><summary>Detalhes <span class="more-state">${[oilLife, lastText].filter(Boolean).join(' · ')}</span></summary>
        <div class="kv"><span>${lastText}</span></div>
        ${oilBlock(it, lv.cls)}
        ${it.notes ? html`<div class="small muted no-num">${it.notes}</div>` : ''}
        ${mtHistory(it.records, (r) => html`<div class="kv mt-rec"><span>${dateOnly(r.timestamp)}</span><span>${r.odometerKm != null ? fmt(r.odometerKm, 0) + ' km' : 'sem km'}</span>${r.oilViscosity || r.oilBase ? html`<span class="no-num">${[r.oilViscosity, oilBaseLabel(r.oilBase)].filter(Boolean).join(' ')}</span>` : ''}
          <span>${r.cost != null ? 'R$ ' + fmt(r.cost, 2) : ''}</span><span class="no-num">${r.notes || ''}</span>${mtRecDel(r)}</div>`)}
      </details>`;
    lb.appendChild(el);
  });
  mtApplyFilter('mt-list');
  // Depois da lista: os itens do manual que já estão nela ficam apagados
  mtFillSelect();
}

/* ---------------------------------------------------------------- documentos do carro */
/* Licenciamento, IPVA, seguro, CNH: vencem só pela data. Ficam na mesma lista da manutenção (tipo "document"), então
   o aviso, o backup e o envio ao painel são os mesmos. */
function renderDocs(docs) {
  const box = $('doc-list');
  box.innerHTML = html`${docs.length ? '' : emptyState('file', 'Nenhum documento ainda', 'Toque em "+ Novo documento" e anote o vencimento do licenciamento, do IPVA, do seguro e da CNH: o app avisa 30 dias antes.')}`;
  docs.forEach((it) => {
    mtItems[it.id] = it;
    const lv = MT_LEVEL[it.status.level] || MT_LEVEL.UNKNOWN;
    const last = it.records[0];
    const lastText = (last ? 'renovado em ' + dateOnly(last.timestamp) : 'sem renovação anotada') + (it.intervalMonths ? ' · renova a cada ' + it.intervalMonths + (it.intervalMonths > 1 ? ' meses' : ' mês') : '');
    const el = document.createElement('div');
    el.className = 'item mt-item';
    el.dataset.level = it.status.level;
    el.innerHTML = html`<div class="mt-head"><div class="mt-main"><b class="no-num">${it.name}</b> <span class="pill ${lv.cls}">${it.status.level === 'UNKNOWN' ? 'Sem vencimento' : lv.text}</span>
        <div class="small">${mtWhenText(it.status)}</div></div>
      <div class="mt-acts"><button class="btn btn-small btn-primary" data-doc-renew="${it.id}" aria-haspopup="dialog">Renovado</button>
        <button class="btn btn-small btn-kebab" data-doc-more="${it.id}" aria-label="Mais ações de ${it.name}" aria-haspopup="dialog">⋯</button></div></div>
      <details class="more mt-detail"><summary>Detalhes <span class="more-state">${lastText}</span></summary>
        <div class="kv"><span>${lastText}</span></div>
        ${it.notes ? html`<div class="small muted no-num">${it.notes}</div>` : ''}
        ${mtHistory(it.records, (r) => html`<div class="kv mt-rec"><span>${dateOnly(r.timestamp)}</span><span>${r.cost != null ? 'R$ ' + fmt(r.cost, 2) : ''}</span><span class="no-num">${r.notes || ''}</span>${mtRecDel(r)}</div>`)}
      </details>`;
    box.appendChild(el);
  });
  mtApplyFilter('doc-list');
}

/* ---------------------------------------------------------------- formulários sob demanda (folha) */
/**
 * Leva um formulário da Manutenção (os de #mt-forms-home) para a folha e o devolve ao fechar, por qualquer caminho.
 * Os ids não mudam: a lógica dos formulários segue a mesma. onClose limpa o estado (edição, registro em andamento).
 * Abrir antes de preencher: abrir fecha a folha anterior, e o onClose dela poderia limpar o que acabou de ser posto.
 */
function mtOpenForm(formId, title, onClose) {
  const form = $(formId);
  openSheet({
    title,
    tall: true,
    build(body) { body.append(form); },
    onClose() { $('mt-forms-home').append(form); if (onClose) onClose(); },
  });
}
/** Fecha a folha se ela estiver com este formulário (depois de salvar). */
const mtCloseForm = (formId) => { if ($(formId).closest('#app-sheet')) closeSheet(); };

function docFillSelect() {
  const sel = $('doc-sel');
  const cur = sel.value;
  sel.textContent = '';
  const add = (v, t) => { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); };
  add('', 'Escolha o documento…');
  docPresets.forEach((p, i) => add(String(i), p.name));
  add(MT_OUTRO, 'Outro…');
  if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;
}

$('doc-sel').addEventListener('change', () => {
  const v = $('doc-sel').value;
  $('doc-name-wrap').hidden = v !== MT_OUTRO;
  const p = v !== '' && v !== MT_OUTRO ? docPresets[Number(v)] : null;
  if (p) {
    $('doc-months').value = p.intervalMonths || '';
    if (!$('doc-notes').value && p.notes) $('doc-notes').value = p.notes;
  }
});

function docResetForm() {
  docEditingId = null;
  ['doc-name', 'doc-notes', 'doc-next', 'doc-months'].forEach((id) => { $(id).value = ''; });
  $('doc-sel').value = '';
  $('doc-sel').disabled = false;
  $('doc-name-wrap').hidden = true;
  $('doc-form-title').textContent = 'Novo documento';
}

$('doc-save').addEventListener('click', async () => {
  const v = $('doc-sel').value;
  const p = v !== '' && v !== MT_OUTRO ? docPresets[Number(v)] : null;
  const name = docEditingId != null || v === MT_OUTRO ? $('doc-name').value.trim() : (p ? p.name : '');
  if (!name) { toast('Escolha o documento ou dê um nome.', true); return; }
  const nextAt = fromDateInput($('doc-next').value);
  if (!nextAt) { toast('Informe a data de vencimento.', true); return; }
  const body = { kind: 'document', id: docEditingId, name, notes: $('doc-notes').value.trim(), nextAt, months: numOrNull($('doc-months').value) };
  const vencido = nextAt < Date.now();
  const ok = (docEditingId == null ? 'Documento salvo' : 'Documento alterado') + (vencido ? '. Ele já está vencido: aparece em vermelho e o app vai lembrar você.' : '');
  if (await mtCall((id) => bridge.saveMaintenanceItem(id, JSON.stringify(body)), ok)) { docResetForm(); mtCloseForm('doc-form'); }
});
$('doc-cancel').addEventListener('click', () => { docResetForm(); mtCloseForm('doc-form'); });
/** "+ Novo documento": o rascunho de um documento novo fica para a próxima vez; uma edição não. */
function docOpenNew() {
  mtOpenForm('doc-form', 'Novo documento', () => { if (docEditingId != null) docResetForm(); });
  if (docEditingId != null) docResetForm();
  $('doc-sel').focus();
}
$('doc-new').addEventListener('click', docOpenNew);
function docOpenEdit(it) {
  mtOpenForm('doc-form', 'Editar documento', docResetForm);
  docEditingId = it.id;
  $('doc-sel').value = MT_OUTRO;
  $('doc-sel').disabled = true;
  $('doc-name-wrap').hidden = false;
  $('doc-name').value = it.name;
  $('doc-notes').value = it.notes || '';
  $('doc-next').value = it.status.nextAt ? dateInput(it.status.nextAt) : '';
  $('doc-months').value = it.intervalMonths || '';
  $('doc-form-title').textContent = 'Editar documento';
  $('doc-name').focus();
}

function docOpenRenew(it) {
  mtOpenForm('doc-rec-form', 'Documento renovado', () => { docRenewingId = null; });
  docRenewingId = it.id;
  $('doc-rec-name').textContent = it.name;
  $('doc-rec-when').value = dateInput(Date.now());
  // Novo vencimento sugerido: o antigo (ou hoje, se já venceu há muito) mais o "renova a cada"
  const base = it.status.nextAt || Date.now();
  $('doc-rec-next').value = it.intervalMonths ? dateInput(addMonthsMs(base, it.intervalMonths)) : '';
  $('doc-rec-cost').value = '';
  $('doc-rec-notes').value = '';
  $('doc-rec-next').focus();
}
$('doc-rec-cancel').addEventListener('click', () => { docRenewingId = null; mtCloseForm('doc-rec-form'); });
$('doc-rec-save').addEventListener('click', async () => {
  if (docRenewingId == null) return;
  const nextAt = fromDateInput($('doc-rec-next').value);
  if (!nextAt) { toast('Informe o novo vencimento.', true); return; }
  const body = { itemId: docRenewingId, timestamp: doneDateInput($('doc-rec-when').value), nextAt, cost: numOrNull($('doc-rec-cost').value), notes: $('doc-rec-notes').value.trim() };
  if (await mtCall((id) => bridge.addMaintenanceRecord(id, JSON.stringify(body)), 'Renovação registrada')) {
    docRenewingId = null;
    mtCloseForm('doc-rec-form');
  }
});

/* ---------------------------------------------------------------- novo item / edição */
/** Mais de um item marcado (contando o "Outro"): a próxima troca de cada um sai do intervalo do manual. */
const mtMulti = () => mtChecked().length + (mtOutro() ? 1 : 0) > 1;

$('mt-sel').addEventListener('change', () => {
  if (mtEditingId != null) { $('mt-edit-hint').hidden = !mtExtras().length; return; }
  const sel = mtChecked();
  const outro = mtOutro();
  const multi = mtMulti();
  $('mt-name-wrap').hidden = !outro;
  $('mt-multi-hint').hidden = !multi;
  $('mt-next-wrap').hidden = multi && !outro;
  $('mt-notes-wrap').hidden = multi && !outro;
  $('mt-wear-wrap').hidden = multi;
  if (multi) {
    // Vários: o óleo do manual entra com a vida pelo uso; o "Outro" usa a próxima troca e a observação do formulário
    const oil = sel.map((i) => mtPresets[i]).find((p) => p && p.wear === WEAR_OIL);
    $('mt-wear').checked = !!oil;
    $('mt-oil-spec-visc').value = (oil && mtOil.viscosities.includes(oil.oilViscosity)) ? oil.oilViscosity : '';
    $('mt-oil-spec-api').value = (oil && oil.oilApiMin) || '';
    if (oil && oil.oilViscosity && !$('mt-oil-visc').value && mtOil.viscosities.includes(oil.oilViscosity)) $('mt-oil-visc').value = oil.oilViscosity;
    if (!outro) mtNext.set({});
    mtOilShow();
    return;
  }
  const p = sel.length === 1 && !outro ? mtPresets[sel[0]] : null;
  if (p) {
    // Sugestão do manual: o mecânico pode passar outro número, é só trocar
    mtNext.set({ km: p.intervalKm, months: p.intervalMonths });
    if (!$('mt-notes').value && p.notes) $('mt-notes').value = p.notes;
  }
  // O item do óleo do manual já vem com a vida pelo uso e o óleo pedido; a caixa só aparece para ele (ou no "Outro")
  $('mt-wear').checked = !!(p && p.wear === WEAR_OIL);
  $('mt-wear-wrap').hidden = !(outro || (p && p.wear === WEAR_OIL));
  $('mt-oil-spec-visc').value = (p && p.oilViscosity && mtOil.viscosities.includes(p.oilViscosity)) ? p.oilViscosity : '';
  $('mt-oil-spec-api').value = (p && p.oilApiMin) || '';
  if (p && p.oilViscosity && !$('mt-oil-visc').value && mtOil.viscosities.includes(p.oilViscosity)) $('mt-oil-visc').value = p.oilViscosity;
  mtOilShow();
});

function mtResetForm() {
  mtEditingId = null;
  ['mt-name', 'mt-notes', 'mt-last-cost'].forEach((id) => { $(id).value = ''; });
  mtFillSelect([]);
  $('mt-sel-label').textContent = 'Itens feitos (um ou mais)';
  $('mt-edit-hint').hidden = true;
  $('mt-name-wrap').hidden = true;
  $('mt-multi-hint').hidden = true;
  ['mt-next-wrap', 'mt-notes-wrap'].forEach((id) => { $(id).hidden = false; });
  $('mt-wear-wrap').hidden = true;
  $('mt-last-when').value = dateInput(Date.now());
  $('mt-last-km').value = mtTotalKm != null ? Math.round(mtTotalKm) : '';
  mtNext.set({});
  $('mt-wear').checked = false;
  ['mt-oil-spec-visc', 'mt-oil-spec-api', 'mt-oil-visc', 'mt-oil-base', 'mt-oil-api'].forEach((id) => { $(id).value = ''; });
  $('mt-form-title').textContent = 'Novo item de manutenção';
  $('mt-last-wrap').hidden = false;
  mtOilShow();
}

async function mtCall(call, okText) {
  const r = parse(await nativeAsync(call).catch((e) => JSON.stringify({ ok: false, error: e.message })), { ok: false, error: 'erro' });
  if (!r.ok) { toast(r.error || 'Não foi possível salvar', true); return null; }
  if (okText) toast(okText);
  loadMaintenance();
  return r;
}

/** Próxima troca pelo intervalo (manual ou do item), a partir de uma vez feita: {nextKm, nextAt}, ou null sem intervalo. */
function mtNextFrom(intervalKm, intervalMonths, km, at) {
  const nextKm = intervalKm > 0 && km != null ? Math.round(km + intervalKm) : null;
  const nextAt = intervalMonths > 0 && at ? addMonthsMs(at, intervalMonths) : null;
  return nextKm == null && nextAt == null ? null : { nextKm, nextAt };
}

/** Chama a ponte e devolve {ok, error}, sem recarregar a lista (quem chama recarrega uma vez no fim). */
const mtCallQuiet = async (call) => parse(await nativeAsync(call).catch((e) => JSON.stringify({ ok: false, error: e.message })), { ok: false, error: 'erro' });

/** Cria vários itens de uma vez, com a mesma última vez; cada um com a próxima troca pelo seu intervalo. */
async function mtSaveMany(presets, withOther) {
  const lastAt = doneDateInput($('mt-last-when').value);
  const lastKm = numOrNull($('mt-last-km').value);
  const cost = numOrNull($('mt-last-cost').value);
  const bodies = presets.map((p, i) => {
    const next = mtNextFrom(p.intervalKm, p.intervalMonths, lastKm, lastAt);
    // O custo do serviço fica só no primeiro item, para não somar em dobro
    const b = { name: p.name, notes: p.notes || '', lastAt, lastKm, cost: i === 0 ? cost : null, ...(next || {}) };
    if (p.wear === WEAR_OIL) {
      Object.assign(b, {
        wear: WEAR_OIL, itemOilViscosity: $('mt-oil-spec-visc').value || null, itemOilApiMin: $('mt-oil-spec-api').value || null,
        oilViscosity: $('mt-oil-visc').value || null, oilBase: $('mt-oil-base').value || null, oilApi: $('mt-oil-api').value || null,
      });
    }
    return b;
  });
  if (withOther) {
    const name = $('mt-name').value.trim();
    if (!name) { toast('Dê um nome ao item "Outro".', true); return null; }
    bodies.push({ name, notes: $('mt-notes').value.trim(), lastAt, lastKm, cost: bodies.length ? null : cost, ...mtNext.read() });
  }
  const falhas = [];
  for (const b of bodies) {
    const r = await mtCallQuiet((id) => bridge.saveMaintenanceItem(id, JSON.stringify(b)));
    if (!r.ok) falhas.push(`${b.name}: ${r.error || 'erro'}`);
  }
  return { criados: bodies.length - falhas.length, total: bodies.length, falhas };
}

function mtItemName() {
  if (mtEditingId != null || mtOutro()) return $('mt-name').value.trim();
  const sel = mtChecked();
  return sel.length === 1 && mtPresets[sel[0]] ? mtPresets[sel[0]].name : '';
}

$('mt-save').addEventListener('click', async () => {
  if (mtEditingId == null && mtMulti()) {
    if (numOrNull($('mt-last-km').value) == null) { toast('Informe o km da última vez (o hodômetro de hoje, se não lembrar).', true); return; }
    const r = await mtSaveMany(mtChecked().map((i) => mtPresets[i]).filter(Boolean), mtOutro());
    if (!r) return;
    if (r.falhas.length) toast(`${r.criados} de ${r.total} itens criados. ${r.falhas.join(' · ')}`, true);
    else toast(`${r.criados} itens criados com a mesma última vez.`);
    if (r.criados) { mtResetForm(); mtCloseForm('mt-form'); }
    loadMaintenance();
    return;
  }
  const name = mtItemName();
  if (!name) { toast('Escolha o item ou dê um nome.', true); return; }
  if (mtEditingId == null && numOrNull($('mt-last-km').value) == null) { toast('Informe o km da última vez (o hodômetro de hoje, se não lembrar).', true); return; }
  const body = { id: mtEditingId, name, notes: $('mt-notes').value.trim(), ...mtNext.read() };
  if ($('mt-wear').checked) {
    body.wear = WEAR_OIL;
    body.itemOilViscosity = $('mt-oil-spec-visc').value || null;
    body.itemOilApiMin = $('mt-oil-spec-api').value || null;
  }
  if (mtEditingId == null) {
    body.lastAt = doneDateInput($('mt-last-when').value);
    body.lastKm = numOrNull($('mt-last-km').value);
    body.cost = numOrNull($('mt-last-cost').value);
    if (body.wear) Object.assign(body, { oilViscosity: $('mt-oil-visc').value || null, oilBase: $('mt-oil-base').value || null, oilApi: $('mt-oil-api').value || null });
  }
  // Próxima troca já passada (pela data ou pelo km de hoje): cadastra assim mesmo e avisa que já está vencido
  const vencido = (body.nextAt && body.nextAt < Date.now()) || (body.nextKm != null && mtTotalKm != null && body.nextKm <= mtTotalKm);
  const ok = (mtEditingId == null ? 'Item criado' : 'Item alterado') + (vencido ? '. Ele já está vencido: aparece em vermelho e o app vai lembrar você.' : '');
  // Na edição, os outros itens escolhidos viram itens novos com a mesma última vez deste
  const extras = mtEditingId != null ? mtExtras().map((i) => mtPresets[i]).filter(Boolean) : [];
  if (!extras.length) {
    if (await mtCall((id) => bridge.saveMaintenanceItem(id, JSON.stringify(body)), ok)) { mtResetForm(); mtCloseForm('mt-form'); }
    return;
  }
  const r0 = await mtCallQuiet((id) => bridge.saveMaintenanceItem(id, JSON.stringify(body)));
  if (!r0.ok) { toast(r0.error || 'Não foi possível salvar', true); return; }
  const r = await mtSaveMany(extras, false);
  if (r.falhas.length) toast(`Item alterado; ${r.criados} de ${r.total} itens novos criados. ${r.falhas.join(' · ')}`, true);
  else toast(`Item alterado e ${r.criados === 1 ? '1 item novo criado' : `${r.criados} itens novos criados`} com a mesma última vez.`);
  mtResetForm();
  mtCloseForm('mt-form');
  loadMaintenance();
});
$('mt-cancel').addEventListener('click', () => { if (mtEditingId != null) mtResetForm(); mtCloseForm('mt-form'); });
/** "+ Novo item": o rascunho de um item novo fica para a próxima vez; uma edição em aberto é descartada. */
function mtOpenNew() {
  mtOpenForm('mt-form', 'Novo item de manutenção', () => { if (mtEditingId != null) mtResetForm(); });
  if (mtEditingId != null) mtResetForm();
  $('mt-sel').focus();
}
$('mt-new').addEventListener('click', mtOpenNew);
/** Editar: o mesmo formulário preenchido; o select fica, com o próprio item escolhido (se for do manual). */
function mtOpenEdit(it) {
  mtOpenForm('mt-form', 'Editar item', mtResetForm);
  mtEditingId = it.id;
  const own = mtOwnPreset();
  mtFillSelect(own >= 0 ? [String(own)] : []);
  $('mt-sel-label').textContent = 'Itens feitos (este e outros feitos junto)';
  $('mt-edit-hint').hidden = true;
  $('mt-last-cost').value = '';
  $('mt-multi-hint').hidden = true;
  ['mt-next-wrap', 'mt-notes-wrap'].forEach((id) => { $(id).hidden = false; });
  // A vida do óleo pelo uso só no óleo (ou num item próprio, fora do manual, que pode ser o óleo)
  $('mt-wear-wrap').hidden = !(it.wear === WEAR_OIL || own < 0);
  $('mt-name-wrap').hidden = false;
  $('mt-name').value = it.name;
  $('mt-notes').value = it.notes || '';
  // a base do "daqui a" é a última vez registrada
  const last = it.records[0];
  $('mt-last-when').value = last ? dateInput(last.timestamp) : dateInput(Date.now());
  $('mt-last-km').value = last && last.odometerKm != null ? Math.round(last.odometerKm) : (mtTotalKm != null ? Math.round(mtTotalKm) : '');
  mtNext.set({ nextKmV: it.status.nextKm, nextAtV: it.setNextAt || (it.intervalMonths ? it.status.nextAt : null) });
  $('mt-form-title').textContent = 'Editar item';
  $('mt-last-wrap').hidden = true;
  $('mt-wear').checked = it.wear === WEAR_OIL;
  $('mt-oil-spec-visc').value = mtOil.viscosities.includes(it.oilViscosity) ? it.oilViscosity : '';
  $('mt-oil-spec-api').value = it.oilApiMin || '';
  mtOilShow();
  $('mt-name').focus();
}

/* ---------------------------------------------------------------- feito (registro) */
function mtOpenRecord(it) {
  mtOpenForm('mt-rec-form', 'Registrar serviço feito', () => { mtRecordingId = null; });
  mtRecordingId = it.id;
  $('mt-rec-name').textContent = it.name;
  $('mt-rec-when').value = dateInput(Date.now());
  $('mt-rec-km').value = mtTotalKm != null ? Math.round(mtTotalKm) : '';
  $('mt-rec-cost').value = '';
  $('mt-rec-notes').value = '';
  // Sugere o mesmo intervalo da vez anterior; o mecânico pode passar outro
  mtRecNext.set({ km: it.intervalKm, months: it.intervalMonths });
  // Troca de óleo: o óleo colocado, sugerindo o da vez anterior
  const oil = it.wear === WEAR_OIL;
  $('mt-rec-oil').hidden = !oil;
  if (oil) {
    const prev = it.records[0] || {};
    $('mt-rec-oil-visc').value = prev.oilViscosity || (mtOil.viscosities.includes(it.oilViscosity) ? it.oilViscosity : '');
    $('mt-rec-oil-base').value = prev.oilBase || '';
    $('mt-rec-oil-api').value = prev.oilApi || '';
    $('mt-rec-oil-hint').textContent = oilSpecText(it) ? `O manual pede ${oilSpecText(it)}.` : '';
  }
  // Outros itens feitos na mesma vez (troca de óleo com os filtros, por exemplo)
  const outros = Object.values(mtItems).filter((o) => !isDoc(o) && o.id !== it.id);
  const lista = $('mt-rec-also-list');
  lista.textContent = '';
  outros.forEach((o) => lista.appendChild(mtOption(String(o.id), o.name)));
  mtSelChips('mt-rec-also-list');
  $('mt-rec-also').hidden = !outros.length;
  $('mt-rec-km').focus();
}

/** Intervalo de um item já cadastrado: o guardado ou, sem ele, o trecho entre a última vez e a próxima troca. */
function mtItemInterval(o) {
  const last = o.records[0];
  let km = o.intervalKm;
  if (!(km > 0) && o.status.nextKm != null && last && last.odometerKm != null) km = o.status.nextKm - last.odometerKm;
  let months = o.intervalMonths;
  if (!(months > 0) && o.status.nextAt && last) months = Math.round((o.status.nextAt - last.timestamp) / (30.44 * 864e5));
  return { km: km > 0 ? km : null, months: months > 0 ? months : null };
}
$('mt-rec-cancel').addEventListener('click', () => { mtRecordingId = null; mtCloseForm('mt-rec-form'); });
$('mt-rec-save').addEventListener('click', async () => {
  if (mtRecordingId == null) return;
  if (numOrNull($('mt-rec-km').value) == null) { toast('Informe o km do hodômetro.', true); return; }
  const body = {
    itemId: mtRecordingId, timestamp: doneDateInput($('mt-rec-when').value), odometerKm: numOrNull($('mt-rec-km').value),
    cost: numOrNull($('mt-rec-cost').value), notes: $('mt-rec-notes').value.trim(), ...mtRecNext.read(),
  };
  if (!$('mt-rec-oil').hidden) {
    Object.assign(body, { oilViscosity: $('mt-rec-oil-visc').value || null, oilBase: $('mt-rec-oil-base').value || null, oilApi: $('mt-rec-oil-api').value || null });
  }
  const also = [...$('mt-rec-also-list').selectedOptions].map((o) => mtItems[o.value]).filter(Boolean);
  if (!also.length) {
    if (await mtCall((id) => bridge.addMaintenanceRecord(id, JSON.stringify(body)), 'Serviço registrado')) {
      mtRecordingId = null;
      mtCloseForm('mt-rec-form');
    }
    return;
  }
  // Vários itens na mesma vez: o principal com o formulário inteiro; os outros com a mesma data, km e observação
  const first = await mtCallQuiet((id) => bridge.addMaintenanceRecord(id, JSON.stringify(body)));
  if (!first.ok) { toast(first.error || 'Não foi possível salvar', true); return; }
  const falhas = [];
  for (const o of also) {
    const iv = mtItemInterval(o);
    const next = mtNextFrom(iv.km, iv.months, body.odometerKm, body.timestamp);
    if (!next) { falhas.push(`${o.name}: sem intervalo para calcular a próxima troca (registre pelo Feito dele)`); continue; }
    const b = { itemId: o.id, timestamp: body.timestamp, odometerKm: body.odometerKm, notes: body.notes, ...next };
    if (o.wear === WEAR_OIL) {
      const prev = o.records[0] || {};
      Object.assign(b, { oilViscosity: prev.oilViscosity || null, oilBase: prev.oilBase || null, oilApi: prev.oilApi || null });
    }
    const r = await mtCallQuiet((id) => bridge.addMaintenanceRecord(id, JSON.stringify(b)));
    if (!r.ok) falhas.push(`${o.name}: ${r.error || 'erro'}`);
  }
  const total = also.length + 1 - falhas.length;
  if (falhas.length) toast(`${total} de ${also.length + 1} serviços registrados. ${falhas.join(' · ')}`, true);
  else toast(`${total} serviços registrados na mesma vez.`);
  mtRecordingId = null;
  mtCloseForm('mt-rec-form');
  loadMaintenance();
});

/* ---------------------------------------------------------------- ações das listas (itens e documentos) */
function mtAskDelete(it) {
  if (confirm(`Apagar "${it.name}" e o histórico dele?`)) mtCall((id) => bridge.deleteMaintenanceItem(id, Number(it.id)), 'Item apagado');
}
function mtListClick(e) {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.docRenew) docOpenRenew(mtItems[b.dataset.docRenew]);
  if (b.dataset.mtDone) mtOpenRecord(mtItems[b.dataset.mtDone]);
  // ⋯ de cada item: Editar e, separado em vermelho, Apagar (C4)
  if (b.dataset.mtMore) {
    const it = mtItems[b.dataset.mtMore];
    actionMenu(it.name, [
      { label: 'Editar', hint: 'Nome, próxima troca, observação e outros feitos junto', action: () => mtOpenEdit(it) },
      { label: 'Apagar', hint: 'O item e o histórico dele', danger: true, action: () => mtAskDelete(it) },
    ]);
  }
  if (b.dataset.docMore) {
    const it = mtItems[b.dataset.docMore];
    actionMenu(it.name, [
      { label: 'Editar', hint: 'Nome, vencimento e observação', action: () => docOpenEdit(it) },
      { label: 'Apagar', hint: 'O documento e as renovações dele', danger: true, action: () => mtAskDelete(it) },
    ]);
  }
  // Histórico: "Ver todos" mostra o resto e some
  if (b.hasAttribute('data-mt-hist')) {
    const rest = b.parentElement.querySelector('.mt-hist-rest');
    if (rest) rest.hidden = false;
    b.remove();
  }
  if (b.dataset.mtRdel && confirm('Apagar este registro?')) {
    mtCall((id) => bridge.deleteMaintenanceRecord(id, Number(b.dataset.mtRdel)), 'Registro apagado');
  }
}
$('mt-list').addEventListener('click', mtListClick);
$('doc-list').addEventListener('click', mtListClick);

mtResetForm();
docResetForm();

/* ---------------------------------------------------------------- aviso de manutenção no alto do app */
/* Ao abrir o app (no máximo a cada 12 h) e durante a captura, quando o km lido faz um item vencer: uma faixa no
   alto com o item, "Ver na Manutenção" e o ✕. Fecha sozinha em 10 s. A notificação diária do Android continua. */
const MT_AVISO_KEY = 'manutencao.avisoEm';
const MT_AVISO_INTERVALO_MS = 12 * 3600e3;
const MT_AVISO_DURA_MS = 10000;
const mtAvisados = new Set();
let mtAvisoTimer = 0;

function mtEsconderAviso() {
  clearTimeout(mtAvisoTimer);
  $('mt-aviso').hidden = true;
}

function mtMostrarAviso(itens, vencidos) {
  const primeiro = itens[0];
  $('mt-aviso').classList.toggle('due', vencidos);
  const doc = isDoc(primeiro);
  $('mt-aviso-titulo').textContent = vencidos ? (doc ? 'Documento vencido' : 'Manutenção vencida') : (doc ? 'Documento perto de vencer' : 'Manutenção perto de vencer');
  $('mt-aviso-texto').textContent = `${primeiro.name}: ${mtWhenText(primeiro.status)}` + (itens.length > 1 ? ` (e mais ${itens.length - 1})` : '');
  // Recomeça a barra de tempo
  const barra = $('mt-aviso-barra');
  barra.classList.remove('correndo');
  void barra.offsetWidth;
  barra.classList.add('correndo');
  $('mt-aviso').hidden = false;
  clearTimeout(mtAvisoTimer);
  mtAvisoTimer = setTimeout(mtEsconderAviso, MT_AVISO_DURA_MS);
}

async function mtConferirAvisos(origem) {
  const data = parse(await nativeAsync((id) => bridge.getMaintenance(id)).catch(() => null), null);
  if (!data || !Array.isArray(data.items)) return;
  const due = data.items.filter((i) => i.status.level === 'DUE');
  if (origem === 'abrir') {
    const soon = data.items.filter((i) => i.status.level === 'SOON');
    due.forEach((i) => mtAvisados.add(i.id));
    if (!due.length && !soon.length) return;
    let ultimo = 0;
    try { ultimo = Number(localStorage.getItem(MT_AVISO_KEY)) || 0; } catch (e) { /* sem armazenamento: avisa */ }
    if (Date.now() - ultimo < MT_AVISO_INTERVALO_MS) return;
    try { localStorage.setItem(MT_AVISO_KEY, String(Date.now())); } catch (e) { /* idem */ }
    mtMostrarAviso(due.length ? due : soon, due.length > 0);
    return;
  }
  // Durante a captura: só o que acabou de vencer com o km lido agora
  const novos = due.filter((i) => !mtAvisados.has(i.id));
  novos.forEach((i) => mtAvisados.add(i.id));
  if (novos.length) mtMostrarAviso(novos, true);
}

$('mt-aviso-fechar').addEventListener('click', mtEsconderAviso);
$('mt-aviso-ver').addEventListener('click', () => {
  mtEsconderAviso();
  const aba = document.querySelector('.tab[data-tab="maint"]');
  if (aba) aba.click();
});
setInterval(() => { if (lastState && lastState.running) mtConferirAvisos('captura').catch(() => {}); }, 90000);
