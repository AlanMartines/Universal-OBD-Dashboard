/* Cartão Percurso. Mapa servido pelo próprio painel: nenhuma posição sai para serviço externo. */
import { addProtocol, LngLatBounds, Map as GlMap, Marker, setWorkerUrl } from '/vendor/maplibre/maplibre-gl.mjs';

const card = document.getElementById('route-card');
if (card) {
  const deviceId = card.dataset.deviceId;
  const hasMap = card.dataset.hasMap === 'true';
  // base.pmtiles (página Mapas) ou brasil.pmtiles (script antigo); só os dois nomes conhecidos.
  const mapFile = ['base.pmtiles', 'brasil.pmtiles'].includes(card.dataset.mapFile) ? card.dataset.mapFile : 'base.pmtiles';
  const mapVersion = /^\d+$/.test(card.dataset.mapVersion || '') ? `?v=${card.dataset.mapVersion}` : '';
  // Página da viagem: o cartão já vem preso numa viagem (sem período, sem escolha de viagem e sem ao vivo).
  const fixedTrip = /^\d{1,15}$/.test(card.dataset.trip || '') ? card.dataset.trip : null;
  // Um select só, "Período ou viagem" (sem select de viagem escondido que zerava ao trocar o período): as opções do
  // grupo Período são minutos; as do grupo Viagens são "v" + id. Na página da viagem ele não existe.
  const pick = document.getElementById('route-pick');
  const tripGroup = document.getElementById('route-pick-trips');
  const PERIODS = ['60', '1440', '10080'];
  const pickedTrip = () => (pick && pick.value.startsWith('v') ? pick.value.slice(1) : '');
  const summary = document.getElementById('route-summary');
  const notice = document.getElementById('route-notice');
  const box = document.getElementById('route-map');
  // Cor do traço: velocidade (padrão), consumo instantâneo, rotação ou temperatura do motor. Cada faixa:
  // [limite, cor, classe da legenda, texto]. Sem leitura do valor escolhido, cinza.
  const COLOR_SCALES = {
    speed: [[30, '#198754', 'route-slow', 'até 30 km/h'], [60, '#0d6efd', 'route-mid', 'até 60'], [90, '#fd7e14', 'route-fast', 'até 90'], [Infinity, '#dc3545', 'route-top', 'acima de 90']],
    kmpl: [[8, '#dc3545', 'route-top', 'abaixo de 8 km/l'], [12, '#fd7e14', 'route-fast', '8 a 12'], [16, '#0d6efd', 'route-mid', '12 a 16'], [Infinity, '#198754', 'route-slow', 'acima de 16']],
    rpm: [[2000, '#198754', 'route-slow', 'até 2.000 rpm'], [3000, '#0d6efd', 'route-mid', 'até 3.000'], [4000, '#fd7e14', 'route-fast', 'até 4.000'], [Infinity, '#dc3545', 'route-top', 'acima de 4.000']],
    coolant: [[70, '#0dcaf0', 'route-cold', 'abaixo de 70 °C'], [95, '#198754', 'route-slow', '70 a 95'], [105, '#fd7e14', 'route-fast', '95 a 105'], [Infinity, '#dc3545', 'route-top', 'acima de 105']],
  };
  const NO_VALUE = '#adb5bd';
  // Eventos de direção (1 frenagem, 2 aceleração, 3 curva, 4 impacto): as mesmas cores da lista da página
  const EVENT_COLORS = { 1: '#dc3545', 2: '#fd7e14', 3: '#6f42c1', 4: '#d63384' };
  const EVENT_LABELS = { 1: 'Frenagem brusca', 2: 'Aceleração brusca', 3: 'Curva brusca', 4: 'Impacto' };
  const colorSelect = document.getElementById('route-color');
  const legend = document.getElementById('route-legend');
  const eventsLegend = document.getElementById('route-events-legend');
  const COLOR_KEY = 'obd-route-color';
  let colorMode = 'speed';
  try { if (COLOR_SCALES[localStorage.getItem(COLOR_KEY)] && colorSelect) colorMode = localStorage.getItem(COLOR_KEY); } catch { /* sem armazenamento: velocidade */ }
  let eventsData = { type: 'FeatureCollection', features: [] };
  const EMPTY = { type: 'FeatureCollection', features: [] };
  let map = null;
  let minutes = 1440;
  // O período acompanha o do Histórico (?periodo=, barra {{> periodo}}) quando é um dos três do Percurso
  try {
    const p = new URLSearchParams(window.location.search).get('periodo');
    if (PERIODS.includes(p)) minutes = Number(p);
  } catch { /* endereço sem suporte: 24 h */ }
  if (pick) pick.value = String(minutes);
  let shownOnce = false;
  let lastBounds = null;
  let pendingTrip = null;
  // Ao vivo: pontos do último carregamento + os que chegam pela conexão /ao-vivo (live.js).
  const liveBadge = document.getElementById('route-live');
  const liveText = document.getElementById('route-live-text');
  const followButton = document.getElementById('route-follow');
  const LIVE_STALE_MS = 15000;
  const RECENT_MS = 10 * 60 * 1000;
  const SVG = 'http://www.w3.org/2000/svg';
  let points = [];
  let liveBreak = false;
  let liveLastAt = 0;
  let car = null;
  let carAt = null;
  let bearing = 0;
  let follow = true;
  let refillTimer = null;
  // Encaixe nas ruas (OSRM no servidor): só muda o desenho; o botão mostra o traço bruto do GPS.
  const snapButton = document.getElementById('route-snap');
  const SNAP_KEY = 'obd-route-snap';
  const RESNAP_MS = 20000;
  let snapOn = true;
  try { snapOn = localStorage.getItem(SNAP_KEY) !== '0'; } catch { /* sem armazenamento: ligado */ }
  let snapped = null;
  let snappedUntil = 0;
  let resnapTimer = null;
  const hasTrip = (id) => Boolean(tripGroup) && [...tripGroup.children].some((o) => o.value === `v${id}`);
  // A lista de viagens com GPS chega com o primeiro carregamento; a escolha espera por ela.
  function selectPendingTrip() {
    if (!pendingTrip || !started) return;
    if (!hasTrip(pendingTrip)) return;
    pick.value = `v${pendingTrip}`;
    pendingTrip = null;
    load();
  }

  // O mapa acompanha o tema do painel (claro ou escuro).
  const theme = () => (typeof window.appTheme === 'function' ? window.appTheme() : 'light');
  let protocolReady = false;
  let routeData = EMPTY;
  let endsData = EMPTY;

  function addRouteLayers() {
    map.addSource('route', { type: 'geojson', data: routeData });
    map.addSource('route-ends', { type: 'geojson', data: endsData });
    map.addLayer({ id: 'route-line', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 4 } });
    map.addLayer({ id: 'route-points', type: 'circle', source: 'route-ends', paint: { 'circle-radius': 6, 'circle-color': ['get', 'color'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
    map.addSource('route-events', { type: 'geojson', data: eventsData });
    map.addLayer({ id: 'route-events', type: 'circle', source: 'route-events', paint: { 'circle-radius': 7, 'circle-color': ['get', 'color'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
  }

  document.addEventListener('app-theme', () => {
    if (!map) return;
    // Sem diff: o estilo novo vem inteiro e o "style.load" sempre dispara para recolocar o trajeto.
    map.once('style.load', addRouteLayers);
    map.setStyle(baseStyle(), { diff: false });
  });

  function baseStyle() {
    if (!hasMap) {
      return { version: 8, sources: {}, layers: [{ id: 'fundo', type: 'background', paint: { 'background-color': theme() === 'dark' ? '#1b2229' : '#eef1f4' } }] };
    }
    if (!protocolReady) {
      addProtocol('pmtiles', new window.pmtiles.Protocol().tile);
      protocolReady = true;
    }
    return {
      version: 8,
      glyphs: '/mapa/assets/fonts/{fontstack}/{range}.pbf',
      sprite: `${window.location.origin}/mapa/assets/sprites/v4/${theme()}`,
      sources: {
        protomaps: {
          type: 'vector',
          url: `pmtiles://${window.location.origin}/mapa/${mapFile}${mapVersion}`,
          attribution: '© OpenStreetMap · Protomaps',
        },
      },
      layers: window.basemaps.layers('protomaps', window.basemaps.namedFlavor(theme()), { lang: 'pt' }),
    };
  }

  /** Cor de um ponto (ou perna do encaixe) no modo escolhido; a velocidade sem leitura conta como parado. */
  function colorFor(p) {
    let v = p ? p[colorMode] : null;
    if (colorMode === 'speed') v = v ?? 0;
    if (!Number.isFinite(v)) return NO_VALUE;
    return COLOR_SCALES[colorMode].find(([limit]) => v < limit)[1];
  }

  /** Legenda do modo escolhido, montada sem HTML embutido. */
  function drawLegend() {
    if (!legend || !colorSelect) return;
    const parts = [];
    COLOR_SCALES[colorMode].forEach(([, , cls, text]) => {
      const dot = document.createElement('span');
      dot.className = `route-dot ${cls}`;
      parts.push(dot, document.createTextNode(`${text} `));
    });
    if (colorMode !== 'speed') {
      const dot = document.createElement('span');
      dot.className = 'route-dot route-none';
      parts.push(dot, document.createTextNode('sem leitura'));
    }
    legend.replaceChildren(...parts);
  }

  /** Perna do encaixe nas ruas: o valor do ponto gravado mais perto no tempo (a velocidade já vem nela). */
  function legValue(leg) {
    if (colorMode === 'speed') return leg;
    const at = new Date(leg.t).getTime();
    let lo = 0;
    let hi = points.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (new Date(points[mid].t).getTime() < at) lo = mid + 1; else hi = mid;
    }
    return points[lo];
  }

  function eventFeatures(events) {
    return {
      type: 'FeatureCollection',
      features: (events || []).filter((e) => EVENT_COLORS[e.type]).map((e) => ({
        type: 'Feature', properties: { color: EVENT_COLORS[e.type], type: e.type, g: e.g, kmh: e.kmh }, geometry: { type: 'Point', coordinates: [e.lon, e.lat] },
      })),
    };
  }

  function toFeatures(points) {
    const features = [];
    for (let i = 1; i < points.length; i += 1) {
      const a = points[i - 1];
      const b = points[i];
      // Salto longo no tempo não é trajeto: não liga os dois pontos. Nem o corte da zona de privacidade (breakBefore).
      if (!b.breakBefore && new Date(b.t) - new Date(a.t) <= points.gapMs) {
        features.push({
          type: 'Feature',
          properties: { color: colorFor(b) },
          geometry: { type: 'LineString', coordinates: [[a.lon, a.lat], [b.lon, b.lat]] },
        });
      }
    }
    return { type: 'FeatureCollection', features };
  }

  function markers(points) {
    const first = points[0];
    const last = points[points.length - 1];
    return {
      type: 'FeatureCollection',
      features: [[first, '#198754'], [last, '#dc3545']].map(([p, color]) => ({
        type: 'Feature', properties: { color }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
      })),
    };
  }

  function ensureMap() {
    if (map) return Promise.resolve();
    setWorkerUrl('/vendor/maplibre/maplibre-gl-worker.mjs');
    box.hidden = false;
    map = new GlMap({ container: box, style: baseStyle(), center: [-54, -15], zoom: 3, attributionControl: { compact: true } });
    return new Promise((resolve) => {
      map.on('load', () => {
        addRouteLayers();
        resolve();
      });
      // Mexer no mapa com a mão para de seguir o carro, até tocar em "Seguir" de novo.
      map.on('dragstart', (e) => { if (e.originalEvent && car) setFollow(false); });
      // Mapa → gráfico: o ponto do trajeto mais perto do mouse (ou do toque) aparece nos dois.
      let pending = 0;
      map.on('mousemove', (e) => {
        if (pending) return;
        pending = requestAnimationFrame(() => {
          pending = 0;
          const i = nearestPoint(e.point);
          if (i >= 0) showCursor(i, 'map');
          else if (cursorFrom === 'map') hideCursor();
        });
      });
      map.on('click', (e) => {
        const i = nearestPoint(e.point);
        if (i >= 0) showCursor(i, 'map'); else hideCursor();
        // Toque num evento de direção: o que foi, a força e a velocidade
        const hit = map.getLayer('route-events') ? map.queryRenderedFeatures(e.point, { layers: ['route-events'] })[0] : null;
        if (hit && cursorText) {
          const { type, g, kmh } = hit.properties;
          cursorText.textContent = `${EVENT_LABELS[type] || 'Evento'}: ${nf(Number(g), 2)} g${Number.isFinite(Number(kmh)) && kmh !== null ? ` a ${nf(Number(kmh))} km/h` : ''}`;
        }
      });
      map.getCanvas().addEventListener('mouseleave', () => { if (cursorFrom === 'map') hideCursor(); });
    });
  }

  function say(text) {
    notice.textContent = text;
    notice.hidden = !text;
  }

  const loading = document.getElementById('route-loading');
  async function load(keepView = false) {
    if (!shownOnce && loading) loading.hidden = false;
    const query = new URLSearchParams({ minutes: String(minutes), ruas: snapOn ? '1' : '0' });
    const trip = fixedTrip || pickedTrip();
    if (trip) query.set('viagem', trip);
    let data;
    try {
      const response = await fetch(`/dispositivos/${encodeURIComponent(deviceId)}/percurso?${query}`, { credentials: 'same-origin' });
      if (!response.ok) throw new Error('percurso');
      data = await response.json();
    } catch {
      if (loading) loading.hidden = true;
      say('Não foi possível carregar o percurso.');
      return;
    }
    if (loading) loading.hidden = true;
    // Eventos de direção da viagem (só na página da viagem, que tem a legenda deles)
    eventsData = eventFeatures(fixedTrip && eventsLegend ? data.events : []);
    if (eventsLegend) eventsLegend.hidden = !eventsData.features.length;
    if (!fixedTrip && pick && tripGroup) {
      // Viagem escolhida que saiu do período continua na lista (a escolha não some sozinha)
      const selected = pick.value;
      const options = data.trips.map((t) => {
        const start = new Date(t.start).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
        return new Option(`Viagem ${t.id} · ${start}`, `v${t.id}`);
      });
      if (selected.startsWith('v') && !options.some((o) => o.value === selected)) {
        const keep = [...tripGroup.children].find((o) => o.value === selected);
        if (keep) options.unshift(new Option(keep.textContent, selected));
      }
      tripGroup.replaceChildren(...options);
      tripGroup.hidden = !options.length;
      pick.value = selected;
      if (pick.value !== selected) pick.value = String(minutes);
    }
    if (pendingTrip) {
      if (hasTrip(pendingTrip)) {
        selectPendingTrip();
        return;
      }
      if (minutes < 10080) {
        // A viagem é mais antiga que o período: amplia para 7 dias e procura de novo.
        minutes = 10080;
        if (pick) pick.value = '10080';
        load();
        return;
      }
      pendingTrip = null;
      say('Esta viagem não tem posições de GPS no servidor.');
    }
    if (!data.points.length) {
      points = [];
      removeCar();
      summary.textContent = '';
      if (map) {
        routeData = EMPTY;
        endsData = EMPTY;
        map.getSource('route')?.setData(EMPTY);
        map.getSource('route-ends')?.setData(EMPTY);
      }
      box.hidden = true;
      drawProfile();
      say('Sem localização neste período. Para registrar o percurso, ligue "Incluir localização GPS" em Ajustes → Conexões → Telemetria remota, no app.');
      return;
    }
    if (!(snapOn && data.snapStatus === 'unavailable')) say(hasMap ? '' : 'O mapa de ruas ainda não foi instalado neste servidor. O traçado aparece sem as ruas.');
    box.hidden = false;
    await ensureMap();
    map.resize();
    snapButton.hidden = !data.snapAvailable;
    snapped = data.snapStatus === 'ok' ? data.snapped : null;
    snappedUntil = snapped && snapped.length ? Math.max(...snapped.map((l) => new Date(l.t).getTime())) : 0;
    if (snapOn && data.snapStatus === 'unavailable') say('O ajuste às ruas está indisponível agora; mostrando o traço do GPS.');
    // Posições ao vivo mais novas que as gravadas (ainda vindo nos lotes do app) continuam no traço.
    const serverLast = new Date(data.points[data.points.length - 1].t).getTime();
    const liveTail = isLive() ? points.filter((p) => new Date(p.t).getTime() > serverLast) : [];
    points = data.points.concat(liveTail);
    points.gapMs = Math.max(data.gapSeconds, 60) * 1000;
    draw();
    hideCursor();
    drawProfile();
    const bounds = points.reduce((b, p) => b.extend([p.lon, p.lat]), new LngLatBounds([points[0].lon, points[0].lat], [points[0].lon, points[0].lat]));
    lastBounds = bounds;
    // Recarga do mesmo período (botão das ruas, buraco de sinal, re-encaixe ao vivo) não mexe na câmera.
    if (!keepView) map.fitBounds(bounds, { padding: 40, maxZoom: 16, animate: shownOnce });
    shownOnce = true;
    summary.textContent = `${data.total.toLocaleString('pt-BR')} posições`;
    // O carro aparece na ponta se a última posição é recente; parado (cinza) até chegar leitura ao vivo.
    const last = points[points.length - 1];
    if (isLive() && Date.now() - new Date(last.t).getTime() < RECENT_MS) placeCar(last, false);
    else removeCar();
    liveTick();
  }

  /** Linha pelas ruas (pernas do OSRM) e, depois da última perna, o traço bruto que ainda não foi encaixado. */
  function snappedFeatures() {
    const features = snapped.map((leg) => ({
      type: 'Feature', properties: { color: colorFor(legValue(leg)) }, geometry: { type: 'LineString', coordinates: leg.coords },
    }));
    const tail = points.filter((p) => new Date(p.t).getTime() >= snappedUntil);
    if (tail.length > 1) {
      tail.gapMs = points.gapMs;
      features.push(...toFeatures(tail).features);
    }
    return { type: 'FeatureCollection', features };
  }

  /** Redesenha a linha e as pontas; ao vivo, a ponta final é o carro. */
  function draw() {
    routeData = snapOn && snapped && snapped.length ? snappedFeatures() : toFeatures(points);
    endsData = markers(points);
    if (isLive() && car) endsData = { type: 'FeatureCollection', features: endsData.features.slice(0, 1) };
    map.getSource('route')?.setData(routeData);
    map.getSource('route-ends')?.setData(endsData);
    map.getSource('route-events')?.setData(eventsData);
  }

  /* ---------------------------------------------------------------- Gráfico do trajeto, ligado ao mapa */
  // Velocidade e rotação ao longo das posições do mapa. Passar o mouse (ou tocar) no gráfico marca o
  // ponto no mapa; no mapa, o ponto mais perto do mouse aparece no gráfico, com hora e valores.
  const profile = document.getElementById('route-profile');
  const profileCanvas = document.getElementById('route-chart');
  const cursorText = document.getElementById('route-cursor');
  const CURSOR_HINT = cursorText ? cursorText.textContent : '';
  let profileChart = null;
  let cursor = null;
  let cursorFrom = null;
  const nf = (v, digits = 0) => (Number.isFinite(v)
    ? v.toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits }) : '—');
  const clock = (ms) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const FALLBACK = { 1: '#0f7a40', 2: '#2a78d6' };
  const seriesColor = (i) => (window.chartTheme ? window.chartTheme.css(`--app-series-${i}`, FALLBACK[i]) : FALLBACK[i]);

  function profileSets() {
    const xy = (key) => points.map((p) => ({ x: new Date(p.t).getTime(), y: Number.isFinite(p[key]) ? p[key] : null }));
    return [
      { label: 'Velocidade (km/h)', key: 'speed', data: xy('speed'), yAxisID: 'y', borderColor: seriesColor(2), backgroundColor: seriesColor(2), spanGaps: points.gapMs },
      { label: 'Rotação (rpm)', key: 'rpm', data: xy('rpm'), yAxisID: 'y2', borderColor: seriesColor(1), backgroundColor: seriesColor(1), spanGaps: points.gapMs },
    ];
  }

  function drawProfile() {
    if (!profile || !window.Chart) return;
    if (points.length < 2) {
      profile.hidden = true;
      return;
    }
    profile.hidden = false;
    if (profileChart) {
      profileChart.data.datasets = profileSets();
      profileChart.update('none');
      return;
    }
    profileChart = new window.Chart(profileCanvas, {
      type: 'line',
      data: { datasets: profileSets() },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        parsing: false,
        normalized: true,
        interaction: { mode: 'index', axis: 'x', intersect: false },
        onHover: (_event, active) => {
          if (active.length) showCursor(active[0].index, 'chart');
          else if (cursorFrom === 'chart') hideCursor();
        },
        plugins: {
          legend: { position: 'top', align: 'end', labels: { boxWidth: 12, boxHeight: 2 } },
          tooltip: {
            callbacks: {
              title: (items) => (items.length ? clock(items[0].parsed.x) : ''),
              label: (item) => (item.dataset.key === 'speed' ? `Velocidade: ${nf(item.parsed.y)} km/h` : `Rotação: ${nf(item.parsed.y)} rpm`),
              footer: (items) => {
                const p = items.length ? points[items[0].dataIndex] : null;
                return p && Number.isFinite(p.kmpl) ? `Consumo: ${nf(p.kmpl, 1)} km/l` : '';
              },
            },
          },
        },
        scales: {
          x: {
            type: 'linear',
            bounds: 'data',
            grid: { display: false },
            ticks: { maxTicksLimit: 6, maxRotation: 0, callback: (v) => new Date(v).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) },
          },
          y: { beginAtZero: true, ticks: { maxTicksLimit: 4, callback: (v) => nf(v) } },
          y2: { position: 'right', beginAtZero: true, grid: { display: false }, ticks: { maxTicksLimit: 4, callback: (v) => nf(v) } },
        },
      },
    });
    profileCanvas.addEventListener('mouseleave', () => { if (cursorFrom === 'chart') hideCursor(); });
  }

  document.addEventListener('app-theme', () => {
    if (!profileChart) return;
    profileChart.data.datasets.forEach((set, i) => {
      const color = seriesColor(i === 0 ? 2 : 1);
      set.borderColor = color;
      set.backgroundColor = color;
    });
    profileChart.update('none');
  });

  /** Índice da posição mais perto de um ponto da tela (até 30 px), ou -1. */
  function nearestPoint(at) {
    let best = -1;
    let bestD = 30 * 30;
    for (let i = 0; i < points.length; i += 1) {
      const q = map.project([points[i].lon, points[i].lat]);
      const d = (q.x - at.x) ** 2 + (q.y - at.y) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  function showCursor(i, from) {
    const p = points[i];
    if (!p || !map) return;
    cursorFrom = from;
    if (!cursor) {
      const el = document.createElement('div');
      el.className = 'route-cursor-mark';
      cursor = new Marker({ element: el }).setLngLat([p.lon, p.lat]).addTo(map);
    } else {
      cursor.setLngLat([p.lon, p.lat]);
    }
    if (cursorText) {
      const parts = [clock(new Date(p.t).getTime()), `${nf(p.speed)} km/h`];
      if (Number.isFinite(p.rpm)) parts.push(`${nf(p.rpm)} rpm`);
      if (Number.isFinite(p.kmpl)) parts.push(`${nf(p.kmpl, 1)} km/l`);
      cursorText.textContent = parts.join(' · ');
    }
    if (from === 'map' && profileChart && !profile.hidden) {
      const active = profileChart.data.datasets.map((_set, d) => ({ datasetIndex: d, index: i }));
      const el = profileChart.getDatasetMeta(0).data[i];
      profileChart.setActiveElements(active);
      profileChart.tooltip.setActiveElements(active, el ? { x: el.x, y: el.y } : { x: 0, y: 0 });
      profileChart.update('none');
    }
  }

  function hideCursor() {
    if (cursor) cursor.remove();
    cursor = null;
    if (cursorText) cursorText.textContent = CURSOR_HINT;
    if (cursorFrom === 'map' && profileChart) {
      profileChart.setActiveElements([]);
      profileChart.tooltip.setActiveElements([], { x: 0, y: 0 });
      profileChart.update('none');
    }
    cursorFrom = null;
  }

  /* ---------------------------------------------------------------- Ao vivo */
  /** Ao vivo só no período até agora; uma viagem escolhida é histórico. */
  const isLive = () => !fixedTrip && !pickedTrip();

  function carElement() {
    const el = document.createElement('div');
    el.className = 'route-car';
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 34 34');
    svg.setAttribute('aria-hidden', 'true');
    const halo = document.createElementNS(SVG, 'circle');
    halo.setAttribute('class', 'car-halo');
    halo.setAttribute('cx', '17'); halo.setAttribute('cy', '17'); halo.setAttribute('r', '17');
    const body = document.createElementNS(SVG, 'circle');
    body.setAttribute('class', 'car-body');
    body.setAttribute('cx', '17'); body.setAttribute('cy', '17'); body.setAttribute('r', '10');
    const arrow = document.createElementNS(SVG, 'path');
    arrow.setAttribute('class', 'car-arrow');
    arrow.setAttribute('d', 'M17 8.5 23.5 24 17 20.6 10.5 24z');
    svg.append(halo, body, arrow);
    el.append(svg);
    return el;
  }

  function removeCar() {
    if (car) car.remove();
    car = null;
    carAt = null;
    liveBadge.hidden = true;
    followButton.hidden = true;
  }

  /** Direção de a para b, em graus a partir do norte. */
  function bearingOf(a, b) {
    const rad = Math.PI / 180;
    const y = Math.sin((b.lon - a.lon) * rad) * Math.cos(b.lat * rad);
    const x = Math.cos(a.lat * rad) * Math.sin(b.lat * rad) - Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos((b.lon - a.lon) * rad);
    return (Math.atan2(y, x) / rad + 360) % 360;
  }
  /** Distância aproximada em metros (suficiente para trechos de segundos). */
  function metersBetween(a, b) {
    const rad = Math.PI / 180;
    const dx = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
    const dy = (b.lat - a.lat) * rad;
    return Math.hypot(dx, dy) * 6371000;
  }

  /** Põe (ou desliza) o carro até p. O deslize dura o intervalo entre leituras, para não parar e pular. */
  let glide = 0;
  function placeCar(p, animate) {
    if (!map || !p) return;
    if (!car) {
      car = new Marker({ element: carElement(), rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat([p.lon, p.lat]).addTo(map);
      carAt = { lat: p.lat, lon: p.lon };
      followButton.hidden = false;
      draw();
    }
    if (carAt && metersBetween(carAt, p) > 3) bearing = bearingOf(carAt, p);
    car.setRotation(bearing);
    const from = { ...carAt };
    const to = { lat: p.lat, lon: p.lon };
    carAt = to;
    cancelAnimationFrame(glide);
    const ms = animate ? 900 : 0;
    // A câmera só segue com leitura ao vivo chegando; ao abrir, mostra o trajeto inteiro.
    if (follow && animate) map.easeTo({ center: [to.lon, to.lat], zoom: Math.max(map.getZoom(), 15), duration: ms, essential: false });
    if (!ms) { car.setLngLat([to.lon, to.lat]); return; }
    const t0 = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - t0) / ms);
      car.setLngLat([from.lon + (to.lon - from.lon) * k, from.lat + (to.lat - from.lat) * k]);
      if (k < 1) glide = requestAnimationFrame(step);
    };
    glide = requestAnimationFrame(step);
  }

  function setFollow(on) {
    follow = on;
    followButton.setAttribute('aria-pressed', String(on));
    if (on && carAt && map) map.easeTo({ center: [carAt.lon, carAt.lat], zoom: Math.max(map.getZoom(), 15), duration: 600 });
  }
  followButton.addEventListener('click', () => setFollow(!follow));

  snapButton.setAttribute('aria-pressed', String(snapOn));
  snapButton.addEventListener('click', () => {
    snapOn = !snapOn;
    snapButton.setAttribute('aria-pressed', String(snapOn));
    try { localStorage.setItem(SNAP_KEY, snapOn ? '1' : '0'); } catch { /* vale só nesta página */ }
    load(true);
  });

  /** Selo: "Ao vivo · 14:32:05" ou, sem leitura há mais de 15 s, "Sem sinal desde 14:32". */
  function liveTick() {
    if (car) car.getElement().classList.toggle('stale', !liveLastAt || Date.now() - liveLastAt > LIVE_STALE_MS);
    if (!isLive() || !liveLastAt) { liveBadge.hidden = true; return; }
    liveBadge.hidden = false;
    const stale = Date.now() - liveLastAt > LIVE_STALE_MS;
    const at = new Date(liveLastAt);
    liveBadge.dataset.state = stale ? 'stale' : 'live';
    liveText.textContent = stale
      ? `Sem sinal desde ${at.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
      : `Ao vivo · ${at.toLocaleTimeString('pt-BR')}`;
  }
  setInterval(liveTick, 1000);

  document.addEventListener('live-sample', async (event) => {
    const sample = event.detail;
    const gps = sample && sample.gps;
    // Posição escondida pela zona de privacidade: o próximo ponto começa outro traço
    if (sample && sample.gpsHidden) liveBreak = true;
    if (!gps || !Number.isFinite(gps.lat) || !Number.isFinite(gps.lon) || !started || !isLive()) return;
    const at = new Date(sample.ts).getTime();
    const p = {
      t: sample.ts, lat: gps.lat, lon: gps.lon, speed: sample.metrics?.speed ?? gps.speedKmh ?? null,
      rpm: sample.metrics?.rpm ?? null, kmpl: sample.metrics?.['derived.instantKmPerL'] ?? null,
      coolant: sample.metrics?.coolant_temp ?? null,
      ...(liveBreak ? { breakBefore: true } : {}),
    };
    const prev = points[points.length - 1];
    if (prev && at <= new Date(prev.t).getTime()) return;
    liveBreak = false;
    // Sinal voltou depois de um buraco: as posições gravadas no meio chegam pelos lotes do app
    // em alguns segundos; recarrega o trecho sem mexer na câmera.
    if (liveLastAt && at - liveLastAt > LIVE_STALE_MS) {
      clearTimeout(refillTimer);
      refillTimer = setTimeout(() => load(true), 8000);
    }
    liveLastAt = at;
    if (!points.length) {
      points = [p];
      points.gapMs = 60000;
      say(hasMap ? '' : 'O mapa de ruas ainda não foi instalado neste servidor. O traçado aparece sem as ruas.');
      box.hidden = false;
      await ensureMap();
      map.resize();
    } else {
      points.push(p);
    }
    summary.textContent = '';
    draw();
    drawProfile();
    placeCar(p, true);
    // A ponta ao vivo chega bruta; de tempos em tempos o trecho é encaixado de novo nas ruas.
    if (snapOn && snapButton.hidden === false && !resnapTimer) {
      resnapTimer = setTimeout(() => { resnapTimer = null; load(true); }, RESNAP_MS);
    }
    liveTick();
  });

  if (pick) {
    pick.addEventListener('change', () => {
      if (PERIODS.includes(pick.value)) {
        minutes = Number(pick.value);
        // O mesmo período no Histórico e no endereço (a barra do Histórico tem as três opções)
        const chartRange = document.getElementById('chart-range');
        if (chartRange && window.periodo) window.periodo.definir(chartRange, pick.value);
      }
      load();
    });
    // Período trocado no Histórico: o Percurso acompanha, se estiver num período (uma viagem escolhida fica)
    document.addEventListener('periodo', (event) => {
      const v = String(event.detail?.valor ?? '');
      if (event.target?.id !== 'chart-range' || !PERIODS.includes(v) || pickedTrip() || Number(v) === minutes) return;
      minutes = Number(v);
      pick.value = v;
      if (started) load();
    });
  }
  if (colorSelect) {
    colorSelect.value = colorMode;
    drawLegend();
    colorSelect.addEventListener('change', () => {
      colorMode = COLOR_SCALES[colorSelect.value] ? colorSelect.value : 'speed';
      try { localStorage.setItem(COLOR_KEY, colorMode); } catch { /* sem armazenamento */ }
      drawLegend();
      if (map && points.length) draw();
    });
  }

  // Na aba Percurso o mapa só existe de verdade quando ela aparece: antes disso não tem tamanho.
  const tab = document.querySelector('[data-bs-target="#pane-route"]');
  let started = false;
  const start = () => {
    if (!started) {
      started = true;
      load();
    } else if (map) {
      map.resize();
      if (lastBounds) map.fitBounds(lastBounds, { padding: 40, maxZoom: 16, animate: false });
    }
  };
  if (tab) tab.addEventListener('shown.bs.tab', start);
  // "Ver no mapa" na aba Viagens: abre o Percurso já na viagem escolhida.
  document.addEventListener('click', (event) => {
    const b = event.target.closest('[data-show-trip]');
    if (!b) return;
    pendingTrip = b.dataset.showTrip;
    if (window.showTab) window.showTab('percurso');
    selectPendingTrip();
  });
  if (!tab || card.offsetParent !== null) start();
}
