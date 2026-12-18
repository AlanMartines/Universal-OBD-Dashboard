// Perfis de carro: formato oficial (docs/perfil.schema.json), validação de todos os perfis do repositório e a galeria
// pública (/projeto/perfis). Não precisa de banco: a galeria só lê arquivos do próprio painel.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { PERFIL_FORM_URL } from '../src/modules/projeto/routes.js';
import { montarGaleria, PASTA_COPIAS, RESUMO } from '../scripts/galeria-perfis.mjs';
import { PASTA_PERFIS, validarPerfil, validarPerfis } from '../scripts/validar-perfis.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const RAIZ = resolve(HERE, '../../..');

/** Perfil mínimo no formato oficial; cada teste muda só o que interessa. */
function minimo(extra = {}) {
  return {
    profile_id: 'carro_de_teste',
    vehicle_name: 'Carro de teste',
    init_commands: ['ATZ', 'ATSP0'],
    pids: { high_frequency: [{ id: 'rpm', command: '010C', formula: '((A*256)+B)/4' }] },
    ...extra,
  };
}
const comComando = (command) => minimo({ pids: { high_frequency: [{ id: 'x', command, formula: 'A' }] } });

describe('formato oficial dos perfis', () => {
  test('todos os perfis do repositório seguem o schema (rode scripts/validar-perfis.mjs)', () => {
    const resultado = validarPerfis();
    assert.ok(resultado.length >= 2, 'perfis encontrados');
    for (const r of resultado) {
      assert.deepEqual(r.erros, [], r.arquivo);
      // cada perfil declara o schema por um caminho que existe a partir da própria pasta
      assert.equal(typeof r.perfil.$schema, 'string', `${r.arquivo}: falta "$schema"`);
      assert.ok(existsSync(resolve(PASTA_PERFIS, r.perfil.$schema)), `${r.arquivo}: ${r.perfil.$schema}`);
    }
  });

  test('o schema só aceita os modos de consulta: o modo 04 fica de fora, como no app', () => {
    for (const ok of ['010C', '01 0c', '03', '07', '0A', '0a', '0902', '020C00', 'ATRV', 'at rv']) {
      assert.deepEqual(validarPerfil(comComando(ok)), [], ok);
    }
    for (const ruim of ['04', '0400', '04 00', '14', '2E0101', '1001', '3101', '05', '06', '08', '010C1', '0', 'STPX', 'XYZ', '']) {
      assert.notDeepEqual(validarPerfil(comComando(ruim)), [], ruim);
    }
    // fallback e inicialização também
    assert.notDeepEqual(validarPerfil(minimo({ pids: { high_frequency: [{ id: 'v', command: '0142', formula: 'A', fallback_command: '04' }] } })), []);
    assert.notDeepEqual(validarPerfil(minimo({ init_commands: ['ATZ', '04'] })), []);
    assert.notDeepEqual(validarPerfil(minimo({ init_commands: ['0100'] })), []);
  });

  test('o schema pega erros de digitação e as regras do ProfileParser', () => {
    assert.deepEqual(validarPerfil(minimo()), []);
    assert.deepEqual(validarPerfil(minimo({ _comment: 'comentário livre', $schema: 'x' })), []);
    const erro = (p) => validarPerfil(p).join(' | ');
    assert.match(erro(minimo({ vehicle_nome: 'x' })), /vehicle_nome/);
    assert.match(erro(minimo({ profile_id: 'Com Espaço' })), /profile_id/);
    assert.match(erro(minimo({ schema_version: 2 })), /schema_version/);
    assert.match(erro(minimo({ pids: { high_frequency: [{ id: 'rpm', command: '010C', formul: 'A' }] } })), /formul/);
    // sem formula nem outputs, só o leitor de falhas
    assert.notEqual(erro(minimo({ pids: { high_frequency: [{ id: 'rpm', command: '010C' }] } })), '');
    assert.equal(erro(minimo({ pids: { diagnostics: [{ id: 'dtc', command: '03', decoder: 'dtc', dtc_kind: 'confirmed' }] } })), '');
    assert.match(erro(minimo({ alerts: [{ id: 'a', level: 'urgente', condition: 'rpm > 1', message: 'x' }] })), /alerts/);
    assert.match(erro(minimo({ fuel: { tank_capacity_l: 48, method: 'injecao' } })), /fuel\/method/);
    // regras que o schema não expressa
    assert.match(erro(minimo({ pids: { lenta: [{ id: 'rpm', command: '010C', formula: 'A' }] } })), /esteira/);
    assert.match(erro(minimo({ lanes: { rapida: { interval_ms: 100 } }, pids: { rapida: [{ id: 'rpm', command: '010C', formula: 'A' }, { id: 'rpm', command: '010D', formula: 'A' }] } })), /duplicada/);
    const can = (s) => minimo({ can_listen: { signals: [{ id: 'nivel', frame: '380', formula: 'A', ...s }] } });
    assert.equal(erro(can({ start: 5 })), '');
    assert.match(erro(can({ start: 6, length: 3 })), /8 bytes/);
    assert.match(erro(can({ start: 0, frame: '38G' })), /frame/);
    assert.match(erro(can({ id: 'rpm', start: 0 })), /duplicada/);
  });

  test('a galeria é a cópia atual dos perfis (rode scripts/galeria-perfis.mjs)', () => {
    const { resumo, copias } = montarGaleria();
    assert.deepEqual(JSON.parse(readFileSync(RESUMO, 'utf8')), resumo);
    assert.deepEqual(readdirSync(PASTA_COPIAS).sort(), Object.keys(copias).sort());
    for (const [nome, texto] of Object.entries(copias)) assert.equal(readFileSync(join(PASTA_COPIAS, nome), 'utf8'), texto, nome);
    const uno = resumo.find((p) => p.id === 'fiat_uno_vivace_7gf');
    assert.ok(uno.can.confirmados > 0 && uno.pids > 0 && uno.luzes.some((l) => l.nome === 'Pressão do óleo'));
    assert.equal(resumo.at(-1).id, 'generic_obd2');
  });

  test('formulário de contribuição avisa sobre os dados pessoais', () => {
    const nome = new URL(PERFIL_FORM_URL).searchParams.get('template');
    const form = readFileSync(join(RAIZ, '.github/ISSUE_TEMPLATE', nome), 'utf8');
    for (const campo of ['vehicle', 'year', 'engine', 'ecu', 'protocol', 'json', 'checked']) assert.match(form, new RegExp(`id: ${campo}\\b`), campo);
    assert.match(form, /VIN/);
    assert.match(form, /placa/);
    assert.match(form, /localização/);
  });
});

