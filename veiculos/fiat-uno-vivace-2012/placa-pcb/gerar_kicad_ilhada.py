#!/usr/bin/env python3
"""Placa ilhada (perfurada, 5 x 7 cm, 18 x 24 furos) da escuta CAN do Uno Vivace no KiCad 9: o modelo fiel para soldar.

Fonte da verdade: ../placa/gerar_placa.py (furos de cada peça, trilhas de fio estanhado e fios isolados). O circuito, os
símbolos, os footprints e os modelos 3D são os do gerar_kicad.py (versão TJA1050), com as peças nos furos da placa
ilhada (sem as mudanças da PCB de fábrica). O que muda em relação à PCB:
  - uma ilha de cobre em cada furo da grade, só na face de baixo (como na placa comprada: fenolite com ilhas soltas numa
    face); os dois furos do porta-fusível com 1,5 mm;
  - as trilhas são as de fio estanhado do desenho (face de baixo), furo a furo;
  - os fios isolados viram trilhas finas numa camada própria (J1 a J3 por cima, em F.Cu; F1 a F6 por baixo, em In1.Cu),
    só para a conferência da ligação, e cada um ganha um modelo 3D de fio encapado, na cor e na altura de verdade;
  - a rede de cada trilha e de cada fio sai dos pinos que ela toca; se um fio estanhado juntar duas redes, o script para;
  - a serigrafia repete a numeração impressa na placa comprada (colunas B a Q, linhas 24 a 01) e os nomes das peças.
O ERC, o DRC (com a paridade com o esquemático) e a lista de itens sem ligação precisam zerar: isso prova que a placa
ilhada, como está desenhada, liga exatamente o circuito.

Saída (pasta ilhada/): o projeto KiCad, saida/ (renders PNG de cima e de baixo, SVG de cada face para imprimir em 1:1,
STEP e GLB) e a cópia do GLB para o painel web (server/web/src/modules/projeto/public/placa-ilhada-kicad.glb).

Uso: python3 veiculos/fiat-uno-vivace-2012/placa-pcb/gerar_kicad_ilhada.py
"""
import json
import math
import os
import shutil
import sys

os.environ['PCB_ILHADA'] = '1'
os.environ['PCB_VARIANTE'] = 'tja'
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gerar_kicad as gk   # noqa: E402

gp = gk.gp
P, W, H, OX, OY = gk.P, gk.W, gk.H, gk.OX, gk.OY
SAIDA, PROJ, LIB, FAB = gk.SAIDA, gk.PROJ, gk.LIB, gk.FAB
RAIZ = os.path.normpath(os.path.join(gk.AQUI, '..', '..', '..'))
PAINEL = os.path.join(RAIZ, 'server', 'web', 'src', 'modules', 'projeto', 'public')

ILHA_D, FURO = 1.8, 1.0          # ilha redonda da placa comprada e furo
T_PLACA = 1.6                    # fenolite
W_TRILHA = 0.8                   # fio estanhado (0,6 mm) com a solda
W_FIO = 0.3                      # trilha fina que só leva a ligação do fio isolado (o desenho é o modelo 3D)
FIO_D = 1.1                      # fio encapado de 24 AWG (diâmetro com a capa)
COR = {'J1': gp.YEL, 'J2': gp.BLU, 'J3': gp.RED, 'F1': gp.CYA, 'F2': gp.GRN, 'F3': gp.BLU, 'F5': gp.PUR, 'F6': gp.ORG}
FIO_N = {'J1': 1, 'J2': 2, 'J3': 3, 'F1': 4, 'F2': 5, 'F3': 6, 'F5': 7, 'F6': 8}
# Pinos de GND que ficam sem ligação na placa porque já são GND dentro do módulo (o desenho não os liga): a conferência
# da KiCad os aceita como exceção, com o motivo
DENTRO_DO_MODULO = {('U3', '4'): 'OUT- do RT8272: o mesmo GND do IN- dentro do módulo (só o IN- vai à placa)',
                    ('U1', '14'): 'GND de cima do ESP32 (com o GND do conector dos DS18B20, ligado a ele): o mesmo GND do pino de baixo, que vai à placa'}
