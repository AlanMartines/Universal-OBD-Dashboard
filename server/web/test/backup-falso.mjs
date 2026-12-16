import { createServer } from 'node:http';

export const BACKUP_KEY = 'chave-do-backup-de-teste-com-mais-de-32-caracteres';

/** Contêiner "backup" de mentira para a página Backup: guarda os pedidos e responde como o de verdade. */
export function falsoBackup() {
  const pedidos = [];
  const estado = {
    config: {
      ativo: true, horario: '02:30', fuso: 'America/Sao_Paulo', manter: { diarios: 7, semanais: 4, mensais: 6 }, travaDias: 30,
      destinatario: 'age1drkwld3tkg9uyaaypqygxfz0j3xvf0sstrvqcgnza88pnpc9tp9qnvd9yr', healthcheckConfigurado: false, destinoPronto: true,
      destino: { tipo: 'b2', bucket: 'balde-teste', pasta: 'OBD', endpoint: '', regiao: '', chaveId: '0012ab', chaveConfigurada: true },
    },
    trabalho: null,
    historico: [{ tipo: 'backup', quem: 'agenda', inicio: '2026-12-15T05:30:00Z', fim: '2026-12-15T05:30:40Z', ok: true, bytes: 33000000, tabelas: 27, arquivo: 'diario/obd-2026-12-15.dump.age', trava: { ok: true } },
      { tipo: 'backup', quem: 'raiz', inicio: '2026-12-14T05:30:00Z', fim: '2026-12-14T05:31:00Z', ok: false, cancelado: true, mensagem: 'cancelado no painel por raiz' }],
    trava: { ok: true, dias: 30, em: '2026-12-15T05:30:40Z' },
    proxima: '2026-12-16 02:30',
    ultimoTeste: { mes: '2026-12', ok: true },
    locais: [{ caminho: 'diario/obd-2026-12-15.dump.age', bytes: 33000000, data: '2026-12-15T05:30:20Z' }],
    anterior: true,
  };
  const server = createServer((req, res) => {
    const partes = [];
    req.on('data', (d) => partes.push(d));
    req.on('end', () => {
      const corpo = Buffer.concat(partes);
      pedidos.push({ method: req.method, url: req.url, bytes: corpo.length, body: req.headers['content-type'] === 'application/json' && corpo.length ? JSON.parse(corpo) : null, nome: req.headers['x-nome'], chave: req.headers['x-chave'] });
      const json = (status, dados) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(dados)); };
      if (req.headers.authorization !== `Bearer ${BACKUP_KEY}`) return json(401, { error: 'unauthorized' });
      if (req.url === '/estado') return json(200, estado);
      if (req.url === '/chaves') return json(200, { publica: 'age1novapublica', privada: 'AGE-SECRET-KEY-1PRIVADADETESTE' });
      if (req.url === '/trabalho/cancelar') {
        if (!estado.trabalho) return json(409, { error: 'backup_idle' });
        if (!estado.trabalho.cancelavel) return json(409, { error: 'backup_not_cancellable' });
        return json(202, { ok: true });
      }
      if (req.url === '/remoto') return json(200, { arquivos: [{ caminho: 'mensal/obd-2026-12-01.dump.age', bytes: 1000, data: '2026-12-01T05:30:00Z' }] });
      if (req.method === 'PUT') return json(200, { config: estado.config });
      if (req.method === 'POST') return json(202, { ok: true });
      return json(200, { ok: true });
    });
  });
  return { server, pedidos, estado };
}
