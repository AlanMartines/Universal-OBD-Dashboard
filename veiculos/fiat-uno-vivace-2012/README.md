# Fiat Uno Vivace 1.0 Flex — IAW 7GF

**Nesta pasta:** estas notas, a [ligação da escuta CAN](ligacao-can.md), os diagramas em [`img/`](img/) e a [placa ilhada](placa/README.md) do ESP32. O perfil do app fica em [`fiat_uno_vivace_7gf.json`](../../app/src/main/assets/profiles/fiat_uno_vivace_7gf.json), porque ele vai dentro do APK.

## Capturas pendentes

O ELM327 e a escuta CAN pelo ESP32 estão em uso, e os sinais do mapa abaixo estão confirmados. Falta:

| Quando | Equipamento | O que capturar | Sinal a confirmar |
|---|---|---|---|
| Depois da captura com o ESP32 | Só ELM327 | Registro do abastecimento e conferência da versão instalada | Calibração do consumo |

Montagem final, depois dessas capturas: alimentação fixa, senha do Bluetooth e modo de descanso do ESP32.

Especificações usadas pelo perfil [`fiat_uno_vivace_7gf.json`](../../app/src/main/assets/profiles/fiat_uno_vivace_7gf.json).

Fonte: *Mecânica 2000 Automotive*, volume 54 (2011), "Uno Vivace 1.0 Flex – Injeção Magneti Marelli IAW 7GF". O PDF é material comercial com direitos autorais e não é versionado (`veiculos/fiat-uno-vivace-2012/*.pdf` está no `.gitignore`). As páginas citadas abaixo são as do manual.

## Comunicação OBD

![Pinagem OBD2 do Uno Vivace 2012: o que tem em cada pino e o que o projeto liga](img/pinagem-obd2-uno.svg)

- O conector de diagnóstico fica no habitáculo, na parte inferior esquerda do painel (pág. 163).
- O módulo de comando (MC) chega ao **pino 7** do conector (linha K, ISO 9141-2 / ISO 14230 KWP2000). Os pinos 6 e 14 (CAN) vão ao painel de instrumentos (pág. 163). O MC também está na rede CAN do veículo (bornes B13/B14, pág. 162), mas o caminho de diagnóstico desenhado no manual é a linha K.
- Por isso o perfil usa busca automática de protocolo (`ATSP0`) e o app identifica o protocolo real com `ATDPN`. Confirmar com a gravação de diagnóstico do primeiro uso no carro.

## Dados reais da ECU (viagem de teste)

Medido com ELM327 v1.5 (PIC18F25K80) em ~900 km / 13,6 h de gravação de diagnóstico.

- **Protocolo: ISO 14230-4 KWP FAST** (`ATDPN` = `A5`), como indicava o manual. O perfil usa `ATSP5`, que fixa o KWP FAST sem busca automática. Com `ATSPA5`, uma falha de inicialização (por exemplo, ignição desligada) fazia o ELM327 procurar os protocolos CAN, transmitindo a 500 kbps na rede da carroceria dos pinos 6/14, que é de 50 kbps.
- **Velocidade da linha K:** ~5 leituras/s (mediana de 194 ms por PID, contra 38 ms do `ATRV`, que só passa pelo Bluetooth). Por isso a faixa rápida tem só RPM, velocidade e MAP.
- **PIDs anunciados:** `01 03 04 05 06 07 0B 0C 0D 0E 0F 11 13 14 15 1C 21`. Não há `0142` (tensão vem do `ATRV`), nem MAF, nem nível de combustível. `011C` = `1D` (norma OBDBr-2).
- **Codificações fora do padrão SAE nesta ECU:**

| PID | Resposta real | Fórmula usada |
|---|---|---|
| `0E` avanço | sem o deslocamento de −64°: `0A` na lenta, `2C`–`41` em cruzeiro | `signed8(A)/2` → 5° na lenta, 22–32° em cruzeiro |
| `06` STFT | byte com sinal centrado em zero (`00`, `FB`, `F4`…) | `signed8(A)*100/128` |
| `07` LTFT | salta a cada amostra (`0A 80 F3 D3…`) — não é ajuste de longo prazo | não é lido |
| `14` sonda pré | byte A sempre `FF`; só o B varia | não é lido |
| `15` sonda pós | 0,72–0,77 V estável (`8E`–`9A`) | `A/200` — sinal de catalisador eficiente |
| `11` borboleta | `1D` fechada (11,4%) a `DE` aberta (87%) | normalizada: `clamp((A-29)*100/193, 0, 100)` |

