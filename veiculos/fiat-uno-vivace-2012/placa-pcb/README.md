# PCB da escuta CAN (KiCad 9)

PCB de duas faces para fábrica (JLCPCB, PCBWay), com o **mesmo circuito** da placa ilhada 5 × 7 cm na versão
**TJA1050** (`../placa/`). Tudo sai do `gerar_kicad.py`, sem interface gráfica:

```bash
python3 veiculos/fiat-uno-vivace-2012/placa-pcb/gerar_kicad.py
```

O script lê as posições e as ligações do `../placa/gerar_placa.py`, as alturas dos módulos do `../placa/gerar_3d.py`
e o tamanho da placa e dos apoios do `../placa/caixa.py`. Mudou a placa ilhada, rode de novo.

## O que ele gera

| Arquivo | Conteúdo |
|---|---|
| `escuta_can.kicad_sym`, `escuta_can.pretty/`, `escuta_can.3dshapes/` | Biblioteca do projeto: ESP32 DevKit V1 (50 × 28 mm, barras a 25,4 mm), TJA1050 (22 × 11 mm), RT8272 HW-108 (21 × 21 mm), porta-fusível AS-06 (pinos a 20,32 mm, furo de 1,5 mm), ilhas do cabo OBD, barras, resistores, C1, o TVS D1 em pé (DO-15, pernas a 2,54 mm, catodo em cima), o diodo D2 (1N4007, DO-41 deitado, pernas a 10,16 mm, modelo 3D oficial) e pontos de teste Keystone 5000. Modelos 3D: a placa de cada módulo com as medidas reais (VRML e STEP próprios) e, por cima, os componentes com os modelos oficiais da KiCad (ESP32-WROOM-32, micro-USB Molex, SO-8, bobina, trimpot, SMD 0805 e 1206), nos lugares das peças reais |
| `escuta-can-uno.kicad_pro`, `.kicad_sch`, `.kicad_pcb`, `.kicad_dru` | Projeto KiCad. Regras: sinal ≥ 0,25 mm, alimentação (12 V, 12 V com fusível, 5 V, 3V3, GND) ≥ 0,6 mm, folga ≥ 0,2 mm |
| `fabricacao/gerbers-escuta-can-uno.zip` | 9 Gerber, furação Excellon (PTH e NPTH) com mapa e o job: é o que vai para a fábrica |
| `fabricacao/BOM.csv`, `fabricacao/CPL.csv` | Lista de peças e posições no formato da JLCPCB (centro de cada peça, origem no canto de baixo à esquerda) |
| `fabricacao/esquematico.pdf`, `pcb-top.svg`, `pcb-bottom.svg` | Revisão 2D (a face de baixo vem espelhada, como se vê virando a placa) |
| `fabricacao/escuta-can-uno.step`, `render-3d-top.png`, `render-3d-bottom.png` | Modelo 3D (STEP AP214) e as duas vistas, com as peças |
| `fabricacao/render-3d-top-sem-componentes.png`, `render-3d-bottom-sem-componentes.png` | As duas vistas da PCB sem componentes (só a placa) |

O script roda o ERC e o DRC (com a conferência entre esquemático e placa) e para se sobrar qualquer violação ou
ligação faltando. Só depois exporta.

## Placa ilhada no KiCad (`ilhada/`): o modelo fiel para soldar

A placa ilhada 5 × 7 cm (versão TJA1050), desenhada no KiCad 9 a partir do mesmo desenho de montagem:

```bash
python3 veiculos/fiat-uno-vivace-2012/placa-pcb/gerar_kicad_ilhada.py
```

- **Placa:** fenolite de 1,6 mm, sem máscara, com uma ilha de 1,8 mm (furo de 1 mm) em cada um dos 18 × 24 furos, só na
  face de baixo, como a placa comprada. Os dois furos do porta-fusível têm 1,5 mm.
- **Peças:** cada uma no furo exato do `../placa/gerar_placa.py` (sem as mudanças da PCB de fábrica: o C1, o R5 e o
  TP3 ficam onde estão na placa ilhada), com os footprints e os modelos 3D do `gerar_kicad.py`.
- **Trilhas:** as de fio estanhado do desenho, na face de baixo. A rede de cada uma sai dos pinos que ela toca: se uma
  trilha juntar duas redes, o script para (foi assim que apareceu, em 29/11/2026, o curto do GND do C1 no 12 V com
  fusível, no furo H06).