# Peças vizinhas que ficam justas na placa ilhada (na PCB de fábrica elas mudaram de furo): cabem, com cuidado
JUSTAS = {frozenset(('F1', 'R5')): 'perna de baixo do R5 (D03) a cerca de 0,3 mm da parede do porta-fusível; o corpo do R5 fica a 2 mm dele',
          frozenset(('R6', 'C1')): 'disco do C1 (2,5 mm de espessura) quase encostado no corpo do R6 (linhas vizinhas)',
          **{frozenset(k): m for k, m in gk.TVS_JUSTAS.items()}}
JUSTAS_PARES = [(tuple(sorted(k)), m) for k, m in JUSTAS.items()] + [(tuple(sorted(k, reverse=True)), m) for k, m in JUSTAS.items()]


# ======================================================================= redes das trilhas e dos fios
def furos_dos_pinos():
    """(coluna, linha) → rede de cada pino de peça (os furos da placa ilhada)."""
    pinos = {}
    for p in gk.PARTS:
        if p['ref'] == 'U1':
            for num, (_, net) in p['pins'].items():
                i = int(num)
                cr = (i + 1, 2) if i <= 15 else (i - 14, 12)
                pinos[cr] = net
            continue
        cols = {'U2': [gp.TJA_PINS[k] for k in ('VCC', 'TX', 'RX', 'GND')],
                'U3': [gp.BUCK_PINS[k] for k in ('EN', 'IN-', 'IN+', 'OUT-', 'OUT+')],
                'F1': [gp.FUSE_PINS['IN'], gp.FUSE_PINS['OUT']],
                'J1': [gp.OBD_PADS[k] for k in ('16', '4', '5', '14')],
                'J2': [gp.CAN_HOLES['CANH'], gp.CAN_HOLES['CANL']],
                'J6': gp.LED_HEADER}.get(p['ref'])
        nums = {'J1': ['16', '4', '5', '14'], 'U3': ['1', '2', '3', '4', '5'], 'U2': ['1', '2', '3', '4'], 'F1': ['1', '2'],
                'J2': ['1', '2'], 'J6': ['1', '2', '3', '4', '5']}.get(p['ref'])
        if cols is None:   # peças de dois pinos e conectores dos sensores: pino 1 em 'at', o resto em linha
            if p['ref'] in ('J3', 'J4', 'J5'):
                c, r = p['at']
                cols, nums = [(c + i, r) for i in range(4)], ['1', '2', '3', '4']
            elif p['at2']:
                cols, nums = [p['at'], p['at2']], ['1', '2']
            else:
                cols, nums = [p['at']], ['1']
        for cr, num in zip(cols, nums):
            pinos[tuple(cr)] = p['pins'][num][1]
    return pinos


def redes_das_trilhas(pinos):
    """Rede de cada trilha de fio estanhado e de cada fio isolado. Trilhas que se tocam dividem a rede; uma trilha que
    toque duas redes diferentes é um erro do desenho."""
    trilhas = [('T', nome, pts) for nome, _, pts in gp.TRACKS]
    fios = [('J', nome, pts) for nome, _, pts, _ in gp.JUMPERS] + [('F', nome, pts) for nome, _, pts, _ in gp.BOTTOM_WIRES]
    furos = {}
    for k, (tipo, nome, pts) in enumerate(trilhas + fios):
        fs = gp.expand(pts) if tipo == 'T' else [tuple(pts[0]), tuple(pts[-1])]   # o fio isolado só encosta nas pontas
        furos[k] = {tuple(f) for f in fs}
    rede = {}
    for _ in range(10):
        mudou = False
        for k, fs in furos.items():
            achadas = {pinos[f] for f in fs if pinos.get(f)} | {rede[j] for j in furos if j in rede and j != k and furos[j] & fs}
            achadas.discard(None)
            if len(achadas) > 1:
                sys.exit(f'pare: {(trilhas + fios)[k][1]} junta as redes {sorted(achadas)}')
            if achadas and rede.get(k) != next(iter(achadas)):
                rede[k] = next(iter(achadas))
                mudou = True
        if not mudou:
            break
    sem = [(trilhas + fios)[k][1] for k in furos if k not in rede]
    if sem:
        sys.exit(f'pare: trilhas sem rede: {sem}')
    return [(t, nome, pts, rede[k], furos[k]) for k, (t, nome, pts) in enumerate(trilhas + fios)]


