# Mapa da rede CAN: Fiat Uno Vivace 1.0 Flex 2012/2013 (IAW 7GF)

<!-- Gerado por tools/can-capture/mapa_conferencia.py a partir de mapa-conferencia.json e inventario-can.json. Não editar à mão. -->

Carroceria, pinos 6/14 do conector OBD, 50 kbit/s, tolerante a falhas (ISO 11898-3). Escuta só pelo ESP32 em listen-only. Pelo manual do AlfaOBD, a B-CAN fica nos pinos 1/9 (e a C-CAN nos 6/14) no Punto Evo, Punto 2012, Grande Punto, Doblò 263, Fiorino 225, 500, MiTo, Giulietta e Ducato 255; o Uno 327 não está nessa lista e usa a pinagem antiga, com a rede nos pinos 6/14, como a escuta confirma. Atualizado em 15/12/2026. A mesma informação está no painel, em `/projeto/veiculos/fiat-uno-vivace-2012`.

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
| Confirmado | 126 |
| Pendente de validação | 25 |
| Não verificado | 44 |
| Constante | 549 |

## Sinais por ID

### `0x040`: Rajada (provável imobilizador)

7 bytes, em 2 gravações. Com o 0x041: uma rajada curta (0x041, 0x040, 0x041) em só 2 de 20 viagens de 01 a 04/12, uma com o motor parado e outra em marcha lenta; em 31/10 parecia vir a cada ~180 s. Hipótese: a troca cifrada entre a injeção e o imobilizador (Fiat CODE usa duas mensagens CAN cifradas; o Punto 188 tem um par parecido). Numa lista tirada de um documento da Fiat sobre a rede C-CAN (fórum alemão canhack.de, Stilo), o 040 é a resposta e o 041 o pedido do código do imobilizador, com 7 bytes; o conteúdo não é público. Pela apostila da Fiat, a central do Fiat CODE fica dentro do painel (NQS); o diálogo é entre a injeção e o painel. Em 05/12/2026, nas 4 trocas vistas (2 gravações), sempre ao ligar a chave e em ~30 ms: o 0x041 manda um pedido de 7 bytes (começa com 05) duas vezes, o 0x040 responde com 7 bytes (começa com AB) e o 0x041 fecha com 06 00. O resto do pedido e da resposta muda a cada vez, como no desafio e resposta entre o body computer e a injeção que a palestra "Vehicle immobilization revisited" (36C3, 2019) descreve num Fiat. Os bytes não vão para o mapa.

### `0x041`: Rajada (provável imobilizador)

7 bytes, em 2 gravações. Ver o 0x040: os bytes mudam a cada rajada, como numa troca cifrada.

Não verificado: b0 bit 1 (2× em 2), bit 0 (2× em 2); b1, 8 bits (1 a 2 trocas); b2, 6 bits (1 a 2 trocas); b3, 5 bits (1 a 2 trocas); b4, 8 bits (1 a 2 trocas); b5, 4 bits (1 a 2 trocas); b6, 7 bits (1 a 2 trocas).

### `0x180`: Conforto

6 bytes, ~3,69 por segundo, em 20 gravações. No Ducato X250 e no Punto 188 esta mensagem leva também freio, faróis e setas; no Uno eles não passam pela rede (fiação direta). Num Palio 2004 com body computer (vídeo do canal TD Palio, 16ª busca), as setas aparecem no 0x180 b2 (0x40 e 0x20); no Uno, as 24 gravações guardadas (82 424 quadros, várias viagens) têm o 0x180 inteiro em zero, então as setas não passam por esta mensagem.

| Onde | Sinal | Fórmula | Exemplo | Situação | Prova | No app |
|---|---|---|---|---|---|---|
| b2 bit 4 | Desembaçador traseiro ligado | 1 com o desembaçador ligado | `b2 10` | **Confirmado** (04/11/2026) | Roteiro de captura, 3 vezes, 100 % das janelas. | `can_defog` |

### `0x281`: Motor

8 bytes, ~18,4 por segundo, em 20 gravações. O b7 fica em 04 o tempo todo. No Citroën Jumper o 04 é a ré, mas aqui não: fica igual com o carro andando para a frente.