- **Fios encapados:** J3 por cima e F1, F2, F3, F5 (o 12 V do TVS D1) e F6 (o 3V3 do D2) por baixo, cada um com um modelo 3D de fio na cor do desenho. Para a
  conferência, a ligação de cada fio é uma trilha fina numa camada própria (F.Cu por cima, In1.Cu por baixo), meia grade ao lado do fio; as imagens e o 3D saem sem essas trilhas.
- **Serigrafia:** a numeração impressa na placa comprada (colunas B a Q, linhas 24 a 01), nas duas faces.
- **Conferência:** ERC, DRC e paridade com o esquemático zerados. Ficam duas exceções, com o motivo no projeto: o OUT−
  do RT8272 não vai à placa porque já é GND dentro do módulo, e o GND de cima do ESP32 só leva o GND ao conector dos
  DS18B20 (chega ao resto da placa pelo GND de baixo do mesmo módulo). Duas regras aceitam peças
  justas da placa ilhada: a perna de baixo do R5 a uns 0,3 mm da parede do porta-fusível e o disco do C1 quase
  encostado no R6. Outras duas, iguais às da PCB de fábrica, aceitam o TVS D1 em pé: ele passa por baixo da borda da
  placa do TJA1050 (a 10,8 mm) e fica a uns 0,4 mm do laço do TP4.

| Arquivo (`ilhada/`) | Conteúdo |
|---|---|
| `escuta-can-uno-ilhada.kicad_pro`, `.kicad_sch`, `.kicad_pcb`, `.kicad_dru` | Projeto KiCad da placa ilhada |
| `saida/render-top.png`, `render-bottom.png`, `render-perspectiva.png` | Vistas renderizadas pela KiCad |
| `saida/face-de-baixo-1x1.svg`, `face-de-cima-1x1.svg` | As duas faces em tamanho real, para imprimir em 100 %; a de baixo vem espelhada, como se vê ao soldar |
| `saida/escuta-can-uno-ilhada.step`, `.glb` | Modelo 3D (STEP AP214 e glTF binário com as cores) |

O GLB sai do VRML da KiCad pelo `vrml_glb.py`, porque o GLB que a KiCad 9 exporta deixa as peças sem cor. O script
copia o GLB (e uma cópia comprimida em gzip, de cerca de 0,9 MB) para o painel web, que o mostra em
`/projeto/placa?placa=kicad` ("Ilhada no KiCad (fiel)").

## Versão SN65HVD230

```bash
PCB_VARIANTE=sn65 python3 veiculos/fiat-uno-vivace-2012/placa-pcb/gerar_kicad.py
```

Gera o mesmo conjunto em [`sn65/`](sn65/) (projeto `escuta-can-uno-sn65`, `sn65/fabricacao/gerbers-escuta-can-uno-sn65.zip`
etc.), a partir da placa ilhada dessa versão:

- **Sem R1, R2, R3 e J2:** o CRX vai direto ao D21.
- **CTX preso no 3V3:** o 3V3 chega ao módulo por baixo.
- **R4 na coluna 18:** o CANH desce por cima pela coluna 18.

O resto (alimentação, sensores, bateria com a proteção do D34, LED, pontos de teste, regras e encomenda) é igual. ERC,
DRC e paridade zerados.

## Como a placa está feita

- **Placa:** 50 × 70 mm, 2 camadas, 1,6 mm. Os 4 cantos (3,5 × 3,5 mm, onde a caixa apoia a placa) ficam sem cobre.
- **Face de cima:** a alimentação (12 V do OBD com 1,0 mm; 12 V com fusível e 5 V com 0,8 mm; ramais e 3V3 com 0,6 mm),
  o RX do TJA1050, o divisor do RX e o LED.
- **Face de baixo:** plano de GND na placa toda e os sinais que cruzam a alimentação (SDA, SCL, D34, junção do divisor e
  CANH), com 0,3 mm, mais o 3V3 do D2 (0,6 mm, pela linha 6).
- **Plano de GND:** também na face de cima, nos espaços livres, costurado com 119 vias de 0,6/0,3 mm.
- **Só escuta:** o TXD do TJA1050 fica preso em 5 V, então o transceptor nunca transmite. O CANH fica em 3,3 V pelo R4
  e o CANL vai ao pino 14 do OBD (o pino 6 fica sem ligação).

Diferenças de posição em relação à placa ilhada (o circuito é o mesmo):

