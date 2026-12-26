#!/usr/bin/env python3
"""Gera a placa ilhada 5 x 7 cm (18 x 24 furos, tamanho padrão) da escuta CAN do Uno Vivace: ESP32 DevKit V1 + TJA1050 + RT8272.

Desenhos (SVG), na mesma pasta deste script:
- esquema.svg: ligação elétrica em blocos;
- etapa1.svg: o que fica embaixo do ESP32 (resistores, pontes e fios), vista de cima;
- etapa2.svg: placa montada, vista de cima;
- baixo.svg: lado da solda (espelhado);
- *-real.svg: as vistas da placa em tamanho real (1:1), para imprimir em 100%;
- modelo3d-dados.js e modelo3d.scad: modelo 3D (gerar_3d.py), para modelo3d.html e o OpenSCAD.

Só biblioteca padrão do Python 3:
    python3 veiculos/fiat-uno-vivace-2012/placa/gerar_placa.py

Gera as duas versões: a principal, com o TJA1050, e a alternativa com o SN65HVD230 (módulo WCMCU-230), com os
mesmos nomes de arquivo terminados em -sn65 (esquema-sn65.svg, etapa1-sn65.svg, modelo3d-sn65-dados.js...).
A versão sai da variável de ambiente PLACA_VARIANTE ('tja' ou 'sn65'); sem ela, o script gera as duas.

Medidas de 07/11/2026 (README.md). Confira o RT8272 e o TJA1050 encaixando pelos pinos antes de soldar.
O suporte do fusível (AS-06, 5 x 20 mm, com tampa) está com as medidas do desenho do fabricante: os 2 pinos chatos
caem na grade, mas os furos precisam ser alargados para 1,5 mm.
"""
import math
import os

OUT = os.path.dirname(os.path.abspath(__file__))
VARIANTE = os.environ.get('PLACA_VARIANTE', 'tja')
SUF = '' if VARIANTE == 'tja' else f'-{VARIANTE}'
P = 2.54
W, H = 50.0, 70.0
COLS, ROWS = 18, 24
MX = (W - (COLS - 1) * P) / 2
MY = (H - (ROWS - 1) * P) / 2

RED, BLK, YEL, BLU, ORG, GRN, PUR, CYA = '#d32f2f', '#263238', '#f9a825', '#1976d2', '#ef6c00', '#2e7d32', '#7b1fa2', '#00838f'
FONT = 'DejaVu Sans, Arial, sans-serif'


def hp(c, r):
    return (MX + (c - 1) * P, MY + (r - 1) * P)


# ---------------------------------------------------------------- Montagem (coluna, linha)
# ESP32 deitado: antena para a esquerda (fora da placa), USB para a direita. Barras fêmea nas linhas 2 e 12, colunas 2 a 16.
ESP_TOP = ['D23', 'D22', 'TX0', 'RX0', 'D21', 'D19', 'D18', 'D5', 'TX2', 'RX2', 'D4', 'D2', 'D15', 'GND', '3V3']
ESP_BOT = ['EN', 'VP', 'VN', 'D34', 'D35', 'D32', 'D33', 'D25', 'D26', 'D27', 'D14', 'D12', 'D13', 'GND', 'VIN']
ESP_L, ESP_W = 50.0, 28.0   # medidas do paquímetro; fileiras a 25,4 mm (10 furos)
ESP_USED = {'D21': YEL, '3V3': ORG, 'GND': BLK, 'VIN': RED, 'D25': CYA, 'D26': GRN}

# Resistores 1 kΩ (marrom, preto, vermelho)
RES = [
    ('R1', (7, 3), (11, 3), 'D21 → RX do TJA1050'),
    ('R2', (6, 4), (6, 8), 'D21 → R3 (divisor)'),
    ('R3', (7, 8), (11, 8), 'R2 → GND (divisor)'),
    ('R4', (16, 3), (16, 7), '3V3 → CANH'),
]
# Ilhas de ligação dos módulos e do cabo
# TJA1050: módulo de 22 x 11 mm. Barra de 4 pinos (VCC, TX, RX, GND) encaixada numa barra fêmea na coluna 11, linhas
# 19 a 22 (10/11/2026: módulos removíveis); o módulo fica deitado para a direita. CANH e CANL ficam na
# outra ponta, cerca de 19,4 mm adiante, fora da grade: dois fios curtos soldados por cima do módulo terminam num
# conector Dupont fêmea de 2 vias, encaixado numa barra macho de 2 pinos em (16,24) e (17,24), abaixo do módulo.
TJA_PINS = {'VCC': (11, 19), 'TX': (11, 20), 'RX': (11, 21), 'GND': (11, 22)}
TJA_CAN = {'CANH': (11 + 19.4 / P, 20), 'CANL': (11 + 19.4 / P, 21)}
CAN_HOLES = {'CANH': (16, 24), 'CANL': (17, 24)}
OBD_PADS = {'16': (11, 24), '4': (12, 24), '5': (13, 24), '14': (18, 24)}
# Cabo OBD2 macho com fios soltos ("pigtail", 16 fios): cores da tabela do vendedor. Confira com o multímetro
# (continuidade do pino até o fio) antes de soldar: as cores mudam de um fabricante para outro.
# (nome da cor, cor do fio, cor da listra ou None)
OBD_WIRE = {'16': ('vermelho', '#d32f2f', None), '4': ('laranja', '#ef6c00', None),
            '5': ('azul-claro', '#4fc3f7', None), '14': ('verde/branco', '#2e7d32', '#ffffff')}
# Pino 6 (CAN-H, verde) fica sem ligação: cortado e isolado com termorretrátil. Os outros 11 fios, cortados rente.
OBD_PIN6 = ('verde', '#43a047')
# Suporte de fusível 5 x 20 mm para placa, com tampa (AS-06), e fusível de vidro de 1,5 A.
# Desenho do fabricante: tampa de 26 x 9,6 mm (1,6 mm de espessura), corpo de 24,5 mm, 14,1 mm de altura sobre a placa
# (pés de 1 mm + 11,5 + tampa); 2 pinos chatos de 1,3 x 0,4 mm a 20,2 ± 0,3 mm, no meio da largura.
# 8 furos da grade dão 20,32 mm: os pinos caem nos furos (1,24) e (9,24), alargados para 1,5 mm.
# Deitado na linha 24, embaixo do RT8272; o fusível não tem lado, mas a entrada (12 V do OBD) fica à direita.
FUSE_MM = (26.0, 9.6)
FUSE_BODY = 24.5
FUSE_C = (5, 24)
FUSE_PINS = {'OUT': (1, 24), 'IN': (9, 24)}
FUSE_DRILL = 1.5

# Conector de 4 pinos para o cabo do sensor BMP180 (o sensor fica longe do calor da placa), acima do TJA1050.
# Ordem: SDA, SCL, GND, VCC. VCC vem do 5 V: use o GY-68, que tem regulador próprio (pinos VCC e 3.3V).
BMP_PINS = {'SDA': (12, 17), 'SCL': (13, 17), 'GND': (14, 17), 'VCC': (15, 17)}
BMP_COL = {'SDA': CYA, 'SCL': GRN, 'GND': BLK, 'VCC': RED}
# Conector de 4 pinos para o cabo do LSM6DS3 (acelerômetro e giroscópio), na linha 16, logo acima do do BMP180: mesmo
# barramento I2C (D25/D26) e os mesmos 5 V, por trilhas curtas até os pinos da linha 17. O módulo (13 x 18 mm, serve
# para LSM6DS3 ou BMI160) tem regulador: VIN no 5 V. Endereços sem conflito: BMP180 0x77, LSM6DS3 0x6A (SA0 no GND).
LSM_PINS = {'SDA': (12, 16), 'SCL': (13, 16), 'GND': (14, 16), 'VCC': (15, 16)}
# Conector de 4 pinos para o cabo do magnetômetro GY-273 (bússola), na linha 15, logo acima do do LSM6DS3: o mesmo I2C
# e os mesmos 5 V, por trilhas curtas até a linha 16 (o GND da coluna 14 passa pelos três). A placa (13 x 18 mm, vem
# serigrafada HMC5883L, mas o chip costuma ser o QMC5883L) tem regulador: VCC no 5 V. Endereço 0x0D (ou 0x1E/0x2C).
MAG_PINS = {'SDA': (12, 15), 'SCL': (13, 15), 'GND': (14, 15), 'VCC': (15, 15)}

# Trilhas de solda (lado de baixo): fio estanhado passando pelos furos, sempre em linha reta
TRACKS = [
    ('D21', YEL, [(6, 2), (6, 3), (7, 3)]),
    ('D21', YEL, [(6, 3), (6, 4)]),
    ('Divisor', YEL, [(6, 8), (7, 8)]),
    ('GND', BLK, [(11, 8), (15, 8), (15, 13), (9, 13), (9, 22), (12, 22), (12, 24), (13, 24)]),
    ('GND → IN−', BLK, [(8, 15), (9, 15)]),
    ('3V3', ORG, [(16, 2), (16, 3)]),
    ('5 V', RED, [(16, 12), (16, 18), (10, 18), (10, 17)]),
    ('5 V do TJA1050', RED, [(11, 18), (11, 20)]),
    ('RX', YEL, [(11, 21), (17, 21), (17, 17)]),
    ('12 V do OBD → fusível', RED, [(11, 24), (9, 24)]),
    ('12 V com fusível', PUR, [(1, 24), (1, 23), (8, 23), (8, 16)]),
    ('OUT+ → J3', RED, [(1, 21), (2, 21), (2, 13)]),
    ('CANH', BLU, [(18, 17), (18, 23), (16, 23), (16, 24)]),
    ('CAN-L', BLU, [(17, 24), (18, 24)]),
    ('GND do BMP180', BLK, [(14, 13), (14, 17)]),
    ('5 V do BMP180', RED, [(15, 17), (16, 17)]),
    # J1 e J2 por baixo (29/11/2026): antes eram fios isolados por cima, apertados embaixo do ESP32.
    # O RX sai do R1 (11,3), desce uma linha e corre pela linha 4 e pela coluna 17 até o RX que vem do TJA1050; o CANH
    # desce pela coluna 18 desde a linha 7. O R4 (16,7) chega ao (18,7) pelo fio isolado F3, por cima da trilha do RX.
    ('RX (J1 por baixo)', YEL, [(11, 3), (11, 4), (17, 4), (17, 17)]),
    ('CANH (J2 por baixo)', BLU, [(18, 7), (18, 17)]),
]
# Fios isolados por baixo, soldados nos pinos: o I2C do BMP180 cruza a trilha de GND da linha 13 sem encostar.
# Pontos em meio furo (x.5) passam entre as ilhas.
BOTTOM_WIRES = [
    ('F1', CYA, [(9, 12), (9.5, 12.5), (9.5, 13.5), (11.5, 13.5), (11.5, 16.5), (12, 17)], 'SDA: D25 → conector do BMP180'),
    ('F2', GRN, [(10, 12), (10.5, 12.5), (12.5, 12.5), (12.5, 16.5), (13, 17)], 'SCL: D26 → conector do BMP180'),
]
# R4 → coluna 18 do CANH, por cima da trilha da coluna 17 (RX na versão TJA1050, 3V3 na SN65HVD230)
BOTTOM_WIRES.append(('F3', BLU, [(16, 7), (16.5, 6.5), (17.5, 6.5), (18, 7)], 'CANH: R4 → coluna 18, por cima da trilha da coluna 17'))
# Fios isolados por cima da placa (J1 e J2 passam embaixo do ESP32)
# Fio estanhado curto, lado de baixo, até um ponto fora da grade (nenhum hoje: os pinos do AS-06 caem na grade)
LINKS = []
JUMPERS = [
    ('J3', RED, [(2, 13), (9, 13), (9, 17), (10, 17)], 'OUT+ do RT8272 → 5 V'),
]
TJA_MM = (22.0, 11.0)

