import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { gunzipSync } from 'node:zlib';
import { buildApp, checkFormToken, createHandlebars, isSameOriginRequest, issueFormToken } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { mudancaDoFormulario } from '../src/modules/admin/backup.js';
import { BACKUP_KEY, falsoBackup } from './backup-falso.mjs';
import { ago, describeAgent } from '../src/modules/account/user-agent.js';
import { buildMaintenance, buildReport, fuelReference, TRIPS_LIMIT, vsReference } from '../src/modules/devices/routes.js';
import { fixed, KML_NS, number, tripCsv, tripFileName, tripGpx, tripKml, tripVbo, vboTime } from '../src/modules/devices/trip-export.js';
import { batteryText, buildHealth, checkState, crankText, decideHealth, driftOf, HEALTH_RULES, healthFindings, healthState, mixtureText, movingBaseline, socPct, stateSummary, wearFindings } from '../src/modules/devices/health.js';
import { rollupHealthTrips } from '../../api/src/health-trips.js';
// A API real, com banco real: o teste atravessa a mesma fronteira da produção.
import { ADMIN, KEY, pairDevice, sample, send, startApi } from '../../api/test/helpers.js';
import { codeForStep, stepAt } from '../../api/src/totp.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ORIGIN = 'https://painel.exemplo.test';
const SENHA_VAZADA = 'uma frase que apareceu num vazamento';
const SECRET = 'segredo-de-formulario-de-teste-com-muitos-caracteres';

function collectFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? collectFiles(join(dir, e.name)) : [join(dir, e.name)]));
}

