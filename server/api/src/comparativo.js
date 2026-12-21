// Comparativo de combustíveis: etanol, gasolina comum e aditivada entre tanques cheios, cruzados com o uso do carro em
// cada tanque. As mesmas contas e nomes do app (FuelComparison.kt); os dois passam pelos mesmos casos
// (app/src/test/resources/comparativo-combustiveis.json).

import { tankEthanolAfterEach, pricePerL } from './consumo.js';
import { burnedCost } from './fuel.js';

export const TYPES = ['ethanol', 'gasoline', 'gasoline_premium'];
const GAS_KINDS = new Set(['gasoline', 'gasoline_premium']);
export const ETHANOL_MIN_PCT = 80;
export const GASOLINE_MAX_PCT = 20;
/** Velocidade a partir da qual o km conta como de estrada. */
export const FAST_KMH = 60;
export const ROAD_FAST_SHARE = 0.4;
export const MIN_COVERAGE = 0.5;
export const ROAD_KM_PER_DAY = 250;
export const AC_NOTE_POINTS = 15;
const DAY = 864e5;

function weighted(tanks, f) {
  const w = tanks.filter((t) => f(t) != null);
  const km = w.reduce((s, t) => s + t.km, 0);
  return km > 0 ? w.reduce((s, t) => s + f(t) * t.km, 0) / km : null;
}

function tank(s, f, between, km, liters, pct, trips) {
  const gasKinds = new Set([s, ...between].map((x) => x.fuelType).filter((k) => GAS_KINDS.has(k)));
  const type = pct >= ETHANOL_MIN_PCT ? 'ethanol' : pct <= GASOLINE_MAX_PCT && gasKinds.size === 1 ? [...gasKinds][0] : 'mix';
  const t = trips.filter((x) => x.start >= s.ts && x.start < f.ts);
  const sum = (list, g) => list.reduce((a, x) => a + g(x), 0);
  const recKm = sum(t, (x) => x.km);
  const engineS = sum(t, (x) => x.engineS);
  const idleS = sum(t, (x) => x.idleS);
  const withAc = t.filter((x) => x.acS != null);
  const acBase = sum(withAc, (x) => x.engineS);
  const withFast = t.filter((x) => x.fastKm != null);
  const fastBase = sum(withFast, (x) => x.km);
  const fastPct = fastBase > 0 ? sum(withFast, (x) => x.fastKm) / fastBase : null;
  const coverage = recKm / km;
  const days = (f.ts - s.ts) / DAY;
  let use = null;
  let useSource = null;
  if (coverage >= MIN_COVERAGE && fastPct !== null) { use = fastPct >= ROAD_FAST_SHARE ? 'road' : 'city'; useSource = 'trips'; }
  else if (days > 0 && km / days >= ROAD_KM_PER_DAY) { use = 'road'; useSource = 'kmPerDay'; }
  const moving = engineS - idleS;
  return {
    from: s.ts, to: f.ts, km, liters, cost: burnedCost(s, f, between), kmPerL: km / liters,
    type, ethanolPct: pct, use, useSource, coverage,
    idlePct: engineS > 0 ? idleS / engineS : null,
    acPct: acBase > 0 ? sum(withAc, (x) => x.acS) / acBase : null,
    fastPct,
    avgKmh: moving > 0 ? recKm / (moving / 3600) : null,
  };
}

/**
 * @param items abastecimentos ativos ({ts, odometerKm, liters, totalPrice, pricePerLiter, fuelType, ethanolPct, fullTank})
 * @param trips uso de cada viagem ({start, km, engineS, idleS, acS, fastKm}; acS e fastKm podem ser null)
 */
export function fuelComparison(items, trips, capacityL) {
  const sorted = [...items].sort((a, b) => a.ts - b.ts);
  const tankPct = tankEthanolAfterEach(sorted, capacityL);
  const tanks = [];
  let start = -1;
  let liters = 0;
  let between = [];
  sorted.forEach((f, i) => {
    if (start >= 0) liters += f.liters;
    if (f.fullTank) {
      const s = sorted[start];
      if (s && s.odometerKm != null && f.odometerKm != null && f.odometerKm > s.odometerKm && liters > 0) {
        tanks.push(tank(s, f, between, f.odometerKm - s.odometerKm, liters, tankPct[start], trips));
      }
      start = i;
      liters = 0;
      between = [];
    } else if (start >= 0) {
      between.push(f);
    }
  });

  const group = (type, use) => tanks.filter((t) => t.type === type && (use == null || t.use === use));
  const hasBoth = (use) => group('ethanol', use).length > 0 && (group('gasoline', use).length > 0 || group('gasoline_premium', use).length > 0);
  const basis = hasBoth('city') ? 'city' : hasBoth('road') ? 'road' : null;
  const lastPrice = (type) => {
    const f = [...sorted].reverse().find((x) => x.fuelType === type && pricePerL(x) != null);
    return f ? pricePerL(f) : null;
  };
  const stats = (type) => {
    const g = group(type, basis);
    const km = g.reduce((s, t) => s + t.km, 0);
    const lit = g.reduce((s, t) => s + t.liters, 0);
    const priced = g.filter((t) => t.cost !== null);
    const pricedKm = priced.reduce((s, t) => s + t.km, 0);
    return {
      tanks: g.length, km, liters: lit, kmPerL: lit > 0 ? km / lit : null,
      costPerKm: pricedKm > 0 ? priced.reduce((s, t) => s + t.cost, 0) / pricedKm : null,
      acPct: weighted(g, (t) => t.acPct), idlePct: weighted(g, (t) => t.idlePct), avgKmh: weighted(g, (t) => t.avgKmh),
      lastPricePerL: lastPrice(type), estimatedFrom: null,
    };
  };
  const fuels = Object.fromEntries(TYPES.map((t) => [t, stats(t)]));
  // Uma gasolina sem tanque medido usa o km/l da outra (as duas rendem perto uma da outra), marcada
  for (const [a, b] of [['gasoline', 'gasoline_premium'], ['gasoline_premium', 'gasoline']]) {
    if (fuels[a].tanks === 0 && fuels[b].tanks > 0) fuels[a] = { ...fuels[a], kmPerL: fuels[b].kmPerL, estimatedFrom: b };
  }
  const eth = fuels.ethanol;
  const ethanolRatio = {};
  for (const g of ['gasoline', 'gasoline_premium']) {
    if (eth.kmPerL != null && fuels[g].kmPerL != null) ethanolRatio[g] = eth.kmPerL / fuels[g].kmPerL;
  }
  let acNote = null;
  const ref = ['gasoline', 'gasoline_premium'].filter((g) => fuels[g].tanks > 0 && fuels[g].acPct != null)
    .reduce((best, g) => (best === null || fuels[g].km > fuels[best].km ? g : best), null);
  if (ref !== null && eth.tanks > 0 && eth.acPct != null) {
    const diff = (eth.acPct - fuels[ref].acPct) * 100;
    if (diff >= AC_NOTE_POINTS) acNote = { fuel: 'ethanol', other: ref, points: diff };
    else if (-diff >= AC_NOTE_POINTS) acNote = { fuel: ref, other: 'ethanol', points: -diff };
  }
  return {
    basis,
    fuels,
    ethanolRatio,
    acNote,
    excludedMix: tanks.filter((t) => t.type === 'mix').length,
    excludedUse: basis === null ? 0 : tanks.filter((t) => t.type !== 'mix' && t.use !== basis).length,
    tanks,
  };
}