# ---------------------------------------------------------------- Versão alternativa: SN65HVD230 (WCMCU-230)
# Módulo de 15,7 x 13,9 mm, em 3,3 V: dispensa o divisor do RX (R1, R2, R3 e o J1 de antes). Barra de 6 pinos na linha 23,
# colunas 13 a 18 (3V3, GND, CTX, CRX, CANH, CANL), com o módulo deitado para cima, entre o BMP180 e o cabo OBD.
# CTX preso no 3V3 (trava física: nunca transmite), CRX direto no D21 pelo J1, CANH em 3,3 V pelo R4, CANL no pino 14.
# O R2 do módulo ("121", 120 ohms) fica ligado entre CANH e CANL: medido 120 ohms em 10/11/2026, ele sai (desenhado sem ele).
SN_MM = (15.7, 13.9)
SN_PINS = {}
TRANS_NOME = 'TJA1050'
if VARIANTE == 'sn65':
    TRANS_NOME = 'SN65HVD230'
    SN_PINS = {'3V3': (13, 23), 'GND': (14, 23), 'CTX': (15, 23), 'CRX': (16, 23), 'CANH': (17, 23), 'CANL': (18, 23)}
    TJA_PINS, TJA_CAN, CAN_HOLES = {}, {}, {}
    RES = [('R4', (16, 3), (16, 7), '3V3 → CANH')]
    TRACKS = [
        ('D21 → J1', YEL, [(6, 2), (6, 3), (7, 3)]),
        ('GND', BLK, [(15, 12), (15, 13), (9, 13), (9, 22), (12, 22), (12, 24), (14, 24), (14, 23)]),
        ('GND → IN−', BLK, [(8, 15), (9, 15)]),
        ('3V3', ORG, [(17, 2), (16, 2), (16, 3)]),
        ('3V3 → SN65HVD230', ORG, [(17, 2), (17, 20), (13, 20), (13, 23)]),
        ('CTX preso no 3V3', ORG, [(15, 20), (15, 23)]),
        ('5 V', RED, [(16, 12), (16, 18), (10, 18), (10, 17)]),
        ('12 V do OBD → fusível', RED, [(11, 24), (9, 24)]),
        ('12 V com fusível', PUR, [(1, 24), (1, 23), (8, 23), (8, 16)]),
        ('OUT+ → J3', RED, [(1, 21), (2, 21), (2, 13)]),
        ('CRX (fim do J1)', YEL, [(16, 22), (16, 23)]),
        ('CANH', BLU, [(18, 17), (18, 22), (17, 22), (17, 23)]),
        ('CANH (J2 por baixo)', BLU, [(18, 7), (18, 17)]),
        ('CAN-L', BLU, [(18, 23), (18, 24)]),
        ('GND do BMP180', BLK, [(14, 13), (14, 17)]),
        ('5 V do BMP180', RED, [(15, 17), (16, 17)]),
    ]
    # J1 e J2 por baixo (29/11/2026): o J2 vira o F3 + a trilha da coluna 18, como na versão TJA1050; o J1 (D21 → CRX)
    # não tem caminho só de fio estanhado (o CRX fica cercado pelo 3V3 da linha 20 e da coluna 17, pelo CTX e pelo
    # CANH) e vira o fio isolado F4, por baixo, correndo entre as ilhas.
    JUMPERS = [
        ('J3', RED, [(2, 13), (9, 13), (9, 17), (10, 17)], 'OUT+ do RT8272 → 5 V'),
    ]
    BOTTOM_WIRES.append(('F4', YEL, [(7, 3), (7.5, 3.5), (16.5, 3.5), (16.5, 21.5), (16, 22)],
                         'D21 → CRX do SN65HVD230 (fio direto, sem divisor), entre as colunas 16 e 17'))
TRANS_PINS = SN_PINS or TJA_PINS
# TVS (01/12/2026): P6KE18A (600 W de pico, unidirecional) entre o 12 V com fusível e o GND. Grampeia os
# picos da rede do carro (≤ 25,2 V, abaixo dos 26 V máximos do RT8272) e não conduz com o carro ligado (começa em 17,1 V;
# o alternador dá 14,4 V). Num pico grande ou ligado ao contrário, ele conduz e queima o fusível: a placa fica protegida.
# Montado em pé (DO-15, pernas a 2,54 mm), nas duas versões: corpo sobre o anodo (10,20), que vai ao GND da coluna 9
# pela linha 20; o catodo (a faixa, em cima) desce no (10,19) e recebe o 12 V da coluna 8 pelo fio isolado F5, por baixo,
# passando sobre a trilha de GND da coluna 9. O corpo fica entre o RT8272 e o TJA1050 (ou o SN65HVD230), por baixo da
# borda das placas deles (a 10,8 mm da placa; o TVS em pé tem cerca de 10 mm).
# (nome, catodo, anodo, descrição)
TVS = [('D1', (10, 19), (10, 20), 'TVS P6KE18A: 12 V com fusível (catodo, a faixa) → GND (anodo); protege de picos e, num pico grande, queima o fusível')]
TVS_MODELO = 'P6KE18A'
TRACKS += [('GND do D1 (TVS)', BLK, [(9, 20), (10, 20)])]
BOTTOM_WIRES.append(('F5', PUR, [(8, 19), (8.5, 18.5), (9.5, 18.5), (10, 19)],
                     '12 V com fusível: coluna 8 → catodo do D1 (TVS), por cima da trilha de GND da coluna 9'))
TRACKS += [   # conectores do LSM6DS3 e do GY-273 ligados ao do BMP180 (o GND da coluna 14 já passa pelos três)
    ('SDA do LSM6DS3', CYA, [(12, 16), (12, 17)]),
    ('SCL do LSM6DS3', GRN, [(13, 16), (13, 17)]),
    ('5 V do LSM6DS3', RED, [(15, 16), (15, 17)]),
    ('SDA do GY-273', CYA, [(12, 15), (12, 16)]),
    ('SCL do GY-273', GRN, [(13, 15), (13, 16)]),
    ('5 V do GY-273', RED, [(15, 15), (15, 16)]),
]
# LED tricolor (opcional, firmware 1.4): conector de 5 pinos macho na linha 1, colunas 8 a 12, logo acima dos pinos do
# ESP32: comum no D18 (o firmware põe 3,3 V ou 0 V, conforme o LED seja anodo ou catodo comum), vermelho no TX2
# (GPIO17), verde no RX2 (GPIO16) e azul no D4. O pino da coluna 9 (acima do D5) fica sem ligação. Os resistores
# (220 a 330 Ω) vão soldados nas pernas do LED.
LED_PINS = {'COM': (8, 1), 'R': (10, 1), 'G': (11, 1), 'B': (12, 1)}
LED_HEADER = [(c, 1) for c in range(8, 13)]
LED_COL = {'COM': '#616161', 'R': '#e53935', 'G': '#43a047', 'B': '#1e88e5'}
LED_ESP = {'COM': 'D18', 'R': 'TX2', 'G': 'RX2', 'B': 'D4'}
TRACKS += [(f'LED {n} ({LED_ESP[n]})', LED_COL[n], [(c, r), (c, r + 1)]) for n, (c, r) in LED_PINS.items()]
ESP_USED.update({LED_ESP[n]: LED_COL[n] for n in LED_PINS})
# Divisor da tensão da bateria (firmware 1.6): mede a bateria pelo ESP32, mesmo com a rede do carro dormindo.
# 12 V com fusível → R5 (100 kΩ) → junção → R6 (20 kΩ) → GND; a junção vai ao D34 (entrada só de leitura, ADC1: funciona
# com o Bluetooth ligado). 12 V viram 2,00 V no pino; o limite de leitura (3,1 V) corresponde a 18,6 V. C1 (100 nF, "104")
# da junção ao GND filtra o ruído. Tudo embaixo do RT8272, que fica encaixado nas barras fêmea por cima.
# Consumo do divisor: 12,6 V ÷ 120 kΩ ≈ 0,1 mA, desprezível mesmo com o carro parado.
BAT = '#8d6e63'
RES += [
    ('R5', (4, 22), (4, 18), '12 V com fusível → junção do D34 (divisor da bateria)'),
    ('R6', (5, 18), (9, 18), 'junção do D34 → GND (divisor da bateria)'),
]
RES_VALOR = {   # valor e faixas de cada resistor; os outros são de 1 kΩ (marrom, preto, vermelho, ouro)
    'R5': ('100 kΩ', ['#6d4c41', '#212121', '#f9a825', '#c9a227']),   # marrom, preto, amarelo, ouro
    'R6': ('20 kΩ', ['#d32f2f', '#212121', '#ef6c00', '#c9a227']),    # vermelho, preto, laranja, ouro
    'R7': ('10 kΩ', ['#6d4c41', '#212121', '#ef6c00', '#c9a227']),    # marrom, preto, laranja, ouro
}
LABEL_RIGHT = {'R5', 'R7'}   # nome à direita (à esquerda ficam o OUT− do RT8272 e a trilha de 5 V da coluna 2)
R_1K = ('1 kΩ', ['#6d4c41', '#212121', '#d32f2f', '#c9a227'])
# Capacitor cerâmico de 100 nF ("104"), pernas a 5,08 mm (2 furos)
CAPS = [('C1', (5, 19), (7, 19), '100 nF: junção do D34 → GND (filtro do divisor)')]
TRACKS += [
    ('Bateria: 12 V → R5', PUR, [(4, 23), (4, 22)]),
    ('Bateria: junção (R5, R6, C1, R7)', BAT, [(3, 18), (4, 18), (5, 18)]),
    ('Bateria: junção (R5, R6, C1, R7)', BAT, [(5, 18), (5, 19)]),
    ('Bateria: R7 → D34', BAT, [(5, 12), (5, 14), (3, 14)]),
    ('Bateria: D2 → D34', BAT, [(4, 11), (5, 11), (5, 12)]),
    # Sobe pela coluna 7 até o IN− do RT8272 (GND): pela linha 19 ele cruzava o 12 V com fusível da coluna 8 no furo
    # (8,19), um curto do 12 V no GND (achado pelo modelo do KiCad em 29/11/2026)
    ('GND do C1', BLK, [(7, 19), (7, 15), (8, 15)]),
]
ESP_USED['D34'] = BAT
# Proteção do D34 (08/12/2026): num pico, com o D1 (TVS) grampeando em até 25,2 V, a junção do divisor chega a 4,2 V,
# acima dos 3,3 V do pino. O R7 (10 kΩ, em série entre a junção e o D34) limita a corrente e o D2 (1N4007, anodo no
# D34, catodo no 3V3) grampeia o pino no 3V3. O C1 continua na junção, antes do R7. Peças do estoque.
# R7 deitado na coluna 3, embaixo do RT8272: (3,18) na junção, pela linha 18 até o R5 (4,18); (3,14) pela linha 14 até
# o resto da trilha da coluna 5, que sobe até o D34 (5,12). Na placa já soldada, a trilha da coluna 5 é cortada entre
# (5,14) e (5,18) (README, "Retrofit da proteção do D34").
# D2 deitado na coluna 4, embaixo do ESP32: anodo em (4,11), ligado ao D34 por (5,11); catodo (a faixa) em (4,7), que
# recebe o 3V3 pelo fio isolado F6, por baixo, até a perna do R4 (16,3), passando sobre a trilha do RX da linha 4 (na
# versão SN65HVD230, sobre o F4, até a trilha de 3V3 da coluna 17).
RES += [('R7', (3, 18), (3, 14), 'junção do divisor → D34 (limita a corrente num pico)')]
# (nome, catodo, anodo, descrição)
DIODOS = [('D2', (4, 7), (4, 11), '1N4007: grampo do D34 no 3V3 (catodo, a faixa, no 3V3; anodo no D34)')]
DIODO_MODELO = '1N4007'
if VARIANTE == 'sn65':
    BOTTOM_WIRES.append(('F6', ORG, [(4, 7), (4.5, 7.5), (17.5, 7.5), (17, 8)],
                         '3V3 → catodo do D2: da coluna 17 (3V3), por cima do F4, entre as linhas 7 e 8'))
else:
    BOTTOM_WIRES.append(('F6', ORG, [(4, 7), (4.5, 6.5), (15.5, 6.5), (15.5, 3.5), (16, 3)],
                         '3V3 → catodo do D2: da perna do R4 (16,3), por cima da trilha do RX da linha 4'))
