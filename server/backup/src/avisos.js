/*
 * Avisos: e-mail aos Super Admins pela fila do mailer (mail_outbox), registro na auditoria e o ping ao
 * serviço externo de healthcheck (opcional). Nenhum aviso derruba o trabalho que o chamou.
 */
import { psql } from './processos.js';

const RODAPE = '\n\nEste é um aviso automático do backup da Telemetria OBD.';

/** Põe um e-mail na fila para cada Super Admin ativo com e-mail. */
export async function avisarSuperAdmins(assunto, corpo) {
  try {
    await psql(
      `INSERT INTO mail_outbox (recipient, subject, body)
         SELECT email, :'assunto', :'corpo' FROM users
          WHERE role = 'superadmin' AND email IS NOT NULL AND NOT disabled;`,
      { vars: { assunto, corpo: corpo + RODAPE } },
    );
  } catch (e) {
    console.error(`backup: o aviso por e-mail não entrou na fila: ${e.message}`);
  }
}

export async function auditar(acao, alvo, quem) {
  try {
    await psql('INSERT INTO audit_log (actor, action, target) VALUES (:\'quem\', :\'acao\', :\'alvo\');', {
      vars: { quem: quem || 'backup', acao, alvo: alvo || '' },
    });
  } catch (e) {
    console.error(`backup: a auditoria não gravou: ${e.message}`);
  }
}

/** Ping ao healthcheck externo: /start no começo e /<código> no fim. Nunca mostra o endereço. */
export async function ping(cfg, sufixo, fetchImpl = fetch) {
  if (!cfg.healthcheck) return;
  try {
    const url = new URL(`${cfg.healthcheck.replace(/\/+$/, '')}/${encodeURIComponent(sufixo)}`);
    if (url.protocol !== 'https:') throw new Error('healthcheck sem https');
    await fetchImpl(url, { signal: AbortSignal.timeout(10000) });
  } catch {
    console.error(`backup: o ping ao healthcheck externo falhou (${sufixo})`);
  }
}
