import { readFileSync } from 'node:fs';
import { maintenanceStatus, soonKm } from './maintenance.js';

// Vida do óleo do motor pelo uso: as mesmas contas do app (maintenance/OilLife.kt). As regras ficam em
// oil-life.json, cópia de app/src/main/assets/oil-life.json conferida por teste. Cada viagem vira "km de uso":
// (km + marcha lenta convertida em km) × (1 + parte do tempo com o motor frio ou em rotação alta), até maxFactor.

/** Regras do JSON; os números entram no SQL das viagens (trips.js), então são conferidos aqui. */
export const OIL_RULES = JSON.parse(readFileSync(new URL('./oil-life.json', import.meta.url), 'utf8'));
for (const k of ['engineOnRpm', 'idleMaxKmh', 'idleKmPerHour', 'coldBelowC', 'highRpm', 'maxFactor', 'minKmForFactor']) {
  if (typeof OIL_RULES[k] !== 'number' || !Number.isFinite(OIL_RULES[k])) throw new Error(`oil-life.json: ${k} inválido`);
}

/** Bases de óleo aceitas no registro da troca (mineral, semissintetico, sintetico). */
export const OIL_BASES = Object.keys(OIL_RULES.bases);

/**
 * Km de uso de uma viagem. Sem dados do motor (engineS 0 ou ausente), os km puros.
 * (km + idleKmPerHour × idleS / 3600) × (1 + min(maxFactor − 1, (coldS + highS) / engineS)).
 */
export function tripOilKm(km, engineS, idleS, coldS, highS, rules = OIL_RULES) {
  const k = km ?? 0;
  if (!(engineS > 0)) return k;
  const extra = Math.min(rules.maxFactor - 1, ((coldS ?? 0) + (highS ?? 0)) / engineS);
  return (k + (rules.idleKmPerHour * (idleS ?? 0)) / 3600) * (1 + extra);
}

/** Intervalo que vale: o menor entre o do item e o da base do óleo (os ausentes não contam). */
export function effectiveInterval(intervalKm, intervalMonths, base, rules = OIL_RULES) {
  const b = base ? rules.bases[base] : null;
  const least = (...v) => {
    const ok = v.filter((x) => x != null && x > 0);
    return ok.length ? Math.min(...ok) : null;
  };
  return { km: least(intervalKm, b?.km), months: least(intervalMonths, b?.months) };
}

/** Posição da classificação API na ordem de apiGrades (SG < SH < ... < SP); -1 se desconhecida. */
export function apiRank(grade, rules = OIL_RULES) {
  return grade ? rules.apiGrades.indexOf(String(grade).trim().toUpperCase()) : -1;
}

const viscKey = (v) => String(v).toUpperCase().replace(/[^0-9A-Z]/g, '');

/**
 * Óleo colocado conforme o manual: viscosidade do registro entre as do item (lista separada por vírgula, comparada em
 * maiúsculas, sem espaço e sem hífen) e API igual ou superior à mínima. Sem o que comparar, conta como certo.
 */
export function oilSpecOk(item, record, rules = OIL_RULES) {
  if (!record) return true;
  const allowed = String(item.oilViscosity ?? '').split(',').map(viscKey).filter(Boolean);
  if (allowed.length && record.oilViscosity && !allowed.includes(viscKey(record.oilViscosity))) return false;
  const min = apiRank(item.oilApiMin, rules);
  const got = apiRank(record.oilApi, rules);
  return !(min >= 0 && got >= 0 && got < min);
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const LEVELS = ['OK', 'SOON', 'DUE'];
const worst = (a, b) => (LEVELS.indexOf(b) > LEVELS.indexOf(a) ? b : a);

/**
 * Situação do item do óleo (wear = 'engine_oil'): a regra antiga (hodômetro, data e a próxima troca anotada) com o
 * intervalo efetivo, combinada com a vida pelo uso; vale o pior. @param recs registros do item, do mais novo ao mais
 * antigo; @param trips viagens [{started (ms), km, engineS, idleS, coldS, highS}] (contam as com início ≥ a última
 * troca); @param currentKm hodômetro de agora (null = desconhecido). Mesmo formato de maintenanceStatus, com `oil`.
 */
export function oilLifeStatus(item, recs, trips, currentKm, now = Date.now(), rules = OIL_RULES) {
  const last = recs[0] ?? null;
  const lastAt = last?.ts ?? null;
  const lastKm = recs.find((r) => r.odometerKm != null)?.odometerKm ?? null;
  const eff = effectiveInterval(item.intervalKm, item.intervalMonths, last?.oilBase, rules);
  const old = maintenanceStatus({ ...item, intervalKm: eff.km, intervalMonths: eff.months }, lastAt, lastKm, currentKm, now);
  const oil = {
    lifePct: null, usedKm: null, realKm: null, factor: null, intervalKm: eff.km, intervalMonths: eff.months,
    base: last?.oilBase ?? null, viscosity: last?.oilViscosity ?? null, api: last?.oilApi ?? null,
    specOk: oilSpecOk(item, last, rules),
  };
  if (lastAt == null || !(eff.km > 0)) return { ...old, oil };
  let usedKm = 0;
  let realKm = 0;
  let engine = 0;
  for (const t of trips) {
    if (t.started < lastAt) continue;
    usedKm += tripOilKm(t.km, t.engineS, t.idleS, t.coldS, t.highS, rules);   // o fator é de cada viagem
    realKm += t.km ?? 0;
    engine += t.engineS > 0 ? t.engineS : 0;
  }
  if (!(engine > 0)) return { ...old, oil };   // sem dados do motor: só a regra antiga
  const factor = realKm >= rules.minKmForFactor ? clamp(usedKm / realKm, 1, rules.maxFactor) : 1;
  const lifeRemaining = (eff.km - usedKm) / factor;
  const lifeLevel = lifeRemaining <= 0 ? 'DUE' : lifeRemaining <= soonKm(eff.km) ? 'SOON' : 'OK';
  const level = old.level === 'UNKNOWN' ? lifeLevel : worst(old.level, lifeLevel);
  const remainingKm = old.remainingKm == null ? lifeRemaining : Math.min(old.remainingKm, lifeRemaining);
  const nextKm = currentKm != null ? currentKm + remainingKm : old.nextKm;
  Object.assign(oil, { lifePct: clamp(100 * (1 - usedKm / eff.km), 0, 100), usedKm, realKm, factor });
  return { level, nextKm, remainingKm, nextAt: old.nextAt, remainingDays: old.remainingDays, oil };
}