| Onde | Sinal | Fórmula | Exemplo | Situação | Prova | No app |
|---|---|---|---|---|---|---|
| b1 bit 7 | Luz do óleo | 1 com o motor parado; 0 quando a rotação chega ao pico da partida | `b1 81 acesa, 01 apagada, C1 acesa e piscando` | **Confirmado** (05/12/2026) | Teste do conector do sensor do óleo na troca de óleo (05/12/2026, chave ligada, motor parado): com o conector solto, o b1 passa de 81 a 01 por 0,3 s e logo a C1 (bit 7 e bit 6 ligados), e a luz do óleo do painel fica piscando; com o conector de volta, o b1 volta a 81. As luzes A (0x380 b2 bit 3) e B (0x3C0 b0 bit 6) não mudam; nenhum código de falha gravado. Apaga de 0,6 a 2,2 s depois do arranque, no pico da partida (1.300 a 1.850 rpm), e volta no instante em que o motor para. No painel do Punto 188 e no do Ducato X250, testados na bancada, este bit acende a luz da pressão do óleo. Teste: soltar o conector do sensor do óleo com a chave ligada e o motor parado. No código de um Stilo que lê a rede do carro, este bit é o "Oil pressure stat". No fórum alemão canhack.de, o b1 de um Stilo aparece como 80 (piloto automático desligado) e 82 (ligado): ali o piloto é o bit 1, e o bit 7, sem explicação, bate com uma leitura feita com o motor parado. Num registro de um Stilo publicado no fórum Fiat, com o motor quente rodando, o b1 vem 00: o bit 7 apagado, como aqui. Pela apostila da Fiat do motor do Novo Uno (327), "Gerenciamento eletrônico do motor e mecânica", a injeção recebe o interruptor do óleo no pino A43 e manda ao painel, pela rede CAN, a temperatura do motor, a rotação, a luz da injeção, a pressão mínima do óleo e o consumo; os outros quatro já estão neste ID, e este bit é o único que sobra para o óleo. As luzes A e B apagam antes dele em 7 de 10 partidas (até 0,5 s), então nenhuma das duas é cópia dele. No manual do AlfaOBD, o "interruptor da pressão do óleo" aparece entre os parâmetros da própria injeção (ON quando a pressão é suficiente), como na apostila: quem lê o interruptor é a injeção. Pela apostila da Fiat Argentina da injeção IAW 4SF (Palio, 2006), a injeção manda ao painel pela rede de baixa velocidade a "luz testigo de la presión de aceite"; no 500 (eLearn da Fiat), o sensor do óleo vai à injeção, que passa o estado ao painel pela rede. O fruba.pl (Panda 169) dá o mesmo bit para a luz do óleo; a apostila Fiat 327 em espanhol liga o pressostato ao pino 43 da injeção, que manda a luz ao painel pela rede. | `can_oil_light` |
| b1 bit 6 | Luz do óleo piscando, sensor desligado | 1 com o circuito do sensor do óleo aberto | `b1 C1 = luz do óleo piscando` | **Confirmado** (05/12/2026) | Teste do conector do sensor do óleo na troca de óleo (05/12/2026, chave ligada, motor parado): com o conector solto, o b1 passa de 81 a 01 por 0,3 s e logo a C1 (bit 7 e bit 6 ligados), e a luz do óleo do painel fica piscando; com o conector de volta, o b1 volta a 81. As luzes A (0x380 b2 bit 3) e B (0x3C0 b0 bit 6) não mudam; nenhum código de falha gravado. Em todas as outras gravações o bit 6 fica em 0: a injeção avisa o sensor desligado piscando a luz, sem gravar código de falha. | `can_oil_sensor_off` |
| b2 bit 7 | Compressor do A/C liberado (0 = cortado pela injeção) | 1 no uso normal; 0 enquanto a injeção corta o compressor | `b2 C0 → 40` | **Confirmado** (05/12/2026) | Em 20 viagens, cai só com o A/C ligado: 324 vezes, mediana de 3 s, quase todas abaixo de 10 s, na arrancada (começa a ~1.160 rpm e ~17 km/h, borboleta mediana de 32 % contra 18 %) ou com a marcha lenta baixa. Com o A/C desligado, fica sempre em 1. Falta ouvir o compressor desligar na arrancada. No mesmo registro do Stilo, sem A/C, o b2 vem 80: o bit 7 ligado, como aqui com o A/C desligado. Pela apostila da Fiat do motor do Novo Uno (327), "Gerenciamento eletrônico do motor e mecânica", a injeção desliga o compressor por alguns segundos na aceleração forte e na partida, abaixo de 650 rpm (volta a 750 rpm) e acima de 110 °C de temperatura do motor: bate com o que as gravações mostram. Em 05/12/2026, numa viagem com o A/C ligado: mais 69 cortes, todos com o A/C ligado (nenhum com ele desligado), mediana de 2,9 s; em 55 dos 69, o consumo do b4 dobra no instante do corte (mediana de 3,1 para 6,8), ou seja, quando o pé vai fundo. Somado às 324 vezes de 01 a 04/12 e à apostila da Fiat, fica confirmado. |  |
| b2 bit 6 | Ar-condicionado ligado | 1 com o compressor pedido | `b2 C0` | **Confirmado** (04/11/2026) | Roteiro de captura, 3 vezes, 99 % das janelas; a marcha lenta sobe ~100 rpm. | `can_ac` |
| b2 bit 4 | Luz da injeção | 1 com a chave ligada antes da partida; 0 uns 0,4 s depois de o motor pegar | `b2 90 → 80` | **Confirmado** (02/12/2026) | No painel do carro, a luz apaga antes das do óleo e da carga; na rede, apaga antes em todas as 22 partidas gravadas. O fruba.pl (Panda 169) dá o mesmo bit para o "check engine". | `can_engine_light` |
| b2 bit 0 | Luz de temperatura alta (teste da lâmpada) | 1 por 0,7 a 4,8 s ao ligar a chave ou quando o motor apaga | `b2 91 → 90` | **Pendente de validação** (04/12/2026) | 6 vezes em 3 viagens, sempre com a chave ligada e o motor parado (ao ligar ou logo depois de o motor apagar); nunca com o motor rodando. No painel do Punto 188, este bit acende a luz vermelha de temperatura. Pela apostila da Fiat Argentina da injeção IAW 4SF (Palio, 2006), a injeção manda ao painel pela rede de baixa velocidade a "luz testigo de máxima temperatura" (comandada pela rede, não pelo painel). Nas 6 gravações de 05/12/2026, segue em 0 com o motor frio (b3 em 60) e só liga com a chave ligada e o motor parado, então não é luz de motor frio. Pelo manual do Uno 2011 (em espanhol), a luz de temperatura acende ao ligar a chave e apaga em ~2 s: o teste da lâmpada. Em vídeos do Vivace (16ª busca), a luz do termômetro pisca ~1 vez por segundo por ~4 s ao ligar a chave; nas gravações de 05/12, o bit fica fixo em 1 por 4,0 e 4,1 s, sem alternar: a injeção manda a luz ligada e o próprio painel faz o pisca. |  |
| b3 | Temperatura do motor | b3 − 40 °C | `75 = 77 °C` | **Confirmado** (04/11/2026) | Igual à da linha K (ELM327), diferença média abaixo de 0,3 °C. | `can_coolant_temp` |
| b4 | Consumo da injeção | b4 × 0,66 L/h | `0A = 6,6 L/h` | **Confirmado** (16/11/2026) | Bateu com o consumo calculado em quatro viagens (±3 %) e com a bomba entre dois tanques cheios (+2,2 %). | `can_fuel_lph` |
| b5 | Desconhecido (zera no corte de combustível) | 0 no cut-off; fora dele, espalhado de 0 a 255 | `00 no cut-off` | **Pendente de validação** (04/12/2026) | Não é um contador que vai somando: em 05/12/2026, de um quadro ao seguinte, fica igual na maioria das vezes e, quando muda, sobe ou desce em passos de ~12 a 13 (às vezes cai 26, 38 ou 64), e um contador só subiria. É uma grandeza do momento, como o tempo de injeção. Com o consumo do b4 em zero (cut-off), fica em 0 em 88 % dos quadros; fora do cut-off, nunca é 0 e a mediana fica perto de 127 em qualquer rotação. Não acompanha o consumo, o MAP nem a rotação (correlações abaixo de 0,15), e não forma um número de 16 bits com o b4. No Punto 188, o byte equivalente é a parte baixa do tempo de injeção. Até 04/12 era lido como a parte baixa da rotação. |  |
| b6 | Rotação | b6 × 32 rpm (+16 para o centro do degrau) | `25 = 800 rpm (+16)` | **Confirmado** (04/11/2026) | Igual à da linha K (ELM327), depois de alinhar o atraso de 400–500 ms. Em 04/12/2026, com 9 mil leituras do ELM327 em rotação estável: b6 × 32 + 16 erra 9,8 rpm em média; a fórmula antiga, (b6 × 256 + b5) ÷ 8, erra 12,0. O b5 não é a parte baixa da rotação (ver o b5); o mapa do Punto 188, com a mesma família de quadros, também usa só o byte 6 × 32. O perfil do app passa a usar essa fórmula (0 com o motor desligado) a partir da próxima versão. O código do relógio feito com o painel do Stilo (Hackaday, 2015) também manda a rotação só no byte 6 do 0x281. | `can_rpm` |

