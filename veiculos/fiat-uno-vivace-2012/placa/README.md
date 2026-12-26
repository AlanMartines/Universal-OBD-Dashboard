# Placa ilhada da escuta CAN (Uno Vivace)

Placa perfurada de ilhas soltas no tamanho padrão de 5 × 7 cm (18 × 24 furos, grade de 2,54 mm), com o ESP32 DevKit V1, o transceptor TJA1050 e o conversor RT8272. O fusível de vidro 5 × 20 mm de 1,5 A fica num porta-fusível AS-06 com tampa, soldado na placa embaixo do RT8272. A ligação elétrica é a de [ligacao-can.md](../ligacao-can.md): só o pino 14 (CAN-L) vai ao transceptor e o CANH fica em 3,3 V por 1 kΩ. O TX do TJA1050 fica preso nos 5 V, então o transceptor nunca transmite.

> **Situação:** desenho feito com as medidas de 07/11/2026; em 09/11/2026 o suporte do fusível passou a ser o AS-06 (desenho do fabricante), o RT8272 subiu uma linha e o TJA1050 foi uma coluna para a direita. Antes de soldar, encaixe o RT8272, o TJA1050 e o AS-06 pelos pinos para conferir.
>
> **Correção de 29/11/2026:** o fio estanhado do GND do C1 ia pela linha 06 (G06 → I06) e cruzava o 12 V com fusível da coluna H no furo **H06**, um curto do 12 V no GND. Agora ele sobe pela coluna G e vira para o IN− do RT8272, que já é GND: **G06 → G10 → H10**. Achado pelo modelo da placa ilhada no KiCad ([`../placa-pcb/ilhada/`](../placa-pcb/README.md#placa-ilhada-no-kicad-ilhada-o-modelo-fiel-para-soldar)), que confere todas as ligações e mostra cada peça no furo exato. No painel web: `/projeto/placa?placa=kicad`.
>
> **Acréscimo de 01/12/2026: D1, um TVS P6KE18A** entre o 12 V com fusível e o GND, em pé entre o RT8272 e o TJA1050 (catodo em **J06**, corpo sobre o anodo em **J05**). Ele protege a placa dos picos de tensão do carro; num pico grande, conduz e queima o fusível. Veja [Proteção contra picos](#proteção-contra-picos-d1-tvs). Os desenhos, o modelo 3D, a placa ilhada no KiCad e as PCBs de fábrica já estão com ele.
>
> **Acréscimo de 08/12/2026: proteção do D34**, o R7 (10 kΩ, em série entre a junção do divisor da bateria e o D34) e o D2 (1N4007, do D34 ao 3V3). Num pico, com o D1 grampeando em 25,2 V, a junção chega a 4,2 V, acima dos 3,3 V do pino. Peças do estoque. Veja [Proteção do D34](#proteção-do-d34-r7-e-d2) e, para a placa já soldada, o [retrofit](#retrofit-na-placa-já-soldada). Os desenhos, o modelo 3D, a placa ilhada no KiCad e as PCBs de fábrica já estão com eles.
>
> **Acréscimo de 26/12/2026: termômetros DS18B20 (opcional)**, para a temperatura de dentro e de fora do carro: um conector de 3 pinos na linha 1, à direita do conector do LED (**N24**, **O24** e **P24**: dados no D15, GND e 3V3), e o R8 (4,7 kΩ, dos dados ao 3V3) deitado embaixo do ESP32, de **L22** a **O22**. A caixa ganhou dois furos de 5,5 mm na parede direita para os cabos. Veja [Termômetros DS18B20](#termômetros-ds18b20-opcional). Os desenhos, o modelo 3D, a placa ilhada no KiCad e as PCBs de fábrica já estão com eles. O firmware, o app e o painel ainda não leem os sensores: entram quando eles chegarem.

## Peças da placa: essencial, recomendado e opcional

O app funciona só com o ELM327. Cada peça recomendada acrescenta informação ou deixa os cálculos mais precisos, porque o app cruza as fontes (Sensores → Fontes cruzadas no app). Sem uma delas, tudo continua funcionando: o firmware avisa "ausente" e o app usa o que houver.

| Nível | Peça | Sem ela |
|---|---|---|
| Essencial | ELM327 | O app não lê o carro. |
| Recomendado | ESP32 com a escuta CAN | Fica só o ELM327, mais lento (linha K), e saem os sensores abaixo. |
| Recomendado | LSM6DS3 (acelerômetro e giroscópio) | O movimento vem dos sensores do celular, menos precisos (o celular mexe no suporte); o percurso sem GPS perde as curvas entre uma leitura e outra. |
| Recomendado | BMP180 (pressão e temperatura) | A altitude vem do barômetro do celular, se ele tiver; sem ele, somem a altitude, a conferência do MAP e a conferência da inclinação. |
| Recomendado | GY-273 (bússola) | Parado ou sem GPS, o rumo vem só da bússola do celular; o percurso sem GPS fica menos certo. |
| Recomendado | Divisor da bateria (R5, R6 e C1) | Sem a tensão em repouso e sem a queda na partida. |
| Recomendado | R7 10 kΩ e D2 1N4007 (proteção do D34) | O D34 fica protegido só pelos diodos internos do ESP32 e pelos 16,7 kΩ do divisor: num pico, o pino passa dos 3,3 V com algumas dezenas de µA. |
| Recomendado | TVS P6KE18A (D1) | A placa fica protegida só pelo fusível: um pico de tensão do carro pode passar dos 26 V máximos do RT8272. |
| Recomendado | Pontos de teste (TP1 a TP4) | As medições com o multímetro precisam achar a perna certa de cada peça, com a placa montada. |
| Opcional | LED tricolor | Sem o aviso visual na tampa; o LED azul do ESP32 continua. |
| Opcional | Termômetros DS18B20 (2) e R8 4,7 kΩ | Sem a temperatura de dentro e de fora do carro; fica a do BMP180, que é a de dentro da caixa. |

## Desenho

| Esquema de ligação (fora de escala) | [Caixa de proteção](#caixa-de-proteção) (medidas em mm) |
|---|---|
| ![Esquema: OBD, fusível, RT8272, ESP32 e TJA1050 com os resistores](esquema.svg) | ![Caixa: vista de cima da base e da parede direita, com as cotas](caixa.svg) |

**Etapa 1: antes de encaixar o ESP32 e os módulos** (vista de cima). Barras fêmea do ESP32, resistores, fio isolado J3, ilhas do TJA1050, pinos do RT8272 e os 4 furos do suporte do fusível:

![Etapa 1: barras do ESP32, resistores R1 a R4, fios J1 a J3, ilhas do TJA1050, pinos do RT8272 e furos do suporte do fusível](etapa1.svg)

**Etapa 2: placa montada** (vista de cima). O ESP32 fica deitado, com a antena para fora da placa à esquerda e o USB à direita:

![Etapa 2: ESP32, TJA1050, RT8272 e suporte do fusível montados](etapa2.svg)

**Vista de baixo** (lado da solda, espelhada). Trilhas de fio estanhado, sempre em linha reta:

![Vista de baixo: trilhas de GND, 5 V, 12 V, CAN-L e sinais](baixo.svg)

Cores: vermelho 12 V e 5 V, roxo 12 V depois do fusível, preto GND, laranja 3V3, amarelo RX e D21, azul CAN, ciano e verde o I2C do BMP180 (SDA e SCL). Furos indicados como (coluna, linha), na numeração das bordas. Em tamanho real (1:1), para imprimir em 100%: [`etapa1-real.svg`](etapa1-real.svg), [`etapa2-real.svg`](etapa2-real.svg) e [`baixo-real.svg`](baixo-real.svg).

### Numeração impressa na placa

A placa comprada (5 × 7 cm, 18 × 24 furos, fenolite com ilhas soltas só numa face; foto de 22/11/2026) tem a própria numeração: **colunas com letras de B a Q**, e as duas das pontas sem letra; **linhas de 24 a 01**. Com a placa na orientação dos desenhos (face dos componentes para cima, letras em cima e o "5CM*7CM" embaixo, do lado do cabo OBD):

- **colunas batem:** coluna 2 = B, 3 = C … 17 = Q; a 1 e a 18 não têm letra;
- **linhas se invertem:** linha do desenho = **25 − número impresso** (a linha 2 do desenho é a 23 impressa; a 24 do desenho, a 01).

Os desenhos mostram as duas: a do projeto em marrom (colunas em cima, linhas à esquerda) e a impressa em azul (letras acima, números à direita). Na vista de baixo, as letras ficam de Q a B, como no lado do cobre. Fenolite: solde rápido (ferro a 320–340 °C), porque a ilha descola com calor demais.

Pontos principais da versão com o TJA1050 (– = coluna sem letra):

| Peça | Desenho = impresso |
|---|---|
| Barras fêmea do ESP32 | linha 2 e linha 12, colunas 2 a 16 → impressas **23** e **13**, de B a P |
| ESP32 D21 | (6,2) = **F23** |
| ESP32 3V3 | (16,2) = **P23** |
| ESP32 D34 | (5,12) = **E13** |
| ESP32 D25 | (9,12) = **I13** |
| ESP32 D26 | (10,12) = **J13** |
| ESP32 GND | (15,12) = **O13** |
| ESP32 VIN | (16,12) = **P13** |
| R1 | (7,3) = **G22** → (11,3) = **K22** |
| R2 | (6,4) = **F21** → (6,8) = **F17** |
| R3 | (7,8) = **G17** → (11,8) = **K17** |
| R4 | (16,3) = **P22** → (16,7) = **P18** |
| R5 | (4,22) = **D03** → (4,18) = **D07** |
| R6 | (5,18) = **E07** → (9,18) = **I07** |
| C1 (104) | (5,19) = **E06** → (7,19) = **G06** |
| GND do C1 (fio estanhado) | (7,19) = **G06** → (7,15) = **G10** → (8,15) = **H10** (IN− do RT8272) |
| R7 (10 kΩ, deitado) | junção (3,18) = **C07** → D34 (3,14) = **C11** |
| D2 (1N4007, deitado, embaixo do ESP32) | catodo, a faixa: (4,7) = **D18**; anodo: (4,11) = **D14** |
| Junção do divisor (fio estanhado) | (3,18) = **C07** → (4,18) = **D07** → (5,18) = **E07** → (5,19) = **E06** |
| D34 (fio estanhado) | (5,12) = **E13** → (5,14) = **E11** → (3,14) = **C11**; e (4,11) = **D14** → (5,11) = **E14** → (5,12) = **E13** |
| Fio isolado F6 (por baixo) | (4,7) = **D18** → entre as linhas 19 e 18 → entre as colunas O e P, por cima da trilha do RX da linha 21 → (16,3) = **P22** (perna do R4, 3V3) |
| D1 (TVS P6KE18A, em pé) | catodo, a faixa, em cima: (10,19) = **J06**; corpo sobre o anodo: (10,20) = **J05** |
| GND do D1 (fio estanhado) | (9,20) = **I05** → (10,20) = **J05** |
| Fio isolado F5 (por baixo) | (8,19) = **H06** → (10,19) = **J06**, por cima da trilha de GND da coluna I |
| TJA1050 (barra de 4) | VCC (11,19) = **K06**, TX (11,20) = **K05**, RX (11,21) = **K04**, GND (11,22) = **K03** |
| CANH / CANL (barra de 2) | CANH (16,24) = **P01**, CANL (17,24) = **Q01** |
| RT8272 | EN (8,14) = **H11**, IN- (8,15) = **H10**, IN+ (8,16) = **H09**, OUT- (1,20) = **–05**, OUT+ (1,21) = **–04** |
| Fusível AS-06 (alargar para 1,5 mm) | saída (1,24) = **–01**, entrada (9,24) = **I01** |
| Cabo OBD | pino 16 (11,24) = **K01**, pino 4 (12,24) = **L01**, pino 5 (13,24) = **M01**, pino 14 (18,24) = **–01** |
| Conector do GY-273 | SDA (12,15) = **L10**, SCL (13,15) = **M10**, GND (14,15) = **N10**, VCC (15,15) = **O10** |
| Conector do LSM6DS3 | SDA (12,16) = **L09**, SCL (13,16) = **M09**, GND (14,16) = **N09**, VCC (15,16) = **O09** |
| Conector do BMP180 | SDA (12,17) = **L08**, SCL (13,17) = **M08**, GND (14,17) = **N08**, VCC (15,17) = **O08** |
| Conector do LED | COM (8,1) = **H24**, R (10,1) = **J24**, G (11,1) = **K24**, B (12,1) = **L24** |
| Conector dos DS18B20 | dados (14,1) = **N24**, GND (15,1) = **O24**, 3V3 (16,1) = **P24** |
| R8 (4,7 kΩ, deitado, embaixo do ESP32) | (12,3) = **L22** → (15,3) = **O22** |
| Dados dos DS18B20 (fio estanhado) | (14,1) = **N24** → (14,2) = **N23** (D15) → (14,3) = **N22** → (12,3) = **L22** |
| R8 ao 3V3 (fio estanhado) | (15,3) = **O22** → (16,3) = **P22** (perna do R4); GND (15,1) = **O24** → (15,2) = **O23**; 3V3 (16,1) = **P24** → (16,2) = **P23** |
| TP1 (12 V) | (11,23) = **K02** |
| TP2 (5 V) | (16,14) = **P11** |
| TP3 (GND) | (12,13) = **L12** |
| TP4 (GND) | (10,21) = **J04** |
| RX por baixo (era o fio J1) | (11,3) = **K22** → (11,4) = **K21** → (17,4) = **Q21** → (17,17) = **Q08**, fio estanhado |
| CANH por baixo (era o fio J2) | (18,7) = **–18** → (18,17) = **–08**, fio estanhado; do R4 (16,7) = **P18** até **–18**, o fio isolado F3 por baixo, por cima da trilha da coluna Q |
| Fio J3 | (2,13) = **B12** → (9,13) = **I12** → (9,17) = **I08** → (10,17) = **J08** |

Para gerar de novo (desenhos e modelo 3D): `python3 veiculos/fiat-uno-vivace-2012/placa/gerar_placa.py`.

## Modelo 3D

Para ver como a placa fica montada, com as alturas, há duas opções. As posições são as mesmas do desenho. As alturas (barras de pinos, módulos, fusível) são estimadas: servem para ver o encaixe. A [caixa de proteção](#caixa-de-proteção) foi feita com elas e deixa folga.

- **No navegador:** abra [`modelo3d.html`](modelo3d.html) com os arquivos `modelo3d-dados.js` e `visor3d.js` na mesma pasta (no GitHub, baixe a pasta; a página não abre pelo site). Não precisa de internet. Arraste para girar, botão direito ou Shift + arrastar para mover e roda (ou pinça no celular) para aproximar. Há vistas de cima, de baixo (espelhada, como a [vista de baixo](baixo.svg)) e de lado, e dá para esconder o ESP32, os módulos, o fusível, os fios e as trilhas para ver o que fica embaixo.
- **No OpenSCAD:** abra [`modelo3d.scad`](modelo3d.scad) e aperte F5. As variáveis `mostrar_...` no topo do arquivo escondem partes. Dá para exportar STL, por exemplo para desenhar uma caixa.

**Versão detalhada:** o painel web, na página pública `/projeto/placa`, mostra o mesmo modelo com mais detalhe, montado com Three.js: chips, resistores e capacitores SMD, bobina, conectores, solda, sombras, texturas desenhadas dos módulos (sem fotos de terceiros) e o nome da peça ao passar o mouse. O `gerar_3d.py`, chamado pelo `gerar_placa.py`, grava em `modelo3d-dados.js` também as posições de cada componente e copia o arquivo para `server/web/src/modules/projeto/public/`. Um teste do painel confere se a cópia está igual. Não edite `modelo3d-dados.js` nem `modelo3d.scad` à mão. Na mesma página, os botões **Sem caixa**, **Dentro da caixa** (tampa transparente) e **Fora da caixa** (vista explodida: a placa e a tampa sobem) mostram a placa com a caixa de proteção. Atrás da placa, soltos (só para mostrar o kit), ficam o adaptador ELM327 mini e o cabo Y OBD2 de cabo chato (um macho e duas fêmeas), desenhados com medidas aproximadas; a camada "ELM327 e cabo Y" esconde os dois. A legenda das cores dos fios começa recolhida e abre com um clique. O modelo também é animado: os LEDs piscam no ritmo do firmware 1.4 (botões para cada estado: sem app, sem quadros, capturando, erro e descanso), a caixa abre e fecha devagar ao trocar de modo, o modelo gira sozinho até um toque e pulsos de luz correm pelos fios (rápidos nos de dados, lentos na alimentação). Com a opção de reduzir movimento do sistema, o giro e os pulsos começam desligados.

## Caixa de proteção

Caixa para impressora 3D, em duas peças (base e tampa), gerada pelo [`caixa.py`](caixa.py) junto com o modelo 3D. Serve para as duas versões da placa (TJA1050 e SN65HVD230). As cotas estão em [`caixa.svg`](caixa.svg).

- **Para imprimir:** [`caixa-base.stl`](caixa-base.stl) e [`caixa-tampa.stl`](caixa-tampa.stl), já deitados na posição de impressão (a tampa vem virada, com a face de fora na mesa). Não precisa de suporte. Use **PETG ou ASA**: o PLA amolece dentro do carro parado ao sol. Sugestão: bico de 0,4 mm, camada de 0,2 mm, 3 perímetros, 20 % de preenchimento. A tampa vai em **PETG transparente** (ou natural): com 100 % de preenchimento e a face de fora na mesa lisa ela fica mais clara. Cada STL junta peças sobrepostas, e o fatiador (PrusaSlicer, Cura, Bambu Studio, OrcaSlicer) une os volumes sozinho.
- **Para modificar:** [`caixa.scad`](caixa.scad) abre no OpenSCAD (F5). A variável `mostrar` escolhe a caixa montada, só a base, só a tampa (virada para imprimir) ou explodida. Os números são gerados: para mudar as medidas, ajuste o começo do `caixa.py` e rode o `gerar_placa.py` de novo.

| Medida | Valor |
|---|---|
| Por fora (sem torres e abas) | 75 × 86,5 × 39,5 mm (base 37,5 mm + tampa 2 mm). Ficou 10 mm mais alta depois da primeira impressão (29/11/2026) |
| Por dentro | 71 × 82,5 × 35,5 mm |
| Paredes, fundo e tampa | 2 mm |
| Placa | a 5,5 mm do fundo, em 4 apoios nos cantos, com guias em L por fora de cada canto (0,3 mm de folga) |
| Parafusos da tampa | 4 × M3 × 12 mm nas torres dos cantos, por fora da caixa: furo-guia de 2,6 mm nas torres (o parafuso abre a rosca no plástico) e de 3,4 mm na tampa; 80 × 91,5 mm entre os centros |
| Abas para prender no carro | uma de cada lado, rente ao fundo, com 18,5 mm para fora: **furo de 4,5 mm** para parafuso M4 (89 mm entre os furos) e, mais na ponta, **fenda de 5,4 × 2,2 mm** para abraçadeira de nylon (tipo Hellermann) de até 5 mm de largura (104,2 mm entre as fendas). Dá para usar parafuso, abraçadeira ou os dois. Com as abas, a base mede 112 × 99,5 mm na mesa da impressora |
| Abertura do USB (parede direita) | Janela de 13 × 9,3 mm (a 18,2 mm do fundo da base, com parede por cima desde que a caixa subiu), para o cabo de gravar ou recuperar o firmware sem abrir a caixa. Do lado de fora até o conector do ESP32 são uns 21 mm: o plugue precisa entrar isso |
| Furo do cabo OBD | Redondo, de 5 mm, na parede direita, na mesma direção do cabo, com o centro no meio da altura (19,75 mm do fundo da base, metade dos 39,5 mm com a tampa) e a 80 mm da borda de cima. Trocou o rasgo com lingueta em 20/11/2026. A capa do cabo mede 5 mm (medida em 20/11): o furo fica justo, por escolha; se não passar na peça impressa, aumente `OBD_FURO_R` em `caixa.py` ou passe uma broca de 5 mm |
| Furos dos DS18B20 (opcional) | Dois furos de 5,5 mm na parede direita, um em cima do outro (centros a 22,5 e 32 mm do fundo da base), a 9,5 mm da borda de cima, entre o canto e a janela do USB: um para cada cabo de termômetro (cerca de 4,5 mm). Sem os termômetros, feche com um tampão ou um ponto de cola quente |
| Tampa | Fechada, sem furos: imprima em material transparente (PETG transparente ou natural) para ver os LEDs sem abrir. Por dentro, um suporte de 5,2 mm segura o LED tricolor |

Como montar:

1. **Placa:** encaixe nos 4 apoios. A tampa tem batentes nos dois cantos de cima, no canto de baixo à direita e em cima da tampa do porta-fusível. Eles seguram a placa com 0,3 mm de folga, sem apertar (com a caixa mais alta, cada pino tem uns 28 mm). Se quiser, ponha um ponto de cola quente num apoio.
2. **LSM6DS3:** fica no canto de cima à direita, embaixo do caminho do plugue USB, com a fileira de 7 pinos virada para a placa. Prenda com fita dupla-face onde couber (desde 29/11/2026 a caixa não tem mais os apoios dos sensores: atrapalhavam, e o espaço livre é mais útil). O cabo desce rente à borda direita da placa, corre perto do fundo e chega por baixo do módulo. Com a caixa presa firme no carro, a leitura de força G e de inclinação sai certa. O app aprende sozinho a posição, qualquer que seja.
3. **GY-273 (bússola):** fica à direita da placa, entre o LSM6DS3 e o BMP180, de frente como os outros: a barra de 5 pinos virada para a placa e para baixo (DRDY em cima, VCC embaixo) e os furos de 3 mm para a parede. Os 18 mm de comprimento só cabem com ele colado à borda da placa. Prenda com fita dupla-face. O cabo passa por cima da placa, desce do lado do BMP180, corre por baixo do módulo e chega por baixo do conector. Não precisa alinhar com o carro (o app calibra a bússola pelo GPS), mas ele não pode se mexer depois.
4. **BMP180:** fica à direita da placa, mais embaixo, preso do mesmo jeito; o cabo faz o mesmo caminho. A pressão sai igual à de fora. A temperatura, porém, é a de dentro da caixa, com o calor do RT8272 e do ESP32: tende a ficar alguns graus acima da do carro.
5. **Cabo OBD:** antes de soldar, passe a ponta com os fios soltos pelo furo de 5 mm da parede direita, de fora para dentro (o plugue fica do lado de fora). Os fios vão às ilhas da linha 24.
6. **Tampa:** encaixe (a aba interna centraliza) e aperte os 4 parafusos. Para trocar o fusível, é só tirar a tampa: ele fica logo embaixo.
7. **Termômetros DS18B20 (opcional):** passe os dois cabos pelos furos da parede direita, de fora para dentro, antes de emendar os fios no rabicho do conector (veja [Termômetros DS18B20](#termômetros-ds18b20-opcional)). Por dentro, os cabos correm por cima do LSM6DS3 até a emenda, rente à borda de cima da placa.
8. **LED tricolor (opcional):** encaixe o LED de 5 mm de baixo para cima no suporte por dentro da tampa, até a aba encostar; o domo fica encostado na tampa, sem sair dela. Os fios descem na frente do conector da linha 1 e passam por baixo do LED. Sem o LED, a tampa transparente já mostra o LED azul do ESP32.

> As alturas dos componentes são estimadas (veja [Modelo 3D](#modelo-3d)). Antes de imprimir, monte a placa e confira com o paquímetro que nada passe de **28 mm acima da face de cima da placa** (o ESP32 nas barras fêmea chega a uns 15,3 mm: barra de 8,3 + plástico dos pinos dele de 2,5 + placa de 1,5 + módulo WROOM de 3,0, medidos em 10/11/2026). Abaixo da placa, nada pode passar de 5 mm (os pinos das barras fêmea saem 3,2 mm).

## Montagem prevista

- **ESP32:** em barras de pinos fêmea, nas linhas 2 e 12, colunas 2 a 16. A antena fica para fora da borda esquerda, longe dos fios. Pinos usados: D21 (6,2), 3V3 (16,2), GND (15,12), VIN (16,12) e, com o divisor da bateria, D34 (5,12).
- **Resistores de 1 kΩ, embaixo do ESP32:**
  - R1 vai do D21 ao RX do TJA1050, por uma trilha por baixo (linha 4 e coluna 17);
  - R2 e R3, em série, vão do D21 ao GND. É o divisor que leva os 5 V do RX a 3,3 V;
  - R4 vai do 3V3 ao CANH, pelo fio isolado F3 (por baixo) e pela trilha da coluna 18.
- **TJA1050 (22 × 11 mm):** encaixado numa **barra fêmea de 4 pinos** soldada na coluna 11, linhas 19 a 22 (VCC, TX, RX e GND, de cima para baixo), como o ESP32: sai sem solda para trocar. Solde a barra de pinos macho no módulo com os pinos para baixo. Ele fica deitado para a direita, quase rente à borda direita (a ponta fica a cerca de 0,4 mm dela), 8,3 mm mais alto que soldado direto. Na coluna 10 ele encostaria no suporte do fusível. CANH e CANL ficam na outra ponta, fora da grade (cerca de 1,6 mm depois da coluna 18): solde por cima do módulo **dois fios curtos** (uns 5 cm) com um **conector Dupont fêmea de 2 vias** na ponta, que encaixa numa **barra macho de 2 pinos** soldada abaixo do módulo: CANH em (16,24) e CANL em (17,24). Por baixo, o CANH segue em fio estanhado pela coluna 18 e pela linha 23, e o CANL vai direto ao pino 14 do cabo OBD, ao lado.
- **RT8272 (módulo HW-108, 21 × 21 mm):** encaixado em **barras fêmea** como o ESP32 (uma de 3 pinos e outra de 2), à esquerda, com a bobina (4R7) embaixo à direita. Solde barras de pinos macho no módulo, com os pinos para baixo. As duas fileiras ficam a 7 furos uma da outra: EN, IN− e IN+ na coluna 8 (linhas 14 a 16); OUT− e OUT+ na coluna 1 (linhas 20 e 21). Encaixado, o topo da bobina fica a uns 16,5 mm da placa, abaixo da tampa da caixa. Fica uma linha acima do desenho de 07/11, para dar lugar ao suporte do fusível, e cobre o começo do fio J3. IN− e OUT− são o mesmo GND dentro do módulo, então só o IN− vai ao GND da placa. O EN fica sem ligação. Com o módulo fora da placa dá para regular os 5,0 V na bancada. Com a vibração do carro, confira se ele está bem encaixado: a caixa tem batentes que seguram a placa, e um ponto de cola quente na lateral das barras ajuda. **Antes de soldar as barras fêmea, encaixe o módulo nelas e veja se os cinco pinos entram.**
- **Fusível de 1,5 A, na placa:** fusível de vidro 5 × 20 mm num porta-fusível **AS-06** com tampa (corpo de 24,5 × 9,6 mm, tampa de 26 mm, 14,1 mm de altura), deitado na horizontal na linha 24, embaixo do RT8272. Os 2 pinos chatos (1,3 × 0,4 mm, a 20,2 ± 0,3 mm) caem na grade, a 8 furos (20,32 mm): **(1,24) e (9,24)**. Esses dois furos precisam ser **alargados para 1,5 mm**, porque o pino chato não passa no furo comum de 1 mm. O fusível não tem lado: a entrada (12 V do OBD) fica em (9,24) e a saída (12 V com fusível) em (1,24). O corpo cobre as linhas 23 e 24 das colunas 1 a 9, que ficam só com trilhas por baixo. Os pinos saem só cerca de 1,5 mm por baixo da placa: solde rente.
- **Conector do BMP180:** barra de 4 pinos macho na linha 17, colunas 12 a 15: SDA, SCL, GND e VCC, da esquerda para a direita. O sensor fica na ponta de um cabo de 4 fios, dentro da [caixa](#caixa-de-proteção), à direita da placa. Na placa o cabo encaixa por cima; no sensor, a barra de pinos fica virada para baixo e o cabo chega **por baixo** dele. O VCC é 5 V: use o **GY-68**, que tem regulador próprio, e ligue o fio no pino **VCC** dele, nunca no 3.3V. O SDA e o SCL vêm do D25 e do D26 por **fio isolado por baixo** (F1 e F2), soldado direto nos pinos do ESP32 e do conector, passando por cima da trilha de GND da linha 13.
- **Conector do LSM6DS3 (acelerômetro e giroscópio):** outra barra de 4 pinos macho, na linha 16, colunas 12 a 15, logo acima da do BMP180, na mesma ordem: SDA, SCL, GND e VCC. É o mesmo barramento I2C: trilhas curtas por baixo ligam cada pino ao da linha 17 (o GND da coluna 14 já passa pelos dois). O módulo (13 × 18 mm, a mesma placa serve para LSM6DS3 ou BMI160) fica na ponta de um cabo de 4 fios, com a barra de 7 pinos virada para baixo, dentro da [caixa](#caixa-de-proteção), no canto de cima à direita. Ele tem regulador: o fio de 5 V vai no **VIN**. No próprio módulo, solde dois fios curtos: **CS no 3V3** (modo I2C) e **SA0 no GND** (endereço 0x6A, sem conflito com o 0x77 do BMP180). A fileira de 5 pinos (OCS, INT2, INT1, SCX, SDX) fica sem ligação por enquanto. Prenda o módulo firme (na caixa, no apoio do fundo, e a caixa firme no carro) para a força G e a inclinação saírem certas. O firmware 1.3 lê o sensor ([firmware](../../../firmware/esp32-can-listen/README.md#sensor-lsm6ds3-recomendado)) e o app aprende sozinho como ele está montado.
- **Conector do GY-273 (magnetômetro, bússola):** terceira barra de 4 pinos macho, na linha 15, colunas 12 a 15, logo acima da do LSM6DS3, na mesma ordem: SDA, SCL, GND e VCC. Mesmo I2C e mesmos 5 V, por trilhas curtas até a linha 16 (o GND da coluna 14 passa pelos três). O módulo (13 × 18 mm) fica na ponta de um cabo de 4 fios, com a barra de 5 pinos virada para a placa e para baixo, dentro da [caixa](#caixa-de-proteção), entre o LSM6DS3 e o BMP180. Ele tem regulador: o fio de 5 V vai no **VCC**. O **DRDY** fica sem ligação. A placa vem serigrafada HMC5883L, mas o chip costuma ser o QMC5883L (marcado "DA 5883"); o firmware 1.5 acha sozinho qual é ([firmware](../../../firmware/esp32-can-listen/README.md#magnetômetro-recomendado-bússola)).
- **Conector do LED tricolor (opcional):** barra de 5 pinos macho na linha 1, colunas 8 a 12, logo acima dos pinos do ESP32, cada um ligado ao de baixo por uma trilha curta: comum (8,1) no D18, (9,1) sem ligação (acima do D5), vermelho (10,1) no TX2, verde (11,1) no RX2 e azul (12,1) no D4. O firmware 1.4 põe o D18 em 3,3 V ou 0 V conforme o LED seja anodo ou catodo comum, então a ligação é a mesma para os dois tipos. Solde um resistor de 220 a 330 Ω em cada perna de cor e cubra com termorretrátil; o comum vai direto. Os fios encaixam no conector com conectores fêmea Dupont. Os sinais estão no [README do firmware](../../../firmware/esp32-can-listen/README.md#leds-de-estado).
- **Conector dos termômetros DS18B20 (opcional):** barra de 3 pinos macho na linha 1, colunas 14 a 16, à direita do conector do LED, cada pino ligado ao de baixo por uma trilha curta: dados (14,1) no D15, GND (15,1) e 3V3 (16,1). O R8 (4,7 kΩ) fica deitado embaixo do ESP32, na linha 3, com as pernas a 3 furos: (12,3) recebe o D15 pela trilha (14,2) → (14,3) → (12,3) e (15,3) vai ao 3V3 pela perna do R4, em (16,3). Veja [Termômetros DS18B20](#termômetros-ds18b20-opcional).
- **Cabo OBD:** cabo OBD2 **macho** com fios soltos (pigtail de 16 fios), que encaixa numa das fêmeas do cabo Y. Os quatro fios usados entram pela borda de baixo, à direita do suporte do fusível: 16 (11,24), 4 (12,24), 5 (13,24) e 14 (18,24). O fio do pino 6 (CAN-H) **não é ligado**: corte e isole com termorretrátil, porque o CANH da placa fica em 3,3 V pelo R4. Os outros 11 fios são cortados rente e isolados na boca da capa.

  | Pino | Função | Cor do fio (tabela do vendedor) | Furo |
  |---|---|---|---|
  | 16 | +12 V (vai ao fusível) | vermelho | (11,24) |
  | 4 | terra do chassi | laranja | (12,24) |
  | 5 | terra de sinal | azul-claro | (13,24) |
  | 14 | CAN-L | verde com listra branca | (18,24) |
  | 6 | CAN-H | verde | sem ligação, isolado |

  **Confira cada fio com o multímetro (continuidade do pino do plugue até a ponta do fio) antes de soldar:** as cores mudam de um fabricante para outro.
- **Placa perfurada:** 5 × 7 cm com 18 × 24 furos, o tamanho padrão mais comum. Uma de 4 × 6 cm não serve, porque as barras do ESP32 precisam de 15 colunas.

Antes de ligar o ESP32, regule o RT8272 em **5,0 V** com o fio J3 ainda fora da placa.

### Termômetros DS18B20 (opcional)

Dois DS18B20 em ponta inox à prova d'água (6 × 50 mm, cabo de 1 m com 3 fios) medem a temperatura de dentro e de fora do carro. Eles dividem o mesmo pino (barramento 1-Wire): cada sensor tem um código próprio, gravado de fábrica, e o app pergunta uma vez qual é o de dentro e qual é o de fora. Precisão de ±0,5 °C, sem calibração, e o fio longo não estraga a leitura (é digital).

- **Ligação:** os dois em paralelo no conector da linha 1: **amarelo** nos dados (14,1), **preto** no GND (15,1) e **vermelho** no 3V3 (16,1). O R8 (4,7 kΩ: amarelo, violeta, vermelho) liga os dados ao 3V3. Sem ele o barramento não funciona. Use os 3 fios: a alimentação "parasita", só com dados e GND, é instável com cabo longo.
- **Rabicho:** emende os fios iguais das duas pontas (solda e termorretrátil) num pedaço de 3 fios com um conector fêmea Dupont de 3 vias, que encaixa no conector da placa. Passe os cabos pelos furos da caixa antes de emendar.
- **D15:** é um pino de partida do ESP32, mas precisa estar em nível alto ao ligar, e o R8 já o mantém alto. A gravação pelo cabo USB não muda.
- **Cabo do sensor de fora:** os 1 m de cabo não chegam ao para-choque. Emende uma extensão de 3 fios (2 a 3 m, de preferência par trançado ou cabo de alarme): com 4,7 kΩ e 3,3 V, o barramento aguenta bem uns 10 m no total.
- **Onde montar:** o de fora atrás do para-choque dianteiro ou embaixo do retrovisor, longe do radiador e do escapamento, protegido do sol direto. O de dentro solto atrás do painel ou perto da saída de ar do teto, longe da caixa e do sol.
- **Consumo:** parado, cerca de 1 µA cada; na leitura, uns 1,5 mA por menos de 1 s. Não pesa no descanso.
- **Firmware, app e painel:** ainda não leem os sensores. A leitura entra numa versão do firmware quando eles chegarem, numa tarefa própria (a conversão leva 750 ms), sem atrapalhar a escuta.

**Antes de ligar:** sem nada ligado, entre (14,1) e (16,1) o multímetro marca os 4,7 kΩ do R8; entre (14,1) e o GND, nada.

### Divisor da bateria

Recomendado, a partir do firmware 1.6: o ESP32 passa a medir a bateria sozinho, mesmo com a rede do carro dormindo. Mostra a tensão em repouso (antes da partida), a queda na partida e a carga do alternador, e o app compara com a tensão que a rede do carro informa.

| Peça | Furos | Liga |
|---|---|---|
| R5 100 kΩ, 1/4 W (marrom, preto, amarelo, ouro) | (4,22) – (4,18), em pé na coluna 4 | 12 V com fusível → junção |
| R6 20 kΩ, 1/4 W (vermelho, preto, laranja, ouro) | (5,18) – (9,18), deitado na linha 18 | junção → GND (coluna 9) |
| C1 100 nF, cerâmico de disco ("104") | (5,19) – (7,19), pernas a 5,08 mm | junção → GND |
| R7 10 kΩ, 1/4 W (marrom, preto, laranja, ouro) | (3,18) – (3,14), deitado na coluna 3 | junção → D34 ([proteção do D34](#proteção-do-d34-r7-e-d2)) |
| D2 1N4007 | (4,7) – (4,11), deitado na coluna 4, embaixo do ESP32 | D34 (anodo) → 3V3 (catodo, a faixa) |

Por baixo, em fio estanhado:

| Ligação | Furos |
|---|---|
| 12 V com fusível → R5 | (4,23) – (4,22): sai da trilha de 12 V da linha 23 |
| Junção (R5, R6, C1 e R7) | (3,18) → (4,18) → (5,18) → (5,19) |
| R7 → D34 | (3,14) → (5,14) → (5,12): pela linha 14 e pela coluna 5 até o pino D34 do ESP32 |
| Anodo do D2 → D34 | (4,11) → (5,11) → (5,12) |
| C1 → GND | (7,19) → (7,15) → (8,15): sobe pela coluna 7 até o IN− do RT8272 (GND) |

E o fio isolado **F6**, por baixo: do catodo do D2 (4,7), entre as linhas 6 e 7, até entre as colunas 15 e 16; sobe por cima da trilha do RX da linha 4 e chega à perna do R4 (16,3), que está no 3V3 (uns 35 mm).

O divisor e o R7 ficam **embaixo do RT8272**, que encaixa por cima nas barras fêmea: monte-os antes de encaixar o módulo. O C1 fica em pé (uns 6 mm), o R7 deitado (2,5 mm) e o RT8272, nas barras, começa a uns 9,8 mm da placa: sobra espaço. O R6 passa entre a barra do RT8272 (coluna 8, linhas 14 a 16) e o fim do J3 (10,17), sem encostar. O D2 fica deitado **embaixo do ESP32** (a placa dele fica a 10,8 mm; o diodo tem 2,7 mm), com a faixa para cima, do lado da linha 2.

**Como funciona:** 12 V na bateria viram 2,00 V na junção e no D34 (12 × 20 ÷ 120; o R7 não muda a conta, porque a entrada do ADC quase não puxa corrente). O pino lê até cerca de 3,1 V, o que corresponde a 18,6 V: folga para o alternador (14,5 V) e para picos. O divisor consome cerca de 0,1 mA, sem efeito na bateria com o carro parado. O D34 só lê (não tem saída) e é do ADC1, o conversor que funciona com o Bluetooth ligado.

### Proteção do D34 (R7 e D2)

Recomendado (08/12/2026). Num pico da rede do carro, o D1 (TVS) segura o 12 V em até 25,2 V; a junção do divisor vai então a 25,2 × 20 ÷ 120 = **4,2 V**, acima dos 3,3 V do D34. Antes, quem segurava o pino eram só os diodos de proteção internos do ESP32. O reforço usa peças do estoque:

- **R7, 10 kΩ, 1/4 W**, em série entre a junção (R5, R6 e C1) e o D34. O C1 continua na junção, antes do R7.
- **D2, 1N4007**, como grampo: anodo no D34 (depois do R7), catodo (a faixa) no 3V3 do ESP32. Quando o pino passa do 3V3 mais uns 0,4 V, ele conduz para o 3V3.

**A conta.** A junção do divisor já é uma fonte fraca: vista do pino, são 4,2 V atrás de 16,7 kΩ (100 kΩ em paralelo com 20 kΩ). Sem o R7, com o pino preso em cerca de 3,8 V pelos diodos internos, chegavam ao pino uns 25 µA no pior pico. Com o R7, são 26,7 kΩ em série e, com o pino em cerca de 3,7 V, sobram uns 20 µA, divididos entre o D2 e os diodos internos (o 1N4007, com tão pouca corrente, conduz com uns 0,4 a 0,5 V, perto dos diodos internos; quem limita mesmo é o R7). É reforço barato: a corrente já era pequena e o C1 (100 nF, 1,7 ms com os 16,7 kΩ) ainda achata os picos curtos. Sem o D1 (TVS queimado ou ausente), um pico de 40 V daria uns 110 µA no pino em vez de 170 µA. Um Schottky (BAT85, BAT43) seguraria o pino mais baixo, em uns 3,5 V, mas o 1N4007 basta para essas correntes.

**Efeito na leitura: desprezível.**
- **Fuga do D2:** com o carro ligado, o D2 fica com só 0,9 a 1,3 V reversos (3,3 V menos os 2,0 a 2,4 V do pino). Nessa tensão, a fuga do 1N4007 fica na casa dos nA (os 5 µA da folha de dados são a 1000 V): uns 10 nA × 26,7 kΩ = 0,3 mV no pino, 2 mV na bateria. No calor do carro ao sol a fuga cresce (dobra a cada 10 °C, mais ou menos) e pode chegar a centenas de nA: alguns mV no pino, poucos centésimos de volt na bateria, abaixo do ruído da leitura.
- **Amostragem do ADC:** o capacitor de amostragem do ESP32 é de poucos pF: 10 kΩ × ~10 pF ≈ 0,1 µs, muito menos que o tempo de amostragem. A capacitância do próprio D2 (uns 15 pF) fica no pino e ajuda a segurar a carga; o C1, antes do R7, repõe tudo entre uma leitura e outra (o firmware lê a cada segundo).
- **Corrente de entrada do pino:** dezenas de nA no máximo, × 10 kΩ = menos de 0,5 mV.

O fator de calibração da bateria no app continua valendo. Depois de montar, confira a linha `# bateria v=` com o multímetro no TP1 (deve bater como antes).

### Retrofit na placa já soldada

Para a placa que já está no carro (versão TJA1050). O desenho novo ([`etapa1.svg`](etapa1.svg) e [`baixo.svg`](baixo.svg)) mostra o R7, o D2 e o F6 nos lugares abaixo. Coordenadas: (coluna, linha) do desenho = **impressa** na placa.

Material: R7 de 10 kΩ 1/4 W, D2 1N4007, uns 5 cm de fio estanhado (sobra de perna de resistor serve), uns 4 cm de fio encapado fino (24 a 30 AWG, laranja se tiver), sugador ou malha de dessoldar.

1. **Desligue e abra:** tire a placa do carro (ou o cabo OBD do conector) e **desencaixe o ESP32 e o RT8272** das barras fêmea. O D2 fica embaixo do ESP32 e o R7, embaixo do RT8272.
2. **Corte a trilha do D34 (por baixo):** a trilha de fio estanhado da coluna 5 (E) vai do D34 (5,12) = **E13** até o C1 (5,19) = **E06**. Desfaça o trecho entre (5,14) = **E11** e (5,18) = **E07**: aqueça as ilhas **E10**, **E09** e **E08**, solte o fio delas e corte-o rente, logo abaixo de E11 e logo acima de E07 (alicate de corte rente). Ficam o pedaço E13–E11 (do D34) e o E07–E06 (junção, com o R6 e o C1). Limpe a solda das três ilhas e confira que não ficou ponte entre elas.
3. **Confira o corte:** com o multímetro em continuidade, **E13 e E07 não podem ter continuidade** (na escala de resistência, uns 20 kΩ ou mais pelo resto do circuito, não 0 Ω). E07 continua com continuidade para a perna de cima do R5 (D07) e para o C1 (E06).
4. **R7 (por cima, deitado na coluna 3 = C):** pernas em (3,14) = **C11** e (3,18) = **C07**, a 10,16 mm (4 furos). Por baixo, em fio estanhado: **C11 → D11 → E11** (pela linha 11 impressa, até o pedaço que sobe ao D34) e **C07 → D07** (até a perna do R5, que é a junção). C11, D11 e C07 estão livres.
5. **D2 (por cima, deitado na coluna 4 = D, embaixo do ESP32):** **faixa (catodo) em (4,7) = D18**, do lado da barra de cima do ESP32; anodo em (4,11) = **D14**, do lado do D34. Pernas a 10,16 mm, corpo encostado na placa. Por baixo, em fio estanhado: **D14 → E14 → E13** (até a solda do pino D34 da barra fêmea).
6. **F6 (fio encapado, por baixo):** da perna do catodo em **D18**, corre entre as linhas impressas 19 e 18 até entre as colunas O e P, sobe entre O e P passando por cima da trilha do RX da linha 21 impressa (sem desencapar nesse trecho) e termina na perna do R4 em (16,3) = **P22**, que está no 3V3 (a trilha P22–P23 vai ao pino 3V3 do ESP32). Solde só as duas pontas; prenda o fio com um ponto de cola quente no meio, se quiser.
7. **Confira antes de encaixar:**
   - E13 (D34) e E07 (junção): **cerca de 10 kΩ** (o R7; 8 a 10 kΩ conforme a polaridade, por caminhos em paralelo pelo D2 e pelo R4), com o ESP32 fora;
   - teste de diodo, ponta vermelha em E13 e preta em P22: **0,5 a 0,6 V** (o D2 no sentido direto); com as pontas trocadas, nada (OL). Se der 0,5 V ao contrário, o D2 está virado: a faixa vai no D18;
   - E13 e o GND (TP3): dezenas de kΩ (uns 15 a 30 kΩ, conforme a polaridade; R7 + R6 dão 30 kΩ), nunca perto de 0;
   - nenhuma continuidade entre o 3V3 (P22) e o GND.
8. **Monte e meça:** encaixe o RT8272 e o ESP32, ligue a placa e confira as [medições](#medições): o pino D34 continua em TP1 ÷ 6 e a linha `# bateria v=` do firmware fica igual à de antes (± 0,02 V).

### Proteção contra picos (D1, TVS)

Recomendado (01/12/2026). O D1 é um TVS (diodo supressor de transiente) **P6KE18A**, de 600 W de pico, ligado do 12 V com fusível ao GND, logo depois do fusível. Com o carro ligado (14,4 V) ele não conduz: só começa a partir de 17,1 V. Num pico da rede do carro (por exemplo, a bateria desligada com o motor funcionando), ele segura a tensão em até 25,2 V, abaixo dos 26 V máximos do RT8272. Num pico forte demais, ou se a placa for ligada ao contrário, ele conduz e queima o fusível: a placa fica protegida. Equivalente: SMBJ15A (SMD, mais difícil de soldar na placa perfurada).

| Peça | Furos | Liga |
|---|---|---|
| D1 P6KE18A, em pé (DO-15, pernas a 2,54 mm) | catodo (10,19) = **J06**; anodo (10,20) = **J05** | 12 V com fusível (catodo, a faixa) → GND (anodo) |

Por baixo:

| Ligação | Furos |
|---|---|
| GND do D1 (fio estanhado) | (9,20) → (10,20): da trilha de GND da coluna 9 ao anodo |
| 12 V com fusível → catodo (fio isolado **F5**) | (8,19) → entre as ilhas, por cima da trilha de GND da coluna 9 → (10,19) |

**Como montar:** o corpo fica em pé sobre o furo de baixo (J05), com a **faixa (catodo) para cima**; a perna de cima dobra por cima do corpo e desce no furo de cima (J06). Ele fica entre o RT8272 e o TJA1050, por baixo da borda das placas deles (a cerca de 10,8 mm da placa ilhada; o TVS em pé tem cerca de 9,5 mm): solde rente, com o corpo a 1 mm da placa. Fica a uns 0,4 mm do laço do TP4, sem problema (os dois são GND e o corpo do TVS é isolado). **Ao contrário ele queima o fusível ao ligar:** confira a faixa antes de soldar.

**Conferir:** com a placa no carro e o ESP32 fora das barras, o D34 (5,12) deve marcar um sexto da tensão da bateria (2,07 V com 12,4 V). Com o firmware 1.6, aparece `# bateria v=12.63 …` a cada segundo ([firmware](../../../firmware/esp32-can-listen/README.md#tensão-da-bateria-recomendado-divisor-na-placa)).

## Pontos de teste

Quatro laços de metal em pé, onde a ponta do multímetro encosta (ou a garra jacaré prende) sem procurar perna de componente. Ficam onde nada passa por cima (ESP32, módulos, fusível e o fio J3), iguais nas duas versões da placa, e aparecem nos desenhos e no modelo 3D.

| Ponto | Furo | Capa | Liga em | Mede |
|---|---|---|---|---|
| TP1 · 12 V | (11,23) | vermelha | trilha (8,23) → (11,23), da linha de 12 V com fusível | 12 V depois do fusível: o que chega ao RT8272 e ao topo do divisor (R5) |
| TP2 · 5 V | (16,14) | vermelha | trilha de 5 V da coluna 16 | saída do RT8272 (VIN do ESP32 e os sensores) |
| TP3 · GND | (12,13) | preta | trilha de GND da linha 13 | referência, perto do ESP32 |
| TP4 · GND | (10,21) | preta | trilha (9,21) → (10,21), da coluna 9 | referência, perto do TP1 |

O **D34** e o **3V3** ficam embaixo do ESP32: meça na solda do próprio pino, na face de cima da placa do ESP32 (os nomes estão serigrafados ao lado).

**Peças:** ponto de teste em laço para furo de 1 mm, tipo Keystone 5000 (vermelho) e 5001 (preto), ou genérico; custa centavos. Sem ele, serve uma sobra de perna de resistor dobrada em laço, soldada no furo. Para o multímetro, uma ponta com **garra jacaré** no fio preto: presa num GND, fica uma mão livre.

### Medições

Motor ligado em marcha lenta, sem farol e sem A/C, com o app capturando e o ESP32 conectado. Multímetro em tensão contínua (escala de 20 V). Ponta preta no TP4 (ou TP3). Anote junto a tensão da bateria que o app mostra para o ESP32 e a da rede do carro.

| # | Ponta vermelha | Esperado | Se não bater |
|---|---|---|---|
| 1 | Bornes da bateria (preta no −) | 13,5 a 14,7 V | Problema do alternador, não da placa. |
| 2 | TP1 | igual à medida 1 (até 0,2 V a menos) | Queda no fio do OBD, no suporte do fusível ou no terra. |
| 3 | Pino D34 do ESP32 | TP1 ÷ 6 (≈ 2,35 V com 14,1 V) | Razão diferente de 6: R5, R6 ou o contato deles. |
| 4 | TP2 | 5,0 V ± 0,25 | Ajuste do RT8272 (trimpot) ou módulo com defeito. |
| 5 | Pino 3V3 do ESP32 | 3,3 V ± 0,1 | Regulador do ESP32. |
| 6 | Preta no − da bateria, vermelha no TP4 | menos de 0,1 V | Queda no terra (pinos 4 e 5 do OBD). |

**Como ler:** se a medida 3 vezes 6 dá a medida 2, mas o app mostra menos, o erro está no conversor do ESP32 (calibre no app, em Ajustes → Calibração → Tensão da bateria, com o valor do multímetro; não precisa gravar firmware). Se 2 ÷ 3 não dá 6, o erro está no divisor.

**Corrente da placa.** Multímetro em série na entrada de 12 V, escala de mA. Medida em 05/12/2026 na bancada (fonte de 12 V no cabo Y, ELM327 e placa juntos, os dois conectados ao app): de 85 a 100 mA (100; 99,0; 84,6; 95,3), uns 1,0 a 1,2 W, oscilando com o tráfego do Bluetooth. Sem o app conectado (mesma montagem): de 67 a 75 mA (66,8; 75,3; 69,6), uns 0,8 a 0,9 W; a conexão com o app soma uns 20 a 25 mA. A placa sozinha (sem o ELM327), acordada e sem o app: de 35 a 42 mA (34,9; 41,5; 36,8), uns 0,45 W; o ELM327 gasta, então, uns 30 a 35 mA. **Descanso** (placa sozinha, resistor de 10 kΩ entre os pinos 14 e 16, LEDs apagados): **15,7 mA** estáveis (15,77; 15,75; 15,76; 15,74), uns 0,19 W, ou ~0,38 Ah por dia (menos de 1 % de uma bateria de 50 Ah por dia). O ESP32 em sono leve gasta perto de 1 mA; o resto é do que fica ligado no 5 V: o TJA1050 (não tem modo de espera), o regulador de 3,3 V do DevKit (AMS1117, uns 5 mA só de consumo próprio), o LED vermelho de energia do DevKit e as perdas do RT8272 com carga baixa. Por isso o sono profundo do ESP32 quase não mudaria o número; tirar o LED de energia do DevKit economiza uns 1 a 2 mA nos 12 V. Para a placa entrar em descanso na bancada, não precisa de jumper: sem quadros da CAN por 2 min, com o RX em repouso (nível alto), ela dorme sozinha (LEDs apagam e o app recebe "# descanso"); se não dormir, o RX está preso em dominante: use o fio provisório do CANL ao TP2 (abaixo). A medida que falta é a do **descanso** (carro desligado, depois de a rede dormir): se passar de ~10 mA, vale estudar o sono profundo (tirar antes o LED de energia do DevKit).

### Medições na bancada (sem quadros da CAN ou sem descanso)

Para quando a escuta não recebe nenhum quadro (`# stats quadros=0 ... erros=0`) ou não entra em descanso com o carro desligado. Os dois sinais juntos indicam o D21 preso em 0 V: o firmware só dorme com o RX em nível alto (rede em repouso), e o divisor R2 + R3 puxa o D21 para o GND quando o RX do TJA1050 não chega. Foi o caso da primeira viagem com a placa soldada (30/11/2026).

Na bancada, com uma **fonte de 12 V** (pelo menos 0,5 A; limite de uns 300 mA se ela for ajustável), a placa funciona inteira como no carro. Ligue o **+12 V no fio do pino 16** do cabo OBD e o **GND no fio do pino 4**. **Confira a polaridade duas vezes:** a placa não tem proteção contra inversão. Sem o carro, o CANL fica solto e o TJA1050 tende a marcar dominante. Um **fio provisório do CANL** (no borne do módulo) **ao TP2 (5 V)** imita a rede em repouso. Ponta preta do multímetro no TP3.

![Medições na bancada: placa montada, vista de cima, com os pontos numerados](medir-bancada.svg)

| # | Onde | Esperado | Se não bater |
|---|---|---|---|
| 1 | TP1 · 12 V com fusível | a tensão da fonte | Fusível, suporte ou fio do pino 16. |
| 2 | TP2 · 5 V do RT8272 | 5,0 V | Ajuste do RT8272 ou módulo. |
| 4 | VCC do TJA1050 (K06) | igual ao TP2 | Trilha de 5 V (11,18) → (11,20) ou contato da barra fêmea. |
| 9 | CANH no borne do TJA1050 | cerca de 3,3 V | R4, fio F3 ou trilha da coluna 18. |
| 10 | CANL no borne do TJA1050 | cerca de 5 V (pelo fio provisório) | Fio provisório solto. |
| 5 | RX do TJA1050 (K04) | cerca de 5 V | Com 4, 9 e 10 certos: o módulo TJA1050. |
| 7 | R1, perna do lado do RX: **por baixo**, na ilha K22 | igual ao 5 | Trilha do RX aberta: K04 → Q04 → Q08 → Q21 → K21 → K22 (continuidade trecho a trecho). |
| 8 | R1, perna do lado do D21: **por baixo**, na ilha G22 | cerca de 3,3 V | R1 ou a solda dele (com o 7 certo). |
| 6 | D21 no pino do ESP32 | igual ao 8 | Trilha (6,2) – (6,3) – (7,3) ou a barra fêmea do ESP32. |
| 13 | VCC do BMP180 (barra da linha 17) | igual ao VCC da barra do LSM6DS3, logo acima | Trilha do VCC dos sensores ou o conector. |

Os pontos 7 e 8 (tracejados no desenho) ficam embaixo do ESP32: meça pela face de baixo ou tire o ESP32 das barras só para isso.

Para acompanhar tudo em tempo real pelo Monitor Serial (o nível do D21, os quadros da rede, a bateria e cada sensor do I2C, com OK ou FALHA a cada segundo), grave o firmware de diagnóstico [`firmware/diagnostico-placa`](../../../firmware/diagnostico-placa/README.md) no lugar do original durante os testes.

Depois, dois testes com o mesmo fio provisório:
- **Dominante:** passe o fio do TP2 para o GND (TP3). Os pontos 5, 7, 8 e 6 caem a 0 V juntos.
- **Descanso:** volte o fio ao TP2 e espere 2 minutos. Os LEDs apagam (o ESP32 dormiu). Encoste o fio no GND de novo: ele acorda e reinicia.

**Sem abrir a caixa:** o CANL sai direto no pino 14 do cabo OBD. No lugar do fio provisório, ligue um **resistor de 10 kΩ (4,7 a 22 kΩ) entre os pinos 14 e 16** do conector livre do cabo Y: o CANL fica entre uns 6 e 9 V, acima dos 3,3 V do CANH, e o TJA1050 lê repouso (ele aguenta até 40 V nos pinos da rede; o resistor limita a corrente e mantém o CANL dentro da faixa do receptor). Para o teste de dominante e para acordar, passe a ponta do resistor do pino 16 para o pino 4 ou 5 (GND). Tire o ELM327 do cabo Y antes: o pino 14 também é dele. É assim que se mede a corrente do descanso na bancada (multímetro em série nos 12 V).

Com a USB ligada no computador ao mesmo tempo (o DevKit separa a USB do VIN por um diodo), o Monitor Serial a 500000 baud mostra, depois de apertar o EN, se o BMP180 respondeu (`# bmp180 ok` ou `# bmp180 ausente`). Com a fonte ligada, a linha `# bateria v=` comparada ao TP1 no multímetro dá o fator da calibração da bateria no app (multímetro ÷ `v=`).

## Ilhas, trilhas, resistores e fios

**Ilhas de ligação**

| Onde | Furos |
|---|---|
| TJA1050 (pinos) | VCC (11,19) · TX (11,20) · RX (11,21) · GND (11,22). CANH e CANL na outra ponta do módulo, por fio |
| Conector do CANH e do CANL (barra macho de 2 pinos) | CANH (16,24) · CANL (17,24), abaixo do TJA1050 |
| RT8272 (pinos) | EN (8,14), sem ligação · IN− (8,15) · IN+ (8,16) · OUT− (1,20), sem ligação · OUT+ (1,21) |
| Suporte do fusível (AS-06) | Saída (1,24) · entrada (9,24), os dois alargados para 1,5 mm |
| Conector do BMP180 | SDA (12,17) · SCL (13,17) · GND (14,17) · VCC (15,17) |
| Conector do LSM6DS3 | SDA (12,16) · SCL (13,16) · GND (14,16) · VCC (15,16) |
| Conector do GY-273 (bússola) | SDA (12,15) · SCL (13,15) · GND (14,15) · VCC (15,15) |
| Conector do LED tricolor | comum (8,1) · sem ligação (9,1) · vermelho (10,1) · verde (11,1) · azul (12,1) |
| Conector dos DS18B20 | dados (14,1) · GND (15,1) · 3V3 (16,1) |
| Cabo OBD | 16 (11,24) · 4 (12,24) · 5 (13,24) · 14 (18,24) |

**Trilhas de solda (lado de baixo)**

| Ligação | Furos |
|---|---|
| D21 → R1 e R2 | (6,2) – (6,3) – (7,3) e (6,3) – (6,4) |
| R2 → R3 | (6,8) – (7,8) |
| GND | (11,8) → (15,8) → (15,13) → (9,13) → (9,22) → (12,22) → (12,24) → (13,24). Passa pelo GND do ESP32 (15,12) e pelo GND do TJA1050 (11,22) e chega aos pinos 4 e 5 do OBD |
| IN− no GND | (8,15) – (9,15) |
| 3V3 → R4 | (16,2) – (16,3) |
| 5 V | (16,12) → (16,18) → (10,18) → (10,17). Passa pelo VIN do ESP32 e chega ao fim do J3 (10,17) |
| 5 V do TJA1050 | (11,18) → (11,20). Chega ao VCC (11,19) e ao TX (11,20), que fica preso no 5 V |
| RX do R1 (era o fio J1) | (11,3) → (11,4) → (17,4) → (17,17). Passa embaixo do R4, na ilha livre (16,4) |
| RX | (11,21) → (17,21) → (17,17) |
| 12 V do OBD → fusível | (11,24) → (9,24) |
| 12 V com fusível → IN+ | (1,24) → (1,23) → (8,23) → (8,16) |
| Divisor da bateria | (4,23) – (4,22) · junção: (3,18) → (5,18) → (5,19) · R7 → D34: (3,14) → (5,14) → (5,12) · D2 → D34: (4,11) → (5,11) → (5,12) · GND do C1: (7,19) → (7,15) → (8,15) |
| GND do D1 (TVS) | (9,20) – (10,20) |
| OUT+ → começo do J3 | (1,21) → (2,21) → (2,13) |
| CANH (era o fio J2) | (18,7) → (18,17) → (18,23) → (16,23) → (16,24). Do R4 (16,7) até (18,7), o fio isolado F3 |
| CAN-L | (17,24) → (18,24) |
| GND do BMP180 | (14,13) → (14,17) |
| 5 V do BMP180 | (15,17) – (16,17) |
| LSM6DS3 ligado ao BMP180 | SDA (12,16) – (12,17) · SCL (13,16) – (13,17) · 5 V (15,16) – (15,17) |
| GY-273 ligado ao LSM6DS3 | SDA (12,15) – (12,16) · SCL (13,15) – (13,16) · 5 V (15,15) – (15,16). O GND (14,15) já está na trilha da coluna 14 |
| LED tricolor ao ESP32 | (8,1) – (8,2) D18 · (10,1) – (10,2) TX2 · (11,1) – (11,2) RX2 · (12,1) – (12,2) D4 |
| DS18B20 ao ESP32 e ao R8 | dados (14,1) – (14,2) D15 – (14,3) – (12,3) R8 · GND (15,1) – (15,2) · 3V3 (16,1) – (16,2) · R8 ao 3V3: (15,3) – (16,3) |

As trilhas de 12 V (coluna 8) e de GND (coluna 9) correm lado a lado nas linhas 15 a 22, a de 12 V do OBD (11,24) fica ao lado da ilha do GND (12,24), a de GND da linha 22 corre ao lado da de RX da linha 21, as de GND (coluna 15) e 5 V (coluna 16) nas linhas 12 e 13, a de 5 V (coluna 2) passa ao lado do pino OUT− (1,20), que é GND, as de RX (coluna 17) e CANH (coluna 18) correm lado a lado nas linhas 17 a 21, e o CANH da linha 23 passa logo acima do CAN-L da linha 24, em (16,24) a (18,24): não pode haver solda unindo o CANH e o CAN-L. O SDA (12,17) e o SCL (13,17) ficam logo acima da trilha de 5 V da linha 18, e a solda do D25 (9,12) fica ao lado da trilha de GND (9,13). Confira com lupa e com o multímetro que não encostam.

**Resistores (1 kΩ, 1/4 W: marrom, preto, vermelho)**

| | Furos | Função |
|---|---|---|
| R1 | (7,3) – (11,3) | D21 → trilha do RX → RX do TJA1050 |
| R2 | (6,4) – (6,8) | D21 → R3 (divisor) |
| R3 | (7,8) – (11,8) | R2 → GND (divisor) |
| R4 | (16,3) – (16,7) | 3V3 → F3 → pino CANH |
| R5 100 kΩ | (4,22) – (4,18) | 12 V com fusível → junção do D34 ([divisor da bateria](#divisor-da-bateria)) |
| R6 20 kΩ | (5,18) – (9,18) | junção do D34 → GND |
| C1 100 nF | (5,19) – (7,19) | junção do D34 → GND (filtro) |
| R7 10 kΩ | (3,18) – (3,14) | junção → D34 ([proteção do D34](#proteção-do-d34-r7-e-d2)) |
| D1 P6KE18A | (10,19) – (10,20), em pé | 12 V com fusível (catodo) → GND: [proteção contra picos](#proteção-contra-picos-d1-tvs) |
| R8 4,7 kΩ | (12,3) – (15,3), pernas a 3 furos | dados dos DS18B20 (D15) → 3V3 ([termômetros DS18B20](#termômetros-ds18b20-opcional)) |
| D2 1N4007 | (4,7) – (4,11), deitado | D34 (anodo) → 3V3 (catodo, a faixa): [proteção do D34](#proteção-do-d34-r7-e-d2) |

**Fio isolado por cima da placa** (até 29/11/2026, o J1 e o J2 também iam por cima, embaixo do ESP32; viraram trilhas por baixo)

| | Caminho | Função |
|---|---|---|
| J3 | (2,13) → linha 13, entre o ESP32 e o RT8272 → (9,13) → coluna 9 → (10,17) | OUT+ do RT8272 → 5 V |

**Fios isolados por baixo (soldados direto nos pinos)**

| | Caminho | Função |
|---|---|---|
| F1 | pino D25 (9,12) → entre as ilhas, por cima do GND da linha 13 → (12,17) | SDA do BMP180 |
| F2 | pino D26 (10,12) → entre as ilhas, por cima do GND da linha 13 → (13,17) | SCL do BMP180 |
| F3 | perna do R4 (16,7) = **P18** → entre as ilhas, por cima da trilha do RX da coluna 17 → (18,7) = **–18** (uns 5 mm) | CANH: R4 → trilha da coluna 18 |
| F5 | (8,19) = **H06**, na trilha de 12 V da coluna 8 → entre as ilhas, por cima da trilha de GND da coluna 9 → catodo do D1 (10,19) = **J06** (uns 5 mm) | 12 V com fusível → D1 |
| F6 | catodo do D2 (4,7) = **D18** → entre as linhas 6 e 7 → entre as colunas 15 e 16, por cima da trilha do RX da linha 4 → perna do R4 (16,3) = **P22** (uns 35 mm) | 3V3 → D2 |

**Antes de ligar no carro:** sem nada ligado, não pode haver continuidade entre GND e (1,24), (9,24), (11,24), (2,13), (16,12), (11,21), (16,24), (17,24), (12,17), (13,17), (15,17), (12,16), (13,16) ou (15,16). Entre (16,24) e (17,24) também não pode haver continuidade. Com o divisor da bateria, (1,24) e (5,12) não dão continuidade com o GND, mas o multímetro na escala de resistência marca cerca de 120 kΩ entre (1,24) e o GND e dezenas de kΩ entre (5,12) e o GND (R7 + R6 = 30 kΩ; um pouco menos numa das polaridades, pelo D2). **D2:** no teste de diodo, ponta vermelha em (5,12) e preta em (16,3), 0,5 a 0,6 V; com as pontas trocadas, nada (OL). Sem o fusível no suporte, (9,24) e (1,24) não têm continuidade entre si; com ele, têm. **D1 (TVS):** no teste de diodo, ponta vermelha no GND e preta no (1,24), o multímetro marca cerca de 0,6 a 0,7 V (o D1 no sentido direto); com as pontas trocadas, nada (OL), depois de 1 ou 2 segundos (os capacitores do RT8272 carregam antes). Se marcar 0,6 V com a vermelha no (1,24), o D1 está ao contrário: desvire antes de ligar, senão ele queima o fusível. Regule o RT8272 em 5,0 V antes de encaixar, ou com o ESP32 fora das barras e o J3 ainda fora da placa. Depois de soldar o J3 e encaixar o ESP32, o D21 deve ficar em até 3,4 V.

## Versão alternativa com o SN65HVD230

Os mesmos desenhos e o mesmo modelo 3D, com o SN65HVD230 (módulo WCMCU-230) no lugar do TJA1050, ficam nos arquivos terminados em `-sn65`: [`esquema-sn65.svg`](esquema-sn65.svg), [`etapa1-sn65.svg`](etapa1-sn65.svg), [`etapa2-sn65.svg`](etapa2-sn65.svg), [`baixo-sn65.svg`](baixo-sn65.svg) (e os `-real` para imprimir em 100%), [`modelo3d-sn65.scad`](modelo3d-sn65.scad) e `modelo3d-sn65-dados.js`. No painel, a página `/projeto/placa?versao=sn65`. O `gerar_placa.py` gera as duas versões. A ligação é a de [ligacao-can.md](../ligacao-can.md#alternativa-com-sn65hvd230) e ainda não foi testada no carro.

![Esquema da versão com o SN65HVD230](esquema-sn65.svg)

![Etapa 1 da versão com o SN65HVD230](etapa1-sn65.svg)

![Etapa 2 da versão com o SN65HVD230](etapa2-sn65.svg)

![Vista de baixo da versão com o SN65HVD230](baixo-sn65.svg)

O que muda em relação à versão principal (fusível, RT8272, BMP180 e cabo OBD ficam iguais):

- **Sem divisor do RX:** o módulo trabalha em 3,3 V, então R1, R2 e R3 saem. Fica só o R4 (3V3 → CANH).
- **SN65HVD230:** encaixado numa **barra fêmea de 6 pinos** na linha 23, colunas 13 a 18: 3V3 (13,23), GND (14,23), CTX (15,23), CRX (16,23), CANH (17,23) e CANL (18,23). O módulo fica deitado para cima, entre o conector do BMP180 e o cabo OBD, 8,3 mm mais alto que soldado direto.
- **Alimentação em 3,3 V:** trilha de 3V3 do pino 3V3 do ESP32 (16,2) por (17,2), descendo a coluna 17 até a linha 20 e indo até o 3V3 do módulo (13,23). O CTX (15,23) fica ligado nessa mesma trilha: é a trava física, o transceptor nunca transmite.
- **CRX direto no D21:** fio isolado **F4, por baixo**, de (7,3) = **G22** correndo entre as ilhas (meia grade abaixo da linha 3 e entre as colunas 16 e 17) até (16,22) = **P03**, que liga no CRX (16,23) por baixo. Não há caminho só de fio estanhado: o CRX fica cercado pelo 3V3 (linha 20 e coluna 17), pelo CTX e pelo CANH. Até 29/11/2026 era o fio J1, por cima, embaixo do ESP32.
- **CANH:** do R4 (16,7) = **P18** até (18,7) = **–18**, o fio isolado curto **F3** por baixo, por cima da trilha de 3V3 da coluna 17; depois fio estanhado pela coluna 18, (18,7) → (18,22) → (17,22) → CANH (17,23). Até 29/11/2026 era o fio J2, por cima.
- **CANL:** (18,23) → (18,24), o pino 14 do cabo OBD.
- **F6 (3V3 do D2):** como o F4 corre pela linha 3,5, o F6 vai do catodo do D2 (4,7) = **D18** entre as linhas 7 e 8, passa por cima do F4 e chega à trilha de 3V3 da coluna 17 em (17,8) = **Q17**. O R7 e o D2 ficam nos mesmos furos.
- **GND:** (15,12) → (15,13) → (9,13) → (9,22) → (12,22) → (12,24) → (14,24) → GND do módulo (14,23).
- **R2 "121" do módulo: tirar.** Ele fica ligado direto entre CANH e CANL: no módulo do projeto, a medida deu **120 Ω** (10/11/2026). Tire o R2 com o ferro de solda, aquecendo os dois lados ao mesmo tempo, ou quebrando-o com cuidado; depois, entre CANH e CANL a medida deve ficar bem alta (kΩ ou aberto). Com ele, o CANH preso em 3,3 V pelo R4 ficaria colado no CANL e o receptor não veria sinal nenhum. O R1 "103" (10 kΩ) é do controle de inclinação do chip e fica.

A PCB de fábrica desta versão está em [PCB da versão SN65HVD230](#pcb-da-versão-sn65hvd230).

**Antes de ligar no carro:** sem nada ligado, não pode haver continuidade entre GND e (1,24), (9,24), (11,24), (2,13), (16,12), (17,2), (16,22), (17,23) ou (18,23). Entre (17,23) e (18,23) também não pode haver continuidade (se houver cerca de 120 Ω, é o R2). O D21 (6,2) tem continuidade com o CRX (16,23), e o CTX (15,23) com o 3V3 (16,2).

## PCB de duas faces (versão 2, para fábrica)

PCB com trilhas fixas para encomendar numa fábrica como a JLCPCB ou a PCBWay: duas faces e furos metalizados. É a
versão 2 da placa ilhada, para depois de ela ser validada no carro.

- **Projeto:** no KiCad 9 (26/11/2026), em [`../placa-pcb/`](../placa-pcb/), com o mesmo circuito da versão TJA1050
  (a da versão SN65HVD230 está [mais abaixo](#pcb-da-versão-sn65hvd230)).
- **Tamanho:** 50 × 70 mm, cabe na mesma caixa, sobre os apoios dos cantos.
- **Módulos:** continuam encaixados em barras fêmea.
- **Gerador:** o [`gerar_kicad.py`](../placa-pcb/gerar_kicad.py) lê as posições e as ligações deste `gerar_placa.py`, as
  medidas do `gerar_3d.py` e a placa do `caixa.py`. Mudou a placa ilhada, rode de novo.

| Face de cima (componentes) | Face de baixo (espelhada, como se vê virando a placa) |
|---|---|
| ![PCB, face de cima: alimentação, RX do TJA1050, divisor e LED](../placa-pcb/fabricacao/pcb-top.svg) | ![PCB, face de baixo: plano de GND e as trilhas de SDA, SCL, D34 e CANH](../placa-pcb/fabricacao/pcb-bottom.svg) |
| ![PCB sem componentes em 3D, vista de cima: ilhas, trilhas e serigrafia](../placa-pcb/fabricacao/render-3d-top-sem-componentes.png) | ![PCB sem componentes em 3D, vista de baixo: plano de GND, vias de costura e serigrafia](../placa-pcb/fabricacao/render-3d-bottom-sem-componentes.png) |

O que muda em relação à placa ilhada:

- **Face de cima:**
  - alimentação: 12 V do OBD com 1,0 mm; 12 V com fusível e 5 V com 0,8 mm; ramais e 3V3 com 0,6 mm;
  - RX do TJA1050, divisor do RX e LED com 0,3 mm;
  - o TXD continua preso em 5 V: o transceptor nunca transmite.
- **Face de baixo:**
  - plano de GND na placa toda (menos ruído na leitura da bateria e na CAN), ligado às ilhas de GND com alívio térmico;
  - só passam por baixo os sinais que cruzariam a alimentação: SDA (D25), SCL (D26), D34 e a junção do divisor da bateria, o 3V3 do D2 e o CANH;
  - também há GND na face de cima, nos espaços livres, costurado por 119 vias.
- **Sem fios J1 a J3:** viram trilhas.
- **Cantos sem cobre:** 3,5 × 3,5 mm, onde a caixa apoia a placa.
- **Três peças mudam de furo**, para os pátios não se sobreporem (o circuito é o mesmo):
  - C1 vai para a linha 20;
  - R5 vai para (4,17)–(4,21);
  - TP3 vai para (10,16), porque a trilha do 5 V passa na linha 13.

**Situação:** ERC, DRC e conferência entre esquemático e placa zerados.

- **Arquivos de fábrica** (em `../placa-pcb/fabricacao/`):
  - Gerber com a furação em zip;
  - BOM e CPL no formato da JLCPCB;
  - esquemático em PDF;
  - modelo 3D em STEP.
- **Para encomendar:**
  1. Faça as medições pelos pontos de teste na placa ilhada.
  2. Imprima o `pcb-top.svg` em 100 % e encaixe os módulos por cima para conferir.
  3. Peça só a placa: as peças são de furo, montadas à mão.
- **Detalhes:** [`../placa-pcb/README.md`](../placa-pcb/README.md).

### PCB da versão SN65HVD230

A mesma PCB para a versão alternativa, também no KiCad 9 (26/11/2026), em [`../placa-pcb/sn65/`](../placa-pcb/sn65/):
`PCB_VARIANTE=sn65 python3 veiculos/fiat-uno-vivace-2012/placa-pcb/gerar_kicad.py`. Alimentação, sensores, bateria e LED
ficam iguais aos da principal; muda só o transceptor.

| Face de cima (componentes) | Face de baixo (espelhada, como se vê virando a placa) |
|---|---|
| ![PCB SN65HVD230, face de cima: alimentação, CRX direto no D21, CANH e LED](../placa-pcb/sn65/fabricacao/pcb-top.svg) | ![PCB SN65HVD230, face de baixo: plano de GND e as trilhas de SDA, SCL, D34 e 3V3 do módulo](../placa-pcb/sn65/fabricacao/pcb-bottom.svg) |
| ![PCB SN65HVD230 sem componentes em 3D, vista de cima](../placa-pcb/sn65/fabricacao/render-3d-top-sem-componentes.png) | ![PCB SN65HVD230 sem componentes em 3D, vista de baixo](../placa-pcb/sn65/fabricacao/render-3d-bottom-sem-componentes.png) |

O que muda em relação à PCB principal:

- **Sem R1, R2, R3 e J2:** o módulo trabalha em 3,3 V, então o CRX vai direto ao D21, por cima, pela coluna 17.
- **CTX preso no 3V3:** a trava física, o transceptor nunca transmite. O 3V3 chega ao módulo por baixo, pela coluna 17
  e pela linha 20, até o 3V3 (13,23) e o CTX (15,23).
- **R4 na coluna 18**, (18,3)–(18,7), ao lado do USB do ESP32: na coluna 16 o CANH cruzaria o 3V3. O CANH desce por
  cima pela coluna 18 até (17,23); o CANL vai de (18,23) ao pino 14 do OBD (18,24).
- **R2 "121" do módulo:** tirar, como na placa ilhada.

**Situação:** ERC, DRC e conferência entre esquemático e placa zerados. Arquivos de fábrica em
`../placa-pcb/sn65/fabricacao/` (`gerbers-escuta-can-uno-sn65.zip`, BOM, CPL, PDF, STEP).

O exemplo anterior, de 21/11 (`gerar_pcb.py`, que gera `pcb-cima.svg` e `pcb-baixo.svg`), continua aqui como
referência.

## Medidas dos componentes

Preencha com o paquímetro e anote a data. Distâncias de centro a centro dos pinos.

| Componente | Medida | Valor | Data |
|---|---|---|---|
| Placa perfurada | Tamanho (mm) e número de furos (colunas × linhas) | Padrão de 5 × 7 cm, 18 × 24 furos (a comprar) | 07/11/2026 |
| ESP32 DevKit V1 (30 pinos) | Comprimento × largura da placa (mm) | 50 × 28; 15 pinos por lado, fileira de 15 com 38 mm (passo de 2,54 mm) | 07/11/2026 |
| | Alturas (paquímetro) | Da ponta do pino ao topo do módulo Wi-Fi: 13 mm; da base do pino (no plástico preto) ao topo: 7 mm; placa sozinha: 1,5 mm. Fica: 6 mm de pino abaixo do plástico (entra uns 6 mm na barra fêmea), plástico de 2,5, placa de 1,5 e módulo WROOM-32 de 3,0 | 10/11/2026 |
| Barra de pinos fêmea (1 × 20, cortada em 15) | Corpo e pinos (mm) | 8,3 de altura × 2,34 de largura, 51,45 com 20 pinos; pinos de 0,64 (em cima) e 0,4 × 3,2 por baixo (desenho do fabricante) | 10/11/2026 |
| | Distância entre as duas fileiras de pinos (mm) | 24,5 por dentro e 25,5 a 26 por fora; cerca de 25,4 de centro a centro (10 furos, linhas 2 e 12) | 07/11/2026 |
| | Ordem dos pinos, com o USB para baixo (confirmar 3V3, GND, VIN e D21) | Confirmada pela foto: com o USB para cima, à esquerda 3V3, GND, D15, D2, D4, RX2, TX2, D5, D18, D19, D21, RX0, TX0, D22, D23; à direita VIN, GND, D13, D12, D14, D27, D26, D25, D33, D32, D35, D34, VN, VP, EN. Igual ao desenho | 07/11/2026 |
| TJA1050 | Comprimento × largura (mm) | 22 × 11 | 07/11/2026 |
| | Posição e ordem dos pinos | Barra de 4 pinos numa ponta (VCC, TX, RX, GND, passo de 2,54 mm); CANH e CANL na outra, alinhados com TX e RX, a cerca de 19,4 mm (fora da grade) | 07/11/2026 |
| | Resistência entre CANH e CANL (Ω). Se der cerca de 120 Ω, o resistor de terminação sai | Cerca de 50 kΩ (medição anterior, de memória): sem terminação ligada; o módulo fica como está | 07/11/2026 |
| RT8272 (HW-108) | Comprimento × largura (mm) | 21 × 21 | 07/11/2026 |
| | Posição das ilhas IN+, IN−, OUT+, OUT− | Com a bobina embaixo à direita: EN, IN−, IN+ na borda direita, de cima para baixo; OUT−, OUT+ embaixo, à esquerda. Quase 18 mm por fora entre os pinos das pontas, cerca de 17,8 mm de centro a centro (7 furos). Confirmar encaixando na placa | 07/11/2026 |
| Porta-fusível AS-06 (5 × 20 mm, com tampa) | Corpo e posição dos 2 pinos | Desenho do fabricante: tampa de 26 × 9,6 × 1,6 mm, corpo de 24,5 mm, 11,5 mm de corpo sobre pés de 1 mm (14,1 mm de altura com a tampa); 2 pinos chatos de 1,3 × 0,4 mm a 20,2 ± 0,3 mm, no meio da largura, saindo 3,1 mm abaixo dos pés. Corpo aberto em cima e nas laterais do meio, com piso de 3,8 mm e uma torre com presilha em cada ponta | 09/11/2026 |
| LSM6DS3 (módulo de 6 eixos, serve também para BMI160) | Comprimento × largura e ordem dos pinos | 13 × 18 mm; fileira de 7 pinos (VIN, 3V3, GND, SCL, SDA, CS, SA0) e de 5 (OCS, INT2, INT1, SCX, SDX), passo de 2,54 mm. Tem regulador (VIN aceita 5 V) | 09/11/2026 |
| GY-273 (magnetômetro, fotos do vendedor) | Comprimento × largura, pinos e chip | 13 × 18 mm; barra de 5 pinos numa ponta (VCC, GND, SCL, SDA, DRDY, passo de 2,54 mm) e dois furos de 3 mm na outra. Serigrafia HMC5883L, mas o chip vem marcado "DA 5883" (QMC5883L, endereço 0x0D). Regulador "662K" (aceita 5 V) e pull-ups de 4,7 kΩ ("472") no SDA e no SCL | 13/11/2026 |
| SN65HVD230 (módulo WCMCU-230, reserva) | Comprimento × largura e ordem dos pinos | 15,7 × 13,9 mm; barra de 6 pinos numa borda (passo de 2,54 mm): 3V3, GND, CTX, CRX, CANH, CANL. Chip VP230, R1 "103" (10 kΩ) e R2 "121" (120 Ω) | 09/11/2026 |
| | Resistência entre CANH e CANL (Ω). Se der cerca de 120 Ω, o R2 sai | 120 Ω: o R2 está ligado e sai | 10/11/2026 |
| Conector OBD2 macho (a caminho) | Pinos montados (precisa de 4, 5, 14 e 16) | | |
| Cabo Y OBD2 (a caminho) | Pinos ligados em cada ramo | | |

A distância entre a barra de 4 pinos e os pinos CANH/CANL do TJA1050 foi estimada pela foto (cerca de 19,4 mm). Como ela não cai na grade, o CANH e o CANL vão por fios até o conector de 2 vias da linha 24.