- **Relações de marcha** (km/h a cada 1000 rpm, picos em ~6.000 pares RPM/velocidade): **1ª 6,0 · 2ª 11,3 · 3ª 17,5 · 4ª 25,0 · 5ª 29,5**.
- **Temperaturas:** motor em 81–92 °C na estrada (mediana 83 °C), máximo 99 °C; eletroventilador de 1ª entrou aos 97 °C. Ar admitido 24–68 °C.
- **Elétrica (`ATRV`):** 13,8–14,0 V com o motor ligado; 11,8 V no mínimo, na partida.
- **Falhas:** nenhuma; MIL apagada a viagem toda.

## Motor (pág. 4)

| Item | Valor |
|---|---|
| Motor | Fire EVO 1.0 8V Flex, transversal dianteiro, 4 cilindros em linha |
| Diâmetro × curso | 70,0 × 64,9 mm → 999 cm³ |
| Razão de compressão | 12,15 : 1 |
| Ordem de ignição | 1-3-4-2 |
| Válvulas | 2 por cilindro, distribuição por correia |
| Potência | 73,0 cv a 6250 rpm (gasolina) · 75,0 cv a 6250 rpm (etanol) |
| Torque | 9,5 kgfm a 3850 rpm (gasolina) · 9,9 kgfm a 3850 rpm (etanol) |
| Marcha lenta | **815 ± 50 rpm** |
| Transmissão | manual de 5 marchas (relações medidas: ver "Dados reais da ECU") |
| Velas | NGK BKR6E |

## Combustível (pág. 5, 215)

| Item | Valor |
|---|---|
| Injeção | Magneti Marelli IAW 7GF, sem sensor MAF: o conjunto medidor de densidade (CMD) mede pressão (MAP) e temperatura do ar |
| Bomba | elétrica de turbina; pressão especificada 4,2 bar, medida ≈ 3,8 bar após o filtro, vazão ≈ 1560 ml/min |
| Tanque | **48,0 L**, incluindo reserva de **5,5 a 7,5 L** |
| Partida a frio | reservatório de 2,0 L |

## Arrefecimento (pág. 4, 55–56)

| Item | Valor |
|---|---|
| Válvula termostática | abre em torno de **87 °C** (faixa 80–90 °C) |
| Eletroventilador 1ª velocidade | liga a ≈ **97 °C**, desliga a ≈ 91 °C |
| Eletroventilador 2ª velocidade | liga a ≈ **103 °C**, desliga a ≈ 100 °C |
| Tolerância | ± 2 °C |
| Sistema | fechado e pressurizado, 5,3 L; tampa 1,4 ± 0,1 bar; 50% aditivo + 50% água |

O comando dos relés do eletroventilador é feito pelo MC (bornes B19 e B03) a partir do sensor ECT.

## Sistema elétrico (pág. 4)

| Item | Valor |
|---|---|
| Bateria | 12 V, 50 Ah (sem A/C) ou 60 Ah (com A/C) |
| Alternador | 90 A (sem A/C) ou 110 A (com A/C) |
| Motor de partida | Bosch 12 V / 0,9 kW |

## Valores ideais dos sensores (pág. 215)

| Sensor | Teste | Valor ideal |
|---|---|---|
| HEGO 1 (sonda pré-catalisador) | tensão de resposta | 100 a 800 mV, oscilante |
| HEGO 2 (sonda pós-catalisador) | tensão de resposta | 80 a 300 mV, oscilante |
| HEGO 1 / 2 | resistência do aquecedor | ≈ 7,5 Ω / ≈ 7,3 Ω |
| CMD | tensão do sensor de temperatura do ar a 27 °C | ≈ 2,5 V |
| CMD | tensão do sensor de pressão | ≈ 3,7 V |
| CMD | alimentação · resistência a 28 °C | ≈ 5,0 V · ≈ 1,55 kΩ |
| ECT | tensão com motor frio (28 °C) · resistência a 70 °C | ≈ 2,8 V · ≈ 1,8 kΩ |
| VSS | frequência a 20 km/h | ≈ 85 Hz |
| CMP | frequência em marcha lenta | ≈ 35 Hz |
| ETC (borboleta) | potenciômetros 1 / 2 em repouso | ≈ 1,07 V / ≈ 3,91 V |
| SPA (pedal) | potenciômetros 1 / 2, pedal livre | ≈ 1,0 V / ≈ 4,5 V |
| Eletroinjetor | resistência | ≈ 14,0 Ω |

