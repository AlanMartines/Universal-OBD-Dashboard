# Mapa da rede CAN: Fiat Uno Vivace 1.0 Flex 2012/2013 (IAW 7GF)

<!-- Gerado por tools/can-capture/mapa_conferencia.py a partir de mapa-conferencia.json e inventario-can.json. Não editar à mão. -->

Carroceria, pinos 6/14 do conector OBD, 50 kbit/s, tolerante a falhas (ISO 11898-3). Escuta só pelo ESP32 em listen-only. Atualizado em 04/12/2026. A mesma informação está no painel, em `/projeto/conferencia`.

Inventário: 20 gravações, 5,34 h, 1256328 quadros (gerado em 04/12/2026).

**Situações:**
- **Confirmado:** conferido com o painel, o ELM327, a bomba ou um teste do Roteiro de captura.
- **Pendente de validação:** visto nas gravações, falta o teste que comprova.
- **Não verificado:** o bit muda nas gravações e ninguém sabe ainda o que é.
- **Constante:** nunca mudou nas gravações do inventário.

Os exemplos são fictícios.

## Resumo

| Situação | Bits |
|---|---|
| Confirmado | 127 |
| Pendente de validação | 5 |
| Não verificado | 55 |
| Constante | 557 |

## Sinais por ID

### `0x040`: Rajada (provável imobilizador)

7 bytes, em 2 gravações. Com o 0x041: uma rajada curta (0x041, 0x040, 0x041) em só 2 de 20 viagens de 01 a 04/12, uma com o motor parado e outra em marcha lenta; em 31/10 parecia vir a cada ~180 s. Nenhuma fonte cita esses IDs. Hipótese: a troca cifrada entre a injeção e o imobilizador (Fiat CODE usa duas mensagens CAN cifradas; o Punto 188 tem um par parecido).

### `0x041`: Rajada (provável imobilizador)

7 bytes, em 2 gravações. Ver o 0x040: os bytes mudam a cada rajada, como numa troca cifrada.

Não verificado: b0 bit 1 (2× em 2), bit 0 (2× em 2); b1, 8 bits (1 a 2 trocas); b2, 6 bits (1 a 2 trocas); b3, 5 bits (1 a 2 trocas); b4, 8 bits (1 a 2 trocas); b5, 4 bits (1 a 2 trocas); b6, 7 bits (1 a 2 trocas).

### `0x180`: Conforto

6 bytes, ~3,69 por segundo, em 20 gravações. No Ducato X250 e no Punto 188 esta mensagem leva também freio, faróis e setas; no Uno eles não passam pela rede (fiação direta).

| Onde | Sinal | Fórmula | Exemplo | Situação | Prova | No app |
|---|---|---|---|---|---|---|
| b2 bit 4 | Desembaçador traseiro ligado | 1 com o desembaçador ligado | `b2 10` | **Confirmado** (04/11/2026) | Roteiro de captura, 3 vezes, 100 % das janelas. | `can_defog` |

### `0x281`: Motor

8 bytes, ~18,4 por segundo, em 20 gravações.