- **C1:** desce para a linha 20, para não encostar no R6.
- **R5:** sobe uma linha (17 a 21), para não encostar no porta-fusível.
- **TP3:** vai para o furo (10, 16), porque a trilha do 5 V passa na linha 13.

Os módulos, o porta-fusível, as barras dos sensores, o LED, o TVS D1 e o cabo OBD ficam nos mesmos furos: a placa cabe
na mesma caixa.

**TVS D1 (P6KE18A, 01/12/2026):** em pé entre o RT8272 e o transceptor, catodo em (10, 19) e anodo em (10, 20), como na
placa ilhada. O 12 V com fusível chega pela face de cima, de (8, 19) a (10, 19), com 0,8 mm; o anodo vai ao plano de
GND. O pátio dele encosta no da barra do transceptor e no do TP4, aceitos por duas regras no `.kicad_dru` (com o
motivo): o TVS passa por baixo da placa do módulo e fica a uns 0,4 mm do laço do TP4.

**Proteção do D34 (R7 e D2, 08/12/2026):** nos mesmos furos da placa ilhada, nas duas versões. O R7 (10 kΩ) fica
deitado na coluna 3, de (3, 18) (a junção do divisor, ligada por baixo ao R5 em (4, 17) e ao R6 e ao C1 pela coluna 5)
a (3, 14), que vai por baixo, pela linha 14 e pela coluna 5, ao D34 (5, 12). O D2 (1N4007) fica deitado na coluna 4,
embaixo do ESP32: anodo em (4, 11), ligado ao D34 por (5, 11); catodo em (4, 7), que recebe o 3V3 por baixo, pela
linha 6 (até a perna do R4 em (16, 3) na versão TJA1050; até a trilha de 3V3 da coluna 17 na SN65HVD230). Redes:
`VBAT_DIV` (junção de R5, R6, C1 e R7) e `VBAT_ADC` (R7, D2 e D34). Motivo e conta no `../placa/README.md`,
"[Proteção do D34](../placa/README.md#proteção-do-d34-r7-e-d2)".

**Termômetros DS18B20 (J7 e R8, 26/12/2026, opcional):** nos mesmos furos da placa ilhada, nas duas versões. O J7
(barra de 3 pinos) fica na linha 1, colunas 14 a 16, à direita do conector do LED: dados, GND e 3V3, cada um ligado ao
pino do ESP32 logo abaixo pela face de cima (dados no D15). O R8 (4,7 kΩ, footprint de pernas a 7,62 mm) fica deitado
embaixo do ESP32, de (12, 3) a (15, 3): recebe os dados pela linha 3, acima do RX (ou do CRX) da linha 4, e vai ao 3V3
em (16, 3) (a perna do R4 na versão TJA1050; na SN65HVD230, uma trilha até o 3V3 do ESP32). Rede: `DS_DQ`. Ligação das
pontas no `../placa/README.md`, "[Termômetros DS18B20](../placa/README.md#termômetros-ds18b20-opcional)".

## Encomenda (referência: [PCB Brasil](https://pcbbrasil.com.br/quote))

| Opção | Valor |
|---|---|
| Dimensões | 50 × 70 mm |
| Quantidade | 5 |
| Layers | 2 |
| Material | FR-4, TG 150-160 |
| Espessura | 1,6 mm (a caixa conta com ela) |
| Menor pista/distância | 6/6 mil (a folga mínima do projeto é 0,2 mm, menos que 8 mil) |
| Menor furo | 0,3 mm (vias de costura) |
| Máscara / silkscreen | verde / branco |
| Gold fingers | não |
| Acabamento | HASL (com ou sem chumbo) |
| Vias | tenting |
| Cobre | 1 oz |
| Stencil e montagem | não (peças de furo, soldadas à mão) |

Arquivo: `fabricacao/gerbers-escuta-can-uno.zip`.

## Antes de mandar fabricar

1. **Medidas reais:** confira os módulos nas barras, encaixando o ESP32, o TJA1050 e o RT8272 sobre o desenho em
   tamanho real (`pcb-top.svg` impresso em 100 %).
2. **Peças da montagem:** a CPL e a BOM servem para a montagem pela fábrica, mas todas as peças são de furo
   (montagem à mão). Na JLCPCB, peça só a placa.
3. **Fios do cabo OBD:** confira as cores com o multímetro antes de soldar (a tabela está em `../placa/README.md`).