## Códigos de falha da injeção (pág. 163)

| Código | Item | Código | Item |
|---|---|---|---|
| P0105 | Conjunto medidor de densidade (CMD) | P0301–P0304 | Falha de ignição no cilindro 1–4 |
| P0110 | Temperatura do ar do coletor (CMD) | P0325 | Sensor de detonação (KS) |
| P0115 | Temperatura do líquido de arrefecimento (ECT) | P0335 | Sensor de rotação (CKP) |
| P0120 | Potenciômetro 1 da borboleta (ETC) | P0340 | Posição do comando de válvulas (CMP) |
| P0130 | Sonda lambda (HEGO) | P0351–P0354 | Bobinas de ignição (DIS) |
| P0135 | Aquecedor da HEGO 1 | P0420 | (manual: purga do cânister) |
| P0141 | Aquecedor da HEGO 2 | P0443 | (manual: sensor de velocidade) |
| P0201–P0204 | Eletroinjetor 1–4 | P1122 | Potenciômetro 2 da borboleta (ETC) |
| P0300 | Falha de ignição | | |

No manual, as descrições de P0420 e P0443 parecem deslocadas em relação à SAE J2012 (P0420 = eficiência do catalisador, P0443 = purga do cânister, P0500 = sensor de velocidade). O perfil segue o padrão SAE e inclui P0500.

## Rede do painel (pinos 6/14): pesquisa de 24/10/2026

O nível do tanque não vem pela ECU: o PID `012F` não é anunciado. O caminho em estudo é escutar a rede CAN que liga o painel aos outros módulos. Para isso serve o console da rede da v0.5.0, que só escuta (`ATCSM1`).

**Atualização de 26/10/2026:** o ELM327 clone deste carro responde `?` ao `ATCSM1`, então o console cancela a escuta. O mapeamento passa a ser feito com Arduino Uno + MCP2515 em modo Listen-Only (cristal de 8 MHz), que garante no hardware que nada é transmitido. Ligação e roteiro em [can-escuta.md](../../docs/can-escuta.md).

**Tensões medidas em 27/10/2026** (multímetro DC, em relação ao pino 5, sem nada conectado):

| Situação | Pino 6 (CAN-H) | Pino 14 (CAN-L) |
|---|---|---|
| Ignição desligada, portas fechadas | 0 V | 11,30 V |
| Ignição desligada, porta do motorista aberta | 0 V | 11,27 V |
| Ignição ligada, motor desligado | 0 V | 4,5 V |
| Motor ligado | 0 V | 4,6 V |

É a assinatura da CAN **tolerante a falhas (ISO 11898-3)**. Acordada, o CAN-H fica perto de 0 V e o CAN-L perto de 5 V. Dormindo, a terminação puxa o CAN-L até a bateria. Abrir a porta não acordou a rede, e só a ignição acordou. Por isso a captura é feita com a ignição ligada.

Para o receptor:
- Ligado direto aos pinos 6 e 14, o TJA1050 do módulo MCP2515 **não recebeu nenhum quadro** em nenhuma velocidade. O pino 6 não mostrou atividade útil, e o sinal só aparece no pino 14.
- Com o CANH polarizado em 3,3 V por 1 kΩ e só o CAN-L ligado, a recepção funcionou a 50 kbit/s, sem perdas nem erros ([ligação](ligacao-can.md)).
- Os 11,3 V da rede dormindo estão dentro do limite dos pinos do TJA1050 (±27 V) e do SN65HVD230 (−4 a 16 V).

**Mapa da rede em 31/10/2026** (só escuta, com ignição ligada; valores dos exemplos fictícios):

