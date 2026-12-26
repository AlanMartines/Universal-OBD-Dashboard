// Saúde do carro ao longo do tempo: leitura em texto e dados dos gráficos a partir do resumo diário da API, e o
// pré-diagnóstico do app decidido aqui com as mesmas regras dele (health-rules.json, cópia do arquivo do app) a partir
// das observações de cada viagem. Cada achado diz o que olhar, sem dar diagnóstico fechado.
import { readFileSync } from 'node:fs';

/** Regras do pré-diagnóstico, iguais às do app (um teste confere a cópia com o arquivo do app). */
export const HEALTH_RULES = JSON.parse(readFileSync(new URL('./health-rules.json', import.meta.url), 'utf8'));

const RECENT_DAYS = 14;
const MIN_DAYS = 3;
const DAY_MS = 86_400_000;

const avg = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
/** Mediana como a do app (HealthMonitor.median). */
export function median(list) {
  const s = [...list].sort((a, b) => a - b);
  if (!s.length) return null;
  return s.length % 2 === 1 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}
const nf = (v, d = 1) => v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });

/** Média de um campo nos dias que o têm, entre os índices [from, to). */
function mean(days, key, from = 0, to = days.length) {
  return avg(days.slice(from, to).map((d) => d[key]).filter((v) => v != null && Number.isFinite(v)));
}
function count(days, key, from = 0, to = days.length) {
  return days.slice(from, to).filter((d) => d[key] != null).length;
}

/**
 * Achados dos últimos 14 dias com dados. level: ok | warn | bad | info (o selo usa ícone + texto, nunca só cor).
 * [days] em ordem de data, como a API devolve. Os limites são os do pré-diagnóstico do app (health-rules.json) e, na
 * temperatura, os do perfil do carro ([limits] com dash.fan2C e dash.criticalC), para nunca contradizer o estado dele.
 */
