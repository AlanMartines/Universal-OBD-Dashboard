/*
 * Cliente do contêiner "backup" (backup e restauração do banco). Só a API fala com ele, pela rede interna do
 * Compose e com o BACKUP_API_KEY. Sem BACKUP_URL ou sem a chave, a página Backup avisa que o serviço não está
 * configurado.
 */
const CODIGOS = { 400: 'backup_invalid', 401: 'backup_unconfigured', 404: 'backup_not_found', 409: 'backup_busy', 413: 'backup_too_large' };

export function createBackupClient({ url, key, fetchImpl = fetch, timeoutMs = 15000 }) {
  const base = (url || '').replace(/\/+$/, '');
  const pronto = Boolean(base && key);

  async function pedir(caminho, { method = 'GET', body, quem, headers = {}, stream, timeout = timeoutMs } = {}) {
    if (!pronto) throw Object.assign(new Error('backup não configurado'), { code: 'backup_unconfigured' });
    const h = { authorization: `Bearer ${key}`, ...headers };
    if (quem) h['x-quem'] = quem;
    if (body !== undefined) h['content-type'] = 'application/json';
    let res;
    try {
      res = await fetchImpl(`${base}${caminho}`, {
        method,
        headers: h,
        body: stream ?? (body !== undefined ? JSON.stringify(body) : undefined),
        ...(stream ? { duplex: 'half' } : {}),
        signal: timeout ? AbortSignal.timeout(timeout) : undefined,
      });
    } catch {
      throw Object.assign(new Error('backup fora do ar'), { code: 'backup_unavailable' });
    }
    const dados = await res.json().catch(() => ({}));
    if (!res.ok) {
      const code = dados.error === 'destination_missing' ? 'backup_destination_missing'
        : ['backup_idle', 'backup_not_cancellable'].includes(dados.error) ? dados.error
          : CODIGOS[res.status] ?? 'backup_unavailable';
      // A mensagem do serviço diz qual campo ou por que recusou (nunca leva segredo); o painel mostra.
      throw Object.assign(new Error(dados.message || `backup ${res.status}`), { code, status: res.status, detail: dados.message });
    }
    return dados;
  }

  return {
    enabled: pronto,
    estado: () => pedir('/estado'),
    config: (mudanca, quem) => pedir('/config', { method: 'PUT', body: mudanca, quem }),
    chaves: (quem) => pedir('/chaves', { method: 'POST', quem }),
    fazer: (quem) => pedir('/backups', { method: 'POST', quem }),
    testar: (quem) => pedir('/teste', { method: 'POST', quem }),
    cancelar: (quem) => pedir('/trabalho/cancelar', { method: 'POST', quem }),
    trava: (quem) => pedir('/trava', { method: 'POST', quem, timeout: 60000 }),
    remoto: () => pedir('/remoto', { timeout: 60000 }),
    restaurar: ({ origem, caminho, chave }, quem) => pedir('/restauracoes', { method: 'POST', body: { origem, caminho, chave }, quem }),
    /** Restaura de um arquivo enviado: o corpo segue em fluxo, sem passar inteiro pela memória. */
    enviar: ({ nome, chave, stream, tamanho }, quem) => pedir('/restauracoes/envio', {
      method: 'POST',
      quem,
      stream,
      timeout: 0,
      headers: {
        'content-type': 'application/octet-stream',
        'x-nome': nome,
        'x-chave': Buffer.from(chave, 'utf8').toString('base64'),
        ...(tamanho ? { 'content-length': String(tamanho) } : {}),
      },
    }),
    desfazer: (quem) => pedir('/restauracoes/desfazer', { method: 'POST', quem }),
    apagarAnterior: (quem) => pedir('/anterior', { method: 'DELETE', quem }),
  };
}