Não verificado: b7 bit 2 (4× em 2).

### `0x2A0`: Velocidade

4 bytes, ~9,21 por segundo, em 20 gravações. Pela apostila da Fiat, o painel lê pelo fio o sensor de velocidade e a boia do tanque e manda os dois à injeção pela rede CAN: este ID e o 0x380 b5 saem do painel. O freio de mão e o nível do fluido de freio também vão direto ao painel, por isso nunca aparecem na rede.

| Onde | Sinal | Fórmula | Exemplo | Situação | Prova | No app |
|---|---|---|---|---|---|---|
| b0–b1 | Velocidade | (b0 × 256 + b1) ÷ 16 km/h | `03 80 = 56,0 km/h` | **Confirmado** (02/11/2026) | Velocímetro e hodômetro parcial; mediana +0,6 km/h contra o OBD. | `can_speed` |
| b3 | Contador de distância | +1 a cada ~10 m; volta a 0 depois de 255 | `7F → 80` | **Confirmado** (04/12/2026) | Em 20 viagens, cada passo valeu de 9,7 a 9,8 m da distância pela velocidade do 0x2A0 (≈ 10 m reais, porque o hodômetro conta ~2 % a mais). O Punto 188 tem um contador igual (6 a 10 m por passo). |  |

### `0x2C1`: Econômetro (injeção → painel, provável)

8 bytes, ~18,4 por segundo, em 20 gravações. Passa ~18 vezes por segundo, como o 0x281. O b1 vai de 0 a 200, só em números pares. Comparado de qualquer jeito com o ELM327, a correlação ficava abaixo de 0,5, porque o ELM327 lê cada valor só de tempos em tempos; alinhado no tempo, acompanha o MAP (ver o b1). Nenhuma fonte cita este ID; o Ducato X250 tem um 0x2A1 parecido, sempre zero. Em 04/12/2026, nas 20 gravações: o b1 fica em 0 com o motor desligado (98 %) e em 200 com o motor ligado e o carro parado (97 %), qualquer que seja a rotação. Andando, cai com a velocidade (mediana ~162 abaixo de 20 km/h, ~98 acima) e sobe com a rotação na mesma velocidade; acompanha em parte a relação rpm ÷ km/h (correlação 0,49), mas varia de 12 a 178 dentro da mesma marcha. Não é o nível do tanque (correlação 0,16 com o 0x380 b5). Não é a assistência da direção: este carro tem direção hidráulica. Hipótese: algum controle da injeção ligado à carga. Nenhuma fonte cita este ID. Em 05/12/2026, nas 6 gravações do dia: o primeiro e o último 0x2C1 de cada gravação vêm a até 4 ms do 0x281 da injeção, e, nas paradas com a chave desligada (de 66 a 505 s), o 0x2C1 some no mesmo milissegundo que o 0x281, enquanto os IDs do painel (0x2A0, 0x380, 0x3E0, 0x3C0) seguem quase 2 s a mais: quem manda o 0x2C1 é a injeção, e o painel só move o ponteiro. Pela imprensa (WebMotors, Autopapo), o econômetro do Uno é um ponteiro analógico pequeno, com escala laranja e verde; no Vivace ele ocupa o lugar do conta-giros (que só o Way tem); os 0 a 200 devem ser a posição desse ponteiro. Na 16ª busca (05/12/2026), em vídeos do Vivace 2013 e 2015: o econômetro é um arco pequeno sem números à direita do velocímetro, laranja em cima e verde embaixo; parado, o ponteiro fica acima da escala; em aceleração forte, no alto do laranja; a 80 km/h em quinta, perto do meio. Nas gravações, o maior valor andando abaixo de 200 é 188 (topo do laranja). O teste do ponteiro ao ligar a chave é do próprio painel: o 0x2C1 vale 0 até a partida. Num Uno Way com o sensor de velocidade quebrado, o ponteiro ficou parado acima da escala, como o limite de ~7 km/h do manual.

