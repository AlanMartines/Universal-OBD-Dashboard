// Regrava a galeria de perfis (/projeto/perfis) a partir dos perfis do repositório. O contêiner web só enxerga
// server/web: o resumo vai para src/modules/projeto/perfis.json e uma cópia de cada perfil (e do schema) para
// src/modules/projeto/public/perfis/, de onde a página oferece o download. Rodar a cada perfil novo ou alterado:
//   node scripts/galeria-perfis.mjs
// O teste do painel falha se a cópia ficar diferente do que este script gera.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PASTA_PERFIS, RAIZ, SCHEMA_PERFIL, validarPerfis } from './validar-perfis.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const RESUMO = resolve(here, '../src/modules/projeto/perfis.json');
export const PASTA_COPIAS = resolve(here, '../src/modules/projeto/public/perfis');

/** Protocolos do ELM327 pelo número do ATSPx. */
const PROTOCOLOS = {
  0: 'Busca automática',
  1: 'SAE J1850 PWM',
  2: 'SAE J1850 VPW',
  3: 'ISO 9141-2',
  4: 'ISO 14230-4 KWP (5 baud)',
  5: 'ISO 14230-4 KWP FAST',
  6: 'ISO 15765-4 CAN (11 bits, 500 kbit/s)',
  7: 'ISO 15765-4 CAN (29 bits, 500 kbit/s)',
  8: 'ISO 15765-4 CAN (11 bits, 250 kbit/s)',
  9: 'ISO 15765-4 CAN (29 bits, 250 kbit/s)',
  A: 'SAE J1939 CAN',
};

/**
 * Luzes de aviso que o perfil alimenta, com os mesmos nomes do painel do app (LIGHTS em dash.js) e de onde vem cada
 * uma. Sem a leitura, a luz some do painel do app: a galeria mostra só as que o perfil tem.
 */
const LUZES = [
  { nome: 'Injeção (MIL)', fontes: [['OBD', (s) => s.has('mil_on')], ['CAN', (s) => s.has('can_engine_light')]] },
  { nome: 'Temperatura do motor', fontes: [['OBD', (s, p) => s.has('coolant_temp') && p.thermal]] },
  { nome: 'Carga da bateria', fontes: [['OBD', (s) => s.has('battery_volts')], ['CAN', (s) => s.has('can_warn_a') || s.has('can_warn_b')]] },
  { nome: 'Pressão do óleo', fontes: [['CAN', (s) => s.has('can_oil_light') || s.has('can_oil_sensor_off')]] },
  { nome: 'Reserva', fontes: [['CAN', (s) => s.has('can_fuel_reserve')], ['cálculo', (_s, p) => p.fuel]] },
  { nome: 'Eletroventilador ligado', fontes: [['OBD', (s, p) => s.has('coolant_temp') && p.thermal]] },
  { nome: 'Farol ou lanterna acesos', fontes: [['CAN', (s) => s.has('can_lights')]] },
  { nome: 'Ar-condicionado ligado', fontes: [['CAN', (s) => s.has('can_ac')]] },
  { nome: 'Desembaçador traseiro ligado', fontes: [['CAN', (s) => s.has('can_defog')]] },
];

function protocolo(p) {
  const sp = [...(p.init_commands ?? [])].reverse().map((c) => c.replace(/ /g, '').toUpperCase()).find((c) => /^ATSPA?[0-9A-C]$/.test(c));
  const n = sp ? sp.at(-1) : null;
  const nome = n != null ? (PROTOCOLOS[n] ?? `Protocolo ${n}`) : null;
  if (p.protocol && p.protocol.toUpperCase() !== 'AUTO') return { nome: p.protocol, comando: sp ?? null };
  return { nome: nome ?? 'Busca automática', comando: sp ?? null };
}

/** Pasta de veiculos/ cujo README aponta para o perfil, com o mapa de conferência da rede CAN, se houver. */
function pastaDoVeiculo(arquivo) {
  const base = join(RAIZ, 'veiculos');
  for (const nome of readdirSync(base).sort()) {
    const readme = join(base, nome, 'README.md');
    if (nome.startsWith('_') || !existsSync(readme)) continue;
    if (readFileSync(readme, 'utf8').includes(`profiles/${arquivo}`)) return nome;
  }
  return null;
}

