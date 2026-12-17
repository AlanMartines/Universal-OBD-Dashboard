// Saúde do adaptador de escuta (ESP32) e do app, como o app mandou (POST /api/v1/device-status).
// Os textos são os mesmos do app (aba Sensores, cartão "Escuta CAN (ESP32)").

/** Motivo do último início do ESP32 (campo motivo= da linha "# inicio"). */
export const BOOT_REASON = {
  energia: 'ligou pela energia',
  pino_en: 'botão EN',
  programa: 'reinício pelo programa',
  sono: 'acordou do descanso',
  queda_de_tensao: 'queda de tensão',
  travamento: 'travamento',
  cao_de_guarda: 'cão de guarda (travou e reiniciou)',
  desconhecido: 'desconhecido',
};
const BOOT_ABNORMAL = new Set(['queda_de_tensao', 'travamento', 'cao_de_guarda']);

/**
 * Por que o Android fechou o app (ApplicationExitInfo). kind: normal (a pessoa ou uma atualização), system (o Android
 * ou a economia de bateria do fabricante) ou bug (erro do app).
 */
export const APP_EXIT = {
  USER_REQUESTED: ['Fechado pela pessoa', 'normal'],
  USER_STOPPED: ['Forçado a parar pela pessoa', 'normal'],
  EXIT_SELF: ['O app se encerrou', 'normal'],
  PACKAGE_UPDATED: ['Atualização do app', 'normal'],
  PACKAGE_STATE_CHANGE: ['App desativado ou alterado', 'normal'],
  PERMISSION_CHANGE: ['Permissão alterada', 'normal'],
  LOW_MEMORY: ['Falta de memória', 'system'],
  SIGNALED: ['Encerrado pelo sistema (em geral, a economia de bateria do fabricante)', 'system'],
  FREEZER: ['Congelado pelo Android', 'system'],
  EXCESSIVE_RESOURCE_USAGE: ['Uso excessivo de recursos', 'system'],
  DEPENDENCY_DIED: ['Parou um serviço de que dependia', 'system'],
  OTHER: ['Outro motivo do sistema', 'system'],
  UNKNOWN: ['Motivo desconhecido', 'system'],
  ANR: ['Travou sem responder (ANR)', 'bug'],
  CRASH: ['Erro do app', 'bug'],
  CRASH_NATIVE: ['Erro nativo do app', 'bug'],
  INITIALIZATION_FAILURE: ['Falha ao iniciar', 'bug'],
};

const SENSOR = { ok: 'ok', ausente: 'não encontrado', 'sem resposta': 'sem resposta' };

/** Ano do veículo cadastrado no app, como no documento do carro: "2012/2013", ou só o ano informado; null sem nenhum. */
export function vehicleYearLabel(status) {
  const fab = status?.vehicle?.manufactureYear ?? null;
  const mod = status?.vehicle?.modelYear ?? null;
  if (fab && mod && fab !== mod) return `${fab}/${mod}`;
  return (mod ?? fab) ? String(mod ?? fab) : null;
}

/** Monta o cartão; null se o app ainda não mandou nada. */
/** "Pronto para viajar": os mesmos textos dos Ajustes do app; os opcionais não contam como pendência. */
const READY = {
  bluetooth: 'Permissão de Bluetooth',
  adapter: 'Adaptador OBD pareado e escolhido',
  notifications: 'Notificações',
  location: 'Localização (GPS)',
  bgLocation: 'Localização "o tempo todo"',
  battery: 'Sem restrição de bateria',
  companion: 'Vínculo com o Android',
  trigger: 'Início automático pelo carro',
};
const READY_OPTIONAL = new Set(['companion', 'trigger']);
// Velocidade da rede da escuta (firmware 3.1): os mesmos textos do app (app-painel.js)
const VEL_MODO = { auto: 'automática', fixa: 'fixa' };
export function velocidadeTexto(kbps) {
  return `${Number.isInteger(kbps) ? String(kbps) : kbps.toFixed(1).replace('.', ',')} kbps`;
}