| Onde | Sinal | Fórmula | Exemplo | Situação | Prova | No app |
|---|---|---|---|---|---|---|
| b1 | Consumo instantâneo por distância (provável) | 0 a 200, só pares; sobe com a pressão no coletor; 200 com o carro parado (ou abaixo de ~10 km/h) e o motor ligado | `0C (pé fora, 5ª) → B2 (subida em 2ª)` | **Pendente de validação** (05/12/2026) | A revista O Mecânico, sobre o Palio Fire Economy, descreve o "econômetro: novo indicador de consumo instantâneo no painel do veículo comandado pela centralina do motor", e o Uno Economy 2011 tem o mesmo econômetro no painel: o 0x2C1 deve ser o comando da injeção para a posição desse indicador, o que explica o piso, o teto e a curva comprimida. Em 05/12/2026, contra os 7 mil pontos andando, nenhuma fórmula simples fecha: logaritmo do km/l e raiz de L/100 km erram ~27 em média, com desvio sistemático de até 19 por faixa (tabela própria do painel ou referência grosseira, já que o 0x281 b4 anda em degraus de 0,66 L/h). Em 05/12/2026, por faixa de consumo (médias de 2 s, 7 mil pontos andando acima de 15 km/h), a curva é suave e comprime os valores altos: mediana ~190 a 2–3 km/l, ~164 a 4–5, 130 a 6–7, ~87 a 8–9, ~58 a 10–11, ~26 a 14–15, 16 a 19–20 e 12 (piso) a partir de 24 km/l. Não é linear em km/l (r = −0,62) nem em L/100 km (0,87); a raiz de L/100 km se ajusta melhor (0,89): escala própria, talvez para um gráfico. O manual do Uno 2012 (todomecanica 2277) diz que o consumo instantâneo do computador de bordo é atualizado a cada segundo, sem dizer a unidade. Em 05/12/2026, em três viagens (102 mil quadros), andando acima de 10 km/h, acompanha o consumo por distância calculado pela rede (0x281 b4 em L/h ÷ velocidade do 0x2A0, em L/100 km) com r = 0,94 (médias de 2 s), contra 0,61 do MAP: 0 no corte de combustível, 12 a 18 entre 2 e 6 L/100 km, ~70 a 10 L/100 km, ~130 a 15 L/100 km, ~162 a 20 L/100 km e 178 a 200 acima de 24 L/100 km. Parado com o motor ligado, o consumo por distância é infinito e o valor fica no teto (200), como o computador de bordo da Fiat, que mostra "----" com o carro parado; de 3 a 10 km/h fica em 178. Cresce sempre com o consumo, mas não em linha reta (o 0x281 b4 só tem degraus de 0,66 L/h): escala ainda a definir. Pela apostila da IAW 4SF, a injeção também põe o torque na rede, mas um torque pedido cairia em marcha lenta, e este fica no máximo. Antes: Em 20 gravações, alinhado a menos de 150 ms de cada leitura do MAP pelo ELM327 (14 mil pares, andando): a mediana sobe sem parar com o MAP, de 16 a 20–29 kPa até 178 a 90–99 kPa (correlação 0,61). Com o corte de combustível (consumo zero no 0x281 b4), 84 % dos valores ficam abaixo de 60; com o A/C ligado, sobe ~32 na mesma velocidade, como uma carga a mais. Os valores andam em degraus (12, 82, 114, 130, 146, 162, 178, 188) e mudam a cada 1 ou 2 s. Parado com o motor ligado fica em 200 qualquer que seja o MAP e mesmo acelerando até 2.500 rpm (70 mil quadros), e em 0 com o motor desligado. Ao frear até parar, desce a 10–12 (pé fora), sobe a 20–66 conforme o motor volta à marcha lenta e salta para 200 no instante em que a velocidade chega a zero; abaixo de 10 km/h, metade dos quadros já vem em 200. O 200 parece um valor forçado com o carro parado, não uma medida; o significado exato (carga, torque ou pedido de torque) ainda não fecha. Nenhuma fonte da Fiat cita este ID. Comparado com a carga calculada que o ELM327 lê (PID 04, ~2 mil pares alinhados), a correlação é 0,59, parecida com a do MAP. Se a escala for 0,5 % por passo, o b1 vai de 0 a 100 %, como a "carga do motor %" que o manual do AlfaOBD descreve para as injeções Marelli (ar no cilindro em relação ao enchimento máximo); não bate em valor com o PID 04, que neste carro quase não passa de 30 %. Nas gravações, sobe também com a carga calculada do ELM327 (PID 04, r = 0,59) e, menos, com a borboleta (PID 11, r = 0,44); o MAP continua o mais parecido (0,61). Pela apostila da Fiat Argentina da IAW 4SF (Palio, 2006), além do 0x281 a injeção põe na rede o "torque del motor": é o candidato mais provável para o 0x2C1 b1 (torque ou carga, ainda sem escala). Em 05/12/2026, em cinco aceleradas fortes andando (até 6.480 rpm): com o pé no fundo fica em 178 a 200 (o topo); ao soltar o acelerador cai em degraus até 0 em cerca de 1 s (200 → 162 → 66 → 0), no corte de combustível, e volta a 178–200 ao pisar de novo. Acompanha o pedal; a descida suave é típica do torque calculado pela injeção. Em 05/12/2026 (13ª busca), contra a patente da Fiat de 1982 (US4544909A, econômetro calculado pela rotação, pela velocidade e pela marcha), nos mesmos 7 mil pontos e por tabela de medianas, sem fórmula: a rotação sozinha explica 0 % da variação, a velocidade 3 %, as duas juntas 19 %, a marcha (rotação ÷ velocidade) 46 % e o consumo por hora (0x281 b4) 52 %, contra 90 % do consumo por distância; somar a rotação ao consumo por distância não melhora. O melhor encaixe é a média dos últimos 2 s, contando o instante atual (erro médio 20, antes 27); com 1 s, só se o 0x2C1 vier 0,5 s depois. Medianas: 188 a 2–3 km/l, 168 a 4–5, 130 a 6–7, 92 a 8–9, 58 a 10–11, 42 a 12–13, 24 a 14–15, 16 a 18–19 e 12 a partir de 22 km/l: quase reta entre 4 e 10 km/l (cerca de 18 a menos por km/l), achatando depois. Uma descrição do econômetro do Palio Economy (topo do amarelo perto de 4 km/l, passagem para o verde perto de 20 km/l, faixa branca parado) bate com essa curva. A escala deve ser uma tabela do próprio sistema, não uma fórmula. O manual do Uno 2012 (capítulo A, Econômetro) diz que ele é "um instrumento eletrônico sinalizador de consumo de combustível", que só começa a indicar com o carro em movimento acima de 7 km/h e que, antes disso, o ponteiro fica fora da escala, acima da parte superior; andando, percorre a escala da faixa laranja (menos econômico) à verde (mais econômico). Nas gravações de 05/12/2026, o b1 fica em 200 em 97 % dos quadros parado, 70 % a 3 km/h, ~42 % a 5–6 km/h, 29 % a 7 km/h e ~15 % acima de 9 km/h (o teto nas acelerações fortes): bate com os 7 km/h do manual, com a passagem borrada pela média de 2 s. |  |