export function healthFindings(days, limits = null, rules = HEALTH_RULES) {
  const recentFrom = Math.max(0, days.length - RECENT_DAYS);
  const out = [];
  const add = (topic, level, text) => out.push({ topic, level, text });
  const enough = (key) => count(days, key, recentFrom) >= MIN_DAYS;
  const fmt = (v, d = 1) => nf(v, d);
  const L = rules.limits;

  if (enough('stftWarmAvg')) {
    // Como no app: vale a mediana dos últimos dias (a correção varia muito de um dia para outro), contra ±15 %
    const limit = rules.rollingRules.stft_cruise;
    const lastDays = days.slice(recentFrom).map((d) => d.stftWarmAvg).filter((v) => v != null && Number.isFinite(v)).slice(-rules.repeatWindow);
    const s = median(lastDays);
    const mean14 = mean(days, 'stftWarmAvg', recentFrom);
    const before = count(days, 'stftWarmAvg', 0, recentFrom) >= MIN_DAYS ? mean(days, 'stftWarmAvg', 0, recentFrom) : null;
    if (s > limit) add('Mistura', 'warn', `A injeção está acrescentando ${fmt(s)}% de combustível (mediana dos últimos dias; mistura pobre). Vale olhar entrada de ar falso, bicos e filtro de combustível.`);
    else if (s < -limit) add('Mistura', 'warn', `A injeção está tirando ${fmt(-s)}% de combustível (mediana dos últimos dias; mistura rica). Vale olhar filtro de ar, sonda lambda e pressão de combustível.`);
    else add('Mistura', 'ok', `Correção de combustível em ${fmt(s)}% (mediana dos últimos dias), dentro do normal (±${fmt(limit, 0)}%).`);
    if (before != null && Math.abs(mean14 - before) >= 4) {
      add('Mistura', 'info', `A correção mudou de ${fmt(before)}% para ${fmt(mean14)}% em relação às semanas anteriores. Troca de combustível (etanol × gasolina) também mexe nisso.`);
    }
  }

  if (enough('voltsOffAvg')) {
    const v = mean(days, 'voltsOffAvg', recentFrom);
    const low = Math.min(...days.slice(recentFrom).map((d) => d.voltsOffMin).filter((x) => x != null));
    const lowText = Number.isFinite(low) ? ` (mínima ${fmt(low, 2)} V)` : '';
    if (v < L.restLowV) add('Bateria', 'warn', `Bateria com o motor desligado em ${fmt(v, 2)} V${lowText}: carga baixa. Teste a bateria.`);
    else if (v < 12.4) add('Bateria', 'ok', `Bateria com o motor desligado em ${fmt(v, 2)} V, um pouco abaixo do ideal (12,4 V ou mais).`);
    else add('Bateria', 'ok', `Bateria com o motor desligado em ${fmt(v, 2)} V.`);
  }

  if (enough('voltsRunningAvg')) {
    const v = mean(days, 'voltsRunningAvg', recentFrom);
    if (v < L.chargeLowV) add('Alternador', 'warn', `Com o motor ligado, a tensão fica em ${fmt(v, 2)} V: o alternador pode não estar carregando bem (o normal é 13,5 a 14,7 V).`);
    else if (v > L.chargeSevereV) add('Alternador', 'bad', `Com o motor ligado, a tensão fica em ${fmt(v, 2)} V, muito acima do normal: verifique o regulador do alternador logo (sobrecarga estraga a bateria).`);
    else if (v > L.chargeHighV) add('Alternador', 'warn', `Com o motor ligado, a tensão fica em ${fmt(v, 2)} V, acima do normal: verifique o regulador do alternador.`);
    else add('Alternador', 'ok', `Carga com o motor ligado em ${fmt(v, 2)} V.`);
  }

  if (enough('coolantWarmAvg')) {
    const critical = limits?.['dash.criticalC'] ?? L.criticalC;
    const fan2 = limits?.['dash.fan2C'] ?? L.fan2C;
    const t = mean(days, 'coolantWarmAvg', recentFrom);
    const max = Math.max(...days.slice(recentFrom).map((d) => d.coolantMax).filter((x) => x != null));
    if (max > critical) add('Arrefecimento', 'bad', `O motor chegou a ${fmt(max, 0)} °C, acima da temperatura crítica do perfil (${fmt(critical, 0)} °C). Confira o nível do líquido, a ventoinha e a válvula termostática.`);
    else if (t > fan2) add('Arrefecimento', 'warn', `Motor aquecido trabalhando em ${fmt(t, 0)} °C em média, acima da 2ª velocidade da ventoinha (${fmt(fan2, 0)} °C).`);
    else add('Arrefecimento', 'ok', `Motor aquecido em ${fmt(t, 0)} °C em média (máxima ${fmt(max, 0)} °C).`);
  }

  if (enough('lambdaPostSd')) {
    // Indício à parte: o estado do Escape vem da sonda pós nas viagens (pré-diagnóstico do app), não daqui
    const sd = mean(days, 'lambdaPostSd', recentFrom);
    if (sd > 0.2) add('Catalisador', 'info', `A sonda depois do catalisador está oscilando (${fmt(sd, 2)} V): pode ser o catalisador perdendo eficiência. Vale conferir junto com o Escape do pré-diagnóstico.`);
    else add('Catalisador', 'ok', `Sonda depois do catalisador estável (oscilação de ${fmt(sd, 2)} V).`);
  }

  if (days.slice(recentFrom).some((d) => d.milOn)) add('Injeção', 'bad', 'A luz de injeção acendeu nos últimos dias. Veja a aba Falhas.');
  return out;
}

