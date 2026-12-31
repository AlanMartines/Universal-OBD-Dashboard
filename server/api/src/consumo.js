// Resumo (tanque atual, gasolina × etanol e uso): as mesmas contas do app (ConsumptionReport.kt), com os
// mesmos nomes. Os abastecimentos vêm do app; os km e litros do uso, das amostras e do resumo diário do painel.

import { burnedCost } from './fuel.js';

const GASOLINE = new Set(['gasoline', 'gasoline_premium']);
/** Tanque com essa % ou mais de etanol da bomba conta como etanol (FuelCalibration.ETHANOL_CLASS_MIN_PCT). */
const ETHANOL_CLASS_MIN_PCT = 50;
/** Tanque atual só vira comparação com esta distância. */
export const MIN_CURRENT_KM = 50;

const fuelOf = (pct) => (pct >= ETHANOL_CLASS_MIN_PCT ? 'ethanol' : 'gasoline');

/** % de etanol do que foi colocado (gasolina = 0; mistura pela % informada; null = desconhecido). */
function ethanolPctOf(f) {
  if (GASOLINE.has(f.fuelType)) return 0;
  if (f.fuelType === 'ethanol') return 100;
  return f.ethanolPct == null ? null : Math.min(100, Math.max(0, f.ethanolPct));
}

/** % de etanol no tanque logo depois de cada abastecimento (parcial sem o nível de antes conta como tanque vazio). */
export function tankEthanolAfterEach(sorted, capacityL) {
  let pct = 0;
  return sorted.map((f) => {
    const before = f.fullTank ? Math.max(0, capacityL - f.liters) : 0;
    const added = ethanolPctOf(f);
    if (added !== null && before + f.liters > 0) pct = (before * pct + f.liters * added) / (before + f.liters);
    return pct;
  });
}

function fuelOfFuelUp(f) {
  if (GASOLINE.has(f.fuelType)) return 'gasoline';
  if (f.fuelType === 'ethanol') return 'ethanol';
  return f.ethanolPct == null ? null : fuelOf(f.ethanolPct);
}

export const pricePerL = (f) => f.pricePerLiter ?? (f.totalPrice != null && f.liters > 0 ? f.totalPrice / f.liters : null);

/**
 * @param items abastecimentos ativos ({ts, odometerKm, liters, totalPrice, pricePerLiter, fuelType, ethanolPct, fullTank})
 * @param usage {week, month, total, km30, firstTripTs, kmSinceFuelUpTrips} (cada período: {km, trips, drivingS, litersEst})
 */