### `0x380`: Painel

8 bytes, ~3,69 por segundo, em 20 gravações. No Ducato X250 o b3 é a tensão da bateria e o b4 bit 0 a falha do sensor de nível; neste carro os dois nunca mudaram. O b6 passou de 0B para 0F por 0,2 s uma vez, quando o motor apagou com a chave ligada; no Citroën Jumper o 0F é a ignição desligada e, no Ducato X250, o 0A é o aviso do imobilizador. Pelo manual do Punto 2012, a luz da reserva acende com ~7 L e pisca andando quando o sistema do tanque falha; no Panda, o painel recebe pela rede o nível do tanque com o sinal de falha do sensor; no Stilo (fórum, só trecho), o 0x380 leva a marca de sensor do tanque com defeito e a de alternador carregando. O b6 bit 2 segue candidato a essa falha, sem prova. Pelo manual do Uno 2012, a falha no sistema do tanque não tem luz própria: o ponteiro do combustível pisca (em E, ½ ou F); nos manuais do Bravo e do Panda, o ponteiro vai a E e a luz da reserva pisca. O b6 bit 2 pode ser esse aviso. Pelo fruba.pl (Panda 169), o b6 levaria as luzes do imobilizador; no Uno ele fica em 0B fixo, o que acenderia as duas ao mesmo tempo, então aqui o b6 tem outro significado. O mesmo site conta o bit 0 como o mais à esquerda: para a numeração deste mapa, bit = 7 − bit do site.

| Onde | Sinal | Fórmula | Exemplo | Situação | Prova | No app |
|---|---|---|---|---|---|---|
| b0 bit 3 | Luzes acesas | 1 com a lanterna ou o farol baixo | `b0 08` | **Confirmado** (18/11/2026) | Lanterna e farol baixo, 3 de 3; oposto ao 0x3C3 b2 bit 4 em todas as leituras. | `can_lights` |
| b2 bit 6 | Ignição ligada | 1 com a chave na posição de marcha | `b2 40 ligada, 18 desligada` | **Confirmado** (04/12/2026) | Em 20 desligamentos, apaga no mesmo instante em que a injeção para de mandar o 0x281, e volta junto com ela. Igual ao Citroën Jumper (0x40/0x48 ligada, 0x18 desligada) e ao painel do Punto 188. |  |
| b2 bit 4 | Ignição desligada | 1 com a chave desligada, até a rede dormir | `b2 18` | **Confirmado** (04/12/2026) | O contrário do bit 6 em todos os 20 desligamentos; no Citroën Jumper o 0x18 é a ignição desligada. |  |
| b2 bit 3 | Luz da carga A | 1 com a luz acesa | `b2 48 acesa, 40 apagada` | **Confirmado** (05/12/2026) | Teste do conector do sensor do óleo na troca de óleo (05/12/2026, chave ligada, motor parado): com o conector solto, o b1 passa de 81 a 01 por 0,3 s e logo a C1 (bit 7 e bit 6 ligados), e a luz do óleo do painel fica piscando; com o conector de volta, o b1 volta a 81. As luzes A (0x380 b2 bit 3) e B (0x3C0 b0 bit 6) não mudam; nenhum código de falha gravado. Fica acesa com a chave ligada e apaga na partida junto com a outra: as duas são da carga (o painel lê o D+ do alternador pelo fio). Roteiro (Luzes de aviso) e 18 partidas: acesa com a chave ligada, apaga de 0,2 a 2,3 s depois de o motor pegar e volta uns 3 s depois de ele parar. Muda no mesmo quadro que a B, também na partida, em que o painel apaga a da bateria um pouco antes. Falta saber se é a do óleo ou a da carga: teste do conector do óleo na troca de óleo. Provável luz da carga (bateria): no Panda e no Grande Punto o 0x380 b2 indica o alternador, e no Ducato X250 este bit acende só com o motor parado. Em 04/12/2026: numa partida, apagou 0,37 s antes do 0x281 b1 bit 7 (luz do óleo pedida pela injeção), então não é cópia dele; no painel do Punto 188, testado na bancada, este bit é a luz do alternador. No fórum Fiat, quem montou um painel de Bravo 2009 na bancada conta que o 0x380 tem um valor que avisa o painel de que o alternador está carregando e outro de boia do tanque com defeito. Em 10 partidas de 01 a 04/12, apagou antes do 0x281 b1 bit 7 em 7 (de 0,05 a 0,50 s), junto com a B; como o 0x281 passa 18 vezes por segundo e o 0x380 só 3,7, a diferença não vem da amostragem. Pela apostila da Fiat, o painel lê direto pelo fio o D+ do alternador: a A e a B devem ser as duas da carga, e a luz do óleo deve vir do 0x281 b1 bit 7. Pela apostila da Fiat da arquitetura G1 do Palio (de onde o 327 deriva), o painel lê o D+ do alternador pelo fio, no pino 15 ("entrada de comando da luz do alternador"), e a injeção não manda nada do alternador pela rede. No Bravo e no Punto, o eLearn da Fiat (citado no fiatforum) manda conferir que a luz acende com o D+ abaixo de 5,5 V e apaga acima disso; lá quem lê o D+ é o body computer, no Uno é o painel. No Fiat Panda 169 (fruba.pl), este bit é "Alternator malfunction/not charging warning". | `can_warn_a` |
| b4 bit 1 | Aviso de reserva (FUEL) | 1 com o aviso aceso; quem pisca é o painel | `b4 02` | **Confirmado** (06/12/2026) | Na reserva de 06/12/2026, acendeu às 21:31:55, no mesmo minuto em que o carro acendeu a luz da reserva com a mensagem FUEL (anotado no carro: 21:31); o nível pela rede (b5) estava em 14 % (~6,7 L), o mesmo da primeira vez (28/11). Com 15 % (~7,2 L, às 21:24) o marcador mostrava 2 palitos da reserva e o bit seguia apagado. Fica em 1 sem piscar enquanto a chave está ligada; com a chave desligada o painel zera o b4 e o b5, e ao religar o bit volta em 3 s (2 vezes). Antes: visto uma vez, 2,5 min depois de o nível chegar a 14 %. No Fiat Panda 169 (fruba.pl, mesma família e mesmos IDs), este bit é o "Low fuel level indicator", e o bit 0 do mesmo byte é "sem combustível ou falha do sensor do tanque" (nunca visto no Uno). | `can_fuel_reserve` |
| b5 | Nível do tanque | % do tanque de 48 L | `32 = 50 % ≈ 24 L` | **Confirmado** (03/11/2026) | Abastecimento de 7,47 L subiu 16 pontos; bate com o marcador do painel. | `fuel_level_pct` |

