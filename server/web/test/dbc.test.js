import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  bruto, casasDecimais, idsDoPerfil, juntarNoPerfil, lerDbc, paraId, paraPerfil, posicoes, textoDoArquivo, valor,
} from '../src/modules/projeto/public/dbc.mjs';
import { converter, lerArgumentos } from '../scripts/dbc-para-perfil.mjs';
import { validarPerfil } from '../scripts/validar-perfis.mjs';

// DBC fictício (docs/exemplos/carro-exemplo.dbc, em Windows-1252) e o caso comum com o app: os sinais que o conversor
// deve gerar e os valores de referência decodificados pelo cantools.
const EXEMPLO = new URL('../../../docs/exemplos/carro-exemplo.dbc', import.meta.url);
const CASO = JSON.parse(readFileSync(new URL('./fixtures/dbc-exemplo.json', import.meta.url), 'utf8'));
const GENERICO = JSON.parse(readFileSync(new URL('../../../app/src/main/assets/profiles/generic_obd2.json', import.meta.url), 'utf8'));
const dbc = () => lerDbc(textoDoArquivo(readFileSync(EXEMPLO)));

test('dbc: posições dos bits no Intel e no Motorola, como o CanBits do app', () => {
  assert.deepEqual(posicoes(4, 12, 'intel'), [15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4]);
  assert.deepEqual(posicoes(3, 12, 'motorola'), [3, 2, 1, 0, 15, 14, 13, 12, 11, 10, 9, 8]);
  assert.equal(posicoes(60, 8, 'intel'), null);
  assert.equal(posicoes(56, 9, 'motorola'), null);
  assert.equal(posicoes(0, 8, 'big'), null);
  const dados = [0x34, 0x12, 0xff];
  assert.equal(bruto(dados, posicoes(0, 16, 'intel')), 0x1234n);
  assert.equal(bruto(dados, posicoes(7, 16, 'motorola')), 0x3412n);
  assert.equal(bruto(dados, posicoes(16, 16, 'intel')), null, 'quadro curto');
  assert.equal(valor(0xffn, 8, true), -1);
  assert.equal(valor(0x800n, 12, true, 0.5, 1), -1023);
});

test('dbc: lê o exemplo (Windows-1252, ID de 29 bits, multiplex, comentários, tabela de valores e ponto flutuante)', () => {
  const d = dbc();
  assert.deepEqual(d.avisos, []);
  assert.deepEqual(d.mensagens.map((m) => m.frame), ['1A0', '2B0', '18FEF100']);
  assert.equal(d.mensagens[2].extendido, true);
  const motor = d.mensagens[0];
  assert.equal(motor.comentario, 'Motor (exemplo)');
  const temp = motor.sinais.find((s) => s.nome === 'TempAgua');
  assert.equal(temp.unidade, '°C');
  assert.equal(temp.ordem, 'motorola');
  assert.equal(temp.comentario, 'Temperatura da água');
  const painel = d.mensagens[1];
  assert.equal(painel.sinais.find((s) => s.nome === 'Pagina').multiplexador, true);
  assert.equal(painel.sinais.find((s) => s.nome === 'Hodometro').multiplexValor, 2);
  assert.deepEqual(painel.sinais.find((s) => s.nome === 'FreioMao').valores, { 0: 'Solto', 1: 'Puxado' });
  assert.equal(d.mensagens[2].sinais.find((s) => s.nome === 'ConsumoInst').flutuante, true);
});

test('dbc: o conversor gera os sinais do caso comum com o app, e o perfil passa no validador', () => {
  const r = paraPerfil(dbc());
  assert.deepEqual(r.signals, CASO.signals);
  assert.deepEqual(r.avisos, CASO.avisos);
  assert.ok(r.signals.every((s) => s.status === 'provavel'), 'sinal de DBC chega como provável');
  assert.deepEqual(validarPerfil(juntarNoPerfil(GENERICO, r.signals, 500)), []);
});

