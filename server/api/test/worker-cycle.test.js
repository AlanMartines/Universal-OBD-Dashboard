import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createCycle, RECENT_DAYS } from '../src/worker-cycle.js';

describe('volta do worker', () => {
  const setup = () => {
    const calls = [];
    const fail = new Set();
    const step = (name) => [name, async (days) => { calls.push(`${name}:${days}`); if (fail.has(name)) throw new Error('tempo esgotado'); }];
    const cycle = createCycle({
      steps: [step('a'), step('b'), step('c')],
      purge: async () => { calls.push('limpeza'); if (fail.has('limpeza')) throw new Error('x'); },
      fullDays: 91,
      onError: (name) => calls.push(`erro ${name}`),
    });
    return { fail, run: async () => { calls.length = 0; const ok = await cycle(); return [ok, ...calls]; } };
  };

  test('começa pelo período inteiro e depois refaz só os últimos dias', async () => {
    const { run } = setup();
    assert.deepEqual(await run(), [true, 'a:91', 'b:91', 'c:91', 'limpeza']);
    assert.deepEqual(await run(), [true, `a:${RECENT_DAYS}`, `b:${RECENT_DAYS}`, `c:${RECENT_DAYS}`, 'limpeza']);
  });

  test('a falha de um resumo não para os outros, segura a limpeza e refaz o período inteiro dele', async () => {
    const { fail, run } = setup();
    fail.add('a');
    assert.deepEqual(await run(), [false, 'a:91', 'erro a', 'b:91', 'c:91']);
    fail.clear();
    assert.deepEqual(await run(), [true, 'a:91', 'b:3', 'c:3', 'limpeza']);
    fail.add('b');
    await run();
    fail.clear();
    assert.deepEqual(await run(), [true, 'a:3', 'b:91', 'c:3', 'limpeza']);
  });

  test('a falha da limpeza conta como volta com erro', async () => {
    const { fail, run } = setup();
    fail.add('limpeza');
    assert.deepEqual(await run(), [false, 'a:91', 'b:91', 'c:91', 'limpeza', 'erro limpeza']);
  });
});