export function buildAdapterStatus(status) {
  if (!status?.updatedAt) return null;
  const a = status.adapter ?? null;
  const rows = [];
  if (a) {
    const build = [a.core && `core ${a.core}`, a.idf && `IDF ${a.idf}`, a.elf && `build ${a.elf}`].filter(Boolean).join(' · ');
    rows.push(['Firmware', [a.firmware ?? '?', build].filter(Boolean).join(' · ')]);
    // Atualização pelo app (firmware 2.6): os mesmos textos do cartão do app
    if (a.otaVoltou) rows.push(['Atualização pelo app', 'A última atualização não subiu; o ESP32 voltou para a versão anterior.', true]);
    else if (a.ota === true) rows.push(['Atualização pelo app', a.otaEstado === 'pendente' ? 'Versão nova gravada, esperando se confirmar.' : `Aceita${a.particao ? ` (área ${a.particao})` : ''}.`]);
    else if (a.ota === false) rows.push(['Atualização pelo app', 'Gravação só pelo cabo USB: este firmware não aceita atualização pelo app.']);
    // Senha do Bluetooth da escuta (firmware 2.7): os mesmos textos do cartão do app; a senha nunca vem ao painel
    if (a.senhaPadrao === true) rows.push(['Senha do Bluetooth', 'Padrão de fábrica (1234): troque no app.', true]);
    else if (a.senhaPadrao === false) rows.push(['Senha do Bluetooth', 'Própria.']);
    // Velocidade da rede (firmware 3.1): os mesmos textos do cartão do app
    if (a.bitrateMode === 'procurando') rows.push(['Velocidade da rede', 'Procurando a velocidade da rede']);
    else if (a.bitrateKbps) rows.push(['Velocidade da rede', velocidadeTexto(a.bitrateKbps) + (VEL_MODO[a.bitrateMode] ? ` (${VEL_MODO[a.bitrateMode]})` : '')]);
    if (a.bootReason) rows.push(['Último início', BOOT_REASON[a.bootReason] ?? a.bootReason, BOOT_ABNORMAL.has(a.bootReason)]);
    if (a.uptimeS != null) rows.push(['Ligado há', duration(a.uptimeS)]);
    if (a.abnormalRestarts) rows.push(['Reinícios anormais (desde a energia)', String(a.abnormalRestarts), true]);
    if (a.restarts) rows.push(['Reinícios na última captura', String(a.restarts), true]);
    if (a.lost != null) rows.push(['Quadros perdidos', a.lost ? String(a.lost) : 'nenhum', a.lost > 0]);
    if (a.rxMissed) rows.push(['Descartados pelo driver', String(a.rxMissed), true]);
    const sensors = [['BMP180', a.bmp], ['LSM6DS3', a.lsm], [`Bússola${a.magChip ? ` (${a.magChip.toUpperCase()})` : ''}`, a.mag], ['Bateria', a.batt]]
      .filter(([, v]) => v).map(([n, v]) => `${n}: ${SENSOR[v] ?? v}`);
    if (sensors.length) rows.push(['Sensores', sensors.join(' · '), [a.bmp, a.lsm, a.mag, a.batt].some((v) => v && v !== 'ok')]);
    if (a.error) rows.push(['Erro', a.error, true]);
  }
  const f = status.fault ?? null;
  const fault = f ? {
    at: f.receivedAt ?? null,
    task: f.task ?? null,
    pc: f.pc ?? null,
    backtrace: (f.backtrace ?? []).join(' '),
    elf: f.elf ?? null,
    firmware: f.firmware ?? null,
  } : null;
  const exits = (status.appExits ?? []).map((e) => {
    const [label, kind] = APP_EXIT[e.reason] ?? [e.reason, 'system'];
    return { at: e.at, label, kind, description: e.description ?? '', appVersion: e.appVersion ?? null };
  });
  const ready = (status.ready ?? []).filter((r) => READY[r.id]).map((r) => ({
    id: r.id, label: READY[r.id], ok: r.ok === true, optional: READY_OPTIONAL.has(r.id),
  }));
  return {
    ready,
    readyMissing: ready.filter((r) => !r.ok && !r.optional).length,
    updatedAt: status.updatedAt,
    appVersion: status.appVersion ?? null,
    seenAt: a?.seenAt ?? null,
    rows: rows.map(([label, value, warn]) => ({ label, value, warn: Boolean(warn) })),
    fault,
    exits,
    exitsBug: exits.filter((e) => e.kind === 'bug').length,
    exitsSystem: exits.filter((e) => e.kind === 'system').length,
  };
}

function duration(s) {
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`;
  return `${Math.floor(s / 86400)} d ${Math.floor((s % 86400) / 3600)} h`;
}