| Onde | Sinal | Fórmula | Exemplo | Situação | Prova | No app |
|---|---|---|---|---|---|---|
| b1 bit 7 | Partida concluída (motor parado) | 1 com o motor parado ou na partida; 0 depois que o motor pega | `b1 81 → 01` | **Pendente de validação** (04/12/2026) | Em 20 viagens: apaga de 2 a 25 s depois da partida, ainda no pico de rotação (1.000 a 1.850 rpm), e volta perto do desligamento. No Ducato X250 ele demora ~20 s para voltar: para saber se o motor está ligado, a rotação é mais segura. |  |
| b2 bit 7 | Plena carga (provável corte do A/C) | 1 no uso normal; 0 com o pedal quase no fundo | `b2 C0 → 40` | **Pendente de validação** (04/11/2026) | Borboleta mediana 38 %, MAP ~91 kPa. Falta acelerar forte com o A/C ligado. Contra: no Ducato X250 este bit fica sempre ligado, inclusive em marcha lenta, e uma fonte do Panda chama esse valor de motor funcionando normal. |  |
| b2 bit 6 | Ar-condicionado ligado | 1 com o compressor pedido | `b2 C0` | **Confirmado** (04/11/2026) | Roteiro de captura, 3 vezes, 99 % das janelas; a marcha lenta sobe ~100 rpm. | `can_ac` |
| b2 bit 4 | Luz da injeção | 1 com a chave ligada antes da partida; 0 uns 0,4 s depois de o motor pegar | `b2 90 → 80` | **Confirmado** (02/12/2026) | No painel do carro, a luz apaga antes das do óleo e da carga; na rede, apaga antes em todas as 22 partidas gravadas. | `can_engine_light` |
| b3 | Temperatura do motor | b3 − 40 °C | `75 = 77 °C` | **Confirmado** (04/11/2026) | Igual à da linha K (ELM327), diferença média abaixo de 0,3 °C. | `can_coolant_temp` |
| b4 | Consumo da injeção | b4 × 0,66 L/h | `0A = 6,6 L/h` | **Confirmado** (16/11/2026) | Bateu com o consumo calculado em quatro viagens (±3 %) e com a bomba entre dois tanques cheios (+2,2 %). | `can_fuel_lph` |
| b5–b6 | Rotação | (b6 × 256 + b5) ÷ 8 rpm | `08 25 = 1.185 rpm` | **Confirmado** (04/11/2026) | Igual à da linha K (ELM327), depois de alinhar o atraso de 400–500 ms. | `can_rpm` |

Não verificado: b2 bit 0 (6× em 3); b7 bit 2 (4× em 2).

### `0x2A0`: Velocidade

4 bytes, ~9,21 por segundo, em 20 gravações.

| Onde | Sinal | Fórmula | Exemplo | Situação | Prova | No app |
|---|---|---|---|---|---|---|
| b0–b1 | Velocidade | (b0 × 256 + b1) ÷ 16 km/h | `03 80 = 56,0 km/h` | **Confirmado** (02/11/2026) | Velocímetro e hodômetro parcial; mediana +0,6 km/h contra o OBD. | `can_speed` |
| b3 | Contador de distância | +1 a cada ~10 m; volta a 0 depois de 255 | `7F → 80` | **Confirmado** (04/12/2026) | Em 20 viagens, cada passo valeu de 9,7 a 9,8 m da distância pela velocidade do 0x2A0 (≈ 10 m reais, porque o hodômetro conta ~2 % a mais). O Punto 188 tem um contador igual (6 a 10 m por passo). |  |

### `0x2C1`: Desconhecido

8 bytes, ~18,4 por segundo, em 20 gravações. Passa ~18 vezes por segundo, como o 0x281. O b1 vai de 0 a 200, só em números pares. Não acompanha nada lido pelo ELM327 (borboleta, carga, MAP, sonda lambda, avanço, ajuste da mistura, temperatura do ar, rotação, velocidade: correlação abaixo de 0,5 em todas as viagens). Nenhuma fonte cita este ID; o Ducato X250 tem um 0x2A1 parecido, sempre zero.

Não verificado: b1, 7 bits (2815 a 6556 trocas).

### `0x380`: Painel

8 bytes, ~3,69 por segundo, em 20 gravações. No Ducato X250 o b3 é a tensão da bateria e o b4 bit 0 a falha do sensor de nível; neste carro os dois nunca mudaram.

