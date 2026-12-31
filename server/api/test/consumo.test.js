import { test } from 'node:test';
import assert from 'node:assert/strict';
import { consumptionReport } from '../src/consumo.js';

// Os mesmos casos do ConsumptionReportTest do app (valores genéricos).
const DAY = 864e5;
const t0 = Date.UTC(2026, 2, 1, 15);
const ups = [
  { ts: t0, odometerKm: 1000, liters: 40, totalPrice: 260, fuelType: 'gasoline', fullTank: true },
  { ts: t0 + 9 * DAY, odometerKm: 1400, liters: 40, totalPrice: 260, fuelType: 'gasoline', fullTank: true },
  { ts: t0 + 19 * DAY, odometerKm: 1780, liters: 40, totalPrice: 166, fuelType: 'ethanol', fullTank: true },
];
const usage = {
  week: { km: 20, trips: 1, drivingS: 1200, litersEst: 3 },
  month: { km: 20, trips: 1, drivingS: 1200, litersEst: 3 },
  monthStart: t0 + 31 * DAY,
  total: { km: 170, trips: 4, drivingS: 10200, litersEst: 22.5 },
  km30: 140,
  firstTripTs: t0 + DAY,
  kmSinceFuelUpTrips: 140,
};
const now = t0 + 33 * DAY;
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

test('tanque atual pelo hodômetro e pelos litros estimados', () => {
  const c = consumptionReport(ups, usage, 1943, 22.6, 48, now).current;
  assert.equal(c.fuel, 'ethanol');
  assert.equal(c.km, 163);
  assert.equal(c.kmSource, 'odometer');
  // 23 km do hodômetro sem captura ganham os litros da média gravada (140 km com 22,6 L)
  assert.equal(c.uncoveredKm, 23);
  const liters = 22.6 + 23 / (140 / 22.6);
  near(c.litersEst, liters);
  near(c.kmPerL, 163 / liters);
  near(c.costEst, 4.15 * liters);
  near(c.fullTankKm, (163 / liters) * 48);
  near(c.otherKmPerL, 9.75);
  near(c.ratioToOther, 163 / liters / 9.75);
});

test('diferença pequena entre o hodômetro e as viagens não conta como trecho sem captura', () => {
  const c = consumptionReport(ups, usage, 1923, 22.6, 48, now).current;
  assert.equal(c.km, 143);
  assert.equal(c.uncoveredKm, 0);
  near(c.litersEst, 22.6);
});

test('sem hodômetro, valem os km das viagens desde o abastecimento', () => {
  const c = consumptionReport(ups, usage, null, 22.6, 48, now).current;
  assert.equal(c.kmSource, 'trips');
  assert.equal(c.km, 140);
});

test('etanol sem tanque fechado: estimado pelo tanque atual', () => {
  const r = consumptionReport(ups, { ...usage, kmSinceFuelUpTrips: 163 }, 1943, 22.6, 48, now);
  assert.equal(r.gasoline.tanks, 2);
  assert.equal(r.gasoline.estimated, false);
  near(r.gasoline.lastPricePerL, 6.5);
  assert.equal(r.ethanol.estimated, true);
  assert.equal(r.ratioEstimated, true);
  const ratio = 163 / 22.6 / 9.75;
  near(r.ratio, ratio);
  near(r.ethanolMaxPrice, 6.5 * ratio);
  assert.equal(r.cheaper, 'ethanol');
  near(r.savingPct, 1 - (4.15 / (163 / 22.6)) / (6.5 / 9.75));
});

test('tanque atual curto não compara', () => {
  const r = consumptionReport(ups, usage, 1810, 4, 48, now);
  assert.equal(r.current.ratioToOther, null);
  assert.equal(r.ethanol.kmPerL, null);
  assert.equal(r.ratio, null);
  assert.equal(r.cheaper, null);
});

test('uso por período e gráfico por tanque', () => {
  const r = consumptionReport(ups, usage, 1943, 22.6, 48, now);
  assert.equal(r.total.spent, 686);
  assert.equal(r.month.spent, 0);
  near(r.kmPerDay30, 140 / 30);
  assert.equal(r.chart.length, 2);
  near(r.chart[0].kmPerL, 10);
  near(r.chart[1].kmPerL, 9.5);
  assert.ok(r.chart.every((p) => p.fuel === 'gasoline'));
});

test('sem abastecimentos, só o uso', () => {
  const r = consumptionReport([], usage, null, 0, 48, now);
  assert.equal(r.current, null);
  assert.equal(r.ratio, null);
  assert.equal(r.total.trips, 4);
});