test('dbc: decodificar os quadros do caso dá os valores do cantools', () => {
  for (const q of CASO.quadros) {
    const id = Number.parseInt(q.linha.slice(1, q.linha[0] === 'T' ? 9 : 4), 16);
    const hex = q.linha.slice(q.linha[0] === 'T' ? 10 : 5);
    const dados = hex.match(/../g).map((h) => Number.parseInt(h, 16));
    const obtidos = {};
    for (const s of CASO.signals.filter((x) => Number.parseInt(x.frame, 16) === id)) {
      if (s.multiplex) {
        const m = s.multiplex;
        if (Number(bruto(dados, posicoes(m.start_bit, m.bit_length, m.byte_order ?? 'intel'))) !== m.value) continue;
      }
      const raw = bruto(dados, posicoes(s.start_bit, s.bit_length, s.byte_order ?? 'intel'));
      obtidos[s.id] = valor(raw, s.bit_length, s.signed ?? false, s.factor ?? 1, s.offset ?? 0);
    }
    assert.deepEqual(Object.keys(obtidos).sort(), Object.keys(q.valores).sort(), q.linha);
    for (const [k, v] of Object.entries(q.valores)) assert.ok(Math.abs(obtidos[k] - v) < 1e-6, `${q.linha} ${k}`);
  }
});

test('dbc: ids, casas decimais e ids já ocupados no perfil', () => {
  assert.equal(paraId('ESP_v_Signal'), 'esp_v_signal');
  assert.equal(paraId('RotacaoMotor'), 'rotacao_motor');
  assert.equal(paraId('2Velocidade'), 's_2_velocidade');
  assert.equal(paraId('Tensão'), 'tensao');
  assert.equal(casasDecimais(0.25), 2);
  assert.equal(casasDecimais(1, -40), 0);
  assert.equal(casasDecimais(1e-7), 6);
  // "speed" já é saída do perfil genérico: o sinal do DBC ganha o nome da mensagem na frente.
  const texto = 'BO_ 100 VEL: 8 X\n SG_ Speed : 0|8@1+ (1,0) [0|255] "km/h" Y\n';
  const r = paraPerfil(lerDbc(texto), { idsOcupados: idsDoPerfil(GENERICO) });
  assert.equal(r.signals[0].id, 'vel_speed');
  assert.ok(idsDoPerfil(GENERICO).includes('speed'));
});

test('dbc: DBC quebrado vira aviso, não erro', () => {
  const d = lerDbc('BO_ 1 A: 8 X\n SG_ quebrado : x|8@1+ (1,0) [0|1] "" Y\n SG_ Fora : 60|8@1+ (1,0) [0|1] "" Y\n');
  assert.match(d.avisos[0], /linha 2: sinal/);
  assert.match(paraPerfil(d).avisos[0], /A\.Fora ficou de fora: campo fora dos 8 bytes/);
  assert.match(lerDbc('nada aqui').avisos[0], /nenhuma mensagem/);
});

test('dbc: script de linha de comando (lista, filtro por quadro e sinal, junta no perfil)', () => {
  const texto = textoDoArquivo(readFileSync(EXEMPLO));
  assert.throws(() => lerArgumentos([]), /falta o arquivo/);
  assert.throws(() => lerArgumentos(['a.dbc', '--saida', 'x.json']), /precisa de --perfil/);
  const lista = converter(texto, lerArgumentos(['a.dbc', '--lista'])).texto;
  assert.match(lista, /^1A0 MOTOR_1 \(8 bytes\) - Motor \(exemplo\)$/m);
  assert.match(lista, /ConsumoInst: .*fica de fora: valor em ponto flutuante/);
  const bloco = JSON.parse(converter(texto, lerArgumentos(['a.dbc', '--quadros', '0x1a0', '--sinais', 'TempAgua,RotacaoMotor', '--kbps', '83,3'])).texto);
  assert.equal(bloco.can_listen.bitrate_kbps, 83.3);
  assert.deepEqual(bloco.can_listen.signals.map((s) => s.id), ['rotacao_motor', 'temp_agua']);
  const r = converter(texto, lerArgumentos(['a.dbc', '--perfil', 'g.json', '--kbps', '500']), GENERICO);
  assert.equal(r.perfil.can_listen.bitrate_kbps, 500);
  assert.equal(r.perfil.can_listen.signals.length, CASO.signals.length);
  assert.deepEqual(validarPerfil(r.perfil), []);
});
