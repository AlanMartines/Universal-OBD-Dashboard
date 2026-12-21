// Serviço à parte para as tarefas periódicas. Se parar, a API e o painel seguem funcionando.
import { writeFileSync } from 'node:fs';
import { createPool, purgeExpired, rollupHealth } from './db.js';
import { rollupTrips } from './trips.js';
import { rollupHealthTrips } from './health-trips.js';
import { checkVehicleAlerts } from './vehicle-alerts.js';
import { createCycle } from './worker-cycle.js';

const HEARTBEAT = '/tmp/worker-alive';
const retentionDays = Number(process.env.RETENTION_DAYS || 90);
const intervalMs = Number(process.env.PURGE_INTERVAL_MINUTES || 60) * 60000;
const pool = createPool(process.env.DATABASE_URL);

// Antes da limpeza, os resumos: guardam o dia, a viagem (com o percurso simplificado) e o pré-diagnóstico de cada
// viagem (health_trips, que o painel compara com as mesmas regras do app) antes de as amostras sumirem.
const cycle = createCycle({
  steps: [
    ['saude', (days) => rollupHealth(pool, days)],
    ['viagens', (days) => rollupTrips(pool, days)],
    ['pre-diagnostico', (days) => rollupHealthTrips(pool, days)],
  ],
  purge: () => purgeExpired(pool, retentionDays),
  fullDays: retentionDays + 1,
  // Falha pontual não derruba o serviço: tenta de novo no próximo ciclo.
  onError: (step, error) => console.error(JSON.stringify({ msg: 'falha na limpeza', step, error: error.message })),
});

async function tick() {
  if (!await cycle()) return;
  writeFileSync(HEARTBEAT, String(Date.now()));
  console.log(JSON.stringify({ msg: 'limpeza concluida', at: new Date().toISOString() }));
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
