// Serviço à parte para as tarefas periódicas. Se parar, a API e o painel seguem funcionando.
import { writeFileSync } from 'node:fs';
import { createPool, purgeExpired, rollupHealth } from './db.js';
import { rollupTrips } from './trips.js';
import { rollupHealthTrips } from './health-trips.js';
import { checkVehicleAlerts } from './vehicle-alerts.js';

const HEARTBEAT = '/tmp/worker-alive';
const retentionDays = Number(process.env.RETENTION_DAYS || 90);
const intervalMs = Number(process.env.PURGE_INTERVAL_MINUTES || 60) * 60000;
const pool = createPool(process.env.DATABASE_URL);

// Na primeira volta resume tudo o que ainda existe; depois, só os últimos dias (o de hoje muda a cada hora).
let rollupDays = retentionDays + 1;

async function tick() {
  try {
    // Antes da limpeza: o resumo de saúde guarda o dia antes de as amostras sumirem.
    await rollupHealth(pool, rollupDays);
    // As viagens também: o resumo e o percurso simplificado ficam em `trips` depois da limpeza.
    await rollupTrips(pool, rollupDays);
    // E o pré-diagnóstico de cada viagem (health_trips), que o painel compara com as mesmas regras do app.
    await rollupHealthTrips(pool, rollupDays);
    rollupDays = 3;
    await purgeExpired(pool, retentionDays);
    writeFileSync(HEARTBEAT, String(Date.now()));
    console.log(JSON.stringify({ msg: 'limpeza concluida', at: new Date().toISOString() }));
  } catch (error) {
    // Falha pontual não derruba o serviço: tenta de novo no próximo ciclo.
    console.error(JSON.stringify({ msg: 'falha na limpeza', error: error.message }));
  }
}

// Alertas do carro por e-mail: a cada poucos minutos, à parte da limpeza (uma falha não espera a próxima hora).
const alertMs = Number(process.env.VEHICLE_ALERT_MINUTES || 5) * 60000;
let alerting = false;
async function alertTick() {
  if (alerting) return;
  alerting = true;
  try {
    const queued = await checkVehicleAlerts(pool);
    if (queued) console.log(JSON.stringify({ msg: 'alertas do carro na fila', queued, at: new Date().toISOString() }));
  } catch (error) {
    console.error(JSON.stringify({ msg: 'falha nos alertas do carro', error: error.message }));
  } finally {
    alerting = false;
  }
}

await tick();
await alertTick();
const timer = setInterval(tick, intervalMs);
const alertTimer = setInterval(alertTick, alertMs);

async function shutdown() {
  clearInterval(timer);
  clearInterval(alertTimer);
  await pool.end();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