/** Pré-diagnóstico do app por viagem (health.<subsistema>: 0 normal, 1 atenção, 2 verificar), da última amostra. */
const APP_HEALTH = [
  ['central', 'Central (injeção)'], ['cooling', 'Arrefecimento'], ['electric', 'Elétrica'], ['intake', 'Admissão'], ['idle', 'Marcha lenta'],
  ['mixture', 'Mistura'], ['exhaust', 'Escape'], ['sensors', 'Sensores de temperatura'], ['clutch', 'Embreagem'],
];
export function appHealth(metrics) {
  const m = metrics || {};
  return APP_HEALTH.map(([id, topic]) => {
    const v = m[`health.${id}`];
    const level = typeof v === 'number' ? ['ok', 'warn', 'bad'][Math.round(v)] : null;
    return level ? { topic, level } : null;
  }).filter(Boolean);
}

/** Séries dos gráficos: datas e um array por medida (null onde o dia não tem a leitura). */
export function healthCharts(days) {
  const pick = (key, d = 2) => days.map((x) => (x[key] == null ? null : Number(x[key].toFixed(d))));
  return {
    labels: days.map((d) => d.day.split('-').reverse().slice(0, 2).join('/')),
    stftWarm: pick('stftWarmAvg', 1),
    stftIdle: pick('stftIdleAvg', 1),
    voltsOff: pick('voltsOffAvg'),
    voltsRunning: pick('voltsRunningAvg'),
    coolantWarm: pick('coolantWarmAvg', 1),
    coolantMax: pick('coolantMax', 1),
    lambdaSd: pick('lambdaPostSd', 3),
  };
}

// ---------------------------------------------------------------- Pré-diagnóstico com as regras do app
const LEVELS = ['NO_DATA', 'LEARNING', 'OK', 'WATCH', 'ALERT'];
/** Selo de cada estado: o mesmo texto do app; ícone + texto, nunca só cor. */
const LEVEL_VIEW = {
  NO_DATA: { label: 'Sem dados', tone: 'muted', icon: 'fa-circle-minus' },
  LEARNING: { label: 'Aprendendo', tone: 'muted', icon: 'fa-hourglass-half' },
  OK: { label: 'Normal', tone: 'ok', icon: 'fa-circle-check' },
  WATCH: { label: 'Atenção', tone: 'warn', icon: 'fa-triangle-exclamation' },
  ALERT: { label: 'Verificar', tone: 'bad', icon: 'fa-circle-exclamation' },
};
const ESP_BATT = 'esp_batt';

function away(rule, value, base) {
  if (rule.bothWays) return Math.abs(value - base) > rule.margin;
  if (rule.below) return value < base - rule.margin;
  return value > base + rule.margin;
}

/** Normal móvel do carro, como HealthHistory.movingBaseline: viagens antes das últimas [repeatWindow]. */
export function movingBaseline(list, rules = HEALTH_RULES) {
  const older = list.slice(0, Math.max(0, list.length - rules.repeatWindow));
  if (older.length >= rules.baselineTrips) return median(older.map((e) => e.value));
  if (list.length >= rules.baselineTrips) return median(list.slice(0, rules.baselineTrips).map((e) => e.value));
  return null;
}

/**
 * Mudança pequena e constante (CUSUM), como HealthHistory.drift: { dir: 1 subiu ou -1 desceu, from: normal das primeiras
 * viagens, to: mediana das últimas } ou null.
 */
export function driftOf(id, list, rules = HEALTH_RULES) {
  const d = rules.drift;
  const rule = d?.checks?.[id];
  if (!rule || list.length < d.refTrips + d.minAfter) return null;
  const ref = list.slice(0, d.refTrips).map((e) => e.value);
  const mu = median(ref);
  const sigma = Math.max(1.4826 * median(ref.map((v) => Math.abs(v - mu))), rule.sigmaMin);
  let up = 0;
  let down = 0;
  for (const e of list.slice(d.refTrips)) {
    const z = (e.value - mu) / sigma;
    up = Math.max(0, up + z - d.k);
    down = Math.max(0, down - z - d.k);
  }
  const upOk = (rule.bothWays || !rule.below) && up > d.h;
  const downOk = (rule.bothWays || rule.below) && down > d.h;
  let dir = 0;
  if (upOk && (!downOk || up >= down)) dir = 1;
  else if (downOk) dir = -1;
  if (!dir) return null;
  return { dir, from: mu, to: median(list.slice(-rules.repeatWindow).map((e) => e.value)) };
}

