/*
 * Regras sem efeito colateral (testadas à parte): nomes dos arquivos, retenção, agenda e a leitura da trava do
 * armazenamento (Object Lock).
 */

/** Pastas de backup, na ordem em que aparecem no painel. */
export const PASTAS = ['diario', 'semanal', 'mensal', 'antes-de-restaurar'];

/**
 * Nome de arquivo de backup que pode ser restaurado: o dump do banco, cifrado com age (novo) ou com GPG
 * (feitos pelo script antigo, com a frase). Só nomes desta forma passam: o caminho nunca vem livre do painel.
 */
export const DUMP = /^(diario|semanal|mensal|antes-de-restaurar)\/obd-(\d{4}-\d{2}-\d{2})(-\d{6})?\.dump\.(age|gpg)$/;

/** Arquivo enviado pelo painel para restaurar: só o nome final, com a extensão que diz como decifrar. */
export const ENVIO = /^[A-Za-z0-9._-]{1,120}\.(age|gpg)$/;

/** Datas (AAAA-MM-DD) a apagar para manter só as `manter` mais novas, como o script antigo fazia. */
/**
 * O dump para o teste do cofre: o gravado por último (pela hora do arquivo). Pelo nome, um `.gpg` antigo do
 * mesmo dia passava na frente do `.age` novo. Empate na hora: o `.age`. `arquivos` = [{ nome, mtime (ms) }].
 */
export function maisRecente(arquivos) {
  const dumps = arquivos.filter((a) => /\.dump\.(age|gpg)$/.test(a.nome));
  if (!dumps.length) return null;
  return dumps.reduce((m, a) => (a.mtime > m.mtime || (a.mtime === m.mtime && a.nome.endsWith('.age') && !m.nome.endsWith('.age')) ? a : m)).nome;
}

export function datasParaApagar(nomes, manter) {
  const datas = [...new Set(nomes.map((n) => /^obd-(\d{4}-\d{2}-\d{2})[.-]/.exec(n)?.[1]).filter(Boolean))].sort().reverse();
  return datas.slice(manter);
}

/** Nomes a apagar em "antes-de-restaurar": fica só a `manter` mais nova (pela data e hora no nome). */
export function antesParaApagar(nomes, manter) {
  const marcas = [...new Set(nomes.map((n) => /^obd-(\d{4}-\d{2}-\d{2}-\d{6})\./.exec(n)?.[1]).filter(Boolean))].sort().reverse();
  const velhas = new Set(marcas.slice(manter));
  return nomes.filter((n) => velhas.has(/^obd-(\d{4}-\d{2}-\d{2}-\d{6})\./.exec(n)?.[1]));
}

/** Data e hora locais no fuso da configuração. */
export function local(agora, fuso) {
  const partes = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: fuso, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    second: '2-digit', weekday: 'short', hourCycle: 'h23',
  }).formatToParts(agora).map((p) => [p.type, p.value]));
  const semana = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[partes.weekday];
  return {
    data: `${partes.year}-${partes.month}-${partes.day}`,
    hm: `${partes.hour}:${partes.minute}`,
    marca: `${partes.year}-${partes.month}-${partes.day}-${partes.hour}${partes.minute}${partes.second}`,
    dia: Number(partes.day),
    semana,
  };
}

/** Já passou do horário de hoje e o backup do dia ainda não rodou? */
export function devido(agora, cfg, ultimoDia) {
  if (!cfg.ativo) return false;
  const l = local(agora, cfg.fuso);
  return l.hm >= cfg.horario && ultimoDia !== l.data;
}

/** Próxima execução agendada (texto local "AAAA-MM-DD HH:MM"), ou null sem agenda. */
export function proxima(agora, cfg, ultimoDia) {
  if (!cfg.ativo) return null;
  const l = local(agora, cfg.fuso);
  if (ultimoDia !== l.data) return `${l.data} ${l.hm >= cfg.horario ? l.hm : cfg.horario}`;
  const amanha = local(new Date(agora.getTime() + 24 * 3600 * 1000), cfg.fuso);
  return `${amanha.data} ${cfg.horario}`;
}

/**
 * Lê a configuração de trava de um bucket do B2 (campo fileLockConfiguration do b2_list_buckets) e diz se ela
 * protege o que foi pedido: trava ligada, modo Compliance (nem o dono encurta) e pelo menos `dias` dias.
 */
export function interpretarTrava(fl, dias) {
  if (!fl) return { ok: dias === 0, ligada: false, motivo: 'o armazenamento não informou a trava' };
  if (fl.isClientAuthorizedToRead === false) {
    return { ok: dias === 0, ligada: null, motivo: 'a chave não tem permissão para ler a trava (readBucketRetentions)' };
  }
  const v = fl.value ?? {};
  if (!v.isFileLockEnabled) return { ok: dias === 0, ligada: false, motivo: 'o bucket está sem Object Lock' };
  const r = v.defaultRetention ?? {};
  const p = r.period ?? null;
  const diasBucket = p ? (p.unit === 'years' ? p.duration * 365 : p.duration) : 0;
  const modo = r.mode ?? null;
  const base = { ligada: true, modo, dias: diasBucket };
  if (dias === 0) return { ...base, ok: true };
  if (modo !== 'compliance') return { ...base, ok: false, motivo: modo ? `a trava padrão está em ${modo}, não em compliance` : 'o bucket não tem trava padrão' };
  if (diasBucket < dias) return { ...base, ok: false, motivo: `a trava padrão é de ${diasBucket} dias, menos que os ${dias} pedidos` };
  return { ...base, ok: true };
}

/**
 * Compara dois .env só pelos nomes e pela igualdade dos valores, sem devolver nenhum valor: diz quais
 * variáveis do backup faltam ou são diferentes neste servidor (as que importam para abrir o banco restaurado).
 */
export const VARIAVEIS_DO_BANCO = ['TOTP_ENCRYPTION_KEY', 'APP_URL'];
export function diferencasEnv(textoBackup, textoAtual, nomes = VARIAVEIS_DO_BANCO) {
  const ler = (t) => Object.fromEntries(String(t).split('\n')
    .map((l) => /^\s*([A-Z0-9_]+)\s*=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2].trim()]));
  const a = ler(textoBackup);
  const b = ler(textoAtual);
  return nomes.filter((n) => n in a && a[n] !== b[n]);
}

/** Tamanho legível (1,2 MB). */
export function tamanho(bytes) {
  if (!Number.isFinite(bytes)) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i += 1; }
  return `${v.toLocaleString('pt-BR', { maximumFractionDigits: i ? 1 : 0 })} ${u[i]}`;
}
