import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PADRAO, aplicarMudanca, destinoPronto, publico } from '../src/config.js';

const CHAVE_PUB = 'age1drkwld3tkg9uyaaypqygxfz0j3xvf0sstrvqcgnza88pnpc9tp9qnvd9yr';

test('mudança válida entra; segredo vazio mantém o atual; apagar apaga', () => {
  let cfg = aplicarMudanca(structuredClone(PADRAO), {
    ativo: true, horario: '03:15', manter: { diarios: 10 }, travaDias: 30, destinatario: CHAVE_PUB,
    destino: { tipo: 'b2', bucket: 'obd-backup-cofre', pasta: '/OBD/Telemetria/', chaveId: '0012ab', chave: 'K001segredo' },
    healthcheck: 'https://hc.exemplo.org/ping/abc',
  });
  assert.equal(cfg.destino.pasta, 'OBD/Telemetria');
  assert.equal(cfg.manter.diarios, 10);
  assert.equal(cfg.manter.semanais, 4);
  assert.ok(destinoPronto(cfg));
  cfg = aplicarMudanca(cfg, { destino: { chave: '' }, healthcheck: '' });
  assert.equal(cfg.destino.chave, 'K001segredo');
  assert.equal(cfg.healthcheck, 'https://hc.exemplo.org/ping/abc');
  cfg = aplicarMudanca(cfg, { apagar: ['chave', 'healthcheck'] });
  assert.equal(cfg.destino.chave, '');
  assert.equal(cfg.healthcheck, '');
  assert.equal(destinoPronto(cfg), false);
});

test('o que o painel vê não tem a chave nem o endereço do aviso externo', () => {
  const cfg = aplicarMudanca(structuredClone(PADRAO), {
    destino: { bucket: 'obd-backup-cofre', chaveId: '0012ab', chave: 'K001segredo' }, healthcheck: 'https://hc.exemplo.org/ping/codigo-do-aviso-7f3a',
  });
  const texto = JSON.stringify(publico(cfg));
  assert.doesNotMatch(texto, /K001segredo/);
  assert.doesNotMatch(texto, /codigo-do-aviso-7f3a/);
  assert.ok(!publico(cfg).healthcheck);
  assert.equal(publico(cfg).destino.chaveConfigurada, true);
  assert.equal(publico(cfg).healthcheckConfigurado, true);
});

test('valores inválidos são recusados', () => {
  const base = structuredClone(PADRAO);
  for (const ruim of [
    { horario: '25:00' }, { fuso: 'Lua/Base' }, { manter: { diarios: 0 } }, { travaDias: -1 }, { destinatario: 'age1curta' },
    { destino: { tipo: 'ftp' } }, { destino: { bucket: 'a' } }, { destino: { pasta: 'a/../b' } },
    { destino: { endpoint: 'http://sem-tls.exemplo.org' } }, { destino: { chave: 'com espaço' } },
    { healthcheck: 'http://sem-tls.exemplo.org' }, { destino: { tipo: 's3', bucket: 'balde-teste' } },
  ]) {
    assert.throws(() => aplicarMudanca(base, ruim), /valor inválido/, JSON.stringify(ruim));
  }
});