# Termômetros DS18B20 (opcional, 26/12/2026): temperatura de dentro e de fora do carro. Duas pontas inox à prova d'água
# (6 x 50 mm, cabo de 1 m com 3 fios: vermelho no VCC, preto no GND, amarelo nos dados), em paralelo no mesmo barramento
# 1-Wire. Conector de 3 pinos macho na linha 1, colunas 14 a 16, logo acima do D15, do GND e do 3V3 do ESP32 (trilha
# de um furo cada), à direita do conector do LED. O D15 é pino de partida, mas precisa estar alto ao ligar: o R8 (4,7 kΩ,
# dos dados ao 3V3) já o mantém alto e não atrapalha a gravação pelo cabo. O R8 fica deitado na linha 3, embaixo do
# ESP32 (como o R1), com as pernas a 3 furos (7,62 mm): (12,3) recebe o D15 pela trilha (14,2) → (14,3) → (12,3), e
# (15,3) vai ao 3V3 pela trilha (15,3) → (16,3), a perna do R4. As trilhas ficam acima da do RX da linha 4 (na versão
# SN65HVD230, acima do F4, que corre entre as linhas 3 e 4).
DS_PINS = {'DADOS': (14, 1), 'GND': (15, 1), '3V3': (16, 1)}
DS_COL = {'DADOS': YEL, 'GND': BLK, '3V3': ORG}
DS_ESP = {'DADOS': 'D15', 'GND': 'GND', '3V3': '3V3'}
DS_FIO = {'DADOS': 'amarelo', 'GND': 'preto', '3V3': 'vermelho'}   # cor do fio na ponta do DS18B20
DS_MODELO = 'DS18B20'
RES += [('R8', (12, 3), (15, 3), 'dados dos DS18B20 (D15) → 3V3 (resistor de pull-up do 1-Wire)')]
RES_VALOR['R8'] = ('4,7 kΩ', ['#f9a825', '#7b1fa2', '#d32f2f', '#c9a227'])   # amarelo, violeta, vermelho, ouro
TRACKS += [(f'DS18B20 {n} ({DS_ESP[n]})', DS_COL[n], [(c, r), (c, r + 1)]) for n, (c, r) in DS_PINS.items()]
TRACKS += [
    ('DS18B20: D15 → R8', YEL, [(14, 2), (14, 3), (12, 3)]),
    ('DS18B20: R8 → 3V3 (perna do R4)', ORG, [(15, 3), (16, 3)]),
]
ESP_USED['D15'] = YEL
TRANS_COL = {'VCC': RED, 'TX': RED, 'RX': YEL, 'GND': BLK, '3V3': ORG, 'CTX': ORG, 'CRX': YEL, 'CANH': BLU, 'CANL': BLU}
# RT8272 (HW-108): 21 x 21 mm, fileiras a cerca de 17,8 mm (7 furos), medido em 07/11/2026.
# Soldado na placa por barra de pinos, com a bobina embaixo à direita: EN, IN-, IN+ na coluna 8 (linhas 14 a 16);
# OUT-, OUT+ na coluna 1 (linhas 20 e 21). Uma linha acima do desenho de 07/11, para caber o suporte do fusível. IN- e OUT- são o mesmo GND dentro do módulo; o EN fica sem ligação.
BUCK_MM = 21.0
BUCK_PINS = {'EN': (8, 14), 'IN-': (8, 15), 'IN+': (8, 16), 'OUT-': (1, 20), 'OUT+': (1, 21)}
BUCK_COL = {'EN': '#9e9e9e', 'IN-': BLK, 'IN+': PUR, 'OUT-': BLK, 'OUT+': RED}

# Pontos de teste (16/11/2026): laços de metal soldados num furo, para encostar a ponta do multímetro
# (ou prender a garra jacaré) sem procurar perna de componente. Tipo Keystone 5000 (vermelho) e 5001 (preto), furo de
# 1 mm; ou uma sobra de perna de resistor dobrada em laço. Ficam onde nada passa por cima (ESP32, módulos, fusível e os
# fios J1 a J3) e são os mesmos nas duas versões. O D34 e o 3V3 ficam embaixo do ESP32: mede-se na solda do próprio pino,
# na face de cima da placa do ESP32. Medições e valores esperados: README.md, seção "Pontos de teste".
# (nome, rótulo, furo, cor, o que mede)
TEST_POINTS = [
    ('TP1', '12 V', (11, 23), PUR, '12 V depois do fusível: o que entra no RT8272 e no topo do divisor (R5)'),
    ('TP2', '5 V', (16, 14), RED, '5 V da saída do RT8272 (VIN do ESP32 e os sensores)'),
    ('TP3', 'GND', (12, 13), BLK, 'GND, perto do ESP32 e dos conectores dos sensores'),
    ('TP4', 'GND', (10, 21), BLK, 'GND, perto do TP1 e do fusível'),
]
TRACKS += [
    ('TP1: 12 V com fusível', PUR, [(8, 23), (11, 23)]),
    ('TP4: GND', BLK, [(9, 21), (10, 21)]),
]


def expand(pts):
    """Furos por onde passa uma trilha reta entre pontos (coluna, linha)."""
    out = []
    for (c1, r1), (c2, r2) in zip(pts, pts[1:]):
        if c1 == c2:
            step = 1 if r2 >= r1 else -1
            out += [(c1, r) for r in range(int(r1), int(r2) + step, step)]
        else:
            step = 1 if c2 >= c1 else -1
            out += [(c, r1) for c in range(int(c1), int(c2) + step, step)]
    return out


# ---------------------------------------------------------------- Desenho
class Svg:
    def __init__(self, w, h, scale, pad=6.0):
        self.w, self.h, self.scale, self.pad = w, h, scale, pad
        self.o = []

    def add(self, s):
        self.o.append(s)

    def text(self, x, y, t, size=1.3, color=BLK, anchor='middle', weight='normal', rotate=None, bg=False):
        tr = f' transform="rotate({rotate} {x:.2f} {y:.2f})"' if rotate else ''
        if bg:
            wbox = len(t) * size * 0.62 + 0.8
            self.add(f'<rect x="{x - wbox / 2 if anchor == "middle" else (x - 0.4 if anchor == "start" else x - wbox + 0.4):.2f}" y="{y - size * 0.85:.2f}" width="{wbox:.2f}" height="{size * 1.15:.2f}" rx="0.35" fill="#fff" opacity=".9"{tr}/>')
        self.add(f'<text x="{x:.2f}" y="{y:.2f}" font-size="{size}" fill="{color}" text-anchor="{anchor}" font-weight="{weight}" font-family="{FONT}"{tr}>{t}</text>')

    def svg(self):
        p = self.pad
        return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{(self.w + 2 * p) * self.scale:.1f}mm" height="{(self.h + 2 * p) * self.scale:.1f}mm" '
                f'viewBox="{-p} {-p} {self.w + 2 * p} {self.h + 2 * p}">\n' + '\n'.join(self.o) + '\n</svg>\n')


# Numeração impressa na placa comprada (5 x 7 cm, 18 x 24, foto de 22/11/2026): colunas com letras B a Q e as
# duas das pontas sem letra; linhas de 24 (em cima, do lado das letras) a 01 (embaixo, do lado do "5CM*7CM"). Na
# orientação dos desenhos (cabo OBD embaixo), as colunas batem e as linhas se invertem: linha r do desenho = 25 - r
# impressa. Os desenhos mostram as duas numerações; a impressa em azul.
SILK = '#1565c0'


def silk_col(c):
    """Letra impressa da coluna c (1 a 18); as das pontas não têm letra."""
    return chr(ord('A') + c - 1) if 2 <= c <= COLS - 1 else ''


def silk_row(r):
    """Número impresso da linha r do desenho."""
    return ROWS + 1 - r


def board(s, mirror=False, labels=True):
    X = (lambda x: W - x) if mirror else (lambda x: x)
    s.add(f'<rect x="0" y="0" width="{W}" height="{H}" rx="1.5" fill="#efe3c2" stroke="#8d6e63" stroke-width="0.35"/>')
    for c in range(1, COLS + 1):
        for r in range(1, ROWS + 1):
            x, y = hp(c, r)
            s.add(f'<circle cx="{X(x):.2f}" cy="{y:.2f}" r="0.88" fill="#d4a24c"/><circle cx="{X(x):.2f}" cy="{y:.2f}" r="0.4" fill="#4e3b22"/>')
    if labels:
        for c in range(1, COLS + 1):
            x, _ = hp(c, 1)
            s.text(X(x), -1.0, str(c), 1.3, '#6d4c41')
            if silk_col(c):
                s.text(X(x), -2.8, silk_col(c), 1.3, SILK, weight='bold')
        for r in range(1, ROWS + 1):
            _, y = hp(1, r)
            # a nossa numeração à esquerda e a impressa à direita, nas duas vistas (no cobre ela fica à direita)
            s.text(-1.8, y + 0.45, str(r), 1.3, '#6d4c41')
            s.text(W + 1.9, y + 0.45, f'{silk_row(r):02d}', 1.2, SILK, weight='bold')
    return X


def resistor(s, a, b, name, show_label=True):
    (x1, y1), (x2, y2) = hp(*a), hp(*b)
    s.add(f'<line x1="{x1:.2f}" y1="{y1:.2f}" x2="{x2:.2f}" y2="{y2:.2f}" stroke="#9e9e9e" stroke-width="0.5" stroke-linecap="round"/>')
    mx, my = (x1 + x2) / 2, (y1 + y2) / 2
    horiz = abs(y1 - y2) < 0.01
    L, D = 6.2, 2.3
    w, h = (L, D) if horiz else (D, L)
    s.add(f'<rect x="{mx - w / 2:.2f}" y="{my - h / 2:.2f}" width="{w}" height="{h}" rx="1.0" fill="#e8d3a9" stroke="#8d6e63" stroke-width="0.2"/>')
    for i, col in enumerate(RES_VALOR.get(name, R_1K)[1]):
        off = -1.9 + i * 1.1 + (0.6 if i == 3 else 0)
        if horiz:
            s.add(f'<rect x="{mx + off - 0.3:.2f}" y="{my - h / 2:.2f}" width="0.6" height="{h}" fill="{col}"/>')
        else:
            s.add(f'<rect x="{mx - w / 2:.2f}" y="{my + off - 0.3:.2f}" width="{w}" height="0.6" fill="{col}"/>')
    if show_label:
        if horiz:
            s.text(mx, my - 1.7, name, 1.4, '#3e2723', weight='bold', bg=True)
        elif name in LABEL_RIGHT:
            s.text(mx + 2.2, my + 0.5, name, 1.4, '#3e2723', anchor='start', weight='bold', bg=True)
        else:
            s.text(mx - 2.2, my + 0.5, name, 1.4, '#3e2723', anchor='end', weight='bold', bg=True)


def capacitor(s, a, b, name, show_label=True):
    """Cerâmico de disco (laranja, "104") em pé, pernas nos furos a e b."""
    (x1, y1), (x2, y2) = hp(*a), hp(*b)
    s.add(f'<line x1="{x1:.2f}" y1="{y1:.2f}" x2="{x2:.2f}" y2="{y2:.2f}" stroke="#9e9e9e" stroke-width="0.5" stroke-linecap="round"/>')
    mx, my = (x1 + x2) / 2, (y1 + y2) / 2
    s.add(f'<ellipse cx="{mx:.2f}" cy="{my:.2f}" rx="2.4" ry="1.1" fill="#ef8f2f" stroke="#a0522d" stroke-width="0.2"/>')
    s.text(mx, my + 0.4, '104', 0.9, '#3e2723', weight='bold')
    if show_label:
        s.text(mx, my + 2.6, name, 1.4, '#3e2723', weight='bold', bg=True)


def tvs(s, k, a, name, show_label=True):
    """TVS em pé (DO-15) visto de cima: o corpo preto sobre o anodo, com a faixa prateada do catodo em cima, e a perna do
    catodo dobrada por cima do corpo até o outro furo."""
    (xk, yk), (xa, ya) = hp(*k), hp(*a)
    s.add(f'<path d="M{xk:.2f},{yk:.2f} L{xa:.2f},{ya:.2f}" stroke="#9e9e9e" stroke-width="0.5" stroke-linecap="round"/>')
    s.add(f'<circle cx="{xa:.2f}" cy="{ya:.2f}" r="1.8" fill="#212121" stroke="#000" stroke-width="0.2"/>')
    s.add(f'<circle cx="{xa:.2f}" cy="{ya:.2f}" r="1.35" fill="none" stroke="#cfd8dc" stroke-width="0.5"/>')
    s.add(f'<path d="M{xk:.2f},{yk:.2f} L{xa:.2f},{ya:.2f}" stroke="#bdbdbd" stroke-width="0.45" stroke-linecap="round"/>')
    if show_label:
        s.text(xa - 2.4, ya + 0.5, name, 1.3, '#212121', anchor='end', weight='bold', bg=True)


