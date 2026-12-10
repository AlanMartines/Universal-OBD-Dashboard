import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { cleanPoints, createMatcher, legsFromMatch, plausibleLeg, radiusFor, splitRuns } from '../src/map-match.js';

// Coordenadas fictícias, em linha reta, ~11 m por passo e um ponto a cada 2 s.
const T0 = Date.parse('2026-01-01T12:00:00Z');
const pt = (i, extra = {}) => ({ t: new Date(T0 + i * 2000).toISOString(), lat: -10 + i * 0.0001, lon: -50, speed: 20, ...extra });

describe('encaixe nas ruas', () => {
  test('tira posições imprecisas e saltos impossíveis', () => {
    const pts = [pt(0), pt(1, { accuracy: 80 }), pt(2), pt(3, { lat: -9 }), pt(4)];
    assert.deepEqual(cleanPoints(pts).map((p) => p.t), [pt(0).t, pt(2).t, pt(4).t]);
  });

  test('corta em buracos de tempo e em pedaços com a emenda repetida', () => {
    const run = Array.from({ length: 250 }, (_, i) => pt(i));
    const chunks = splitRuns(run, 60000);
    assert.deepEqual(chunks.map((c) => c.length), [100, 100, 52]);
    assert.equal(chunks[0][99], chunks[1][0]);
    const gap = [pt(0), pt(1), pt(100), pt(101)];
    assert.deepEqual(splitRuns(gap, 60000).map((c) => c.length), [2, 2]);
  });

  test('pernas do OSRM viram linhas pelas ruas; o que não encaixou fica reto', () => {
    const chunk = [pt(0), pt(1), pt(2), pt(3)];
    const step = (a, b) => ({ geometry: { coordinates: [[-50, a], [-50.00001, (a + b) / 2], [-50, b]] } });
    const body = {
      code: 'Ok',
      tracepoints: [
        { matchings_index: 0, waypoint_index: 0 },
        { matchings_index: 0, waypoint_index: 1 },
        { matchings_index: 0, waypoint_index: 2 },
        null,
      ],
      matchings: [{ legs: [{ steps: [step(-10, -9.9999)] }, { steps: [step(-9.9999, -9.9998)] }] }],
    };
    const legs = legsFromMatch(chunk, body);
    assert.equal(legs.length, 3);
    assert.equal(legs[0].coords.length, 3);
    assert.equal(legs[1].t, chunk[2].t);
    assert.equal(legs[2].raw, true);
    assert.deepEqual(legs[2].coords, [[chunk[2].lon, chunk[2].lat], [chunk[3].lon, chunk[3].lat]]);
  });

  test('resposta sem encaixe devolve o traço; OSRM fora do ar é erro', async () => {
    const pts = [pt(0), pt(1), pt(2)];
    const noMatch = createMatcher({ url: 'http://osrm.test', fetchImpl: async () => new Response(JSON.stringify({ code: 'NoMatch' }), { status: 400 }) });
    const legs = await noMatch.match(pts, 60000);
    assert.equal(legs.length, 2);
    assert.ok(legs.every((l) => l.raw));
    const down = createMatcher({ url: 'http://osrm.test', fetchImpl: async () => new Response('', { status: 503 }) });
    await assert.rejects(down.match(pts, 60000));
    assert.equal(createMatcher({ url: '' }).enabled, false);
  });

  test('volta na quadra com o carro parado fica reta (GPS oscilando na garagem)', () => {
    const parado = (i) => pt(i, { speed: 0, lat: -10 + i * 0.00005 });
    // 10 s e ~6 m entre as posições, mas o OSRM deu 450 m de rua: impossível parado
    assert.equal(plausibleLeg(parado(0), parado(5), 450), false);
    assert.equal(plausibleLeg(parado(0), parado(5), 40), true);
    // Andando a 40 km/h por 20 s (~220 m de rua com curvas): plausível
    assert.equal(plausibleLeg(pt(0, { speed: 40 }), pt(10, { speed: 40 }), 300), true);
    assert.equal(plausibleLeg(pt(0), pt(1), undefined), true);
    const chunk = [parado(0), parado(5), parado(6)];
    const step = (a, b) => ({ geometry: { coordinates: [[-50, a], [-50.003, a], [-50.003, b], [-50, b]] } });
    const body = {
      code: 'Ok',
      tracepoints: [0, 1, 2].map((w) => ({ matchings_index: 0, waypoint_index: w })),
      matchings: [{ legs: [{ distance: 450, steps: [step(-10, -9.99975)] }, { distance: 5, steps: [step(-9.99975, -9.9997)] }] }],
    };
    const legs = legsFromMatch(chunk, body);
    assert.equal(legs[0].raw, true);
    // Reta entre as pontas encaixadas, não a volta
    assert.deepEqual(legs[0].coords, [[-50, -10], [-50, -9.99975]]);
    assert.equal(legs[1].raw, undefined);
    // Sem vão: cada perna começa onde a anterior terminou
    for (let i = 1; i < legs.length; i += 1) assert.deepEqual(legs[i].coords[0], legs[i - 1].coords.at(-1));
  });

  test('emenda a reta do fim com a última perna encaixada (sem vão no desenho)', () => {
    const chunk = [pt(0), pt(1), pt(2, { lon: -50.0002 })];
    const body = {
      code: 'Ok',
      tracepoints: [{ matchings_index: 0, waypoint_index: 0 }, { matchings_index: 0, waypoint_index: 1 }, null],
      // A rua fica 5 m ao lado das posições cruas
      matchings: [{ legs: [{ distance: 11, steps: [{ geometry: { coordinates: [[-50.00005, -10], [-50.00005, -9.9999]] } }] }] }],
    };
    const legs = legsFromMatch(chunk, body);
    assert.equal(legs.length, 2);
    assert.equal(legs[1].raw, true);
    assert.deepEqual(legs[1].coords[0], [-50.00005, -9.9999]);
    assert.deepEqual(legs[1].coords.at(-1), [-50.0002, chunk[2].lat]);
  });

  test('posição fora da rua (garagem) fica com o GPS cru, emendada na rua', () => {
    const chunk = [pt(0), pt(1), pt(2, { lon: -50.0003 })];
    const geo = (a, b) => ({ geometry: { coordinates: [[-50, a], [-50, b]] } });
    const body = {
      code: 'Ok',
      tracepoints: [
        { matchings_index: 0, waypoint_index: 0, distance: 2 },
        { matchings_index: 0, waypoint_index: 1, distance: 3 },
        { matchings_index: 0, waypoint_index: 2, distance: 25 }, // dentro do lote
      ],
      matchings: [{ legs: [{ distance: 11, steps: [geo(-10, -9.9999)] }, { distance: 11, steps: [geo(-9.9999, -9.9998)] }] }],
    };
    const legs = legsFromMatch(chunk, body);
    assert.equal(legs[0].raw, undefined);
    assert.equal(legs[1].raw, true);
    assert.deepEqual(legs[1].coords.at(-1), [-50.0003, chunk[2].lat]); // termina na posição crua
    assert.deepEqual(legs[1].coords[0], legs[0].coords.at(-1)); // sem vão
  });

  test('posição estimada sem GPS não sai pela precisão; salto impossível continua saindo', () => {
    const est = { estimated: true, accuracy: 80 };
    const pts = [pt(0), pt(1, est), pt(2, { accuracy: 80 }), pt(3, est), pt(4, { ...est, lat: -9 }), pt(5)];
    assert.deepEqual(cleanPoints(pts).map((p) => p.t), [pt(0).t, pt(1).t, pt(3).t, pt(5).t]);
  });

  test('raio do encaixe: o dobro do GPS (10 a 40 m); a estimada, a própria precisão até 50 m', () => {
    // o OSRM busca até 3 vezes o valor (é o desvio-padrão): vai a própria precisão, entre 5 e 25 m
    assert.equal(radiusFor({ accuracy: 3 }), 5);
    assert.equal(radiusFor({ accuracy: 12 }), 12);
    assert.equal(radiusFor({ accuracy: 30 }), 25);
    assert.equal(radiusFor({}), 10);
    assert.equal(radiusFor({ estimated: true, accuracy: 25 }), 25);
    assert.equal(radiusFor({ estimated: true, accuracy: 300 }), 50);
    assert.equal(radiusFor({ estimated: true, accuracy: 3 }), 10);
    assert.equal(radiusFor({ estimated: true }), 50);
  });

  test('estimada a 25 m da rua (túnel) fica encaixada; a do GPS, à mesma distância, fica crua', () => {
    const geo = (a, b) => ({ geometry: { coordinates: [[-50, a], [-50, b]] } });
    const body = {
      code: 'Ok',
      tracepoints: [
        { matchings_index: 0, waypoint_index: 0, distance: 2 },
        { matchings_index: 0, waypoint_index: 1, distance: 25 },
        { matchings_index: 0, waypoint_index: 2, distance: 3 },
      ],
      matchings: [{ legs: [{ distance: 11, steps: [geo(-10, -9.9999)] }, { distance: 11, steps: [geo(-9.9999, -9.9998)] }] }],
    };
    const estimada = legsFromMatch([pt(0), pt(1, { estimated: true, accuracy: 40 }), pt(2)], body);
    assert.ok(estimada.every((l) => !l.raw));
    const gps = legsFromMatch([pt(0), pt(1, { accuracy: 20 }), pt(2)], body);
    assert.ok(gps.every((l) => l.raw));
  });

  test('o pedido ao OSRM leva o raio de cada posição', async () => {
    let url = '';
    const m = createMatcher({ url: 'http://osrm.test', fetchImpl: async (u) => { url = String(u); return new Response(JSON.stringify({ code: 'NoMatch' }), { status: 400 }); } });
    await m.match([pt(0, { accuracy: 5 }), pt(1, { estimated: true, accuracy: 45 }), pt(2, { estimated: true, accuracy: 120 })], 60000);
    assert.equal(new URL(url).searchParams.get('radiuses'), '5;45;50');
  });
});