def camada_fio(tipo, nome):
    """Camada da trilha que leva a ligação de um fio isolado: F.Cu (por cima), In1.Cu (por baixo); o J2 cruza o J1 por
    cima da placa (fio encapado sobre fio encapado), então vai para a In2.Cu."""
    return 'I' if tipo == 'F' else ('I2' if nome == 'J2' else 'F')


def faixa(pts):
    """Caminho da trilha de ligação de um fio isolado: o do desenho deslocado meia grade (corre entre as fileiras de
    furos, porque na KiCad uma trilha sobre um furo metalizado encosta nele), com as pontas nos furos de verdade. O
    modelo 3D do fio segue o caminho exato do desenho."""
    if any(c != int(c) or r != int(r) for c, r in pts[1:-1]):
        return pts                     # F1 e F2 já correm entre os furos
    m = [(c + 0.5, r + 0.5) for c, r in pts]
    return [pts[0]] + m + [pts[-1]]


# ======================================================================= modelo 3D dos fios encapados
def modelo_fio(nome, pts, baixo):
    """Fio encapado ao longo dos pontos (coluna, linha), deitado na face de cima (J) ou de baixo (F), com as pontas
    descendo até o furo. Caixas em coordenadas da placa (o footprint do fio fica na origem da placa)."""
    cor = COR[nome]
    d = FIO_D
    z0 = -T_PLACA - d if baixo else 0.0
    m = f'Fio_{nome}'
    gk.BOXES.pop(m, None)
    xy = [gp.hp(c, r) for c, r in pts]
    for (x1, y1), (x2, y2) in zip(xy, xy[1:]):
        n = 1 if (abs(x1 - x2) < 1e-6 or abs(y1 - y2) < 1e-6) else 12   # trecho em diagonal: escadinha de caixas
        for i in range(n):
            ax, ay = x1 + (x2 - x1) * i / n, y1 + (y2 - y1) * i / n
            bx, by = x1 + (x2 - x1) * (i + 1) / n, y1 + (y2 - y1) * (i + 1) / n
            gk.box3(m, cor, min(ax, bx) - d / 2, min(ay, by) - d / 2, z0, abs(bx - ax) + d, abs(by - ay) + d, d)
    for x, y in (xy[0], xy[-1]):   # a ponta entra no furo (cobre aparente de 0,6 mm)
        gk.box3(m, '#b87333', x - 0.3, y - 0.3, -T_PLACA - (0.4 if not baixo else 0), 0.6, 0.6, T_PLACA + 0.4)
    return m


def write_fp_fios(rotas):
    d = os.path.join(SAIDA, f'{LIB}.pretty')
    d3 = os.path.join(SAIDA, f'{LIB}.3dshapes')
    for tipo, nome, pts, net, _ in rotas:
        if tipo == 'T':
            continue
        m = modelo_fio(nome, pts, tipo == 'F')
        fp = gk.Fp(m, f'Fio encapado {nome} ({"por baixo" if tipo == "F" else "por cima"} da placa): só o modelo 3D', ref_at=(0, 0), val_at=(0, 0))
        fp.model(f'${{KIPRJMOD}}/{LIB}.3dshapes/{m}.wrl')
        txt = fp.text_sexpr().replace('(attr through_hole)', '(attr board_only exclude_from_pos_files exclude_from_bom)')
        open(os.path.join(d, f'{m}.kicad_mod'), 'w').write(txt)
        gk.write_wrl(os.path.join(d3, f'{m}.wrl'), gk.BOXES[m])
        gk.write_step(os.path.join(d3, f'{m}.step'), m, gk.BOXES[m])


