import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DUMP, ENVIO, antesParaApagar, datasParaApagar, devido, diferencasEnv, interpretarTrava, local, maisRecente, proxima,
} from '../src/regras.js';

test('retenção: fica só a quantidade pedida de datas, as mais novas', () => {
  const nomes = ['obd-2026-12-10.dump.age', 'obd-2026-12-10.env.age', 'obd-2026-12-11.dump.gpg', 'obd-2026-12-12.dump.age', 'outro.txt'];
  assert.deepEqual(datasParaApagar(nomes, 2), ['2026-12-10']);
  assert.deepEqual(datasParaApagar(nomes, 7), []);
  assert.deepEqual(antesParaApagar(['obd-2026-12-10-020000.dump.age', 'obd-2026-12-10-020000.env.age', 'obd-2026-12-11-101500.dump.age'], 1),
    ['obd-2026-12-10-020000.dump.age', 'obd-2026-12-10-020000.env.age']);
});

test('só caminhos de dump conhecidos passam; nada de subir pastas', () => {
  assert.ok(DUMP.test('diario/obd-2026-12-15.dump.age'));
  assert.ok(DUMP.test('mensal/obd-2026-12-01.dump.gpg'));
  assert.ok(DUMP.test('antes-de-restaurar/obd-2026-12-15-101500.dump.age'));
  for (const ruim of ['../etc/passwd', 'diario/../../x.dump.age', 'diario/obd-2026-12-15.env.age', '/backups/diario/obd-2026-12-15.dump.age', 'logs/obd-2026-12-15.dump.age']) {
    assert.equal(DUMP.test(ruim), false, ruim);
  }
  assert.ok(ENVIO.test('obd-2026-12-15.dump.age'));
  assert.equal(ENVIO.test('../x.age'), false);
  assert.equal(ENVIO.test('x.sql'), false);
});

test('agenda no fuso da configuração', () => {
  const cfg = { ativo: true, horario: '02:30', fuso: 'America/Sao_Paulo' };
  const antes = new Date('2026-12-15T05:29:00Z'); // 02:29 em São Paulo (-03)
  const depois = new Date('2026-12-15T05:31:00Z');
  assert.equal(local(depois, cfg.fuso).data, '2026-12-15');
  assert.equal(devido(antes, cfg, '2026-12-14'), false);
  assert.equal(devido(depois, cfg, '2026-12-14'), true);
  assert.equal(devido(depois, cfg, '2026-12-15'), false);
  assert.equal(devido(depois, { ...cfg, ativo: false }, null), false);
  assert.equal(proxima(antes, cfg, '2026-12-14'), '2026-12-15 02:30');
  assert.equal(proxima(depois, cfg, '2026-12-15'), '2026-12-16 02:30');
  assert.equal(local(new Date('2026-12-13T12:00:00Z'), cfg.fuso).semana, 7);
});

test('trava: só vale ligada, em compliance e com os dias pedidos', () => {
  const fl = (mode, duration, unit = 'days') => ({ isClientAuthorizedToRead: true, value: { isFileLockEnabled: true, defaultRetention: { mode, period: { duration, unit } } } });
  assert.equal(interpretarTrava(fl('compliance', 30), 30).ok, true);
  assert.equal(interpretarTrava(fl('compliance', 1, 'years'), 30).dias, 365);
  assert.match(interpretarTrava(fl('governance', 30), 30).motivo, /governance/);
  assert.match(interpretarTrava(fl('compliance', 7), 30).motivo, /7 dias/);
  assert.match(interpretarTrava({ isClientAuthorizedToRead: true, value: { isFileLockEnabled: false } }, 30).motivo, /sem Object Lock/);
  assert.match(interpretarTrava({ isClientAuthorizedToRead: false }, 30).motivo, /permissão/);
  assert.equal(interpretarTrava(null, 0).ok, true);
});

test('o .env só devolve os nomes que mudam, nunca os valores', () => {
  const backup = 'TOTP_ENCRYPTION_KEY=aaa\nAPP_URL=https://a\nPOSTGRES_PASSWORD=x\n';
  const atual = 'TOTP_ENCRYPTION_KEY=bbb\nAPP_URL=https://a\nPOSTGRES_PASSWORD=y\n';
  assert.deepEqual(diferencasEnv(backup, atual), ['TOTP_ENCRYPTION_KEY']);
  assert.deepEqual(diferencasEnv(backup, backup), []);
});

test('teste do cofre usa o dump gravado por último, não o último pelo nome', () => {
  const arq = [
    { nome: 'obd-2026-12-16.dump.gpg', mtime: 1000 }, { nome: 'obd-2026-12-16.dump.age', mtime: 5000 },
    { nome: 'obd-2026-12-16.env.age', mtime: 9000 }, { nome: 'obd-2026-12-15.dump.age', mtime: 100 },
  ];
  assert.equal(maisRecente(arq), 'obd-2026-12-16.dump.age');
  assert.equal(maisRecente([{ nome: 'a.dump.gpg', mtime: 1 }, { nome: 'a.dump.age', mtime: 1 }]), 'a.dump.age');
  assert.equal(maisRecente([{ nome: 'obd.env.age', mtime: 1 }]), null);
});