| ID | Bytes | Sinal | Fórmula | Situação |
|---|---|---|---|---|
| `0x603` | b1–b3 | Hodômetro total | Inteiro em km. Ex.: `01 E2 40` = 123.456 km | **Confirmado** com o painel em duas leituras |
| `0x643` | b5–b7 | Hodômetro parcial | Inteiro ÷ 160, em km. Ex.: `01 86 A0` = 625,0 km. Avança de 16 em 16 (100 m) | **Confirmado** com o painel em duas leituras |
| `0x2A0` | b0–b1 | Velocidade | Inteiro big-endian ÷ 16, em km/h. Ex.: `03 80` = 56,0 km/h | **Confirmado** em 02/11/2026 com o velocímetro e o hodômetro parcial |
| `0x380` e `0x3C3` | `0x380` b0 bit 3; `0x3C3` b2 bit 4 (invertido) | Luzes acesas | 1 em `0x380` e 0 em `0x3C3` com as luzes acesas | **Confirmado** com lanterna e faróis; o farol alto não tem sinal próprio. Reconfirmado em 04/11/2026 com o Roteiro de captura (lanterna e farol baixo) e em 18/11/2026 (lanterna 3 de 3; os dois bits ficaram opostos em todas as 3.600 leituras de duas viagens). O farol baixo não tem bit próprio: com ele aceso a lanterna também está, e só a tensão do `0x3E0` cai cerca de 0,3 V |
| `0x281` | b2 bit 6 | Ar-condicionado ligado | 1 com o compressor pedido. Ex.: b2 `C0` | **Confirmado** em 04/11/2026 com o Roteiro de captura (3 vezes; 99% das janelas). A marcha lenta sobe de ~845 para ~945 rpm |
| `0x180` | b2 bit 4 | Desembaçador traseiro ligado | 1 com o desembaçador ligado | **Confirmado** em 04/11/2026 com o Roteiro de captura (3 vezes; 100% das janelas) |
| `0x281` | b2 bit 7 | Plena carga (provável corte do A/C) | 1 no uso normal; 0 com o pedal quase no fundo (borboleta mediana 38%, MAP ~91 kPa) | Candidato: falta acelerar forte com o A/C ligado |
| `0x281` | b4 | Consumo da injeção | `b4 × 0,66` L/h. Ex.: `0A` = 6,6 L/h. Marcha lenta ≈ 1,7 (≈ 1,1 L/h); sobe com o A/C e ao acelerar | Confirmado: a soma em quatro viagens de 04/11/2026 bateu com o consumo calculado pelo app (0,637 a 0,679 L por unidade·hora, ±3%), e entre dois tanques cheios (05 a 16/11/2026, 388 km, 53 viagens na cidade) deu 39,9 L contra 39,0 L na bomba (+2,2%, dentro da variação do gatilho da bomba). No app: `can_fuel_lph` O indicador de economia do painel acompanha este valor dividido pela velocidade (05/11/2026) |
| `0x281` | b5–b6 | RPM | `(b6·256+b5)/8`, como na Ducato. Ex.: `08 25` = 1.185 rpm | **Confirmado** em 04/11/2026 com a linha K (ELM327) |
| `0x281` | b3 | Temperatura do motor | `b3−40` °C, como na Ducato. Ex.: `75` = 77 °C | **Confirmado** em 04/11/2026 com a linha K (ELM327) |
| `0x3E0` | b1 | Tensão da bateria | `b1×0,16` V. Ex.: `58` = 14,08 V | **Confirmado** em 04/11/2026 com o `ATRV` do ELM327 |
| `0x380` | b5 | Nível do tanque | Inteiro em % do tanque de 48 L. Ex.: `32` = 50% ≈ 24 L | **Confirmado** em 03/11/2026 com um abastecimento e o marcador do painel |
| `0x380` | b4 bit 1 | Aviso de reserva (símbolo de combustível piscando e "FUEL" no display) | 1 com o aviso aceso; o bit fica ligado fixo e quem pisca é o painel. Ex.: b4 `02` | Visto uma vez em 28/11/2026: ligou 2,5 min depois de o b5 chegar a 14% e ficou até a ignição desligar no posto; nunca ligou nas outras gravações. É o mesmo bit da Ducato X250. No app: `can_fuel_reserve` |
| `0x380` e `0x3C0` | `0x380` b2 bit 3 (A); `0x3C0` b0 bit 6 (B) | Luzes do óleo e da carga (falta saber qual é qual) | 1 com a luz acesa. Ex.: `0x380` b2 `48` acesa, `40` apagada; `0x3C0` b0 `40` acesa, `00` apagada | **Confirmado** em 01/12/2026 com o Roteiro de captura (Luzes de aviso) e em 18 partidas de 25/11 a 01/12: acesas com a chave ligada, apagam de 0,2 a 2,3 s depois de o motor pegar e voltam uns 3 s depois de ele parar. Os dois mudam quase sempre no mesmo quadro (240 ms), também nas 22 paradas gravadas (voltam juntos 2,5 a 5 s depois): o painel parece comandar os dois juntos. Na partida, o Alan vê a luz da bateria apagar um pouco antes da do óleo, mas na rede os dois bits apagam no mesmo quadro (02/12/2026): a diferença é do próprio painel e não separa os dois. Em 4 de 7 paradas, o A acende sozinho por uns 0,25 s, junto com outros bits do mesmo byte, com a tensão normal e o motor ainda em marcha lenta: parece um passo do desligamento do painel, e também não separa. Qual é qual fica em aberto até o teste do conector do óleo (Roteiro de captura). No app: `can_warn_a`, `can_warn_b` e o alerta `warning_light_running` |
| `0x281` | b2 bit 4 | Luz da injeção | 1 com a chave ligada antes da partida; 0 uns 0,4 s depois de o motor pegar, de 0,7 a 1,2 s antes das luzes do óleo e da carga. Ex.: b2 `90` → `80` | **Confirmado** em 02/12/2026: o Alan viu a luz amarela da injeção apagar primeiro, depois a da bateria e a do óleo; na rede, a injeção apaga antes em todas as partidas gravadas (18 de 25/11 a 01/12 e 4 de 01 e 02/12). Não volta ao desligar. No app: `can_engine_light` |
| `0x281` | b1 bit 7 | Motor parado | 1 com a rotação abaixo de ~300 rpm. Ex.: b1 `81` → `01` | Visto em 01/12/2026 em todas as partidas e paradas |