# ======================================================================= placa
def build_board(rotas, pinos):
    import pcbnew
    mm = pcbnew.FromMM
    V = lambda x, y: pcbnew.VECTOR2I(mm(OX + x), mm(OY + y))
    board = pcbnew.BOARD()
    ds = board.GetDesignSettings()
    ds.SetCopperLayerCount(4)       # F.Cu: fios por cima; In1.Cu: fios por baixo; B.Cu: ilhas e fio estanhado
    ds.SetBoardThickness(mm(T_PLACA))
    nets = {}

    def net(nome):
        if nome not in nets:
            ni = pcbnew.NETINFO_ITEM(board, nome)
            board.Add(ni)
            nets[nome] = ni
        return nets[nome]
    for n in gk.NETS:
        net(n)
    sh = pcbnew.PCB_SHAPE(board)
    sh.SetShape(pcbnew.SHAPE_T_RECT)
    sh.SetStart(V(0, 0))
    sh.SetEnd(V(W, H))
    sh.SetLayer(pcbnew.Edge_Cuts)
    sh.SetWidth(mm(0.1))
    board.Add(sh)

    # camadas de cada furo: a ilha embaixo; em cima e no meio só onde chega um fio isolado
    camadas = {cr: {'B'} for cr in ((c, r) for c in range(1, 19) for r in range(1, 25))}
    for tipo, nome, pts, _, _ in rotas:
        if tipo != 'T':
            for cr in (tuple(pts[0]), tuple(pts[-1])):
                camadas[cr].add(camada_fio(tipo, nome))

    def lset(cr):
        ls = pcbnew.LSET()
        for k in camadas[cr]:
            ls.AddLayer({'B': pcbnew.B_Cu, 'F': pcbnew.F_Cu, 'I': pcbnew.In1_Cu, 'I2': pcbnew.In2_Cu}[k])
        return ls

    # rede de cada furo: pinos e trilhas
    rede_furo = dict((cr, n) for cr, n in pinos.items() if n)
    for tipo, nome, pts, n, furos in rotas:
        if tipo == 'T':
            for cr in furos:
                rede_furo[cr] = n

    def cr_de(x, y):
        c, r = (x - gp.MX) / P + 1, (y - gp.MY) / P + 1
        assert abs(c - round(c)) < 0.01 and abs(r - round(r)) < 0.01, (x, y)
        return int(round(c)), int(round(r))

    libdir = os.path.join(SAIDA, f'{LIB}.pretty')
    usados = set()
    for p in gk.PARTS:
        fp = pcbnew.FootprintLoad(libdir, p['fp'])
        fp.SetFPID(pcbnew.LIB_ID(LIB, p['fp']))
        fp.SetReference(p['ref'])
        fp.SetValue(p['value'])
        fp.SetPath(pcbnew.KIID_PATH(f'/{gk.uid("sym", p["ref"])}'))
        n1, n2 = gk.PAD_REF.get(p['ref'], ('1', '2'))
        x1, y1 = gk.g(*p['at'])
        pads = {pd.GetNumber(): pd for pd in fp.Pads()}
        ang = 0.0
        if p['at2']:
            q1, q2 = pads[n1].GetPosition(), pads[n2].GetPosition()
            fx, fy = pcbnew.ToMM(q2.x - q1.x), pcbnew.ToMM(q2.y - q1.y)
            x2, y2 = gk.g(*p['at2'])
            ang = round((math.degrees(math.atan2(-(y2 - y1), x2 - x1)) - math.degrees(math.atan2(-fy, fx))) % 360, 3)
        fp.SetOrientationDegrees(ang)
        fp.SetPosition(V(0, 0))
        q1 = pads[n1].GetPosition()
        fp.SetPosition(pcbnew.VECTOR2I(mm(OX + x1) - (q1.x - mm(OX)), mm(OY + y1) - (q1.y - mm(OY))))
        for pd in fp.Pads():
            q = pd.GetPosition()
            cr = cr_de(pcbnew.ToMM(q.x) - OX, pcbnew.ToMM(q.y) - OY)
            assert cr not in usados, (p['ref'], cr)
            usados.add(cr)
            pn, n = p['pins'][pd.GetNumber()]
            if not n:
                pn = {num: nome for num, nome, *_ in gk.sym_pins(p['sym'])}[pd.GetNumber()]
                n = f'unconnected-({p["ref"]}-{pn}-Pad{pd.GetNumber()})'
            assert rede_furo.get(cr, n) == n, (p['ref'], cr, n, rede_furo.get(cr))
            pd.SetNet(net(n))
            # o furo da placa perfurada: ilha de 1,8 mm, furo de 1 mm (1,5 mm nos dois do porta-fusível)
            furo = gp.FUSE_DRILL if cr in (tuple(gp.FUSE_PINS['IN']), tuple(gp.FUSE_PINS['OUT'])) else FURO
            pd.SetShape(pcbnew.PAD_SHAPE_CIRCLE)
            pd.SetSize(pcbnew.VECTOR2I(mm(ILHA_D + (0.4 if furo > FURO else 0)), mm(ILHA_D + (0.4 if furo > FURO else 0))))
            pd.SetDrillSize(pcbnew.VECTOR2I(mm(furo), mm(furo)))
            pd.SetLayerSet(lset(cr))
        fp.Reference().SetVisible(False)
        board.Add(fp)

    # ilhas livres: um footprint só de placa (sem símbolo), um pad por furo, com a rede da trilha que passa nele
    grade = pcbnew.FOOTPRINT(board)
    grade.SetReference('PLACA')
    grade.SetValue('Placa ilhada 5 x 7 cm (18 x 24 furos)')
    grade.SetBoardOnly(True)
    grade.SetExcludedFromBOM(True)
    grade.SetExcludedFromPosFiles(True)
    grade.SetPosition(V(0, 0))
    grade.Reference().SetVisible(False)
    grade.Value().SetVisible(False)
    for c in range(1, 19):
        for r in range(1, 25):
            if (c, r) in usados:
                continue
            pd = pcbnew.PAD(grade)
            pd.SetNumber(f'{c}-{r}')
            pd.SetAttribute(pcbnew.PAD_ATTRIB_PTH)
            pd.SetShape(pcbnew.PAD_SHAPE_CIRCLE)
            pd.SetSize(pcbnew.VECTOR2I(mm(ILHA_D), mm(ILHA_D)))
            pd.SetDrillSize(pcbnew.VECTOR2I(mm(FURO), mm(FURO)))
            pd.SetPosition(V(*gk.g(c, r)))
            pd.SetLayerSet(lset((c, r)))
            if (c, r) in rede_furo:
                pd.SetNet(net(rede_furo[(c, r)]))
            grade.Add(pd)
    board.Add(grade)

    # trilhas de fio estanhado (B.Cu), fios por cima (F.Cu) e por baixo (In1.Cu), e o modelo 3D de cada fio
    for tipo, nome, pts, n, _ in rotas:
        layer = pcbnew.B_Cu if tipo == 'T' else {'F': pcbnew.F_Cu, 'I': pcbnew.In1_Cu, 'I2': pcbnew.In2_Cu}[camada_fio(tipo, nome)]
        for a, b in zip(*(lambda q: (q, q[1:]))(pts if tipo == 'T' else faixa(pts))):
            t = pcbnew.PCB_TRACK(board)
            t.SetStart(V(*gk.g(*a)))
            t.SetEnd(V(*gk.g(*b)))
            t.SetWidth(mm(W_TRILHA if tipo == 'T' else W_FIO))
            t.SetLayer(layer)
            t.SetNet(net(n))
            board.Add(t)
        if tipo != 'T':
            fp = pcbnew.FootprintLoad(libdir, f'Fio_{nome}')
            fp.SetFPID(pcbnew.LIB_ID(LIB, f'Fio_{nome}'))
            fp.SetReference(f'W{FIO_N[nome]}')   # J1 e J3 já são conectores
            fp.SetValue(f'fio {nome}')
            fp.SetBoardOnly(True)
            fp.SetPosition(V(0, 0))
            fp.Reference().SetVisible(False)
            fp.Value().SetVisible(False)
            board.Add(fp)

    # serigrafia: a numeração impressa na placa comprada e o nome de cada peça
    def texto(t, x, y, s=1.0, layer=pcbnew.F_SilkS):
        tx = pcbnew.PCB_TEXT(board)
        tx.SetText(t)
        tx.SetPosition(V(x, y))
        tx.SetLayer(layer)
        tx.SetTextSize(pcbnew.VECTOR2I(mm(s), mm(s)))
        tx.SetTextThickness(mm(max(0.12, s * 0.15)))
        if layer == pcbnew.B_SilkS:
            tx.SetMirrored(True)
        board.Add(tx)
    x_dir = gk.g(18, 1)[0] + 1.75
    for c in range(1, 19):
        letra = gp.silk_col(c)
        if letra:
            x, _ = gk.g(c, 1)
            texto(letra, x, gp.MY - 1.55, 0.9)
            texto(letra, x, gp.MY - 1.55, 0.9, pcbnew.B_SilkS)
    for r in range(1, 25):
        _, y = gk.g(1, r)
        texto(gp.silk_row(r), x_dir, y, 0.8)
        texto(gp.silk_row(r), x_dir, y, 0.8, pcbnew.B_SilkS)
    path = os.path.join(SAIDA, f'{PROJ}.kicad_pcb')
    board.Save(path)
    return path