def diode(s, k, a, name, show_label=True):
    """Diodo deitado (DO-41, 1N4007) visto de cima: corpo preto com a faixa prateada do lado do catodo."""
    (xk, yk), (xa, ya) = hp(*k), hp(*a)
    s.add(f'<line x1="{xk:.2f}" y1="{yk:.2f}" x2="{xa:.2f}" y2="{ya:.2f}" stroke="#9e9e9e" stroke-width="0.5" stroke-linecap="round"/>')
    mx, my = (xk + xa) / 2, (yk + ya) / 2
    L = math.hypot(xa - xk, ya - yk)
    ux, uy = (xa - xk) / L, (ya - yk) / L
    bl, bd = 5.2, 2.7
    horiz = abs(uy) < 0.01
    w, h = (bl, bd) if horiz else (bd, bl)
    s.add(f'<rect x="{mx - w / 2:.2f}" y="{my - h / 2:.2f}" width="{w}" height="{h}" rx="0.6" fill="#212121" stroke="#000" stroke-width="0.2"/>')
    fx, fy = mx - ux * (bl / 2 - 1.0), my - uy * (bl / 2 - 1.0)   # faixa do catodo
    fw, fh = (0.7, bd) if horiz else (bd, 0.7)
    s.add(f'<rect x="{fx - fw / 2:.2f}" y="{fy - fh / 2:.2f}" width="{fw}" height="{fh}" fill="#cfd8dc"/>')
    if show_label:
        s.text(mx - 2.0, my + 0.5, name, 1.4, '#212121', anchor='end', weight='bold', bg=True)


def pad_mark(s, c, r, color, label=None, where='below', X=lambda x: x, size=1.15):
    x, y = hp(c, r)
    s.add(f'<circle cx="{X(x):.2f}" cy="{y:.2f}" r="1.15" fill="none" stroke="{color}" stroke-width="0.4"/>')
    if label:
        dy = {'below': 2.4, 'above': -1.6}[where]
        s.text(X(x), y + dy, label, size, color, weight='bold', bg=True)


TP_ROTULO_ESQ = {'TP4'}


def test_points(s, labels=True):
    """Pontos de teste vistos de cima: laço de metal com a capa na cor do sinal e o nome."""
    for name, rot, (c, r), col, _ in TEST_POINTS:
        x, y = hp(c, r)
        s.add(f'<circle cx="{x:.2f}" cy="{y:.2f}" r="1.0" fill="{col}" stroke="#fff" stroke-width="0.2"/><circle cx="{x:.2f}" cy="{y:.2f}" r="0.55" fill="none" stroke="#cfd8dc" stroke-width="0.35"/>')
        if labels and name in TP_ROTULO_ESQ:   # acima dele fica o corpo do D1 (TVS)
            s.text(x - 1.4, y + 0.3, f'{name} {rot}', 0.85, col, anchor='end', weight='bold', bg=True)
        elif labels:
            s.text(x, y - 1.6, f'{name} {rot}', 0.85, col, weight='bold', bg=True)


