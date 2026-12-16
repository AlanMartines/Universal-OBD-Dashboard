import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, describe, test } from 'node:test';
import { createBackupClient } from '../src/backup.js';
import { KEY, adminToken, internal, startApi, userToken } from './helpers.js';

const CHAVE = 'k'.repeat(40);

/** Contêiner "backup" de mentira: responde como o de verdade e guarda os pedidos recebidos. */
function falsoBackup() {
  const pedidos = [];
  let ocupado = false;
  const estado = { config: { ativo: true, destino: { chaveConfigurada: true } }, trabalho: null, historico: [], locais: [], anterior: false };
  const server = createServer((req, res) => {
    const partes = [];
    req.on('data', (d) => partes.push(d));
    req.on('end', () => {
      const corpo = Buffer.concat(partes);
      const json = req.headers['content-type'] === 'application/json' && corpo.length ? JSON.parse(corpo) : null;
      pedidos.push({
        method: req.method, url: req.url, body: json, bytes: corpo.length, auth: req.headers.authorization, quem: req.headers['x-quem'],
        nome: req.headers['x-nome'], chave: req.headers['x-chave'],
      });
      const responder = (status, dados) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(dados)); };
      if (req.headers.authorization !== `Bearer ${CHAVE}`) return responder(401, { error: 'unauthorized' });
      if (req.url === '/estado') return responder(200, estado);
      if (req.method === 'PUT' && req.url === '/config') {
        if (json?.horario === '99:99') return responder(400, { error: 'invalid_request', message: 'valor inválido: horario' });
        return responder(200, { config: { ...estado.config, horario: json?.horario } });
      }
      if (req.url === '/chaves') return responder(200, { publica: 'age1publica', privada: 'AGE-SECRET-KEY-1PRIVADA' });
      if (ocupado && req.method === 'POST') return responder(409, { error: 'busy' });
      if (req.url === '/remoto') return responder(400, { error: 'destination_missing' });
      if (req.method === 'POST') return responder(202, { ok: true });
      if (req.method === 'DELETE') return responder(200, { ok: true });
      return responder(404, { error: 'not_found' });
    });
  });
  return { server, pedidos, estado, ocupar: (v) => { ocupado = v; } };
}