def stackup(path):
    """Fenolite marrom, sem máscara de solda, ilhas estanhadas: as cores que o 3D da KiCad usa."""
    txt = open(path).read()
    if '(stackup' in txt:
        ini = txt.index('(stackup')
        nivel, i = 0, ini
        while True:
            if txt[i] == '(':
                nivel += 1
            elif txt[i] == ')':
                nivel -= 1
                if nivel == 0:
                    break
            i += 1
    else:   # placa nova: o pcbnew não grava o stackup; entra logo depois do "(setup"
        ini = txt.index('(setup') + len('(setup')
        i = ini - 1
        txt = txt[:ini] + '\n\t\t' + txt[ini:]
        ini += 3
        i = ini - 1
    dielet = T_PLACA - 4 * 0.035
    novo = ('(stackup\n'
            '\t\t\t(layer "F.SilkS" (type "Top Silk Screen") (color "White"))\n'
            '\t\t\t(layer "F.Mask" (type "Top Solder Mask") (color "#8D552400") (thickness 0.001))\n'
            '\t\t\t(layer "F.Cu" (type "copper") (thickness 0.035))\n'
            f'\t\t\t(layer "dielectric 1" (type "core") (color "#8D5524") (thickness {dielet / 3:.4f}) (material "FR1") (epsilon_r 4.5) (loss_tangent 0.02))\n'
            '\t\t\t(layer "In1.Cu" (type "copper") (thickness 0.035))\n'
            f'\t\t\t(layer "dielectric 2" (type "prepreg") (color "#8D5524") (thickness {dielet / 3:.4f}) (material "FR1") (epsilon_r 4.5) (loss_tangent 0.02))\n'
            '\t\t\t(layer "In2.Cu" (type "copper") (thickness 0.035))\n'
            f'\t\t\t(layer "dielectric 3" (type "core") (color "#8D5524") (thickness {dielet / 3:.4f}) (material "FR1") (epsilon_r 4.5) (loss_tangent 0.02))\n'
            '\t\t\t(layer "B.Cu" (type "copper") (thickness 0.035))\n'
            '\t\t\t(layer "B.Mask" (type "Bottom Solder Mask") (color "#8D552400") (thickness 0.001))\n'
            '\t\t\t(layer "B.SilkS" (type "Bottom Silk Screen") (color "White"))\n'
            '\t\t\t(copper_finish "HAL SnPb")\n'
            '\t\t\t(dielectric_constraints no)\n'
            '\t\t)')
    open(path, 'w').write(txt[:ini] + novo + txt[i + 1:])