Não verificado: b6 bit 2 (2× em 1).

### `0x3C0`: Painel

4 bytes, ~3,69 por segundo, em 20 gravações.

| Onde | Sinal | Fórmula | Exemplo | Situação | Prova | No app |
|---|---|---|---|---|---|---|
| b0 bit 6 | Luz da carga B | 1 com a luz acesa | `b0 40 acesa, 00 apagada` | **Confirmado** (05/12/2026) | Teste do conector do sensor do óleo na troca de óleo (05/12/2026, chave ligada, motor parado): com o conector solto, o b1 passa de 81 a 01 por 0,3 s e logo a C1 (bit 7 e bit 6 ligados), e a luz do óleo do painel fica piscando; com o conector de volta, o b1 volta a 81. As luzes A (0x380 b2 bit 3) e B (0x3C0 b0 bit 6) não mudam; nenhum código de falha gravado. Fica acesa com a chave ligada e apaga na partida junto com a outra: as duas são da carga (o painel lê o D+ do alternador pelo fio). Muda no mesmo quadro que a luz A em partidas e paradas. Qual é qual: teste do conector do óleo. Provável luz do óleo, por eliminação (ver a luz A). Contra: no painel do Ducato X250, testado na bancada, este bit acende a luz da bateria. As fontes divergem; o teste do conector do óleo decide. Em 04/12/2026: apaga no mesmo quadro que a A em 10 de 10 partidas, e antes do 0x281 b1 bit 7 (luz do óleo pela injeção) em 7 delas; portanto não é a do óleo. Com o painel do Ducato X250, o mais provável é a luz da bateria, ligada ao D+ do alternador pelo fio. Pela apostila da G1 do Palio, o D+ do alternador chega ao painel pelo fio; na do Linea, a luz de "recarga insuficiente da bateria" é separada da de "pressão de óleo insuficiente". | `can_warn_b` |

### `0x3C3`: Painel

8 bytes, ~1,84 por segundo, em 20 gravações. No Ducato X250 o 0x3C3 é o cinto; neste carro o cinto não passa pela rede. Em 05/12/2026, em mais de 2 h de gravação, fica em 00 00 70 00 00 00 00 00 (só o b2 bit 4 muda, com as luzes): não leva hora nem data; o relógio do Uno é do próprio painel, que o mostra até com a rede dormindo (Gate One).

| Onde | Sinal | Fórmula | Exemplo | Situação | Prova | No app |
|---|---|---|---|---|---|---|
| b2 bit 4 | Luzes acesas (invertido) | 0 com a lanterna ou o farol baixo | `b2 10 → 00` | **Confirmado** (18/11/2026) | Oposto ao 0x380 b0 bit 3 em todas as 3.600 leituras de duas viagens. |  |

### `0x3E0`: Elétrica

4 bytes, ~1,84 por segundo, em 20 gravações. O b0 nunca muda: no Citroën Jumper ele é a temperatura externa, sensor que este Uno não tem.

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

5 bytes, ~0,92 por segundo, em 20 gravações. Constante, com 5 bytes como no Ducato X250; no Stilo o vizinho 0x6E7 é descrito como configuração do veículo. No Ducato X250 quem manda este ID é o próprio painel. No Stilo, o 0x6E3 leva as configurações do painel (unidades, idioma, aviso de velocidade), e o 0x6E7 grava essas configurações; aqui os campos dessa lista ficam em zero, o que é compatível com o padrão de fábrica, mas não prova. Em 05/12/2026 ficou em zero o tempo todo, sem nenhum byte de relógio.

### `0x700`: Gerenciamento da rede

6 bytes, ~0,92 por segundo, em 20 gravações. ~1 por segundo. No Punto 188, o 0x700 e o 0x701 são o gerenciamento da rede (NM): o b1 muda entre dormindo e acordado (bit 2 = acordado), o que bate com os bits raros daqui. O Ducato X250 tem os mesmos 6 bytes. No Stilo (canhack.de), os bytes b2 a b5 do 0x700 são o mapa dos módulos acordados na rede; aqui, o b5 bit 1 é a chave ligada (05/12/2026). Formato: 6 bytes, quase sempre 00 0E 00 00 00 03; o 0x701 tem 2 bytes, quase sempre 00 36.

| Onde | Sinal | Fórmula | Exemplo | Situação | Prova | No app |
|---|---|---|---|---|---|---|
| b1 | Estado da rede (provável) | 0E com a rede acordada; 0B ou 4B uns 8 s depois de desligar a chave | `b1 0E → 0B` | **Pendente de validação** (05/12/2026) | Em 05/12/2026, nas 6 gravações, fica em 0E o tempo todo e muda para 0B (ou 4B) de 7 a 12 s depois de a chave ser desligada, quando a rede se prepara para dormir; volta a 0E ao ligar a chave. No Punto 188, o b1 do 0x700 muda entre dormindo e acordado. Não segue o leiaute OSEK (destino no b0, controle no b1): o b0 fica sempre em 00. |  |
| b5 bit 1 | Chave ligada (gerenciamento da rede) | 1 com a chave ligada | `b5 03 ligada, 01 desligada` | **Confirmado** (05/12/2026) | Em 05/12/2026, nas 6 gravações do dia, muda no mesmo instante que a ignição do 0x380 (b2 bit 6) nas 14 vezes em que a chave foi ligada ou desligada: 03 com a chave ligada, 01 desligada. No Stilo (canhack.de), os bytes b2 a b5 do 0x700 são o mapa dos módulos acordados: o bit 1 deve ser o painel avisando a chave ligada. |  |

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

