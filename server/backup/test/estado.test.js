import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

process.env.BACKUP_CONF_DIR = mkdtempSync(join(tmpdir(), 'estado-'));
const { cancelar, executar, ocupado } = await import('../src/estado.js');

test('etapas: a atual, as feitas, as puladas; bytes e estimativa por etapa', async () => {
  let visto;
  const r = await executar('restauracao', 'raiz', async (fase) => {
    fase('conferindo a chave');                       // "baixar do cofre" não houve (arquivo daqui)
    fase('guardando o estado atual antes de restaurar');
    fase('restaurando os dados');
    fase.estimativa(1000);
    fase.bytes(400);
    visto = ocupado();
    return { tabelas: 3 };
  });
  assert.deepEqual(visto.etapas.map((e) => e.estado), ['pulada', 'feita', 'feita', 'pulada', 'atual', 'pendente']);
  assert.equal(visto.fase, 'restaurando os dados');
  assert.equal(visto.bytes, 400);
  assert.equal(visto.estimativa, 1000);
  assert.equal(visto.cancelavel, true);
  assert.ok(visto.agora && visto.bytesEm && visto.etapas[4].inicio);
  assert.equal(r.ok, true);
  assert.equal(ocupado(), null);
});

test('texto fora das etapas só muda o detalhe; nova etapa zera os bytes', async () => {
  await executar('backup', 'agenda', async (fase) => {
    fase('copiando o banco');
    fase.bytes(10);
    fase('removido diario/obd-2026-01-01');
    assert.equal(ocupado().etapa, 0);
    assert.equal(ocupado().bytes, 10);
    fase('guardando os arquivos');
    assert.equal(ocupado().bytes, null);
    assert.deepEqual(ocupado().etapas.map((e) => e.estado).slice(0, 3), ['feita', 'feita', 'atual']);
  });
});

test('cancelar: para os programas, a próxima fase interrompe e o histórico diz quem cancelou', async () => {
  assert.deepEqual(cancelar('raiz', () => {}), { ok: false, motivo: 'idle' });
  let parados = 0;
  const r = await executar('backup', 'agenda', async (fase) => {
    fase('copiando o banco');
    assert.deepEqual(cancelar('raiz', () => { parados += 1; }), { ok: true });
    assert.equal(ocupado().cancelavel, false);
    assert.equal(cancelar('raiz', () => {}).ok, false);
    fase('copiando os papéis do banco');
    return { bytes: 1 };
  });
  assert.equal(parados, 1);
  assert.equal(r.ok, false);
  assert.equal(r.cancelado, true);
  assert.match(r.mensagem, /cancelado no painel por raiz/);
});

test('na troca do banco não dá para cancelar', async () => {
  await executar('restauracao', 'raiz', async (fase) => {
    fase('trocando o banco em uso');
    assert.equal(ocupado().cancelavel, false);
    assert.deepEqual(cancelar('raiz', () => assert.fail('não devia parar')), { ok: false, motivo: 'not_cancellable' });
  });
});