/** Estado de uma checagem, como HealthHistory.check ([list] da viagem mais antiga para a mais nova). */
export function checkState(id, list, rules = HEALTH_RULES) {
  if (!list.length) return { id, level: 'NO_DATA', last: null, flaggedRecent: 0, recent: 0 };
  const base = movingBaseline(list, rules);
  const rule = rules.baselineRules[id];
  const eff = rule && base != null ? list.map((e) => ({ ...e, flagged: e.flagged || away(rule, e.value, base) })) : list;
  const recent = eff.slice(-rules.repeatWindow);
  const flagged = recent.filter((e) => e.flagged).length;
  const last = eff[eff.length - 1];
  const med = median(recent.map((e) => e.value));
  const limit = rules.rollingRules[id];
  if (limit != null) {
    const level = recent.length >= rules.repeatMin && Math.abs(med) > limit ? 'WATCH' : 'OK';
    return { id, level, last, flaggedRecent: recent.filter((e) => Math.abs(e.value) > limit).length, recent: recent.length, median: med };
  }
  const drift = driftOf(id, list, rules);
  let level = 'OK';
  if (recent.some((e) => e.severe)) level = 'ALERT';
  else if (flagged >= rules.repeatMin) level = 'WATCH';
  else if (drift) level = 'WATCH';
  else if (rule && base == null) level = 'LEARNING';
  return { id, level, last, flaggedRecent: flagged, recent: recent.length, drift, median: med };
}

const subsystemOf = (check, rules) => (check === ESP_BATT ? 'electric' : rules.groups.find((g) => g.checks.includes(check))?.id);

/**
 * Viagens de cada checagem como o app as guarda: sem as de antes de a parte ser zerada, da mais antiga para a mais
 * nova e só as últimas [keep].
 */
export function tripsByCheck(trips = [], resets = {}, rules = HEALTH_RULES) {
  const by = new Map();
  for (const t of trips) {
    const reset = resets[subsystemOf(t.check, rules)];
    if (reset != null && t.at <= reset) continue;
    if (!by.has(t.check)) by.set(t.check, []);
    by.get(t.check).push(t);
  }
  for (const [k, list] of by) by.set(k, list.sort((a, b) => a.at - b.at).slice(-rules.keep));
  return by;
}

/** Estado de cada parte, como HealthHistory.subsystems (a Central vem do nível mandado pelo app). */
export function decideHealth(trips = [], resets = {}, centralLevel = null, rules = HEALTH_RULES) {
  const by = tripsByCheck(trips, resets, rules);
  const worst = (levels) => levels.reduce((w, l) => (LEVELS.indexOf(l) > LEVELS.indexOf(w) ? l : w), 'NO_DATA');
  return [
    { id: 'central', level: centralLevel ?? 'NO_DATA', checks: [] },
    ...rules.groups.map((g) => {
      const checks = g.checks.map((c) => checkState(c, by.get(c) ?? [], rules));
      return { id: g.id, level: worst(checks.map((c) => c.level)), checks };
    }),
  ];
}

