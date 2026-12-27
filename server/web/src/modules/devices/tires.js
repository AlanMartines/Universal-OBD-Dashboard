/**
 * Aba Pneus da página do veículo: o último retrato mandado pelo app (pressão a frio, estado, temperatura, pilha) e o
 * resumo diário (menor pressão a frio de cada roda), com as mesmas regras e os mesmos nomes da tela Pneus do app
 * (dash.js, TIRE). Os endereços dos sensores nunca chegam ao painel.
 */

export const TIRE_POS = [['FL', 'Dianteiro esq.'], ['FR', 'Dianteiro dir.'], ['RL', 'Traseiro esq.'], ['RR', 'Traseiro dir.']];
const PAIR = { FL: 'FR', FR: 'FL', RL: 'RR', RR: 'RL' };
const ATM_KPA = 101.325;
export const TIRE = {
  refC: 20, lostMs: 15 * 60000, critPct: 0.8, critKpa: 150, lowPct: 0.9, highPct: 1.2, hotC: 75, axleKpa: 20.7,
  battV: 2.5, battPct: 20,
};
/** Unidade: [kPa por unidade, casas, rótulo]. */
export const TIRE_UNIT = { psi: [6.894757, 1, 'psi'], bar: [100, 2, 'bar'], kpa: [1, 0, 'kPa'] };
const TONE = { ok: 'ok', warn: 'warn', bad: 'bad', off: 'muted' };
const ICON = { ok: 'fa-circle-check', warn: 'fa-triangle-exclamation', bad: 'fa-circle-exclamation', off: 'fa-circle-minus' };

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export function coldKpa(kpa, tempC) {
  if (!isNum(kpa)) return null;
  if (!isNum(tempC)) return kpa;
  return (kpa + ATM_KPA) * (TIRE.refC + 273.15) / (tempC + 273.15) - ATM_KPA;
}

function ageText(ms) {
  const min = Math.round(ms / 60000);
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `há ${h} h`;
  return `há ${Math.round(h / 24)} dias`;
}

/** Estado de um pneu, como na tela do app. */
export function tireEval(w, target, other, ageMs) {
  const notes = [];
  if (!w) return { level: 'off', text: 'Não pareado', cold: null, notes };
  if (!isNum(w.kpa)) return { level: 'off', text: 'Aguardando', cold: null, notes: ['transmite ao rodar ou quando a pressão muda'] };
  const cold = coldKpa(w.kpa, w.tempC);
  if (ageMs > TIRE.lostMs) return { level: 'off', text: 'Sem sinal', cold, stale: true, notes: [`última leitura ${ageText(ageMs)}`] };
  let level = 'ok';
  let text = 'Normal';
  if (isNum(target)) {
    if (cold <= Math.max(target * TIRE.critPct, TIRE.critKpa)) { level = 'bad'; text = 'Muito baixa'; }
    else if (cold < target * TIRE.lowPct) { level = 'warn'; text = 'Baixa'; }
    else if (cold > target * TIRE.highPct) { level = 'warn'; text = 'Alta'; }
  }
  if (isNum(w.tempC) && w.tempC >= TIRE.hotC) { level = 'bad'; text = 'Quente'; }
  if (w.leak) { if (level === 'ok') { level = 'warn'; text = 'Perdendo ar'; } else notes.push('perdendo ar'); }
  if ((isNum(w.battV) && w.battV < TIRE.battV) || (isNum(w.battPct) && w.battPct < TIRE.battPct)) notes.push('pilha fraca');
  const oc = other && isNum(other.kpa) && !(other.ageMs > TIRE.lostMs) ? coldKpa(other.kpa, other.tempC) : null;
  if (oc != null && Math.abs(cold - oc) >= TIRE.axleKpa) notes.push('diferente do outro lado');
  return { level, text, cold, notes };
}

function fmt(kpa, unit) {
  if (!isNum(kpa)) return null;
  const [k, dec] = TIRE_UNIT[unit];
  return Number((kpa / k).toFixed(dec));
}