| Onde | Sinal | Fórmula | Exemplo | Situação | Prova | No app |
|---|---|---|---|---|---|---|
| b0 bit 3 | Luzes acesas | 1 com a lanterna ou o farol baixo | `b0 08` | **Confirmado** (18/11/2026) | Lanterna e farol baixo, 3 de 3; oposto ao 0x3C3 b2 bit 4 em todas as leituras. | `can_lights` |
| b2 bit 6 | Muda junto com a luz A ao desligar | Acende por ~0,25 s nas paradas | `b2 48 → 58 → 48` | **Pendente de validação** (01/12/2026) | Em 4 de 7 paradas, junto com a luz A e a tensão normal: parece um passo do desligamento do painel. |  |
| b2 bit 4 | Muda junto com a luz A ao desligar | Acende por ~0,25 s nas paradas | `b2 48 → 58 → 48` | **Pendente de validação** (01/12/2026) | Em 4 de 7 paradas, junto com a luz A e a tensão normal: parece um passo do desligamento do painel. |  |
| b2 bit 3 | Luz de aviso A (óleo ou carga) | 1 com a luz acesa | `b2 48 acesa, 40 apagada` | **Confirmado** (01/12/2026) | Roteiro (Luzes de aviso) e 18 partidas: acesa com a chave ligada, apaga de 0,2 a 2,3 s depois de o motor pegar e volta uns 3 s depois de ele parar. Muda no mesmo quadro que a B, também na partida, em que o painel apaga a da bateria um pouco antes. Falta saber se é a do óleo ou a da carga: teste do conector do óleo na troca de óleo. Provável luz da carga (bateria): no Panda e no Grande Punto o 0x380 b2 indica o alternador, e no Ducato X250 este bit acende só com o motor parado. | `can_warn_a` |
| b4 bit 1 | Aviso de reserva (FUEL) | 1 com o aviso aceso; quem pisca é o painel | `b4 02` | **Pendente de validação** (28/11/2026) | Visto uma vez, 2,5 min depois de o nível chegar a 14 %. Falta ver junto com a luz do carro na próxima reserva. | `can_fuel_reserve` |
| b5 | Nível do tanque | % do tanque de 48 L | `32 = 50 % ≈ 24 L` | **Confirmado** (03/11/2026) | Abastecimento de 7,47 L subiu 16 pontos; bate com o marcador do painel. | `fuel_level_pct` |

Não verificado: b6 bit 2 (2× em 1).

### `0x3C0`: Painel

4 bytes, ~3,69 por segundo, em 20 gravações.

| Onde | Sinal | Fórmula | Exemplo | Situação | Prova | No app |
|---|---|---|---|---|---|---|
| b0 bit 6 | Luz de aviso B (óleo ou carga) | 1 com a luz acesa | `b0 40 acesa, 00 apagada` | **Confirmado** (01/12/2026) | Muda no mesmo quadro que a luz A em partidas e paradas. Qual é qual: teste do conector do óleo. Provável luz do óleo, por eliminação (ver a luz A). | `can_warn_b` |

### `0x3C3`: Painel

8 bytes, ~1,84 por segundo, em 20 gravações. No Ducato X250 o 0x3C3 é o cinto; neste carro o cinto não passa pela rede.

| Onde | Sinal | Fórmula | Exemplo | Situação | Prova | No app |
|---|---|---|---|---|---|---|
| b2 bit 4 | Luzes acesas (invertido) | 0 com a lanterna ou o farol baixo | `b2 10 → 00` | **Confirmado** (18/11/2026) | Oposto ao 0x380 b0 bit 3 em todas as 3.600 leituras de duas viagens. |  |

### `0x3E0`: Elétrica

4 bytes, ~1,84 por segundo, em 20 gravações.

| Onde | Sinal | Fórmula | Exemplo | Situação | Prova | No app |
|---|---|---|---|---|---|---|
| b1 | Tensão da bateria | b1 × 0,16 V | `58 = 14,08 V` | **Confirmado** (04/11/2026) | Igual ao ATRV do ELM327 (+0,1 V, passos de 0,16 V). | `can_voltage` |

### `0x603`: Hodômetro

8 bytes, ~0,92 por segundo, em 20 gravações. No Ducato X250 o hodômetro tem 20 bits (metade baixa do b1, b2 e b3) e a mensagem traz também autonomia e consumo; neste carro os outros bytes nunca mudaram.

| Onde | Sinal | Fórmula | Exemplo | Situação | Prova | No app |
|---|---|---|---|---|---|---|
| b1–b3 | Hodômetro total | Inteiro em km | `01 E2 40 = 123.456 km` | **Confirmado** (31/10/2026) | Duas leituras do painel; o app acompanhou a cada km (05/11). | `odometer_km` |

### `0x643`: Hodômetro parcial

8 bytes, ~0,98 por segundo, em 20 gravações. No Ducato X250 a mensagem traz também consumo médio, velocidade média e tempo de viagem; neste carro os outros bytes nunca mudaram.