describe('funções puras', () => {
  test('backup: o formulário vira a mudança com os tipos certos; segredo em branco não vai', () => {
    const m = mudancaDoFormulario({ ativo: 'on', horario: '02:30', diarios: '7', semanais: '', tipo: 's3', endpoint: ' https://s3.exemplo.org ', chave: '', healthcheck: '', apagarHealthcheck: 'on' });
    assert.equal(m.ativo, true);
    assert.deepEqual(m.manter, { diarios: 7 });
    assert.equal(m.destino.tipo, 's3');
    assert.equal(m.destino.endpoint, 'https://s3.exemplo.org');
    assert.ok(!('chave' in m.destino) && !('healthcheck' in m));
    assert.deepEqual(m.apagar, ['healthcheck']);
    assert.equal(mudancaDoFormulario({}).ativo, false);
  });

  test('componentes compactos: ajuda, período, escolha múltipla e menu de ações', () => {
  const hbs = createHandlebars();
  const dir = join(HERE, '../src/shared/views/components');
  for (const [nome, arq] of [['ajuda', 'ajuda'], ['periodo', 'periodo'], ['multiEscolha', 'multi-escolha'], ['acoes', 'acoes']]) {
    hbs.registerPartial(nome, readFileSync(join(dir, `${arq}.hbs`), 'utf8'));
  }
  const html = (t, ctx = {}) => hbs.compile(t)(ctx);
  // Ajuda: <details> fechado, rótulo padrão e o texto com o contexto da página
  const a = html('{{#> ajuda classe="mb-2"}}Total {{n}}{{/ajuda}}', { n: 3 });
  assert.match(a, /<details class="ajuda small mb-2">/);
  assert.match(a, /Como é calculado/);
  assert.match(a, /Total 3/);
  assert.match(html('{{#> ajuda titulo="Saiba mais" aberto=true}}x{{/ajuda}}'), /<details class="ajuda small" open>[\s\S]*Saiba mais/);
  // Período: botões btn-check + select com a mesma escolha; padrão pelo *, senão a primeira; parâmetro do endereço
  const p = html('{{> periodo id="faixa" rotulo="Período" opcoes="5:5 min,15:15 min*,bad value:x"}}');
  assert.match(p, /data-periodo-param="periodo"/);
  assert.match(p, /role="radiogroup" aria-label="Período"/);
  assert.match(p, /<input type="radio" class="btn-check" name="faixa-opcao" id="faixa-15" value="15" autocomplete="off" checked>/);
  assert.match(p, /<option value="15" selected>15 min<\/option>/);
  assert.doesNotMatch(p, /bad value/, 'valor fora do padrão não vira id');
  assert.match(html('{{> periodo id="f" rotulo="R" opcoes="a:A,b:B" param=""}}'), /data-periodo-param=""/);
  assert.match(html('{{> periodo id="f" rotulo="R" opcoes=lista}}', { lista: [{ valor: 'x', rotulo: 'X' }] }), /value="x" autocomplete="off" checked/);
  // Escolha múltipla: as caixas de quem usa, com o name de sempre, dentro do menu que não fecha a cada toque
  const m = html('{{#> multiEscolha id="mv" rotulo="Veículos" fixo=true}}<input type="checkbox" name="deviceIds" value="1">{{/multiEscolha}}');
  assert.match(m, /data-bs-auto-close="outside"/);
  assert.match(m, /data-bs-popper-config='\{"strategy":"fixed"\}'/);
  assert.match(m, /name="deviceIds"/);
  assert.match(m, /Marcar todos[\s\S]*Limpar/);
  // Menu de ações: posição fixa (não é cortado em .table-responsive) e alinhado à direita
  const c = html('{{#> acoes rotulo="Mais ações para X"}}<li>item</li>{{/acoes}}');
  assert.match(c, /aria-label="Mais ações para X"/);
  assert.match(c, /dropdown-menu dropdown-menu-end/);
  assert.match(c, /"strategy":"fixed"/);
  assert.match(html('{{#> acoes}}<li></li>{{/acoes}}'), /aria-label="Mais ações"/);
});
test('site estático da placa em 3D (GitHub Pages): cinco páginas, só caminhos relativos', () => {
    const out = join(mkdtempSync(join(tmpdir(), 'pages-')), 'site');
    execFileSync(process.execPath, [join(HERE, '../scripts/pages-placa.mjs'), out]);
    for (const p of ['index.html', 'sn65.html', 'pcb.html', 'pcb-sn65.html', 'kicad.html']) {
      const html = readFileSync(join(out, p), 'utf8');
      assert.doesNotMatch(html, /(href|src)="\/(?!\/)/, p);
      for (const [, url] of html.matchAll(/(?:href|src|data-glb)="([^"#:]+)"/g)) assert.ok(existsSync(join(out, url)), `${p}: ${url}`);
    }
    assert.match(readFileSync(join(out, 'kicad.html'), 'utf8'), /placa-kicad\.mjs/);
    for (const m of ['placa3d.mjs', 'placa-kicad.mjs']) {
      assert.match(readFileSync(join(out, 'modules/projeto', m), 'utf8'), /from '\.\.\/\.\.\/vendor\/three\/three\.module\.js'/);
    }
    assert.ok(existsSync(join(out, 'vendor/three/three.core.js')));
    assert.doesNotMatch(readFileSync(join(out, 'static/css/tokens.css'), 'utf8'), /url\(['"]?\//);
  });

  test('consumo oficial (Inmetro) e a diferença de cada intervalo', () => {
    assert.equal(fuelReference({}), null);
    const ref = fuelReference({ 'dash.refGasCityKmL': 12.3, 'dash.refGasHwyKmL': 14.5, 'dash.refEthCityKmL': 8.3, 'dash.refEthHwyKmL': 9.4 });
    assert.ok(Math.abs(ref.gasoline.combined - 1 / (0.55 / 12.3 + 0.45 / 14.5)) < 1e-9);
    assert.ok(Math.abs(ref.ethanol.combined - 8.77) < 0.01);
    assert.equal(fuelReference({ 'dash.refGasCityKmL': 12.3 }), null);
    const g = ref.gasoline.combined;
    assert.ok(Math.abs(vsReference({ fuelType: 'gasoline', kmPerL: g * 1.1 }, ref) - 10) < 1e-9);
    assert.ok(Math.abs(vsReference({ fuelType: 'gasoline_premium', kmPerL: g * 0.9 }, ref) + 10) < 1e-9);
    assert.equal(vsReference({ fuelType: 'mix', kmPerL: 10 }, ref), null);
    assert.equal(vsReference({ fuelType: 'gasoline', kmPerL: 10 }, null), null);
    const adj = fuelReference({ 'dash.refGasCityKmL': 11.9, 'dash.refGasHwyKmL': 14.0, 'dash.refGasAdjustPct': -3.3, 'dash.refGasEthanolPct': 32, 'dash.refGasTestEthanolPct': 22 });
    assert.equal(adj.gasoline.adjustPct, -3.3);
    assert.equal(adj.gasoline.ethanolPct, 32);
    assert.equal(adj.gasoline.testEthanolPct, 22);
    assert.equal(ref.gasoline.adjustPct, undefined);
  });

  test('token de formulário: assinatura, finalidade, idade', () => {
    const t = issueFormToken(SECRET, 'login');
    assert.equal(checkFormToken(SECRET, 'login', t), true);
    assert.equal(checkFormToken(SECRET, 'register', t), false);
    assert.equal(checkFormToken(`${SECRET}x`, 'login', t), false);
    assert.equal(checkFormToken(SECRET, 'login', `${t}x`), false);
    assert.equal(checkFormToken(SECRET, 'login', t, 3000), false);
    const old = issueFormToken(SECRET, 'login', Date.now() - 3 * 3600 * 1000);
    assert.equal(checkFormToken(SECRET, 'login', old), false);
    assert.equal(checkFormToken(SECRET, 'login', undefined), false);
  });

  test('origem da requisição', () => {
    assert.equal(isSameOriginRequest({ 'sec-fetch-site': 'same-origin', origin: ORIGIN }, ORIGIN), true);
    assert.equal(isSameOriginRequest({ origin: ORIGIN }, ORIGIN), true);
    assert.equal(isSameOriginRequest({ 'sec-fetch-site': 'cross-site', origin: ORIGIN }, ORIGIN), false);
    assert.equal(isSameOriginRequest({ 'sec-fetch-site': 'same-site' }, ORIGIN), false);
    assert.equal(isSameOriginRequest({ origin: 'https://painel.exemplo.test.mau.example' }, ORIGIN), false);
    assert.equal(isSameOriginRequest({ origin: 'null' }, ORIGIN), false);
    assert.equal(isSameOriginRequest({}, ORIGIN), false);
  });

  test('configuração exige https e segredos próprios', () => {
    const env = { APP_URL: 'http://x.test', INTERNAL_API_KEY: KEY, FORM_SECRET: SECRET };
    assert.throws(() => loadConfig(env));
    assert.throws(() => loadConfig({ ...env, APP_URL: ORIGIN, FORM_SECRET: 'curto' }));
    assert.equal(loadConfig({ ...env, APP_URL: ORIGIN }).cookieSecure, true);
  });
});

describe('relatórios do dispositivo', () => {
  test('km/l por tanque e resumo do mês', () => {
    const d = (iso) => Date.parse(iso);
    const fuel = {
      items: [
        { ts: d('2026-11-20T12:00:00Z'), liters: 40, totalPrice: 260, removedAt: null },
        { ts: d('2026-11-05T12:00:00Z'), liters: 38, totalPrice: 250, removedAt: null },
        { ts: d('2026-10-20T12:00:00Z'), liters: 10, totalPrice: 60, removedAt: d('2026-10-21T00:00:00Z') },
      ],
      summary: { avgKmPerL: 10.25, intervals: [{ from: d('2026-11-05T12:00:00Z'), to: d('2026-11-20T12:00:00Z'), km: 410, liters: 40, kmPerL: 10.25, fuelType: 'gasoline' }] },
    };
    const trips = [{ start: d('2026-11-10T12:00:00Z'), km: 200 }, { start: d('2026-11-12T12:00:00Z'), km: 210 }];
    const r = buildReport(fuel, trips);
    assert.deepEqual(r.chart.kmPerL, [10.3]);
    assert.equal(r.hasChart, true);
    const nov = r.monthly.find((m) => m.label === '11/2026');
    assert.equal(nov.km, 410);
    assert.equal(nov.trips, 2);
    assert.equal(nov.liters, 78);
    assert.equal(nov.cost, 510);
    assert.equal(nov.kmPerL, 10.25);
    assert.ok(!r.monthly.some((m) => m.label === '10/2026'), 'abastecimento removido não entra');
    assert.equal(r.lastPrice, 6.5);
  });

  test('resumo por mês: km pelo resumo diário e viagens só nos meses cobertos', () => {
    const d = (iso) => Date.parse(iso);
    const fuel = { items: [], summary: { avgKmPerL: null, intervals: [] } };
    // 50 viagens (a lista cheia): a mais antiga em 30/10; outubro não está inteiro na lista
    const trips = Array.from({ length: TRIPS_LIMIT }, (_, i) => ({ start: d('2026-11-01T12:00:00Z') + i * 3600e3, km: 5 }));
    trips.push({ start: d('2026-10-30T12:00:00Z'), km: 7 });
    // dias resumidos: outubro inteiro tem 800 km; 01/11 já resumido (as viagens desse dia não somam de novo)
    const days = [{ day: '2026-10-05', km: 800 }, { day: '2026-10-30', km: 7 }, { day: '2026-11-01', km: 60 }];
    const r = buildReport(fuel, trips, days);
    const out = r.monthly.find((m) => m.label === '10/2026');
    assert.equal(out.km, 807);
    assert.equal(out.trips, null);
    const nov = r.monthly.find((m) => m.label === '11/2026');
    // 01/11 (das 9h às 23h de Brasília = 15 viagens) vem do resumo diário (60); as outras 35 somam 5 km cada
    assert.equal(nov.km, 60 + (TRIPS_LIMIT - 15) * 5);
    // novembro está inteiro na lista: conta as viagens
    assert.equal(nov.trips, TRIPS_LIMIT);
    // lista não cheia: conta as viagens
    const poucas = buildReport(fuel, trips.slice(0, 3), []);
    assert.equal(poucas.monthly[0].trips, 3);
  });
});

describe('resumo do dispositivo', () => {
  test('mesmas frases da tela Resumo do app', async () => {
    const { buildResumo } = await import('../src/modules/devices/resumo.js');
    const u = { km: 163, trips: 28, drivingS: 26000, litersEst: 22.7, spent: 0 };
    const r = buildResumo({
      current: { since: Date.parse('2026-11-28T14:42:00Z'), fuel: 'ethanol', fuelType: 'ethanol', pricePerL: 4.15, km: 163, kmSource: 'odometer',
        litersEst: 22.7, kmPerL: 163 / 22.7, costEst: 94.2, fullTankKm: (163 / 22.7) * 48, otherKmPerL: 9.7, ratioToOther: 0.74 },
      gasoline: { tanks: 2, km: 777, liters: 80, kmPerL: 9.7, costPerKm: 0.68, lastPricePerL: 6.55, estimated: false },
      ethanol: { tanks: 0, km: 163, liters: 22.7, kmPerL: 163 / 22.7, costPerKm: 0.58, lastPricePerL: 4.15, estimated: true },
      ratio: 0.74, ratioEstimated: true, ethanolMaxPrice: 4.85, cheaper: 'ethanol', savingPct: 0.15,
      week: u, month: u, total: u, kmPerDay30: 34, capacityL: 48, retentionDays: 90,
      chart: [{ from: Date.parse('2026-11-05T21:00:00Z'), to: Date.parse('2026-11-16T21:00:00Z'), kmPerL: 9.95, fuel: 'gasoline' }],
      comparison: {
        basis: 'city', excludedMix: 1, excludedUse: 2, acNote: { fuel: 'ethanol', other: 'gasoline_premium', points: 16.2 },
        ethanolRatio: { gasoline: 0.75, gasoline_premium: 0.75 },
        fuels: {
          ethanol: { tanks: 2, km: 690, liters: 94, kmPerL: 7.34, costPerKm: 0.57, acPct: 0.38, idlePct: 0.22, avgKmh: 30, lastPricePerL: 4.19, estimatedFrom: null },
          gasoline: { tanks: 0, km: 0, liters: 0, kmPerL: 9.79, costPerKm: null, acPct: null, idlePct: null, avgKmh: null, lastPricePerL: null, estimatedFrom: 'gasoline_premium' },
          gasoline_premium: { tanks: 2, km: 777, liters: 79.4, kmPerL: 9.79, costPerKm: 0.67, acPct: 0.22, idlePct: 0.2, avgKmh: 31, lastPricePerL: 6.55, estimatedFrom: null },
        },
        tanks: [
          { from: Date.parse('2026-11-05T21:00:00Z'), to: Date.parse('2026-11-16T21:00:00Z'), km: 388, liters: 39, cost: 255.3, kmPerL: 9.95, type: 'gasoline_premium', ethanolPct: 0, use: 'city', useSource: 'trips', coverage: 0.95, idlePct: 0.2, acPct: 0.19, fastPct: 0.12, avgKmh: 32 },
          { from: Date.parse('2026-10-23T12:00:00Z'), to: Date.parse('2026-10-24T12:00:00Z'), km: 468, liters: 37.4, cost: 231.3, kmPerL: 12.51, type: 'gasoline_premium', ethanolPct: 0, use: 'road', useSource: 'kmPerDay', coverage: 0, idlePct: null, acPct: null, fastPct: null, avgKmh: null },
        ],
      },
    });
    assert.equal(r.current.fuel, 'Etanol');
    assert.equal(r.current.since, 'Desde o abastecimento de 28/11, 11:42 (Etanol).');
    assert.deepEqual(r.current.km, { value: '163', unit: 'km' });
    assert.deepEqual(r.current.kmPerL, { value: '7,2', unit: 'km/l' });
    assert.deepEqual(r.current.cost, { value: 'R$ 94,20', unit: '' });
    assert.equal(r.current.compare, 'Rendendo 74% do que a gasolina rendeu (9,7 km/l nos tanques fechados).');
    // Comparativo de combustíveis: as frases do arquivo compartilhado com o app
    assert.equal(r.compare.basis, 'Tanques rodados na cidade, lado a lado.');
    assert.deepEqual(r.compare.rows.map((x) => [x.name, x.value.value, x.priceValue]),
      [['Etanol', '7,3', '4.19'], ['Gasolina comum', '9,8', ''], ['Gasolina aditivada', '9,8', '6.55']]);
    assert.equal(r.compare.rows[0].sub, '2 tanques, 690 km · R$ 0,57/km pago · ar ligado 38% do tempo');
    assert.equal(r.compare.rows[1].sub, 'sem tanque medido; usa o km/l da gasolina aditivada');
    assert.ok(r.compare.notes[0].startsWith('O etanol rodou com o ar ligado bem mais que a gasolina aditivada (16 pontos'));
    assert.equal(r.compare.notes[1], 'Fora da comparação: 2 tanques de outro uso ou sem viagens gravadas e 1 tanque de mistura.');
    // Do mais novo ao mais antigo, com a data no fuso do painel (21h UTC = 18h no Brasil, ainda dia 05)
    assert.deepEqual(r.compare.tanks.map((t) => [t.label, t.used]), [['23/10–24/10', false], ['05/11–16/11', true]]);
    assert.ok(r.compare.tanks[0].parts.includes('estrada (pelos km por dia)'));
    const T = globalThis.FuelCompareText;
    const cmp = JSON.parse(r.data).comparison;
    assert.deepEqual(T.simulate(cmp, { ethanol: 4.19, gasoline_premium: 6.55 }), [
      'Mais barato por km: o etanol, R$ 0,57/km.',
      'Gasolina aditivada: R$ 0,67/km, R$ 98,21 a mais a cada 1.000 km.',
      'Neste carro o etanol rende 75% da gasolina aditivada: compensa até R$ 4,91/L com ela a R$ 6,55/L.',
      '3 tanques de etanol rendem o mesmo que 2,3 de gasolina aditivada.',
    ]);
    assert.deepEqual(T.simulate(cmp, { ethanol: 4.19 }), ['Digite o preço de pelo menos dois combustíveis para comparar.']);
    assert.equal(r.periodos[2].note, 'Viagens e tempo dirigindo: dos últimos 90 dias guardados no painel.');
    assert.deepEqual(r.periodos.map((p) => [p.valor, p.rotulo, p.padrao]), [['semana', '7 dias', true], ['mes', 'Mês', false], ['tudo', 'Tudo', false]]);
    assert.deepEqual(r.periodos[0].tiles.map((t) => t.label), ['Distância', 'Viagens', 'Dirigindo', 'Combustível', 'Abastecido', 'Por dia']);
    assert.deepEqual(r.compare.rows.map((x) => x.short), ['Etanol', 'Comum', 'Aditivada']);
    // A cor da barra vem do tipo do tanque no comparativo (aditivada), não só do combustível
    assert.deepEqual(JSON.parse(r.data).chart, [{ label: '05/11–16/11', kmPerL: 10, fuel: 'gasoline', type: 'gasoline_premium' }]);
    assert.deepEqual(JSON.parse(r.data).avg, { gasoline: 10 });
    assert.deepEqual(r.avg.map((a) => [a.name, a.text]), [['gasolina', '10,0']]);
    assert.equal(buildResumo(null), null);
  });

  test('média dos tanques no gráfico: km somados ÷ litros somados, não a média dos km/l', async () => {
    const { buildResumo } = await import('../src/modules/devices/resumo.js');
    const u = { km: 0, trips: 0, drivingS: 0, litersEst: 0, spent: 0 };
    const d = Date.parse('2026-11-05T21:00:00Z');
    const r = buildResumo({
      current: null, gasoline: { tanks: 2 }, ethanol: { tanks: 0 }, week: u, month: u, total: u, capacityL: 48, retentionDays: 90,
      // Um tanque curto (100 km com 12,5 L = 8 km/l) e um longo (480 km com 40 L = 12 km/l): 580 ÷ 52,5 = 11,05; a média simples daria 10
      chart: [{ from: d, to: d + 864e5, kmPerL: 8, fuel: 'gasoline', km: 100, liters: 12.5 },
        { from: d + 864e5, to: d + 20 * 864e5, kmPerL: 12, fuel: 'gasoline', km: 480, liters: 40 }],
    });
    assert.deepEqual(r.avg.map((a) => [a.name, a.text]), [['gasolina', '11,0']]);
  });

  test('textos do comparativo iguais no app e no painel', async () => {
    const { readFile } = await import('node:fs/promises');
    const app = await readFile(new URL('../../../app/src/main/assets/web/comparativo-texto.js', import.meta.url), 'utf8');
    const web = await readFile(new URL('../src/modules/devices/public/comparativo-texto.js', import.meta.url), 'utf8');
    assert.equal(web, app, 'copie app/src/main/assets/web/comparativo-texto.js para o painel');
  });
});

describe('senhas vazadas (k-anonimato)', () => {
  test('só o prefixo do hash sai; preenchimento com 0 não conta; falha do serviço deixa passar', async () => {
    const { createPwnedCheck } = await import('../src/shared/pwned.js');
    const sha1 = createHash('sha1').update('frase de teste vazada aqui').digest('hex').toUpperCase();
    const pedidos = [];
    const resposta = (corpo) => async (url, opts) => { pedidos.push({ url, opts }); return { ok: true, text: async () => corpo }; };
    const vazada = createPwnedCheck({ fetchImpl: resposta(`0018A45C4D1DEF81644B54AB7F969B88D65:3\r\n${sha1.slice(5)}:42\r\nFFFFF00000000000000000000000000000:0`), log: {} });
    assert.equal(await vazada('frase de teste vazada aqui'), true);
    assert.equal(pedidos[0].url, `https://api.pwnedpasswords.com/range/${sha1.slice(0, 5)}`);
    assert.ok(!pedidos[0].url.includes(sha1.slice(5)), 'o resto do hash não pode sair');
    assert.equal(pedidos[0].opts.headers['Add-Padding'], 'true');
    const preenchida = createPwnedCheck({ fetchImpl: resposta(`${sha1.slice(5)}:0`), log: {} });
    assert.equal(await preenchida('frase de teste vazada aqui'), false);
    const fora = createPwnedCheck({ fetchImpl: async () => { throw new Error('sem rede'); }, log: {} });
    assert.equal(await fora('frase de teste vazada aqui'), false);
    const erro = createPwnedCheck({ fetchImpl: async () => ({ ok: false, status: 503, text: async () => '' }), log: {} });
    assert.equal(await erro('frase de teste vazada aqui'), false);
    assert.equal(await createPwnedCheck({ enabled: false })('qualquer'), false);
  });
});

describe('notas do projeto', () => {
  test('linha do tempo igual ao CHANGELOG (rode scripts/notas-linha-do-tempo.mjs)', async () => {
    const { parseChangelog } = await import('../src/modules/notas/changelog.js');
    const md = readFileSync(new URL('../../../CHANGELOG.md', import.meta.url), 'utf8');
    const saved = JSON.parse(readFileSync(new URL('../src/modules/notas/linha-do-tempo.json', import.meta.url), 'utf8'));
    assert.deepEqual(saved, parseChangelog(md));
    assert.ok(saved.some((v) => v.version === '0.1.0'));
  });
});

describe('monitores de prontidão', () => {
  test('mesmos monitores e nomes do app (Readiness.kt)', async () => {
    const { CONTINUOUS, SPARK, COMPRESSION } = await import('../src/modules/devices/readiness.js');
    const kt = readFileSync(new URL('../../../app/src/main/java/com/universal/obddashboard/obd/Readiness.kt', import.meta.url), 'utf8');
    const list = (name) => {
      const start = kt.indexOf(`val ${name} = listOf(`);
      const body = kt.slice(start, kt.indexOf('/**', start));
      return [...body.matchAll(/"([a-z0-9_]+)" to "([^"]+)"/g)].map((m) => [m[1], m[2]]);
    };
    assert.deepEqual(CONTINUOUS, list('CONTINUOUS'));
    assert.deepEqual(SPARK, list('SPARK'));
    assert.deepEqual(COMPRESSION, list('COMPRESSION'));
  });

  test('decodifica os bytes B, C e D como o app', async () => {
    const { decodeReadiness, readinessView } = await import('../src/modules/devices/readiness.js');
    // Uno: B=5 (falha de ignição e componentes), C=97 (catalisador, sonda e aquecimento), D=0 (todos completos)
    const uno = decodeReadiness(5, 97, 0);
    assert.deepEqual(uno.monitors.map((m) => m.id), ['misfire', 'components', 'catalyst', 'o2_sensor', 'o2_heater']);
    assert.equal(uno.allComplete, true);
    assert.equal(uno.label, 'Todos completos');
    // Depois de apagar os códigos: catalisador e sonda em teste, componentes também (bit 6 do B)
    const apagado = decodeReadiness(5 | 0x40, 97, 0x21);
    assert.equal(apagado.pending, 3);
    assert.equal(apagado.label, '3 em teste');
    assert.deepEqual(apagado.monitors.filter((m) => !m.complete).map((m) => m.id), ['components', 'catalyst', 'o2_sensor']);
    // Diesel (bit 3 do B) usa a outra lista e pula os reservados
    assert.deepEqual(decodeReadiness(0x08, 0x1f, 0).monitors.map((m) => m.id), ['nmhc_catalyst', 'nox_scr', 'boost']);
    assert.equal(decodeReadiness(0, 0, 0).allComplete, false, 'sem monitores não é "todos completos"');
    assert.equal(decodeReadiness(5, null, 0), null);
    assert.equal(decodeReadiness(5, 300, 0), null);
    assert.equal(readinessView(null), null);
    assert.equal(readinessView({ b: 5, c: 97, d: 0, at: '2026-01-01T00:00:00Z' }).at, '2026-01-01T00:00:00Z');
  });
});

describe('pré-diagnóstico do app', () => {
  test('CUSUM como o app (HealthRulesTest, mesmas séries)', () => {
    const series = (values) => values.map((value, i) => ({ value, at: i * 1000, flagged: false, severe: false }));
    const rep = (a, n) => Array(n).fill(a);
    // Repouso da bateria: 12,50 V nas 8 primeiras viagens, depois 12,42 V (0,08 V abaixo; a margem é 0,15)
    const d = driftOf('rest_v', series([...rep(12.5, 8), ...rep(12.42, 6)]));
    assert.equal(d.dir, -1);
    assert.ok(Math.abs(d.from - 12.5) < 1e-9 && Math.abs(d.to - 12.42) < 1e-9);
    assert.equal(driftOf('rest_v', series([...rep(12.5, 8), ...rep(12.42, 4)])), null, 'só 4 viagens depois do normal');
    assert.equal(driftOf('rest_v', series([...rep(12.5, 8), ...rep(12.6, 6)])), null, 'subir não importa no repouso');
    assert.equal(driftOf('rest_v', series([...rep(12.5, 8), ...Array.from({ length: 10 }, (_, i) => (i % 2 ? 12.48 : 12.52))])), null, 'ruído não soma');
    assert.equal(driftOf('idle_level', series([...rep(848, 8), ...rep(880, 5)])).dir, 1);
    assert.equal(driftOf('overheat', series([...rep(90, 8), ...rep(99, 8)])), null, 'sem regra de CUSUM');
    // Na checagem: atenção sem nenhuma viagem marcada, e a frase igual à do app
    const c = checkState('rest_v', series([...rep(12.5, 8), ...rep(12.42, 6)]));
    assert.equal(c.level, 'WATCH');
    assert.equal(c.flaggedRecent, 0);
    const trips = [...rep(12.5, 8), ...rep(12.42, 6)].map((value, i) => ({ check: 'rest_v', at: 1000 + i * 1000, value, flagged: false, severe: false }));
    const eletrica = healthState(trips, {}, 0).subsystems.find((x) => x.id === 'electric');
    assert.equal(eletrica.level, 'WATCH');
    assert.ok(eletrica.lines.some((l) => l.flag && l.text.endsWith(' Mudando aos poucos: o normal deste carro era 12,50 V e as últimas viagens ficam em 12,42 V.')), JSON.stringify(eletrica.lines));
  });

  test('níveis por subsistema a partir da última amostra', async () => {
    const { appHealth } = await import('../src/modules/devices/health.js');
    assert.deepEqual(appHealth({ 'health.cooling': 0, 'health.electric': 1, 'health.central': 2, rpm: 900 }), [
      { topic: 'Central (injeção)', level: 'bad' }, { topic: 'Arrefecimento', level: 'ok' }, { topic: 'Elétrica', level: 'warn' },
    ]);
    assert.deepEqual(appHealth(null), []);
    // fase 2: mistura, escape, sensores e embreagem entram na mesma lista
    assert.deepEqual(appHealth({ 'health.mixture': 1, 'health.clutch': 0, 'health.exhaust': 2 }), [
      { topic: 'Mistura', level: 'warn' }, { topic: 'Escape', level: 'bad' }, { topic: 'Embreagem', level: 'ok' },
    ]);
  });
});

describe('sessões: nome do aparelho', () => {
  test('navegador e sistema legíveis; celular reconhecido', () => {
    assert.deepEqual(describeAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0'), { label: 'Firefox — Windows', mobile: false });
    assert.deepEqual(describeAgent('Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36'), { label: 'Chrome — Android', mobile: true });
    assert.deepEqual(describeAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'), { label: 'Safari — iPhone', mobile: true });
    assert.equal(describeAgent('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/130.0 Safari/537.36 Edg/130.0').label, 'Edge — Windows');
    assert.equal(describeAgent('').label, 'Aparelho não identificado');
    assert.equal(describeAgent('curl/8.0').label, 'Navegador');
  });
  test('tempo desde o último uso', () => {
    const now = Date.parse('2026-01-01T12:00:00Z');
    assert.equal(ago(now - 20000, now), 'agora');
    assert.equal(ago(now - 60000, now), 'há 1 minuto');
    assert.equal(ago(now - 5 * 3600000, now), 'há 5 horas');
    assert.equal(ago(now - 2 * 86400000, now), 'há 2 dias');
  });
});

describe('arquivos', () => {
  const all = collectFiles(join(HERE, '../src'));
  const views = all.filter((f) => f.endsWith('.hbs'));
  test('sem saída sem escape além do corpo do layout', () => {
    for (const file of views) {
      let raw = readFileSync(file, 'utf8').replaceAll('{{{body}}}', '');
      // Única exceção: as notas e a ligação de cada carro, em HTML montado por shared/markdown.js, que escapa todo
      // o texto e só aceita links http(s) e imagens copiadas para o painel (test/markdown.test.js)
      if (file.endsWith(join('veiculos', 'views', 'carro.hbs'))) raw = raw.replaceAll('{{{notasHtml}}}', '').replaceAll('{{{ligacaoHtml}}}', '');
      assert.ok(!raw.includes('{{{'), file);
    }
  });
  test('todo campo obrigatório tem rótulo com asterisco', () => {
    for (const file of views) {
      const raw = readFileSync(file, 'utf8');
      for (const [tag] of raw.matchAll(/<(?:input|select|textarea)\b[^>]*>/g)) {
        if (!/\srequired\b/.test(tag)) continue;
        const id = /\sid="([^"]+)"/.exec(tag)?.[1];
        assert.ok(id, `${file}: campo sem id: ${tag}`);
        assert.match(raw, new RegExp(`<label class="[^"]*required-mark[^"]*" for="${id}">`), `${file}: ${id}`);
      }
    }
  });

  test('painel do veículo usa exatamente os mesmos mostradores do APK', () => {
    const app = join(HERE, '../../../app/src/main/assets/web');
    if (!existsSync(app)) return;
    for (const name of ['dash.js', 'dash.css', 'fonts/ChakraPetch-700.woff2', 'fonts/BarlowSemiCondensed-400.woff2', 'fonts/Orbitron.ttf']) {
      assert.ok(readFileSync(join(HERE, '../src/modules/vehicle/public', name)).equals(readFileSync(join(app, name))), name);
    }
    // A tabela de códigos de falha do site é a mesma do app
    assert.ok(readFileSync(join(HERE, '../src/shared/public/js/dtc-sae.js')).equals(readFileSync(join(app, 'dtc-sae.js'))), 'dtc-sae.js');
  });

  test('página da placa usa o mesmo modelo 3D da pasta do veículo', () => {
    const placa = join(HERE, '../../../veiculos/fiat-uno-vivace-2012/placa');
    if (!existsSync(placa)) return;
    // pinagens: a página /projeto usa cópias dos desenhos dos docs
    assert.ok(readFileSync(join(HERE, '../src/modules/projeto/public/pinagem-obd2.svg')).equals(readFileSync(join(HERE, '../../../docs/img/pinagem-obd2.svg'))), 'pinagem-obd2.svg: copie de docs/img');
    assert.ok(readFileSync(join(HERE, '../src/modules/projeto/public/pinagem-obd2-uno.svg')).equals(readFileSync(join(placa, '../img/pinagem-obd2-uno.svg'))), 'pinagem-obd2-uno.svg: copie de veiculos/.../img');
    for (const name of ['modelo3d-dados.js', 'modelo3d-sn65-dados.js']) {
      assert.ok(readFileSync(join(HERE, '../src/modules/projeto/public', name)).equals(readFileSync(join(placa, name))), `${name}: rode gerar_placa.py`);
    }
    // placa ilhada no KiCad: o GLB do painel é o que o gerar_kicad_ilhada.py gravou, e a .gz é a mesma, comprimida
    const glb = readFileSync(join(HERE, '../src/modules/projeto/public/placa-ilhada-kicad.glb'));
    assert.ok(glb.equals(readFileSync(join(placa, '../placa-pcb/ilhada/saida/escuta-can-uno-ilhada.glb'))), 'placa-ilhada-kicad.glb: rode gerar_kicad_ilhada.py');
    assert.ok(gunzipSync(readFileSync(join(HERE, '../src/modules/projeto/public/placa-ilhada-kicad.glb.gz'))).equals(glb));
  });

  test('cada módulo publica o próprio JS e CSS', async () => {
    assert.ok(all.some((f) => f.endsWith('modules/devices/public/live.js')));
    assert.ok(all.some((f) => f.endsWith('modules/account/public/account.css')));
    assert.ok(!all.some((f) => f.endsWith('app.css')));
  });

  test('sem CDN, script ou estilo embutido', () => {
    for (const file of [...views, ...all.filter((f) => f.includes('/public/') && /\.(css|js)$/.test(f) && !f.includes('/modules/vehicle/public/dash.'))]) {
      const raw = readFileSync(file, 'utf8');
      assert.ok(!/(src|href)="https?:/.test(raw), file);
      assert.ok(!/ style="/.test(raw), file);
      assert.ok(!/ on[a-z]+="/.test(raw), file);
      assert.ok(!/innerHTML|eval\(|document\.write/.test(raw), file);
    }
  });
});

describe('chaves do app na tela do dispositivo (ao vivo e histórico)', () => {
  // Rótulos, grupos e formato saem do próprio live.js, sem navegador: o trecho das tabelas e as funções
  // info() e format() rodam isolados.
  const src = readFileSync(join(HERE, '../src/modules/devices/public/live.js'), 'utf8');
  const tables = src.slice(src.indexOf('  var LABELS = {'), src.indexOf('  var deviceId ='));
  const fn = (name) => src.slice(src.indexOf(`  function ${name}(`), src.indexOf('\n  }\n', src.indexOf(`  function ${name}(`)) + 4);
  const live = runInNewContext(`${tables}\n${fn('info')}\n${fn('format')}\n({ LABELS, GROUPS, info, format })`, {});
  const groupOf = (id) => live.GROUPS.find((g) => g[1].includes(id))?.[0];
  const near = (a, b) => {
    for (const g of live.GROUPS) if (g[1].includes(a)) return g[1].includes(b);
    return false;
  };

  test('rótulos em português, perto das parecidas', () => {
    const want = {
      'derived.speedSource': 'Fonte da velocidade', 'derived.fuelSource': 'Fonte do consumo',
      'derived.imuTempC': 'Temperatura do sensor', 'derived.roughnessG': 'Aspereza da rua',
      'derived.imuCalState': 'Calibração do sensor', 'derived.veCellsPct': 'Tabela de eficiência',
      'derived.battGainAuto': 'Fator aprendido da bateria', 'derived.estAccuracyM': 'Precisão estimada',
    };
    for (const [id, label] of Object.entries(want)) {
      assert.equal(live.info(id)[0], label, id);
      assert.ok(groupOf(id) && groupOf(id) !== 'Outros', id);
    }
    assert.ok(near('derived.speedSource', 'derived.speedFactor'));
    assert.ok(near('derived.estAccuracyM', 'derived.estDistanceM'));
    assert.ok(near('derived.fuelSource', 'derived.fuelLph'));
    assert.ok(near('derived.veCellsPct', 'derived.fuelLph'));
    assert.ok(near('derived.imuCalState', 'derived.imuStage'));
    assert.ok(near('derived.imuTempC', 'derived.imuStage'));
    assert.ok(near('derived.roughnessG', 'derived.impactG'));
    assert.ok(near('derived.battGainAuto', 'derived.battDiffV'));
    // Nenhuma chave aparece em dois grupos
    const all = live.GROUPS.flatMap((g) => g[1]);
    assert.equal(new Set(all).size, all.length);
  });

  test('códigos viram texto; números com unidade e casas certas', () => {
    assert.equal(live.format('derived.speedSource', 1), 'OBD (010D)');
    assert.equal(live.format('derived.speedSource', 2), 'Rede CAN (painel)');
    assert.equal(live.format('derived.fuelSource', 1), 'Injeção (rede CAN)');
    assert.equal(live.format('derived.fuelSource', 2), 'Cálculo pelo MAP');
    assert.equal(live.format('derived.imuCalState', 0), 'Aprendendo');
    assert.equal(live.format('derived.imuCalState', 1), 'Pronto');
    assert.equal(live.format('derived.imuCalState', 2), 'Recalibrando (módulo mexido)');
    assert.equal(live.format('derived.speedSource', 7), '7', 'código desconhecido mostra o número');
    assert.deepEqual([...live.info('derived.imuTempC')], ['Temperatura do sensor', '°C', 1]);
    assert.deepEqual([...live.info('derived.roughnessG')], ['Aspereza da rua', 'g', 3]);
    assert.deepEqual([...live.info('derived.veCellsPct')], ['Tabela de eficiência', '%', 0]);
    assert.deepEqual([...live.info('derived.estAccuracyM')], ['Precisão estimada', 'm', 0]);
    assert.equal(live.info('derived.battGainAuto')[2], 3);
    assert.equal(live.format('derived.battGainAuto', 1.2094), (1.209).toLocaleString('pt-BR', { maximumFractionDigits: 3 }));
  });
});

describe('exportar viagem (CSV e GPX, formato do app)', () => {
  test('aspas no CSV, números sem notação científica e GPX em segmentos', () => {
    assert.equal(number(0.0000001), '0');
    assert.equal(number(12.5), '12.5');
    assert.equal(number(3), '3');
    assert.equal(number(null), '');
    const t0 = Date.UTC(2026, 10, 23, 12, 0, 0);
    const amostras = [
      { ts: new Date(t0).toISOString(), metrics: { 'a,b': 1 }, dtcs: [], lat: -10, lon: -20 },
      { ts: new Date(t0 + 5000).toISOString(), metrics: { 'a,b': 2 }, dtcs: ['P0301'], lat: -10.001, lon: -20 },
      { ts: new Date(t0 + 120000).toISOString(), metrics: {}, dtcs: [], lat: -10.002, lon: -20 },
    ];
    const csv = tripCsv(amostras);
    assert.match(csv.split('\r\n')[0], /,"a,b",/);
    const gpx = tripGpx({ id: 1, start: amostras[0].ts }, amostras);
    assert.equal((gpx.match(/<trkseg>/g) ?? []).length, 2, 'buraco de 2 min abre outro segmento');
    assert.equal(tripFileName({ id: 7, start: t0 }, 'csv'), 'viagem_7_20261123-0900.csv');

    // VBO: mesmo formato do app (TripExporterTest.kt); ponto sem GPS fica de fora, valor que falta repete o último.
    const pontos = [
      { ts: new Date(t0 + 250).toISOString(), metrics: { speed: 30.5, rpm: 1500, 'derived.fuelLph': 1.98 }, lat: -10, lon: -20 },
      { ts: new Date(t0 + 1250).toISOString(), metrics: { speed: 31 } },
      { ts: new Date(t0 + 2250).toISOString(), metrics: { speed: 30.5 }, lat: -10.001, lon: -20 },
      { ts: new Date(t0 + 100250).toISOString(), metrics: { speed: 30.5 }, lat: -10.002, lon: -20 },
    ];
    const vbo = tripVbo({ id: 7, start: t0 }, pontos).split('\r\n');
    assert.equal(vbo[0], 'File created on 23/11/2026 at 12:00:00');
    assert.deepEqual(vbo.slice(vbo.indexOf('[header]') + 1, vbo.indexOf('[channel units]') - 1),
      ['time', 'latitude', 'longitude', 'velocity kmh', 'heading', 'rpm', 'fuel_lph']);
    assert.deepEqual(vbo.slice(vbo.indexOf('[channel units]') + 1, vbo.indexOf('[comments]') - 1), ['rpm', 'L/h']);
    assert.equal(vbo[vbo.indexOf('[column names]') + 1], 'time lat long velocity heading rpm fuel_lph');
    const dados = vbo.slice(vbo.indexOf('[data]') + 1).filter(Boolean);
    assert.equal(dados.length, 3);
    assert.equal(dados[0], '120000.25 -000600.00000 +001200.00000 030.500 180.00 +01500.000 +00001.980');
    assert.equal(dados[1], '120002.25 -000600.06000 +001200.00000 030.500 180.00 +01500.000 +00001.980');
    assert.equal(fixed(-0, 6, 5, true), '+000000.00000');
    assert.equal(fixed(4.999, 3, 2), '005.00');
    assert.equal(vboTime(86399999), '235959.99');

    // KML: linha com estilo (duas, pelo buraco de mais de 30 s) e marcadores de início e fim.
    const kml = tripKml({ id: 7, start: t0, end: t0 + 100250 }, pontos);
    assert.ok(kml.includes(`<kml xmlns="${KML_NS}">`));
    assert.ok(kml.includes('<name>Viagem 23/11/2026 09:00</name>'));
    assert.ok(kml.includes('<description>Início: 23/11/2026 09:00 · Fim: 23/11/2026 09:01 · Duração: 2 min · Distância pelo GPS: 0,1 km</description>'));
    assert.equal((kml.match(/<LineString>/g) ?? []).length, 2);
    assert.ok(kml.includes('<MultiGeometry><LineString><tessellate>1</tessellate><coordinates>-20,-10 -20,-10.001</coordinates>'));
    assert.deepEqual([...kml.matchAll(/<Placemark><name>([^<]+)<\/name>/g)].map((m) => m[1]), ['Percurso', 'Início', 'Fim']);
    assert.ok(kml.includes('<color>ff407a0f</color>'));
    assert.ok(!tripKml({ id: 7, start: t0, end: t0 + 2250 }, pontos.slice(0, 3)).includes('MultiGeometry'), 'um trecho só: LineString direto');
  });
});

describe('fluxo pelo navegador', () => {
  let apiCtx; let apiUrl; let web; let mapDir; let backupFalso;

  const browser = (cookie) => ({ ...(cookie ? { cookie } : {}), origin: ORIGIN, 'sec-fetch-site': 'same-origin' });
  const cookieOf = (res) => res.headers['set-cookie']?.split(';')[0];
  const field = (html, name) => new RegExp(`name="${name}" value="([^"]+)"`).exec(html)?.[1];
  const post = (url, payload, cookie, headers = browser(cookie)) => web.inject({
    method: 'POST', url, payload: new URLSearchParams(payload).toString(), headers: { ...headers, 'content-type': 'application/x-www-form-urlencoded' },
  });

  async function signIn(username, password) {
    const page = await web.inject({ method: 'GET', url: '/login' });
    return post('/login', { username, password, formToken: field(page.body, 'formToken') });
  }
  const csrfOf = async (cookie, url = '/painel') => field((await web.inject({ method: 'GET', url, headers: { cookie } })).body, '_csrf');

  let adminCookie;
  let adminRecovery = [];   // códigos de recuperação do Super Admin, da troca do autenticador

  before(async () => {
    backupFalso = falsoBackup();
    await new Promise((r) => backupFalso.server.listen(0, '127.0.0.1', r));
    apiCtx = await startApi({ BACKUP_URL: `http://127.0.0.1:${backupFalso.server.address().port}`, BACKUP_API_KEY: BACKUP_KEY });
    mapDir = mkdtempSync(join(tmpdir(), 'obd-mapa-'));
    writeFileSync(join(mapDir, 'brasil.pmtiles'), 'ABCDEFGH');
    apiUrl = await apiCtx.app.listen({ port: 0, host: '127.0.0.1' });
    web = await buildApp({
      logger: false,
      config: loadConfig({ APP_URL: ORIGIN, INTERNAL_API_KEY: KEY, FORM_SECRET: SECRET, API_URL: apiUrl, RATE_LIMIT_FACTOR: '1000', MAP_DATA_DIR: mapDir }),
      // sem internet nos testes: só esta frase conta como vazada
      pwned: async (password) => password === SENHA_VAZADA,
    });
  });
  after(async () => {
    await web.close();
    await apiCtx.app.close();
    await apiCtx.pool.end();
    backupFalso.server.close();
  });

  test('veículos: um card por carro, com os números e o link da página', async () => {
    const { loadVeiculos } = await import('../src/modules/veiculos/routes.js');
    const { cards } = loadVeiculos();
    assert.ok(cards.length >= 1);
    const res = await web.inject({ method: 'GET', url: '/projeto/veiculos' });
    assert.equal(res.statusCode, 200);
    assert.match(res.body, /<h1 class="h2 mb-2">Veículos<\/h1>/);
    for (const c of cards) {
      assert.ok(res.body.includes(`id="carro-${c.slug}"`), c.slug);
      assert.ok(res.body.includes(`href="/projeto/veiculos/${c.slug}"`), c.slug);
    }
    assert.match(res.body, /veiculos\/_modelo/);
    assert.ok(!/class="cbit /.test(res.body), 'a grade de bits fica só na página do carro');
    assert.ok(!/<script(?![^>]*src=)/.test(res.body), 'sem script embutido');
    assert.ok(!/ style=/.test(res.body), 'sem estilo embutido');
  });

  test('veículos: carro desconhecido dá 404 com a lista; o Mapa de conferência leva para cá', async () => {
    for (const url of ['/projeto/veiculos/nao-existe', '/projeto/veiculos/..%2F..%2Fpackage', '/projeto/veiculos/index']) {
      const res = await web.inject({ method: 'GET', url });
      assert.equal(res.statusCode, 404, url);
      assert.match(res.body, /Ainda não há página para esse carro/, url);
    }
    for (const [url, destino] of [['/projeto/conferencia', '/projeto/veiculos'],
      ['/projeto/conferencia/fiat-uno-vivace-2012', '/projeto/veiculos/fiat-uno-vivace-2012#mapa'],
      ['/projeto/conferencia/nao-existe', '/projeto/veiculos']]) {
      const res = await web.inject({ method: 'GET', url });
      assert.equal(res.statusCode, 301, url);
      assert.equal(res.headers.location, destino, url);
    }
  });

  test('veículos: página do carro com as abas, a grade de bits, as medidas, a ligação e as notas', async () => {
    const { loadVeiculo } = await import('../src/modules/veiculos/routes.js');
    const x = loadVeiculo('fiat-uno-vivace-2012');
    const mapa = x.mapa;
    assert.deepEqual(x.abas.map((a) => a.id), ['resumo', 'perfil', 'mapa', 'medidas', 'ligacao', 'notas']);
    assert.equal(x.v.central, 'Magneti Marelli IAW 7GF', 'a ficha se completa pelo perfil');
    const res = await web.inject({ method: 'GET', url: '/projeto/veiculos/fiat-uno-vivace-2012' });
    assert.equal(res.statusCode, 200);
    assert.match(res.body, /class="breadcrumb-item"><a href="\/projeto\/veiculos">/);
    for (const id of ['resumo', 'perfil', 'mapa', 'medidas', 'ligacao', 'notas']) assert.ok(res.body.includes(`id="painel-${id}"`), id);
    assert.match(res.body, /veiculos\/fiat-uno-vivace-2012\/mapa-can\.md/);
    // Abas com endereço pelo tabs.js (data-tabs + data-hash), também na paleta "Ir para…"
    assert.match(res.body, /\/static\/js\/tabs\.js/);
    assert.match(res.body, /class="nav nav-tabs mb-3 veiculo-abas" role="tablist" data-tabs>/);
    assert.match(res.body, /data-hash="mapa"/);
    assert.match(res.body, /href="\/modules\/projeto\/perfis\/fiat_uno_vivace_7gf\.json"/);
    // Notas e ligação em markdown: imagens servidas pelo painel e tabelas no padrão
    assert.match(res.body, /<img class="md-img" src="\/modules\/veiculos\/carros\/fiat-uno-vivace-2012\/img\/pinagem-obd2-uno\.svg"/);
    assert.match(res.body, /<table class="table table-sm table-striped table-hover md-tabela"><thead class="table-dark">/);
    const img = await web.inject({ method: 'GET', url: '/modules/veiculos/carros/fiat-uno-vivace-2012/img/pinagem-obd2-uno.svg' });
    assert.equal(img.statusCode, 200);
    assert.match(res.body, /0x281/);
    assert.match(res.body, /can_rpm/);
    assert.match(res.body, /class="cbit s-nao_verificado"/);
    assert.match(res.body, /thead class="table-dark"/);
    assert.match(res.body, /\/modules\/veiculos\/veiculos\.css/);
    assert.ok(!/<script(?![^>]*src=)/.test(res.body), 'sem script embutido');
    assert.ok(!/ style=/.test(res.body), 'sem estilo embutido');
    // Cada bit da grade tem uma situação e uma letra (a cor nunca é o único sinal)
    for (const i of mapa.ids) for (const b of i.grade) for (const v of b.bits) assert.ok(v.letra, `${i.id} b${b.byte} bit ${v.bit}`);
    assert.equal(mapa.medidas.every((m) => m.badge), true);
  });

  test('veículos: as cópias do painel batem com as pastas (rode scripts/veiculos.mjs)', async () => {
    const { conferir } = await import('../scripts/veiculos.mjs');
    assert.deepEqual(conferir(), { velhos: [], sobrando: [] });
  });

  test('área pública do projeto abre sem login', async () => {
    for (const [url, text] of [['/projeto', 'Universal OBD Dashboard'], ['/sobre', 'Todo mundo pode contribuir'], ['/projeto/placa', 'id="cena"']]) {
      const res = await web.inject({ method: 'GET', url });
      assert.equal(res.statusCode, 200, url);
      assert.ok(res.body.includes(text), url);
      assert.ok(res.body.includes('href="https://github.com/AlanMartines/Universal-OBD-Dashboard"'), url);
      assert.ok(res.body.includes('href="/login"'), url);
      assert.ok(!res.body.includes('app-sidebar'), url);
    }
    const placa = (await web.inject({ method: 'GET', url: '/projeto/placa' })).body;
    for (const src of ['/modules/projeto/modelo3d-dados.js', '/modules/projeto/placa3d.mjs']) {
      assert.ok(placa.includes(`src="${src}?v=`), src);
      assert.equal((await web.inject({ method: 'GET', url: src })).statusCode, 200, src);
    }
    // versão alternativa com o SN65HVD230: outro arquivo de dados; valor desconhecido cai na principal
    const sn65 = (await web.inject({ method: 'GET', url: '/projeto/placa?versao=sn65' })).body;
    assert.ok(sn65.includes('src="/modules/projeto/modelo3d-sn65-dados.js?v=') && sn65.includes('SN65HVD230'));
    assert.equal((await web.inject({ method: 'GET', url: '/modules/projeto/modelo3d-sn65-dados.js' })).statusCode, 200);
    // PCB de fábrica: na versão TJA1050, a do KiCad (dados no modelo principal); com versao=sn65, o exemplo do gerar_pcb.py
    const pcb = (await web.inject({ method: 'GET', url: '/projeto/placa?placa=pcb' })).body;
    assert.ok(pcb.includes('src="/modules/projeto/modelo3d-dados.js?v=') && pcb.includes('data-placa="pcb"') && pcb.includes('KiCad'));
    const pcbSn65 = (await web.inject({ method: 'GET', url: '/projeto/placa?placa=pcb&versao=sn65' })).body;
    assert.ok(pcbSn65.includes('modelo3d-sn65-dados.js') && pcbSn65.includes('data-placa="pcb"') && pcbSn65.includes('placa-pcb/sn65'));
    // placa ilhada no KiCad: visor próprio, o GLB comprimido para quem aceita gzip, e os avisos de solda
    const kicad = (await web.inject({ method: 'GET', url: '/projeto/placa?placa=kicad' })).body;
    assert.ok(kicad.includes('id="cena-kicad"') && kicad.includes('/modules/projeto/placa-kicad.mjs?v=') && !kicad.includes('modelo3d-dados'));
    assert.ok(kicad.includes('data-glb="/modules/projeto/placa-ilhada-kicad.glb?v=') && kicad.includes('G06') && kicad.includes('placa-pcb/ilhada'));
    const gz = await web.inject({ method: 'GET', url: '/modules/projeto/placa-ilhada-kicad.glb', headers: { 'accept-encoding': 'gzip' } });
    assert.equal(gz.statusCode, 200);
    assert.equal(gz.headers['content-encoding'], 'gzip');
    const cru = await web.inject({ method: 'GET', url: '/modules/projeto/placa-ilhada-kicad.glb' });
    assert.equal(cru.statusCode, 200);
    assert.equal(cru.rawPayload.subarray(0, 4).toString(), 'glTF');
    const outra = (await web.inject({ method: 'GET', url: '/projeto/placa?versao=xyz' })).body;
    assert.ok(outra.includes('src="/modules/projeto/modelo3d-dados.js?v=') && !outra.includes('modelo3d-sn65'));
    // Three.js local: só os dois arquivos que o visor importa
    for (const [url, status] of [['/vendor/three/three.module.js', 200], ['/vendor/three/three.core.js', 200], ['/vendor/three/three.cjs', 404]]) {
      assert.equal((await web.inject({ method: 'GET', url })).statusCode, status, url);
    }
    assert.ok((await web.inject({ method: 'GET', url: '/login' })).body.includes('href="/projeto"'));
  });

  test('cabeçalhos de segurança', async () => {
    const res = await web.inject({ method: 'GET', url: '/login' });
    const csp = res.headers['content-security-policy'];
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /script-src 'self'/);
    assert.ok(!csp.includes('unsafe-inline') && !csp.includes('unsafe-eval'));
    assert.match(csp, /frame-ancestors 'none'/);
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.match(res.headers['x-robots-tag'], /noindex/);
    assert.ok(res.headers['strict-transport-security']);
  });

  test('login com honeypot ou sem token de formulário não autentica', async () => {
    const page = await web.inject({ method: 'GET', url: '/login' });
    const creds = { username: ADMIN.username, password: ADMIN.password };
    const bot = await post('/login', { ...creds, formToken: field(page.body, 'formToken'), website: 'http://spam.example' });
    assert.equal(bot.statusCode, 400);
    assert.equal(bot.headers['set-cookie'], undefined);
    assert.equal((await post('/login', creds)).statusCode, 400);
  });

  test('login de outro site é barrado (CSRF de login)', async () => {
    const page = await web.inject({ method: 'GET', url: '/login' });
    const res = await post('/login', { username: ADMIN.username, password: ADMIN.password, formToken: field(page.body, 'formToken') }, null, { origin: 'https://mau.example', 'sec-fetch-site': 'cross-site' });
    assert.equal(res.statusCode, 403);
  });

  test('senha inicial: cookie protegido e troca obrigatória', async () => {
    const res = await signIn(ADMIN.username, ADMIN.password);
    assert.equal(res.statusCode, 303);
    const raw = res.headers['set-cookie'];
    assert.match(raw, /^__Host-obd_session=/);
    assert.match(raw, /HttpOnly/);
    assert.match(raw, /Secure/);
    assert.match(raw, /SameSite=Lax/);
    assert.match(raw, /Path=\//);
    adminCookie = cookieOf(res);
    const panel = await web.inject({ method: 'GET', url: '/painel', headers: { cookie: adminCookie } });
    assert.equal(panel.headers.location, '/meus-dados/senha');
    const csrf = await csrfOf(adminCookie, '/meus-dados/senha');
    // senha que apareceu em vazamentos é recusada antes de chegar à API
    const vazada = await post('/meus-dados/senha', { _csrf: csrf, currentPassword: ADMIN.password, newPassword: SENHA_VAZADA, confirm: SENHA_VAZADA }, adminCookie);
    assert.equal(vazada.statusCode, 400);
    assert.ok(vazada.body.includes('já apareceu em vazamentos'));
    const changed = await post('/meus-dados/senha', { _csrf: csrf, currentPassword: ADMIN.password, newPassword: 'nova frase longa do administrador', confirm: 'nova frase longa do administrador' }, adminCookie);
    assert.equal(changed.statusCode, 303);
    // Super Admin: 2FA obrigatório. Até ativar, tudo leva a Meus Dados, com o formulário já aberto.
    const blocked = await web.inject({ method: 'GET', url: '/painel', headers: { cookie: adminCookie } });
    assert.equal(blocked.headers.location, '/meus-dados#mfa');
    assert.equal((await web.inject({ method: 'GET', url: '/admin', headers: { cookie: adminCookie } })).headers.location, '/meus-dados#mfa');
    const mine = await web.inject({ method: 'GET', url: '/meus-dados', headers: { cookie: adminCookie } });
    assert.equal(mine.statusCode, 200);
    assert.ok(mine.body.includes('<strong>obrigatória</strong>'));
    assert.ok(mine.body.includes('class="collapse show" id="mfa-on"'));
    const start = await post('/meus-dados/2fa/iniciar', { _csrf: field(mine.body, '_csrf'), currentPassword: 'nova frase longa do administrador' }, adminCookie);
    assert.equal(start.headers.location, '/meus-dados/2fa');
    const setup = (await web.inject({ method: 'GET', url: '/meus-dados/2fa', headers: { cookie: adminCookie } })).body;
    const secret = setup.match(/<code class="user-select-all text-break">([A-Z2-7]+)<\/code>/)[1];
    const on = await post('/meus-dados/2fa/ativar', { _csrf: field(setup, '_csrf'), code: codeForStep(secret, stepAt(Date.now())) }, adminCookie);
    assert.equal(on.statusCode, 200);
    assert.equal((await web.inject({ method: 'GET', url: '/painel', headers: { cookie: adminCookie } })).statusCode, 200);
    const after = (await web.inject({ method: 'GET', url: '/meus-dados', headers: { cookie: adminCookie } })).body;
    assert.ok(after.includes('não pode ser desativada') && !after.includes('action="/meus-dados/2fa/desativar"'));
    // Trocar o aplicativo autenticador pelas telas: senha + código atual, QR novo, confirmação.
    assert.ok(after.includes('Trocar o aplicativo autenticador') && after.includes('action="/meus-dados/2fa/trocar"'));
    const errado = await post('/meus-dados/2fa/trocar', { _csrf: field(after, '_csrf'), currentPassword: 'nova frase longa do administrador', code: '000000' }, adminCookie);
    assert.equal(errado.statusCode, 400);
    assert.ok(errado.body.includes('Código incorreto') && errado.body.includes('class="collapse show" id="mfa-swap"'));
    const troca = await post('/meus-dados/2fa/trocar', { _csrf: field(after, '_csrf'), currentPassword: 'nova frase longa do administrador', code: codeForStep(secret, stepAt(Date.now()) + 1) }, adminCookie);
    assert.equal(troca.headers.location, '/meus-dados/2fa');
    const novo = (await web.inject({ method: 'GET', url: '/meus-dados/2fa', headers: { cookie: adminCookie } })).body;
    assert.ok(novo.includes('Confirmar a troca') && novo.includes('continua valendo'));
    const segredoNovo = novo.match(/<code class="user-select-all text-break">([A-Z2-7]+)<\/code>/)[1];
    assert.notEqual(segredoNovo, secret);
    const confirmada = await post('/meus-dados/2fa/ativar', { _csrf: field(novo, '_csrf'), code: codeForStep(segredoNovo, stepAt(Date.now())) }, adminCookie);
    assert.equal(confirmada.statusCode, 200);
    adminRecovery = [...confirmada.body.matchAll(/<li>([A-Z0-9-]{8,})<\/li>/g)].map((m) => m[1]);
    assert.equal(adminRecovery.length, 10);
    assert.equal((await web.inject({ method: 'GET', url: '/painel', headers: { cookie: adminCookie } })).statusCode, 200);
    // Ação crítica com a senha confirmada há mais de 10 min: confirma (senha + código) e volta para a página.
    const tokenDoCookie = decodeURIComponent(adminCookie.split('=').slice(1).join('=').split(';')[0]);
    await apiCtx.pool.query(`UPDATE sessions SET reauth_at = now() - interval '11 minutes' WHERE token_hash = $1`, [createHash('sha256').update(tokenDoCookie).digest()]);
    const paginaAdmin = (await web.inject({ method: 'GET', url: '/admin', headers: { cookie: adminCookie } })).body;
    const pede = await post('/admin/2fa-donos', { _csrf: field(paginaAdmin, '_csrf'), required: 'true' }, adminCookie, { ...browser(adminCookie), referer: `${ORIGIN}/admin?ok=signup_updated` });
    assert.equal(pede.headers.location, '/confirmar-senha?volta=%2Fadmin');
    const confirma = (await web.inject({ method: 'GET', url: pede.headers.location, headers: { cookie: adminCookie } })).body;
    assert.ok(confirma.includes('Confirme sua senha') && confirma.includes('name="code"') && confirma.includes('name="volta" value="/admin"'));
    const errada = await post('/confirmar-senha', { _csrf: field(confirma, '_csrf'), volta: '/admin', password: 'nova frase longa do administrador', code: '000000' }, adminCookie);
    assert.equal(errada.statusCode, 400);
    assert.ok(errada.body.includes('Senha ou código incorretos'));
    const fora = await post('/confirmar-senha', { _csrf: field(confirma, '_csrf'), volta: '//site-mau.example/x', password: 'nova frase longa do administrador', code: codeForStep(segredoNovo, stepAt(Date.now()) + 1) }, adminCookie);
    assert.equal(fora.headers.location, '/painel?ok=reauth_ok');   // volta para fora do painel é recusada
    const libera = await post('/admin/2fa-donos', { _csrf: field(paginaAdmin, '_csrf'), required: 'false' }, adminCookie);
    assert.equal(libera.headers.location, '/admin?ok=mfa_admins_updated');
    // Ajuste dos donos de conta na Administração: liga e desliga.
    const adminPage = (await web.inject({ method: 'GET', url: '/admin', headers: { cookie: adminCookie } })).body;
    assert.ok(adminPage.includes('2FA dos donos de conta') && adminPage.includes('Exigir dos donos de conta'));
    const toggled = await post('/admin/2fa-donos', { _csrf: field(adminPage, '_csrf'), required: 'true' }, adminCookie);
    assert.equal(toggled.headers.location, '/admin?ok=mfa_admins_updated');
    const now = (await web.inject({ method: 'GET', url: '/admin', headers: { cookie: adminCookie } })).body;
    assert.ok(now.includes('Tornar opcional') && now.includes('2FA obrigatória para os donos de conta'));
    await post('/admin/2fa-donos', { _csrf: field(now, '_csrf'), required: 'false' }, adminCookie);
  });

  test('POST sem token CSRF ou de outra origem é recusado', async () => {
    const csrf = await csrfOf(adminCookie);
    assert.equal((await post('/dispositivos', { name: 'Sem token' }, adminCookie)).statusCode, 403);
    assert.equal((await post('/dispositivos', { name: 'Token errado', _csrf: 'x' }, adminCookie)).statusCode, 403);
    const cross = await post('/dispositivos', { name: 'Cruzado', _csrf: csrf }, adminCookie, { cookie: adminCookie, origin: 'https://mau.example', 'sec-fetch-site': 'cross-site' });
    assert.equal(cross.statusCode, 403);
  });

  test('scripts e bibliotecas revalidam a cada página; imagens ficam no cache', async () => {
    for (const url of ['/vendor/maplibre/maplibre-gl.mjs', '/vendor/maplibre/maplibre-gl-worker.mjs', '/vendor/chartjs/chart.umd.min.js',
      '/modules/devices/route.js', '/static/js/tabs.js']) {
      const first = await web.inject({ method: 'GET', url });
      assert.equal(first.statusCode, 200, url);
      assert.equal(first.headers['cache-control'], 'no-cache', url);
      assert.ok(first.headers.etag, url);
      // Sem mudança, a conferência custa só um 304, sem baixar de novo
      const again = await web.inject({ method: 'GET', url, headers: { 'if-none-match': first.headers.etag } });
      assert.equal(again.statusCode, 304, url);
    }
    const icon = await web.inject({ method: 'GET', url: '/assets/favicons/favicon.svg' });
    assert.match(icon.headers['cache-control'], /max-age=604800/);
  });

  test('sem sessão vai para o login; sessão inválida limpa o cookie', async () => {
    assert.equal((await web.inject({ method: 'GET', url: '/painel' })).headers.location, '/login');
    const bad = await web.inject({ method: 'GET', url: '/painel', headers: { cookie: '__Host-obd_session=invalida-invalida-invalida' } });
    assert.equal(bad.headers.location, '/login');
  });

  test('rotas internas e outras da API não são publicadas', async () => {
    for (const url of ['/internal/signup', '/api/v1/ingest', '/api/v1/devices', '/api/v1/devices/pair', '/.env']) {
      assert.equal((await web.inject({ method: 'GET', url })).statusCode, 404, url);
    }
    assert.ok([403, 404].includes((await web.inject({ method: 'POST', url: '/internal/auth/login', payload: {} })).statusCode));
  });

  test('PWA: manifesto, service worker, página sem conexão e pré-carregamento', async () => {
    const manifest = await web.inject({ method: 'GET', url: '/manifest.webmanifest' });
    assert.equal(manifest.statusCode, 200);
    assert.match(manifest.headers['content-type'], /manifest\+json/);
    assert.equal(manifest.json().start_url, '/painel');
    for (const icon of manifest.json().icons) assert.equal((await web.inject({ method: 'GET', url: icon.src })).statusCode, 200, icon.src);
    const sw = await web.inject({ method: 'GET', url: '/sw.js' });
    assert.equal(sw.statusCode, 200);
    assert.match(sw.headers['content-type'], /javascript/);
    assert.equal((await web.inject({ method: 'GET', url: '/offline' })).statusCode, 200);
    assert.equal((await web.inject({ method: 'GET', url: '/static/css/offline.css' })).statusCode, 200);
    const login = await web.inject({ method: 'GET', url: '/login' });
    assert.equal(login.headers['speculation-rules'], '"/speculation-rules.json"');
    assert.match(login.headers['content-security-policy'], /manifest-src 'self'/);
    assert.equal((await web.inject({ method: 'GET', url: '/speculation-rules.json' })).statusCode, 200);
    // Indicador "Ao vivo": só com login
    assert.notEqual((await web.inject({ method: 'GET', url: '/painel/ao-vivo' })).statusCode, 200);
  });

  test('arquivos fora da lista permitida não são servidos', async () => {
    assert.equal((await web.inject({ method: 'GET', url: '/vendor/bootstrap/css/bootstrap.min.css' })).statusCode, 200);
    assert.equal((await web.inject({ method: 'GET', url: '/vendor/chartjs/chart.umd.min.js' })).statusCode, 200);
    assert.equal((await web.inject({ method: 'GET', url: '/vendor/inter/inter-latin-wght-normal.woff2' })).statusCode, 200);
    assert.notEqual((await web.inject({ method: 'GET', url: '/vendor/inter/inter-greek-wght-normal.woff2' })).statusCode, 200);
    assert.notEqual((await web.inject({ method: 'GET', url: '/vendor/bootstrap/js/index.js' })).statusCode, 200);
    assert.notEqual((await web.inject({ method: 'GET', url: '/static/../src/config.js' })).statusCode, 200);
    assert.notEqual((await web.inject({ method: 'GET', url: '/static/..%2f..%2fpackage.json' })).statusCode, 200);
  });

  test('fluxo completo: pareia, envia pela rota pública e vê no painel', async () => {
    const csrf = await csrfOf(adminCookie);
    const created = await post('/dispositivos', { name: 'Celular <b>x</b> & cia', _csrf: csrf }, adminCookie);
    // O nome com < > é recusado pela API; a tela responde com erro e não reflete o HTML.
    assert.equal(created.statusCode, 400);
    assert.ok(!created.body.includes('<b>x</b>'));

    const ok = await post('/dispositivos', { name: 'Celular "do" carro & cia', _csrf: csrf }, adminCookie);
    assert.equal(ok.statusCode, 200);
    const code = /font-monospace mb-2">([A-Z0-9-]+)</.exec(ok.body)[1];

    const reg = await web.inject({
      method: 'POST', url: '/api/v1/devices/register',
      payload: { code, installationId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', appVersion: '1.0.0' },
    });
    assert.equal(reg.statusCode, 200);
    const { deviceToken, deviceId } = reg.json();

    const denied = await web.inject({ method: 'POST', url: '/api/v1/telemetry', payload: { samples: [sample(1)] } });
    assert.equal(denied.statusCode, 401);
    const sent = await web.inject({
      method: 'POST', url: '/api/v1/telemetry', headers: { authorization: `Bearer ${deviceToken}` }, payload: { samples: [sample(1)] },
    });
    assert.deepEqual(sent.json(), { received: 1, stored: 1, rejected: 0 });

    // Saúde do ESP32 e correções do percurso: passam pelo painel como as outras rotas do aparelho
    const doAparelho = (url, payload, headers = { authorization: `Bearer ${deviceToken}` }) => web.inject({ method: 'POST', url, headers, payload });
    const saude = await doAparelho('/api/v1/device-status', { appVersion: '0.9.135', adapter: { firmware: '3.2', bitrateKbps: 50, bitrateMode: 'auto' } });
    assert.equal(saude.statusCode, 200, saude.body);
    const correcoes = await doAparelho('/api/v1/track-corrections', { corrections: [] });
    assert.notEqual(correcoes.statusCode, 502, correcoes.body);
    assert.equal((await doAparelho('/api/v1/device-status', { appVersion: '0.9.135' }, {})).statusCode, 401);
    assert.equal((await doAparelho('/api/v1/track-corrections', { corrections: [] }, {})).statusCode, 401);

    const panel = await web.inject({ method: 'GET', url: '/painel', headers: { cookie: adminCookie } });
    assert.ok(panel.body.includes('&quot;do&quot; carro &amp; cia'));
    assert.ok(!panel.body.includes('"do" carro'));
    // Ação principal à vista e o resto no menu ⋯ (C4), com o token nos formulários de dentro
    assert.match(panel.body, /class="dropdown-item" type="submit"><i class="fa-solid fa-qrcode fa-fw" aria-hidden="true"><\/i>Novo código de pareamento/);
    assert.match(panel.body, /class="dropdown-item text-danger" type="submit"><i class="fa-solid fa-trash fa-fw" aria-hidden="true"><\/i>Apagar com dados/);
    assert.ok(!panel.body.includes('name="_csrf" value=""'));

    const page = await web.inject({ method: 'GET', url: `/dispositivos/${deviceId}`, headers: { cookie: adminCookie } });
    assert.match(page.body, /id="fuel-title"/);
    const newCode = await post(`/dispositivos/${deviceId}/novo-codigo`, { _csrf: await csrfOf(adminCookie) }, adminCookie);
    assert.equal(newCode.statusCode, 200);
    assert.match(newCode.body, /Novo código de pareamento/);
    assert.match(newCode.body, /font-monospace mb-2">[A-Z0-9-]+</);
    assert.match(page.body, /data-hash="viagens"/);
    assert.match(page.body, /data-hash="falhas"/);
    // Seis abas com sub-abas: os endereços antigos continuam (o #relatorios leva ao Resumo, que tem o gráfico)
    for (const h of ['consumo', 'diagnostico', 'resumo', 'abastecimentos', 'saude', 'historico', 'manutencao']) assert.match(page.body, new RegExp(`data-hash="${h}"`));
    assert.match(page.body, /data-hash="resumo" data-hash-alias="relatorios"/);
    assert.doesNotMatch(page.body, /id="pane-reports"|reports\.js/);
    assert.match(page.body, /id="por-mes"/);
    // Período do Histórico pela parcial {{> periodo}} (sem os botões data-minutes)
    assert.match(page.body, /id="chart-range" data-periodo/);
    assert.doesNotMatch(page.body, /data-minutes=/);
    // Arquivos do painel com versão no endereço: depois de atualizar, o navegador busca o novo
    assert.match(page.body, /src="\/static\/js\/theme\.js\?v=[0-9a-z]+"/);
    assert.match(page.body, /href="\/modules\/devices\/devices\.css\?v=[0-9a-z]+"/);
    assert.match(page.body, /src="\/vendor\/chartjs\/chart\.umd\.min\.js"/);
    assert.match(page.body, /Nenhum abastecimento ainda/);
    assert.equal(page.statusCode, 200);
    // A leitura inicial fica em atributo: dentro de <script>, o escape impediria o JSON.parse.
    assert.match(page.body, /id="latest-data" hidden data-sample="[^"]*&quot;rpm&quot;/);
    // Sem pneus pareados, a aba Pneus não aparece; com o retrato ao vivo do app, aparece com o gráfico
    assert.doesNotMatch(page.body, /data-hash="pneus"/);
    const wheel = (pos, kpa) => ({ pos, kpa, tempC: 22, battV: 2.9, battPct: null, ageMs: 3000, alarm: false, leak: false, lossKpaDay: null, spark: [] });
    const vivo = await doAparelho('/api/v1/live', { ts: Date.now(), metrics: { rpm: 900 }, tires: { unit: 'psi', targetKpa: { front: 206.8, rear: 206.8 }, wheels: [wheel('FL', 207), wheel('RL', 170)] } });
    assert.equal(vivo.statusCode, 200, vivo.body);
    const comPneus = await web.inject({ method: 'GET', url: `/dispositivos/${deviceId}`, headers: { cookie: adminCookie } });
    assert.match(comPneus.body, /data-hash="pneus"/);
    assert.match(comPneus.body, /Traseiro esq\./);
    assert.match(comPneus.body, /Muito baixa|Baixa/);
    assert.match(comPneus.body, /data-tires="[^"]*&quot;labels&quot;/);
    assert.match(comPneus.body, /src="\/modules\/devices\/tires\.js\?v=[0-9a-z]+"/);
    // Item do óleo pela rota pública: a aba Manutenção mostra o óleo colocado e o aviso de fora do manual
    const maint = await web.inject({
      method: 'POST', url: '/api/v1/maintenance', headers: { authorization: `Bearer ${deviceToken}` },
      payload: {
        items: [{ id: 1, name: 'Troca de óleo', intervalKm: 10000, intervalMonths: 12, wear: 'engine_oil', oilViscosity: '5W-30', oilApiMin: 'SL' }],
        records: [{ id: 1, itemId: 1, ts: Date.now() - 864e5, odometerKm: 1000, oilViscosity: '5W-30', oilBase: 'sintetico', oilApi: 'SJ' }],
      },
    });
    assert.equal(maint.statusCode, 200);
    const comOleo = await web.inject({ method: 'GET', url: `/dispositivos/${deviceId}`, headers: { cookie: adminCookie } });
    assert.match(comOleo.body, /Vida do óleo/);
    assert.match(comOleo.body, /sem dados do motor/);
    assert.match(comOleo.body, /Óleo colocado/);
    assert.match(comOleo.body, /Classificação API<\/dt><dd class="mb-0">SJ/);
    assert.match(comOleo.body, /Sintético/);
    assert.match(comOleo.body, /O manual pede 5W-30 API SL ou superior\./);
    assert.match(comOleo.body, /src="\/modules\/devices\/maintenance\.js\?v=/);
    const hist = await web.inject({ method: 'GET', url: `/dispositivos/${deviceId}/historico?metric=rpm&hours=1`, headers: { cookie: adminCookie } });
    assert.equal(hist.json().points.length, 1);
  });

  test('modal de dispositivo: responde JSON, informa pareamento e lista tem botão de visualizar', async () => {
    const csrf = await csrfOf(adminCookie);
    const made = await web.inject({
      method: 'POST', url: '/dispositivos', payload: new URLSearchParams({ _csrf: csrf, name: 'Pelo modal' }).toString(),
      headers: { ...browser(adminCookie), 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    });
    assert.equal(made.statusCode, 200);
    const { id, pairingCode } = made.json();
    const state = () => web.inject({ method: 'GET', url: `/dispositivos/${id}/estado`, headers: { cookie: adminCookie } });
    assert.deepEqual((await state()).json(), { paired: false });
    await web.inject({ method: 'POST', url: '/api/v1/devices/register', payload: { code: pairingCode, installationId: 'abababab-abab-4bab-8bab-abababababab' } });
    assert.deepEqual((await state()).json(), { paired: true });
    const bad = await web.inject({
      method: 'POST', url: '/dispositivos', payload: new URLSearchParams({ _csrf: csrf, name: '<b>x</b>' }).toString(),
      headers: { ...browser(adminCookie), 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    });
    assert.equal(bad.statusCode, 400);
    assert.ok(bad.json().error);
    const panel = await web.inject({ method: 'GET', url: '/painel', headers: { cookie: adminCookie } });
    assert.match(panel.body, /id="add-device-modal"/);
    assert.ok(!panel.body.includes(`<a href="/dispositivos/${id}">`));
    assert.match(panel.body, new RegExp(`btn btn-primary btn-sm" href="/dispositivos/${id}"`));
  });

  test('mapa próprio: arquivo só com sessão, com leitura por trechos e sem sair do servidor', async () => {
    const page = await web.inject({ method: 'GET', url: '/mapa/brasil.pmtiles' });
    assert.equal(page.statusCode, 401);
    const partial = await web.inject({ method: 'GET', url: '/mapa/brasil.pmtiles', headers: { cookie: adminCookie, range: 'bytes=0-3' } });
    assert.equal(partial.statusCode, 206);
    assert.equal(partial.body, 'ABCD');
    assert.equal((await web.inject({ method: 'GET', url: '/mapa/brasil.pmtiles', headers: { cookie: '__Host-obd_session=invalida-invalida-invalida' } })).statusCode, 401);
    assert.notEqual((await web.inject({ method: 'GET', url: '/mapa/../package.json', headers: { cookie: adminCookie } })).statusCode, 200);
    for (const url of ['/vendor/maplibre/maplibre-gl.mjs', '/vendor/maplibre/maplibre-gl-worker.mjs', '/vendor/pmtiles/pmtiles.js', '/vendor/basemaps/basemaps.js']) {
      assert.equal((await web.inject({ method: 'GET', url })).statusCode, 200, url);
    }
  });

  test('corpo inválido na rota do aparelho responde JSON, sem HTML', async () => {
    const res = await web.inject({ method: 'POST', url: '/api/v1/telemetry', headers: { 'content-type': 'application/json' }, payload: '{quebrado' });
    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.json(), { error: 'invalid_request' });
  });

  test('tempo real chega ao navegador pelo SSE', async () => {
    const csrf = await csrfOf(adminCookie);
    const ok = await post('/dispositivos', { name: 'Ao vivo', _csrf: csrf }, adminCookie);
    const code = /font-monospace mb-2">([A-Z0-9-]+)</.exec(ok.body)[1];
    const reg = await web.inject({ method: 'POST', url: '/api/v1/devices/register', payload: { code, installationId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' } });
    const { deviceId, deviceToken } = reg.json();

    const webUrl = await web.listen({ port: 0, host: '127.0.0.1' });
    const abort = new AbortController();
    const stream = await fetch(`${webUrl}/dispositivos/${deviceId}/ao-vivo`, { headers: { cookie: adminCookie }, signal: abort.signal });
    assert.equal(stream.status, 200);
    assert.match(stream.headers.get('content-type'), /text\/event-stream/);
    const reader = stream.body.getReader();
    setTimeout(async () => {
      const posted = await fetch(`${webUrl}/api/v1/telemetry`, {
        method: 'POST', headers: { authorization: `Bearer ${deviceToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ samples: [sample(5, { metrics: { rpm: 1234 } })] }),
      });
      assert.equal(posted.status, 200);
    }, 300);
    let received = '';
    while (!received.includes('"rpm":1234')) {
      const { value, done } = await reader.read();
      assert.equal(done, false, `fluxo encerrou sem a amostra: ${received}`);
      received += Buffer.from(value).toString();
    }
    assert.match(received, /event: sample/);
    abort.abort();
  });

  test('sair da página durante a conexão ao vivo não prende vagas', async () => {
    const csrf = await csrfOf(adminCookie);
    const ok = await post('/dispositivos', { name: 'Vagas', _csrf: csrf }, adminCookie);
    const code = /font-monospace mb-2">([A-Z0-9-]+)</.exec(ok.body)[1];
    const reg = await web.inject({ method: 'POST', url: '/api/v1/devices/register', payload: { code, installationId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' } });
    const { deviceId } = reg.json();
    const webUrl = web.server.listening ? `http://127.0.0.1:${web.server.address().port}` : await web.listen({ port: 0, host: '127.0.0.1' });
    for (let i = 0; i < 8; i += 1) {
      const abort = new AbortController();
      setTimeout(() => abort.abort(), i % 2 ? 1 : 150);
      await fetch(`${webUrl}/dispositivos/${deviceId}/ao-vivo`, { headers: { cookie: adminCookie }, signal: abort.signal }).then((r) => r.body.cancel()).catch(() => {});
      await new Promise((resolve) => { setTimeout(resolve, 60); });
    }
    const final = await fetch(`${webUrl}/dispositivos/${deviceId}/ao-vivo`, { headers: { cookie: adminCookie }, signal: AbortSignal.timeout(2000) });
    assert.equal(final.status, 200);
    await final.body.cancel();
  });

  test('Meus Dados: foto por envio real, iniciais, e foto só com login', async () => {
    const page = await web.inject({ method: 'GET', url: '/meus-dados', headers: { cookie: adminCookie } });
    assert.match(page.body, /sidebar-avatar[\s\S]*?<span aria-hidden="true">[A-Z?]+<\/span>/);
    const csrf = field(page.body, '_csrf');
    // PNG válido de 1 × 1.
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEBgIApD5fRAAAAABJRU5ErkJggg==', 'base64');
    const send2 = (content, filename) => {
      const b = 'limite-do-teste';
      const payload = Buffer.concat([
        Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="_csrf"\r\n\r\n${csrf}\r\n--${b}\r\nContent-Disposition: form-data; name="avatar"; filename="${filename}"\r\nContent-Type: image/png\r\n\r\n`),
        content,
        Buffer.from(`\r\n--${b}--\r\n`),
      ]);
      return web.inject({ method: 'POST', url: '/meus-dados/foto', payload, headers: { ...browser(adminCookie), 'content-type': `multipart/form-data; boundary=${b}` } });
    };
    const fake = await send2(Buffer.from('<svg onload="alert(1)"/>'), 'foto.png');
    assert.equal(fake.statusCode, 400);
    assert.equal((await send2(png, 'foto.png')).statusCode, 303);
    const after2 = await web.inject({ method: 'GET', url: '/painel', headers: { cookie: adminCookie } });
    const src = /src="(\/meus-dados\/foto\?v=\d+)"/.exec(after2.body)[1];
    const img = await web.inject({ method: 'GET', url: src, headers: { cookie: adminCookie } });
    assert.equal(img.headers['content-type'], 'image/webp');
    assert.match(img.headers['cache-control'], /private/);
    assert.equal((await web.inject({ method: 'GET', url: src })).headers.location, '/login');
    const noCsrf = await post('/meus-dados/foto/remover', {}, adminCookie);
    assert.equal(noCsrf.statusCode, 403);
    assert.equal((await post('/meus-dados/foto/remover', { _csrf: csrf }, adminCookie)).statusCode, 303);
  });

  test('foto acima do limite volta à tela com mensagem, sem página de erro', async () => {
    const page = await web.inject({ method: 'GET', url: '/meus-dados', headers: { cookie: adminCookie } });
    const csrf = field(page.body, '_csrf');
    const b = 'limite-grande';
    const payload = Buffer.concat([
      Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="_csrf"\r\n\r\n${csrf}\r\n--${b}\r\nContent-Disposition: form-data; name="avatar"; filename="g.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`),
      Buffer.alloc(5 * 1024 * 1024 + 10),
      Buffer.from(`\r\n--${b}--\r\n`),
    ]);
    const res = await web.inject({ method: 'POST', url: '/meus-dados/foto', payload, headers: { ...browser(adminCookie), 'content-type': `multipart/form-data; boundary=${b}` } });
    assert.equal(res.statusCode, 303);
    assert.equal(res.headers.location, '/meus-dados?erro=image_too_large');
    const shown = await web.inject({ method: 'GET', url: res.headers.location, headers: { cookie: adminCookie } });
    assert.match(shown.body, /passa de 5 MB/);
    const injected = await web.inject({ method: 'GET', url: `/meus-dados?erro=${encodeURIComponent('<script>x</script>')}&aviso=${encodeURIComponent('<b>x</b>')}`, headers: { cookie: adminCookie } });
    assert.ok(!injected.body.includes('<script>x') && !injected.body.includes('<b>x</b>'));
  });

  test('formulários carregam validação e medidor com arquivos locais', async () => {
    const page = await web.inject({ method: 'GET', url: '/meus-dados', headers: { cookie: adminCookie } });
    assert.match(page.body, /data-password-meter="newPassword"/);
    assert.match(page.body, /id="current-email"/);
    for (const url of ['/vendor/jquery/jquery.min.js', '/vendor/jquery-validation/jquery.validate.min.js', '/static/js/forms.js']) {
      assert.match(page.body, new RegExp(`src="${url}(\\?v=[0-9a-z]+)?"`));
      assert.equal((await web.inject({ method: 'GET', url })).statusCode, 200, url);
    }
    assert.notEqual((await web.inject({ method: 'GET', url: '/vendor/jquery/jquery.js' })).statusCode, 200);
  });

  test('link de e-mail: abrir não altera nada; confirmar exige a mesma origem', async () => {
    const opened = await web.inject({ method: 'GET', url: '/meus-dados/email/confirmar?token=token-invalido-de-teste-1234567890' });
    assert.equal(opened.statusCode, 200);
    assert.match(opened.body, /name="token" value="token-invalido-de-teste-1234567890"/);
    const cross = await post('/meus-dados/email/confirmar', { token: 'token-invalido-de-teste-1234567890' }, null, { origin: 'https://mau.example', 'sec-fetch-site': 'cross-site' });
    assert.equal(cross.statusCode, 403);
    const bad = await post('/meus-dados/email/confirmar', { token: 'token-invalido-de-teste-1234567890' });
    assert.equal(bad.statusCode, 400);
    const xss = await web.inject({ method: 'GET', url: `/meus-dados/email/confirmar?token=${encodeURIComponent('"><script>alert(1)</script>')}` });
    assert.ok(!xss.body.includes('<script>alert(1)'));
  });

  test('perfis: tela do Admin e do Usuário; Super Admin escolhe a conta', async () => {
    const enter = async (username, password, newPassword) => {
      const cookie = cookieOf(await signIn(username, password));
      const c = await csrfOf(cookie, '/meus-dados/senha');
      await post('/meus-dados/senha', { _csrf: c, currentPassword: password, newPassword, confirm: newPassword }, cookie);
      return cookie;
    };
    const senhaDe = (body) => /user-select-all[^"]*">([^<]+)</.exec(body)[1];
    const csrf = await csrfOf(adminCookie);
    const superPage = await web.inject({ method: 'GET', url: '/admin', headers: { cookie: adminCookie } });
    assert.match(superPage.body, /name="accountId"/);
    assert.match(superPage.body, /Auditoria recente/);
    const semConta = await post('/admin/usuarios', { _csrf: csrf, username: 'semconta', role: 'user', accountId: '' }, adminCookie);
    assert.equal(semConta.statusCode, 400);
    assert.match(semConta.body, /Escolha a conta/);

    const madeAdmin = await post('/admin/usuarios', { _csrf: csrf, username: 'contadono', role: 'admin' }, adminCookie);
    const donoCookie = await enter('contadono', senhaDe(madeAdmin.body), 'uma frase longa para esta conta');
    // Mapas é só do Super Admin: o Admin (dono de conta) não vê o item nem abre a página.
    assert.equal((await web.inject({ method: 'GET', url: '/admin/mapas', headers: { cookie: donoCookie } })).statusCode, 403);
    assert.doesNotMatch((await web.inject({ method: 'GET', url: '/painel', headers: { cookie: donoCookie } })).body, /href="\/admin\/mapas"/);
    const donoPage = await web.inject({ method: 'GET', url: '/admin', headers: { cookie: donoCookie } });
    assert.equal(donoPage.statusCode, 200);
    assert.ok(!donoPage.body.includes('name="accountId"'));
    assert.ok(!donoPage.body.includes('Auditoria recente'));
    assert.ok(!donoPage.body.includes('Cadastro público'));
    // Notas do projeto: públicas, como o resto da área do projeto; o endereço antigo redireciona
    const notas = await web.inject({ method: 'GET', url: '/projeto/notas' });
    assert.equal(notas.statusCode, 200);
    assert.match(notas.body, /Notas do projeto/);
    assert.match(notas.body, /\/modules\/notas\/fluxo\.svg/);
    assert.match(superPage.body, /href="\/projeto\/notas"/);
    assert.match(donoPage.body, /href="\/projeto\/notas"/);
    const antiga = await web.inject({ method: 'GET', url: '/admin/notas' });
    assert.equal(antiga.statusCode, 301);
    assert.equal(antiga.headers.location, '/projeto/notas');
    assert.equal((await web.inject({ method: 'GET', url: '/modules/notas/fluxo.svg' })).statusCode, 200);

    const donoCsrf = await csrfOf(donoCookie);
    const madeUser = await post('/admin/usuarios', { _csrf: donoCsrf, username: 'atendimento', role: 'user' }, donoCookie);
    const cookie = await enter('atendimento', senhaDe(madeUser.body), 'uma frase longa para esta conta');
    const denied = await web.inject({ method: 'GET', url: '/admin', headers: { cookie } });
    assert.equal(denied.statusCode, 403);
    assert.ok(!denied.body.includes('href="/admin"'));
    const panel = await web.inject({ method: 'GET', url: '/painel', headers: { cookie } });
    assert.ok(!panel.body.includes('action="/dispositivos"'));
    assert.ok(!panel.body.includes('Revogar'));
    const conta = await web.inject({ method: 'GET', url: '/meus-dados', headers: { cookie } });
    assert.ok(!conta.body.includes('action="/meus-dados/excluir"'));
  });

  test('mecânico e link da oficina: só leitura, só o veículo liberado, sem localização', async () => {
    const enter = async (username, password, newPassword) => {
      const cookie = cookieOf(await signIn(username, password));
      const c = await csrfOf(cookie, '/meus-dados/senha');
      await post('/meus-dados/senha', { _csrf: c, currentPassword: password, newPassword, confirm: newPassword }, cookie);
      return cookie;
    };
    const senhaDe = (body) => /user-select-all[^"]*">([^<]+)</.exec(body)[1];
    const madeAdmin = await post('/admin/usuarios', { _csrf: await csrfOf(adminCookie), username: 'donoficina', role: 'admin' }, adminCookie);
    const dono = await enter('donoficina', senhaDe(madeAdmin.body), 'uma frase longa para esta conta');
    const sessao = dono.slice(dono.indexOf('=') + 1);
    const carro = await pairDevice(apiCtx.app, sessao, 'abababab-1111-4111-8111-abababababab');
    const outro = await pairDevice(apiCtx.app, sessao, 'abababab-2222-4222-8222-abababababab');
    await send(apiCtx.app, carro.deviceToken, [sample(1, { gps: { lat: -10, lon: -20 } })]);

    // Conta de mecânico: o dono marca os veículos e o prazo
    const admin = await web.inject({ method: 'GET', url: '/admin', headers: { cookie: dono } });
    assert.match(admin.body, /<option value="mechanic">Mecânico \(oficina\)<\/option>/);
    assert.match(admin.body, new RegExp(`name="deviceIds" value="${carro.id}"`));
    const feito = await post('/admin/usuarios', { _csrf: field(admin.body, '_csrf'), username: 'mecoficina', role: 'mechanic', deviceIds: carro.id, accessDays: '30' }, dono);
    assert.equal(feito.statusCode, 200);
    const mec = await enter('mecoficina', senhaDe(feito.body), 'uma frase longa do mecanico');
    const painel = await web.inject({ method: 'GET', url: '/painel', headers: { cookie: mec } });
    assert.ok(painel.body.includes(`/dispositivos/${carro.id}`));
    assert.ok(!painel.body.includes(`/dispositivos/${outro.id}`));
    assert.match(painel.body, /Mecânico/);
    assert.match(painel.body, /Acesso até/);
    const visto = await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}`, headers: { cookie: mec } });
    assert.equal(visto.statusCode, 200);
    assert.ok(!visto.body.includes('id="pane-route"'));
    assert.match(visto.body, /não é compartilhada com a oficina/);
    assert.ok(!visto.body.includes('id="oficina"'));
    assert.equal((await web.inject({ method: 'GET', url: `/dispositivos/${outro.id}`, headers: { cookie: mec } })).statusCode, 404);
    assert.equal((await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}/ficha`, headers: { cookie: mec } })).statusCode, 200);
    assert.equal((await web.inject({ method: 'GET', url: `/dispositivos/${outro.id}/ficha`, headers: { cookie: mec } })).statusCode, 404);
    assert.equal((await web.inject({ method: 'GET', url: '/admin', headers: { cookie: mec } })).statusCode, 403);
    const lista = await web.inject({ method: 'GET', url: '/admin', headers: { cookie: dono } });
    // Acesso do mecânico: "Editar acesso" no menu ⋯ da linha abre o modal com a escolha múltipla e o prazo
    assert.ok(!lista.body.includes('Mecânicos: veículos e prazo'), 'a seção separada saiu');
    assert.match(lista.body, /data-bs-target="#mec-modal-[0-9a-f-]+"[^>]*>.*Editar acesso/);
    assert.match(lista.body, /id="mec-modal-[0-9a-f-]+"[\s\S]*?data-multi-escolha[\s\S]*?name="deviceIds"[\s\S]*?name="accessDays"/);
    assert.match(lista.body, /class="dropdown-item text-danger" type="submit"><i class="fa-solid fa-trash/);
    assert.ok(!lista.body.includes('name="_csrf" value=""'), 'o token chega aos formulários dentro do menu ⋯ (@root.csrf)');

    // Link temporário: aparece uma vez, abre sem login e cai quando o dono cancela
    const doDono = await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}`, headers: { cookie: dono } });
    assert.match(doDono.body, /id="oficina"/);
    const gerado = await post(`/dispositivos/${carro.id}/oficina`, { _csrf: field(doDono.body, '_csrf'), days: '3', label: 'Oficina do Zé' }, dono);
    assert.equal(gerado.statusCode, 200);
    const url = /value="(https:\/\/[^"]+\/oficina\/[A-Za-z0-9_-]+)"/.exec(gerado.body)[1];
    assert.match(gerado.body, /wa\.me/);
    const caminho = new URL(url).pathname;
    const aberto = await web.inject({ method: 'GET', url: caminho });
    assert.equal(aberto.statusCode, 303);
    assert.equal(aberto.headers.location, `/dispositivos/${carro.id}`);
    const oficina = cookieOf(aberto);
    const pelaOficina = await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}`, headers: { cookie: oficina } });
    assert.equal(pelaOficina.statusCode, 200);
    assert.ok(!pelaOficina.body.includes('id="pane-route"'));
    assert.match(pelaOficina.body, /Oficina \(link\)/);
    assert.ok(!pelaOficina.body.includes('href="/meus-dados"'));
    const conta = await web.inject({ method: 'GET', url: '/meus-dados', headers: { cookie: oficina } });
    assert.equal(conta.headers.location, '/painel');
    const invalido = await web.inject({ method: 'GET', url: `/oficina/${'x'.repeat(43)}` });
    assert.equal(invalido.statusCode, 404);
    assert.match(invalido.body, /venceu, foi cancelado/);
    const comLink = await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}#oficina`, headers: { cookie: dono } });
    const acao = /action="(\/dispositivos\/[^"]+\/oficina\/[0-9a-f-]+\/cancelar)"/.exec(comLink.body)[1];
    const cancelado = await post(acao, { _csrf: field(comLink.body, '_csrf') }, dono);
    assert.equal(cancelado.statusCode, 303);
    const depois = await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}`, headers: { cookie: oficina } });
    assert.notEqual(depois.statusCode, 200);
    assert.equal((await web.inject({ method: 'GET', url: caminho })).statusCode, 404);
  });

  test('página da viagem: nota de direção, eventos e corridas; quadro Desempenho no veículo', async () => {
    const enter = async (username, password, newPassword) => {
      const cookie = cookieOf(await signIn(username, password));
      const c = await csrfOf(cookie, '/meus-dados/senha');
      await post('/meus-dados/senha', { _csrf: c, currentPassword: password, newPassword, confirm: newPassword }, cookie);
      return cookie;
    };
    const senhaDe = (body) => /user-select-all[^"]*">([^<]+)</.exec(body)[1];
    const feito = await post('/admin/usuarios', { _csrf: await csrfOf(adminCookie), username: 'donodirecao', role: 'admin' }, adminCookie);
    const dono = await enter('donodirecao', senhaDe(feito.body), 'uma frase longa para esta outra conta');
    const carro = await pairDevice(apiCtx.app, dono.slice(dono.indexOf('=') + 1), 'edededed-1111-4111-8111-edededededed');
    const agora = Date.now();
    const gps = { lat: -10, lon: -20, accuracyM: 4 };
    await send(apiCtx.app, carro.deviceToken, [
      sample(1, { ts: agora - 9000, tripId: 8, metrics: { speed: 40 }, gps }),
      sample(2, { ts: agora - 8000, tripId: 8, metrics: { speed: 50, 'event.type': 1, 'event.g': 0.46, 'event.kmh': 52 }, gps }),
      sample(3, { ts: agora - 7000, tripId: 8, metrics: { speed: 60, 'perf.0-100': 15.2, 'perf.100-0': 3.6, 'perf.100-0.m': 46 }, gps }),
      sample(4, { ts: agora - 6000, tripId: 8, metrics: { speed: 30, 'drive.score': 72, 'drive.rpa': 0.25, 'drive.p.rpa': 18.1, 'drive.idlePct': 20, 'drive.p.idle': 1.4, 'drive.p.events': 5, 'drive.events': 1 }, gps }),
    ]);
    const pagina = await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}/viagens/8`, headers: { cookie: dono } });
    assert.equal(pagina.statusCode, 200);
    assert.match(pagina.body, /Direção econômica/);
    assert.match(pagina.body, />72<\/span><small class="text-body-secondary">\/100/);
    // Motivos pelo maior desconto, com os nomes do app
    const motivos = [...pagina.body.matchAll(/data-label="Motivo">([^<]+)</g)].map((m) => m[1]);
    assert.deepEqual(motivos, ['Acelerações fortes', 'Eventos bruscos', 'Parado com o motor ligado']);
    assert.match(pagina.body, /RPA 0,25 m\/s²/);
    assert.match(pagina.body, /Frenagem brusca/);
    assert.match(pagina.body, /0,46 g/);
    assert.match(pagina.body, /100 a 0 km\/h/);
    assert.match(pagina.body, /46 m/);
    assert.match(pagina.body, /id="route-color"/);
    assert.match(pagina.body, /id="route-events-legend"/);
    assert.ok(!/<script>/i.test(pagina.body) && !/style="/i.test(pagina.body), 'sem script nem estilo embutido');
    const veiculo = await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}`, headers: { cookie: dono } });
    assert.match(veiculo.body, /id="performance-title"/);
    assert.match(veiculo.body, /0 a 100 km\/h<\/td><td data-label="Melhor" class="text-end">15,2 s/);
    assert.ok(veiculo.body.includes(`href="/dispositivos/${carro.id}/viagens/8"`));
  });

  test('página da viagem: resumo, falhas, mapa preso na viagem e arquivos CSV e GPX', async () => {
    const enter = async (username, password, newPassword) => {
      const cookie = cookieOf(await signIn(username, password));
      const c = await csrfOf(cookie, '/meus-dados/senha');
      await post('/meus-dados/senha', { _csrf: c, currentPassword: password, newPassword, confirm: newPassword }, cookie);
      return cookie;
    };
    const senhaDe = (body) => /user-select-all[^"]*">([^<]+)</.exec(body)[1];
    const feito = await post('/admin/usuarios', { _csrf: await csrfOf(adminCookie), username: 'donoviagem', role: 'admin' }, adminCookie);
    const dono = await enter('donoviagem', senhaDe(feito.body), 'uma frase longa para esta conta');
    const carro = await pairDevice(apiCtx.app, dono.slice(dono.indexOf('=') + 1), 'efefefef-1111-4111-8111-efefefefefef');
    const agora = Date.now();
    await send(apiCtx.app, carro.deviceToken, Array.from({ length: 5 }, (_, i) => sample(i + 1, {
      ts: agora - (10 - i) * 5000, tripId: 5, ...(i === 2 ? { dtcs: ['P0301'] } : {}),
      metrics: { speed: 20 + i, rpm: 1500 + i * 10, 'derived.instantKmPerL': 12.25 }, gps: { lat: -10 - i / 1000, lon: -20, speedKmh: 20 + i, accuracyM: 4 },
    })));
    const pagina = await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}/viagens/5`, headers: { cookie: dono } });
    assert.equal(pagina.statusCode, 200);
    assert.match(pagina.body, /Viagem 5/);
    assert.match(pagina.body, /data-trip="5"/);
    assert.match(pagina.body, /data-dtc-describe="P0301"/);
    assert.match(pagina.body, /viagens\/5\/gpx/);
    const lista = await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}`, headers: { cookie: dono } });
    assert.ok(lista.body.includes(`href="/dispositivos/${carro.id}/viagens/5"`));
    assert.equal((await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}/viagens/99`, headers: { cookie: dono } })).statusCode, 404);


    const csv = await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}/viagens/5/csv`, headers: { cookie: dono } });
    assert.equal(csv.statusCode, 200);
    assert.match(csv.headers['content-type'], /text\/csv/);
    assert.match(csv.headers['content-disposition'], /filename="viagem_5_\d{8}-\d{4}\.csv"/);
    const linhas = csv.body.trim().split('\r\n');
    assert.equal(linhas.length, 6);
    assert.match(linhas[0], /^timestamp_ms,time_utc,/);
    assert.ok(linhas[0].includes('derived.instantKmPerL'));
    assert.ok(linhas[1].includes(',12.25,'), 'ponto decimal, sem notação científica');
    assert.ok(linhas[0].includes('latitude,longitude'));
    assert.ok(linhas[3].endsWith(',P0301'));
    const gpx = await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}/viagens/5/gpx`, headers: { cookie: dono } });
    assert.equal(gpx.statusCode, 200);
    assert.equal((gpx.body.match(/<trkpt /g) ?? []).length, 5);
    assert.match(gpx.body, /<wpt [^>]+><time>[^<]+<\/time><name>P0301<\/name>/);
    assert.match(gpx.body, /<obd:rpm>1500<\/obd:rpm>/);
    assert.match(pagina.body, /viagens\/5\/vbo/);
    assert.match(pagina.body, /viagens\/5\/kml/);
    const vbo = await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}/viagens/5/vbo`, headers: { cookie: dono } });
    assert.equal(vbo.statusCode, 200);
    assert.match(vbo.headers['content-type'], /^text\/plain/);
    assert.match(vbo.headers['content-disposition'], /filename="viagem_5_\d{8}-\d{4}\.vbo"/);
    const linhasVbo = vbo.body.split('\r\n');
    assert.equal(linhasVbo[linhasVbo.indexOf('[column names]') + 1], 'time lat long velocity heading rpm');
    const dadosVbo = linhasVbo.slice(linhasVbo.indexOf('[data]') + 1).filter(Boolean);
    assert.equal(dadosVbo.length, 5);
    assert.match(dadosVbo[0], /^\d{6}\.\d{2} -000600\.00000 \+001200\.00000 020\.000 180\.00 \+01500\.000$/);
    const kml = await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}/viagens/5/kml`, headers: { cookie: dono } });
    assert.equal(kml.statusCode, 200);
    assert.match(kml.headers['content-type'], /^application\/vnd\.google-earth\.kml\+xml/);
    assert.match(kml.headers['content-disposition'], /filename="viagem_5_\d{8}-\d{4}\.kml"/);
    assert.match(kml.body, /<LineString><tessellate>1<\/tessellate><coordinates>-20,-10 -20,-10\.001 -20,-10\.002 -20,-10\.003 -20,-10\.004<\/coordinates><\/LineString>/);
    assert.match(kml.body, /<Placemark><name>Início<\/name>.*<coordinates>-20,-10<\/coordinates>/);
    assert.match(kml.body, /<Placemark><name>Fim<\/name>.*<coordinates>-20,-10\.004<\/coordinates>/);
    assert.equal((await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}/viagens/5/xls`, headers: { cookie: dono } })).statusCode, 404);

    // Super Admin numa conta alheia: a viagem abre, mas sem mapa, sem GPX e sem posição no CSV
    const doSuper = await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}/viagens/5`, headers: { cookie: adminCookie } });
    assert.equal(doSuper.statusCode, 200);
    assert.ok(!doSuper.body.includes('id="route-card"'));
    assert.ok(!doSuper.body.includes('/gpx"'));
    assert.equal((await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}/viagens/5/gpx`, headers: { cookie: adminCookie } })).statusCode, 404);
    assert.ok(!doSuper.body.includes('/vbo"') && !doSuper.body.includes('/kml"'));
    for (const formato of ['vbo', 'kml']) {
      assert.equal((await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}/viagens/5/${formato}`, headers: { cookie: adminCookie } })).statusCode, 404);
    }
    const csvSuper = await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}/viagens/5/csv`, headers: { cookie: adminCookie } });
    assert.ok(!csvSuper.body.split('\r\n')[0].includes('latitude'));

    // Ficha para a oficina: uma folha com falhas, leituras, manutenção e viagens, sem localização
    assert.ok(lista.body.includes(`href="/dispositivos/${carro.id}/ficha"`));
    const ficha = await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}/ficha`, headers: { cookie: dono } });
    assert.equal(ficha.statusCode, 200);
    assert.match(ficha.body, /Ficha do veículo para a oficina/);
    assert.match(ficha.body, /data-dtc-describe="P0301"/);
    assert.match(ficha.body, /id="ficha-imprimir"/);
    assert.match(ficha.body, /\/modules\/devices\/ficha\.css/);
    assert.match(ficha.body, /Rotação<\/td><td class="text-end">1\.5\d\d RPM/);
    assert.ok(!/route|latitude|-10\.00/.test(ficha.body.replace(/<script[^]*?<\/script>/g, '')), 'sem localização');
    assert.equal((await web.inject({ method: 'GET', url: '/modules/devices/ficha.js' })).statusCode, 200);
    assert.match(ficha.body, /Ainda sem leitura dos monitores/);
    // Monitores de prontidão (0101): os bytes da última leitura, decodificados com os nomes do app (Falhas e ficha)
    await send(apiCtx.app, carro.deviceToken, [sample(9001, { ts: agora - 2000, tripId: 5,
      metrics: { rpm: 900, readiness_b: 5 | 0x40, readiness_c: 97, readiness_d: 0x01 } })]);
    const falhas = await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}`, headers: { cookie: dono } });
    assert.match(falhas.body, /Monitores de prontidão/);
    assert.match(falhas.body, /<span class="badge text-bg-warning">2 em teste<\/span>/);
    assert.match(falhas.body, /fa-hourglass-half me-1" aria-hidden="true"><\/i>Catalisador/);
    assert.match(falhas.body, /fa-check me-1" aria-hidden="true"><\/i>Sonda lambda/);
    const fichaProntidao = await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}/ficha`, headers: { cookie: dono } });
    assert.match(fichaProntidao.body, /Componentes: em teste · Catalisador: em teste · Sonda lambda: completo/);
    // Pré-diagnóstico: as observações da viagem, numa amostra só, decididas no painel com as regras do app
    await send(apiCtx.app, carro.deviceToken, [sample(6, { ts: agora - 1000, tripId: 5,
      metrics: { rpm: 900, 'ht.trip': 5, 'ht.at': agora - 1000, 'hv.overheat': 108, 'hf.overheat': 2, 'hv.charging': 14.1 } })]);
    await rollupHealthTrips(apiCtx.pool, 5);
    const saude = await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}`, headers: { cookie: dono } });
    assert.match(saude.body, /Pré-diagnóstico do app/);
    assert.match(saude.body, /Chegou a 108 °C e passou um tempo acima da 2ª velocidade da ventoinha/);
    assert.match(saude.body, /health-bad"><i class="fa-solid fa-circle-exclamation" aria-hidden="true"><\/i> Verificar<\/span> <strong>Arrefecimento/);
    const fichaSaude = await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}/ficha`, headers: { cookie: dono } });
    assert.match(fichaSaude.body, /Verificar<\/span> Arrefecimento/);
  });

  test('zona de privacidade e "Baixar meus dados" pelo navegador', async () => {
    const senhaDe = (body) => /user-select-all[^"]*">([^<]+)</.exec(body)[1];
    const feito = await post('/admin/usuarios', { _csrf: await csrfOf(adminCookie), username: 'donozona', role: 'admin' }, adminCookie);
    const inicial = senhaDe(feito.body);
    const dono = cookieOf(await signIn('donozona', inicial));
    // Gerada no teste (nada de senha fixa no código)
    const nova = `frase de teste ${globalThis.crypto.randomUUID()}`;
    await post('/meus-dados/senha', { _csrf: await csrfOf(dono, '/meus-dados/senha'), currentPassword: inicial, newPassword: nova, confirm: nova }, dono);
    const carro = await pairDevice(apiCtx.app, dono.slice(dono.indexOf('=') + 1), 'abababab-3333-4333-8333-abababababab');
    const agora = Date.now();
    // Sai do centro da futura zona (lat −10, lon −20) e anda para leste, ~110 m por leitura
    await send(apiCtx.app, carro.deviceToken, Array.from({ length: 10 }, (_, i) => sample(i + 1, {
      ts: agora - (20 - i) * 5000, tripId: 7, metrics: { speed: 40, rpm: 1500 }, gps: { lat: -10, lon: -20 + i / 1000, speedKmh: 40, accuracyM: 4 },
    })));
    const viagem = `/dispositivos/${carro.id}/viagens/7`;
    const pagina = await web.inject({ method: 'GET', url: viagem, headers: { cookie: dono } });
    assert.match(pagina.body, /id="zone-from-trip"/);
    assert.match(pagina.body, /Usar o início desta viagem/);
    // Super Admin vendo a conta alheia: sem o formulário
    assert.ok(!(await web.inject({ method: 'GET', url: viagem, headers: { cookie: adminCookie } })).body.includes('zone-from-trip'));
    const gpxAntes = (await web.inject({ method: 'GET', url: `${viagem}/gpx`, headers: { cookie: dono } })).body;
    assert.equal((gpxAntes.match(/<trkpt /g) ?? []).length, 10);

    const csrf = field(pagina.body, '_csrf');
    const criada = await post('/meus-dados/zona-de-privacidade/viagem', { _csrf: csrf, deviceId: carro.id, tripId: '7', name: 'Casa', radiusM: '300' }, dono);
    assert.equal(criada.statusCode, 303);
    assert.equal(criada.headers.location, '/meus-dados?ok=privacy_zones_saved#zona-privacidade');
    const meus = await web.inject({ method: 'GET', url: '/meus-dados', headers: { cookie: dono } });
    assert.match(meus.body, /id="zona-privacidade"/);
    assert.match(meus.body, /<td class="fw-semibold text-break">Casa<\/td>/);
    assert.match(meus.body, /-10, -20/);
    // A partir daqui, os pontos até 300 m do início somem do GPX e do percurso
    const gpx = (await web.inject({ method: 'GET', url: `${viagem}/gpx`, headers: { cookie: dono } })).body;
    assert.equal((gpx.match(/<trkpt /g) ?? []).length, 7);
    const rota = JSON.parse((await web.inject({ method: 'GET', url: `/dispositivos/${carro.id}/percurso?minutes=60&viagem=7`, headers: { cookie: dono } })).body);
    assert.equal(rota.points.length, 7);
    const csv = (await web.inject({ method: 'GET', url: `${viagem}/csv`, headers: { cookie: dono } })).body.trim().split('\r\n');
    assert.equal(csv.length, 11, 'o CSV mantém as leituras, sem a posição');

    // Centro digitado: formato errado volta com a mensagem; certo entra; remover tira
    const c2 = await csrfOf(dono, '/meus-dados');
    const errado = await post('/meus-dados/zona-de-privacidade', { _csrf: c2, name: 'Trabalho', center: 'perto de casa', radiusM: '500' }, dono);
    assert.equal(errado.statusCode, 400);
    assert.match(errado.body, /latitude e longitude separadas por vírgula/);
    const certo = await post('/meus-dados/zona-de-privacidade', { _csrf: c2, name: 'Trabalho', center: '-10.5, -20.5', radiusM: '500' }, dono);
    assert.equal(certo.statusCode, 303);
    assert.match((await web.inject({ method: 'GET', url: '/meus-dados', headers: { cookie: dono } })).body, /Trabalho/);
    assert.equal((await post('/meus-dados/zona-de-privacidade/1/remover', { _csrf: c2 }, dono)).statusCode, 303);
    assert.ok(!(await web.inject({ method: 'GET', url: '/meus-dados', headers: { cookie: dono } })).body.includes('Trabalho'));

    // Avisos por local e horário: área com centro digitado, remover, e o horário (ligar, errado, desligar)
    assert.match((await web.inject({ method: 'GET', url: '/meus-dados', headers: { cookie: dono } })).body, /id="areas-aviso"/);
    assert.equal((await post('/meus-dados/areas-de-aviso', { _csrf: c2, name: 'Cidade', center: 'centro', radiusM: '5000' }, dono)).statusCode, 400);
    assert.equal((await post('/meus-dados/areas-de-aviso', { _csrf: c2, name: 'Cidade', center: '-10.5, -20.5', radiusM: '5000' }, dono)).statusCode, 303);
    let avisos = (await web.inject({ method: 'GET', url: '/meus-dados', headers: { cookie: dono } })).body;
    assert.match(avisos, /Cidade/);
    assert.match(avisos, /action="\/meus-dados\/areas-de-aviso\/0\/remover"/);
    const horario = await post('/meus-dados/horario-de-aviso', { _csrf: c2, from: '22:00', to: '05:00' }, dono);
    assert.equal(horario.statusCode, 303);
    assert.match(horario.headers.location, /ok=alert_quiet_saved#areas-aviso$/);
    avisos = (await web.inject({ method: 'GET', url: '/meus-dados', headers: { cookie: dono } })).body;
    assert.match(avisos, /Agora: das <span class="font-telemetry">22:00<\/span> às <span class="font-telemetry">05:00<\/span>/);
    assert.match(avisos, /Possível batida|Impacto: pancada forte/);
    assert.equal((await post('/meus-dados/horario-de-aviso', { _csrf: c2, from: '22:00', to: '22:00' }, dono)).statusCode, 400);
    assert.equal((await post('/meus-dados/horario-de-aviso', { _csrf: c2, off: '1' }, dono)).statusCode, 303);
    assert.equal((await post('/meus-dados/areas-de-aviso/0/remover', { _csrf: c2 }, dono)).statusCode, 303);
    avisos = (await web.inject({ method: 'GET', url: '/meus-dados', headers: { cookie: dono } })).body;
    assert.match(avisos, /Agora: desligado/);
    assert.ok(!avisos.includes('>Cidade<'));

    // Baixar meus dados: arquivo .json.gz direto da API, completo
    assert.match(meus.body, /action="\/meus-dados\/baixar"/);
    const arquivo = await post('/meus-dados/baixar', { _csrf: c2 }, dono);
    assert.equal(arquivo.statusCode, 200);
    assert.equal(arquivo.headers['content-type'], 'application/gzip');
    assert.match(arquivo.headers['content-disposition'], /^attachment; filename="meus-dados-donozona-\d{4}-\d{2}-\d{2}\.json\.gz"$/);
    const dados = JSON.parse(gunzipSync(arquivo.rawPayload).toString('utf8'));
    assert.equal(dados.conta.username, 'donozona');
    assert.equal(dados.leituras.length, 10);
    assert.equal((await post('/meus-dados/baixar', {}, dono)).statusCode, 403, 'sem o token do formulário');
  });

  test('página Mapas: sem o serviço configurado avisa, sem quebrar; item ativo no menu', async () => {
    const page = await web.inject({ method: 'GET', url: '/admin/mapas', headers: { cookie: adminCookie } });
    assert.equal(page.statusCode, 200);
    assert.match(page.body, /MAPAS_URL vazio/);
    assert.match(page.body, /href="\/admin\/mapas"[^>]*class="active"/);
    assert.match(page.body, /src="\/modules\/admin\/mapas\.js[^"]*"/);
    assert.equal((await web.inject({ method: 'GET', url: '/admin/mapas/catalogo.json', headers: { cookie: adminCookie } })).statusCode, 503);
    assert.equal((await web.inject({ method: 'GET', url: '/modules/admin/mapas.js' })).statusCode, 200);
    const sem = await post('/admin/mapas/excluir', { _csrf: await csrfOf(adminCookie, '/admin/mapas'), map: 'outro' }, adminCookie);
    assert.equal(sem.statusCode, 400);
  });

  test('menu lateral: só com login, item ativo, por papel e com arquivos locais', async () => {
    const anon = await web.inject({ method: 'GET', url: '/login' });
    assert.ok(!anon.body.includes('app-sidebar'));
    const panel = await web.inject({ method: 'GET', url: '/painel', headers: { cookie: adminCookie } });
    assert.match(panel.body, /id="app-sidebar"/);
    assert.match(panel.body, /href="\/painel"[^>]*class="active"/);
    assert.match(panel.body, /name="_csrf" value="[^"]+"/);
    const conta = await web.inject({ method: 'GET', url: '/meus-dados', headers: { cookie: adminCookie } });
    assert.match(conta.body, /href="\/meus-dados"[^>]*class="active"/);
    assert.match(conta.body, /href="\/admin"/);
    for (const url of ['/static/js/shell.js', '/assets/images/body/bg01.png', '/assets/images/body/bg02.png', '/assets/logos/eletroinfo.svg', '/assets/favicons/favicon-32x32.png', '/vendor/fontawesome/css/all.min.css', '/vendor/fontawesome/webfonts/fa-solid-900.woff2']) {
      assert.equal((await web.inject({ method: 'GET', url })).statusCode, 200, url);
    }
    assert.notEqual((await web.inject({ method: 'GET', url: '/vendor/fontawesome/package.json' })).statusCode, 200);
  });

  test('login em dois passos: cookie curto, sem sessão antes do código', async () => {
    const { codeForStep, stepAt } = await import('../../api/src/totp.js');
    const csrf = await csrfOf(adminCookie);
    const made = await post('/admin/usuarios', { _csrf: csrf, username: 'comcodigo', role: 'admin' }, adminCookie);
    const temp = /user-select-all[^"]*">([^<]+)</.exec(made.body)[1];
    const PW = 'uma frase longa para esta conta';
    const cookie = cookieOf(await signIn('comcodigo', temp));
    await post('/meus-dados/senha', { _csrf: await csrfOf(cookie, '/meus-dados/senha'), currentPassword: temp, newPassword: PW, confirm: PW }, cookie);
    const accountPage = await web.inject({ method: 'GET', url: '/meus-dados', headers: { cookie } });
    const c = field(accountPage.body, '_csrf');
    // Sessões ativas ficam na aba Segurança de Meus Dados (a página /meus-dados/sessoes continua)
    assert.match(accountPage.body, /id="sessoes"[\s\S]*Sessão atual/);
    assert.match(accountPage.body, /data-hash="seguranca" data-hash-alias="senha mfa passkeys sessoes"/);
    assert.equal((await post('/meus-dados/2fa/iniciar', { _csrf: c, currentPassword: PW }, cookie)).headers.location, '/meus-dados/2fa');
    const setup = await web.inject({ method: 'GET', url: '/meus-dados/2fa', headers: { cookie } });
    assert.match(setup.body, /src="data:image\/png;base64,/);
    // Código de 6 dígitos em caixas (static/js/otp.js); só o do aplicativo na ativação
    assert.match(setup.body, /name="code" data-otp inputmode/);
    assert.match(setup.body, /src="\/static\/js\/otp\.js(\?v=[0-9a-z]+)?"/);
    const secret = /user-select-all text-break">([A-Z2-7]+)</.exec(setup.body)[1];
    const on = await post('/meus-dados/2fa/ativar', { _csrf: c, code: codeForStep(secret, stepAt(Date.now())) }, cookie);
    assert.match(on.body, /Códigos de recuperação/);
    const first = await signIn('comcodigo', PW);
    assert.equal(first.headers.location, '/login/verificacao');
    const raw = first.headers['set-cookie'];
    assert.match(raw, /^obd_mfa=/);
    assert.match(raw, /HttpOnly/);
    assert.match(raw, /Path=\/login/);
    assert.ok(!raw.includes('__Host-obd_session'));
    const mfaCookie = cookieOf(first);
    const pageMfa = await web.inject({ method: 'GET', url: '/login/verificacao', headers: { cookie: mfaCookie } });
    assert.match(pageMfa.body, /data-otp="recovery"/);
    const wrong = await post('/login/verificacao', { code: '000000' }, mfaCookie);
    assert.equal(wrong.statusCode, 401);
    const good = await post('/login/verificacao', { code: codeForStep(secret, stepAt(Date.now()) + 1) }, mfaCookie);
    assert.equal(good.statusCode, 303);
    assert.match(String(good.headers['set-cookie']), /__Host-obd_session=/);
  });

  test('passkey: cadastra em Meus Dados e entra sem senha, pelo navegador', async () => {
    const { fakeAuthenticator } = await import('../../api/test/fake-authenticator.js');
    const phone = fakeAuthenticator({ rpId: 'painel.exemplo.test', origin: ORIGIN });
    const csrf = await csrfOf(adminCookie);
    const made = await post('/admin/usuarios', { _csrf: csrf, username: 'compasskey', role: 'admin' }, adminCookie);
    const temp = /user-select-all[^"]*">([^<]+)</.exec(made.body)[1];
    const PW = 'uma frase longa para a passkey';
    const cookie = cookieOf(await signIn('compasskey', temp));
    await post('/meus-dados/senha', { _csrf: await csrfOf(cookie, '/meus-dados/senha'), currentPassword: temp, newPassword: PW, confirm: PW }, cookie);
    const page = await web.inject({ method: 'GET', url: '/meus-dados', headers: { cookie } });
    assert.match(page.body, /id="passkeys"/);
    assert.match(page.body, /data-passkey="create" data-passkey-options="\/meus-dados\/passkeys\/opcoes"/);
    assert.match(page.body, /src="\/static\/js\/passkey\.js(\?v=[0-9a-z]+)?"/);
    const c = field(page.body, '_csrf');
    // sem o _csrf, nada
    assert.equal((await post('/meus-dados/passkeys/opcoes', {}, cookie)).statusCode, 403);
    const opts = await post('/meus-dados/passkeys/opcoes', { _csrf: c }, cookie);
    assert.equal(opts.statusCode, 200, opts.body);
    const challengeCookie = cookieOf(opts);
    assert.match(opts.headers['set-cookie'], /^obd_passkey=.*Path=\/meus-dados\/passkeys.*HttpOnly/);
    const added = await post('/meus-dados/passkeys', { _csrf: c, name: 'Celular', credential: phone.register(opts.json().options) }, `${cookie}; ${challengeCookie}`);
    assert.equal(added.headers.location, '/meus-dados?ok=passkey_added#passkeys');
    const list = await web.inject({ method: 'GET', url: '/meus-dados', headers: { cookie } });
    assert.match(list.body, /<td class="fw-semibold">Celular<\/td>/);

    // Entrar: o botão fica na tela de login, com o formToken
    const login = await web.inject({ method: 'GET', url: '/login' });
    assert.match(login.body, /data-passkey="get" data-passkey-options="\/login\/passkey\/opcoes"/);
    const formToken = field(login.body, 'formToken');
    assert.equal((await post('/login/passkey/opcoes', { formToken: 'falso' })).statusCode, 400);
    const lo = await post('/login/passkey/opcoes', { formToken });
    // sem o cookie do desafio, não entra
    assert.equal((await post('/login/passkey', { formToken, credential: phone.assert(lo.json().options) })).statusCode, 400);
    const lo2 = await post('/login/passkey/opcoes', { formToken });
    const ok = await post('/login/passkey', { formToken, credential: phone.assert(lo2.json().options) }, cookieOf(lo2));
    assert.equal(ok.statusCode, 303, ok.body);
    assert.equal(ok.headers.location, '/painel');
    assert.match(String(ok.headers['set-cookie']), /__Host-obd_session=/);

    // Remover pede a senha confirmada há pouco (a sessão do cadastro ainda vale) e some da lista
    const id = /action="\/meus-dados\/passkeys\/([0-9a-f-]{36})\/remover"/.exec(list.body)[1];
    assert.equal((await post(`/meus-dados/passkeys/${id}/remover`, { _csrf: c }, cookie)).headers.location, '/meus-dados?ok=passkey_removed#passkeys');
    const gone = await web.inject({ method: 'GET', url: '/meus-dados', headers: { cookie } });
    assert.doesNotMatch(gone.body, /<td class="fw-semibold">Celular<\/td>/);
  });

  test('esqueci a senha: mesma tela para qualquer e-mail; link abre sem alterar nada', async () => {
    const page = await web.inject({ method: 'GET', url: '/login' });
    assert.match(page.body, /href="\/esqueci-senha"/);
    const form = await web.inject({ method: 'GET', url: '/esqueci-senha' });
    const sent = await post('/esqueci-senha', { email: 'ninguem@exemplo.test', formToken: field(form.body, 'formToken') });
    assert.match(sent.body, /Se houver uma conta/);
    const bot = await post('/esqueci-senha', { email: 'a@exemplo.test', website: 'x', formToken: field(form.body, 'formToken') });
    assert.match(bot.body, /Se houver uma conta/);
    const open = await web.inject({ method: 'GET', url: '/redefinir-senha?token=token-de-teste-1234567890123' });
    assert.match(open.body, /name="newPassword"/);
    const dead = await post('/redefinir-senha', { token: 'token-de-teste-1234567890123', newPassword: 'uma frase longa qualquer', confirm: 'uma frase longa qualquer' });
    assert.equal(dead.statusCode, 400);
    assert.match(dead.body, /inválido ou já venceu/);
  });

  test('sessões e modo suporte: faixa visível, cartões pessoais ocultos e retorno', async () => {
    const list = await web.inject({ method: 'GET', url: '/meus-dados/sessoes', headers: { cookie: adminCookie } });
    const old = await web.inject({ method: 'GET', url: '/conta/sessoes?ok=1', headers: { cookie: adminCookie } });
    assert.equal(old.statusCode, 301);
    assert.equal(old.headers.location, '/meus-dados/sessoes?ok=1');
    assert.match(list.body, /Sessão atual/);
    assert.match(list.body, /Expira /);
    const admin = await web.inject({ method: 'GET', url: '/admin', headers: { cookie: adminCookie } });
    const target = /action="(\/admin\/usuarios\/[0-9a-f-]+\/personificar)"/.exec(admin.body)[1];
    const started = await post(target, { _csrf: field(admin.body, '_csrf') }, adminCookie);
    assert.equal(started.statusCode, 303);
    const support = cookieOf(started);
    const account = await web.inject({ method: 'GET', url: '/meus-dados', headers: { cookie: support } });
    assert.match(account.body, /Modo suporte/);
    assert.ok(!account.body.includes('action="/meus-dados/email"'));
    assert.ok(!account.body.includes('action="/meus-dados/excluir"'));
    const back = await post('/meus-dados/personificacao/sair', { _csrf: field(account.body, '_csrf') }, support);
    assert.equal(back.headers.location, '/admin');
    adminCookie = cookieOf(back);
    assert.equal((await web.inject({ method: 'GET', url: '/admin', headers: { cookie: adminCookie } })).statusCode, 200);
  });

  test('painel do veículo: sem dispositivo avisa; só abre o que a conta pode ver', async () => {
    const empty = await web.inject({ method: 'GET', url: '/painel-veiculo?dispositivo=11111111-1111-4111-8111-111111111111', headers: { cookie: adminCookie } });
    assert.equal(empty.statusCode, 404);
    const page = await web.inject({ method: 'GET', url: '/painel-veiculo', headers: { cookie: adminCookie } });
    assert.equal(page.statusCode, 200);
    assert.match(page.body, /data-device-id="[0-9a-f-]{36}"/);
    assert.match(page.body, /data-limits="/);
    assert.match(page.body, /data-prefs="/);
    assert.match(page.body, /id="vehicle-follow"/);
    assert.match(page.body, /src="\/modules\/vehicle\/dash\.js\?v=[0-9a-z]+"/);
    assert.match(page.body, /aria-current="page"[^>]*>|class="active"/);
    assert.equal((await web.inject({ method: 'GET', url: '/modules/vehicle/fonts/ChakraPetch-700.woff2' })).statusCode, 200);
    assert.equal((await web.inject({ method: 'GET', url: '/painel-veiculo' })).headers.location, '/login');
  });

  test('paginação: links preservam a outra lista e não repetem aviso', async () => {
    const { rows } = await apiCtx.pool.query("SELECT id FROM users WHERE role = 'superadmin'");
    assert.ok(rows.length);
    for (let i = 0; i < 30; i += 1) {
      await apiCtx.pool.query("INSERT INTO users (username, password_hash, role) VALUES ($1, 'x', 'admin') ON CONFLICT DO NOTHING", [`lote-${i}`]);
    }
    const page = await web.inject({ method: 'GET', url: '/admin?auditoria=1&ok=user_updated', headers: { cookie: adminCookie } });
    assert.match(page.body, /aria-label="Páginas de usuários"/);
    assert.match(page.body, /1 a 25 de \d+/);
    assert.match(page.body, /href="\/admin\?auditoria&#x3D;1&amp;usuarios&#x3D;2"/);
    assert.match(page.body, /data-message="Usuário atualizado\."/);
    const second = await web.inject({ method: 'GET', url: '/admin?usuarios=2', headers: { cookie: adminCookie } });
    assert.match(second.body, /26 a \d+ de \d+/);
    const strange = await web.inject({ method: 'GET', url: "/admin?usuarios=1'%20OR%201=1", headers: { cookie: adminCookie } });
    assert.equal(strange.statusCode, 200);
    const unknown = await web.inject({ method: 'GET', url: `/admin?ok=${encodeURIComponent('<script>x</script>')}`, headers: { cookie: adminCookie } });
    assert.ok(!unknown.body.includes('<script>x') && !unknown.body.includes('app-flash'));
  });

  test('ações destrutivas pedem confirmação, com texto escapado', async () => {
    const csrf = await csrfOf(adminCookie);
    await post('/dispositivos', { name: 'Confirmar "aspas"', _csrf: csrf }, adminCookie);
    const panel = await web.inject({ method: 'GET', url: '/painel', headers: { cookie: adminCookie } });
    assert.match(panel.body, /data-confirm="Apagar Confirmar &quot;aspas&quot; e toda/);
    assert.match(panel.body, /id="confirm-modal"/);
  });

  test('cadastro público: fechado, aberto, velocidade de robô', async () => {
    assert.equal((await web.inject({ method: 'GET', url: '/cadastro' })).statusCode, 403);
    const csrf = await csrfOf(adminCookie);
    // depois do modo suporte a sessão do Super Admin não conta como senha confirmada: confirma com um código de recuperação
    const confirma = (await web.inject({ method: 'GET', url: '/confirmar-senha?volta=%2Fadmin', headers: { cookie: adminCookie } })).body;
    const ok = await post('/confirmar-senha', { _csrf: field(confirma, '_csrf'), volta: '/admin', password: 'nova frase longa do administrador', code: adminRecovery.shift() }, adminCookie);
    assert.equal(ok.headers.location, '/admin?ok=reauth_ok');
    await post('/admin/cadastro', { _csrf: csrf, open: 'true' }, adminCookie);
    const page = await web.inject({ method: 'GET', url: '/cadastro' });
    assert.equal(page.statusCode, 200);
    const fast = await post('/cadastro', { username: 'rapido', password: 'frase longa de quem tem pressa', confirm: 'frase longa de quem tem pressa', formToken: field(page.body, 'formToken') });
    assert.equal(fast.statusCode, 400);
    const aged = issueFormToken(SECRET, 'register', Date.now() - 5000);
    const human = await post('/cadastro', { username: 'humano', password: 'frase longa de quem preencheu', confirm: 'frase longa de quem preencheu', formToken: aged });
    assert.equal(human.statusCode, 303);
    await post('/admin/cadastro', { _csrf: csrf, open: 'false' }, adminCookie);
  });

  test('página Backup: situação, configuração, chave gerada uma vez e restauração (lista e arquivo)', async () => {
    const page = await web.inject({ method: 'GET', url: '/admin/backup', headers: { cookie: adminCookie } });
    assert.equal(page.statusCode, 200);
    assert.match(page.body, /href="\/admin\/backup"[^>]*class="active"/);
    assert.match(page.body, /16\/12 às 02:30/);
    assert.match(page.body, /value="local:diario\/obd-2026-12-15\.dump\.age"/);
    assert.match(page.body, /Banco anterior guardado/);
    assert.match(page.body, /Configurada: em branco mantém/);
    assert.ok(!/<script(?![^>]*src=)/.test(page.body) && !/ style=/.test(page.body), 'sem script nem estilo embutido');
    const csrf = field(page.body, '_csrf');

    // A senha foi confirmada no teste anterior (vale 10 min)
    const salvo = await post('/admin/backup/config', {
      _csrf: csrf, ativo: 'on', horario: '03:10', fuso: 'America/Sao_Paulo', diarios: '10', semanais: '4', mensais: '6',
      tipo: 'b2', bucket: 'balde-teste', pasta: 'OBD', chaveId: '0012ab', chave: '', travaDias: '30', destinatario: '', healthcheck: '',
    }, adminCookie);
    assert.equal(salvo.headers.location, '/admin/backup?ok=backup_saved');
    const put = backupFalso.pedidos.find((p) => p.method === 'PUT');
    assert.equal(put.body.ativo, true);
    assert.equal(put.body.manter.diarios, 10);
    assert.equal(put.body.travaDias, 30);
    assert.ok(!('chave' in put.body.destino), 'chave em branco mantém a atual');

    const chaves = await post('/admin/backup/chaves', { _csrf: csrf }, adminCookie);
    assert.equal(chaves.statusCode, 200);
    assert.match(chaves.body, /AGE-SECRET-KEY-1PRIVADADETESTE/);
    assert.equal(chaves.headers['cache-control'], 'no-store');
    assert.ok(!(await web.inject({ method: 'GET', url: '/admin/backup', headers: { cookie: adminCookie } })).body.includes('PRIVADADETESTE'), 'aparece uma vez só');
    // Endereço de uma ação aberto direto (a volta da confirmação de senha): leva à página, com o aviso
    const volta = await web.inject({ method: 'GET', url: '/admin/backup/chaves?ok=reauth_ok', headers: { cookie: adminCookie } });
    assert.equal(volta.statusCode, 303);
    assert.equal(volta.headers.location, '/admin/backup?ok=reauth_ok');
    assert.equal((await web.inject({ method: 'GET', url: '/admin/backup/trava?ok=x%3Cy', headers: { cookie: adminCookie } })).headers.location, '/admin/backup');

    // Trabalho em andamento: etapas, andamento e cancelar (menos na troca do banco); cancelado aparece no histórico
    assert.match(page.body, /text-bg-warning">Cancelado/);
    assert.equal((await post('/admin/backup/cancelar', { _csrf: csrf }, adminCookie)).statusCode, 409, 'nada em andamento');
    backupFalso.estado.trabalho = {
      tipo: 'backup', quem: 'agenda', inicio: '2026-12-16T05:30:00Z', agora: '2026-12-16T05:31:00Z', fase: 'copiando o banco', etapa: 0,
      etapas: [{ rotulo: 'Copiar e cifrar o banco', estado: 'atual', inicio: '2026-12-16T05:30:00Z' }, { rotulo: 'Enviar ao cofre', estado: 'pendente' }],
      bytes: 5242880, bytesEm: '2026-12-16T05:31:00Z', estimativa: 33000000, cancelavel: true, detalhe: null,
    };
    const andamento = await web.inject({ method: 'GET', url: '/admin/backup', headers: { cookie: adminCookie } });
    assert.match(andamento.body, /<section id="backup-trabalho" class="card mb-4" >/);
    assert.match(andamento.body, /action="\/admin\/backup\/cancelar"[^>]*data-confirm=[^>]*>(?![^<]*hidden)/);
    const json = (await web.inject({ method: 'GET', url: '/admin/backup/estado.json', headers: { cookie: adminCookie } })).json();
    assert.equal(json.trabalho.etapas.length, 2);
    assert.equal(json.trabalho.estimativa, 33000000);
    const cancelado = await post('/admin/backup/cancelar', { _csrf: csrf }, adminCookie);
    assert.equal(cancelado.headers.location, '/admin/backup?ok=backup_cancel_requested');
    assert.equal(backupFalso.pedidos.at(-1).url, '/trabalho/cancelar');
    backupFalso.estado.trabalho.cancelavel = false;
    assert.match((await post('/admin/backup/cancelar', { _csrf: csrf }, adminCookie)).body, /troca do banco não pode ficar pela metade/);
    backupFalso.estado.trabalho = null;
    assert.equal((await web.inject({ method: 'GET', url: '/admin/backup/cancelar', headers: { cookie: adminCookie } })).headers.location, '/admin/backup');

    const cofre = await web.inject({ method: 'GET', url: '/admin/backup/cofre.json', headers: { cookie: adminCookie } });
    assert.equal(cofre.json().arquivos[0].caminho, 'mensal/obd-2026-12-01.dump.age');

    const rest = await post('/admin/backup/restaurar', { _csrf: csrf, arquivo: 'remoto:mensal/obd-2026-12-01.dump.age', chave: 'AGE-SECRET-KEY-1X' }, adminCookie);
    assert.equal(rest.headers.location, '/admin/backup?ok=restore_started');
    assert.deepEqual(backupFalso.pedidos.at(-1).body, { origem: 'remoto', caminho: 'mensal/obd-2026-12-01.dump.age', chave: 'AGE-SECRET-KEY-1X' });
    const ruim = await post('/admin/backup/restaurar', { _csrf: csrf, arquivo: 'local:../../etc/passwd', chave: 'x' }, adminCookie);
    assert.equal(ruim.statusCode, 400);

    // Arquivo enviado: corpo cru, CSRF no cabeçalho; chega inteiro ao contêiner
    const corpo = Buffer.alloc(200000, 3);
    const envio = (headers) => web.inject({
      method: 'POST', url: '/admin/backup/restaurar-arquivo', payload: corpo,
      headers: { ...browser(adminCookie), 'content-type': 'application/octet-stream', 'x-nome': 'meu.dump.age', 'x-chave': Buffer.from('AGE-SECRET-KEY-1Y').toString('base64'), ...headers },
    });
    assert.equal((await envio({ 'x-csrf-token': 'errado' })).statusCode, 403);
    const ok = await envio({ 'x-csrf-token': csrf });
    assert.equal(ok.statusCode, 202);
    const p = backupFalso.pedidos.at(-1);
    assert.equal(p.url, '/restauracoes/envio');
    assert.equal(p.bytes, 200000);
    assert.equal(p.nome, 'meu.dump.age');
    assert.equal(Buffer.from(p.chave, 'base64').toString(), 'AGE-SECRET-KEY-1Y');
    assert.equal((await envio({ 'x-csrf-token': csrf, 'x-nome': '../x.sh' })).statusCode, 400);

    const log = (await apiCtx.pool.query('SELECT action, target FROM audit_log WHERE action LIKE \'restauracao%\' OR action LIKE \'backup%\'')).rows;
    assert.ok(log.some((r) => r.action === 'restauracao_pedida' && r.target === 'arquivo enviado: meu.dump.age'));
    assert.ok(!JSON.stringify(log).includes('AGE-SECRET-KEY'), 'chave nunca na auditoria');
  });
});

describe('saúde do carro', () => {
  const dia = (i, extra) => ({ day: `2026-10-${String(i + 1).padStart(2, '0')}`, samples: 100, stftWarmAvg: 1, voltsOffAvg: 12.6, voltsOffMin: 12.5,
    voltsRunningAvg: 14.1, coolantWarmAvg: 90, coolantMax: 97, lambdaPostSd: 0.05, milOn: false, ...extra });
  const nivel = (f, topic) => f.filter((x) => x.topic === topic).map((x) => x.level);

  test('tudo normal com dias suficientes', () => {
    const f = healthFindings(Array.from({ length: 10 }, (_, i) => dia(i)));
    for (const t of ['Mistura', 'Bateria', 'Alternador', 'Arrefecimento', 'Catalisador']) assert.deepEqual(nivel(f, t), ['ok'], t);
  });

  test('pouca coisa vira silêncio, não alarme', () => {
    assert.equal(healthFindings([dia(0, { stftWarmAvg: 20 }), dia(1, { stftWarmAvg: 20 })]).length, 0);
  });

  test('mistura pobre, bateria fraca, alternador baixo, superaquecimento e catalisador', () => {
    // Limites do pré-diagnóstico do app: mistura pela mediana contra ±15 %, repouso 12,0 V, carga 13,2 V e a
    // temperatura crítica do perfil; a oscilação da sonda pós é só indício (o estado do Escape vem das viagens)
    const f = healthFindings(Array.from({ length: 5 }, (_, i) => dia(i, {
      stftWarmAvg: 16, voltsOffAvg: 11.9, voltsRunningAvg: 13, coolantMax: 106, lambdaPostSd: 0.3, milOn: i === 4,
    })));
    assert.deepEqual(nivel(f, 'Mistura'), ['warn']);
    assert.deepEqual(nivel(f, 'Bateria'), ['warn']);
    assert.deepEqual(nivel(f, 'Alternador'), ['warn']);
    assert.deepEqual(nivel(f, 'Arrefecimento'), ['bad']);
    assert.deepEqual(nivel(f, 'Catalisador'), ['info']);
    assert.deepEqual(nivel(f, 'Injeção'), ['bad']);
  });

  test('achados diários não contradizem o app: mesmos limites e a temperatura do perfil', () => {
    // 11 % de correção e 12,1 V já davam aviso aqui e eram normais no app; agora não
    const f = healthFindings(Array.from({ length: 5 }, (_, i) => dia(i, { stftWarmAvg: 11, voltsOffAvg: 12.1, voltsRunningAvg: 14.85, coolantMax: 108 })),
      { 'dash.criticalC': 110, 'dash.fan2C': 103 });
    assert.deepEqual(nivel(f, 'Mistura'), ['ok']);
    assert.deepEqual(nivel(f, 'Bateria'), ['ok']);
    assert.deepEqual(nivel(f, 'Alternador'), ['ok']);
    assert.deepEqual(nivel(f, 'Arrefecimento'), ['ok']);
    // Um dia solto muito fora não vira aviso: vale a mediana
    const solto = healthFindings([dia(0, { stftWarmAvg: 30 }), dia(1), dia(2), dia(3), dia(4)]);
    assert.deepEqual(nivel(solto, 'Mistura'), ['ok']);
    assert.deepEqual(nivel(healthFindings(Array.from({ length: 5 }, (_, i) => dia(i, { voltsRunningAvg: 15.6 }))), 'Alternador'), ['bad']);
  });

  test('mudança da correção em relação às semanas anteriores', () => {
    const days = [...Array.from({ length: 10 }, (_, i) => dia(i, { stftWarmAvg: -2 })), ...Array.from({ length: 14 }, (_, i) => dia(i + 10, { stftWarmAvg: 4 }))];
    assert.deepEqual(nivel(healthFindings(days), 'Mistura'), ['ok', 'info']);
  });

  test('regras iguais às do app: a cópia do painel bate com o arquivo do app', () => {
    const app = join(HERE, '../../../app/src/main/assets/health-rules.json');
    if (!existsSync(app)) return;   // o painel pode ser montado sem o app (só server/)
    assert.deepEqual(HEALTH_RULES, JSON.parse(readFileSync(app, 'utf8')));
    assert.ok(HEALTH_RULES.keep <= 50, 'a API devolve 50 viagens por checagem');
  });

  // Mesmos casos dos testes do app (HealthMonitorTest, RefuelAndCrankTest, HealthRulesTest): o mesmo estado
  const viagens = (check, values, flag = () => false) => values.map((v, i) => ({ check, trip: i + 1, at: (i + 1) * 1000, value: v, flagged: flag(v), severe: false }));
  test('mesma decisão do app: repetição, normal do carro e mediana da mistura', () => {
    const vac = viagens('idle_vacuum', [0.42, 0.43, 0.43], (v) => v > 0.55);
    assert.equal(checkState('idle_vacuum', vac).level, 'LEARNING');
    const vac2 = viagens('idle_vacuum', [0.42, 0.43, 0.43, 0.44, 0.42]);
    assert.equal(movingBaseline(vac2), 0.43);
    assert.equal(checkState('idle_vacuum', vac2).level, 'OK');
    assert.equal(checkState('idle_vacuum', viagens('idle_vacuum', [0.42, 0.43, 0.43, 0.44, 0.42, 0.51, 0.51, 0.52])).level, 'WATCH');
    // Mistura: viagens soltas não dão atenção; a mediana acima de 15 % dá
    assert.equal(checkState('stft_idle', viagens('stft_idle', [4, 17, -6, 18, 2])).level, 'OK');
    assert.equal(checkState('stft_idle', viagens('stft_idle', [14, 17, 16.4, 18, 15.6])).level, 'WATCH');
    assert.equal(checkState('stft_idle', viagens('stft_idle', [-30, -30])).level, 'OK');
    // Partida 0,6 V abaixo do normal, ainda acima de 9,6 V
    assert.equal(checkState('crank_v', viagens('crank_v', [10.6, 10.6, 10.6, 10.6, 10.6, 10, 10, 9.95])).level, 'WATCH');
    // Repetição: 2 de 3 ainda não; 3 de 4 sim; grave vale na primeira
    const carga = (vs) => viagens('charging', vs, (v) => v < 13.2);
    assert.equal(checkState('charging', carga([13, 14.1, 13])).level, 'OK');
    assert.equal(checkState('charging', carga([13, 14.1, 13, 13])).level, 'WATCH');
    assert.equal(checkState('overheat', [{ check: 'overheat', trip: 1, at: 1, value: 107, flagged: true, severe: true }]).level, 'ALERT');
  });

  test('normal móvel: acompanha a piora lenta (o CUSUM pega), pega a queda de repente', () => {
    let v = 10.6;
    const vs = [...Array(9).fill(10.6), ...Array.from({ length: 21 }, () => (v -= 0.03))];
    const lento = checkState('crank_v', viagens('crank_v', vs).slice(-HEALTH_RULES.keep));
    // O normal móvel acompanha a piora e não marca nenhuma viagem; a soma dos desvios (CUSUM) dá atenção
    assert.equal(lento.flaggedRecent, 0);
    assert.equal(lento.drift?.dir, -1);
    assert.equal(lento.level, 'WATCH');
    const queda = viagens('crank_v', [...vs, v - 0.6, v - 0.6, v - 0.6]).slice(-HEALTH_RULES.keep);
    assert.equal(checkState('crank_v', queda).level, 'WATCH');
  });

  test('estado por parte: zerar descarta as viagens de antes; textos e selos do app', () => {
    const trips = [
      ...viagens('charging', [13, 13, 13], () => true),
      { check: 'esp_batt', trip: 3, at: 3000, value: -1.8, flagged: true, severe: false },
      ...viagens('warmup', [8]),
    ];
    const subs = decideHealth(trips, {}, 'OK');
    assert.equal(subs.find((x) => x.id === 'electric').level, 'WATCH');
    assert.equal(subs.find((x) => x.id === 'cooling').level, 'OK');
    assert.equal(subs.find((x) => x.id === 'central').level, 'OK');
    assert.equal(decideHealth(trips, { electric: 2500 }).find((x) => x.id === 'electric').level, 'OK');
    const st = healthState(trips, {}, 2);
    assert.equal(st.label, 'Verificar');
    const ele = st.subsystems.find((x) => x.id === 'electric');
    assert.equal(ele.name, 'Elétrica');
    assert.equal(ele.label, 'Atenção');
    assert.match(ele.lines[0].text, /^13,00 V acima de 1\.500 rpm: o alternador pode não estar carregando bem .* Fora do normal em 3 das últimas 3 viagens\.$/);
    assert.ok(ele.lines.some((l) => l.text.startsWith('A bateria lida pelo ESP32 ficou 1,8 V abaixo')));
    assert.equal(ele.lines[1].text, 'Tensão em repouso: precisa do divisor da bateria no ESP32.');
    assert.deepEqual(stateSummary(st).map((x) => x.level), ['bad', 'ok', 'warn']);
    assert.equal(healthState([], {}), null);
  });

  test('mistura pelo padrão das duas faixas e partida julgada com a carga da mesma viagem (21ª busca)', () => {
    // Rica só na marcha lenta (viagens 261, 269 e 272 do Uno): não é ar falso nem etanol, é causa da lenta
    assert.match(mixtureText(-21.9, -3.1, 15), /^Rica só na marcha lenta: a injeção tira 21,9% parada e 3,1% rodando\..*cânister/);
    assert.match(mixtureText(18, 2, 15), /^Pobre só na marcha lenta.*ar falso/);
    assert.match(mixtureText(-18, -17, 15), /^Rica parada e rodando/);
    assert.match(mixtureText(18, 16, 15), /^Pobre parada e rodando/);
    assert.match(mixtureText(2, 17, 15), /^Fora do normal só rodando \(a injeção acrescenta 17,0%/);
    assert.equal(mixtureText(-12, -3, 15), null);
    assert.equal(mixtureText(-20, null, 15), null);
    assert.equal(mixtureText(-20, 14, 15), null);   // sinais opostos e rodando fora do "calmo": sem padrão claro
    // Mesmo estado no pré-diagnóstico: mediana mostrada e a linha do padrão
    const mix = [...viagens('stft_idle', [-20.3, -21.9, -25.8]), ...viagens('stft_cruise', [-2.3, -3.9, -7.8, -0.8, -3.1])];
    const m = healthState(mix, {}, 0).subsystems.find((x) => x.id === 'mixture');
    assert.equal(m.level, 'WATCH');
    assert.match(m.lines[0].text, /^Em marcha lenta a injeção tira 21,9% de combustível, fora do normal \(mistura rica: cânister, bico pingando ou pressão alta\)\. Mediana das últimas 3 viagens\./);
    assert.ok(m.lines.at(-1).text.startsWith('Rica só na marcha lenta'));
    assert.equal(m.lines.at(-1).flag, true);
    // Bateria: carga pela tensão em repouso
    assert.equal(socPct(12.45), 75);
    assert.equal(socPct(11.5), 0);
    assert.equal(socPct(9), null);   // fora da faixa de repouso
    assert.equal(socPct(14), null);
    assert.match(crankText(9.25, true, 12.24), /^Caiu a 9,25 V na partida com a bateria em ≈ 50% de carga\..*não prova bateria fraca/);
    assert.match(crankText(9.25, true, 12.55), /abaixo do normal deste carro ou de 9,6 V/);   // 88 %: entre os dois, texto de sempre
    assert.match(crankText(9.25, true, 12.62), /^Caiu a 9,25 V na partida com a bateria carregada \(≈ 96%\): bateria fraca/);
    assert.match(crankText(9.25, true, null), /abaixo do normal deste carro ou de 9,6 V/);
    assert.equal(crankText(10.2, false, 12.2), '10,20 V na partida.');
    assert.match(batteryText(12.24, 13.76), /^A bateria vive com pouca carga: o repouso das últimas viagens fica em 12,24 V \(≈ 50%\), com o alternador carregando bem \(13,76 V\)\./);
    assert.equal(batteryText(12.5, 13.8), null);
    assert.equal(batteryText(12.2, 13.1), null);   // alternador fraco: a checagem da carga já avisa
    const ele = [...viagens('rest_v', [12.24, 12.22, 12.44]), ...viagens('crank_v', [9.13, 9.12, 9.5], (v) => v < 9.6), ...viagens('charging', [13.8, 13.6, 13.4])];
    const e = healthState(ele, {}, 0).subsystems.find((x) => x.id === 'electric');
    assert.match(e.lines.find((l) => l.text.startsWith('Caiu a')).text, /com a bateria em ≈ 74% de carga/);
    assert.ok(e.lines.some((l) => l.text.startsWith('A bateria vive com pouca carga')));
  });

  test('desgaste lento: últimos 30 dias contra 60 a 180 dias atrás', () => {
    const now = Date.UTC(2026, 11, 1, 15);
    const dia = (ago) => new Date(now - ago * 86_400_000).toISOString().slice(0, 10);
    const linhas = (check, ago, median) => ago.map((a) => ({ check, day: dia(a), median, trips: 2 }));
    const wear = [...linhas('rest_v', [100, 90, 80, 70], 12.55), ...linhas('rest_v', [20, 10, 5, 1], 12.3),
      ...linhas('charging', [100, 90, 80], 14.1), ...linhas('charging', [10, 5, 1], 14.0)];
    const f = wearFindings(wear, [], {}, now);
    assert.equal(f.length, 1);
    assert.equal(f[0].topic, 'Desgaste lento');
    assert.equal(f[0].level, 'warn');
    assert.match(f[0].text, /^Bateria em repouso \(ESP32\) caiu de 12,55 para 12,30 V/);
    // Pouco dado num dos períodos: não fala
    assert.deepEqual(wearFindings(linhas('rest_v', [20, 10], 12.3), [], {}, now), []);
    // Parte zerada depois do período antigo: não compara com o que veio antes
    assert.equal(wearFindings(wear, [], { electric: now - 40 * 86_400_000 }, now).length, 0);
    // Nada mudou: um achado normal
    assert.deepEqual(wearFindings(linhas('charging', [100, 90, 80, 10, 5, 1], 14.1), [], {}, now).map((x) => x.level), ['ok']);
    // Sem o ESP32: a bateria pelo OBD, do resumo diário
    const dias = [100, 90, 80, 10, 5, 1].map((a) => ({ day: dia(a), voltsOffAvg: a > 50 ? 12.6 : 12.35 }));
    assert.match(wearFindings([], dias, {}, now)[0].text, /^A bateria com o motor desligado \(pelo OBD\) caiu de 12,60 para 12,35 V/);
  });

  test('gráficos e tabela', () => {
    const h = buildHealth([dia(0), dia(1, { stftWarmAvg: null })]);
    assert.deepEqual(h.chart.labels, ['01/10', '02/10']);
    assert.deepEqual(h.chart.stftWarm, [1, null]);
    assert.equal(h.table[0].day, '02/10/2026');
    assert.equal(h.since, '01/10/2026');
  });
});

describe('manutenção no painel', () => {
  test('texto do vencimento, selo e histórico', () => {
    const m = buildMaintenance({ items: [
      { id: 1, name: 'Óleo', notes: null, records: [{ id: 1, ts: Date.UTC(2026, 9, 1, 15), odometerKm: 183000, cost: 230 }],
        status: { level: 'SOON', nextKm: 190000, remainingKm: 400, nextAt: null, remainingDays: null } },
      { id: 2, name: 'Fluido de freio', notes: null, records: [],
        status: { level: 'DUE', nextKm: null, remainingKm: null, nextAt: Date.UTC(2026, 9, 1, 15), remainingDays: -12 } },
    ], totalCost: 230, due: 1, soon: 1, odometerKm: 189600 });
    assert.equal(m.items[0].when, 'faltam 400 km (aos 190.000 km)');
    assert.equal(m.items[0].label, 'Perto de vencer');
    assert.equal(m.items[0].last, '01/10/2026 · 183.000 km');
    assert.equal(m.items[0].spent, 230);
    assert.equal(m.items[1].when, 'vencido há 12 dias');
    assert.equal(m.items[1].tone, 'bad');
    assert.equal(m.items[1].last, null);
  });
  test('vida do óleo: %, barra na cor do nível, fator do uso, óleo colocado e aviso fora do manual', () => {
    const oilItem = (oil, level = 'OK') => buildMaintenance({ items: [
      { id: 1, name: 'Troca de óleo', wear: 'engine_oil', oilViscosity: '5W-30, 10W-30', oilApiMin: 'SL', notes: null, records: [],
        status: { level, nextKm: null, remainingKm: 3000, nextAt: null, remainingDays: null, oil } },
    ], totalCost: 0, due: 0, soon: 0, odometerKm: null }).items[0].oil;
    const o = oilItem({ lifePct: 54.2, usedKm: 4580, realKm: 3000, factor: 1.6, intervalKm: 10000, intervalMonths: 12, base: 'semissintetico', viscosity: '20W-50', api: 'SN', specOk: false }, 'SOON');
    assert.equal(o.pct, 54);
    assert.equal(o.barTone, 'warning');
    assert.equal(o.factorLabel, 'Uso severo');
    assert.equal(o.base, 'Semissintético');
    assert.equal(o.specOk, false);
    assert.equal(o.specText, 'O manual pede 5W-30 ou 10W-30 API SL ou superior.');
    const sem = oilItem({ lifePct: null, usedKm: null, realKm: null, factor: null, intervalKm: 5000, intervalMonths: 6, base: 'mineral', viscosity: null, api: null, specOk: true });
    assert.equal(sem.hasLife, false);
    assert.equal(sem.factorLabel, null);
    assert.equal(sem.barTone, 'success');
    assert.equal(oilItem({ lifePct: 99, usedKm: 10, realKm: 10, factor: 1, intervalKm: 10000, intervalMonths: 12, base: null, viscosity: null, api: null, specOk: true }).factorLabel, 'Uso normal');
    // Item comum (sem oil na situação): nada da vida do óleo
    const comum = buildMaintenance({ items: [{ id: 2, name: 'Velas', notes: null, records: [], status: { level: 'OK', nextKm: null, remainingKm: null, nextAt: null, remainingDays: null } }], totalCost: 0, due: 0, soon: 0, odometerKm: null });
    assert.equal(comum.items[0].oil, null);
  });
  test('documentos do carro saem separados, com a data da renovação e fora do gasto dos serviços', () => {
    const m = buildMaintenance({ items: [
      { id: 1, name: 'Óleo', kind: 'service', notes: null, records: [{ id: 1, ts: Date.UTC(2026, 9, 1, 15), odometerKm: 183000, cost: 230 }],
        status: { level: 'OK', nextKm: 193000, remainingKm: 3400, nextAt: null, remainingDays: null } },
      { id: 2, name: 'IPVA', kind: 'document', notes: null, records: [{ id: 2, ts: Date.UTC(2026, 0, 20, 15), odometerKm: null, cost: 812.5 }],
        status: { level: 'SOON', nextKm: null, remainingKm: null, nextAt: Date.UTC(2027, 0, 20, 15), remainingDays: 20 } },
    ], totalCost: 1042.5, due: 0, soon: 1, odometerKm: 189600 });
    assert.deepEqual(m.items.map((i) => i.name), ['Óleo']);
    assert.deepEqual(m.documents.map((i) => i.name), ['IPVA']);
    assert.equal(m.documents[0].when, 'até 20/01/2027 (20 dias)');
    assert.equal(m.documents[0].renewed, '20/01/2026');
    assert.equal(m.documents[0].spent, 812.5);
    assert.equal(m.totalCost, 230);
  });
});

describe('saúde do adaptador e do app', () => {
  test('ano do veículo como no documento do carro', async () => {
    const { vehicleYearLabel } = await import('../src/modules/devices/adapter-status.js');
    assert.equal(vehicleYearLabel(null), null);
    assert.equal(vehicleYearLabel({ vehicle: { manufactureYear: 2012, modelYear: 2013 } }), '2012/2013');
    assert.equal(vehicleYearLabel({ vehicle: { manufactureYear: 2013, modelYear: 2013 } }), '2013');
    assert.equal(vehicleYearLabel({ vehicle: { manufactureYear: null, modelYear: 2013 } }), '2013');
    assert.equal(vehicleYearLabel({ vehicle: { manufactureYear: 2012 } }), '2012');
  });

  test('monta o cartão com os mesmos textos do app', async () => {
    const { buildAdapterStatus } = await import('../src/modules/devices/adapter-status.js');
    assert.equal(buildAdapterStatus(null), null);
    assert.equal(buildAdapterStatus({ updatedAt: null }), null);
    const c = buildAdapterStatus({
      updatedAt: '2026-12-10T12:00:00Z', appVersion: '0.9.119',
      adapter: { firmware: '2.5', core: '3.0.7', idf: 'v5.1.4', elf: '1a2b3c4d', bootReason: 'cao_de_guarda', uptimeS: 5400, lost: 0, bmp: 'ok', lsm: 'ok', mag: 'ausente' },
      fault: { task: 'can', pc: '0x400d1234', backtrace: ['0x400d1234', '0x400d5678'], receivedAt: 1 },
      appExits: [{ at: 1, reason: 'SIGNALED' }, { at: 2, reason: 'CRASH', description: 'NullPointerException' }, { at: 3, reason: 'NOVO' }],
    });
    assert.equal(c.rows[0].value, '2.5 · core 3.0.7 · IDF v5.1.4 · build 1a2b3c4d');
    const inicio = c.rows.find((r) => r.label === 'Último início');
    assert.equal(inicio.value, 'cão de guarda (travou e reiniciou)');
    assert.equal(inicio.warn, true);
    assert.equal(c.rows.find((r) => r.label === 'Ligado há').value, '1 h 30 min');
    assert.equal(c.rows.find((r) => r.label === 'Sensores').warn, true);
    assert.equal(c.fault.backtrace, '0x400d1234 0x400d5678');
    assert.deepEqual(c.exits.map((e) => e.kind), ['system', 'bug', 'system']);
    assert.equal(c.exits[2].label, 'NOVO');
    assert.equal(c.exitsBug, 1);
    assert.equal(c.rows.find((r) => r.label === 'Atualização pelo app'), undefined, 'firmware 2.5 não diz nada da atualização');
    const linha = (adapter) => buildAdapterStatus({ updatedAt: '2026-12-12T12:00:00Z', adapter }).rows.find((r) => r.label === 'Atualização pelo app');
    assert.equal(linha({ firmware: '2.6', ota: true, particao: 'app1', otaEstado: 'ok' }).value, 'Aceita (área app1).');
    assert.equal(linha({ firmware: '2.6', ota: true, otaEstado: 'pendente' }).value, 'Versão nova gravada, esperando se confirmar.');
    const voltou = linha({ firmware: '2.6', ota: true, otaVoltou: true });
    assert.match(voltou.value, /não subiu/);
    assert.equal(voltou.warn, true);
    assert.match(linha({ firmware: '2.5', ota: false }).value, /só pelo cabo USB/);
    // Senha do Bluetooth (firmware 2.7): os mesmos textos do app; firmware antigo não diz nada
    const senha = (adapter) => buildAdapterStatus({ updatedAt: '2026-12-12T12:00:00Z', adapter }).rows.find((r) => r.label === 'Senha do Bluetooth');
    const padrao = senha({ firmware: '2.7', senhaPadrao: true });
    assert.equal(padrao.value, 'Padrão de fábrica (1234): troque no app.');
    assert.equal(padrao.warn, true);
    assert.equal(senha({ firmware: '2.7', senhaPadrao: false }).value, 'Própria.');
    assert.equal(senha({ firmware: '2.7', senhaPadrao: false }).warn, false);
    assert.equal(senha({ firmware: '2.6' }), undefined);
    // Velocidade da rede (firmware 3.1): os mesmos textos do cartão do app
    const vel = (adapter) => buildAdapterStatus({ updatedAt: '2026-12-16T12:00:00Z', adapter }).rows.find((r) => r.label === 'Velocidade da rede');
    assert.equal(vel({ firmware: '3.1', bitrateKbps: 50, bitrateMode: 'auto' }).value, '50 kbps (automática)');
    assert.equal(vel({ firmware: '3.1', bitrateKbps: 33.3, bitrateMode: 'fixa' }).value, '33,3 kbps (fixa)');
    assert.equal(vel({ firmware: '3.1', bitrateKbps: 50, bitrateMode: 'procurando' }).value, 'Procurando a velocidade da rede');
    assert.equal(vel({ firmware: '3.0' }), undefined);
    // Os mesmos textos no app (app-painel.js)
    const painelApp = readFileSync(new URL('../../../app/src/main/assets/web/app-painel.js', import.meta.url), 'utf8');
    for (const t of ["auto: 'automática'", "fixa: 'fixa'", 'Procurando a velocidade da rede']) assert.ok(painelApp.includes(t), t);
    // Pronto para viajar: os mesmos textos dos Ajustes do app; opcional não conta como pendência; id estranho fica fora
    const pronto = buildAdapterStatus({
      updatedAt: '2026-12-16T12:00:00Z',
      ready: [{ id: 'battery', ok: false }, { id: 'companion', ok: false }, { id: 'bluetooth', ok: true }, { id: 'outro', ok: false }],
    });
    assert.deepEqual(pronto.ready.map((r) => r.label), ['Sem restrição de bateria', 'Vínculo com o Android', 'Permissão de Bluetooth']);
    assert.equal(pronto.readyMissing, 1);
    assert.equal(pronto.ready[1].optional, true);
    assert.deepEqual(buildAdapterStatus({ updatedAt: '2026-12-16T12:00:00Z' }).ready, []);
  });

  test('Pronto para viajar: rótulos iguais aos do app', async () => {
    const kt = readFileSync(new URL('../../../app/src/main/java/com/universal/obddashboard/service/TravelReadiness.kt', import.meta.url), 'utf8');
    const app = Object.fromEntries([...kt.matchAll(/Item\(\s*"(\w+)",\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => [m[1], m[2].replace(/\\"/g, '"')]));
    const painel = readFileSync(new URL('../src/modules/devices/adapter-status.js', import.meta.url), 'utf8');
    assert.equal(Object.keys(app).length, 8);
    for (const [id, label] of Object.entries(app)) assert.ok(painel.includes(`${id}: '${label}'`), `${id}: ${label}`);
  });
});


describe('pneus (TPMS) no painel', () => {
  test('mesmas regras e nomes da tela Pneus do app, sem endereço de sensor', async () => {
    const { buildTires, coldKpa, tireEval } = await import('../src/modules/devices/tires.js');
    assert.equal(buildTires(null), null);
    assert.equal(buildTires({ tires: null, days: [] }), null);
    assert.ok(Math.abs(coldKpa(180, 50) - 153.88) < 0.01);
    assert.equal(coldKpa(200, null), 200);
    // Limites: muito baixa (≤ 80 % ou 150 kPa), baixa (< 90 %), alta (> 120 %), quente (≥ 75 °C)
    assert.equal(tireEval({ kpa: 160, tempC: 20 }, 206.8, null, 0).text, 'Muito baixa');
    assert.equal(tireEval({ kpa: 180, tempC: 20 }, 206.8, null, 0).text, 'Baixa');
    assert.equal(tireEval({ kpa: 260, tempC: 20 }, 206.8, null, 0).text, 'Alta');
    assert.equal(tireEval({ kpa: 210, tempC: 80 }, 206.8, null, 0).text, 'Quente');
    assert.equal(tireEval({ kpa: 207, tempC: 20, leak: true }, 206.8, null, 0).text, 'Perdendo ar');
    assert.equal(tireEval({ kpa: null }, 206.8, null, 0).text, 'Aguardando');
    assert.equal(tireEval(undefined, 206.8, null, 0).text, 'Não pareado');
    const now = Date.parse('2026-12-27T15:00:00Z');
    const w = (pos, kpa, extra = {}) => ({ pos, kpa, tempC: 20, battV: 2.9, battPct: null, ageMs: 5000, alarm: false, leak: false, lossKpaDay: null, spark: [], ...extra });
    const t = buildTires({
      at: '2026-12-27T14:58:00Z',
      tires: { unit: 'psi', targetKpa: { front: 206.8, rear: 220.6 }, wheels: [w('FL', 206.8), w('FR', 180), w('RL', 200, { leak: true, lossKpaDay: 2.1, battV: 2.3 })] },
      days: [
        { day: '2026-12-25', pos: 'FL', minKpa: 206.8, maxKpa: 210, maxTempC: 30 },
        { day: '2026-12-26', pos: 'FL', minKpa: 205, maxKpa: 209, maxTempC: 28 },
        { day: '2026-12-26', pos: 'RL', minKpa: 204, maxKpa: 206, maxTempC: null },
      ],
    }, now);
    assert.deepEqual(t.wheels.map((x) => x.name), ['Dianteiro esq.', 'Dianteiro dir.', 'Traseiro esq.', 'Traseiro dir.']);
    assert.deepEqual(t.wheels.map((x) => x.text), ['Normal', 'Baixa', 'Perdendo ar', 'Não pareado']);
    assert.equal(t.wheels[0].cold, 30);
    assert.equal(t.wheels[0].age, 'há 2 min', 'idade = a do app mais o tempo desde o envio');
    assert.equal(t.wheels[2].lossDay, 0.3);
    assert.match(t.wheels[2].notes, /pilha fraca/);
    assert.match(t.wheels[0].notes, /diferente do outro lado/);
    assert.equal(t.worst, 'warn');
    assert.deepEqual(t.target, { front: 30, rear: 32 });
    // Gráfico: um ponto por dia e roda; faixa da menor baixa à maior alta
    assert.deepEqual(t.chart.labels, ['25/12', '26/12']);
    assert.deepEqual(t.chart.series[0].data, [30, 29.7]);
    assert.deepEqual(t.chart.series[2].data, [null, 29.6]);
    assert.equal(t.chart.low, 27);
    assert.equal(t.chart.high, 38.4);
    assert.equal(t.table[0].day, '26/12', 'tabela do mais novo para o mais velho');
    assert.ok(!JSON.stringify(t).match(/[0-9A-F]{2}(:[0-9A-F]{2}){5}/i));
    // Retrato velho (mais de 15 min): sem sinal, com a última leitura
    const old = buildTires({ at: '2026-12-27T14:00:00Z', tires: { unit: 'bar', targetKpa: { front: 200, rear: 200 }, wheels: [w('FL', 200)] }, days: [] }, now);
    assert.equal(old.wheels[0].text, 'Sem sinal');
    assert.equal(old.wheels[0].stale, true);
    assert.equal(old.wheels[0].cold, 2);
    assert.equal(old.days, 0);
    // Sem sinal rodando, pilha pelo aviso do sensor, dias abaixo e calibrar agora (pneu quente)
    const n2 = buildTires({
      at: '2026-12-27T14:58:00Z',
      tires: { unit: 'psi', targetKpa: { front: 206.8, rear: 206.8 }, wheels: [w('FL', 230, { tempC: 40 }), w('FR', null, { lost: true, ageMs: null }), w('RL', 186, { battLow: true, lowDays: 4 })] },
      days: [],
    }, now, [
      { ts: '2026-12-20T12:00:00Z', liters: 40, pricePerLiter: 6 },
      { ts: '2026-12-10T12:00:00Z', liters: 35, pricePerLiter: 5.8 },
      { ts: '2026-10-01T12:00:00Z', liters: 40, pricePerLiter: 5 },
    ]);
    assert.equal(n2.wheels[1].text, 'Sem sinal');
    assert.match(n2.wheels[1].notes, /10 min rodando/);
    assert.match(n2.wheels[2].notes, /pilha fraca/);
    assert.equal(n2.wheels[2].lowDays, 4);
    assert.equal(n2.wheels[0].calibrateNow, 33, 'a 40 °C, 30 psi a frio = 33 psi no calibrador');
    assert.equal(n2.wheels[2].calibrateNow, null, 'a 20 °C não muda');
    // Custo: média de (0 + 3) psi abaixo (o sem sinal fica fora) = 1,5 psi × 0,2 % × 75 L do mês × R$ 6
    assert.equal(n2.cost, 1.36);
    assert.equal(buildTires({ at: '2026-12-27T14:58:00Z', tires: { unit: 'psi', targetKpa: { front: 206.8, rear: 206.8 }, wheels: [w('FL', 206.8)] }, days: [] }, now, []).cost, null);
  });
});