describe('galeria de perfis (/projeto/perfis)', () => {
  let web;
  before(async () => {
    web = await buildApp({
      logger: false,
      config: loadConfig({ APP_URL: 'https://painel.exemplo.test', INTERNAL_API_KEY: 'k'.repeat(40), FORM_SECRET: 's'.repeat(40), API_URL: 'http://127.0.0.1:9' }),
      pwned: async () => false,
    });
  });
  after(async () => web.close());

  test('página pública lista os perfis, com download do JSON e do schema', async () => {
    const res = await web.inject({ method: 'GET', url: '/projeto/perfis' });
    assert.equal(res.statusCode, 200);
    const html = res.body;
    assert.match(html, /Perfis de carro/);
    assert.match(html, /class="table table-sm table-striped table-hover/);
    assert.match(html, /thead class="table-dark"/);
    assert.match(html, /class="font-telemetry"/);
    assert.ok(!/<script(?![^>]*src=)/.test(html), 'sem script embutido');
    assert.ok(!/ style=/.test(html), 'sem estilo embutido');
    // o Handlebars escapa o '=' do endereço
    assert.ok(html.includes(`href="${PERFIL_FORM_URL.replace('=', '&#x3D;')}"`));
    assert.ok(html.includes('aria-current="page"') && html.includes('href="/projeto/perfis"'));
    for (const p of JSON.parse(readFileSync(RESUMO, 'utf8'))) {
      assert.ok(html.includes(p.carro), p.carro);
      assert.ok(html.includes(`href="/modules/projeto/perfis/${p.arquivo}"`), p.arquivo);
      const dl = await web.inject({ method: 'GET', url: `/modules/projeto/perfis/${p.arquivo}` });
      assert.equal(dl.statusCode, 200, p.arquivo);
      assert.equal(dl.body, readFileSync(join(PASTA_PERFIS, p.arquivo), 'utf8'), p.arquivo);
    }
    assert.match(html, /prováveis/);
    assert.equal((await web.inject({ method: 'GET', url: '/modules/projeto/perfis/perfil.schema.json' })).statusCode, 200);
  });

  test('importação de DBC: página pública, sem script nem estilo embutido, com o módulo do conversor', async () => {
    const res = await web.inject({ method: 'GET', url: '/projeto/perfis/dbc' });
    assert.equal(res.statusCode, 200);
    const html = res.body;
    assert.match(html, /Importar DBC/);
    assert.match(html, /nada é enviado ao servidor/);
    assert.match(html, /prováveis/);
    assert.match(html, /<script type="module" src="\/modules\/projeto\/dbc-pagina\.mjs/);
    assert.match(html, /thead class="table-dark"/);
    assert.ok(!/<script(?![^>]*src=)/.test(html), 'sem script embutido');
    assert.ok(!/ style=/.test(html), 'sem estilo embutido');
    assert.ok(html.includes('aria-current="page"') && html.includes('href="/projeto/perfis"'), 'menu marca Perfis');
    for (const v of ['33.3', '50', '500']) assert.ok(html.includes(`value="${v}"`), v);
    // as mesmas velocidades do firmware 3.1 e do app (EscutaVelocidade.VALORES)
    const app = readFileSync(new URL('../../../app/src/main/java/com/universal/obddashboard/can/EscutaVelocidade.kt', import.meta.url), 'utf8');
    const doApp = /VALORES = listOf\(([^)]*)\)/.exec(app)[1].match(/"[^"]+"/g).map((x) => x.slice(1, -1));
    assert.deepEqual([...html.matchAll(/<option value="([\d.]+)">/g)].map((m) => m[1]), doApp);
    for (const arq of ['dbc.mjs', 'dbc-pagina.mjs']) {
      const js = await web.inject({ method: 'GET', url: `/modules/projeto/${arq}` });
      assert.equal(js.statusCode, 200, arq);
      assert.ok(!js.body.includes('innerHTML'), `${arq} sem innerHTML`);
    }
    assert.match((await web.inject({ method: 'GET', url: '/projeto/perfis' })).body, /href="\/projeto\/perfis\/dbc"/);
  });

  test('o menu das páginas do projeto leva à galeria', async () => {
    for (const url of ['/projeto', '/sobre', '/projeto/veiculos', '/projeto/veiculos/fiat-uno-vivace-2012']) {
      const res = await web.inject({ method: 'GET', url });
      assert.equal(res.statusCode, 200, url);
      assert.ok(res.body.includes('href="/projeto/perfis"'), url);
    }
  });
});