| Onde | Sinal | Fórmula | Exemplo | Situação | Prova | No app |
|---|---|---|---|---|---|---|
| b5–b7 | Hodômetro parcial | Inteiro ÷ 160 km (passos de 100 m) | `01 86 A0 = 625,0 km` | **Confirmado** (31/10/2026) | Duas leituras do painel. | `trip_km` |

### `0x6E3`: Provável configuração

5 bytes, ~0,92 por segundo, em 20 gravações. Constante, com 5 bytes como no Ducato X250; no Stilo o vizinho 0x6E7 é descrito como configuração do veículo.

### `0x700`: Gerenciamento da rede

6 bytes, ~0,92 por segundo, em 20 gravações. ~1 por segundo. No Punto 188, o 0x700 e o 0x701 são o gerenciamento da rede (NM): o b1 muda entre dormindo e acordado (bit 2 = acordado), o que bate com os bits raros daqui. O Ducato X250 tem os mesmos 6 bytes.

Não verificado: b1 bit 2 (3× em 2), bit 0 (3× em 2); b5 bit 1 (20× em 17).

### `0x701`: Gerenciamento da rede

2 bytes, ~0,92 por segundo, em 20 gravações. Ver o 0x700: no Punto 188, o b1 vai de 04 (dormindo) a 06 (acordado).

Não verificado: b1 bit 2 (4× em 2), bit 1 (4× em 2).

## Ações sem sinal na rede

| Ação | Quando | Como |
|---|---|---|
| Porta do motorista | 17/11/2026 | Roteiro de captura, 3 de 3 |
| Porta do passageiro | 17/11/2026 | Roteiro de captura, 3 de 3 |
| Cinto do motorista | 04/11/2026 | Roteiro de captura |
| Pedal de freio | 04/11/2026 | Roteiro de captura |
| Farol alto e lampejo | 04/11/2026 | Roteiro de captura |
| Farol de neblina | 04/11/2026 | Roteiro de captura; só a tensão do 0x3E0 cai |
| Ventilação interna | 04/11/2026 | Roteiro de captura |
| Direção | 04/11/2026 | Roteiro de captura |
| Eletroventilador | 04/11/2026 | Roteiro de captura; só a tensão cai e a temperatura sobe |
| Setas e pisca-alerta | 31/10/2026 | Teste manual; falta repetir com o Roteiro |
| Freio de mão | 31/10/2026 | Teste manual; falta repetir com o Roteiro |

## A testar

- Luz do óleo × carga: tirar o conector do sensor do óleo com a chave ligada (na troca de óleo). Pelas fontes, a A deve ser a carga e a B o óleo
- Plena carga (0x281 b2 bit 7): acelerar até o fundo com o A/C ligado
- Aviso de reserva junto com a luz do carro
- 0x2C1: gravar marcha lenta com A/C, direção esterçada e farol, para ver o que move o b1
- Ré e limpadores
- Setas, pisca-alerta e freio de mão pelo Roteiro

## Fontes cruzadas

Nenhuma fonte publica o mapa do Uno 2011+. Estas ajudaram a levantar hipóteses, sempre conferidas nas gravações deste carro:

- [Fiat Ducato X250 2009 (mesma família de IDs, 50 kbit/s, pinos 6/14), com gravações conferidas bit a bit](https://github.com/danderik88/fiat-ducato-x250-wican)
- [Fiat Punto 188 1.2 8V (outra família de IDs, leiautes parecidos; contador de distância e gerenciamento da rede)](https://github.com/toufik97/punto-188-bcan)
- [FiatForum, sinais da B-CAN do Stilo para o painel (alternador no 0x380)](https://www.fiatforum.com/threads/stilo-b-can-signals-to-instrument-cluster.425751/)
- [FiatForum, IDs da B-CAN do Panda 169](https://www.fiatforum.com/threads/fiat-low-speed-can-b-ids.487801/)
- [WiCAN, teste do nível e da reserva no Ducato](https://github.com/meatpiHQ/wican-fw/issues/176)
- [Vehicle Reverse Engineering Wiki, Fiat (Panda); lida só por trechos](https://vehicle-reverse-engineering.fandom.com/wiki/Fiat)
- [Esquema elétrico do Uno Vivace 1.0 Flex IAW 7GF (módulo de conforto, painel, imobilizador; sem Body Computer)](https://www.manualmec.com.br/p-16018268-Uno-Vivace-1.0-Flex-Esquema-Eletrico--Injecao-Iaw-7GF)

## Conferência das medidas

| Medida | Compara | Situação | Resultado | Próximo passo |
|---|---|---|---|---|
| Velocidade | OBD × GPS × CAN | **Certo** (01/12/2026) | OBD/GPS 0,951 em retas; o fator aprendido (1,049) compensa. CAN/OBD 1,014. |  |
| Rotação | CAN × OBD | **Certo** (01/12/2026) | Razão 1,003. |  |
| Temperatura do motor | CAN × OBD | **Certo** (01/12/2026) | Iguais. |  |
| Tensão da rede | CAN × ATRV do ELM327 | **Certo** (01/12/2026) | +0,06 V. |  |
| Bateria pelo ESP32 | Divisor do ESP32 × ATRV | **Ajuste fino** (04/12/2026) | Lê ~2 % acima, de forma estável (razão 0,98). | Fator 0,98 aplicado no app; o padrão do código continua 1,00. |
| Distância | App × hodômetro do painel | **Certo** (01/12/2026) | Bateu dentro da resolução de 1 km do painel. |  |
| Consumo | App × CAN × bomba | **Em andamento** (01/12/2026) | CAN +2,2 % sobre a bomba entre dois tanques; o app fica ~9,8 % acima da CAN. | No próximo tanque cheio: se der de novo +2 %, injeção 0,646 e eficiência volumétrica 0,97. |
| Calibração do etanol | App × bomba com etanol | **Em andamento** (01/12/2026) | Sem tanque cheio só de etanol ainda. | Conferir com um tanque cheio de etanol. |
| Altitude | Barômetro (BMP180) × GPS | **Certo** (01/12/2026) | A barométrica, corrigida pelo GPS, acompanha o percurso. |  |
| Aceleração (Calibrar frente) | Acelerômetro × velocidade da CAN | **Certo** (01/12/2026) | Escala 1,03 e 1,04; sinais iguais em 93–95 %. |  |
| Giro nas curvas | Giroscópio desde a partida | **Em andamento** (01/12/2026) | O desvio do giroscópio passou a ser salvo (v0.9.94). | Conferir que as curvas aparecem na Dinâmica desde o começo da viagem. |
| Bússola | GY-273 × rumo do GPS | **Em andamento** (01/12/2026) | Calibração aprendendo pelo GPS: 94 %. | Acompanhar até 100 % e conferir o rumo. |
| Luz da injeção | CAN × painel | **Certo** (02/12/2026) | Apaga antes das luzes do óleo e da carga, como no painel. |  |
| Luzes do óleo e da carga | CAN × painel | **Em andamento** (01/12/2026) | As duas (A e B) acompanham o painel, mas mudam juntas. | Na troca de óleo, o teste do conector do óleo separa qual é qual. |
| Aviso de reserva (FUEL) | CAN × painel | **Em andamento** (28/11/2026) | Visto uma vez. | Na próxima reserva, ver se acende junto com o do carro. |
| Pré-diagnóstico, fase 2 | Avisos do app × o carro | **Em andamento** (01/12/2026) | Saúde do carro normal nas viagens conferidas. | Acompanhar mistura, escape, temperaturas e embreagem. |
| Escuta CAN pelo Bluetooth | Saúde do ESP32 × app | **Certo** (04/12/2026) | Firmware 2.2: 16–18 engasgos/min, nenhuma falha nem linha perdida. |  |

## Como atualizar

1. Inventário com as gravações novas (só contagens, sem valores): `python3 tools/can-capture/inventario.py GRAVAÇÕES... --json veiculos/fiat-uno-vivace-2012/inventario-can.json`.
2. O que se descobriu vai para `mapa-conferencia.json`.
3. `python3 tools/can-capture/mapa_conferencia.py` regrava este arquivo e a página do painel.