- Ré e limpadores
- Setas, pisca-alerta e freio de mão pelo Roteiro
- 0x2C1 b1 (consumo instantâneo por distância, provável): com o carro parado e o motor ligado, ver se o computador de bordo mostra "----" no consumo instantâneo enquanto o valor fica em 200; andando em velocidade constante, anotar o consumo instantâneo da tela para achar a escala; no passo do indicador de economia do roteiro, anotar a faixa (vermelha, neutra, verde) para cruzar com o valor do 0x2C1

## Fontes cruzadas

Nenhuma fonte publica o mapa do Uno 2011+. Estas ajudaram a levantar hipóteses, sempre conferidas nas gravações deste carro:

- [Fiat Ducato X250 2009 (mesma família de IDs, 50 kbit/s, pinos 6/14), com gravações conferidas bit a bit](https://github.com/danderik88/fiat-ducato-x250-wican)
- [Fiat Punto 188 1.2 8V (outra família de IDs, leiautes parecidos; contador de distância e gerenciamento da rede)](https://github.com/toufik97/punto-188-bcan)
- [FiatForum, sinais da B-CAN do Stilo para o painel (alternador no 0x380)](https://www.fiatforum.com/threads/stilo-b-can-signals-to-instrument-cluster.425751/)
- [FiatForum, IDs da B-CAN do Panda 169](https://www.fiatforum.com/threads/fiat-low-speed-can-b-ids.487801/)
- [WiCAN, teste do nível e da reserva no Ducato](https://github.com/meatpiHQ/wican-fw/issues/176)
- [Vehicle Reverse Engineering Wiki, Fiat (Panda); lida só por trechos](https://vehicle-reverse-engineering.fandom.com/wiki/Fiat)
- [Esquema elétrico do Uno Vivace 1.0 Flex IAW 7GF (módulo de conforto, painel, imobilizador; sem Body Computer)](https://www.manualmec.com.br/p-16018268-Uno-Vivace-1.0-Flex-Esquema-Eletrico--Injecao-Iaw-7GF)
- [Painel do Fiat Punto 188 no SimHub (11 bits, 50 kbit/s), sinais testados na bancada](https://github.com/Metaln00b/Arduino-SimHubPunto)
- [Painel do Fiat Ducato X250 na bancada (11 bits, 50 kbit/s)](https://github.com/tnsozcan/ducato-x250-can-dashboard)
- [Citroën Jumper (plataforma Ducato), B-CAN de 29 bits gravada no carro](https://github.com/danielfett/miqro_can)
- [Painel do Fiat Fiorino na bancada (29 bits, 50 kbit/s)](https://github.com/raul-pineiro/Fiat-Fiorino-CAN-Dashboard)
- [Fiat Stilo com Raspberry Pi e MCP2515 (código que lê a rede do carro)](https://github.com/bvdberg01/FiatStiloConnectNavOAP)
- [Doblò 2016 com IAW 7GF-2 Flex: PIDs que a injeção responde pelo ELM327](https://github.com/ferrarijonas/doblo-obd)
- [canhack.de (Alemanha): rede interna do Fiat Stilo, byte a byte (0x281, 0x2A0, 0x380, 0x180, 0x6D3, 0x700)](https://www.canhack.de/viewtopic.php?t=28)
- [canhack.de: lista da rede C-CAN do Stilo tirada de um documento da Fiat (0x040/0x041 do imobilizador)](https://www.canhack.de/viewtopic.php?t=79)
- Fiat: apostila "Gerenciamento eletrônico do motor e mecânica" do Novo Uno (327, IAW 7GF), 2010: o que a injeção troca com o painel pela rede CAN, corte do A/C, ventoinha e marcha lenta (material de treinamento, sem link público)
- Fiat: curso "Sistemas multiplex: redes CAN" (2011), arquitetura G1L do Novo Uno: nós e ligações do painel (NQS) (material de treinamento, sem link público)
- [Manual do AlfaOBD: pinagem do conector OBD por modelo (B-CAN nos pinos 1/9 a partir do Grande Punto) e descrição dos parâmetros das centrais Fiat](https://manualzz.com/doc/32522061/alfaobd-diagnostic-software-user-manual)
- [Fiat: "Arquitectura Electrónica – Nuevo Palio" (G1, 2007): o que o painel recebe pela rede e o que lê pelo fio (D+ do alternador no pino 15)](https://www.todomecanica.com/component/k2/download/702_9a510b3937879675135a663ca1db3bcd.html)
- [Fiat: apostila do Linea (redes B-CAN, C-CAN e A-BUS; luzes do painel)](https://www.todomecanica.com/component/k2/download/1303_160094c80c04e2d3d335b240cf6f41b7.html)
- [Fiat Auto Argentina: "Inyección Magneti Marelli IAW 4SF" (Palio, 2006): o que a injeção manda ao painel pela rede (luzes de temperatura e do óleo, torque do motor, sinal do consumômetro para o computador de bordo, estado da chave e diálogo do Fiat CODE)](https://www.todomecanica.com/component/k2/download/8196_b09d08619a8fa9b1536e07ba4482d0d2.html)
- [Fiat: eLearn da arquitetura do 500 (em italiano): o óleo vai da injeção ao painel pela rede; estado do alternador e carga da bateria separados](https://www.todomecanica.com/component/k2/download/9405_25084e21684e8855aa30359e15141b6a.html)
- [Hackaday: relógio com o painel do Stilo pela B-CAN de 50 kbit/s (0x281 b3 temperatura, b6 rotação)](https://hackaday.com/2015/07/03/instrument-cluster-clock-gets-the-show-on-the-road)
- [Manual do Uno 2012 (todomecanica 2277): computador de bordo, consumo instantâneo atualizado a cada segundo](https://www.todomecanica.com/component/k2/download/2277_d90eafe309c421908277354cc9163844.html)
- [O Mecânico: Palio Fire Economy, econômetro comandado pela centralina do motor (consumo instantâneo no painel)](https://omecanico.com.br/por-dentro-do-fire-economy/)
- [Patente da Fiat US4544909A (1982): econômetro pela rotação, velocidade e marcha; descartado nas gravações para o 0x2C1](https://patents.google.com/patent/US4544909A/en)
- [Você Pergunta: como funciona o marcador do Palio Economy (faixas branca, amarela até ~4 km/l e verde a partir de ~20 km/l)](https://vocepergunta.com/library/artigo/read/426521-como-funciona-o-marcador-do-palio-economy)
- [Manual do proprietário do Punto 2012 (Fiat): reserva com ~7 L; a luz pisca andando com falha no sistema do tanque](https://aftersales.fiat.com/eLumData/EN/00/199_PUNTO2012/00_199_PUNTO2012_603.47.010_EN_03_07.17_L_EL/00_199_PUNTO2012_603.47.010_EN_03_07.17_L_EL.pdf)
- [36C3, "Vehicle immobilization revisited" (2019): desafio e resposta entre body computer e injeção num Fiat](https://media.ccc.de/v/36c3-11020-vehicle_immobilization_revisited)
- [WebMotors: econômetro do Uno Economy, ponteiro analógico com escala laranja e verde](https://www.webmotors.com.br/wm1/?p=660374)
- [Manual do Uno e do Fiorino 2011 (Fiat, em espanhol, todomecanica 6162): luzes do painel, teste da luz de temperatura, reserva com ~7,5 L, Fiat CODE](https://www.todomecanica.com/component/k2/download/6162_bfcd67c27d3fb768c4a3eb89e15ebc3f.html)
- [Manual do Bravo 2007 (Fiat, aftersales): falha do sistema do tanque com o ponteiro em E e a luz da reserva piscando](https://aftersales.fiat.com/eLumData/EN/00/198_BRAVO/00_198_BRAVO_603.81.209_EN_02_09.07_L_LG/00_198_BRAVO_603.81.209_EN_02_09.07_L_LG.pdf)
- [fruba.pl: CAN do Fiat Panda 169 (B-CAN 50 kbit/s, 11 bits; 0x281, 0x2A0, 0x380 bit a bit; bit 0 = o mais à esquerda)](https://fruba.pl/canbus/)
- [Apostila Fiat "Gestión electrónica del motor y mecánica 327" (IAW 7GF, em espanhol): pinos 13/14 B-CAN da injeção, 43 óleo, 48 A/C, o que a injeção manda e recebe pela rede](https://mofler.com/uploads/attachments/monthly_2025_02/pdfcoffee.com_gestion-electronica-y-motor-fiat-evo-fire-4-pdf-free.pdfc6d0a0b3a8a292fa1ee3ee38bcede725)
- [Vídeo "Painel do Uno Vivace, funções": econômetro sem conta-giros, teste das luzes e do termômetro ao ligar a chave](https://www.youtube.com/watch?v=m4jBeeylfRk)
- [Vídeo do canal TD Palio: CAN Monitor do RealDash num Palio 2004 (IAW 4SF, 50 kbit/s), mesmos IDs do Uno, setas no 0x180 b2](https://www.youtube.com/watch?v=QzsKoMOGgSM)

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
| Calibração do etanol | App × bomba com etanol | **Em andamento** (14/12/2026) | Tanque cheio de etanol em 13/12; a injeção reaprendendo (correção de curto prazo de −13 % para −4 %). | No próximo abastecimento, comparar os litros da bomba com o consumo do app. |
| Altitude | Barômetro (BMP180) × GPS | **Certo** (01/12/2026) | A barométrica, corrigida pelo GPS, acompanha o percurso. |  |
| Pressão e temperatura (BMP180) | ESP32 × MAP parado e altitude do GPS | **Certo** (14/12/2026) | Sem picos desde o firmware 2.8: maior salto 0,16 hPa e nenhuma leitura descartada. |  |
| Aceleração (Calibrar frente) | Acelerômetro × velocidade da CAN | **Certo** (01/12/2026) | Escala 1,03 e 1,04; sinais iguais em 93–95 %. |  |
| Giro nas curvas | Giroscópio desde a partida | **Em andamento** (01/12/2026) | O desvio do giroscópio passou a ser salvo (v0.9.94). | Conferir que as curvas aparecem na Dinâmica desde o começo da viagem. |
| Bússola | GY-273 × rumo do GPS | **Em andamento** (05/12/2026) | Erro contra o rumo do GPS: 6,1°, 3,5° e 1,8° rms (devagar, médio e rápido). | Acompanhar o rumo em baixa velocidade. |
| Luz da injeção | CAN × painel | **Certo** (02/12/2026) | Apaga antes das luzes do óleo e da carga, como no painel. |  |
| Luzes do óleo e da carga | CAN × painel | **Certo** (05/12/2026) | Teste do conector do óleo na troca: 0x281 b1 bit 7 é a luz do óleo (o bit 6 pisca com o sensor solto); A e B são a luz da carga. |  |
| Aviso de reserva (FUEL) | CAN × painel | **Certo** (06/12/2026) | Acendeu às 21:31:55, junto com a luz e a mensagem FUEL do carro (21:31), com o tanque em 14 % (~6,7 L). |  |
| Pré-diagnóstico, fase 2 | Avisos do app × o carro | **Em andamento** (01/12/2026) | Saúde do carro normal nas viagens conferidas. | Acompanhar mistura, escape, temperaturas e embreagem. |
| Escuta CAN pelo Bluetooth | Saúde do ESP32 × app | **Certo** (14/12/2026) | Firmware 3.0: nenhum quadro perdido e nenhum byte perdido no Bluetooth. |  |
| Vida do óleo pelo uso | Km de uso (marcha lenta, motor frio, rotação alta) × km rodados | **Em andamento** (15/12/2026) | Pelas viagens desde a última troca, fator 1,6 (uso severo): o intervalo de 15.000 km do manual cairia para cerca de 9.400 km rodados. | Conferir nas viagens com o app 0.9.131 e na próxima troca de óleo. |

## Como atualizar

1. Inventário com as gravações novas (só contagens, sem valores): `python3 tools/can-capture/inventario.py GRAVAÇÕES... --json veiculos/fiat-uno-vivace-2012/inventario-can.json`.
2. O que se descobriu vai para `mapa-conferencia.json`.
3. `python3 tools/can-capture/mapa_conferencia.py` regrava este arquivo e a página do painel.
