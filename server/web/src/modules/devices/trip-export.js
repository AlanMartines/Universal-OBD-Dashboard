/*
 * Exportar uma viagem pelo painel, no mesmo formato do app (TripExporter.kt): CSV RFC 4180 (vírgula,
 * ponto decimal) com a telemetria, GPX 1.1 com o trajeto, os dados OBD nas extensões e as falhas como
 * waypoints, VBO (Racelogic VBOX, para vídeos com telemetria) e KML (Google Earth). GPX, VBO e KML só existem
 * quando a API mandou as posições (quem pode ver a localização).
 */
export const GPX_NS = 'http://www.topografix.com/GPX/1/1';
export const OBD_NS = 'https://github.com/AlanMartines/Universal-OBD-Dashboard/gpx/1';
const SEGMENT_GAP_MS = 30000;
const ZONE = 'America/Sao_Paulo';

/** Número sem notação científica nem zeros sobrando; vazio quando não é número. */
export function number(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '';
  if (Number.isInteger(v)) return String(v);
  return v.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
}

function csvField(text) {
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const xml = (text) => String(text).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));

/** CSV: hora, todos os sinais (em ordem alfabética), velocidade e precisão do GPS, posição (se veio) e falhas. */
export function tripCsv(samples) {
  const keys = [...new Set(samples.flatMap((s) => Object.keys(s.metrics ?? {})))]
    .filter((k) => samples.some((s) => typeof s.metrics?.[k] === 'number'))
    .sort();
  const withPosition = samples.some((s) => 'lat' in s);
  const header = ['timestamp_ms', 'time_utc', ...keys, 'speed_gps_kmh', 'gps_accuracy_m', ...(withPosition ? ['latitude', 'longitude'] : []), 'dtcs'];
  const lines = [header.map(csvField).join(',')];
  for (const s of samples) {
    const at = new Date(s.ts);
    const row = [
      String(at.getTime()), at.toISOString(),
      ...keys.map((k) => number(s.metrics?.[k])),
      number(s.gpsSpeed), number(s.gpsAccuracy),
      ...(withPosition ? [number(s.lat), number(s.lon)] : []),
      (s.dtcs ?? []).join(' '),
    ];
    lines.push(row.map(csvField).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

/** GPX 1.1: trajeto em segmentos (quebra em buraco de mais de 30 s) e a primeira leitura de cada falha. */
export function tripGpx(trip, samples) {
  const name = `Viagem ${new Date(trip.start).toLocaleString('pt-BR', { timeZone: ZONE, dateStyle: 'short', timeStyle: 'short' })}`;
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<gpx version="1.1" creator="Universal-OBD-Dashboard" xmlns="${GPX_NS}" xmlns:obd="${OBD_NS}">`,
    `  <metadata><name>${xml(name)}</name><time>${new Date(trip.start).toISOString()}</time></metadata>`,
  ];
  const positioned = samples.filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lon));
  // O esquema GPX exige os waypoints antes das trilhas.
  const seen = new Set();
  for (const s of positioned) {
    for (const code of s.dtcs ?? []) {
      if (seen.has(code)) continue;
      seen.add(code);
      const m = s.metrics ?? {};
      const desc = [m.rpm != null ? `${number(m.rpm)} RPM` : null, m.speed != null ? `${number(m.speed)} km/h` : null, m.coolant_temp != null ? `${number(m.coolant_temp)} °C` : null]
        .filter(Boolean).join(' · ');
      out.push(`  <wpt lat="${number(s.lat)}" lon="${number(s.lon)}"><time>${new Date(s.ts).toISOString()}</time><name>${xml(code)}</name><desc>${xml(desc)}</desc><type>dtc</type></wpt>`);
    }
  }
  out.push(`  <trk><name>${xml(name)}</name>`);
  let lastAt = null;
  for (const s of positioned) {
    const at = new Date(s.ts).getTime();
    if (lastAt === null || at - lastAt > SEGMENT_GAP_MS || s.breakBefore) {
      if (lastAt !== null) out.push('    </trkseg>');
      out.push('    <trkseg>');
    }
    lastAt = at;
    const m = s.metrics ?? {};
    const ext = [
      ['speed_kmh', m.speed ?? s.gpsSpeed], ['rpm', m.rpm], ['coolant_c', m.coolant_temp],
      ['throttle_pct', m.throttle], ['fuel_lph', m['derived.fuelLph']],
    ].filter(([, v]) => typeof v === 'number' && Number.isFinite(v));
    const extensions = ext.length ? `<extensions>${ext.map(([k, v]) => `<obd:${k}>${number(v)}</obd:${k}>`).join('')}</extensions>` : '';
    out.push(`      <trkpt lat="${number(s.lat)}" lon="${number(s.lon)}"><time>${new Date(at).toISOString()}</time>${extensions}</trkpt>`);
  }
  if (lastAt !== null) out.push('    </trkseg>');
  out.push('  </trk>', '</gpx>', '');
  return out.join('\n');
}

const positionedOf = (samples) => samples.filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lon));

/** Número de largura fixa: `int` dígitos antes do ponto (com zeros à esquerda), `dec` depois e, se pedido, o sinal. */
export function fixed(v, int, dec, sign = false) {
  const x = Number.isFinite(v) ? v : 0;
  const scale = 10 ** dec;
  const abs = Math.round(Math.abs(x) * scale) / scale;
  const body = abs.toFixed(dec).padStart(int + 1 + dec, '0');
  if (x < 0 && abs !== 0) return `-${body}`;
  return sign ? `+${body}` : body;
}

/** Hora UTC no formato do VBOX: hhmmss.ss. */
export function vboTime(ms) {
  const d = new Date(ms);
  const p2 = (n) => String(n).padStart(2, '0');
  return `${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}${p2(d.getUTCSeconds())}.${p2(Math.floor(d.getUTCMilliseconds() / 10))}`;
}

const rad = (deg) => deg * Math.PI / 180;

/** Rumo de um ponto ao outro, em graus de 0 a 360 (0 = norte). */
function bearing(lat1, lon1, lat2, lon2) {
  const dl = rad(lon2 - lon1);
  const y = Math.sin(dl) * Math.cos(rad(lat2));
  const x = Math.cos(rad(lat1)) * Math.sin(rad(lat2)) - Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(dl);
  return ((Math.atan2(y, x) * 180 / Math.PI) + 360) % 360;
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Canais do carro no VBO: nome (sem espaço, igual no cabeçalho e na coluna), unidade e leitura. */
const VBO_CHANNELS = [
  ['rpm', 'rpm', (m) => m.rpm],
  ['throttle', '%', (m) => m.throttle],
  ['coolant', 'degC', (m) => m.coolant_temp],
  ['fuel_lph', 'L/h', (m) => m['derived.fuelLph']],
];

/**
 * VBO da Racelogic (texto, CRLF), aberto pelo RaceRender, Telemetry Overlay, Dashware e Circuit Tools: posição em
 * minutos (latitude × 60; longitude × −60, com o oeste positivo, como no VBOX), hora UTC hhmmss.ss, velocidade em km/h,
 * rumo entre um ponto e o seguinte e os canais do carro que a viagem tiver (o valor que faltar repete o último). Só os
 * pontos com GPS. Igual ao do app.
 */
export function tripVbo(trip, samples) {
  const points = positionedOf(samples);
  const value = (fn, s) => { const v = fn(s.metrics ?? {}); return typeof v === 'number' && Number.isFinite(v) ? v : null; };
  const channels = VBO_CHANNELS.filter(([, , fn]) => points.some((s) => value(fn, s) !== null));
  const c = new Date(trip.start);
  const p2 = (n) => String(n).padStart(2, '0');
  const created = `${p2(c.getUTCDate())}/${p2(c.getUTCMonth() + 1)}/${c.getUTCFullYear()} at ${p2(c.getUTCHours())}:${p2(c.getUTCMinutes())}:${p2(c.getUTCSeconds())}`;
  const out = [
    `File created on ${created}`, '',
    '[header]', 'time', 'latitude', 'longitude', 'velocity kmh', 'heading', ...channels.map(([name]) => name), '',
    '[channel units]', ...channels.map(([, unit]) => unit), '',
    '[comments]', 'Universal-OBD-Dashboard', `Viagem ${trip.id}`, '',
    '[column names]', ['time', 'lat', 'long', 'velocity', 'heading', ...channels.map(([name]) => name)].join(' '), '',
    '[data]',
  ];
  const last = channels.map(() => 0);
  let heading = 0;
  points.forEach((s, i) => {
    const [from, to] = i > 0 ? [points[i - 1], s] : [s, points[1] ?? s];
    if (from.lat !== to.lat || from.lon !== to.lon) heading = bearing(from.lat, from.lon, to.lat, to.lon);
    const m = s.metrics ?? {};
    const speed = [m.speed, s.gpsSpeed].find((v) => typeof v === 'number' && Number.isFinite(v)) ?? 0;
    const row = [vboTime(new Date(s.ts).getTime()), fixed(s.lat * 60, 6, 5, true), fixed(-s.lon * 60, 6, 5, true), fixed(speed, 3, 3), fixed(heading, 3, 2)];
    channels.forEach(([, , fn], k) => {
      const v = value(fn, s);
      if (v !== null) last[k] = v;
      row.push(fixed(last[k], 5, 3, true));
    });
    out.push(row.join(' '));
  });
  return `${out.join('\r\n')}\r\n`;
}

export const KML_NS = 'http://www.opengis.net/kml/2.2';

/** dd/MM/yyyy HH:mm no horário de Brasília (como o app). */
function shortDate(ts) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

/**
 * KML 2.2 para o Google Earth: o percurso numa linha (quebrada em mais de uma onde o GPS ficou mais de 30 s sem
 * ponto), com estilo, e marcadores de início e fim. Nome e descrição iguais aos do app.
 */
export function tripKml(trip, samples) {
  const points = positionedOf(samples);
  const start = new Date(trip.start).getTime();
  const end = new Date(trip.end ?? trip.start).getTime();
  const segments = [];
  let lastAt = null;
  let km = 0;
  for (const p of points) {
    const at = new Date(p.ts).getTime();
    if (lastAt === null || at - lastAt > SEGMENT_GAP_MS || p.breakBefore) segments.push([]);
    else {
      const prev = segments.at(-1).at(-1);
      km += haversineKm(prev.lat, prev.lon, p.lat, p.lon);
    }
    segments.at(-1).push(p);
    lastAt = at;
  }
  const description = `Início: ${shortDate(start)} · Fim: ${shortDate(end)} · Duração: ${Math.round((end - start) / 60000)} min · `
    + `Distância pelo GPS: ${km.toFixed(1).replace('.', ',')} km`;
  const coord = (p) => `${number(p.lon)},${number(p.lat)}`;
  const line = (seg) => `<LineString><tessellate>1</tessellate><coordinates>${seg.map(coord).join(' ')}</coordinates></LineString>`;
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<kml xmlns="${KML_NS}">`,
    '<Document>',
    `  <name>${xml(`Viagem ${shortDate(start)}`)}</name>`,
    `  <description>${xml(description)}</description>`,
    // Verde da marca (#0F7A40) no percurso e no início, vermelho no fim; o KML usa aabbggrr.
    '  <Style id="percurso"><LineStyle><color>ff407a0f</color><width>4</width></LineStyle></Style>'
      + '<Style id="inicio"><IconStyle><color>ff407a0f</color></IconStyle></Style>'
      + '<Style id="fim"><IconStyle><color>ff2f2fd3</color></IconStyle></Style>',
  ];
  if (segments.length) {
    const geometry = segments.length === 1 ? line(segments[0]) : `<MultiGeometry>${segments.map(line).join('')}</MultiGeometry>`;
    const first = points[0];
    const last = points.at(-1);
    out.push(
      `  <Placemark><name>Percurso</name><styleUrl>#percurso</styleUrl>${geometry}</Placemark>`,
      `  <Placemark><name>Início</name><description>${xml(shortDate(first.ts))}</description><styleUrl>#inicio</styleUrl><Point><coordinates>${coord(first)}</coordinates></Point></Placemark>`,
      `  <Placemark><name>Fim</name><description>${xml(shortDate(last.ts))}</description><styleUrl>#fim</styleUrl><Point><coordinates>${coord(last)}</coordinates></Point></Placemark>`,
    );
  }
  out.push('</Document>', '</kml>', '');
  return out.join('\n');
}

/** Ex.: viagem_7_20261123-0900.csv (início da viagem no horário de Brasília, como no app). */
export function tripFileName(trip, extension) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(trip.start)).map((p) => [p.type, p.value]));
  return `viagem_${trip.id}_${parts.year}${parts.month}${parts.day}-${parts.hour}${parts.minute}.${extension}`;
}
