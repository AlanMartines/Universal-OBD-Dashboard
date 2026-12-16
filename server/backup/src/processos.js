/*
 * Programas externos (pg_dump, pg_restore, psql, age, gpg, rclone). Nada passa por shell: argumentos em lista.
 * Os segredos vão por variável de ambiente do filho ou por arquivo temporário no tmpfs, nunca na linha de
 * comando (que aparece no ps) nem no registro.
 */
import { spawn } from 'node:child_process';

const BANCO = {
  host: process.env.PGHOST || 'db',
  db: process.env.DB_NAME || 'obd',
  dono: process.env.DB_OWNER || 'obd_owner',
  app: process.env.APP_DB_USER || 'obd_app',
};
export { BANCO };

/** Ambiente do filho com a senha do dono do banco (só para os programas do Postgres). */
export function ambienteBanco(extra = {}) {
  return {
    PATH: process.env.PATH, HOME: '/tmp', LANG: 'C.UTF-8',
    PGHOST: BANCO.host, PGUSER: BANCO.dono, PGPASSWORD: process.env.POSTGRES_PASSWORD || '', PGCONNECT_TIMEOUT: '10',
    ...extra,
  };
}

/** Guarda só o fim da saída de erro, sem nada que pareça segredo. */
function cauda(texto) {
  return texto.split('\n').map((l) => l.trim()).filter(Boolean).slice(-4).join(' | ')
    .replace(/(AGE-SECRET-KEY-1|PGPASSWORD=|password=)\S*/gi, '$1***').slice(0, 600);
}

/**
 * Roda um programa e espera o fim. `entrada` pode ser texto/Buffer ou um stream; `saida` é um stream para onde
 * vai o stdout (sem ele, o stdout volta como texto, até 4 MB).
 */
export function rodar(cmd, args, { env = ambienteBanco(), entrada, saida, aceitar = [0] } = {}) {
  return new Promise((resolve, reject) => {
    const filho = spawn(cmd, args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    filho.stderr.on('data', (c) => { err = (err + c).slice(-8000); });
    if (saida) filho.stdout.pipe(saida);
    else filho.stdout.on('data', (c) => { if (out.length < 4e6) out += c; });
    filho.stdin.on('error', () => {});
    if (entrada && typeof entrada.pipe === 'function') entrada.pipe(filho.stdin);
    else filho.stdin.end(entrada ?? '');
    filho.on('error', (e) => reject(Object.assign(new Error(`${cmd}: ${e.message}`), { cauda: '' })));
    filho.on('close', (codigo) => {
      if (aceitar.includes(codigo)) resolve({ out, err, codigo });
      else reject(Object.assign(new Error(`${cmd} saiu com ${codigo}: ${cauda(err)}`), { codigo }));
    });
  });
}

/** Inicia um programa sem esperar: para montar canos (a → b). */
export function iniciar(cmd, args, env = ambienteBanco()) {
  const filho = spawn(cmd, args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let err = '';
  filho.stderr.on('data', (c) => { err = (err + c).slice(-8000); });
  filho.stdin.on('error', () => {});
  filho.fim = new Promise((resolve, reject) => {
    filho.on('error', (e) => reject(new Error(`${cmd}: ${e.message}`)));
    filho.on('close', (codigo) => resolve({ codigo, err: cauda(err) }));
  });
  return filho;
}

/** psql com ON_ERROR_STOP; o SQL vai pela entrada, com variáveis -v (sem montar texto com valores). */
export function psql(sql, { db = BANCO.db, vars = {} } = {}) {
  const args = ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-d', db];
  for (const [k, v] of Object.entries(vars)) args.push('-v', `${k}=${v}`);
  return rodar('psql', args, { entrada: sql }).then((r) => r.out.trim());
}