describe('backup (painel)', () => {
  let app; let pool; let admin; let comum; let falso;

  before(async () => {
    falso = falsoBackup();
    await new Promise((r) => falso.server.listen(0, '127.0.0.1', r));
    ({ app, pool } = await startApi({ BACKUP_URL: `http://127.0.0.1:${falso.server.address().port}`, BACKUP_API_KEY: CHAVE }));
    admin = await adminToken(app);
    comum = await userToken(app, admin, 'backupuser');
  });
  after(async () => {
    await app.close();
    await pool.end();
    falso.server.close();
  });

  test('só o Super Admin vê e mexe; o serviço recebe a chave e quem pediu', async () => {
    const estado = await internal(app, 'GET', '/internal/admin/backup', { token: admin });
    assert.equal(estado.statusCode, 200);
    assert.equal(estado.json().config.ativo, true);
    assert.equal(falso.pedidos.at(-1).auth, `Bearer ${CHAVE}`);
    // Senha confirmada há pouco (o login conta) libera o formulário; perto de vencer, a página pede de novo antes
    assert.equal(estado.json().senhaRecente, true);
    await pool.query("UPDATE sessions SET reauth_at = now() - interval '8 minutes' WHERE user_id = (SELECT id FROM users WHERE username = 'raiz')");
    assert.equal((await internal(app, 'GET', '/internal/admin/backup', { token: admin })).json().senhaRecente, false);
    await pool.query("UPDATE sessions SET reauth_at = now() WHERE user_id = (SELECT id FROM users WHERE username = 'raiz')");
    for (const [method, url] of [['GET', '/internal/admin/backup'], ['POST', '/internal/admin/backup/run'], ['PUT', '/internal/admin/backup/config'], ['POST', '/internal/admin/backup/undo']]) {
      assert.equal((await internal(app, method, url, { token: comum, body: method === 'GET' ? undefined : {} })).statusCode, 403, url);
    }
    assert.equal((await internal(app, 'POST', '/internal/admin/backup/run', { token: admin })).statusCode, 202);
    assert.equal(falso.pedidos.at(-1).quem, 'raiz');
    // Cancelar: vai ao serviço com quem pediu e fica na auditoria
    assert.equal((await internal(app, 'POST', '/internal/admin/backup/cancel', { token: admin })).statusCode, 202);
    assert.equal(falso.pedidos.at(-1).url, '/trabalho/cancelar');
    assert.equal((await internal(app, 'POST', '/internal/admin/backup/cancel', { token: comum })).statusCode, 403);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'backup_cancelado'")).rows[0].n, 1);
  });

  test('configuração: campos conferidos aqui e lá; o campo recusado volta para o painel; segredo não vai à auditoria', async () => {
    const ok = await internal(app, 'PUT', '/internal/admin/backup/config', { token: admin, body: { horario: '03:00', destino: { chave: 'segredo-do-cofre' } } });
    assert.equal(ok.statusCode, 200);
    const log = await pool.query(`SELECT target FROM audit_log WHERE action = 'backup_configurado'`);
    assert.equal(log.rows[0].target, 'chave do cofre');
    assert.ok(!JSON.stringify(log.rows).includes('segredo-do-cofre'));
    const ruim = await internal(app, 'PUT', '/internal/admin/backup/config', { token: admin, body: { horario: '99:99' } });
    assert.equal(ruim.statusCode, 400);
    assert.deepEqual(ruim.json(), { error: 'backup_invalid', detail: 'horario' });
    assert.equal((await internal(app, 'PUT', '/internal/admin/backup/config', { token: admin, body: { outro: 1 } })).statusCode, 400);
  });

  test('restaurar: só caminhos de backup; a chave vai ao serviço e não fica na auditoria', async () => {
    const chave = 'AGE-SECRET-KEY-1TESTE';
    const ok = await internal(app, 'POST', '/internal/admin/backup/restore', { token: admin, body: { origem: 'remoto', caminho: 'diario/obd-2026-12-15.dump.age', chave } });
    assert.equal(ok.statusCode, 202);
    assert.deepEqual(falso.pedidos.at(-1).body, { origem: 'remoto', caminho: 'diario/obd-2026-12-15.dump.age', chave });
    const log = await pool.query(`SELECT target FROM audit_log WHERE action = 'restauracao_pedida'`);
    assert.equal(log.rows[0].target, 'cofre: diario/obd-2026-12-15.dump.age');
    assert.ok(!JSON.stringify((await pool.query('SELECT * FROM audit_log')).rows).includes(chave));
    for (const caminho of ['../etc/passwd', 'diario/obd-2026-12-15.env.age', '/backups/diario/obd-2026-12-15.dump.age']) {
      assert.equal((await internal(app, 'POST', '/internal/admin/backup/restore', { token: admin, body: { origem: 'local', caminho, chave } })).statusCode, 400, caminho);
    }
  });

  test('restaurar de arquivo enviado: o corpo segue em fluxo com o nome e a chave', async () => {
    const corpo = Buffer.alloc(300000, 7);
    const res = await app.inject({
      method: 'POST', url: '/internal/admin/backup/restore-upload', payload: corpo,
      headers: {
        'x-internal-key': KEY, 'x-session-token': admin, 'content-type': 'application/octet-stream',
        'x-nome': 'meu.dump.age', 'x-chave': Buffer.from('AGE-SECRET-KEY-1X').toString('base64'),
      },
    });
    assert.equal(res.statusCode, 202);
    const p = falso.pedidos.at(-1);
    assert.equal(p.url, '/restauracoes/envio');
    assert.equal(p.bytes, 300000);
    assert.equal(p.nome, 'meu.dump.age');
    assert.equal(Buffer.from(p.chave, 'base64').toString(), 'AGE-SECRET-KEY-1X');
  });

  test('um trabalho por vez; sem destino, a lista do cofre avisa', async () => {
    falso.ocupar(true);
    const ocupado = await internal(app, 'POST', '/internal/admin/backup/run', { token: admin });
    assert.equal(ocupado.statusCode, 409);
    assert.equal(ocupado.json().error, 'backup_busy');
    falso.ocupar(false);
    const remoto = await internal(app, 'GET', '/internal/admin/backup/remote', { token: admin });
    assert.equal(remoto.json().error, 'backup_destination_missing');
  });

  test('depois de uma restauração, as migrações rodam de novo (uma vez)', async () => {
    // O bootstrap (migrações e valores iniciais) é o que roda: um valor inicial apagado volta.
    await pool.query("DELETE FROM settings WHERE key = 'mfa_required_admins'");
    falso.estado.historico = [{ tipo: 'restauracao', ok: true, fim: new Date(Date.now() + 1000).toISOString() }];
    await internal(app, 'GET', '/internal/admin/backup', { token: admin });
    assert.equal((await pool.query("SELECT 1 FROM settings WHERE key = 'mfa_required_admins'")).rowCount, 1);
    await pool.query("DELETE FROM settings WHERE key = 'mfa_required_admins'");
    await internal(app, 'GET', '/internal/admin/backup', { token: admin });
    assert.equal((await pool.query("SELECT 1 FROM settings WHERE key = 'mfa_required_admins'")).rowCount, 0, 'a mesma restauração não roda duas vezes');
    falso.estado.historico = [];
  });
});

describe('cliente do serviço de backup', () => {
  test('sem endereço ou sem chave: desligado', async () => {
    assert.equal(createBackupClient({ url: '', key: CHAVE }).enabled, false);
    const cliente = createBackupClient({ url: 'http://backup', key: '' });
    assert.equal(cliente.enabled, false);
    await assert.rejects(cliente.estado(), { code: 'backup_unconfigured' });
  });

  test('fora do ar: backup_unavailable', async () => {
    await assert.rejects(createBackupClient({ url: 'http://127.0.0.1:9', key: CHAVE, timeoutMs: 1000 }).estado(), { code: 'backup_unavailable' });
  });
});