function sinaisDoMapa(pasta) {
  const mapa = pasta && join(RAIZ, 'veiculos', pasta, 'mapa-conferencia.json');
  if (!mapa || !existsSync(mapa)) return null;
  const d = JSON.parse(readFileSync(mapa, 'utf8'));
  const conta = { confirmado: 0, pendente: 0 };
  for (const i of d.can?.ids ?? []) for (const s of i.sinais ?? []) if (s.situacao in conta) conta[s.situacao] += 1;
  return conta;
}

function resumir({ arquivo, perfil: p }) {
  const pids = Object.values(p.pids).flat();
  const sinaisCan = p.can_listen?.signals ?? [];
  const saidas = new Set([
    ...pids.flatMap((x) => [...(x.formula != null ? [x.id] : []), ...(x.outputs ?? []).map((o) => o.id)]),
    ...sinaisCan.map((s) => s.id),
  ]);
  const pasta = pastaDoVeiculo(arquivo);
  const mapa = sinaisDoMapa(pasta);
  const luzes = LUZES.map((l) => ({ nome: l.nome, fontes: l.fontes.filter(([, tem]) => tem(saidas, p)).map(([f]) => f) }))
    .filter((l) => l.fontes.length)
    .map((l) => ({ nome: l.nome, fonte: l.fontes.join(' ou ') }));
  return {
    arquivo,
    id: p.profile_id,
    carro: p.vehicle_name,
    // Como no documento do carro: fabricação/modelo quando diferem (ex.: 2012/2013)
    ano: p.manufacture_year && p.model_year && p.manufacture_year !== p.model_year
      ? `${p.manufacture_year}/${p.model_year}` : (p.model_year ?? p.manufacture_year ?? null),
    motor: p.engine || null,
    central: p.ecu_model || null,
    protocolo: protocolo(p),
    pids: pids.length,
    saidas: saidas.size - sinaisCan.length,
    alertas: (p.alerts ?? []).length,
    tanqueL: p.fuel?.tank_capacity_l ?? null,
    can: p.can_listen
      ? {
        kbps: p.can_listen.bitrate_kbps ?? null,
        // No perfil só entram sinais confirmados no carro; os prováveis ficam no mapa de conferência da pasta
        confirmados: sinaisCan.length,
        provaveis: mapa ? mapa.pendente : null,
      }
      : null,
    luzes,
    pasta,
    mapaCan: pasta && existsSync(join(RAIZ, 'veiculos', pasta, 'mapa-can.md')) ? `veiculos/${pasta}/mapa-can.md` : null,
  };
}

/** O que o script grava: o resumo e as cópias (nome → texto). Recusa perfil fora do formato oficial. */
export function montarGaleria() {
  const perfis = validarPerfis();
  const ruins = perfis.filter((r) => r.erros.length);
  if (ruins.length) throw new Error(`perfil fora do formato: ${ruins.map((r) => `${r.arquivo} (${r.erros.join('; ')})`).join(', ')}`);
  const resumo = perfis.map(resumir)
    // o genérico por último: os carros de verdade primeiro
    .sort((a, b) => (a.id === 'generic_obd2') - (b.id === 'generic_obd2') || a.carro.localeCompare(b.carro, 'pt-BR'));
  const copias = Object.fromEntries([
    ...perfis.map((r) => [r.arquivo, readFileSync(join(PASTA_PERFIS, r.arquivo), 'utf8')]),
    ['perfil.schema.json', readFileSync(SCHEMA_PERFIL, 'utf8')],
  ]);
  return { resumo, copias };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { resumo, copias } = montarGaleria();
  writeFileSync(RESUMO, `${JSON.stringify(resumo, null, 1)}\n`);
  rmSync(PASTA_COPIAS, { recursive: true, force: true });
  mkdirSync(PASTA_COPIAS, { recursive: true });
  for (const [nome, texto] of Object.entries(copias)) writeFileSync(join(PASTA_COPIAS, nome), texto);
  console.log('ok:', RESUMO, `(${resumo.length} perfis)`);
}
