// Avisos por local e horário: as áreas de onde o carro não deveria sair (círculos) e a faixa de horário em que ele não
// deveria andar, guardadas no dono da conta (como a zona de privacidade). O worker confere as viagens nas regras de
// vehicle-alerts.js; aqui ficam os formatos, a limpeza e as contas.
import { distanceM } from './privacy-zones.js';

export const MAX_AREAS = 5;
export const MIN_AREA_M = 200;
export const MAX_AREA_M = 50_000;
/** Folga na borda: um ponto só conta como fora depois de passar o raio mais isto (o GPS oscila uns metros). */
export const AREA_MARGIN_M = 50;
export const TZ = 'America/Sao_Paulo';

export const areaSchema = {
  type: 'object',
  required: ['name', 'lat', 'lon', 'radiusM'],
  additionalProperties: false,
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 40, pattern: '^[^<>\\u0000-\\u001f]*$' },
    lat: { type: 'number', minimum: -90, maximum: 90 },
    lon: { type: 'number', minimum: -180, maximum: 180 },
    radiusM: { type: 'integer', minimum: MIN_AREA_M, maximum: MAX_AREA_M },
  },
};
export const areasSchema = { type: 'array', maxItems: MAX_AREAS, items: areaSchema };

/** Faixa de horário: minutos do dia (0 a 1439), de [from] até [to] (pode passar da meia-noite); from ≠ to. */
export const quietSchema = {
  anyOf: [
    { type: 'null' },
    {
      type: 'object',
      required: ['from', 'to'],
      additionalProperties: false,
      properties: { from: { type: 'integer', minimum: 0, maximum: 1439 }, to: { type: 'integer', minimum: 0, maximum: 1439 } },
    },
  ],
};

/** Só as áreas válidas, com os números arredondados. */
export function normalizeAreas(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((a) => a && Number.isFinite(a.lat) && Number.isFinite(a.lon) && Math.abs(a.lat) <= 90 && Math.abs(a.lon) <= 180
    && Number.isFinite(a.radiusM) && a.radiusM >= MIN_AREA_M && a.radiusM <= MAX_AREA_M)
    .slice(0, MAX_AREAS)
    .map((a) => ({
      name: String(a.name ?? '').trim().slice(0, 40) || 'Área',
      lat: Math.round(a.lat * 1e6) / 1e6,
      lon: Math.round(a.lon * 1e6) / 1e6,
      radiusM: Math.round(a.radiusM),
    }));
}

/** A faixa de horário válida ou null (desligada). */
export function normalizeQuiet(q) {
  if (!q || !Number.isInteger(q.from) || !Number.isInteger(q.to)) return null;
  if (q.from < 0 || q.from > 1439 || q.to < 0 || q.to > 1439 || q.from === q.to) return null;
  return { from: q.from, to: q.to };
}

const pad = (n) => String(n).padStart(2, '0');
/** 330 → "05:30". */
export const hhmm = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;

/** Minuto do dia, na hora de Brasília, de um instante. */
export function localMinute(ts) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(ts));
  const get = (t) => Number(parts.find((p) => p.type === t)?.value);
  return get('hour') * 60 + get('minute');
}

/** O instante cai dentro da faixa? A faixa pode passar da meia-noite (22:00 às 05:00). */
export function inQuiet(ts, quiet) {
  if (!quiet) return false;
  const m = localMinute(ts);
  return quiet.from < quiet.to ? m >= quiet.from && m < quiet.to : m >= quiet.from || m < quiet.to;
}

/**
 * Saídas de área numa viagem: [points] em ordem de tempo ({ ts, lat, lon }). Para cada área em que a viagem esteve
 * dentro, o primeiro ponto depois disso fora do raio (com a folga); uma saída por área e viagem.
 * @return [{ index, area, at }]
 */
export function areaExits(points, areas) {
  const out = [];
  areas.forEach((area, index) => {
    let inside = false;
    for (const p of points) {
      const d = distanceM(p.lat, p.lon, area.lat, area.lon);
      if (d <= area.radiusM) inside = true;
      else if (inside && d > area.radiusM + AREA_MARGIN_M) { out.push({ index, area, at: p.ts }); break; }
    }
  });
  return out;
}