Setas, pisca-alerta, portas, freio de mão, pedal de freio e cinto não mudam nenhum byte. Os IDs `0x040` e `0x041` aparecem a cada 180 s, sem relação com as ações.

**Roteiro de captura de 04/11/2026** (app v0.9.18, marcas no arquivo de diagnóstico, carro parado; analisado com `tools/can-capture/roteiro_app.py`):
- **Sem sinal próprio na rede:** porta do motorista (reconfirmado em 17/11/2026, 3 de 3, junto com a porta do passageiro), cinto do motorista, pedal de freio, farol alto, lampejo, farol de neblina, ventilação interna, direção e eletroventilador. A neblina só aparece como queda de tensão no `0x3E0` (consumo da lâmpada); o eletroventilador, como queda de tensão e a temperatura subindo. O relé dele é comandado direto pela injeção: ligou a 95 e 98 °C e desligou a 92 e 93 °C.
- **Rotações fixas (17:33 a 17:35, sem o roteiro):** sem conta-giros, a rotação não ficou firme; o `0x281` b4 subiu de 1,7 para 4,5 ao acelerar e voltou a ~2 com a rotação caindo, o que aponta para injeção (carga), não rotação.
- **Indicador de economia (ECO): confirmado em 05/11/2026.** O ponteiro segue o consumo por distância (L/100 km) calculado com o consumo da injeção (`0x281` b4) e a velocidade (`0x2A0`): correlação de 0,82 em 35 marcações do passageiro, numa viagem de 11 km com o Roteiro de captura. A mediana sobe em ordem, sem inversão. Parado, o ponteiro some no topo (repouso), mesmo acelerando.

  | Posição | Marcações | L/100 km (mediana) | km/l (mediana) |
  |---|---|---|---|
  | Vermelho alto | 3 | 20,4 | 4,9 |
  | Vermelho médio | 3 | 12,6 | 7,9 |
  | Vermelho baixo | 6 | 11,8 | 8,6 |
  | Meio | 3 | 10,4 | 9,6 |
  | Verde baixo | 5 | 9,0 | 11,1 |
  | Verde médio | 4 | 6,9 | 14,9 |
  | Verde alto | 10 | 3,6 | 28,0 |

  O Meio fica perto de 10 L/100 km (≈ 10 km/l). Alguns toques fogem da tabela porque o ponteiro se move o tempo todo e o toque vem um instante depois.
