import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { OIL_BASES, OIL_RULES, apiRank, effectiveInterval, oilLifeStatus, oilSpecOk, tripOilKm } from '../src/oil-life.js';
import { maintenanceOverview } from '../src/maintenance.js';

const DAY = 864e5;
const now = Date.UTC(2026, 10, 12, 12);

test('regras iguais às do app: a cópia do servidor bate com o arquivo do app', () => {
  const app = new URL('../../../app/src/main/assets/oil-life.json', import.meta.url);
  if (!existsSync(app)) return;   // o servidor pode ser montado sem o app (só server/)
  assert.deepEqual(OIL_RULES, JSON.parse(readFileSync(app, 'utf8')));
  assert.deepEqual(OIL_BASES, ['mineral', 'semissintetico', 'sintetico']);
});

test('km de uso por viagem: sem motor, km puros; marcha lenta vira km; frio e rotação alta multiplicam até maxFactor', () => {
  assert.equal(tripOilKm(10, 0, 0, 0, 0), 10);
  assert.equal(tripOilKm(10, null, null, null, null), 10);
  // 1 hora em marcha lenta = 53 km, sem frio nem rotação alta
  assert.equal(tripOilKm(0, 3600, 3600, 0, 0), 53);
  // 20 km, 1/4 do tempo frio: × 1,25
  assert.equal(tripOilKm(20, 1200, 0, 300, 0), 25);
  // tudo frio e em rotação alta: limitado a × 2
  assert.equal(tripOilKm(20, 600, 0, 600, 600), 40);
});

test('intervalo efetivo: o menor entre o item e a base do óleo; ausentes não contam', () => {
  assert.deepEqual(effectiveInterval(10000, 12, 'mineral'), { km: 5000, months: 6 });
  assert.deepEqual(effectiveInterval(7000, null, 'sintetico'), { km: 7000, months: 12 });
  assert.deepEqual(effectiveInterval(null, null, null), { km: null, months: null });
  assert.deepEqual(effectiveInterval(7000, 12, 'outra'), { km: 7000, months: 12 });
});

test('classificação API e óleo conforme o manual', () => {
  assert.ok(apiRank('SP') > apiRank('SL'));
  assert.equal(apiRank('sn'), apiRank('SN'));
  assert.equal(apiRank('XX'), -1);
  const item = { oilViscosity: '5W-30, 10W-30', oilApiMin: 'SL' };
  assert.equal(oilSpecOk(item, { oilViscosity: '5w30', oilApi: 'SN' }), true);
  assert.equal(oilSpecOk(item, { oilViscosity: '10W-30', oilApi: 'SL' }), true);
  assert.equal(oilSpecOk(item, { oilViscosity: '20W-50', oilApi: 'SN' }), false);
  assert.equal(oilSpecOk(item, { oilViscosity: '5W-30', oilApi: 'SJ' }), false);
  assert.equal(oilSpecOk(item, { oilViscosity: null, oilApi: null }), true, 'sem o que comparar');
  assert.equal(oilSpecOk({}, { oilViscosity: '20W-50', oilApi: 'SG' }), true);
});

const item = { id: 1, intervalKm: 10000, intervalMonths: 12, wear: 'engine_oil', oilViscosity: '5W-30', oilApiMin: 'SL' };
const troca = { id: 9, itemId: 1, ts: now - 30 * DAY, odometerKm: 100000, oilViscosity: '5W-30', oilBase: 'semissintetico', oilApi: 'SN' };

