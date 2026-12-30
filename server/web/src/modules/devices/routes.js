import { ago } from '../account/user-agent.js';
import { buildAdapterStatus, vehicleYearLabel } from './adapter-status.js';
import { appHealth, buildHealth, stateSummary } from './health.js';
import { buildTires } from './tires.js';
import { readinessView } from './readiness.js';
import { buildResumo } from './resumo.js';
import { buildDriving, buildPerformance } from './driving.js';
import { Readable } from 'node:stream';
import { ApiError, message } from '../../shared/errors.js';
import { pageParam, pagerFor } from '../../shared/pagination.js';
import { tripCsv, tripFileName, tripGpx, tripKml, tripVbo } from './trip-export.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function requireUuid(request) {
  if (!UUID.test(request.params.id)) throw new ApiError(404, 'not_found');
  return request.params.id;
}

const MONTH = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit' });
const DAY_KEY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
/** A API manda no máximo esta quantidade de viagens (as mais recentes). */
export const TRIPS_LIMIT = 50;
const DAY = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });

/**
 * Relatórios da tela do dispositivo: km/l de cada tanque (entre tanques cheios) para o gráfico e o resumo
 * dos últimos 6 meses (km das viagens enviadas, litros e gasto dos abastecimentos, km/l dos tanques fechados no mês).
 */
const MT_URGENCIA = { DUE: 0, SOON: 1, UNKNOWN: 2, OK: 3 };
const MT_LABEL = { DUE: ['Vencido', 'bad', 'fa-circle-exclamation'], SOON: ['Perto de vencer', 'warn', 'fa-triangle-exclamation'], OK: ['Em dia', 'ok', 'fa-circle-check'], UNKNOWN: ['Sem registro', 'info', 'fa-circle-info'] };
/** Leituras da ficha da oficina: último valor válido das últimas 24 h, na ordem em que o mecânico olha. */
const FICHA_LEITURAS = [
  ['rpm', 'Rotação', 'RPM', 0], ['coolant_temp', 'Arrefecimento', '°C', 0], ['intake_temp', 'Ar admitido', '°C', 0],
  ['battery_volts', 'Tensão da bateria', 'V', 2], ['map', 'Pressão do coletor (MAP)', 'kPa', 0],
  ['derived.vacuumKpa', 'Vácuo do coletor', 'kPa', 0], ['throttle', 'Borboleta', '%', 1], ['engine_load', 'Carga', '%', 0],
  ['timing_advance', 'Avanço de ignição', '°', 1], ['stft_b1', 'Correção curta (STFT)', '%', 1], ['ltft_b1', 'Correção longa (LTFT)', '%', 1],
  ['lambda_v', 'Sonda lambda', 'V', 2], ['can_coolant_temp', 'Temperatura do motor (painel)', '°C', 0],
  ['can_voltage', 'Tensão (painel)', 'V', 1], ['derived.instantKmPerL', 'Consumo instantâneo', 'km/l', 1],
];
const ptDate = (ms) => new Date(ms).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
const ptNum = (v) => Math.round(v).toLocaleString('pt-BR');

/** Bases do óleo com os nomes do app (oil-life.json). */
export const OIL_BASE_LABEL = { mineral: 'Mineral', semissintetico: 'Semissintético', sintetico: 'Sintético' };
const BAR_TONE = { bad: 'danger', warn: 'warning', ok: 'success', info: 'secondary' };

/**
 * Vida do óleo do item (status.oil da API), pronta para a tela: % com a barra na cor do nível, km de uso contra os km
 * rodados, o fator do uso, o óleo colocado na última troca e o aviso quando ele não é o que o manual pede.
 */
export function buildOil(item, tone) {
  const o = item.status?.oil;
  if (!o) return null;
  const hasLife = typeof o.lifePct === 'number';
  const factor = typeof o.factor === 'number' ? o.factor : null;
  const wanted = String(item.oilViscosity ?? '').split(',').map((v) => v.trim()).filter(Boolean);
  const spec = [wanted.join(' ou '), item.oilApiMin ? `API ${item.oilApiMin} ou superior` : ''].filter(Boolean).join(' ');
  return {
    hasLife,
    lifePct: hasLife ? o.lifePct : null,
    pct: hasLife ? Math.round(o.lifePct) : 0,
    barTone: BAR_TONE[tone] ?? 'secondary',
    usedKm: o.usedKm, realKm: o.realKm, factor,
    factorLabel: factor == null ? null : factor >= 1.3 ? 'Uso severo' : factor > 1.05 ? 'Uso moderado' : 'Uso normal',
    intervalKm: o.intervalKm, intervalMonths: o.intervalMonths,
    viscosity: o.viscosity, api: o.api, base: o.base ? OIL_BASE_LABEL[o.base] ?? o.base : null,
    hasOil: Boolean(o.viscosity || o.base || o.api),
    specOk: o.specOk !== false,
    specText: spec ? `O manual pede ${spec}.` : 'O óleo colocado não é o que o manual pede.',
  };
}