def write_rules():
    """Regras da placa perfurada: os fios isolados passam por cima dos furos (é fio encapado), e as ilhas são as da
    placa comprada (anel de 0,4 mm)."""
    pro = os.path.join(SAIDA, f'{PROJ}.kicad_pro')
    d = json.load(open(pro))
    r = d['board']['design_settings']['rules']
    r.update({'min_through_hole_diameter': 0.8, 'min_hole_to_hole': 0.25, 'min_copper_edge_clearance': 0.3})
    # as ilhas da placa perfurada (1,8 mm, furo de 1 mm) trocam as dos footprints da biblioteca de propósito
    d['board']['design_settings']['rule_severities'] = {'lib_footprint_mismatch': 'ignore', 'lib_footprint_issues': 'ignore'}
    d['net_settings']['classes'] = [dict(c, track_width=W_TRILHA) for c in d['net_settings']['classes']]
    json.dump(d, open(pro, 'w'), indent=2)
    open(os.path.join(SAIDA, f'{PROJ}.kicad_dru'), 'w').write(
        '(version 1)\n'
        '(rule "Fio estanhado: pelo menos 0,6 mm"\n  (layer "B.Cu")\n  (constraint track_width (min 0.6mm)))\n'
        '(rule "Fios isolados: encapados, passam por cima dos furos"\n  (layer "F.Cu")\n'
        '  (constraint hole_clearance (min 0mm))\n  (severity ignore))\n'
        '(rule "Fios isolados por baixo: encapados, passam por baixo dos furos"\n  (layer "In1.Cu")\n'
        '  (constraint hole_clearance (min 0mm))\n  (severity ignore))\n'
        + ''.join(f'(rule "Justas na placa ilhada: {a} e {b}"\n  (condition "A.Reference == \'{a}\' && B.Reference == \'{b}\'")\n'
                  f'  (constraint courtyard_clearance (min 0mm))\n  (severity ignore))\n# {m}\n'
                  for (a, b), m in JUSTAS_PARES))


