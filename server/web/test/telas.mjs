/*
 * Teste de tela: abre as páginas do painel e a tela do app num Chrome sem janela e falha com erro de
 * JavaScript, erro no console ou página em branco. Pega o que os testes do servidor não veem (eles só
 * conferem o HTML), como o modelo 3D que deixou de abrir na v0.9.67.
 *
 * Sem dependência nova: fala com o Chrome pelo protocolo de depuração, com o WebSocket do próprio Node.
 * Uso, em server/web: TEST_DATABASE_URL=... node test/telas.mjs   (CHROME_BIN escolhe o navegador;
 * TELAS_FILTRO=placa roda só as telas com "placa" no nome)
 * As capturas ficam em test/telas-capturas/ (o CI guarda como artefato).
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { KEY, adminToken, internal, pairDevice, send, startApi, userToken } from '../../api/test/helpers.js';
import { rollupTrips } from '../../api/src/trips.js';
import { BACKUP_KEY, falsoBackup } from './backup-falso.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SAIDA = join(HERE, 'telas-capturas');
const APP_WEB = join(HERE, '../../../app/src/main/assets/web/index.html');
const CHROME = process.env.CHROME_BIN || 'google-chrome';
const EXEMPLO_DBC = join(HERE, '../../../docs/exemplos/carro-exemplo.dbc');
const LOOKS = ['minimal', 'capsule', 'hud', 'sport', 'classic', 'horizon'];
const ABAS_APP = ['panel', 'fuel', 'summary', 'history', 'settings', 'sensors'];

/* ------------------------------------------------------------------ Chrome pelo protocolo de depuração */
async function abrirChrome() {
  const perfil = mkdtempSync(join(tmpdir(), 'obd-telas-'));
  const chrome = spawn(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu-sandbox', '--no-first-run', '--hide-scrollbars',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-file-access-from-files',
    '--remote-debugging-port=0', `--user-data-dir=${perfil}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const ws = await new Promise((resolve, reject) => {
    let texto = '';
    const prazo = setTimeout(() => reject(new Error('o Chrome não abriu')), 20000);
    chrome.stderr.on('data', (pedaco) => {
      texto += pedaco;
      const achou = texto.match(/DevTools listening on (ws:\/\/\S+)/);
      if (achou) { clearTimeout(prazo); resolve(achou[1]); }
    });
    chrome.on('exit', () => reject(new Error(`o Chrome fechou: ${texto.slice(-300)}`)));
  });
  const fechar = async () => {
    const saiu = new Promise((resolve) => { chrome.once('exit', resolve); });
    chrome.kill();
    await saiu;
    try { rmSync(perfil, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* pasta temporária: o sistema limpa depois */ }
  };
  return { porta: new URL(ws).port, fechar };
}

/** Uma aba nova, com envio de comandos e coleta de erros. */
async function novaAba(porta) {
  const alvo = await (await fetch(`http://127.0.0.1:${porta}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(alvo.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const pendentes = new Map();
  const ouvintes = new Map();
  const erros = [];
  ws.onmessage = (evento) => {
    const msg = JSON.parse(evento.data);
    if (msg.id && pendentes.has(msg.id)) {
      const { resolve, reject } = pendentes.get(msg.id);
      pendentes.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
      return;
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      erros.push(`exceção: ${d.exception?.description?.split('\n')[0] ?? d.text} (${d.url ?? ''}:${d.lineNumber ?? ''})`);
    }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      erros.push(`console: ${msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
    }
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      erros.push(`log: ${msg.params.entry.text} ${msg.params.entry.url ?? ''}`);
    }
    (ouvintes.get(msg.method) ?? []).forEach((fn) => fn(msg.params));
  };
  const cmd = (method, params = {}) => new Promise((resolve, reject) => {
    id += 1;
    pendentes.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const uma = (method) => new Promise((resolve) => {
    const lista = ouvintes.get(method) ?? [];
    const fn = (p) => { ouvintes.set(method, lista.filter((x) => x !== fn)); resolve(p); };
    lista.push(fn);
    ouvintes.set(method, lista);
  });
  await cmd('Page.enable');
  await cmd('Runtime.enable');
  await cmd('Log.enable');
  await cmd('Network.enable');
  return {
    erros,
    cmd,
    async ir(url, { largura = 1280, altura = 900, escuro = false, cookie, impressa = false } = {}) {
      await cmd('Emulation.setDeviceMetricsOverride', { width: largura, height: altura, deviceScaleFactor: 1, mobile: largura < 600 });
      await cmd('Emulation.setEmulatedMedia', { media: impressa ? 'print' : '', features: [{ name: 'prefers-color-scheme', value: escuro ? 'dark' : 'light' }] });
      await cmd('Network.clearBrowserCookies');
      if (cookie) await cmd('Network.setCookie', { url, ...cookie });
      // Mudar só o "#" do endereço não recarrega a página: aí o evento é outro
      const carregou = Promise.race([uma('Page.loadEventFired'), uma('Page.navigatedWithinDocument')]);
      await cmd('Page.navigate', { url });
      await carregou;
      await esperar(800);
    },
    async avaliar(expressao) {
      const r = await cmd('Runtime.evaluate', { expression: expressao, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(`${expressao}: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
      return r.result.value;
    },
    async capturar(nome) {
      const { data } = await cmd('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(SAIDA, `${nome}.png`), Buffer.from(data, 'base64'));
    },
    fechar: () => ws.close(),
  };
}

const esperar = (ms) => new Promise((r) => { setTimeout(r, ms); });

/* ------------------------------------------------------------------ Servidor de teste com dados */
async function subirPainel() {
  const backup = falsoBackup();
  await new Promise((r) => backup.server.listen(0, '127.0.0.1', r));
  const api = await startApi({ BACKUP_URL: `http://127.0.0.1:${backup.server.address().port}`, BACKUP_API_KEY: BACKUP_KEY });
  const apiUrl = await api.app.listen({ port: 0, host: '127.0.0.1' });
  const mapas = mkdtempSync(join(tmpdir(), 'obd-telas-mapa-'));
  const web = await buildApp({
    logger: false,
    config: loadConfig({ APP_URL: 'http://127.0.0.1', ALLOW_INSECURE_COOKIE: 'true', INTERNAL_API_KEY: KEY, FORM_SECRET: 'segredo-dos-formularios-de-teste-com-32+', API_URL: apiUrl, RATE_LIMIT_FACTOR: '1000', MAP_DATA_DIR: mapas }),
    pwned: async () => false,
  });
  const webUrl = await web.listen({ port: 0, host: '127.0.0.1' });
  const admin = await adminToken(api.app);
  const dono = await userToken(api.app, admin, 'donotelas');
  const dev = await pairDevice(api.app, dono, '7a1d2c3b-4a59-4e6f-8a7b-0c1d2e3f4a5c');
  // Uma viagem curta com GPS, para o percurso, o gráfico do trajeto e os mostradores terem dados
  const agora = Date.now();
  const amostras = Array.from({ length: 40 }, (_, i) => ({
    seq: i + 1, ts: agora - (45 - i) * 5000, tripId: 1,
    metrics: {
      rpm: 900 + i * 50, speed: 10 + i, coolant_temp: 88, battery_volts: 14.1, 'derived.instantKmPerL': 12,
      // Direção da viagem: um evento, uma corrida medida e a nota (página da viagem e quadro Desempenho)
      ...(i === 10 ? { 'event.type': 1, 'event.g': 0.46, 'event.kmh': 20 } : {}),
      ...(i === 20 ? { 'event.type': 3, 'event.g': 0.41, 'event.kmh': 30 } : {}),
      ...(i === 25 ? { 'perf.0-100': 15.2, 'perf.100-0': 3.6, 'perf.100-0.m': 46 } : {}),
      // Monitores de prontidão (0101): componentes e catalisador em teste
      ...(i === 30 ? { readiness_b: 5 | 0x40, readiness_c: 97, readiness_d: 1 } : {}),
      ...(i === 39 ? { 'drive.score': 78, 'drive.rpa': 0.19, 'drive.p.rpa': 9.4, 'drive.events': 2, 'drive.p.events': 10, 'drive.idlePct': 18, 'drive.p.idle': 0.9 } : {}),
    },
    gps: { lat: -10 - i / 2000, lon: -20 - i / 2000, speedKmh: 10 + i, accuracyM: 5 },
  }));
  await send(api.app, dev.deviceToken, amostras);
  // Manutenção com o item do óleo (vida pelo uso, óleo fora do manual) e outro serviço; a viagem resumida em trips
  await rollupTrips(api.pool, 3);
  await api.app.inject({
    method: 'POST', url: '/api/v1/maintenance', headers: { authorization: `Bearer ${dev.deviceToken}` },
    payload: {
      items: [
        { id: 1, name: 'Troca de óleo e filtro de óleo', intervalKm: 10000, intervalMonths: 12, wear: 'engine_oil', oilViscosity: '5W-30', oilApiMin: 'SL' },
        { id: 2, name: 'Velas de ignição', intervalKm: 30000, intervalMonths: null },
      ],
      records: [
        { id: 10, itemId: 1, ts: agora - 86_400_000, odometerKm: 50000, cost: 180, oilViscosity: '20W-50', oilBase: 'mineral', oilApi: 'SJ' },
        { id: 11, itemId: 2, ts: agora - 86_400_000, odometerKm: 50000, cost: 90 },
      ],
    },
  });
  // Abastecimentos (valores genéricos) para o comparativo de combustíveis: dois tanques de aditivada e dois de etanol
  const dia = 86_400_000;
  const abastecer = (id, dias, odometerKm, liters, preco, fuelType) => ({
    id, ts: agora - dias * dia, odometerKm, liters, totalPrice: Math.round(liters * preco * 100) / 100, pricePerLiter: preco,
    fuelType, ethanolPct: null, fullTank: true,
  });
  await api.app.inject({
    method: 'POST', url: '/api/v1/fuel-ups', headers: { authorization: `Bearer ${dev.deviceToken}` },
    payload: {
      items: [
        abastecer(1, 60, 48000, 40, 6.2, 'gasoline_premium'), abastecer(2, 48, 48400, 40, 6.2, 'gasoline_premium'),
        abastecer(3, 36, 48780, 40, 6.3, 'gasoline_premium'), abastecer(4, 24, 49160, 40, 4.1, 'ethanol'),
        abastecer(5, 12, 49450, 40, 4.2, 'ethanol'), abastecer(6, 2, 49740, 40, 4.2, 'ethanol'),
      ],
    },
  });
  // Pneus (TPMS): retrato ao vivo do app e 10 dias de resumo, com o traseiro esquerdo perdendo ar devagar
  const roda = (pos, kpa, extra = {}) => ({ pos, kpa, tempC: 24, battV: 2.9, battPct: null, ageMs: 4000, alarm: false, leak: false, lossKpaDay: null, spark: [], ...extra });
  await api.app.inject({
    method: 'POST', url: '/api/v1/live', headers: { authorization: `Bearer ${dev.deviceToken}` },
    payload: { ts: agora, metrics: { rpm: 850 }, tires: { unit: 'psi', targetKpa: { front: 206.8, rear: 206.8 }, wheels: [roda('FL', 210), roda('FR', 208), roda('RL', 188, { leak: true, lossKpaDay: 2.1, lowDays: 4 }), roda('RR', 207, { battV: 2.3, tempC: 38 })] } },
  });
  for (let d = 1; d <= 10; d++) {
    for (const [pos, base, perde] of [['FL', 207, 0.1], ['FR', 206, 0.1], ['RL', 207, 2.1], ['RR', 205, 0.2]]) {
      const min = base - perde * (10 - d);
      await api.pool.query(
        `INSERT INTO tire_days (device_id, day, pos, min_kpa, max_kpa, max_temp_c)
         VALUES ($1, (now() AT TIME ZONE 'America/Sao_Paulo')::date - $2::int, $3, $4, $5, 30)`,
        [dev.id, 10 - d + 1, pos, min, min + 12]);
    }
  }
  // Link da oficina (o dono acabou de entrar, então a confirmação de senha vale)
  const link = await internal(api.app, 'POST', `/internal/devices/${dev.id}/shares`, { token: dono, body: { days: 3, label: 'Oficina' } });
  // Um backup em andamento, para a página Backup mostrar o cartão das etapas
  const ha = (s) => new Date(Date.now() - s * 1000).toISOString();
  backup.estado.trabalho = {
    tipo: 'backup', quem: 'agenda', inicio: ha(95), agora: ha(0), fase: 'copiando o banco', faseEm: ha(80), etapa: 0, detalhe: null,
    etapas: [
      { rotulo: 'Copiar e cifrar o banco', estado: 'atual', inicio: ha(80) }, { rotulo: 'Cifrar os papéis do banco e o .env', estado: 'pendente' },
      { rotulo: 'Guardar aqui e apagar os antigos', estado: 'pendente' }, { rotulo: 'Enviar ao cofre', estado: 'pendente' },
      { rotulo: 'Conferir o envio', estado: 'pendente' }, { rotulo: 'Conferir a trava do cofre', estado: 'pendente' },
    ],
    bytes: 21500000, bytesEm: ha(2), estimativa: 33000000, cancelavel: true, cancelado: null,
  };
  return {
    webUrl, dev, admin, dono, linkOficina: link.json().token,
    fechar: async () => { await web.close(); await api.app.close(); await api.pool.end(); backup.server.close(); rmSync(mapas, { recursive: true, force: true }); },
  };
}

/* ------------------------------------------------------------------ Roteiro */
mkdirSync(SAIDA, { recursive: true });
const falhas = [];
const painel = await subirPainel();
const chrome = await abrirChrome();
const aba = await novaAba(chrome.porta);

// TELAS_FILTRO (expressão regular) roda só as telas cujo nome bate, para conferir uma mudança rápido.
const FILTRO = process.env.TELAS_FILTRO ? new RegExp(process.env.TELAS_FILTRO) : null;

async function conferir(nome, fn) {
  if (FILTRO && !FILTRO.test(nome)) return;
  aba.erros.length = 0;
  try {
    await fn();
    const texto = await aba.avaliar('document.body ? document.body.innerText.trim().length : 0');
    if (texto < 20) throw new Error('página em branco');
  } catch (erro) {
    aba.erros.push(`falhou: ${erro.message}`);
  }
  await aba.capturar(nome).catch(() => {});
  // Sem mapa base no teste, o painel não pede o arquivo; o ícone da aba pode faltar em file://
  const reais = aba.erros.filter((e) => !/favicon/.test(e));
  if (reais.length) falhas.push(`${nome}:\n  ${reais.join('\n  ')}`);
  console.log(`${reais.length ? 'FALHOU' : 'ok    '} ${nome}`);
}

const sessao = (token) => ({ cookie: { name: 'obd_session', value: token, path: '/' } });
const u = (caminho) => `${painel.webUrl}${caminho}`;

for (const escuro of [false, true]) {
  const tema = escuro ? 'escuro' : 'claro';
  // Área pública
  for (const [nome, caminho] of [['login', '/login'], ['projeto', '/projeto'], ['sobre', '/sobre'], ['notas', '/projeto/notas'], ['veiculos', '/projeto/veiculos'], ['veiculo-carro', '/projeto/veiculos/fiat-uno-vivace-2012'], ['veiculo-notas', '/projeto/veiculos/fiat-uno-vivace-2012#notas'], ['veiculo-ligacao', '/projeto/veiculos/fiat-uno-vivace-2012#ligacao']]) {
    await conferir(`${tema}-${nome}`, () => aba.ir(u(caminho), { escuro }));
  }
  // Perfis e importação de DBC nas quatro larguras: nada rola para o lado e os cards da mesma linha terminam juntos.
  // Na de DBC, o exemplo fictício entra pelo campo de arquivo e dois sinais são escolhidos.
  const ALINHADOS = `(() => {
    const linhas = {};
    for (const c of document.querySelectorAll('.row > .col > .card')) {
      const r = c.getBoundingClientRect();
      (linhas[Math.round(r.top)] ??= []).push(Math.round(r.bottom));
    }
    return JSON.stringify({ rola: document.documentElement.scrollWidth > innerWidth, linhas: Object.values(linhas) });
  })()`;
  const confereLinhas = (r) => {
    if (r.rola) throw new Error('a página rola para o lado');
    for (const l of r.linhas) if (Math.max(...l) - Math.min(...l) > 2) throw new Error(`cards desalinhados: ${JSON.stringify(r.linhas)}`);
  };
  for (const largura of [390, 840, 1280, 1920]) {
    await conferir(`${tema}-perfis-${largura}`, async () => {
      await aba.ir(u('/projeto/perfis'), { escuro, largura });
      confereLinhas(JSON.parse(await aba.avaliar(ALINHADOS)));
    });
    await conferir(`${tema}-perfis-dbc-${largura}`, async () => {
      await aba.ir(u('/projeto/perfis/dbc'), { escuro, largura });
      const { root } = await aba.cmd('DOM.getDocument');
      const { nodeId } = await aba.cmd('DOM.querySelector', { nodeId: root.nodeId, selector: '#dbc-arquivo' });
      await aba.cmd('DOM.setFileInputFiles', { nodeId, files: [EXEMPLO_DBC] });
      await esperar(1000);
      const r = JSON.parse(await aba.avaliar(`(() => {
        const cbs = [...document.querySelectorAll('#dbc-corpo input[type=checkbox]')];
        cbs.filter((c) => !c.disabled).slice(0, 2).forEach((c) => c.click());
        return JSON.stringify({ n: cbs.length, fora: cbs.filter((c) => c.disabled).length,
          sit: document.getElementById('dbc-situacao').textContent, baixar: document.getElementById('dbc-baixar').disabled });
      })()`));
      if (r.n !== 10 || r.fora !== 1) throw new Error(`sinais na tabela: ${r.n}, de fora: ${r.fora}`);
      if (r.baixar || !/^2 sinais no perfil dbc_carro_exemplo/.test(r.sit)) throw new Error(`resultado: ${r.sit}`);
      confereLinhas(JSON.parse(await aba.avaliar(ALINHADOS)));
      await aba.avaliar(`document.getElementById('dbc-sinais').scrollIntoView(), true`);
    });
  }
  // Modelo 3D, nas quatro variações: o aviso de erro não pode aparecer
  for (const [nome, caminho] of [['placa-tja', '/projeto/placa'], ['placa-sn65', '/projeto/placa?versao=sn65'], ['placa-pcb', '/projeto/placa?placa=pcb'], ['placa-pcb-sn65', '/projeto/placa?placa=pcb&versao=sn65']]) {
    await conferir(`${tema}-${nome}`, async () => {
      await aba.ir(u(caminho), { escuro });
      await esperar(1500);
      const ok = await aba.avaliar(`(() => { const a = document.getElementById('aviso'); const c = document.getElementById('cena'); return !!c && c.width > 0 && (!a || a.hidden); })()`);
      if (!ok) throw new Error('o modelo 3D não abriu');
    });
  }
  // Placa ilhada no KiCad: o GLB do projeto KiCad, lido pelo visor próprio (o estado some quando o modelo abre)
  await conferir(`${tema}-placa-kicad`, async () => {
    await aba.ir(u('/projeto/placa?placa=kicad'), { escuro });
    await esperar(3000);
    const ok = await aba.avaliar(`(() => { const e = document.getElementById('estado-kicad'); const a = document.getElementById('aviso-kicad'); const c = document.getElementById('cena-kicad'); return !!c && c.width > 0 && e.hidden && a.hidden; })()`);
    if (!ok) throw new Error('o modelo do KiCad não abriu');
  });
  // Dono da conta
  const dono = sessao(painel.dono);
  for (const [nome, caminho] of [['painel', '/painel'], ['dispositivo', `/dispositivos/${painel.dev.id}`], ['meus-dados', '/meus-dados']]) {
    await conferir(`${tema}-${nome}`, () => aba.ir(u(caminho), { escuro, ...dono }));
  }
  // Menu lateral numa tela baixa: tudo rola junto, por grupos, e só o Sair fica fixo e visível embaixo
  for (const [nome, largura, altura] of [['menu-celular', 390, 600], ['menu-tablet', 840, 600], ['menu-computador', 1280, 600], ['menu-largo', 1920, 640]]) {
    await conferir(`${tema}-${nome}`, async () => {
      await aba.ir(u('/painel'), { escuro, largura, altura, ...dono });
      if (largura < 992) {
        await aba.avaliar(`(() => { const b = [...document.querySelectorAll('[data-sidebar-toggle]')].find((x) => x.offsetParent && !x.closest('#app-sidebar')); if (b) b.click(); return true; })()`);
        await esperar(500);
      }
      const r = await aba.avaliar(`(() => {
        const rolagem = document.querySelector('#app-sidebar .sidebar-scroll');
        const sair = document.querySelector('#app-sidebar .sidebar-logout').getBoundingClientRect();
        const grupos = [...rolagem.querySelectorAll('.sidebar-group')].map((g) => g.textContent.trim());
        return JSON.stringify({
          sairVisivel: sair.height > 0 && sair.bottom <= innerHeight + 1 && sair.top >= 0,
          rola: rolagem.scrollHeight > rolagem.clientHeight,
          temaNaRolagem: !!rolagem.querySelector('[data-theme-toggle]'),
          rodapeSoSair: document.querySelectorAll('#app-sidebar .sidebar-footer a, #app-sidebar .sidebar-footer button').length === 1,
          grupos,
        });
      })()`);
      const v = JSON.parse(r);
      if (!v.sairVisivel) throw new Error('o Sair não ficou visível embaixo');
      if (!v.rola) throw new Error('o menu não rola numa tela baixa');
      if (!v.temaNaRolagem || !v.rodapeSoSair) throw new Error('o rodapé do menu tem mais que o Sair');
      if (!['Monitoramento', 'Projeto', 'Conta'].every((g) => v.grupos.includes(g))) throw new Error(`grupos do menu: ${v.grupos.join(', ')}`);
    });
  }
  // Avisos por local e horário (Meus Dados): o card cabe sem rolar para o lado
  for (const [nome, largura] of [['areas-aviso-celular', 390], ['areas-aviso-tablet', 840], ['areas-aviso-computador', 1280], ['areas-aviso-largo', 1920]]) {
    await conferir(`${tema}-${nome}`, async () => {
      await aba.ir(u('/meus-dados'), { escuro, largura, altura: 900, ...dono });
      const r = await aba.avaliar(`(() => {
        const card = document.getElementById('areas-aviso');
        if (!card) return JSON.stringify({ falta: true });
        card.scrollIntoView({ block: 'start' });
        return JSON.stringify({ rola: document.documentElement.scrollWidth > innerWidth, horario: !!card.querySelector('input[type=time]') });
      })()`);
      await esperar(200);
      const v = JSON.parse(r);
      if (v.falta) throw new Error('sem o card Avisos por local e horário');
      if (v.rola || !v.horario) throw new Error(`card das áreas: ${r}`);
    });
  }
  // Aba Falhas com os monitores de prontidão: a etiqueta e os monitores cabem sem rolar para o lado
  for (const [nome, largura] of [['falhas-celular', 390], ['falhas-tablet', 840], ['falhas-computador', 1280], ['falhas-largo', 1920]]) {
    await conferir(`${tema}-${nome}`, async () => {
      await aba.ir(u(`/dispositivos/${painel.dev.id}#falhas`), { escuro, largura, altura: 900, ...dono });
      await esperar(300);
      const r = await aba.avaliar(`(() => {
        const sec = document.querySelector('[aria-labelledby="readiness-title"]');
        if (!sec) return JSON.stringify({ falta: true });
        const caixa = sec.getBoundingClientRect();
        const fora = [...sec.querySelectorAll('.badge')].some((b) => b.getBoundingClientRect().right > caixa.right + 1);
        return JSON.stringify({ fora, rola: document.documentElement.scrollWidth > innerWidth, etiqueta: sec.querySelector('h2 + .badge, .badge')?.textContent.trim(), monitores: sec.querySelectorAll('li').length });
      })()`);
      const v = JSON.parse(r);
      if (v.falta) throw new Error('sem a seção dos monitores de prontidão');
      if (v.fora || v.rola) throw new Error(`monitores saindo da caixa: ${r}`);
      if (v.etiqueta !== '2 em teste' || v.monitores !== 5) throw new Error(`monitores: ${r}`);
    });
  }
  // Aba Manutenção: a vida do óleo (barra com a largura do %), o óleo colocado e o aviso (à vista no item); nada rola para o lado
  for (const [nome, largura] of [['manutencao-celular', 390], ['manutencao-tablet', 840], ['manutencao-computador', 1280], ['manutencao-largo', 1920]]) {
    await conferir(`${tema}-${nome}`, async () => {
      await aba.ir(u(`/dispositivos/${painel.dev.id}#manutencao`), { escuro, largura, altura: 900, ...dono });
      await esperar(300);
      const r = await aba.avaliar(`(() => {
        const oil = document.querySelector('#pane-maint .maint-oil');
        if (!oil) return JSON.stringify({ falta: true });
        // O óleo fica no "Detalhes" recolhido do item (proposta 19): abre antes de medir
        const det = oil.closest('details'); if (det) det.open = true;
        oil.scrollIntoView({ block: 'center' });
        const bar = oil.querySelector('[data-oil-pct]');
        const caixa = oil.getBoundingClientRect();
        const fora = [...oil.querySelectorAll('*')].some((e) => e.getBoundingClientRect().right > caixa.right + 1);
        return JSON.stringify({
          fora, rola: document.documentElement.scrollWidth > innerWidth, largura: bar ? bar.style.width : null, pct: bar?.dataset.oilPct,
          aviso: /O manual pede 5W-30 API SL ou superior/.test((oil.closest('.maint-item') || oil).innerText), oleo: /Mineral/.test(oil.innerText) && /Classificação API/.test(oil.innerText),
        });
      })()`);
      await esperar(200);
      const v = JSON.parse(r);
      if (v.falta) throw new Error('sem a vida do óleo na aba Manutenção');
      if (v.fora || v.rola) throw new Error(`vida do óleo saindo da caixa: ${r}`);
      if (!v.largura || v.largura !== `${v.pct}%` || !v.aviso || !v.oleo) throw new Error(`vida do óleo: ${r}`);
    });
  }
  // Aba Pneus: os quatro cards da mesma linha terminam juntos, o gráfico tem tamanho e nada rola para o lado
  for (const [nome, largura] of [['pneus-celular', 390], ['pneus-tablet', 840], ['pneus-computador', 1280], ['pneus-largo', 1920]]) {
    await conferir(`${tema}-${nome}`, async () => {
      await aba.ir(u(`/dispositivos/${painel.dev.id}#pneus`), { escuro, largura, altura: 1000, ...dono });
      await esperar(400);
      const r = await aba.avaliar(`(() => {
        const cards = [...document.querySelectorAll('#pane-tires .tire-card')];
        if (!cards.length) return JSON.stringify({ falta: true });
        const linhas = {};
        cards.forEach((c) => { const b = c.getBoundingClientRect(); (linhas[Math.round(b.top)] ||= []).push(Math.round(b.bottom)); });
        const desalinhado = Object.values(linhas).some((l) => Math.max(...l) - Math.min(...l) > 1);
        const canvas = document.getElementById('tc-days');
        return JSON.stringify({ desalinhado, rola: document.documentElement.scrollWidth > innerWidth, cards: cards.length, grafico: canvas ? canvas.height : 0, perdendo: /perdendo/i.test(document.getElementById('pane-tires').innerText) });
      })()`);
      const v = JSON.parse(r);
      if (v.falta) throw new Error('sem a aba Pneus');
      if (v.desalinhado || v.rola || v.cards !== 4 || !v.grafico || !v.perdendo) throw new Error(`aba Pneus: ${r}`);
    });
  }
  for (const [nome, largura, altura] of [['resumo', 1280, 900], ['celular-resumo', 390, 844], ['tablet-resumo', 840, 1000], ['largo-resumo', 1920, 1080]]) {
    await conferir(`${tema}-${nome}`, async () => {
      await aba.ir(u(`/dispositivos/${painel.dev.id}#resumo`), { escuro, largura, altura, ...dono });
      await esperar(800);
      const ok = await aba.avaliar(`document.getElementById('pane-summary').classList.contains('active') && /Comparativo de combustíveis/.test(document.getElementById('pane-summary').innerText)`);
      if (!ok) throw new Error('a aba Resumo não abriu');
    });
    // O comparativo de combustíveis, rolado até ele, com os tanques abertos e o cálculo pelos preços já feito
    await conferir(`${tema}-${nome}-comparativo`, async () => {
      await aba.ir(u(`/dispositivos/${painel.dev.id}#resumo`), { escuro, largura, altura, ...dono });
      await esperar(800);
      const r = await aba.avaliar(`(() => {
        const box = document.getElementById('summary-fuel');
        box.querySelector('details').open = true;
        box.scrollIntoView();
        const lado = box.getBoundingClientRect();
        return JSON.stringify({ linhas: document.getElementById('summary-price-result').children.length, fora: lado.right > innerWidth + 1 || document.documentElement.scrollWidth > innerWidth + 1 });
      })()`);
      const v = JSON.parse(r);
      if (!v.linhas) throw new Error('o comparativo não calculou com os preços');
      if (v.fora) throw new Error(`comparativo saindo da tela: ${r}`);
    });
  }
  await conferir(`${tema}-percurso`, async () => {
    await aba.ir(u(`/dispositivos/${painel.dev.id}#percurso`), { escuro, ...dono });
    await esperar(1500);
    const ok = await aba.avaliar(`!document.getElementById('route-map').hidden && !document.getElementById('route-profile').hidden`);
    if (!ok) throw new Error('mapa ou gráfico do trajeto não apareceu');
  });
  for (const [nome, largura, altura] of [['viagem', 1280, 900], ['celular-viagem', 390, 844], ['tablet-viagem', 840, 1000], ['largo-viagem', 1920, 1080]]) {
    await conferir(`${tema}-${nome}`, async () => {
      await aba.ir(u(`/dispositivos/${painel.dev.id}/viagens/1`), { escuro, largura, altura, ...dono });
      await esperar(1500);
      const ok = await aba.avaliar(`!document.getElementById('route-map').hidden && !document.getElementById('route-profile').hidden`);
      if (!ok) throw new Error('mapa ou gráfico da viagem não apareceu');
      // Eventos de direção no mapa (com a legenda) e a cor do traço trocada pelo seletor
      const eventos = await aba.avaliar(`!document.getElementById('route-events-legend').hidden`);
      if (!eventos) throw new Error('os eventos de direção não apareceram no mapa');
      const legenda = await aba.avaliar(`(() => { const s = document.getElementById('route-color'); s.value = 'rpm'; s.dispatchEvent(new Event('change')); return document.getElementById('route-legend').innerText; })()`);
      if (!/rpm/.test(legenda)) throw new Error('a legenda não acompanhou a cor escolhida');
      await aba.avaliar(`(() => { const s = document.getElementById('route-color'); s.value = 'speed'; s.dispatchEvent(new Event('change')); return true; })()`);
      // Imagem para compartilhar: com o desenho do percurso e nenhuma coordenada
      const card = await aba.avaliar(`(() => { const b = document.querySelector('[data-share-card]'); if (!b || b.hidden) return ''; const d = JSON.parse(b.dataset.shareCard); return JSON.stringify({ partes: (d.thumb || []).length, chaves: Object.keys(d).join(',') }); })()`);
      if (!card) throw new Error('o botão da imagem para compartilhar não apareceu');
      const c = JSON.parse(card);
      if (!c.partes) throw new Error('a imagem para compartilhar ficou sem o desenho do percurso');
      if (/lat|lon|name|vin|plate/i.test(c.chaves)) throw new Error(`a imagem para compartilhar leva dados demais: ${c.chaves}`);
    });
  }
  // Paleta de comandos: Ctrl+K, procura "abast" e Enter abre a aba Abastecimentos
  for (const [nome, largura, altura] of [['paleta', 1280, 900], ['celular-paleta', 390, 844]]) {
    await conferir(`${tema}-${nome}`, async () => {
      await aba.ir(u(`/dispositivos/${painel.dev.id}`), { escuro, largura, altura, ...dono });
      await esperar(400);
      const r = await aba.avaliar(`(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
        const d = document.querySelector('dialog.cmdk');
        if (!d || !d.open) return 'não abriu';
        const i = d.querySelector('.cmdk-input');
        i.value = 'abast'; i.dispatchEvent(new Event('input'));
        const itens = [...d.querySelectorAll('.cmdk-item')].map((x) => x.textContent);
        if (!itens.length || !/Abastecimentos/.test(itens[0])) return 'itens: ' + itens.join('|');
        return 'ok';
      })()`);
      if (r !== 'ok') throw new Error(`paleta: ${r}`);
      await esperar(250);
    });
    await conferir(`${tema}-${nome}-escolha`, async () => {
      await aba.avaliar(`(() => { const i = document.querySelector('dialog.cmdk .cmdk-input'); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true; })()`);
      await esperar(400);
      const aberta = await aba.avaliar(`document.getElementById('pane-fuel').classList.contains('active') && !document.querySelector('dialog.cmdk').open`);
      if (!aberta) throw new Error('a paleta não abriu a aba Abastecimentos');
    });
  }
  // Lista de viagens com a miniatura do percurso de cada uma
  for (const [nome, largura, altura] of [['viagens', 1280, 900], ['celular-viagens', 390, 844]]) {
    await conferir(`${tema}-${nome}`, async () => {
      await aba.ir(u(`/dispositivos/${painel.dev.id}#viagens`), { escuro, largura, altura, ...dono });
      await esperar(600);
      const r = await aba.avaliar(`(() => { const s = document.querySelector('.trip-thumb'); if (!s) return ''; s.scrollIntoView({ block: 'center' }); const q = s.getBoundingClientRect(); return JSON.stringify({ w: Math.round(q.width), linhas: s.querySelectorAll('polyline').length }); })()`);
      if (!r) throw new Error('a lista de viagens ficou sem a miniatura do percurso');
      const v = JSON.parse(r);
      if (!v.w || !v.linhas) throw new Error(`miniatura vazia: ${r}`);
    });
  }
  await conferir(`${tema}-ficha`, () => aba.ir(u(`/dispositivos/${painel.dev.id}/ficha`), { escuro, ...dono }));
  // Como sai no papel: sem o menu e sem os botões
  await conferir(`${tema}-ficha-impressa`, async () => {
    await aba.ir(u(`/dispositivos/${painel.dev.id}/ficha`), { escuro, impressa: true, largura: 794, altura: 1123, ...dono });
    const ok = await aba.avaliar(`getComputedStyle(document.getElementById('app-sidebar')).display === 'none' && getComputedStyle(document.querySelector('.ficha-acoes')).display === 'none'`);
    if (!ok) throw new Error('a versão impressa ainda mostra o menu ou os botões');
  });
  await conferir(`${tema}-usuarios-do-dono`, () => aba.ir(u('/admin'), { escuro, ...dono }));
  // A oficina abre o link sem login: cai no veículo, só leitura e sem o Percurso
  await conferir(`${tema}-oficina-link`, async () => {
    await aba.ir(u(`/oficina/${painel.linkOficina}`), { escuro });
    const ok = await aba.avaliar(`location.pathname.startsWith('/dispositivos/') && !document.getElementById('pane-route') && /Oficina \\(link\\)/.test(document.body.innerText)`);
    if (!ok) throw new Error('o link da oficina não abriu o veículo como deveria');
  });
  // Abas no celular: o que não cabe vai para o "Mais"; nenhuma aba cortada e o menu abre a aba certa
  await conferir(`${tema}-celular-dispositivo`, async () => {
    await aba.ir(u(`/dispositivos/${painel.dev.id}`), { escuro, largura: 390, altura: 844, ...dono });
    const r = await aba.avaliar(`(() => {
      const list = document.querySelector('.device-tabs');
      const lim = list.getBoundingClientRect().right + 1;
      const visiveis = [...list.children].filter((li) => !li.hidden && getComputedStyle(li).display !== 'none');
      const cortada = visiveis.some((li) => li.getBoundingClientRect().right > lim);
      const mais = list.querySelector('[data-tabs-mais]');
      mais.querySelector('[data-bs-toggle="dropdown"]').click();
      const itens = [...mais.querySelectorAll('.dropdown-item')];
      const ultimo = itens[itens.length - 1];
      const nome = ultimo ? ultimo.textContent.trim() : '';
      if (ultimo) ultimo.click();
      return { cortada, maisVisivel: !mais.hidden, itens: itens.length, nome, ativo: document.querySelector('.tab-pane.active')?.id, rotulo: mais.querySelector('[data-tabs-mais-rotulo]').textContent.trim() };
    })()`);
    await esperar(400);
    // Aba de fora aberta (as sub-abas têm painéis .active.show também); Diagnóstico abre na sub-aba Saúde
    const depois = await aba.avaliar(`({ ativo: [...document.querySelector('.device-tabs ~ .tab-content').children].find((p) => p.classList.contains('active') && p.classList.contains('show'))?.id, rotulo: document.querySelector('[data-tabs-mais-rotulo]').textContent.trim(), hash: location.hash })`);
    if (r.cortada || !r.maisVisivel || r.itens < 1) throw new Error(`abas no celular: ${JSON.stringify(r)}`);
    if (depois.rotulo !== r.nome || depois.ativo !== 'pane-g-diag' || depois.hash !== '#saude') throw new Error(`o "Mais" não abriu a aba: ${JSON.stringify({ r, depois })}`);
  });
  for (const look of LOOKS) {
    await conferir(`${tema}-veiculo-${look}`, async () => {
      await aba.ir(u(`/painel-veiculo?dispositivo=${painel.dev.id}`), { escuro, ...dono });
      await aba.avaliar(`window.Dash.setLook('${look}'), true`);
      await esperar(300);
      if (!(await aba.avaliar(`document.getElementById('dash-host').children.length > 0`))) throw new Error('mostradores vazios');
    });
  }
  // Super Admin
  const admin = sessao(painel.admin);
  for (const [nome, caminho] of [['admin', '/admin'], ['admin-mapas', '/admin/mapas']]) {
    await conferir(`${tema}-${nome}`, () => aba.ir(u(caminho), { escuro, ...admin }));
  }
  // Página Backup nas quatro larguras: nada rola para o lado e as colunas terminam juntas
  for (const [nome, largura] of [['backup-celular', 390], ['backup-tablet', 840], ['backup-computador', 1280], ['backup-largo', 1920]]) {
    await conferir(`${tema}-${nome}`, async () => {
      await aba.ir(u('/admin/backup'), { escuro, largura, altura: 900, ...admin });
      const r = JSON.parse(await aba.avaliar(`(() => {
        const cols = [...document.querySelectorAll('.row.g-4 > [class*=col-]')].map((c) => c.getBoundingClientRect());
        return JSON.stringify({ rola: document.documentElement.scrollWidth > innerWidth, cols: cols.map((c) => [Math.round(c.top), Math.round(c.bottom)]) });
      })()`));
      if (r.rola) throw new Error('a página rola para o lado');
      if (largura >= 1200 && r.cols.length === 2 && Math.abs(r.cols[0][1] - r.cols[1][1]) > 2) throw new Error(`colunas desalinhadas: ${JSON.stringify(r.cols)}`);
    });
  }
}

// Tela do app (pré-visualização, sem o Android): cada aba e cada tema dos mostradores, de dia e de noite
const appUrl = pathToFileURL(APP_WEB).href;
// O roteiro de primeiro uso abre sozinho num app novo: nas outras telas ele é fechado, e tem a sua própria
const FECHA_ROTEIRO = `(() => { const d = document.getElementById('welcome-dialog'); if (d && d.open) d.close(); return true; })()`;
for (const escuro of [false, true]) {
  const tema = escuro ? 'escuro' : 'claro';
  await conferir(`app-${tema}-primeiro-uso`, async () => {
    await aba.ir(appUrl, { escuro, largura: 412, altura: 860 });
    await esperar(600);
    if (!(await aba.avaliar(`document.getElementById('welcome-dialog').open`))) throw new Error('o roteiro de primeiro uso não abriu');
    await aba.avaliar(`document.getElementById('welcome-next').click(), document.getElementById('welcome-next').click(), true`);
  });
  for (const tab of ABAS_APP) {
    await conferir(`app-${tema}-${tab}`, async () => {
      await aba.ir(appUrl, { escuro, largura: 412, altura: 860 });
      await aba.avaliar(FECHA_ROTEIRO);
      await aba.avaliar(`document.documentElement.dataset.appTheme = ${escuro ? "''" : "'light'"}, true`);
      await aba.avaliar(`document.querySelector('[data-tab=${tab}]').click(), true`);
      await esperar(300);
    });
  }
  // Resumo → Comparativo de combustíveis, no celular e na tela larga (três colunas), com o cálculo pelos preços
  for (const largura of [412, 840]) {
    await conferir(`app-${tema}-resumo-comparativo-${largura}`, async () => {
      await aba.ir(appUrl, { escuro, largura, altura: 860 });
      await aba.avaliar(FECHA_ROTEIRO);
      await aba.avaliar(`document.documentElement.dataset.appTheme = ${escuro ? "''" : "'light'"}, true`);
      await aba.avaliar(`document.querySelector('[data-tab=summary]').click(), true`);
      await esperar(400);
      const r = await aba.avaliar(`(() => {
        const card = document.getElementById('rs-cmp-basis').closest('.card');
        card.querySelector('details').open = true;
        card.scrollIntoView();
        return JSON.stringify({ linhas: document.getElementById('rs-cmp-result').children.length, tanques: document.getElementById('rs-cmp-tanks').children.length,
          fora: document.documentElement.scrollWidth > innerWidth + 1 });
      })()`);
      const v = JSON.parse(r);
      if (!v.linhas || !v.tanques) throw new Error(`comparativo vazio: ${r}`);
      if (v.fora) throw new Error(`comparativo saindo da tela: ${r}`);
    });
  }
  // Ajustes → Painel e alertas, com o cartão "Ao dirigir" (avisos falados e telas travadas)
  await conferir(`app-${tema}-ajustes-painel`, async () => {
    await aba.ir(appUrl, { escuro, largura: 412, altura: 860 });
    await aba.avaliar(FECHA_ROTEIRO);
    await aba.avaliar(`document.documentElement.dataset.appTheme = ${escuro ? "''" : "'light'"}, true`);
    await aba.avaliar(`document.querySelector('[data-tab=settings]').click(), document.querySelector('.settings-item[data-sub=painel]').click(), true`);
    await esperar(300);
    await aba.avaliar(`document.getElementById('drive-card').scrollIntoView(), true`);
    if (!(await aba.avaliar(`document.getElementById('drive-card').offsetHeight > 0`))) throw new Error('o cartão Ao dirigir não apareceu');
  });
  // Em duas colunas, as colunas terminam na mesma linha (cards alinhados)
  for (const largura of [840, 1280]) {
    await conferir(`app-${tema}-ajustes-painel-${largura}`, async () => {
      await aba.ir(appUrl, { escuro, largura, altura: 900 });
      await aba.avaliar(FECHA_ROTEIRO);
      await aba.avaliar(`document.documentElement.dataset.appTheme = ${escuro ? "''" : "'light'"}, true`);
      await aba.avaliar(`document.querySelector('[data-tab=settings]').click(), document.querySelector('.settings-item[data-sub=painel]').click(), true`);
      await esperar(300);
      const fundos = await aba.avaliar(`[...document.querySelectorAll('#sub-painel .sub-body > .col')].map((c) => Math.round(c.lastElementChild.getBoundingClientRect().bottom))`);
      if (fundos.length === 2 && new Set(fundos).size !== 1) throw new Error(`colunas terminam em ${fundos.join(' e ')}`);
    });
  }
  // Ajustes → Conexões, com o cartão Vínculo com o Android (a ponte simulada tem um vinculado e um sem vínculo)
  for (const largura of [412, 840, 1280]) {
    await conferir(`app-${tema}-conexoes-${largura}`, async () => {
      await aba.ir(appUrl, { escuro, largura, altura: 1100 });
      await aba.avaliar(FECHA_ROTEIRO);
      await aba.avaliar(`document.documentElement.dataset.appTheme = ${escuro ? "''" : "'light'"}, true`);
      await aba.avaliar(`document.querySelector('[data-tab=settings]').click(), document.querySelector('.settings-item[data-sub=conexoes]').click(), true`);
      await esperar(300);
      await aba.avaliar(`document.getElementById('companion-card').scrollIntoView(), true`);
      const linhas = await aba.avaliar(`document.querySelectorAll('#companion-list .companion-row').length`);
      if (linhas !== 2) throw new Error(`o cartão do vínculo mostrou ${linhas} aparelhos`);
      if (await aba.avaliar(`document.documentElement.scrollWidth > innerWidth`)) throw new Error('a tela rola para o lado');
      if (largura > 412) {
        const fundos = await aba.avaliar(`[...document.querySelectorAll('#sub-conexoes .sub-body > .col')].map((c) => Math.round([...c.children].filter((x) => x.offsetHeight > 0).at(-1).getBoundingClientRect().bottom))`);
        if (fundos.length === 2 && new Set(fundos).size !== 1) throw new Error(`colunas terminam em ${fundos.join(' e ')}`);
      }
    });
  }
  // Firmware do ESP32 pelo Bluetooth: a pergunta "Firmware novo…" e o cartão em Ajustes → Conexões → Escuta CAN,
  // com a ponte simulada dizendo que o ESP32 tem a 2.5, aceita atualização e o app traz a 2.6
  const FW_NOVO = `bridge.getSettings = () => JSON.stringify({ ethanolPct: 0, canSignals: 5, canAdapterNames: 'ESP32-CAN' }),
    bridge.getFirmwareStatus = () => JSON.stringify({ noApp: '2.6', noEsp32: '2.5', aceitaOta: true, conhecido: true, podeAtualizar: true,
      oferecer: true, invalida: null, voltouPara: null, voltou: false, emAndamento: false, configurado: true, capturando: false, problema: null }),
    fwAsked = false, true`;
  await conferir(`app-${tema}-firmware-aviso`, async () => {
    await aba.ir(appUrl, { escuro, largura: 412, altura: 860 });
    await aba.avaliar(FECHA_ROTEIRO);
    await aba.avaliar(`document.documentElement.dataset.appTheme = ${escuro ? "''" : "'light'"}, true`);
    await aba.avaliar(FW_NOVO);
    await aba.avaliar('fwMaybeAsk(), true');
    await esperar(200);
    if (!(await aba.avaliar(`document.getElementById('fw-dialog').open`))) throw new Error('a pergunta do firmware novo não abriu');
    const texto = await aba.avaliar(`document.getElementById('fw-dialog-text').textContent`);
    if (!texto.includes('2.5 → 2.6')) throw new Error(`texto da pergunta: ${texto}`);
  });
  // Com o carro andando, a pergunta não aparece
  await conferir(`app-${tema}-firmware-andando`, async () => {
    await aba.ir(appUrl, { escuro, largura: 412, altura: 860 });
    await aba.avaliar(FECHA_ROTEIRO);
    await aba.avaliar(FW_NOVO);
    await aba.avaliar(`window.onTelemetry({ ...lastState, running: true, tripId: 7, readings: { speed: 52 } }), fwMaybeAsk(), true`);
    if (await aba.avaliar(`document.getElementById('fw-dialog').open`)) throw new Error('a pergunta abriu com o carro andando');
    await aba.avaliar(`window.onTelemetry({ ...lastState, running: false, readings: {} }), true`);
  });
  for (const largura of [412, 840, 1280]) {
    await conferir(`app-${tema}-firmware-cartao-${largura}`, async () => {
      await aba.ir(appUrl, { escuro, largura, altura: 900 });
      await aba.avaliar(FECHA_ROTEIRO);
      await aba.avaliar(`document.documentElement.dataset.appTheme = ${escuro ? "''" : "'light'"}, true`);
      await aba.avaliar(FW_NOVO);
      // O mesmo caminho do "Atualizar agora" da pergunta
      await aba.avaliar(`fwMaybeAsk(), document.getElementById('fw-dialog-go').click(), true`);
      await esperar(600);
      const r = await aba.avaliar(`({ altura: document.getElementById('fw-box').offsetHeight, aberta: document.getElementById('fw-dialog').open,
        situacao: document.getElementById('fw-situacao').textContent, botao: document.getElementById('fw-update').textContent.trim(),
        esp: document.getElementById('fw-esp').textContent, app: document.getElementById('fw-app').textContent,
        dica: document.getElementById('fw-msg').textContent })`);
      if (!r.altura || r.aberta || !r.situacao.includes('Versão nova disponível') || r.botao !== 'Atualizar o firmware'
        || r.esp !== '2.5' || r.app !== '2.6' || !r.dica.includes('Segure')) throw new Error(`cartão do firmware: ${JSON.stringify(r)}`);
      const fundos = await aba.avaliar(`[...document.querySelectorAll('#sub-conexoes .sub-body > .col')].map((c) => Math.round(c.lastElementChild.getBoundingClientRect().bottom))`);
      if (largura >= 840 && fundos.length === 2 && new Set(fundos).size !== 1) throw new Error(`colunas terminam em ${fundos.join(' e ')}`);
      await aba.avaliar(`document.getElementById('fw-box').scrollIntoView({ block: 'center' }), true`);
      await esperar(300);
    });
  }
  // Mesma versão no ESP32 e no app: pergunta antes de gravar de novo; "Gravar de novo" manda com overwrite. Com a
  // versão do ESP32 ainda desconhecida, a sessão conecta, vê a mesma e devolve mesmaVersao: a pergunta abre igual.
  const fwMesma = (esp) => `bridge.getSettings = () => JSON.stringify({ ethanolPct: 0, canSignals: 5, canAdapterNames: 'ESP32-CAN' }),
    bridge.getFirmwareStatus = () => JSON.stringify({ noApp: '3.0', noEsp32: ${esp}, aceitaOta: true, conhecido: ${esp !== 'null'}, podeAtualizar: true,
      oferecer: false, invalida: null, voltouPara: null, voltou: false, emAndamento: false, configurado: true, capturando: false, problema: null }),
    window.fwChamadas = [],
    bridge.startFirmwareUpdate = (id, captura, sobrepor) => (window.fwChamadas.push(sobrepor),
      JSON.stringify(sobrepor ? { ok: true, mensagem: 'Firmware 3.0 gravado.' } : { ok: false, mensagem: 'mesma', mesmaVersao: '3.0' })),
    bridge.getFirmwareProgress = () => JSON.stringify({ fase: 'parado', ativo: false, ok: null, mensagem: '' }), true`;
  for (const [nome, esp] of [['conhecida', "'3.0'"], ['desconhecida', 'null']]) {
    await conferir(`app-${tema}-firmware-mesma-${nome}`, async () => {
      await aba.ir(appUrl, { escuro, largura: 412, altura: 860 });
      await aba.avaliar(FECHA_ROTEIRO);
      await aba.avaliar(`document.documentElement.dataset.appTheme = ${escuro ? "''" : "'light'"}, true`);
      await aba.avaliar(fwMesma(esp));
      await aba.avaliar(`document.querySelector('[data-tab=settings]').click(), document.querySelector('.settings-item[data-sub=conexoes]').click(), true`);
      await aba.avaliar('fwStart(false), true');
      await esperar(300);
      const r = await aba.avaliar(`({ aberta: document.getElementById('fw-same-dialog').open, texto: document.getElementById('fw-same-dialog-text').textContent,
        chamadas: window.fwChamadas.slice() })`);
      const antes = nome === 'conhecida' ? [] : [false];
      if (!r.aberta || !r.texto.includes('firmware 3.0') || JSON.stringify(r.chamadas) !== JSON.stringify(antes)) throw new Error(`pergunta da mesma versão: ${JSON.stringify(r)}`);
      await aba.avaliar(`document.getElementById('fw-same-dialog-go').click(), true`);
      await esperar(300);
      const depois = await aba.avaliar(`({ aberta: document.getElementById('fw-same-dialog').open, chamadas: window.fwChamadas.slice() })`);
      if (depois.aberta || JSON.stringify(depois.chamadas) !== JSON.stringify([...antes, true])) throw new Error(`gravar de novo: ${JSON.stringify(depois)}`);
    });
  }
  // Busca de adaptadores BLE em Conexões: o achado entra na lista como "ble:<MAC>" e é o que se salva
  await conferir(`app-${tema}-busca-ble`, async () => {
    await aba.ir(appUrl, { escuro, largura: 412, altura: 900 });
    await aba.avaliar(FECHA_ROTEIRO);
    await aba.avaliar(`document.documentElement.dataset.appTheme = ${escuro ? "''" : "'light'"}, true`);
    await aba.avaliar(`window.salvoBle = null, bridge.setAdapterNames = (v) => { window.salvoBle = v; },
      bridge.scanBleAdapters = () => JSON.stringify({ devices: [{ name: 'OBDII BLE', address: '00:11:22:33:44:55', rssi: -58 }] }), true`);
    await aba.avaliar(`document.querySelector('[data-tab=settings]').click(), document.querySelector('.settings-item[data-sub=conexoes]').click(), true`);
    await aba.avaliar(`document.getElementById('scan-ble').click(), true`);
    await esperar(300);
    const r = await aba.avaliar(`(() => {
      const sel = document.getElementById('adapter-select');
      const o = [...sel.options].find((x) => x.value === 'ble:00:11:22:33:44:55');
      if (o) { sel.value = o.value; sel.dispatchEvent(new Event('change')); }
      document.getElementById('save-bt').click();
      return { opcao: o ? o.textContent : null, salvo: window.salvoBle, aviso: document.getElementById('bt-result').textContent };
    })()`);
    if (!r.opcao || !/BLE/.test(r.opcao) || r.salvo !== 'ble:00:11:22:33:44:55') throw new Error(`busca BLE: ${JSON.stringify(r)}`);
  });
  // Senha do Bluetooth da escuta (firmware 2.7) no cartão da escuta CAN: ainda a de fábrica (conectada, dá para trocar),
  // recusada pelo ESP32 (campo da senha em destaque, troca desabilitada) e o diálogo da troca com as senhas diferentes
  const SENHAS = {
    padrao: { estado: 'aceita', esperaS: null, padrao: true, pedeSenha: true, conectada: true, podeTrocar: true, appPadrao: true, configurado: true },
    recusada: { estado: 'recusada', esperaS: null, padrao: true, pedeSenha: true, conectada: false, podeTrocar: false, appPadrao: true, configurado: true },
  };
  const senhaPonte = (st) => `bridge.getSettings = () => JSON.stringify({ ethanolPct: 0, canSignals: 5, canAdapterNames: 'ESP32-CAN' }),
    bridge.getEscutaSenha = () => ${JSON.stringify(JSON.stringify(st))}, true`;
  const abrirSenha = async (largura, st) => {
    await aba.ir(appUrl, { escuro, largura, altura: 900 });
    await aba.avaliar(FECHA_ROTEIRO);
    await aba.avaliar(`document.documentElement.dataset.appTheme = ${escuro ? "''" : "'light'"}, true`);
    await aba.avaliar(senhaPonte(st));
    await aba.avaliar(`showInSettings(document.getElementById('senha-box')), true`);
    await esperar(600);
  };
  const conferirColunas = async (largura) => {
    const fundos = await aba.avaliar(`[...document.querySelectorAll('#sub-conexoes .sub-body > .col')].map((c) => Math.round(c.lastElementChild.getBoundingClientRect().bottom))`);
    if (largura >= 840 && fundos.length === 2 && new Set(fundos).size !== 1) throw new Error(`colunas terminam em ${fundos.join(' e ')}`);
  };
  for (const largura of [412, 1280]) {
    for (const [nome, st] of Object.entries(SENHAS)) {
      await conferir(`app-${tema}-senha-${nome}-${largura}`, async () => {
        await abrirSenha(largura, st);
        const r = await aba.avaliar(`({ altura: document.getElementById('senha-box').offsetHeight, situacao: document.getElementById('senha-situacao').textContent.trim(),
          trocar: document.getElementById('senha-trocar').disabled, dica: !document.getElementById('senha-trocar-dica').hidden,
          destaque: document.getElementById('senha-app').classList.contains('fw-attention'),
          tipo: document.getElementById('senha-app').type, auto: document.getElementById('senha-app').getAttribute('autocomplete') })`);
        const esperado = nome === 'padrao'
          ? r.situacao === 'Troque a senha do Bluetooth: ainda é a de fábrica (1234).' && !r.trocar && !r.dica && !r.destaque
          : r.situacao === 'O ESP32 recusou a senha. Digite a senha do Bluetooth da escuta.' && r.trocar && r.dica && r.destaque;
        if (!r.altura || !esperado || r.tipo !== 'password' || r.auto !== 'off') throw new Error(`bloco da senha (${nome}): ${JSON.stringify(r)}`);
        await conferirColunas(largura);
        await aba.avaliar(`document.getElementById('senha-box').scrollIntoView({ block: 'center' }), true`);
        await esperar(300);
      });
    }
    await conferir(`app-${tema}-senha-dialogo-${largura}`, async () => {
      await abrirSenha(largura, SENHAS.padrao);
      await aba.avaliar(`document.getElementById('senha-trocar').click(), true`);
      await esperar(200);
      if (!(await aba.avaliar(`document.getElementById('senha-dialog').open`))) throw new Error('o diálogo da troca não abriu');
      const msgs = await aba.avaliar(`(() => {
        const nova = document.getElementById('senha-nova'), rep = document.getElementById('senha-repetir'), ok = document.getElementById('senha-dialog-ok');
        const msg = () => document.getElementById('senha-dialog-msg').textContent;
        nova.value = 'ab1'; rep.value = 'ab1'; ok.click(); const curta = msg();
        nova.value = 'Nova 123'; rep.value = 'Nova 123'; ok.click(); const simbolo = msg();
        nova.value = 'Nova1234'; rep.value = 'Nova1235'; ok.click(); const diferente = msg();
        return { curta, simbolo, diferente, tipos: [nova.type, rep.type].join(','), auto: [nova, rep].map((i) => i.getAttribute('autocomplete')).join(',') };
      })()`);
      if (msgs.curta !== 'A senha precisa ter pelo menos 4 caracteres.' || !msgs.simbolo.startsWith('Use só letras')
        || msgs.diferente !== 'As duas senhas não são iguais.' || msgs.tipos !== 'password,password' || msgs.auto !== 'off,off') {
        throw new Error(`validação da troca: ${JSON.stringify(msgs)}`);
      }
      if (!(await aba.avaliar(`document.getElementById('senha-dialog').open`))) throw new Error('o diálogo fechou com a senha errada');
    });
  }
  // Carro andando com a aba Abastecer aberta: a tela dá lugar ao cartão "travada"; parado 10 s, volta
  await conferir(`app-${tema}-travada-andando`, async () => {
    await aba.ir(appUrl, { escuro, largura: 412, altura: 860 });
    await aba.avaliar(FECHA_ROTEIRO);
    await aba.avaliar(`document.documentElement.dataset.appTheme = ${escuro ? "''" : "'light'"}, true`);
    await aba.avaliar(`document.querySelector('[data-tab=fuel]').click(), true`);
    await aba.avaliar(`window.onTelemetry({ ...lastState, running: true, tripId: 7, readings: { speed: 52 } }), true`);
    await esperar(200);
    if (await aba.avaliar(`document.getElementById('drive-lock').hidden`)) throw new Error('a tela não travou com o carro andando');
    await aba.capturar(`app-${tema}-travada-andando-cartao`);
    await aba.avaliar(`updateDriveState({ ...lastState, readings: { speed: 0 } }, Date.now()), updateDriveState({ ...lastState, readings: { speed: 0 } }, Date.now() + 10000), true`);
    if (!(await aba.avaliar(`document.getElementById('drive-lock').hidden`))) throw new Error('a tela não voltou com o carro parado');
    await aba.avaliar(`window.onTelemetry({ ...lastState, running: true, tripId: 7, readings: { speed: 52 } }), document.getElementById('drive-lock-passenger').click(), true`);
    if (!(await aba.avaliar(`document.getElementById('drive-lock').hidden`))) throw new Error('"Sou passageiro" não liberou a tela');
    await aba.avaliar(`window.onTelemetry({ ...lastState, running: false, readings: {} }), true`);
  });
  for (const look of LOOKS) {
    await conferir(`app-${tema}-mostrador-${look}`, async () => {
      await aba.ir(appUrl, { escuro, largura: 412, altura: 860 });
      await aba.avaliar(FECHA_ROTEIRO);
      await aba.avaliar(`window.Dash.setLook('${look}'), window.Dash.setMode('${escuro ? 'night' : 'day'}'), true`);
      await esperar(300);
    });
  }
}

aba.fechar();
await chrome.fechar();
await painel.fechar();
if (falhas.length) {
  console.error(`\n${falhas.length} tela(s) com problema:\n${falhas.join('\n')}`);
  process.exit(1);
}
console.log('\nTodas as telas abriram sem erro.');
