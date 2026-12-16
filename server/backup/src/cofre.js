/*
 * O armazenamento externo ("cofre"): envio pelo rclone (B2 ou qualquer S3), conferência do envio, lista dos
 * arquivos de lá e a trava (Object Lock). O remoto do rclone é montado só por variáveis de ambiente do filho:
 * nenhum arquivo de configuração com a chave.
 */
import { interpretarTrava } from './regras.js';
import { rodar } from './processos.js';

const PASTA_LOCAL = process.env.BACKUP_DIR || '/backups';

export function ambienteRclone(cfg) {
  const d = cfg.destino;
  const env = { PATH: process.env.PATH, HOME: '/tmp', RCLONE_CONFIG: '/tmp/sem-arquivo.conf' };
  if (d.tipo === 'b2') {
    Object.assign(env, { RCLONE_CONFIG_COFRE_TYPE: 'b2', RCLONE_CONFIG_COFRE_ACCOUNT: d.chaveId, RCLONE_CONFIG_COFRE_KEY: d.chave });
  } else {
    Object.assign(env, {
      RCLONE_CONFIG_COFRE_TYPE: 's3', RCLONE_CONFIG_COFRE_PROVIDER: 'Other', RCLONE_CONFIG_COFRE_ENDPOINT: d.endpoint,
      RCLONE_CONFIG_COFRE_ACCESS_KEY_ID: d.chaveId, RCLONE_CONFIG_COFRE_SECRET_ACCESS_KEY: d.chave,
      RCLONE_CONFIG_COFRE_REGION: d.regiao || 'us-east-1',
    });
  }
  return env;
}

export function remoto(cfg, sub = '') {
  const d = cfg.destino;
  return `cofre:${[d.bucket, d.pasta, sub].filter(Boolean).join('/')}`;
}

const EXCLUIR = ['--exclude', '.tmp*/**', '--exclude', '.envio/**'];

/** Espelha a pasta local. O --max-delete evita que uma pasta local vazia apague o remoto. */
export async function enviar(cfg) {
  await rodar('rclone', ['sync', '--checksum', '--fast-list', '--retries', '5', '--max-delete', '20', ...EXCLUIR,
    PASTA_LOCAL, remoto(cfg)], { env: ambienteRclone(cfg) });
}

/** Confere que tudo o que está aqui chegou lá com o mesmo conteúdo. */
export async function conferirEnvio(cfg) {
  await rodar('rclone', ['check', '--one-way', ...EXCLUIR, PASTA_LOCAL, remoto(cfg)], { env: ambienteRclone(cfg) });
}

/** Arquivos de backup no cofre (caminho relativo, tamanho e data). */
export async function listar(cfg) {
  const { out } = await rodar('rclone', ['lsjson', '-R', '--files-only', '--fast-list', remoto(cfg)], { env: ambienteRclone(cfg) });
  return JSON.parse(out || '[]').map((f) => ({ caminho: f.Path, bytes: f.Size, data: f.ModTime }));
}

/** Baixa um arquivo do cofre para um caminho local. */
export async function baixar(cfg, caminho, destino) {
  await rodar('rclone', ['copyto', '--retries', '3', remoto(cfg, caminho), destino], { env: ambienteRclone(cfg) });
}

/**
 * Pergunta ao B2 como está a trava do bucket. No S3 genérico não há conferência (fica "não conferida"); a
 * chave vai só no cabeçalho de autenticação e nunca aparece em mensagem.
 */
export async function conferirTrava(cfg, fetchImpl = fetch) {
  const d = cfg.destino;
  const em = new Date().toISOString();
  if (d.tipo !== 'b2') return { em, ok: cfg.travaDias === 0, conferida: false, motivo: 'a trava só é conferida no Backblaze B2' };
  try {
    const auth = await fetchImpl('https://api.backblazeb2.com/b2api/v2/b2_authorize_account', {
      headers: { authorization: `Basic ${Buffer.from(`${d.chaveId}:${d.chave}`).toString('base64')}` },
      signal: AbortSignal.timeout(20000),
    });
    if (!auth.ok) return { em, ok: false, conferida: false, motivo: `o B2 recusou a chave (${auth.status})` };
    const a = await auth.json();
    const lista = await fetchImpl(`${a.apiUrl}/b2api/v2/b2_list_buckets`, {
      method: 'POST',
      headers: { authorization: a.authorizationToken, 'content-type': 'application/json' },
      body: JSON.stringify({ accountId: a.accountId, bucketName: d.bucket }),
      signal: AbortSignal.timeout(20000),
    });
    if (!lista.ok) return { em, ok: false, conferida: false, motivo: `o B2 não listou o bucket (${lista.status})` };
    const bucket = (await lista.json()).buckets?.find((b) => b.bucketName === d.bucket);
    if (!bucket) return { em, ok: false, conferida: false, motivo: 'o bucket não existe ou a chave não o alcança' };
    return { em, conferida: true, ...interpretarTrava(bucket.fileLockConfiguration, cfg.travaDias) };
  } catch (e) {
    return { em, ok: false, conferida: false, motivo: `sem resposta do B2 (${e.name === 'TimeoutError' ? 'tempo esgotado' : 'rede'})` };
  }
}