- **Hodômetro sincronizado (app v0.9.21, 05/11/2026):** o Total do app acompanhou o `0x603` a cada km (12 acertos, evento `odometer_sync`) e terminou igual ao painel. O visor central do painel mostra o relógio; a temperatura é o marcador de barras à direita (C a H), que fica no meio com o motor quente.
- **Ainda não feitos com o roteiro:** freio de mão, ré, setas, pisca-alerta e limpadores.

**No app:** velocidade, nível do tanque, hodômetro e parcial estão na seção `can_listen` do perfil. Basta escolher o ESP32 em Ajustes → Conexões → Escuta CAN. Rotação, temperatura e tensão entram como `can_rpm`, `can_coolant_temp` e `can_voltage`: aparecem no "Testar (15 s)", em Sensores e nas exportações, sem substituir as leituras do ELM327.

**Comparação com o ELM327 em 04/11/2026** (duas viagens com os dois adaptadores ligados juntos, ~1.350 leituras pareadas pelo relógio da gravação de diagnóstico):

| Sinal | Diferença ESP32 − ELM327 | Observação |
|---|---|---|
| Temperatura | média −0,3 e −0,1 °C; máximo 2 °C | Resolução de 1 °C nas duas fontes |
| Tensão | média +0,12 e +0,09 V; 95% até 0,24 V | O CAN anda em passos de 0,16 V e o `ATRV` arredonda para 0,1 V |
| RPM | média +3 e −4 rpm; mediana ~0 | Diferença típica de 21–25 rpm, depois de alinhar o atraso |
| Velocidade (`0x2A0`) | mediana +0,6 km/h | Continua batendo |

- **Atraso do ELM327:** a leitura pela linha K chega 400–500 ms depois do quadro CAN. Nas acelerações e trocas de marcha isso dá diferenças de algumas centenas de rpm, que não são erro da fórmula.
- **Frequência:** o `0x281` passa cerca de 20 vezes por segundo, contra uma leitura de RPM a cada 200 ms ou mais pelo ELM327.
- **Convivência:** os dois adaptadores funcionaram juntos nas duas viagens, sem cabo Y, com a ligação por pinos de [ligacao-can.md](ligacao-can.md).

**Tanque em 03/11/2026** (ESP32 + TJA1050, só escuta, parado no mesmo lugar antes e depois de abastecer):
- **Abastecimento:** 7,47 L, que são 15,6% do tanque de 48 L. O `0x380` b5 subiu 16 pontos.
- **Marcador do painel:** 4 palitinhos antes (≈ 12 L) e 6 depois (≈ 18 L), com cerca de 3 L cada. O byte deu 23% (≈ 11 L) e 39% (≈ 19 L), dentro da resolução do marcador.
- **Escala:** % do tanque, de 0 a 100. A medida foi feita parada: andando, o valor varia com a inclinação e o balanço do combustível.
- **Ao desligar:** nos últimos ~2 s antes de a ignição desligar, o `0x380` chega com o b5 zerado (visto no fim de duas viagens em 04/11/2026). O perfil descarta 0% (`min` = 1).
- **Candidato descartado:** o `0x380` b2 bit 3 apagou depois do abastecimento, mas não era a reserva. O aviso de reserva é o b4 bit 1, achado em 28/11/2026 (ver a tabela).

