// Confere os perfis de carro do repositório (app/src/main/assets/profiles/*.json) contra o formato oficial
// (docs/perfil.schema.json, JSON Schema 2020-12) e contra as regras do ProfileParser que um schema não expressa.
// O Ajv já vem com o Fastify: nenhuma dependência nova. Rodar na raiz do server/web:
//   node scripts/validar-perfis.mjs            (todos os perfis do repositório)
//   node scripts/validar-perfis.mjs meu.json   (um arquivo qualquer)
import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import { posicoes } from '../src/modules/projeto/public/dbc.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const RAIZ = resolve(here, '../../..');
export const PASTA_PERFIS = join(RAIZ, 'app/src/main/assets/profiles');
export const SCHEMA_PERFIL = join(RAIZ, 'docs/perfil.schema.json');

/** Esteiras que o app usa quando o perfil não traz 'lanes' (VehicleProfile.DEFAULT_LANES). */
const ESTEIRAS_PADRAO = ['high_frequency', 'medium_frequency', 'diagnostics'];

let validarSchema = null;
function compilar() {
  if (!validarSchema) {
    const ajv = new Ajv2020({ allErrors: true, allowUnionTypes: true, strict: true });
    validarSchema = ajv.compile(JSON.parse(readFileSync(SCHEMA_PERFIL, 'utf8')));
  }
  return validarSchema;
}

/** O que o ProfileParser recusa e o schema não alcança: esteira sem declaração, saída repetida, bytes e bits do quadro. */
function regrasDoParser(p) {
  const erros = [];
  const esteiras = p.lanes ? Object.keys(p.lanes) : ESTEIRAS_PADRAO;
  const saidas = new Set();
  const saida = (id, ctx) => {
    if (saidas.has(id)) erros.push(`${ctx}: saída '${id}' duplicada`);
    saidas.add(id);
  };
  for (const [esteira, lista] of Object.entries(p.pids ?? {})) {
    if (!esteiras.includes(esteira)) erros.push(`/pids/${esteira}: esteira não declarada em 'lanes'`);
    for (const pid of Array.isArray(lista) ? lista : []) {
      const ctx = `PID '${pid.id}'`;
      if (pid.formula != null) saida(pid.id, ctx);
      for (const o of pid.outputs ?? []) saida(o.id, ctx);
      const fb = (pid.fallback_decoder ?? pid.decoder ?? 'formula').toLowerCase();
      if (pid.fallback_command != null && pid.fallback_formula == null && pid.formula == null && fb !== 'elm_voltage' && fb !== 'atrv') {
        erros.push(`${ctx}: 'fallback_formula' obrigatório`);
      }
    }
  }
  for (const s of p.can_listen?.signals ?? []) {
    if (Number.isInteger(s.start) && (s.start + (s.length ?? 1)) > 8) erros.push(`Sinal CAN '${s.id}': start + length passa dos 8 bytes do quadro`);
    if (s.start_bit != null && !posicoes(s.start_bit, s.bit_length, s.byte_order ?? 'intel')) {
      erros.push(`Sinal CAN '${s.id}': start_bit/bit_length/byte_order passam dos 8 bytes do quadro`);
    }
    const m = s.multiplex;
    if (m && (!posicoes(m.start_bit, m.bit_length, m.byte_order ?? 'intel') || (m.bit_length < 53 && m.value >= 2 ** m.bit_length))) {
      erros.push(`Sinal CAN '${s.id}': multiplex fora do quadro ou valor que não cabe no seletor`);
    }
    saida(s.id, `Sinal CAN '${s.id}'`);
  }
  return erros;
}

/** Lista de erros do perfil (vazia se ele está no formato oficial). */
export function validarPerfil(perfil) {
  const validar = compilar();
  const erros = validar(perfil)
    ? []
    : validar.errors.map((e) => `${e.instancePath || '/'} ${e.message}${e.params?.additionalProperty ? ` ('${e.params.additionalProperty}')` : ''}`);
  return erros.length ? erros : regrasDoParser(perfil);
}

/** Perfis do repositório: [{ arquivo, perfil, erros }]. O nome do arquivo precisa ser o profile_id. */
export function validarPerfis(pasta = PASTA_PERFIS) {
  return readdirSync(pasta).filter((f) => f.endsWith('.json')).sort().map((arquivo) => {
    let perfil;
    try {
      perfil = JSON.parse(readFileSync(join(pasta, arquivo), 'utf8'));
    } catch (e) {
      return { arquivo, perfil: null, erros: [`JSON inválido: ${e.message}`] };
    }
    const erros = validarPerfil(perfil);
    if (perfil.profile_id && `${perfil.profile_id}.json` !== arquivo) erros.push(`o arquivo deve se chamar ${perfil.profile_id}.json`);
    return { arquivo, perfil, erros };
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const resultado = args.length
    ? args.map((f) => {
      const perfil = JSON.parse(readFileSync(f, 'utf8'));
      return { arquivo: basename(f), erros: validarPerfil(perfil) };
    })
    : validarPerfis();
  let falhas = 0;
  for (const r of resultado) {
    if (r.erros.length) {
      falhas += 1;
      console.error(`✗ ${r.arquivo}`);
      for (const e of r.erros) console.error(`  ${e}`);
    } else console.log(`✓ ${r.arquivo}`);
  }
  process.exit(falhas ? 1 : 0);
}