test('vida do óleo com dados do motor: fator por viagem, km reais restantes e pior nível', () => {
  const trips = [
    { started: now - 40 * DAY, km: 500, engineS: 3600, idleS: 0, coldS: 3600, highS: 0 },   // antes da troca: não conta
    { started: now - 20 * DAY, km: 3000, engineS: 36000, idleS: 0, coldS: 0, highS: 0 },
    { started: now - 10 * DAY, km: 1000, engineS: 7200, idleS: 3600, coldS: 3600, highS: 0 },
  ];
  // usado = 3000 + (1000 + 53) × 1,5 = 4579,5; real 4000; fator 1,1449; vida 54,2 %
  const s = oilLifeStatus(item, [troca], trips, 104000, now);
  assert.equal(s.oil.usedKm, 4579.5);
  assert.equal(s.oil.realKm, 4000);
  assert.ok(Math.abs(s.oil.factor - 4579.5 / 4000) < 1e-12);
  assert.ok(Math.abs(s.oil.lifePct - 54.205) < 1e-9);
  assert.equal(s.oil.intervalKm, 10000);
  assert.equal(s.oil.base, 'semissintetico');
  assert.equal(s.oil.specOk, true);
  // restante pela vida: 5420,5 / 1,1449 ≈ 4734 km reais (menor que o do hodômetro: 106000 + ... = 6000)
  assert.ok(Math.abs(s.remainingKm - 5420.5 / (4579.5 / 4000)) < 1e-9);
  assert.equal(s.nextKm, 104000 + s.remainingKm);
  assert.equal(s.level, 'OK');
  assert.ok(s.nextAt > now, 'a data segue a regra antiga');
  // uso pesado: passa do intervalo e vence
  const pesado = oilLifeStatus(item, [troca], [{ started: now - DAY, km: 6000, engineS: 7200, coldS: 7200, idleS: 0, highS: 0 }], 106000, now);
  assert.equal(pesado.oil.lifePct, 0);
  assert.equal(pesado.oil.factor, 2);
  assert.equal(pesado.level, 'DUE');
  // a base mineral encurta o intervalo para 5.000 km
  const mineral = oilLifeStatus(item, [{ ...troca, oilBase: 'mineral' }], trips, 104000, now);
  assert.equal(mineral.oil.intervalKm, 5000);
  assert.equal(mineral.oil.intervalMonths, 6);
  assert.equal(mineral.level, 'SOON');
});

test('poucos km: fator 1; sem dados do motor: a regra antiga com o intervalo efetivo', () => {
  const curto = oilLifeStatus(item, [troca], [{ started: now - DAY, km: 10, engineS: 900, idleS: 900, coldS: 900, highS: 0 }], 100010, now);
  assert.equal(curto.oil.factor, 1);
  const sem = oilLifeStatus(item, [{ ...troca, oilBase: 'mineral' }], [{ started: now - DAY, km: 4000, engineS: null }], 104800, now);
  assert.deepEqual([sem.oil.lifePct, sem.oil.usedKm, sem.oil.realKm, sem.oil.factor], [null, null, null, null]);
  assert.equal(sem.nextKm, 105000, 'hodômetro da troca + 5.000 da base mineral');
  assert.equal(sem.remainingKm, 200);
  assert.equal(sem.level, 'SOON');
  // a próxima troca anotada pelo mecânico continua valendo, e o óleo fora do manual é marcado
  const anotada = oilLifeStatus({ ...item, nextKm: 104900 }, [{ ...troca, oilViscosity: '20W-50' }], [], 104800, now);
  assert.equal(anotada.nextKm, 104900);
  assert.equal(anotada.oil.specOk, false);
  // sem registro: sem registro, com o oil presente
  const nunca = oilLifeStatus(item, [], [], 100000, now);
  assert.equal(nunca.level, 'UNKNOWN');
  assert.equal(nunca.oil.lifePct, null);
});

test('a regra antiga vence quando é pior: vida em dia, mas a data já passou', () => {
  const velho = { ...troca, ts: now - 400 * DAY };
  const s = oilLifeStatus(item, [velho], [{ started: now - DAY, km: 100, engineS: 600, idleS: 0, coldS: 0, highS: 0 }], 100100, now);
  assert.ok(s.oil.lifePct > 90);
  assert.equal(s.level, 'DUE');
});

test('overview: só o item do óleo usa as viagens; os outros seguem a regra antiga', () => {
  const items = [item, { id: 2, name: 'Velas', intervalKm: 10000 }];
  const records = [troca, { id: 10, itemId: 2, ts: now - 30 * DAY, odometerKm: 100000 }];
  const trips = [{ started: now - DAY, km: 1000, engineS: 3600, idleS: 0, coldS: 3600, highS: 0 }];
  const ov = maintenanceOverview(items, records, 101000, now, trips);
  const oleo = ov.items.find((i) => i.id === 1);
  const velas = ov.items.find((i) => i.id === 2);
  assert.equal(oleo.status.oil.usedKm, 2000);
  assert.equal(velas.status.oil, undefined);
  assert.equal(velas.status.remainingKm, 9000);
});
