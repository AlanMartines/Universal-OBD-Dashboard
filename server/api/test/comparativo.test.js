import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fuelComparison } from '../src/comparativo.js';
import { burnedCost } from '../src/fuel.js';

// Os mesmos casos do FuelComparisonTest do app (valores genéricos).
const cases = JSON.parse(readFileSync(new URL('../../../app/src/test/resources/comparativo-combustiveis.json', import.meta.url), 'utf8'));
const run = () => fuelComparison(cases.fuelUps, cases.trips, cases.capacityL);
const near = (a, b, msg) => assert.ok(a === b || Math.abs(a - b) < 1e-5, `${msg}: ${a} ≠ ${b}`);

function same(actual, expected, path) {
  if (expected === null || typeof expected !== 'object') {
    if (typeof expected === 'number') near(actual, expected, path);
    else assert.equal(actual ?? null, expected, path);
    return;
  }
  for (const [k, v] of Object.entries(expected)) same(actual?.[k], v, `${path}.${k}`);
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), `${path}: chaves`);
}

test('comparativo igual aos casos compartilhados com o app', () => {
  const c = run();
  same({ ...c, acNote: c.acNote }, cases.expected, 'comparativo');
});

test('compara cidade com cidade e deixa a estrada, a troca e o sem uso de fora', () => {
  const c = run();
  assert.equal(c.basis, 'city');
  assert.deepEqual(c.tanks.map((t) => t.use), ['road', 'city', 'city', null, 'city', 'city', null, null]);
  assert.equal(c.tanks[7].type, 'mix');
  assert.equal(c.excludedMix, 1);
  assert.equal(c.excludedUse, 3);
  near(c.fuels.gasoline_premium.kmPerL, 780 / 80, 'aditivada na cidade');
  near(c.fuels.ethanol.kmPerL, 590 / 82, 'etanol na cidade');
  near(c.ethanolRatio.gasoline_premium, (590 / 82) / (780 / 80), 'razão');
  // Comum sem tanque: km/l emprestado da aditivada, marcado
  assert.equal(c.fuels.gasoline.estimatedFrom, 'gasoline_premium');
  assert.equal(c.fuels.gasoline.tanks, 0);
  assert.equal(c.fuels.gasoline.lastPricePerL, 5.6);
});

test('ar-condicionado bem mais ligado no etanol vira aviso', () => {
  const c = run();
  assert.equal(c.acNote.fuel, 'ethanol');
  assert.equal(c.acNote.other, 'gasoline_premium');
  assert.ok(c.acNote.points >= 15);
});

test('tanque fechado com outro combustível custa pelo preço do que foi queimado', () => {
  const start = { liters: 40, totalPrice: 248, pricePerLiter: 6.2, fuelType: 'gasoline_premium' };
  const end = { liters: 40, totalPrice: 160, pricePerLiter: 4, fuelType: 'ethanol' };
  assert.equal(burnedCost(start, end, []), 248);
  assert.equal(burnedCost(start, { ...end, fuelType: 'gasoline_premium' }, []), 160);
  assert.equal(burnedCost(start, end, [{ totalPrice: 50 }]), 298);
  assert.equal(burnedCost(start, end, [{ totalPrice: null }]), null);
  assert.equal(burnedCost({ ...start, totalPrice: null, pricePerLiter: null }, end, []), null);
  assert.equal(run().tanks[3].cost, 248);
});