/**
 * Manutenção espelhada do app, pronta para a aba: texto do vencimento, selo e histórico. Os documentos do carro
 * (licenciamento, seguro, CNH) vêm na mesma lista, com kind "document", e saem separados em [documents].
 */
export function buildMaintenance(m) {
  const all = m.items.map((it) => {
    const s = it.status;
    const parts = [];
    if (s.remainingKm != null) parts.push(s.remainingKm <= 0 ? `vencido há ${ptNum(-s.remainingKm)} km (era aos ${ptNum(s.nextKm)} km)` : `faltam ${ptNum(s.remainingKm)} km (aos ${ptNum(s.nextKm)} km)`);
    else if (s.nextKm != null) parts.push(`aos ${ptNum(s.nextKm)} km`);
    if (s.remainingDays != null) parts.push(s.remainingDays < 0 ? `vencido há ${-s.remainingDays} dias` : `até ${ptDate(s.nextAt)} (${s.remainingDays} dias)`);
    const [label, tone, icon] = MT_LABEL[s.level] ?? MT_LABEL.UNKNOWN;
    const last = it.records[0];
    return {
      ...it, label, tone, icon, oil: buildOil(it, tone),
      when: parts.join(' · ') || 'Sem próxima troca anotada.',
      last: last ? `${ptDate(last.ts)}${last.odometerKm != null ? ' · ' + ptNum(last.odometerKm) + ' km' : ''}` : null,
      history: it.records.map((r) => ({ ...r, dateText: ptDate(r.ts) })),
      // Filtro da aba (chips Vencidos | Perto | Todos) e ordem por urgência
      grupo: s.level === 'DUE' ? 'vencidos' : s.level === 'SOON' ? 'perto' : 'outros',
      urgencia: MT_URGENCIA[s.level] ?? 2,
      spent: it.records.reduce((sum, r) => sum + (r.cost ?? 0), 0),
      renewed: last ? ptDate(last.ts) : null,
    };
  });
  const items = all.filter((i) => i.kind !== 'document');
  const documents = all.filter((i) => i.kind === 'document');
  // Lista compacta da aba: vencidos, perto de vencer, sem registro e em dia (estável dentro de cada grupo);
  // o histórico mostra os 2 mais recentes e o resto num "Ver todos"
  const lista = items.map((it, i) => ({ ...it, i, temDetalhe: Boolean(it.oil || it.notes || it.history.length), historyHead: it.history.slice(0, 2), historyRest: it.history.slice(2) }))
    .sort((a, b) => a.urgencia - b.urgencia || a.i - b.i);
  const due = items.filter((i) => i.grupo === 'vencidos').length;
  const soon = items.filter((i) => i.grupo === 'perto').length;
  return {
    ...m,
    items,
    lista,
    // Chips da parcial {{> periodo}}: o padrão é "Todos"
    filtros: [
      { valor: 'vencidos', rotulo: `Vencidos ${due}` },
      { valor: 'perto', rotulo: `Perto ${soon}` },
      { valor: 'todos', rotulo: `Todos ${items.length}`, padrao: true },
    ],
    documents,
    // O gasto do quadro é o dos serviços; o dos documentos (IPVA, seguro) aparece em cada um
    totalCost: items.reduce((s, i) => s + i.spent, 0),
  };
}

/**
 * Consumo oficial do modelo (perfil do app, km/l), mandado com a telemetria em dash.ref*: cidade, estrada e o combinado
 * do PBE/Inmetro (55 % cidade e 45 % estrada, média harmônica). null quando o perfil não traz.
 */
