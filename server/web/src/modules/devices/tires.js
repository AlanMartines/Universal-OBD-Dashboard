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
  battV: 2.5, battPct: 20, hotGapKpa: 3.4, fuelPctPerPsi: 0.2,
};
/** Unidade: [kPa por unidade, casas, rótulo]. */
export const TIRE_UNIT = { psi: [6.894757, 1, 'psi'], bar: [100, 2, 'bar'], kpa: [1, 0, 'kPa'] };
const TONE = { ok: 'ok', warn: 'warn', bad: 'bad', off: 'muted' };
const ICON = { ok: 'fa-circle-check', warn: 'fa-triangle-exclamation', bad: 'fa-circle-exclamation', off: 'fa-circle-minus' };

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** Calibragem certa para o pneu na temperatura dele agora (o inverso da pressão a frio). */
export function targetAt(target, tempC) {
  return (target + ATM_KPA) * (tempC + 273.15) / (TIRE.refC + 273.15) - ATM_KPA;
}

const weakBattery = (w) => !!w && (w.battLow === true || (isNum(w.battV) && w.battV < TIRE.battV) || (isNum(w.battPct) && w.battPct < TIRE.battPct));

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
  if (w.lost) return { level: 'off', text: 'Sem sinal', cold: isNum(w.kpa) ? coldKpa(w.kpa, w.tempC) : null, stale: true, notes: ['nenhuma leitura em 10 min rodando'] };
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
  if (weakBattery(w)) notes.push('pilha fraca');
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
/**
 * Custo da pressão baixa: 0,2 % de combustível por psi abaixo da recomendada (média das rodas com leitura atual), sobre os
 * litros abastecidos nos últimos 30 dias e o último preço. null sem dados ou abaixo de R$ 1.
 */
export function tireCost(wheelsBelowPsi, fuelItems, now = Date.now()) {
  if (!wheelsBelowPsi.length || !Array.isArray(fuelItems) || !fuelItems.length) return null;
  const month = fuelItems.filter((f) => now - new Date(f.ts).getTime() <= 30 * 86_400_000).reduce((a, f) => a + (Number(f.liters) || 0), 0);
  const last = [...fuelItems].sort((a, b) => new Date(b.ts) - new Date(a.ts))[0];
  const price = Number(last?.pricePerLiter) || (last?.totalPrice && last?.liters ? last.totalPrice / last.liters : null);
  if (!(month > 0) || !(price > 0)) return null;
  const psi = wheelsBelowPsi.reduce((a, b) => a + b, 0) / wheelsBelowPsi.length;
  const cost = month * (psi * TIRE.fuelPctPerPsi / 100) * price;
  return cost >= 1 ? Math.round(cost * 100) / 100 : null;
}

export function buildTires(data, now = Date.now(), fuelItems = null) {
  if (!data) return null;
  const days = Array.isArray(data.days) ? data.days : [];
  const t = data.tires && Array.isArray(data.tires.wheels) ? data.tires : null;
  if (!t && !days.length) return null;
  const unit = TIRE_UNIT[t?.unit] ? t.unit : 'psi';
  const [, dec, label] = TIRE_UNIT[unit];
  const target = { front: t?.targetKpa?.front ?? null, rear: t?.targetKpa?.rear ?? null };
  const targetFront = target.front;
  const targetRear = target.rear;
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
      lowDays: Number.isInteger(w?.lowDays) && w.lowDays > 0 ? w.lowDays : null,
      // Calibrar agora: com o pneu fora dos 20 °C, a pressão certa no calibrador é outra
      calibrateNow: (() => {
        const target = pos[0] === 'F' ? targetFront : targetRear;
        if (!isNum(target) || !isNum(w?.tempC) || e.stale || e.cold == null) return null;
        const at = targetAt(target, w.tempC);
        return Math.abs(at - target) >= TIRE.hotGapKpa ? fmt(at, unit) : null;
      })(),
      belowPsi: (() => {
        const target = pos[0] === 'F' ? targetFront : targetRear;
        return isNum(target) && e.cold != null && !e.stale ? Math.max(0, target - e.cold) / TIRE_UNIT.psi[0] : null;
      })(),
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
    cost: tireCost(wheels.map((w) => w.belowPsi).filter((v) => v != null), fuelItems, now),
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