**Velocidade em 02/11/2026** (ESP32 + TJA1050, só escuta, em trechos constantes):
- **Velocímetro:** marca de 7% a 8% acima do `0x2A0` em 50, 60 e 80 km/h. É erro do próprio velocímetro, que costuma marcar a mais.
- **Hodômetro parcial:** conta 2% a mais que a distância pela velocidade do `0x2A0`, de forma constante (1,7% a 2,3% em seis gravações). Bate com o `obd_speed_factor` de 1,026 do ELM327, então o `0x2A0` deve ser a mesma velocidade que a ECU informa pelo OBD.
- **Divisor:** fica ÷ 16. Para o mostrador bater com o velocímetro ou com o GPS, use a correção em Ajustes → Mostradores.
- **Diferença para a Ducato:** o ID e os bytes não são os da Ducato X250 (`0x286` b2–b3).

**O que indicava que a escuta podia funcionar:**
- Neste carro, os pinos 6/14 vão ao **painel de instrumentos**, e a ECU também está na rede CAN, pelos bornes B13/B14 (manual, pág. 162–163). A ECU faz o diagnóstico pela linha K (pino 7), então a rede dos pinos 6/14 é a da carroceria.
- O manual de serviço do Uno ([cópia no Scribd](https://pt.scribd.com/document/595476810/Uno-Evo-Manual-de-Servico)) descreve uma **Body CAN de baixa velocidade, 50 kbit/s**. No console, escolha **50 kbps** em vez da busca automática.
- A **Fiat Ducato X250 (2009)** tem a mesma arquitetura: motor em KWP2000 no pino 7 e rede da carroceria a 50 kbit/s nos pinos 6/14, sem nada a 500 kbit/s. Esses IDs foram decodificados só escutando ([fiat-ducato-x250-wican](https://github.com/danderik88/fiat-ducato-x250-wican)). Servem de ponto de partida, mas no Uno devem ser outros:

  | ID (Ducato) | Sinal |
  |---|---|
  | `0x281` | RPM `(b6·256+b5)/8`, temperatura do motor `b3−40` |
  | `0x286` | velocidade `(b2·256+b3)/16` km/h |
  | `0x380` | nível de combustível no b5 (escala não publicada), reserva no b4 bit 1, tensão da bateria `b3×0,16` V |
  | `0x603` | hodômetro (20 bits), autonomia, consumo instantâneo |

- Em outros Fiat com rede de carroceria (Doblò, Grande Punto, 500), os IDs costumam ser de **29 bits**: 2 bytes de assunto e 2 do módulo que envia. O console entende IDs de 11 e de 29 bits.

**Riscos:**
- Punto Evo, Grande Punto, 500 e Doblò 263 levam a rede da carroceria aos **pinos 1/9**, fora do alcance de um ELM327 comum ([manual do AlfaOBD](https://www.alfaobd.com/AlfaOBD_Android_Help.pdf)). Se o console mostrar **0 quadros em todas as velocidades**, a primeira suspeita é essa. O teste seria o cabo "amarelo" (adaptador 3 do MultiECUScan): ferramenta 6 → carro 1, 14 → 9, 7 → 12.
- O nível pode nunca circular na rede, se a boia for ligada direto ao painel e nenhum outro módulo precisar dele.
- O ELM327 só liga o pino 7 à linha K. Em Fiats mais antigos, o painel e o ar-condicionado usam a linha K do pino 9 (manual do AlfaOBD), e o ar-bag a do pino 3. Isso pode explicar parte da falha do AlfaOBD com o adaptador comum.
- Alguns clones de ELM327 têm um resistor de 120 Ω entre os pinos 6 e 14, o que pode perturbar uma rede lenta. Neste carro, o adaptador ficou ~900 km conectado sem efeito visível no painel.

**Procedimento:** com a ignição ligada e o motor desligado, grave uma escuta de 60 s a 50 kbps, abasteça e grave outra. Depois compare os bytes que mudaram (resumo `can_summary` de cada arquivo).

**Conector deste carro (fotos de 26/10/2026):** só há terminais nos pinos **4, 5, 6, 7, 14 e 16**. Os pinos 1 e 9 estão vazios, assim como 2, 3, 8, 10, 11, 12, 13 e 15. Não há rede de carroceria nos pinos 1/9, nem linhas K de ABS, painel ou air-bag. Tudo o que vai ao painel passa pela CAN dos pinos 6/14, que o ELM327 comum já lê. A seção abaixo vale só para outros Fiat.

### Se a rede estiver nos pinos 1/9: o que o adaptador permite

- **Antes de mexer no adaptador**, meça os pinos 1 e 9 com a ignição ligada e o terra no pino 5:
  - nada, ou terminal ausente: não há rede ali;
  - ~12 V: linha K (o pino 9 é a linha K do painel no esquema antigo), não CAN;
  - um pino perto de 0–1 V e o outro perto de 4–5 V: CAN lenta de carroceria.
- **ELM327 (PIC18F25K80):**
  - Os pinos 23 (CAN Tx) e 24 (CAN Rx) são sinais lógicos que, segundo o [datasheet](https://cdn.sparkfun.com/assets/learn_tutorials/8/3/ELM327DS.pdf), precisam passar por um transceptor. Nos clones, ele é o MCP2551 ou o SIT1040: perna 7 = CAN-H, perna 6 = CAN-L.
  - O PIC tem um único módulo ECAN. O bit `CANMX` só alterna o módulo entre RB2/RB3 e RC6/RC7, e RC6/RC7 já são o RS232 do Bluetooth.
  - O firmware não tem comando para selecionar outra rede.
  - Por isso, ligar os pinos 1/9 direto no PIC não funciona. Ligá-los em paralelo com 6/14 junta duas redes do carro e não deve ser feito.
- **Melhor opção: chave DPDT ON-ON dentro do adaptador.**
  - Os fios do transceptor vão aos terminais do meio da chave; um lado vai aos pinos 6/14 e o outro aos pinos 1/9. O pino 7 (motor) continua ligado nas duas posições.
  - Meça em Ω entre CAN-H e CAN-L. Só retire o resistor de 120 Ω ("121") se a medida der cerca de 120 Ω. Se der bem mais, ele não está ligado entre os dois fios e fica onde está.
  - Confira a continuidade antes de fechar a caixa: 6 e 1 = alto, 14 e 9 = baixo, e o plugue do adaptador é espelhado.
  - Troque de posição só com a ignição desligada.
- **Alternativa sem abrir o adaptador:** o cabo amarelo, mas ele desliga o pino 7 do carro.

## Itens que o OBD não informa

- Pressão do óleo: a luz STOP do quadro é ligada direto ao pressostato.
- Hodômetro: o app soma os km das viagens gravadas.

## Calibração com abastecimentos (viagem de teste)

Três abastecimentos de tanque cheio (gasolina C, cupons fiscais) e o hodômetro do painel:

| Intervalo | Hodômetro | GPS | ECU | Litros | Consumo (hodômetro) | `volumetric_efficiency` |
|---|---|---|---|---|---|---|
| Trecho 1 | 418 km | 425,3 km | 406,6 km | 32,203 | 13,0 km/l | 0,972 |
| Trecho 2 | 467,6 km | 476 km | 456 km | 37,368 | 12,5 km/l | 1,000 |

- `volumetric_efficiency` = **0,99**: o consumo estimado da ida inteira fica a 0,3% dos litros reais (69,8 × 69,57 L).
- A velocidade da ECU fica 2,6% abaixo do hodômetro; o GPS, 1,8% acima. `obd_speed_factor` = **1,026** corrige a distância quando não há GPS.
- Custo: R$ 0,49/km com gasolina a R$ 6,19–6,69/L.

### Volta (gasolina C)

| Intervalo | Litros reais | Consumo | App (com gasolina) |
|---|---|---|---|
| Trecho 3 (387 km) | 31,6 | 12,2 km/l | 33,1 L (+4,7%) |
| Trecho 4 (334 km) | 31,4 | 10,6 km/l | 31,1 L (−1,1%) |

- **Distância:** ECU × 1,026 = 1.025,2 km, contra 1.025 km pelo hodômetro do carro.
- **Somando ida e volta**, o app fica +1,1% acima dos litros reais, dentro da variação de enchimento na bomba. Mantida `volumetric_efficiency` = 0,99.
- **Etanol em 100% por engano:** na volta, o app calculou com 100% de etanol (fator 1,425 constante), o % escolhido em Ajustes. Corrigido na v0.5.1: o % é escolhido numa lista e é ajustado pelo abastecimento registrado.

## A calibrar com dados reais

- Consumo com etanol (só houve abastecimento com gasolina até agora).
- Comportamento real da HEGO 2 para um futuro alerta de catalisador.