export function fuelReference(metrics) {
  const m = metrics || {};
  const val = (k) => (typeof m[k] === 'number' && m[k] > 0 ? m[k] : null);
  const combined = (c, h) => (c && h ? 1 / (0.55 / c + 0.45 / h) : null);
  const gas = { city: val('dash.refGasCityKmL'), highway: val('dash.refGasHwyKmL') };
  const eth = { city: val('dash.refEthCityKmL'), highway: val('dash.refEthHwyKmL') };
  gas.combined = combined(gas.city, gas.highway);
  eth.combined = combined(eth.city, eth.highway);
  if (!gas.combined && !eth.combined) return null;
  // Gasolina já corrigida pelo app da E22 do ensaio para o teor de hoje (energia por litro)
  if (gas.combined && typeof m['dash.refGasAdjustPct'] === 'number') {
    gas.adjustPct = m['dash.refGasAdjustPct'];
    gas.ethanolPct = typeof m['dash.refGasEthanolPct'] === 'number' ? m['dash.refGasEthanolPct'] : null;
    gas.testEthanolPct = typeof m['dash.refGasTestEthanolPct'] === 'number' ? m['dash.refGasTestEthanolPct'] : null;
  }
  return { gasoline: gas.combined ? gas : null, ethanol: eth.combined ? eth : null };
}

/** Intervalo de um combustível só contra o combinado oficial: diferença em % (positivo = rendeu mais); null sem base. */
export function vsReference(interval, ref) {
  if (!ref) return null;
  const base = ['gasoline', 'gasoline_premium'].includes(interval.fuelType) ? ref.gasoline?.combined
    : interval.fuelType === 'ethanol' ? ref.ethanol?.combined : null;
  return base ? (interval.kmPerL / base - 1) * 100 : null;
}

/**
 * Resumo do painel. O km de cada mês vem do resumo diário (health_daily, que guarda todos os dias, além da limpeza das
 * amostras); os dias que o worker ainda não resumiu entram pelo km das viagens. A lista de viagens só traz as
 * TRIPS_LIMIT mais recentes: com ela cheia, a contagem de viagens dos meses que ela não cobre inteiros fica sem número.
 */
export function buildReport(fuel, trips, days = [], complete = trips.length < TRIPS_LIMIT) {
  const active = fuel.items.filter((f) => !f.removedAt);
  const intervals = [...fuel.summary.intervals].reverse().slice(-12);
  const chart = {
    labels: intervals.map((i) => `${DAY.format(new Date(i.from))}–${DAY.format(new Date(i.to))}`),
    kmPerL: intervals.map((i) => Math.round(i.kmPerL * 10) / 10),
    fuel: intervals.map((i) => i.fuelType),
    avg: fuel.summary.avgKmPerL ? Math.round(fuel.summary.avgKmPerL * 10) / 10 : null,
  };
  const rows = new Map();
  const row = (key) => {
    if (!rows.has(key)) rows.set(key, { key, km: 0, liters: 0, cost: 0, tankKm: 0, tankLiters: 0, trips: 0 });
    return rows.get(key);
  };
  const summarized = new Set();
  for (const d of days) {
    if (!d?.day) continue;
    summarized.add(d.day);
    if (d.km > 0) row(d.day.slice(0, 7)).km += d.km;
  }
  const truncated = !complete;
  const oldestMonth = trips.length ? trips.map((t) => MONTH.format(new Date(t.start))).sort()[0] : null;
  for (const t of trips) {
    const r = row(MONTH.format(new Date(t.start)));
    if (!summarized.has(DAY_KEY.format(new Date(t.start)))) r.km += t.km ?? 0;
    r.trips += 1;
  }
  for (const f of active) { const r = row(MONTH.format(new Date(f.ts))); r.liters += f.liters; r.cost += f.totalPrice ?? 0; }
  for (const i of fuel.summary.intervals) { const r = row(MONTH.format(new Date(i.to))); r.tankKm += i.km; r.tankLiters += i.liters; }
  const monthly = [...rows.values()].sort((a, b) => b.key.localeCompare(a.key)).slice(0, 6).map((r) => ({
    label: r.key.split('-').reverse().join('/'),
    km: r.km, trips: truncated && r.key <= oldestMonth ? null : r.trips, liters: r.liters, cost: r.cost,
    kmPerL: r.tankLiters > 0 ? r.tankKm / r.tankLiters : null,
    costPerKm: r.km > 0 && r.cost > 0 ? r.cost / r.km : null,
  }));
  const priced = active.find((f) => f.totalPrice && f.liters > 0);
  return { chart, monthly, hasChart: intervals.length > 0, lastPrice: priced ? priced.totalPrice / priced.liters : null };
}