export function consumptionReport(items, usage, odometerNowKm, litersSinceFuelUp, capacityL, now) {
  const sorted = [...items].sort((a, b) => a.ts - b.ts);
  const tankPct = tankEthanolAfterEach(sorted, capacityL);

  // Intervalos entre tanques cheios (a mesma regra do app), com o combustível do tanque que os abriu
  const intervals = [];
  let start = -1;
  let liters = 0;
  let between = [];
  sorted.forEach((f, i) => {
    if (start >= 0) {
      liters += f.liters;
      if (!f.fullTank) between.push(f);
    }
    if (f.fullTank) {
      const s = sorted[start];
      if (s && s.odometerKm != null && f.odometerKm != null && f.odometerKm > s.odometerKm && liters > 0) {
        const km = f.odometerKm - s.odometerKm;
        intervals.push({ from: s.ts, to: f.ts, km, liters, cost: burnedCost(s, f, between), kmPerL: km / liters, fuel: fuelOf(tankPct[start]) });
      }
      start = i;
      liters = 0;
      between = [];
    }
  });

  const lastPrice = (fuel) => {
    const f = [...sorted].reverse().find((x) => fuelOfFuelUp(x) === fuel && pricePerL(x) != null);
    return f ? pricePerL(f) : null;
  };
  const closed = (fuel) => {
    const iv = intervals.filter((i) => i.fuel === fuel);
    const km = iv.reduce((s, i) => s + i.km, 0);
    const lit = iv.reduce((s, i) => s + i.liters, 0);
    const priced = iv.filter((i) => i.cost !== null);
    const pricedKm = priced.reduce((s, i) => s + i.km, 0);
    return {
      tanks: iv.length, km, liters: lit, kmPerL: lit > 0 ? km / lit : null,
      costPerKm: pricedKm > 0 ? priced.reduce((s, i) => s + i.cost, 0) / pricedKm : null,
      lastPricePerL: lastPrice(fuel), estimated: false,
    };
  };
  let gasoline = closed('gasoline');
  let ethanol = closed('ethanol');

  // Tanque atual
  let current = null;
  const last = sorted[sorted.length - 1];
  if (last) {
    const fuel = fuelOf(tankPct[sorted.length - 1]);
    const odoKm = odometerNowKm != null && last.odometerKm != null && odometerNowKm > last.odometerKm ? odometerNowKm - last.odometerKm : null;
    const km = odoKm ?? usage.kmSinceFuelUpTrips ?? 0;
    // Km do hodômetro rodados sem captura não têm litros: ganham os da média do que foi gravado (como o app,
    // TripComputer.sinceFuelUpByOdometer); o hodômetro lê ~2 % abaixo do GPS, então só passa de 5 km e de 5 %
    const tripsKm = usage.kmSinceFuelUpTrips;
    const gapKm = odoKm != null && tripsKm > 0 ? odoKm - tripsKm : 0;
    const uncoveredKm = gapKm >= 5 && gapKm >= odoKm * 0.05 && litersSinceFuelUp > 0.2 ? gapKm : 0;
    const litersEst = uncoveredKm ? litersSinceFuelUp + uncoveredKm / (tripsKm / litersSinceFuelUp) : litersSinceFuelUp;
    const kmPerL = km >= 1 && litersEst > 0.2 ? km / litersEst : null;
    const price = pricePerL(last);
    const other = (fuel === 'ethanol' ? gasoline : ethanol).kmPerL;
    current = {
      since: last.ts, fuel, fuelType: last.fuelType, pricePerL: price, km, kmSource: odoKm != null ? 'odometer' : 'trips', uncoveredKm,
      litersEst, kmPerL, costEst: price != null ? price * litersEst : null,
      fullTankKm: kmPerL != null ? kmPerL * capacityL : null, otherKmPerL: other,
      ratioToOther: kmPerL != null && other != null && km >= MIN_CURRENT_KM ? kmPerL / other : null,
    };
    // Sem tanque fechado deste combustível: o tanque atual vale como estimativa
    if (kmPerL != null && km >= MIN_CURRENT_KM) {
      const est = (s) => (s.kmPerL != null ? s : {
        ...s, km, liters: litersEst, kmPerL, costPerKm: price != null ? price / kmPerL : null, estimated: true,
      });
      if (fuel === 'gasoline') gasoline = est(gasoline); else ethanol = est(ethanol);
    }
  }

  const ratio = gasoline.kmPerL != null && ethanol.kmPerL != null ? ethanol.kmPerL / gasoline.kmPerL : null;
  const gp = gasoline.lastPricePerL;
  const ep = ethanol.lastPricePerL;
  const gCost = gp != null && gasoline.kmPerL != null ? gp / gasoline.kmPerL : null;
  const eCost = ep != null && ethanol.kmPerL != null ? ep / ethanol.kmPerL : null;
  const both = gCost !== null && eCost !== null;

  const spentSince = (from) => sorted.filter((f) => f.ts >= from).reduce((s, f) => s + (f.totalPrice ?? 0), 0);
  const DAY = 864e5;
  const days30 = usage.firstTripTs != null ? Math.max(1, (now - Math.max(usage.firstTripTs, now - 30 * DAY)) / DAY) : null;

  return {
    current,
    gasoline,
    ethanol,
    ratio,
    ratioEstimated: gasoline.estimated || ethanol.estimated,
    ethanolMaxPrice: ratio !== null && gp != null ? gp * ratio : null,
    cheaper: both ? (eCost < gCost ? 'ethanol' : 'gasoline') : null,
    savingPct: both ? 1 - Math.min(gCost, eCost) / Math.max(gCost, eCost) : null,
    week: { ...usage.week, spent: spentSince(now - 7 * DAY) },
    month: { ...usage.month, spent: spentSince(usage.monthStart) },
    total: { ...usage.total, spent: spentSince(-Infinity) },
    kmPerDay30: days30 !== null ? usage.km30 / days30 : null,
    capacityL,
    chart: intervals.map((i) => ({ from: i.from, to: i.to, kmPerL: i.kmPerL, fuel: i.fuel, km: i.km, liters: i.liters })),
  };
}