// Textos iguais aos do app (app-manutencao.js: HL_SUB, HL_CHECK, HL_EMPTY).
const fmt = (v, d = 0) => (v == null || Number.isNaN(v) ? '--' : nf(v, d));
export const HEALTH_SUBSYSTEMS = {
  central: 'Central (injeção)', cooling: 'Arrefecimento', electric: 'Elétrica', intake: 'Admissão', idle: 'Marcha lenta',
  mixture: 'Mistura', exhaust: 'Escape', sensors: 'Sensores de temperatura', clutch: 'Embreagem',
};
/** Carga estimada pela tensão em repouso (%; tabela BCI, vale com a bateria parada há horas), como hlSocPct do app. */
export function socPct(v) {
  const t = [[11.89, 0], [12.06, 25], [12.24, 50], [12.45, 75], [12.65, 100]];
  if (v == null || v < 10 || v > 13.5) return null;
  if (v <= t[0][0]) return 0;
  if (v >= t[4][0]) return 100;
  const i = t.findIndex((x) => x[0] >= v);
  return t[i - 1][1] + (v - t[i - 1][0]) / (t[i][0] - t[i - 1][0]) * (t[i][1] - t[i - 1][1]);
}
function soc(v) {
  const p = socPct(v);
  return p == null ? '' : ` (carga ≈ ${fmt(p, 0)}%, se a bateria estava parada há horas)`;
}
const CHECK_TEXT = {
  warmup: (v, f) => (f ? `Demorou ${fmt(v, 0)} min para chegar a 80 °C: a válvula termostática pode estar presa aberta (ou o dia estava muito frio).` : `Chegou a 80 °C em ${fmt(v, 0)} min depois da partida a frio.`),
  road_cool: (v, f) => (f ? 'Esfriou abaixo de 75 °C na estrada com o motor já quente: a válvula termostática pode estar presa aberta.' : 'Manteve a temperatura na estrada.'),
  overheat: (v, f) => (f ? `Chegou a ${fmt(v, 0)} °C e passou um tempo acima da 2ª velocidade da ventoinha: confira o nível do líquido, a ventoinha e a termostática.` : `Máxima de ${fmt(v, 0)} °C.`),
  charging: (v, f) => (f ? `${fmt(v, 2)} V acima de 1.500 rpm: ${v < 13.5 ? 'o alternador pode não estar carregando bem' : 'acima do normal, verifique o regulador do alternador'} (o normal é 13,5 a 14,7 V).` : `${fmt(v, 2)} V acima de 1.500 rpm.`),
  rest_v: (v, f) => (f ? `${fmt(v, 2)} V em repouso, antes da partida: bateria descarregada ou fraca.` : `${fmt(v, 2)} V em repouso${soc(v)}.`),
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
const CHECK_EMPTY = {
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
const CENTRAL_TEXT = {
  NO_DATA: 'Ainda sem leitura da central.',
  OK: 'Sem luz de injeção e sem códigos.',
  WATCH: 'Códigos pendentes (veja a aba Falhas).',
  ALERT: 'Luz de injeção acesa ou códigos confirmados (veja a aba Falhas).',
};

/** Correção rodando dentro disso (%) conta como normal no padrão da mistura (oficinas: ±10 % é normal). */
const MIX_CALM_PCT = 10;
/**
 * Padrão da mistura pelas duas faixas (medianas das últimas viagens), igual a hlMixtureText do app: o teor de etanol
 * aprendido errado mexe nas duas faixas; só na marcha lenta aponta uma causa da lenta. null sem padrão.
 */
export function mixtureText(idle, cruise, limit) {
  const off = (v) => v != null && Math.abs(v) > limit;
  const calm = (v) => v != null && Math.abs(v) <= MIX_CALM_PCT;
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

/** Carga (%) abaixo da qual a queda na partida não julga a bateria (fica a falta de carga). */
const CRANK_SOC_LOW = 75;
/** Carga (%) a partir da qual a queda abaixo de 9,6 V já é bateria fraca. */
const CRANK_SOC_FULL = 90;
/** Queda na partida com a carga da mesma viagem, igual a hlCrankText do app: separa falta de carga de bateria fraca. */
export function crankText(v, flagged, restV) {
  const p = socPct(restV);
  if (flagged && p != null && p < CRANK_SOC_LOW) {
    return `Caiu a ${fmt(v, 2)} V na partida com a bateria em ≈ ${fmt(p, 0)}% de carga. Com pouca carga essa queda é esperada e não prova bateria fraca: carregue por completo e veja as próximas partidas; abaixo de 9,6 V com ela cheia, aí é a bateria (ou o motor de partida).`;
  }
  if (flagged && p != null && p >= CRANK_SOC_FULL) {
    return `Caiu a ${fmt(v, 2)} V na partida com a bateria carregada (≈ ${fmt(p, 0)}%): bateria fraca ou motor de partida puxando demais. Vale o teste de carga.`;
  }
  return CHECK_TEXT.crank_v(v, flagged);
}

/**
 * Bateria que vive com pouca carga (mediana do repouso das últimas viagens abaixo de 75 %) com o alternador em ordem,
 * igual a hlBatteryText do app: trajetos curtos não repõem a partida. null fora disso.
 */
export function batteryText(restMedian, chargingMedian) {
  const p = socPct(restMedian);
  if (p == null || p >= CRANK_SOC_LOW || (chargingMedian != null && chargingMedian < 13.5)) return null;
  const ch = chargingMedian != null ? `, com o alternador carregando bem (${fmt(chargingMedian, 2)} V)` : '';
  return `A bateria vive com pouca carga: o repouso das últimas viagens fica em ${fmt(restMedian, 2)} V (≈ ${fmt(p, 0)}%)${ch}. Trajetos curtos não repõem o que a partida gasta. Uma carga completa com carregador (ou uma estrada longa) e um teste de carga dizem se a bateria ainda segura carga.`;
}

/** Valor de cada checagem com CUSUM, como no app (HL_DRIFT_UNIT): [unidade, casas, multiplicador]. */
const DRIFT_UNIT = { rest_v: [' V', 2, 1], crank_v: [' V', 2, 1], crank_s: [' s', 1, 1], charging: [' V', 2, 1], idle_vacuum: ['%', 0, 100], idle_level: [' rpm', 0, 1] };
/** Frase da mudança pequena e constante, igual à do app (hlDriftText). */
export function driftText(id, d) {
  const [unit, digits, mult] = DRIFT_UNIT[id] ?? ['', 2, 1];
  return ` Mudando aos poucos: o normal deste carro era ${fmt(d.from * mult, digits)}${unit} e as últimas viagens ficam em ${fmt(d.to * mult, digits)}${unit}.`;
}

/** Linhas de uma checagem, como no app (renderHealth). */
function checkLine(c, rules, siblings = []) {
  if (!c.last) return { text: CHECK_EMPTY[c.id] || 'Sem dados.', flag: false };
  const rolling = rules.rollingRules[c.id] != null;
  const shownFlag = c.last.flagged || (rolling && c.level === 'WATCH');
  // Nas de mediana, o texto mostra a mediana das últimas viagens (é ela que decide), não só a última
  const value = rolling && c.median != null ? c.median : c.last.value;
  let txt;
  if (c.id === 'crank_v') {
    const rest = siblings.find((s) => s.id === 'rest_v')?.last;
    txt = crankText(value, shownFlag, rest && rest.trip === c.last.trip ? rest.value : null);
  } else {
    txt = CHECK_TEXT[c.id] ? CHECK_TEXT[c.id](value, shownFlag) : String(value);
  }
  if (rolling && c.median != null && c.recent > 1) txt += ` Mediana das últimas ${c.recent} viagens.`;
  const rep = c.flaggedRecent ? ` Fora do normal em ${c.flaggedRecent} das últimas ${c.recent} viagens.`
    : c.drift ? driftText(c.id, c.drift)
      : c.level === 'LEARNING' ? ` Aprendendo o normal deste carro (${rules.baselineTrips} viagens).` : '';
  return { text: txt + rep, flag: c.level === 'WATCH' || c.level === 'ALERT' };
}

/**
 * Pré-diagnóstico para a aba Saúde, a partir das viagens guardadas no painel; null sem nenhuma viagem.
 * [centralValue] é o health.central da última amostra (0 normal, 1 atenção, 2 verificar).
 */
export function healthState(trips = [], resets = {}, centralValue = null, rules = HEALTH_RULES) {
  if (!trips.length) return null;
  const centralLevel = typeof centralValue === 'number' ? ['OK', 'WATCH', 'ALERT'][Math.round(centralValue)] ?? null : null;
  const subs = decideHealth(trips, resets, centralLevel, rules);
  const by = tripsByCheck(trips, resets, rules);
  const esp = by.get(ESP_BATT)?.at(-1);
  const worst = subs.reduce((w, s) => (LEVELS.indexOf(s.level) > LEVELS.indexOf(w) ? s.level : w), 'NO_DATA');
  const lastAt = Math.max(...trips.map((t) => t.at));
  return {
    ...LEVEL_VIEW[worst],
    level: worst,
    lastAt: new Date(lastAt),
    subsystems: subs.map((s) => {
      const lines = s.id === 'central' ? [{ text: CENTRAL_TEXT[s.level] ?? CENTRAL_TEXT.NO_DATA, flag: s.level === 'WATCH' || s.level === 'ALERT' }]
        : s.checks.map((c) => checkLine(c, rules, s.checks));
      const med = (id) => s.checks.find((c) => c.id === id)?.median ?? null;
      const pattern = s.id === 'mixture' ? mixtureText(med('stft_idle'), med('stft_cruise'), rules.rollingRules.stft_idle)
        : s.id === 'electric' ? batteryText(med('rest_v'), med('charging')) : null;
      if (pattern) lines.push({ text: pattern, flag: s.id === 'mixture' ? s.level === 'WATCH' || s.level === 'ALERT' : true });
      if (s.id === 'electric' && esp?.flagged) {
        lines.push({ text: `A bateria lida pelo ESP32 ficou ${fmt(Math.abs(esp.value), 1)} V ${esp.value < 0 ? 'abaixo' : 'acima'} da rede do carro na última viagem: repouso e partida descartados. Não é defeito do carro; confira a alimentação da placa (fusível, emendas e terra).`, flag: true });
      }
      return { id: s.id, name: HEALTH_SUBSYSTEMS[s.id] || s.id, level: s.level, ...LEVEL_VIEW[s.level], lines };
    }),
  };
}

/** Lista curta (parte e selo) para a ficha da oficina: só as partes com estado decidido, como o app manda. */
export function stateSummary(state) {
  const tone = { OK: 'ok', WATCH: 'warn', ALERT: 'bad' };
  return (state?.subsystems ?? []).filter((s) => tone[s.level]).map((s) => ({ topic: s.name, level: tone[s.level] }));
}

// ---------------------------------------------------------------- Desgaste lento
/** O que olhar em cada desgaste lento (antes, agora). */
const WEAR_TEXT = {
  rest_v: (a, b) => `Bateria em repouso (ESP32) caiu de ${fmt(a, 2)} para ${fmt(b, 2)} V. Vale testar a bateria (e a carga do alternador) antes que ela falhe numa partida.`,
  crank_v: (a, b) => `A queda na partida passou de ${fmt(a, 2)} para ${fmt(b, 2)} V: a bateria está perdendo força aos poucos (ou o motor de partida puxando mais). Vale testar a bateria.`,
  crank_s: (a, b) => `A partida passou de ${fmt(a, 1)} para ${fmt(b, 1)} s girando: confira bateria, motor de partida, velas e bomba de combustível.`,
  charging: (a, b) => `A carga do alternador acima de 1.500 rpm foi de ${fmt(a, 2)} para ${fmt(b, 2)} V: vale conferir a correia, o alternador e o regulador.`,
  idle_vacuum: (a, b) => `O MAP em marcha lenta subiu de ${fmt(a * 100, 0)}% para ${fmt(b * 100, 0)}% da pressão do ar: o vácuo está enfraquecendo aos poucos. Vale olhar mangueiras de vácuo, ar falso e compressão.`,
  idle_level: (a, b) => `A marcha lenta quente foi de ${fmt(a, 0)} para ${fmt(b, 0)} rpm: corpo de borboleta sujando, ar falso ou pedal do acelerador.`,
  voltsOff: (a, b) => `A bateria com o motor desligado (pelo OBD) caiu de ${fmt(a, 2)} para ${fmt(b, 2)} V. Vale testar a bateria antes que ela falhe numa partida.`,
};
const dayStr = (ms) => new Date(ms).toISOString().slice(0, 10);

/** Mediana de um período a partir dos dias [{day, median, trips}], ou null sem o mínimo de dias e viagens. */
function period(rows, from, to, w) {
  const sel = rows.filter((r) => r.day >= from && r.day <= to && r.median != null);
  const trips = sel.reduce((a, r) => a + (r.trips ?? 1), 0);
  if (sel.length < w.minDays || trips < w.minTrips) return null;
  return median(sel.map((r) => r.median));
}

/**
 * Desgaste lento: o normal do app acompanha as viagens recentes e absorve uma piora lenta; aqui a mediana dos últimos
 * [recentDays] dias é comparada com a de [oldFromDays] a [oldToDays] dias atrás (precisa de dados nos dois períodos).
 * [wear] vem da API (mediana diária de cada checagem); a bateria pelo OBD vem do resumo diário.
 */
export function wearFindings(wear = [], days = [], resets = {}, now = Date.now(), rules = HEALTH_RULES) {
  const w = rules.wear;
  const recentFrom = dayStr(now - w.recentDays * DAY_MS);
  const oldFrom = dayStr(now - w.oldToDays * DAY_MS);
  const oldTo = dayStr(now - w.oldFromDays * DAY_MS);
  const today = dayStr(now);
  const out = [];
  let compared = 0;
  const compare = (key, rows, rule) => {
    const a = period(rows, oldFrom, oldTo, w);
    const b = period(rows, recentFrom, today, w);
    if (a == null || b == null) return false;
    compared += 1;
    if (away(rule, b, a)) out.push({ topic: 'Desgaste lento', level: 'warn', text: WEAR_TEXT[key](a, b) });
    return true;
  };
  const done = new Set();
  for (const [check, rule] of Object.entries(w.checks)) {
    const reset = resets[subsystemOf(check, rules)];
    const since = reset != null ? dayStr(reset) : '';
    if (compare(check, wear.filter((r) => r.check === check && r.day > since), rule)) done.add(check);
  }
  // Sem o repouso pelo ESP32, a bateria pelo OBD com o motor desligado, do resumo diário (média do dia; ali vale só o
  // mínimo de dias, não o de viagens)
  if (!done.has('rest_v')) {
    const since = resets.electric != null ? dayStr(resets.electric) : '';
    compare('voltsOff', days.filter((d) => d.day > since && d.voltsOffAvg != null).map((d) => ({ day: d.day, median: d.voltsOffAvg, trips: w.minTrips })), w.voltsOff);
  }
  if (!out.length && compared) {
    out.push({ topic: 'Desgaste lento', level: 'ok', text: `Nada mudou devagar: os últimos ${w.recentDays} dias batem com os de ${w.oldFromDays} a ${w.oldToDays} dias atrás.` });
  }
  return out;
}

/**
 * Tudo da aba Saúde. [extra] traz o que a API manda junto com os dias (trips, resets, wear), os limites do perfil
 * (limits) e a última amostra (metrics, para o nível da Central).
 */
export function buildHealth(days, extra = {}) {
  const { trips = [], resets = {}, wear = [], limits = null, metrics = null, now = Date.now() } = extra;
  return {
    days: days.length,
    since: days.length ? days[0].day.split('-').reverse().join('/') : null,
    findings: [...healthFindings(days, limits), ...wearFindings(wear, days, resets, now)],
    chart: healthCharts(days),
    // tabela: os 30 dias mais recentes, do mais novo para o mais velho
    table: days.slice(-30).reverse().map((d) => ({ ...d, day: d.day.split('-').reverse().join('/') })),
    state: healthState(trips, resets, metrics?.['health.central'] ?? null),
  };
}