export default function devicesRoutes(app, {
  config, api, cookieName, cookieOptions, requireUser, renderError, context, hasMapData, mapFileName, mapVersion,
}) {
  const DEVICE_ASSETS = { pageCss: ['/modules/devices/devices.css'] };

  // "Ao vivo" com leitura há menos de 1 minuto; depois, há quanto tempo chegou a última.
  const freshness = (ts, now = Date.now()) => {
    if (!ts) return { label: 'Sem dados ainda', tone: 'secondary' };
    const s = Math.max(0, Math.round((now - new Date(ts).getTime()) / 1000));
    if (s < 60) return { label: 'Ao vivo', tone: 'success', live: true };
    if (s < 3600) return { label: `Há ${Math.round(s / 60)} min`, tone: 'warning' };
    if (s < 86400) return { label: `Há ${Math.round(s / 3600)} h`, tone: 'secondary' };
    return { label: `Há ${Math.round(s / 86400)} dias`, tone: 'secondary' };
  };

  // Indicador global "Ao vivo" (menu e barra de cima): veículos com leitura no último minuto.
  app.get('/painel/ao-vivo', { preHandler: requireUser }, async (request) => {
    const overview = await api(request, 'GET', '/internal/devices/overview');
    const live = overview.vehicles
      .filter((v) => freshness(v.latestTs ?? v.lastSeenAt).live)
      .map((v) => ({ id: v.id, name: v.name }));
    return { live };
  });

  const panelView = async (request, reply, status = 200, error = null) => {
    const query = new URLSearchParams({ page: pageParam(request) });
    const [{ devices, pagination }, overview] = await Promise.all([
      api(request, 'GET', `/internal/devices?${query}`),
      api(request, 'GET', '/internal/devices/overview'),
    ]);
    const vehicles = overview.vehicles.map((v) => ({
      ...v, status: freshness(v.latestTs ?? v.lastSeenAt), dtcCount: v.dtcs.length,
      maintenanceLabel: v.maintenanceDue ? `Manutenção: ${v.maintenanceDue} vencido${v.maintenanceDue > 1 ? 's' : ''}`
        : v.maintenanceSoon ? `Manutenção: ${v.maintenanceSoon} perto de vencer` : null,
      computerAgo: v.computer?.at ? `atualizado ${ago(v.computer.at)}` : '',
    }));
    return reply.code(status).view('modules/devices/views/devices.hbs', context(request, {
      title: 'Dispositivos', devices, error, vehicles, monthLabel: overview.month.split('-').reverse().join('/'), serverUrl: config.publicOrigin, pager: pagerFor(pagination, request, { path: '/painel' }), pageScripts: ['/modules/devices/devices.js'], ...DEVICE_ASSETS,
    }));
  };

  app.get('/painel', { preHandler: requireUser }, async (request, reply) => panelView(request, reply));

  app.post('/dispositivos', { preHandler: requireUser }, async (request, reply) => {
    // O modal pede JSON. Sem JavaScript, o formulário cai na página de pareamento.
    const wantsJson = String(request.headers.accept ?? '').includes('application/json');
    try {
      const created = await api(request, 'POST', '/internal/devices', { body: { name: String(request.body?.name ?? '').trim() } });
      if (wantsJson) return created;
      return reply.view('modules/devices/views/pairing.hbs', context(request, { title: 'Parear dispositivo', ...created, ...DEVICE_ASSETS }));
    } catch (error) {
      if (!(error instanceof ApiError) || error.status >= 500 || error.status === 401) throw error;
      if (wantsJson) return reply.code(error.status).send({ error: message(error.code) });
      return panelView(request, reply, error.status, message(error.code));
    }
  });

  app.get('/dispositivos/:id/estado', { preHandler: requireUser }, async (request) => {
    const { device } = await api(request, 'GET', `/internal/devices/${requireUuid(request)}`);
    return { paired: Boolean(device.pairedAt) };
  });

  app.get('/dispositivos/:id', { preHandler: requireUser }, async (request, reply) => {
    const data = await api(request, 'GET', `/internal/devices/${requireUuid(request)}`);
    // Lista de viagens em páginas (?viagens=2); o resumo por mês usa sempre a primeira.
    const tripsPage = pageParam(request, 'viagens');
    const [fuel, { trips, pagination: tripsPagination }, { faults, readiness }, healthData] = await Promise.all([
      api(request, 'GET', `/internal/devices/${data.device.id}/fuel-ups`),
      api(request, 'GET', `/internal/devices/${data.device.id}/trips?page=${tripsPage}`),
      api(request, 'GET', `/internal/devices/${data.device.id}/faults`),
      // A saúde é um extra: se a API ainda não a tiver (atualização em andamento), a página abre sem ela.
      api(request, 'GET', `/internal/devices/${data.device.id}/health`).catch(() => ({ days: [] })),
    ]);
    // O Resumo é um extra: se a API ainda não o tiver (atualização em andamento), a página abre sem ele.
    const summary = await api(request, 'GET', `/internal/devices/${data.device.id}/summary`).catch(() => null);
    // Saúde do adaptador e do app: extra; sem ela (API antiga ou app sem enviar), o cartão não aparece.
    const status = await api(request, 'GET', `/internal/devices/${data.device.id}/status`).catch(() => null);
    const adapter = buildAdapterStatus(status);
    const vehicleYear = vehicleYearLabel(status);
    const maintenance = await api(request, 'GET', `/internal/devices/${data.device.id}/maintenance`)
      .catch(() => ({ items: [], totalCost: 0, due: 0, soon: 0, odometerKm: null }));
    // Links da oficina: só o dono do veículo (a API recusa os demais; aí o cartão não aparece).
    const shares = ['user', 'mechanic'].includes(request.user.role) ? null
      : await api(request, 'GET', `/internal/devices/${data.device.id}/shares`).then((r) => r.links).catch(() => null);
    // Quadro Desempenho (corridas medidas pelo app): extra; sem ele, a página abre sem o quadro.
    const performance = buildPerformance(await api(request, 'GET', `/internal/devices/${data.device.id}/performance`).catch(() => null));
    // Pneus (TPMS): extra; sem sensores pareados ou com a API antiga, a aba não aparece.
    const tires = buildTires(await api(request, 'GET', `/internal/devices/${data.device.id}/tires`).catch(() => null), Date.now(), fuel.items);
    const health = buildHealth(healthData.days, { ...healthData, limits: data.device.dashLimits, metrics: data.latest?.metrics });
    const months = Object.entries(fuel.summary.costByMonth);
    const lastMonth = months.length ? months[months.length - 1] : null;
    const firstPage = tripsPagination?.page > 1
      ? await api(request, 'GET', `/internal/devices/${data.device.id}/trips`) : { trips, pagination: tripsPagination };
    const report = buildReport(fuel, firstPage.trips, healthData.days,
      firstPage.pagination ? firstPage.pagination.total <= firstPage.trips.length : undefined);
    const tripsPager = pagerFor(tripsPagination, request, { path: `/dispositivos/${data.device.id}`, param: 'viagens' });
    // O link da página volta para a aba Viagens
    if (tripsPager) for (const l of tripsPager.links ?? []) l.url += '#viagens';
    // Custo da viagem pelo último preço por litro registrado (estimativa, como no app).
    const price = report.lastPrice;
    const tripsShown = trips.map((t) => ({
      ...t,
      avgSpeed: t.minutes >= 1 && t.km > 0.2 ? t.km / (t.minutes / 60) : null,
      cost: price && t.liters > 0 ? t.liters * price : null,
    }));
    const reference = fuelReference(data.latest?.metrics);
    return reply.view('modules/devices/views/device.hbs', context(request, {
      fuel: {
        ...fuel,
        recent: fuel.items.slice(0, 10),
        intervals: fuel.summary.intervals.slice(0, 5).map((i) => ({ ...i, vsRef: vsReference(i, reference) })),
        reference,
        month: lastMonth ? { label: lastMonth[0].split('-').reverse().join('/'), total: lastMonth[1] } : null,
      },
      trips: tripsShown,
      tripsPager,
      tripsTotal: tripsPagination?.total ?? trips.length,
      performance,
      report,
      resumo: buildResumo(summary),
      health,
      healthJson: JSON.stringify(health.chart),
      appHealth: health.state ? [] : appHealth(data.latest?.metrics),
      tires,
      tiresJson: tires ? JSON.stringify(tires.chart) : null,
      adapter,
      vehicleYear,
      maintenance: buildMaintenance(maintenance),
      faults,
      faultsActive: faults.filter((f) => f.active).length,
      readiness: readinessView(readiness),
      shares,
      canShare: Array.isArray(shares),
      title: data.device.name,
      device: data.device,
      latestJson: JSON.stringify(data.latest),
      lastValidJson: JSON.stringify(data.lastValid ?? {}),
      limitsJson: JSON.stringify(data.device.dashLimits),
      ...DEVICE_ASSETS,
      pageScripts: ['/vendor/chartjs/chart.umd.min.js', '/static/js/chart-theme.js', '/static/js/tabs.js', '/static/js/dtc-sae.js', '/modules/devices/live.js', '/modules/devices/faults.js', '/modules/devices/comparativo-texto.js', '/modules/devices/resumo.js', '/modules/devices/health.js', '/modules/devices/tires.js', '/modules/devices/maintenance.js', ...(data.locationAllowed ? ['/vendor/pmtiles/pmtiles.js', '/vendor/basemaps/basemaps.js'] : [])],
      pageModules: data.locationAllowed ? ['/modules/devices/route.js'] : [],
      pageCss: ['/modules/devices/devices.css', ...(data.locationAllowed ? ['/vendor/maplibre/maplibre-gl.css'] : [])],
      locationAllowed: data.locationAllowed,
      hasMap: hasMapData(),
      mapFile: mapFileName(),
      mapVersion: mapVersion(),
    }));
  });

  app.get('/dispositivos/:id/percurso', { preHandler: requireUser }, async (request) => {
    const params = new URLSearchParams({ minutes: String(request.query.minutes ?? '') });
    if (request.query.viagem) params.set('tripId', String(request.query.viagem));
    if (request.query.ruas !== undefined) params.set('snap', String(request.query.ruas));
    return api(request, 'GET', `/internal/devices/${requireUuid(request)}/route?${params}`);
  });

  // Leituras de uma viagem para a simulação no Painel do veículo.
  app.get('/dispositivos/:id/viagens/:viagem/leituras', { preHandler: requireUser }, async (request) => {
    const trip = String(request.params.viagem ?? '');
    if (!/^[0-9]{1,15}$/.test(trip)) throw new ApiError(400, 'invalid_request');
    return api(request, 'GET', `/internal/devices/${requireUuid(request)}/trips/${trip}/samples`);
  });

  app.get('/dispositivos/:id/historico', { preHandler: requireUser }, async (request) => {
    const params = new URLSearchParams({ metric: String(request.query.metric ?? '') });
    if (request.query.minutes !== undefined) params.set('minutes', String(request.query.minutes));
    else params.set('hours', String(request.query.hours ?? ''));
    return api(request, 'GET', `/internal/devices/${requireUuid(request)}/history?${params}`);
  });

  // Encaminha o SSE: o navegador nunca fala direto com a API.
  app.get('/dispositivos/:id/ao-vivo', { preHandler: requireUser }, async (request, reply) => {
    const id = requireUuid(request);
    const abort = new AbortController();
    // Antes do fetch: quem sai da página durante a conexão não pode deixá-la presa na API.
    reply.raw.once('close', () => abort.abort());
    const upstream = await fetch(`${config.apiUrl}/internal/devices/${id}/live`, {
      headers: {
        'x-internal-key': config.internalKey,
        'x-client-ip': request.ip,
        'x-session-token': request.cookies[cookieName],
      },
      signal: abort.signal,
    });
    if (!upstream.ok) {
      const data = await upstream.json().catch(() => ({}));
      throw new ApiError(upstream.status, data.error ?? 'internal_error');
    }
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Accel-Buffering': 'no',
    });
    const stream = Readable.fromWeb(upstream.body);
    stream.on('error', () => reply.raw.destroy());
    stream.on('end', () => reply.raw.end());
    stream.pipe(reply.raw);
  });

  const deviceAction = (action, notice) => async (request, reply) => {
    await api(request, 'POST', `/internal/devices/${requireUuid(request)}/${action}`);
    return reply.redirect(`/painel?ok=${notice}`, 303);
  };
  app.post('/dispositivos/:id/novo-codigo', { preHandler: requireUser }, async (request, reply) => {
    try {
      const created = await api(request, 'POST', `/internal/devices/${requireUuid(request)}/pairing-code`);
      return reply.view('modules/devices/views/pairing.hbs', context(request, { title: 'Novo código de pareamento', ...created, ...DEVICE_ASSETS }));
    } catch (error) {
      if (!(error instanceof ApiError) || error.status >= 500 || error.status === 401 || error.code === 'reauth_required') throw error;
      return panelView(request, reply, error.status, message(error.code));
    }
  });
  app.post('/dispositivos/:id/revogar', { preHandler: requireUser }, deviceAction('revoke', 'device_revoked'));
  app.post('/dispositivos/:id/excluir', { preHandler: requireUser }, deviceAction('delete', 'device_deleted'));

  // ---------- Ficha para a oficina (para imprimir ou salvar em PDF pelo navegador) ----------
  // Só o que interessa ao mecânico, numa folha: falhas, saúde, últimas leituras, manutenção e viagens.
  // Nunca a localização. Vale para todos os perfis, inclusive o mecânico e o link da oficina.
  app.get('/dispositivos/:id/ficha', { preHandler: requireUser }, async (request, reply) => {
    const id = requireUuid(request);
    const [data, { faults, readiness }, healthData, maintenance, { trips }] = await Promise.all([
      api(request, 'GET', `/internal/devices/${id}`),
      api(request, 'GET', `/internal/devices/${id}/faults`),
      api(request, 'GET', `/internal/devices/${id}/health`).catch(() => ({ days: [] })),
      api(request, 'GET', `/internal/devices/${id}/maintenance`).catch(() => ({ items: [], totalCost: 0, due: 0, soon: 0, odometerKm: null })),
      api(request, 'GET', `/internal/devices/${id}/trips`),
    ]);
    const valid = data.lastValid ?? {};
    const readings = FICHA_LEITURAS
      .filter(([key]) => valid[key])
      .map(([key, label, unit, digits]) => ({ label, unit, digits, value: valid[key].v, at: valid[key].t }));
    const odo = valid['app.odometer_km'] ?? valid.odometer_km ?? null;
    const maint = buildMaintenance(maintenance);
    return reply.view('modules/devices/views/ficha.hbs', context(request, {
      title: `Ficha para a oficina · ${data.device.name}`,
      device: data.device,
      geradaEm: new Date(),
      odometerKm: odo ? odo.v : maint.odometerKm ?? null,
      faults,
      faultsActive: faults.filter((f) => f.active),
      faultsOld: faults.filter((f) => !f.active),
      readiness: readinessView(readiness),
      ...(() => {
        // Pré-diagnóstico decidido aqui com as regras do app; sem viagens guardadas, o nível mandado pelo app
        const health = buildHealth(healthData.days, { ...healthData, limits: data.device.dashLimits, metrics: data.latest?.metrics });
        return { health, appHealth: health.state ? stateSummary(health.state) : appHealth(data.latest?.metrics) };
      })(),
      readings,
      maintenance: maint,
      maintenanceAttention: maint.items.filter((i) => i.tone === 'bad' || i.tone === 'warn'),
      trips: trips.slice(0, 5),
      pageScripts: ['/static/js/dtc-sae.js', '/modules/devices/faults.js', '/modules/devices/ficha.js'],
      pageCss: ['/modules/devices/devices.css', '/modules/devices/ficha.css'],
    }));
  });

  // ---------- Página de uma viagem ----------
  const tripParam = (request) => {
    const v = String(request.params.viagem ?? '');
    if (!/^[0-9]{1,15}$/.test(v)) throw new ApiError(404, 'not_found');
    return v;
  };
  app.get('/dispositivos/:id/viagens/:viagem', { preHandler: requireUser }, async (request, reply) => {
    const id = requireUuid(request);
    const tripId = tripParam(request);
    const [data, found, fuel] = await Promise.all([
      api(request, 'GET', `/internal/devices/${id}`),
      api(request, 'GET', `/internal/devices/${id}/trips?tripId=${tripId}`),
      api(request, 'GET', `/internal/devices/${id}/fuel-ups`).catch(() => null),
    ]);
    const trip = found.trips[0];
    if (!trip) throw new ApiError(404, 'not_found');
    // Custo pelo último preço por litro registrado (estimativa, como na lista de viagens)
    const priced = fuel?.items.find((f) => !f.removedAt && f.totalPrice && f.liters > 0);
    const price = priced ? priced.totalPrice / priced.liters : null;
    const allowed = data.locationAllowed;
    const driving = buildDriving(found.driving);
    const avgSpeed = trip.minutes >= 1 && trip.km > 0.2 ? trip.km / (trip.minutes / 60) : null;
    // Cartão de compartilhar: só números do resumo e o desenho do percurso (sem nome do veículo, endereço nem coordenadas)
    const shareCard = JSON.stringify({
      start: trip.start, minutes: trip.minutes, km: trip.km, kmPerL: trip.kmPerL, avgSpeed, maxSpeed: trip.maxSpeed,
      score: driving?.score?.value ?? null, thumb: allowed && Array.isArray(trip.thumb) ? trip.thumb : null,
    });
    return reply.view('modules/devices/views/trip.hbs', context(request, {
      title: `Viagem ${trip.id} · ${data.device.name}`,
      device: data.device,
      trip: {
        ...trip,
        avgSpeed,
        cost: price && trip.liters > 0 ? trip.liters * price : null,
      },
      shareCard,
      dtcs: found.dtcs ?? [],
      driving,
      locationAllowed: allowed,
      // Zona de privacidade a partir do início da viagem: só o dono do veículo, na própria sessão
      zoneFromTrip: allowed && !request.user.impersonatedBy && data.device.owner === request.user.username,
      hasMap: hasMapData(),
      mapFile: mapFileName(),
      mapVersion: mapVersion(),
      pageScripts: ['/vendor/chartjs/chart.umd.min.js', '/static/js/chart-theme.js', '/static/js/dtc-sae.js', '/modules/devices/faults.js', '/modules/devices/share-card.js', ...(allowed ? ['/vendor/pmtiles/pmtiles.js', '/vendor/basemaps/basemaps.js'] : [])],
      pageModules: allowed ? ['/modules/devices/route.js'] : [],
      pageCss: ['/modules/devices/devices.css', ...(allowed ? ['/vendor/maplibre/maplibre-gl.css'] : [])],
    }));
  });

  // Arquivos da viagem, no formato do app. GPX, VBO e KML só existem para quem pode ver a localização.
  // Os pontos vêm todos da mesma consulta da API (/internal/devices/:id/trips/:tripId/export).
  const TRIP_FILES = {
    csv: { type: 'text/csv; charset=utf-8', build: (d) => tripCsv(d.samples) },
    gpx: { type: 'application/gpx+xml; charset=utf-8', position: true, build: (d) => tripGpx(d.trip, d.samples) },
    vbo: { type: 'text/plain; charset=utf-8', position: true, build: (d) => tripVbo(d.trip, d.samples) },
    kml: { type: 'application/vnd.google-earth.kml+xml; charset=utf-8', position: true, build: (d) => tripKml(d.trip, d.samples) },
  };
  app.get('/dispositivos/:id/viagens/:viagem/:formato', { preHandler: requireUser }, async (request, reply) => {
    const id = requireUuid(request);
    const tripId = tripParam(request);
    const formato = String(request.params.formato);
    const file = Object.hasOwn(TRIP_FILES, formato) ? TRIP_FILES[formato] : null;
    if (!file) throw new ApiError(404, 'not_found');
    const data = await api(request, 'GET', `/internal/devices/${id}/trips/${tripId}/export`);
    if (file.position && !data.locationAllowed) throw new ApiError(404, 'not_found');
    const body = file.build(data);
    return reply
      .header('content-type', file.type)
      .header('content-disposition', `attachment; filename="${tripFileName(data.trip, formato)}"`)
      .header('cache-control', 'private, no-store')
      .send(body);
  });

  // ---------- Link para a oficina ----------
  // O link só aparece uma vez, nesta resposta: o banco guarda o hash e nenhuma outra tela o mostra.
  const SHARE_DAYS = [1, 3, 7, 15, 30];
  app.post('/dispositivos/:id/oficina', { preHandler: requireUser }, async (request, reply) => {
    const id = requireUuid(request);
    const days = Number(request.body?.days);
    const label = String(request.body?.label ?? '').trim().slice(0, 60);
    const { token, link } = await api(request, 'POST', `/internal/devices/${id}/shares`, {
      body: { days: SHARE_DAYS.includes(days) ? days : 7, ...(label ? { label } : {}) },
    });
    const url = `${config.publicOrigin}/oficina/${token}`;
    const texto = `Acesso ao painel do veículo (só leitura, vale até ${new Date(link.expiresAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })}): ${url}`;
    return reply.view('modules/devices/views/share.hbs', context(request, {
      title: 'Link para a oficina', url, link, deviceId: id,
      whatsapp: `https://wa.me/?text=${encodeURIComponent(texto)}`,
      ...DEVICE_ASSETS, pageScripts: ['/modules/devices/share.js'],
    }));
  });

  app.post('/dispositivos/:id/oficina/:shareId/cancelar', { preHandler: requireUser }, async (request, reply) => {
    const id = requireUuid(request);
    const shareId = String(request.params.shareId ?? '');
    if (!UUID.test(shareId)) throw new ApiError(404, 'not_found');
    await api(request, 'POST', `/internal/devices/${id}/shares/${shareId}/revoke`);
    return reply.redirect(`/dispositivos/${id}?ok=share_revoked#oficina`, 303);
  });

  // Abrir o link: sem login. Troca o link por uma sessão só de leitura daquele veículo e entra nele.
  app.get('/oficina/:token', async (request, reply) => {
    const token = String(request.params.token ?? '');
    if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return renderError(reply, 404, 'share_invalid');
    try {
      const opened = await api(request, 'POST', '/internal/shares/open', { body: { token } });
      reply.setCookie(cookieName, opened.token, cookieOptions);
      return reply.redirect(`/dispositivos/${opened.deviceId}`, 303);
    } catch (error) {
      if (error instanceof ApiError && error.status < 500 && error.status !== 429) return renderError(reply, 404, 'share_invalid');
      throw error;
    }
  });
}