/**
 * Monta a aba. `data` vem de GET /internal/devices/:id/tires: { tires, at, days:[{day,pos,minKpa,maxKpa,maxTempC}] }.
 * Sem retrato nem dias, devolve null (a aba não aparece).
 */
export function buildTires(data, now = Date.now()) {
  if (!data) return null;
  const days = Array.isArray(data.days) ? data.days : [];
  const t = data.tires && Array.isArray(data.tires.wheels) ? data.tires : null;
  if (!t && !days.length) return null;
  const unit = TIRE_UNIT[t?.unit] ? t.unit : 'psi';
  const [, dec, label] = TIRE_UNIT[unit];
  const target = { front: t?.targetKpa?.front ?? null, rear: t?.targetKpa?.rear ?? null };
  const sentAgo = data.at ? Math.max(0, now - new Date(data.at).getTime()) : 0;
  const by = {};
  for (const w of t?.wheels ?? []) if (PAIR[w.pos]) by[w.pos] = { ...w, ageMs: (isNum(w.ageMs) ? w.ageMs : 0) + sentAgo };

  const wheels = t ? TIRE_POS.map(([pos, name]) => {
    const w = by[pos];
    const e = tireEval(w, pos[0] === 'F' ? target.front : target.rear, by[PAIR[pos]], w?.ageMs ?? 0);
    return {
      pos, name, text: e.text, tone: TONE[e.level], icon: ICON[e.level], stale: !!e.stale,
      cold: fmt(e.cold, unit), tempC: isNum(w?.tempC) ? Math.round(w.tempC) : null,
      battV: isNum(w?.battV) ? w.battV : null, battPct: isNum(w?.battPct) ? Math.round(w.battPct) : null,
      lossDay: w?.leak && isNum(w.lossKpaDay) ? fmt(w.lossKpaDay, unit) : null,
      // Com a taxa ("Perdendo 0,3 psi/dia"), a observação "perdendo ar" seria repetida
      notes: e.notes.filter((n) => !(n === 'perdendo ar' && w?.leak && isNum(w.lossKpaDay))).join(' · '),
      age: w && isNum(w.kpa) ? ageText(w.ageMs) : null,
    };
  }) : [];

  // Gráfico: menor pressão a frio por dia e roda (na unidade do app), com a faixa boa da recomendada
  const labels = [...new Set(days.map((d) => d.day))].sort();
  const index = new Map(labels.map((d, i) => [d, i]));
  const series = TIRE_POS.map(([pos, name]) => ({ pos, label: name, data: labels.map(() => null) }));
  for (const d of days) {
    const s = series.find((x) => x.pos === d.pos);
    if (s && index.has(d.day)) s.data[index.get(d.day)] = fmt(d.minKpa, unit);
  }
  // Calibragens diferentes na frente e atrás: a faixa vai da menor baixa à maior alta
  const targets = [target.front, target.rear].filter(isNum);
  const band = (k, pick) => (targets.length ? fmt(pick(...targets) * k, unit) : null);
  const short = (day) => day.slice(8, 10) + '/' + day.slice(5, 7);
  const table = labels.slice(-30).reverse().map((day) => ({
    day: short(day),
    cells: TIRE_POS.map(([pos]) => {
      const d = days.find((x) => x.day === day && x.pos === pos);
      return { min: d ? fmt(d.minKpa, unit) : null, max: d ? fmt(d.maxKpa, unit) : null };
    }),
  }));
  return {
    unit: label, dec,
    target: { front: fmt(target.front, unit), rear: fmt(target.rear, unit) },
    wheels,
    hasSnapshot: !!t,
    worst: wheels.some((w) => w.tone === 'bad') ? 'bad' : wheels.some((w) => w.tone === 'warn') ? 'warn' : null,
    alerts: wheels.filter((w) => w.tone === 'bad' || w.tone === 'warn').length,
    days: labels.length,
    table,
    headers: TIRE_POS.map(([, name]) => name),
    chart: { labels: labels.map(short), series: series.map(({ label: l, data: v }) => ({ label: l, data: v })), low: band(TIRE.lowPct, Math.min), high: band(TIRE.highPct, Math.max), unit: label, dec },
  };
}