def track(s, pts, color, X, width=1.0, opacity=1.0):
    d = ' '.join(f'{"M" if i == 0 else "L"}{X(hp(c, r)[0]):.2f},{hp(c, r)[1]:.2f}' for i, (c, r) in enumerate(pts))
    s.add(f'<path d="{d}" fill="none" stroke="#b0b7bd" stroke-width="{width + 0.5}" stroke-linecap="round" stroke-linejoin="round" opacity="{opacity}"/>')
    s.add(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{width}" stroke-linecap="round" stroke-linejoin="round" opacity="{opacity}"/>')


def jumper(s, pts, color, name, X=lambda x: x):
    def xy(c, r):
        return X(hp(c, 1)[0] + 0 if True else 0) if False else (X(MX + (c - 1) * P), MY + (r - 1) * P)
    d = ' '.join(f'{"M" if i == 0 else "L"}{xy(c, r)[0]:.2f},{xy(c, r)[1]:.2f}' for i, (c, r) in enumerate(pts))
    s.add(f'<path d="{d}" fill="none" stroke="#37474f" stroke-width="1.05" stroke-linecap="round" stroke-linejoin="round"/>')
    s.add(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="0.7" stroke-linecap="round" stroke-linejoin="round"/>')
    for c, r in (pts[0], pts[-1]):
        x, y = xy(c, r)
        s.add(f'<circle cx="{x:.2f}" cy="{y:.2f}" r="0.55" fill="#cfd8dc" stroke="#37474f" stroke-width="0.2"/>')
    # nome no meio do trecho mais longo
    segs = list(zip(pts, pts[1:]))
    (a, b) = max(segs, key=lambda ab: abs(ab[0][0] - ab[1][0]) + abs(ab[0][1] - ab[1][1]))
    (x1, y1), (x2, y2) = xy(*a), xy(*b)
    s.text((x1 + x2) / 2, (y1 + y2) / 2 + 0.5, name, 1.3, '#fff', weight='bold')
    s.add(f'<rect x="{(x1 + x2) / 2 - 1.6:.2f}" y="{(y1 + y2) / 2 - 0.75:.2f}" width="3.2" height="1.6" rx="0.5" fill="{color}" stroke="#37474f" stroke-width="0.15"/>')
    s.text((x1 + x2) / 2, (y1 + y2) / 2 + 0.48, name, 1.2, '#fff' if color != YEL else '#3e2723', weight='bold')


def esp32_art(s, ghost=False):
    # placa de 50 x 28 mm (paquímetro, 07/11/2026), barras de 15 pinos centradas
    cx = (hp(2, 2)[0] + hp(16, 2)[0]) / 2
    x0 = cx - ESP_L / 2
    cy = (hp(2, 2)[1] + hp(2, 12)[1]) / 2
    y0 = cy - ESP_W / 2
    op = '0.35' if ghost else '1'
    s.add(f'<g opacity="{op}">')
    s.add(f'<rect x="{x0:.2f}" y="{y0:.2f}" width="{ESP_L}" height="{ESP_W}" rx="1.2" fill="#1a237e" stroke="#0d1442" stroke-width="0.3"/>')
    # módulo ESP-WROOM-32 com antena (à esquerda)
    s.add(f'<rect x="{x0 + 1.0:.2f}" y="{cy - 9:.2f}" width="25.5" height="18" rx="0.6" fill="#263238"/>')
    s.add(f'<rect x="{x0 + 7.5:.2f}" y="{cy - 8:.2f}" width="18" height="16" rx="0.5" fill="#b0bec5" stroke="#78909c" stroke-width="0.2"/>')
    s.text(x0 + 16.5, cy + 0.5, 'ESP32-WROOM-32', 1.5, '#37474f', weight='bold')
    zig = ' '.join(f'{"M" if i == 0 else "L"}{x0 + 2 + (i % 2) * 3.5:.2f},{cy - 7 + i * 1.4:.2f}' for i in range(11))
    s.add(f'<path d="{zig}" fill="none" stroke="#c9a227" stroke-width="0.45"/>')
    s.text(x0 + 3.8, cy + 8.0, 'antena', 1.1, '#c9a227')
    # USB à direita, botões
    s.add(f'<rect x="{x0 + 44.5:.2f}" y="{cy - 3.8:.2f}" width="6.5" height="7.6" rx="0.6" fill="#cfd8dc" stroke="#90a4ae" stroke-width="0.25"/>')
    s.text(x0 + 47.7, cy + 5.6, 'USB', 1.2, '#eceff1')
    for by, nm in ((cy - 9.5, 'BOOT'), (cy + 8.2, 'EN')):
        s.add(f'<rect x="{x0 + 40:.2f}" y="{by:.2f}" width="3.4" height="2.4" rx="0.3" fill="#eeeeee"/><circle cx="{x0 + 41.7:.2f}" cy="{by + 1.2:.2f}" r="0.7" fill="#424242"/>')
    s.text(x0 + 34.5, cy + 0.5, 'ESP32 DevKit V1', 1.6, '#e8eaf6', weight='bold')
    for row, names in ((2, ESP_TOP), (12, ESP_BOT)):
        for i, n in enumerate(names):
            x, y = hp(2 + i, row)
            s.add(f'<rect x="{x - 1.1:.2f}" y="{y - 1.1:.2f}" width="2.2" height="2.2" fill="#111" stroke="#555" stroke-width="0.15"/><circle cx="{x:.2f}" cy="{y:.2f}" r="0.45" fill="#d4af37"/>')
            col = ESP_USED.get(n, '#c5cae9')
            yy = y + 2.5 if row == 2 else y - 1.7
            s.text(x, yy, n, 1.05, col, weight='bold' if n in ESP_USED else 'normal')
    s.add('</g>')


def header_footprint(s):
    """Barras fêmea do ESP32 (sem a placa por cima)."""
    for row, names in ((2, ESP_TOP), (12, ESP_BOT)):
        x1, y = hp(2, row)
        x2, _ = hp(16, row)
        s.add(f'<rect x="{x1 - 1.3:.2f}" y="{y - 1.3:.2f}" width="{x2 - x1 + 2.6:.2f}" height="2.6" rx="0.3" fill="#212121"/>')
        for i, n in enumerate(names):
            x, _ = hp(2 + i, row)
            s.add(f'<rect x="{x - 0.55:.2f}" y="{y - 0.55:.2f}" width="1.1" height="1.1" fill="#000" stroke="#666" stroke-width="0.12"/>')
            col = ESP_USED.get(n, '#9e9e9e')
            yy = y - 1.8 if row == 2 else y + 2.6
            s.text(x, yy, n, 1.0, col, weight='bold' if n in ESP_USED else 'normal')


def tja_art(s):
    """Módulo TJA1050 de 22 x 11 mm sobre a barra de 4 pinos, deitado para a direita."""
    x0 = hp(*TJA_PINS['VCC'])[0] - 1.2
    yc = (hp(*TJA_PINS['VCC'])[1] + hp(*TJA_PINS['GND'])[1]) / 2
    y0 = yc - TJA_MM[1] / 2
    s.add(f'<rect x="{x0:.2f}" y="{y0:.2f}" width="{TJA_MM[0]}" height="{TJA_MM[1]}" rx="0.6" fill="#1565c0" stroke="#0d47a1" stroke-width="0.3"/>')
    for dx in (TJA_MM[0] - 2.9,):
        for dy in (1.8, TJA_MM[1] - 1.8):
            s.add(f'<circle cx="{x0 + dx:.2f}" cy="{y0 + dy:.2f}" r="1.1" fill="#e3f2fd"/>')
    s.add(f'<rect x="{x0 + 5.0:.2f}" y="{yc - 2.6:.2f}" width="5.6" height="5.2" rx="0.3" fill="#212121"/>')
    s.text(x0 + 7.8, yc + 0.5, 'TJA1050', 1.05, '#eceff1', weight='bold')
    s.add(f'<rect x="{x0 + 12.4:.2f}" y="{y0 + 1.0:.2f}" width="2.4" height="1.4" fill="#212121"/>')
    s.text(x0 + 13.6, y0 + 3.6, '121', 0.9, '#e3f2fd')
    for n, (c, r) in list(TJA_PINS.items()) + list(TJA_CAN.items()):
        x, y = MX + (c - 1) * P, MY + (r - 1) * P
        s.add(f'<circle cx="{x:.2f}" cy="{y:.2f}" r="0.65" fill="#d4af37"/>')
        can = n.startswith('CAN')
        s.text(x + (-1.1 if can else 1.1), y + 0.4, n, 0.95, '#fff', anchor='end' if can else 'start', weight='bold')
    # fios curtos do CANH e do CANL até o conector de 2 vias da linha 24, abaixo do módulo
    for n, (c, r) in TJA_CAN.items():
        x, y = MX + (c - 1) * P, MY + (r - 1) * P
        tx, ty = hp(*CAN_HOLES[n])
        s.add(f'<path d="M{x:.2f},{y:.2f} L{x:.2f},{ty - 2.6:.2f} L{tx:.2f},{ty - 1.3:.2f}" fill="none" stroke="#0d47a1" stroke-width="0.9" stroke-linecap="round"/>'
              f'<path d="M{x:.2f},{y:.2f} L{x:.2f},{ty - 2.6:.2f} L{tx:.2f},{ty - 1.3:.2f}" fill="none" stroke="{BLU}" stroke-width="0.6" stroke-linecap="round"/>')
    xs = [hp(*CAN_HOLES[n])[0] for n in CAN_HOLES]
    _, ty = hp(*CAN_HOLES['CANH'])
    s.add(f'<rect x="{min(xs) - 1.27:.2f}" y="{ty - 1.27:.2f}" width="{max(xs) - min(xs) + P:.2f}" height="{P:.2f}" rx="0.3" fill="#212121"/>')


def sn65_art(s):
    """Módulo WCMCU-230 (SN65HVD230) de 15,7 x 13,9 mm: barra de 6 pinos embaixo, chip e furos de fixação em cima."""
    xs = [hp(c, r)[0] for c, r in SN_PINS.values()]
    _, py = hp(*SN_PINS['3V3'])
    x0 = (min(xs) + max(xs)) / 2 - SN_MM[0] / 2
    y1 = py + 1.3
    y0 = y1 - SN_MM[1]
    s.add(f'<rect x="{x0:.2f}" y="{y0:.2f}" width="{SN_MM[0]}" height="{SN_MM[1]}" rx="0.6" fill="#1565c0" stroke="#0d47a1" stroke-width="0.3"/>')
    for dx in (2.6, SN_MM[0] - 2.6):
        s.add(f'<circle cx="{x0 + dx:.2f}" cy="{y0 + 2.6:.2f}" r="1.6" fill="#e3f2fd"/>')
    s.add(f'<rect x="{x0 + 5.6:.2f}" y="{y0 + 1.0:.2f}" width="4.6" height="5.6" rx="0.3" fill="#212121"/>')
    s.text(x0 + 7.9, y0 + 4.2, 'VP230', 0.9, '#eceff1', weight='bold')
    s.add(f'<rect x="{x0 + 1.3:.2f}" y="{y0 + 6.6:.2f}" width="2.4" height="1.3" fill="#212121"/>')
    s.text(x0 + 2.5, y0 + 9.0, '103', 0.75, '#e3f2fd')
    # R2 ("121", terminação de 120 Ω) retirado: só as duas ilhas vazias
    for dx in (11.9, 13.5):
        s.add(f'<rect x="{x0 + dx:.2f}" y="{y0 + 6.75:.2f}" width="0.6" height="1.0" fill="#cfd8dc"/>')
    s.add(f'<rect x="{x0 + 11.6:.2f}" y="{y0 + 6.4:.2f}" width="2.8" height="1.7" fill="none" stroke="#e53935" stroke-width="0.2" stroke-dasharray="0.5 0.35"/>')
    s.text(x0 + 13.0, y0 + 9.0, 'sem R2', 0.75, '#ffcdd2', weight='bold')
    s.text(x0 + SN_MM[0] / 2, y0 + 7.6, 'SN65HVD230', 0.95, '#eceff1', weight='bold')
    for n, (c, r) in SN_PINS.items():
        x, y = hp(c, r)
        s.add(f'<circle cx="{x:.2f}" cy="{y:.2f}" r="0.65" fill="#d4af37"/>')
        s.text(x, y - 1.3, n, 0.7, '#fff', weight='bold')


def buck_art(s):
    """Módulo HW-108 de 21 x 21 mm sobre a barra de pinos (bobina 4R7 embaixo à direita)."""
    x0 = hp(*BUCK_PINS['OUT-'])[0] - 1.5
    y0 = hp(*BUCK_PINS['EN'])[1] - 1.2
    s.add(f'<rect x="{x0:.2f}" y="{y0:.2f}" width="{BUCK_MM}" height="{BUCK_MM}" rx="0.6" fill="#0d47a1" stroke="#082a5e" stroke-width="0.3"/>')
    s.add(f'<rect x="{x0 + 10.5:.2f}" y="{y0 + 9.5:.2f}" width="9" height="9" rx="1.2" fill="#212121"/>')
    s.add(f'<circle cx="{x0 + 15:.2f}" cy="{y0 + 14:.2f}" r="3.6" fill="none" stroke="#424242" stroke-width="0.4"/>')
    s.text(x0 + 15, y0 + 14.5, '4R7', 1.3, '#9e9e9e')
    s.add(f'<rect x="{x0 + 5.5:.2f}" y="{y0 + 2.0:.2f}" width="6" height="5" rx="0.4" fill="#212121"/>')
    s.text(x0 + 8.5, y0 + 4.9, 'RT8272', 1.0, '#bdbdbd')
    s.add(f'<rect x="{x0 + 0.8:.2f}" y="{y0 + 0.8:.2f}" width="3.4" height="3.4" rx="0.4" fill="#cfd8dc"/><circle cx="{x0 + 2.5:.2f}" cy="{y0 + 2.5:.2f}" r="0.9" fill="#78909c"/>')
    s.text(x0 + 2.5, y0 + 5.9, 'ajuste', 1.0, '#bbdefb')
    s.text(x0 + 7.5, y0 + 9.6, 'regular 5,0 V', 1.1, '#e3f2fd', weight='bold')
    for n, (c, r) in BUCK_PINS.items():
        px, py = hp(c, r)
        s.add(f'<circle cx="{px:.2f}" cy="{py:.2f}" r="0.65" fill="#d4af37"/>')
        left = n.startswith('OUT')
        s.text(px + (1.2 if left else -1.2), py + 0.4, n, 1.0, '#fff', anchor='start' if left else 'end', weight='bold')


def fuse_footprint(s):
    """Contorno da tampa do suporte e os 2 furos alargados (vista de cima)."""
    cx, cy = hp(*FUSE_C)
    s.add(f'<rect x="{cx - FUSE_MM[0] / 2:.2f}" y="{cy - FUSE_MM[1] / 2:.2f}" width="{FUSE_MM[0]}" height="{FUSE_MM[1]}" rx="0.5" fill="none" stroke="{PUR}" stroke-width="0.3" stroke-dasharray="0.9 0.5"/>')
    for name, (c, r) in FUSE_PINS.items():
        x, y = hp(c, r)
        s.add(f'<circle cx="{x:.2f}" cy="{y:.2f}" r="{FUSE_DRILL / 2 + 0.15:.2f}" fill="#fff" stroke="{PUR}" stroke-width="0.3"/>'
              f'<rect x="{x - 0.65:.2f}" y="{y - 0.2:.2f}" width="1.3" height="0.4" fill="{PUR}"/>')
        s.text(x + (1.6 if c == 1 else -1.6), y - 1.6, name, 0.95, RED if name == 'IN' else PUR, anchor='start' if c == 1 else 'end', weight='bold', bg=True)


def fuse_art(s):
    """Suporte AS-06 visto de cima: a tampa preta, com o fusível de vidro de 1,5 A dentro."""
    cx, cy = hp(*FUSE_C)
    s.add(f'<rect x="{cx - FUSE_MM[0] / 2:.2f}" y="{cy - FUSE_MM[1] / 2:.2f}" width="{FUSE_MM[0]}" height="{FUSE_MM[1]}" rx="0.8" fill="#212121" stroke="#000" stroke-width="0.3"/>')
    s.add(f'<rect x="{cx - 10:.2f}" y="{cy - 2.5:.2f}" width="20" height="5" rx="2.4" fill="#2f2f2f" stroke="#555" stroke-width="0.2"/>')
    s.text(cx, cy + 0.6, 'fusível 1,5 A (5 × 20)', 1.3, '#fff', weight='bold')
    s.text(cx - 11.6, cy + 0.45, 'OUT', 0.9, '#e1bee7', weight='bold')
    s.text(cx + 11.6, cy + 0.45, 'IN', 0.9, '#ffcdd2', weight='bold')


def bmp_header(s, labels):
    """Barras de 4 pinos macho dos cabos do GY-273 (linha 15), do LSM6DS3 (16) e do BMP180 (17), vista de cima."""
    for pins in (MAG_PINS, LSM_PINS, BMP_PINS):
        xs = [hp(c, r)[0] for c, r in pins.values()]
        _, y = hp(*pins['SDA'])
        s.add(f'<rect x="{min(xs) - 1.27:.2f}" y="{y - 1.27:.2f}" width="{max(xs) - min(xs) + P:.2f}" height="{P:.2f}" rx="0.3" fill="#212121"/>')
        for n, (c, r) in pins.items():
            x, _ = hp(c, r)
            s.add(f'<rect x="{x - 0.4:.2f}" y="{y - 0.4:.2f}" width="0.8" height="0.8" fill="#d4af37"/>')
    xs = [hp(c, r)[0] for c, r in BMP_PINS.values()]
    _, yl = hp(*MAG_PINS['SDA'])
    _, yb = hp(*BMP_PINS['SDA'])
    if labels:
        for n, (c, r) in MAG_PINS.items():
            s.text(hp(c, r)[0], yl - 1.9, n, 0.85, BMP_COL[n], weight='bold', bg=True)
        s.text((min(xs) + max(xs)) / 2, yb + 2.6, 'cabos: GY-273 (15), LSM6DS3 (16), BMP180 (17)', 0.9, '#00838f', weight='bold', bg=True)
    else:
        s.text((min(xs) + max(xs)) / 2, yl - 1.7, 'cabos GY-273 · LSM6DS3 · BMP180', 0.95, '#00838f', weight='bold', bg=True)


def led_header(s, labels):
    """Conector de 5 pinos do LED tricolor, na linha 1 (só o contorno, para não esconder os nomes dos pinos do ESP32)."""
    xs = [hp(c, r)[0] for c, r in LED_HEADER]
    _, y = hp(*LED_HEADER[0])
    fill = 'none' if labels else '#212121'
    s.add(f'<rect x="{min(xs) - 1.27:.2f}" y="{y - 1.27:.2f}" width="{max(xs) - min(xs) + P:.2f}" height="{P:.2f}" rx="0.3" fill="{fill}" stroke="#212121" stroke-width="0.35"/>')
    nomes = {cr: n for n, cr in LED_PINS.items()}
    for cr in LED_HEADER:
        x, _ = hp(*cr)
        s.add(f'<rect x="{x - 0.4:.2f}" y="{y - 0.4:.2f}" width="0.8" height="0.8" fill="#d4af37"/>')
        n = nomes.get(cr, '–')
        s.text(x, y - 1.75, n, 0.8, LED_COL.get(n, '#757575'), weight='bold', bg=labels)
    s.text(min(xs) - 2.0, y - 1.75, 'LED tricolor (opcional)', 0.85, '#5d4037', anchor='end', weight='bold', bg=True)   # à direita fica o conector dos DS18B20


def ds_header(s, labels):
    """Conector de 3 pinos dos termômetros DS18B20, na linha 1, à direita do conector do LED (só o contorno na etapa 1)."""
    xs = [hp(c, r)[0] for c, r in DS_PINS.values()]
    _, y = hp(*DS_PINS['DADOS'])
    fill = 'none' if labels else '#212121'
    s.add(f'<rect x="{min(xs) - 1.27:.2f}" y="{y - 1.27:.2f}" width="{max(xs) - min(xs) + P:.2f}" height="{P:.2f}" rx="0.3" fill="{fill}" stroke="#212121" stroke-width="0.35"/>')
    for n, (c, r) in DS_PINS.items():
        x, _ = hp(c, r)
        s.add(f'<rect x="{x - 0.4:.2f}" y="{y - 0.4:.2f}" width="0.8" height="0.8" fill="#d4af37"/>')
        s.text(x, y - 1.75, {'DADOS': 'DQ'}.get(n, n), 0.8, DS_COL[n] if n != 'DADOS' else '#b07d00', weight='bold', bg=labels)
    s.text((min(xs) + max(xs)) / 2, y - 3.3, 'DS18B20 (opcional)', 0.85, '#5d4037', weight='bold', bg=True)


def view_top(stage, scale):
    s = Svg(W, H, scale)
    board(s)
    # antena: área fora da placa (lado esquerdo)
    s.add(f'<rect x="-6" y="{hp(1, 2)[1] - 7:.2f}" width="6" height="{hp(1, 12)[1] - hp(1, 2)[1] + 14:.2f}" fill="none" stroke="#9e9e9e" stroke-width="0.25" stroke-dasharray="0.8 0.6"/>')
    s.text(-3, hp(1, 7)[1], 'antena fica fora da placa', 1.1, '#757575', rotate=-90)
    if stage == 1:
        for name, col, pts in TRACKS:
            track(s, expand(pts), col, lambda x: x, width=0.45, opacity=0.45)
        for name, col, a, b in LINKS:
            track(s, [a, b], col, lambda x: x, width=0.45, opacity=0.45)
        header_footprint(s)
        for n, a, b, _ in RES:
            resistor(s, a, b, n)
        for n, a, b, _ in CAPS:
            capacitor(s, a, b, n)
        for n, k, a, _ in TVS:
            tvs(s, k, a, n)
        for n, k, a, _ in DIODOS:
            diode(s, k, a, n)
        for name, col, pts, _ in JUMPERS:
            jumper(s, pts, col, name)
        for name, (c, r) in TRANS_PINS.items():
            x, y = hp(c, r)
            s.add(f'<rect x="{x - 1.2:.2f}" y="{y - 1.2:.2f}" width="2.4" height="2.4" rx="0.3" fill="#212121"/><rect x="{x - 0.4:.2f}" y="{y - 0.4:.2f}" width="0.8" height="0.8" fill="#d4af37"/>')
            if SN_PINS:   # barra deitada: nome acima do pino
                s.text(x, y - 1.8, name, 0.68, TRANS_COL[name], weight='bold', bg=True)
            else:
                s.text(x + 1.8, y + 0.45, name, 1.0, TRANS_COL[name], anchor='start', weight='bold', bg=True)
        if SN_PINS:
            s.text(MX + 14.5 * P, MY + 19.6 * P, 'barra fêmea do SN65HVD230', 1.15, '#1565c0', bg=True)
        else:
            s.text(MX + 13.5 * P, MY + 19.5 * P, 'barra fêmea do TJA1050', 1.15, '#1565c0', bg=True)
            for n, (c, r) in CAN_HOLES.items():   # barra macho de 2 pinos: o conector dos fios do CANH e do CANL
                x, y = hp(c, r)
                s.add(f'<rect x="{x - 1.2:.2f}" y="{y - 1.2:.2f}" width="2.4" height="2.4" rx="0.3" fill="#455a64"/><rect x="{x - 0.4:.2f}" y="{y - 0.4:.2f}" width="0.8" height="0.8" fill="#d4af37"/>')
            s.text(hp(16.5, 24)[0], hp(16.5, 24)[1] - 1.9, 'CANH · CANL', 0.85, BLU, weight='bold', bg=True)
        for name, (c, r) in BUCK_PINS.items():
            x, y = hp(c, r)
            s.add(f'<rect x="{x - 1.2:.2f}" y="{y - 1.2:.2f}" width="2.4" height="2.4" rx="0.3" fill="#212121"/><rect x="{x - 0.4:.2f}" y="{y - 0.4:.2f}" width="0.8" height="0.8" fill="#d4af37"/>')
            s.text(x + (1.8 if c == 1 else -1.8), y + 0.45, name, 1.0, BUCK_COL[name], anchor='start' if c == 1 else 'end', weight='bold', bg=True)
        s.text(MX + 4.6 * P, hp(1, 14.5)[1], 'barras do RT8272', 1.15, '#0d47a1', bg=True)   # à direita do R7 (coluna 3)
        bmp_header(s, labels=True)
        led_header(s, labels=True)
        ds_header(s, labels=True)
        fuse_footprint(s)
        test_points(s)
        s.text(hp(*FUSE_C)[0], hp(*FUSE_C)[1] + 3.3, f'suporte do fusível: alargar 2 furos para {FUSE_DRILL:.1f} mm'.replace('.', ','), 1.0, PUR, weight='bold', bg=True)
        for pin, (c, r) in OBD_PADS.items():
            pad_mark(s, c, r, {'16': RED, '4': BLK, '5': BLK, '14': BLU}[pin], pin, 'below')
        s.text(hp(13, 24)[0] + 1.8, hp(13, 24)[1] + 2.9, '← cabo OBD', 1.2, '#5d4037', anchor='start')
        s.text(W / 2, H + 3.5, 'ETAPA 1 · vista de cima, antes de encaixar o ESP32 e os módulos', 1.7, '#5d4037', weight='bold')
        s.text(W / 2, H + 5.6, f'D1 (TVS {TVS_MODELO}) em pé: faixa (catodo) em cima, perna dela no furo de cima', 1.05, '#212121')
    else:
        header_footprint(s)
        for n, a, b, _ in RES:
            resistor(s, a, b, n, show_label=False)
        for n, a, b, _ in CAPS:
            capacitor(s, a, b, n, show_label=False)
        for n, k, a, _ in TVS:
            tvs(s, k, a, n, show_label=False)
        for n, k, a, _ in DIODOS:
            diode(s, k, a, n, show_label=False)
        for name, col, pts, _ in JUMPERS:
            jumper(s, pts, col, name)
        buck_art(s)
        fuse_art(s)
        sn65_art(s) if SN_PINS else tja_art(s)
        bmp_header(s, labels=False)
        esp32_art(s)
        led_header(s, labels=False)
        ds_header(s, labels=False)
        test_points(s)
        for pin, (c, r) in OBD_PADS.items():
            x, y = hp(c, r)
            _, col, listra = OBD_WIRE[pin]
            # fio do cabo OBD saindo da placa, na cor do fio do cabo
            s.add(f'<path d="M{x:.2f},{y:.2f} L{x:.2f},{H + 4:.2f}" stroke="#37474f" stroke-width="1.1"/><path d="M{x:.2f},{y:.2f} L{x:.2f},{H + 4:.2f}" stroke="{col}" stroke-width="0.75"/>')
            if listra:
                s.add(f'<path d="M{x:.2f},{y:.2f} L{x:.2f},{H + 4:.2f}" stroke="{listra}" stroke-width="0.25" stroke-dasharray="1.2 0.8"/>')
            s.text(x, H + 5.4, pin, 1.3, '#37474f', weight='bold')
        s.text(hp(11, 24)[0] - 2, H + 5.4, 'cabo OBD:', 1.3, '#5d4037', anchor='end')
        s.text(W / 2, -3.4, 'ETAPA 2 · placa montada, vista de cima', 1.7, '#5d4037', weight='bold')
    return s.svg()


# Medições na bancada (30/11/2026): a placa montada, vista de cima, com os pontos numerados do roteiro do README
# ("Medições na bancada"); só na versão TJA1050. Número, furo (coluna, linha) e onde fica o número (dx, dy em mm).
# Os pontos 7 e 8 (pernas do R1) ficam embaixo do ESP32: círculo tracejado, medidos pela face de baixo.
ROSA = '#e91e63'
MEDIR = [
    (1, (11, 23), (-4.5, 0)), (2, (16, 14), (4.2, 0)), (3, (12, 13), (-4.2, 1.5)), (4, (11, 19), (-4.5, 0)),
    (5, (11, 21), (-4.5, 0)), (6, (6, 2), (-3.5, -3.2)), (7, (11, 3), (2.5, 3.6)), (8, (7, 3), (-1.5, 3.8)),
    (9, TJA_CAN['CANH'], (4.2, -1.2)), (10, TJA_CAN['CANL'], (4.2, 1.2)), (11, OBD_PADS['16'], (-3.6, 3.4)),
    (12, OBD_PADS['4'], (1.5, 3.8)), (13, BMP_PINS['VCC'], (4.0, 1.6)),
] if TJA_CAN else []   # só a versão TJA1050 (na SN65HVD230 não há TJA_CAN: o import quebrava desde 30/11)


def view_measure(scale):
    """Placa montada (etapa 2) com os pontos de medição na bancada e o fio provisório do CANL ao TP2."""
    o = []
    (x2, y2), (xc, yc) = hp(16, 14), hp(*TJA_CAN['CANL'])
    o.append(f'<path d="M{xc:.2f},{yc:.2f} C{xc + 6:.2f},{yc - 4:.2f} {x2 + 6:.2f},{y2 + 6:.2f} {x2:.2f},{y2:.2f}" fill="none" '
             f'stroke="{ROSA}" stroke-width="0.55" stroke-dasharray="1.2 0.7"/>')
    tx, ty = hp(15.6, 9.6)
    o.append(f'<rect x="{tx - 0.4:.2f}" y="{ty - 1.3:.2f}" width="8.6" height="3.4" rx="0.4" fill="#fff" opacity=".93"/>')
    o.append(f'<text x="{tx:.2f}" y="{ty:.2f}" font-size="1.2" fill="{ROSA}" font-weight="bold" font-family="{FONT}">fio provisório</text>')
    o.append(f'<text x="{tx:.2f}" y="{ty + 1.5:.2f}" font-size="1.2" fill="{ROSA}" font-weight="bold" font-family="{FONT}">CANL → TP2</text>')
    for n, (c, r), (dx, dy) in MEDIR:
        x, y = hp(c, r)
        bx, by = x + dx, y + dy
        tr = ' stroke-dasharray="0.6 0.4"' if n in (7, 8) else ''
        o.append(f'<circle cx="{x:.2f}" cy="{y:.2f}" r="1.35" fill="none" stroke="{ROSA}" stroke-width="0.45"{tr}/>')
        o.append(f'<line x1="{x:.2f}" y1="{y:.2f}" x2="{bx:.2f}" y2="{by:.2f}" stroke="{ROSA}" stroke-width="0.3"/>')
        o.append(f'<circle cx="{bx:.2f}" cy="{by:.2f}" r="1.45" fill="{ROSA}" stroke="#fff" stroke-width="0.25"/>')
        o.append(f'<text x="{bx:.2f}" y="{by + 0.62:.2f}" font-size="1.75" fill="#fff" font-weight="bold" font-family="{FONT}" '
                 f'text-anchor="middle">{n}</text>')
    svg = view_top(2, scale).replace('ETAPA 2 · placa montada, vista de cima', '')
    return svg.replace('\n</svg>', '\n' + '\n'.join(o) + '\n</svg>')


def view_bottom(scale):
    s = Svg(W, H, scale)
    X = board(s, mirror=True)
    for name, col, pts in TRACKS:
        track(s, expand(pts), col, X, width=1.05)
    for name, col, a, b in LINKS:
        track(s, [a, b], col, X, width=0.8)
    # suporte do fusível: 2 furos alargados para 1,5 mm com os pinos chatos
    for c, r in FUSE_PINS.values():
        x, y = hp(c, r)
        s.add(f'<circle cx="{X(x):.2f}" cy="{y:.2f}" r="{FUSE_DRILL / 2 + 0.15:.2f}" fill="#fff" stroke="{PUR}" stroke-width="0.3"/><circle cx="{X(x):.2f}" cy="{y:.2f}" r="0.6" fill="#9e9e9e" stroke="#616161" stroke-width="0.15"/>')
    # furos com perna de componente ou pino
    legs = set()
    for _, a, b, _ in RES + CAPS + TVS + DIODOS:
        legs |= {a, b}
    for row in (2, 12):
        legs |= {(c, row) for c in range(2, 17)}
    legs |= set(BUCK_PINS.values()) | set(TRANS_PINS.values()) | set(CAN_HOLES.values()) | set(BMP_PINS.values()) | set(LSM_PINS.values()) | set(MAG_PINS.values()) | set(LED_HEADER) | set(DS_PINS.values())
    legs |= {cr for _, _, cr, _, _ in TEST_POINTS}
    for c, r in legs:
        x, y = hp(c, r)
        s.add(f'<circle cx="{X(x):.2f}" cy="{y:.2f}" r="0.55" fill="#9e9e9e" stroke="#616161" stroke-width="0.15"/>')
    for name, col, pts, _ in JUMPERS:
        for c, r in (pts[0], pts[-1]):
            if c != int(c):
                continue   # ponta soldada direto no pino do módulo, não num furo
            x, y = (MX + (c - 1) * P, MY + (r - 1) * P)
            s.add(f'<circle cx="{X(x):.2f}" cy="{y:.2f}" r="0.7" fill="none" stroke="{col}" stroke-width="0.35"/>')
            s.text(X(x) + (1.6 if c < 12 else -1.6), y + 0.45, name, 1.05, '#37474f', anchor='middle')
    for name, col, pts, _ in BOTTOM_WIRES:
        jumper(s, pts, col, name, X=X)
    # nomes das trilhas
    labels = {'GND': (9, 19.5, BLK), '5 V': (13, 18, RED), 'RX': (14, 21, YEL), 'CAN-L': (17.5, 25.2, BLU), 'CANH': (18, 18.5, BLU), '12 V com fusível': (6.5, 20.5, PUR),
              'OUT+': (2, 18, RED), 'fusível': (FUSE_C[0], FUSE_C[1] + 1.3, PUR), '12 V': (10, 25.2, RED),
              'D21': (6.5, 1.0, YEL), '3V3': (16.5, 1.0, ORG), 'BMP180': (13.5, 17.9, CYA), 'D34': (6.3, 13.0, BAT)}
    if SN_PINS:
        labels.pop('RX')
        labels.update({'CANH': (18, 19.5, BLU), 'CAN-L': (18.6, 25.2, BLU), '3V3 ': (17, 15.5, ORG), 'CRX': (15.6, 21.6, YEL)})
    for t, (c, r, col) in labels.items():
        x, y = MX + (c - 1) * P, MY + (r - 1) * P
        s.text(X(x), y + 0.5, t, 1.25, col, weight='bold', bg=True)
    for n, a, b, _ in RES + CAPS + DIODOS:
        (x1, y1), (x2, y2) = hp(*a), hp(*b)
        s.text(X((x1 + x2) / 2), (y1 + y2) / 2 + 0.5, n, 1.2, '#616161', bg=True)
    for n, k, a, _ in TVS:   # o nome entre as linhas 20 e 21, fora dos furos (o F5 chega por cima e o GND pela linha 20)
        x, y = hp(*a)
        s.text(X(x), y + 1.7, n, 1.0, '#616161', bg=True)
    s.text(W / 2, hp(1, 10)[1], 'barras do ESP32 nas linhas 2 e 12', 1.2, '#757575', bg=True)   # na linha 6,5 passa o F6
    s.text(W / 2, H + 3.5, 'VISTA DE BAIXO · lado da solda (espelhada)', 1.7, '#5d4037', weight='bold')
    return s.svg()


def schematic():
    s = Svg(150, 108, 1.6, pad=3)
    s.add('<rect x="-3" y="-3" width="156" height="114" fill="#fff"/>')

    def box(x, y, w, h, title, color, pins):
        s.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="1.5" fill="#fafafa" stroke="{color}" stroke-width="0.5"/>')
        s.text(x + w / 2, y + 3.2, title, 2.4, color, weight='bold')
        pos = {}
        for name, side, k in pins:
            px = x if side == 'L' else x + w
            py = y + 7 + k * 4.5
            s.add(f'<circle cx="{px}" cy="{py}" r="0.7" fill="{color}"/>')
            s.text(px + (1.5 if side == 'L' else -1.5), py + 0.6, name, 1.8, '#37474f', anchor='start' if side == 'L' else 'end')
            pos[name] = (px, py)
        return pos

    obd = box(2, 18, 18, 30, 'OBD', BLK, [('16 +12 V', 'R', 0), ('4 chassi', 'R', 1.5), ('5 sinal', 'R', 3), ('14 CAN-L', 'R', 4.5)])
    buck = box(38, 4, 26, 18, 'RT8272 (5,0 V)', GRN, [('IN+', 'L', 0), ('IN−', 'L', 2), ('OUT+', 'R', 0), ('OUT−', 'R', 2)])
    esp = box(88, 4, 28, 34, 'ESP32 DevKit', '#283593', [('VIN', 'L', 0), ('GND', 'L', 1.5), ('3V3', 'L', 3), ('D21', 'L', 5), ('D25', 'R', 2), ('D26', 'R', 3)])
    bmp = box(126, 8, 21, 30, 'BMP180', CYA, [('SDA', 'L', 0.6), ('SCL', 'L', 1.6), ('VCC', 'L', 3), ('GND', 'L', 4)])
    lsm = box(126, 47, 21, 27, 'LSM6DS3', '#6a1b9a', [('SDA', 'L', 0), ('SCL', 'L', 1), ('VIN', 'L', 2.3), ('GND', 'L', 3.3)])
    mag = box(126, 80, 21, 27, 'GY-273', '#1565c0', [('SDA', 'L', 0), ('SCL', 'L', 1), ('VCC', 'L', 2.3), ('GND', 'L', 3.3)])
    if SN_PINS:
        tja = box(38, 40, 26, 28, 'SN65HVD230', BLU, [('3V3', 'R', 0), ('CTX', 'R', 1), ('GND', 'R', 2), ('CRX', 'R', 3), ('CANH', 'L', 3.5), ('CANL', 'L', 4.6)])
    else:
        tja = box(38, 40, 26, 28, 'TJA1050', BLU, [('VCC', 'R', 0), ('TX', 'R', 1), ('GND', 'R', 2), ('RX', 'R', 3), ('CANH', 'L', 3.5), ('CANL', 'L', 4.6)])

    def line(pts, col, w=0.55):
        d = ' '.join(f'{"M" if i == 0 else "L"}{x:.2f},{y:.2f}' for i, (x, y) in enumerate(pts))
        s.add(f'<path d="{d}" fill="none" stroke="{col}" stroke-width="{w}" stroke-linejoin="round"/>')

    def dot(x, y, col):
        s.add(f'<circle cx="{x}" cy="{y}" r="0.9" fill="{col}"/>')

    # 12 V → fusível → IN+
    x16, y16 = obd['16 +12 V']
    line([(x16, y16), (26, y16), (26, buck['IN+'][1]), buck['IN+']], RED)
    s.add(f'<rect x="{24.5}" y="{(y16 + buck["IN+"][1]) / 2 - 3}" width="3" height="6" rx="1" fill="#fff" stroke="{PUR}" stroke-width="0.5"/>')
    s.text(28.5, (y16 + buck['IN+'][1]) / 2 + 0.6, 'fusível 1,5 A (na placa)', 1.7, PUR, anchor='start', weight='bold')
    tvs_schematic(s, line, dot, buck)
    # GND comum: 4, 5, IN−, OUT−, GND ESP32, GND TJA
    gy = 36
    x4, y4 = obd['4 chassi']
    x5, y5 = obd['5 sinal']
    line([(x4, y4), (30, y4), (30, gy)], BLK)
    line([(x5, y5), (30, y5)], BLK)
    line([buck['IN−'], (34, buck['IN−'][1]), (34, gy)], BLK)
    line([(30, gy), (80, gy)], BLK)
    line([buck['OUT−'], (72, buck['OUT−'][1]), (72, gy)], BLK)
    line([esp['GND'], (80, esp['GND'][1]), (80, gy)], BLK)
    line([tja['GND'], (72, tja['GND'][1]), (72, gy)], BLK)
    for p in ((30, y5), (34, gy), (72, gy), (30, gy)):
        dot(*p, BLK)
    s.text(55, gy - 1.0, 'GND', 1.8, BLK, weight='bold')
    if SN_PINS:
        sn65_schematic(s, line, dot, buck, esp, tja)
    else:
        tja_schematic(s, line, dot, buck, esp, tja)
    # CANH → R4 → 3V3
    ch = tja['CANH']
    line([ch, (33, ch[1]), (33, 69), (90, 69), (90, esp['3V3'][1]), esp['3V3']], ORG)
    s.add(f'<rect x="{70}" y="{67.8}" width="6" height="2.4" fill="#fff" stroke="#8d6e63" stroke-width="0.4"/>')
    s.text(73, 67.2, 'R4 1 kΩ (CANH em 3,3 V)', 1.6, '#5d4037')
    # CAN-L
    x14, y14 = obd['14 CAN-L']
    line([(x14, y14), (28, y14), (28, tja['CANL'][1]), tja['CANL']], BLU)
    # BMP180 no cabo: SDA no D25, SCL no D26, VCC no 5 V (regulador do GY-68)
    line([esp['D25'], (121, esp['D25'][1]), (121, bmp['SDA'][1]), bmp['SDA']], CYA)
    line([esp['D26'], (123, esp['D26'][1]), (123, bmp['SCL'][1]), bmp['SCL']], GRN)
    for mod, pin, txt, col in ((bmp, 'VCC', '5 V', RED), (bmp, 'GND', 'GND', BLK), (lsm, 'VIN', '5 V', RED), (lsm, 'GND', 'GND', BLK),
                               (mag, 'VCC', '5 V', RED), (mag, 'GND', 'GND', BLK)):
        x, y = mod[pin]
        line([(x - 6, y), (x, y)], col)
        s.text(x - 6.5, y + 0.6, txt, 1.6, col, anchor='end', weight='bold')
    # LSM6DS3 no mesmo I2C (outro cabo): SDA e SCL descem das linhas do BMP180
    line([(121, bmp['SDA'][1]), (121, lsm['SDA'][1]), lsm['SDA']], CYA)
    line([(123, bmp['SCL'][1]), (123, lsm['SCL'][1]), lsm['SCL']], GRN)
    dot(121, bmp['SDA'][1], CYA)
    dot(123, bmp['SCL'][1], GRN)
    # GY-273 (bússola) também no mesmo I2C, num terceiro cabo
    line([(121, lsm['SDA'][1]), (121, mag['SDA'][1]), mag['SDA']], CYA)
    line([(123, lsm['SCL'][1]), (123, mag['SCL'][1]), mag['SCL']], GRN)
    dot(121, lsm['SDA'][1], CYA)
    dot(123, lsm['SCL'][1], GRN)
    s.text(136.5, 105.5, 'DRDY sem ligação', 1.4, '#1565c0')
    s.text(136.5, 42, 'nos cabos, longe do calor', 1.5, '#5d4037')
    s.text(136.5, 76.5, 'CS no 3V3 e SA0 no GND, no módulo', 1.4, '#6a1b9a')
    battery_divider_schematic(s, line, dot)
    ds18b20_schematic(s, line, dot)
    s.text(75, 1, 'Esquema de ligação (fora de escala)', 2.0, '#5d4037', weight='bold')
    return s.svg()


def tvs_schematic(s, line, dot, buck):
    """D1 (TVS) logo depois do fusível: do 12 V com fusível ao GND, com a faixa (catodo) para o 12 V. Fica acima da caixa
    do OBD, ligado ao fio que vai ao IN+ do RT8272, com o símbolo de terra próprio."""
    xb, yb = 31, buck['IN+'][1]
    xd, top = 13, 5.5
    line([(xb, yb), (xb, top), (xd, top), (xd, 8.6)], PUR)
    dot(xb, yb, PUR)
    # símbolo do TVS: triângulo apontando para cima (anodo embaixo) e a barra do catodo com as pontas dobradas
    s.add(f'<path d="M{xd - 1.8},{11.6} L{xd + 1.8},{11.6} L{xd},{8.6} Z" fill="#fff" stroke="{BLK}" stroke-width="0.45"/>')
    s.add(f'<path d="M{xd - 2.3},{8.0} L{xd - 1.8},{8.6} L{xd + 1.8},{8.6} L{xd + 2.3},{9.2}" fill="none" stroke="{BLK}" stroke-width="0.5"/>')
    line([(xd, 11.6), (xd, 13.2)], BLK)
    for i, half in enumerate((1.8, 1.2, 0.6)):   # terra
        line([(xd - half, 13.2 + i * 0.7), (xd + half, 13.2 + i * 0.7)], BLK, 0.45)
    s.text(xd - 2.8, 9.6, 'D1 TVS', 1.6, BLK, anchor='end', weight='bold')
    s.text(xd - 2.8, 11.7, TVS_MODELO, 1.4, '#37474f', anchor='end')
    s.text(xd + 2.6, 13.0, 'GND', 1.4, BLK, anchor='start')
    s.text(21, 4.4, '12 V com fusível', 1.4, PUR, weight='bold')


def battery_divider_schematic(s, line, dot):
    """Quadro à parte, embaixo à esquerda: 12 V com fusível → R5 → junção (D34) → R6 → GND, C1 junto do R6."""
    x0, y0 = 4, 77
    s.add(f'<rect x="{x0 - 2}" y="{y0 - 2}" width="58" height="33" rx="1.5" fill="#fffaf3" stroke="{BAT}" stroke-width="0.35" stroke-dasharray="1 0.6"/>')
    s.text(x0 + 27, y0 + 1.6, 'Bateria no ESP32 (divisor, firmware 1.6)', 1.8, BAT, weight='bold')
    xr = x0 + 10
    s.text(xr, y0 + 5.4, '12 V com fusível (IN+ do RT8272)', 1.5, PUR, anchor='start')
    line([(xr, y0 + 6.5), (xr, y0 + 8)], PUR)
    s.add(f'<rect x="{xr - 1.2}" y="{y0 + 8}" width="2.4" height="5" fill="#fff" stroke="#8d6e63" stroke-width="0.4"/>')
    s.text(xr - 2, y0 + 11.2, 'R5 100 kΩ', 1.6, '#5d4037', anchor='end')
    line([(xr, y0 + 13), (xr, y0 + 17)], BAT)
    dot(xr, y0 + 15, BAT)
    # junção → R7 (10 kΩ) → D34; D2 (1N4007) do D34 ao 3V3, com o catodo (a barra) para o 3V3
    xn = x0 + 32
    line([(xr, y0 + 15), (x0 + 23, y0 + 15)], BAT)
    s.add(f'<rect x="{x0 + 23}" y="{y0 + 13.8}" width="5" height="2.4" fill="#fff" stroke="#8d6e63" stroke-width="0.4"/>')
    s.text(x0 + 25.5, y0 + 12.9, 'R7 10 kΩ', 1.5, '#5d4037')
    line([(x0 + 28, y0 + 15), (x0 + 40, y0 + 15)], BAT)
    dot(xn, y0 + 15, BAT)
    s.text(x0 + 41, y0 + 15.6, 'D34 do ESP32', 1.6, BAT, anchor='start', weight='bold')
    line([(xn, y0 + 15), (xn, y0 + 13.2)], BAT)
    s.add(f'<path d="M{xn - 1.5},{y0 + 13.2} L{xn + 1.5},{y0 + 13.2} L{xn},{y0 + 10.8} Z" fill="#fff" stroke="{BLK}" stroke-width="0.4"/>')
    s.add(f'<path d="M{xn - 1.6},{y0 + 10.8} L{xn + 1.6},{y0 + 10.8}" stroke="{BLK}" stroke-width="0.5"/>')
    line([(xn, y0 + 10.8), (xn, y0 + 8.6)], ORG)
    s.text(xn + 1.0, y0 + 8.9, '3V3', 1.5, ORG, anchor='start', weight='bold')
    s.text(xn + 2.2, y0 + 12.6, 'D2 1N4007', 1.5, '#37474f', anchor='start')
    s.add(f'<rect x="{xr - 1.2}" y="{y0 + 17}" width="2.4" height="5" fill="#fff" stroke="#8d6e63" stroke-width="0.4"/>')
    s.text(xr - 2, y0 + 20.2, 'R6 20 kΩ', 1.6, '#5d4037', anchor='end')
    # Fio de baixo: R6 e C1 juntos no GND (o mesmo GND do ESP32, do RT8272 e dos pinos 4 e 5 do OBD)
    xg = xr + 18
    line([(xr, y0 + 22), (xr, y0 + 25), (xg, y0 + 25), (xg, y0 + 26.5)], BLK)
    # C1 em paralelo com o R6
    xc = xr + 10
    line([(xr, y0 + 15), (xc, y0 + 15)], BAT)
    dot(xc, y0 + 15, BAT)
    line([(xc, y0 + 15), (xc, y0 + 19)], BAT)
    s.add(f'<path d="M{xc - 1.6},{y0 + 19} L{xc + 1.6},{y0 + 19} M{xc - 1.6},{y0 + 20} L{xc + 1.6},{y0 + 20}" stroke="#a0522d" stroke-width="0.5"/>')
    line([(xc, y0 + 20), (xc, y0 + 25)], BLK)
    dot(xc, y0 + 25, BLK)
    s.text(xc + 2, y0 + 20.2, 'C1 100 nF', 1.6, '#5d4037', anchor='start')
    # Símbolo de terra (três traços) na ponta do fio
    for k, half in enumerate((2.2, 1.4, 0.6)):
        yy = y0 + 26.5 + k * 0.8
        s.add(f'<path d="M{xg - half},{yy} L{xg + half},{yy}" stroke="{BLK}" stroke-width="0.5"/>')
    s.text(xg + 3, y0 + 27.9, 'GND (pinos 4 e 5 do OBD)', 1.5, BLK, anchor='start', weight='bold')
    s.text(x0 + 27, y0 + 30.4, '12 V → 2,00 V no pino · até 18,6 V · consumo ≈ 0,1 mA', 1.4, '#5d4037')


def ds18b20_schematic(s, line, dot):
    """Quadro à parte, embaixo no meio: os dois DS18B20 em paralelo no D15, com o R8 (4,7 kΩ) dos dados ao 3V3."""
    x0, y0 = 66, 77
    s.add(f'<rect x="{x0 - 2}" y="{y0 - 2}" width="56" height="33" rx="1.5" fill="#fffdf2" stroke="#b07d00" stroke-width="0.35" stroke-dasharray="1 0.6"/>')
    s.text(x0 + 26, y0 + 1.6, 'Termômetros DS18B20 (opcional)', 1.8, '#b07d00', weight='bold')
    y3, yd, yg = y0 + 6, y0 + 14, y0 + 26   # 3V3, dados e GND
    xr = x0 + 6
    line([(x0, y3), (x0 + 50, y3)], ORG)
    s.text(x0, y3 - 1.0, '3V3', 1.5, ORG, anchor='start', weight='bold')
    line([(xr, y3), (xr, y3 + 1.2)], ORG)
    s.add(f'<rect x="{xr - 1.2}" y="{y3 + 1.2}" width="2.4" height="5" fill="#fff" stroke="#8d6e63" stroke-width="0.4"/>')
    s.text(xr + 2, y3 + 4.4, 'R8 4,7 kΩ', 1.5, '#5d4037', anchor='start')
    line([(xr, y3 + 6.2), (xr, yd)], YEL)
    dot(xr, y3, ORG)
    line([(x0, yd), (x0 + 50, yd)], YEL)
    dot(xr, yd, YEL)
    s.text(x0, yd - 1.0, 'D15', 1.5, '#b07d00', anchor='start', weight='bold')
    line([(x0, yg), (x0 + 50, yg)], BLK)
    s.text(x0, yg + 2.2, 'GND', 1.5, BLK, anchor='start', weight='bold')
    for k, rot in enumerate(('dentro', 'fora')):
        bx_ = x0 + 20 + k * 17
        s.add(f'<rect x="{bx_}" y="{yd + 3}" width="11" height="6" rx="0.8" fill="#eceff1" stroke="#455a64" stroke-width="0.4"/>')
        s.text(bx_ + 5.5, yd + 5.6, 'DS18B20', 1.3, '#37474f', weight='bold')
        s.text(bx_ + 5.5, yd + 7.9, rot, 1.3, '#37474f')
        for dx, yy, col, lab in ((2, y3, ORG, 'VCC'), (5.5, yd, YEL, 'DQ'), (9, yg, BLK, 'GND')):
            px = bx_ + dx
            line([(px, yy), (px, yd + 3 if yy < yd + 3 else yd + 9)], col)
            dot(px, yy, col)
    s.text(x0 + 26, y0 + 30.4, 'fios da ponta: vermelho 3V3 · amarelo dados · preto GND', 1.4, '#5d4037')


def sn65_schematic(s, line, dot, buck, esp, sn):
    """3,3 V do ESP32 no 3V3 e no CTX (trava: nunca transmite) e CRX direto no D21, sem divisor."""
    line([buck['OUT+'], (76, buck['OUT+'][1]), esp['VIN']], RED)
    line([sn['3V3'], (82, sn['3V3'][1]), (82, esp['3V3'][1]), esp['3V3']], ORG)
    line([sn['CTX'], (70, sn['CTX'][1]), (70, sn['3V3'][1])], ORG)
    dot(70, sn['3V3'][1], ORG)
    dot(82, esp['3V3'][1], ORG)
    s.text(51, 73, 'CTX preso no 3,3 V: o transceptor nunca transmite', 1.6, ORG)
    rx = sn['CRX']
    line([rx, (85, rx[1]), (85, esp['D21'][1]), esp['D21']], YEL)
    s.text(86, 52, 'CRX direto no D21 (sem divisor)', 1.5, '#5d4037', anchor='start')


def tja_schematic(s, line, dot, buck, esp, tja):
    """5 V no VCC e no TX (trava: nunca transmite) e o divisor R1, R2, R3 do RX até o D21."""
    line([buck['OUT+'], (76, buck['OUT+'][1]), esp['VIN']], RED)
    line([(76, buck['OUT+'][1]), (76, tja['VCC'][1]), tja['VCC']], RED)
    line([tja['TX'], (70, tja['TX'][1]), (70, tja['VCC'][1])], RED)
    dot(76, buck['OUT+'][1], RED)
    dot(70, tja['VCC'][1], RED)
    s.text(51, 73, 'TX preso no 5 V: o transceptor nunca transmite', 1.6, RED)
    # RX → R1 → D21 → R2 → R3 → GND
    rx = tja['RX']
    line([rx, (84, rx[1]), (84, esp['D21'][1]), esp['D21']], YEL)
    s.add(f'<rect x="{75}" y="{rx[1] - 1.2}" width="6" height="2.4" fill="#fff" stroke="#8d6e63" stroke-width="0.4"/>')
    s.text(78, rx[1] - 1.8, 'R1 1 kΩ', 1.6, '#5d4037')
    dot(84, esp['D21'][1], YEL)
    line([(84, esp['D21'][1]), (84, 41), (100, 41), (100, 50)], YEL)
    for i, ry in enumerate((51, 58)):
        s.add(f'<rect x="98.8" y="{ry}" width="2.4" height="5" fill="#fff" stroke="#8d6e63" stroke-width="0.4"/>')
        s.text(103, ry + 3.0, f'R{2 + i} 1 kΩ', 1.6, '#5d4037', anchor='start')
    line([(100, 50), (100, 51)], YEL)
    line([(100, 56), (100, 58)], YEL)
    line([(100, 63), (100, 66), (106, 66)], BLK)
    s.text(107, 66.6, 'GND', 1.6, BLK, anchor='start')
    s.text(102, 45, 'divisor 5 V → 3,3 V', 1.5, '#5d4037', anchor='start')


if __name__ == '__main__':
    files = {
        f'esquema{SUF}.svg': schematic(),
        f'etapa1{SUF}.svg': view_top(1, 2.4), f'etapa2{SUF}.svg': view_top(2, 2.4), f'baixo{SUF}.svg': view_bottom(2.4),
        f'etapa1{SUF}-real.svg': view_top(1, 1), f'etapa2{SUF}-real.svg': view_top(2, 1), f'baixo{SUF}-real.svg': view_bottom(1),
    }
    if not SN_PINS:   # roteiro de medição na bancada: só a versão TJA1050 (a placa soldada)
        files['medir-bancada.svg'] = view_measure(2.4)
    for name, text in files.items():
        with open(os.path.join(OUT, name), 'w', encoding='utf-8') as fh:
            fh.write(text)
    for old in ('cima.svg', 'cima-2x.svg', 'baixo-2x.svg'):
        p = os.path.join(OUT, old)
        if os.path.exists(p):
            os.remove(p)
    print('ok:', ', '.join(files))
    import gerar_3d   # modelo 3D com as mesmas posições
    gerar_3d.main()
    if 'PLACA_VARIANTE' not in os.environ:   # a versão alternativa, num processo próprio (as posições são globais)
        import subprocess
        import sys
        subprocess.run([sys.executable, os.path.abspath(__file__)], env={**os.environ, 'PLACA_VARIANTE': 'sn65'}, check=True)
        # PCB de duas faces (versão 2, para fábrica), com as posições da versão SN65HVD230
        subprocess.run([sys.executable, os.path.join(OUT, 'gerar_pcb.py')], check=True)