def excecoes(problemas):
    """Grava no projeto, como exceção do DRC (com o motivo em MOTIVOS), cada ligação que falta só porque o pino é GND
    dentro do módulo e cada par de peças que fica justo na placa ilhada; roda o DRC de novo. O resto continua erro."""
    import pcbnew
    b = pcbnew.LoadBoard(os.path.join(SAIDA, f'{PROJ}.kicad_pcb'))
    uuid_pad, uuid_fp = {}, {}
    for fp in b.GetFootprints():
        uuid_fp[fp.m_Uuid.AsString()] = fp.GetReference()
        for pd in fp.Pads():
            uuid_pad[pd.m_Uuid.AsString()] = (fp.GetReference(), pd.GetNumber())
    # fio estanhado ligado a um desses pinos (o GND do conector dos DS18B20 chega ao GND de cima do ESP32): a mesma exceção
    ilha = {}
    trilhas = [t for t in b.GetTracks() if t.GetClass() == 'PCB_TRACK']
    for ref, num in DENTRO_DO_MODULO:
        pos = b.FindFootprintByReference(ref).FindPadByNumber(num).GetPosition()
        pontos, mudou = {(pos.x, pos.y)}, True
        while mudou:
            mudou = False
            for t in trilhas:
                u = t.m_Uuid.AsString()
                a, e = (t.GetStart().x, t.GetStart().y), (t.GetEnd().x, t.GetEnd().y)
                if u not in ilha and (a in pontos or e in pontos):
                    ilha[u] = (ref, num)
                    pontos |= {a, e}
                    mudou = True
    exc = []
    for v in problemas:
        itens = v.get('items', [])
        if len(itens) != 2:
            continue
        motivo = None
        if v['type'] == 'unconnected_items':
            motivo = next((DENTRO_DO_MODULO[a] for a in (uuid_pad.get(i['uuid'], ilha.get(i['uuid'])) for i in itens) if a in DENTRO_DO_MODULO), None)
        elif v['type'] == 'courtyards_overlap':
            motivo = JUSTAS.get(frozenset(uuid_fp.get(i['uuid']) for i in itens))
        if motivo:
            pos = itens[0]['pos']
            exc.append(('|'.join([v['type'], str(round(pos['x'] * 1e6)), str(round(pos['y'] * 1e6)), itens[0]['uuid'],
                                  itens[1]['uuid']]), motivo))
    pro = os.path.join(SAIDA, f'{PROJ}.kicad_pro')
    d = json.load(open(pro))
    d['board']['design_settings']['drc_exclusions'] = [k for k, _ in exc]
    json.dump(d, open(pro, 'w'), indent=2)
    MOTIVOS.clear()
    MOTIVOS.extend(m for _, m in exc)
    return gk.erc_drc()


MOTIVOS = []


def pendentes(lista):
    return [v for v in lista if not v.get('excluded')]


# ======================================================================= saída
def placa_visual():
    """Cópia da placa só para as imagens e o 3D: sem as trilhas finas que levam a ligação dos fios isolados (elas correm
    meia grade ao lado do fio, só para a conferência). O fio aparece pelo modelo 3D, no caminho exato do desenho."""
    import pcbnew
    b = pcbnew.LoadBoard(os.path.join(SAIDA, f'{PROJ}.kicad_pcb'))
    for t in list(b.GetTracks()):
        if t.GetLayer() in (pcbnew.F_Cu, pcbnew.In1_Cu, pcbnew.In2_Cu):
            b.Remove(t)
    nome = f'_{PROJ}-visual.kicad_pcb'
    b.Save(os.path.join(SAIDA, nome))
    return nome


