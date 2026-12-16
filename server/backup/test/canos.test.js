import assert from 'node:assert/strict';
import { Readable, Writable } from 'node:stream';
import { test } from 'node:test';
import { repartir } from '../src/processos.js';

// Origem grande (bem mais que o cano), destino principal lento e um curioso que lê só o começo e fecha
test('o curioso que fecha cedo não trava a origem: o principal recebe tudo', async () => {
  const TOTAL = 20 * 1024 * 1024;
  const pedaco = Buffer.alloc(64 * 1024, 7);
  let gerados = 0;
  const origem = new Readable({
    read() {
      if (gerados >= TOTAL) return this.push(null);
      gerados += pedaco.length;
      this.push(pedaco);
    },
  });
  let recebidos = 0;
  const principal = new Writable({
    highWaterMark: 16 * 1024,
    write(c, _e, cb) { recebidos += c.length; setImmediate(cb); },
  });
  let lidos = 0;
  const curioso = new Writable({
    highWaterMark: 16 * 1024,
    write(c, _e, cb) {
      lidos += c.length;
      if (lidos > 100 * 1024) { this.destroy(); return; }   // leu o índice e foi embora, sem esvaziar o cano
      setTimeout(cb, 5);
    },
  });
  const fim = new Promise((resolve, reject) => { principal.on('finish', resolve); principal.on('error', reject); });
  repartir(origem, principal, curioso);
  await Promise.race([fim, new Promise((_, rej) => setTimeout(() => rej(new Error('travou')), 10000))]);
  assert.equal(recebidos, TOTAL);
});

test('o curioso recebe no máximo o limite e é fechado', async () => {
  const origem = Readable.from([Buffer.alloc(3000, 1), Buffer.alloc(3000, 2), Buffer.alloc(3000, 3)]);
  let recebidos = 0;
  const principal = new Writable({ write(c, _e, cb) { recebidos += c.length; cb(); } });
  let lidos = 0;
  const curioso = new Writable({ write(c, _e, cb) { lidos += c.length; cb(); } });
  const fechado = new Promise((r) => curioso.on('finish', r));
  const fim = new Promise((r) => principal.on('finish', r));
  repartir(origem, principal, curioso, 5000);
  await Promise.all([fim, fechado]);
  assert.equal(recebidos, 9000);
  assert.equal(lidos, 6000);
});