def exportar():
    import gzip
    import vrml_glb
    shutil.rmtree(FAB, ignore_errors=True)
    os.makedirs(FAB)
    cli = gk.cli
    pcb = placa_visual()
    try:
        for lado in ('top', 'bottom'):
            cli('pcb', 'render', '--quality', 'high', '--side', lado, '-w', '1800', '-h', '1300', '--background', 'opaque',
                '--zoom', '1.15', '-o', os.path.join(FAB, f'render-{lado}.png'), pcb)
        cli('pcb', 'render', '--quality', 'high', '--rotate', '-35,0,30', '-w', '1800', '-h', '1300', '--background', 'opaque',
            '-o', os.path.join(FAB, 'render-perspectiva.png'), pcb)
        # 1:1 para imprimir: a face de baixo espelhada (como se vê ao soldar) e a de cima
        cli('pcb', 'export', 'svg', '--layers', 'B.Cu,B.SilkS,Edge.Cuts', '--mode-single', '--mirror', '--fit-page-to-board',
            '--exclude-drawing-sheet', '-o', os.path.join(FAB, 'face-de-baixo-1x1.svg'), pcb)
        cli('pcb', 'export', 'svg', '--layers', 'F.SilkS,F.Fab,Edge.Cuts', '--mode-single', '--fit-page-to-board',
            '--exclude-drawing-sheet', '-o', os.path.join(FAB, 'face-de-cima-1x1.svg'), pcb)
        r = cli('pcb', 'export', 'step', '--subst-models', '--force', '-o', os.path.join(FAB, f'{PROJ}.step'), pcb)
        faltando = [l for l in (r.stdout + r.stderr).splitlines() if 'not found' in l.lower() or 'could not' in l.lower()]
        # GLB com as cores: pelo VRML da KiCad (o GLB dela deixa as peças sem cor)
        wrl = os.path.join(SAIDA, f'_{PROJ}.wrl')
        r = cli('pcb', 'export', 'vrml', '--units', 'mm', '--force', '-o', wrl, pcb)
        faltando += [l for l in (r.stdout + r.stderr).splitlines() if 'not found' in l.lower() or 'could not' in l.lower()]
        glb = os.path.join(FAB, f'{PROJ}.glb')
        _, ncores, ntri = vrml_glb.converter(wrl, glb)
        os.remove(wrl)
        print(f'GLB: {os.path.getsize(glb) / 1e6:.1f} MB, {ncores} cores, {ntri} triângulos')
    finally:
        for ext in ('.kicad_pcb', '.kicad_prl', '.kicad_pro'):
            q = os.path.join(SAIDA, pcb[:-10] + ext)
            if os.path.exists(q):
                os.remove(q)
    # painel web: o GLB e a cópia já comprimida (o servidor manda a .gz para quem aceita gzip)
    dados = open(glb, 'rb').read()
    open(os.path.join(PAINEL, 'placa-ilhada-kicad.glb'), 'wb').write(dados)
    with gzip.GzipFile(os.path.join(PAINEL, 'placa-ilhada-kicad.glb.gz'), 'wb', 9, mtime=0) as z:
        z.write(dados)
    return faltando


def main():
    os.makedirs(SAIDA, exist_ok=True)
    pinos = furos_dos_pinos()
    rotas = redes_das_trilhas(pinos)
    gk.write_symbol_lib()
    gk.write_fp_lib()
    write_fp_fios(rotas)
    gk.write_project()
    gk.write_schematic()
    path = build_board(rotas, pinos)
    stackup(path)
    write_rules()                # depois de salvar a placa (o pcbnew regrava o .kicad_pro)
    ev, dv, un, par = gk.erc_drc()
    ev, dv, un, par = excecoes(dv + un)
    dv, un = pendentes(dv), pendentes(un)
    print(f'exceções com motivo ({len(MOTIVOS)}):', *MOTIVOS, sep='\n  ')
    print(f'ERC: {len(ev)} violações; DRC: {len(dv)} violações, {len(un)} sem ligação, {len(par)} de paridade')
    for v in (ev + dv + un + par)[:60]:
        print('  ', v.get('type'), v.get('severity'), v.get('description'),
              [(i.get('description'), i.get('pos')) for i in v.get('items', [])][:2])
    if ev or dv or un or par:
        sys.exit('pare: ERC ou DRC com violações')
    faltando = exportar()
    if faltando:
        print('modelos 3D faltando:', faltando)
    print('saida/:', ', '.join(sorted(os.listdir(FAB))))


if __name__ == '__main__':
    main()
