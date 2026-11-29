"""VRML 2.0 exportado pela KiCad → GLB (glTF binário) com as cores das peças.

O GLB que a própria KiCad 9 exporta perde as cores dos modelos 3D (todas as peças ficam cinza). O VRML dela guarda: este
conversor lê o subconjunto que a KiCad escreve (Transform, Shape, Appearance, Material, IndexedFaceSet, Coordinate,
Normal, DEF/USE), leva tudo às coordenadas do mundo e junta os triângulos por material (uma malha por cor).

Eixos: no VRML da KiCad, x à direita, y para cima na placa e z saindo da face de cima; no glTF, y para cima. Então
(x, y, z) → (x, z, −y). Unidade do glTF: metro.
"""
import json
import math
import re
import struct

import numpy as np

TOKEN = re.compile(r'"[^"]*"|[{}\[\],]|[^\s{}\[\],]+')


def _tokens(texto):
    texto = re.sub(r'#[^\n]*', '', texto)
    return [t for t in TOKEN.findall(texto) if t != ',']


class _Leitor:
    def __init__(self, texto):
        self.t = _tokens(texto)
        self.i = 0
        self.defs = {}

    def prox(self):
        tok = self.t[self.i]
        self.i += 1
        return tok

    def olha(self):
        return self.t[self.i] if self.i < len(self.t) else None

    def no(self):
        """Lê um nó (com DEF/USE): dict {'_tipo': ..., campos...}."""
        tok = self.prox()
        if tok == 'USE':
            return self.defs[self.prox()]
        nome = None
        if tok == 'DEF':
            nome = self.prox()
            tok = self.prox()
        tipo = tok
        assert self.prox() == '{', tipo
        no = {'_tipo': tipo}
        if nome:
            self.defs[nome] = no
        while self.olha() != '}':
            campo = self.prox()
            no[campo] = self.valor()
        self.prox()
        return no

    def _num(self, tok):
        try:
            return float(tok)
        except ValueError:
            return None

    def valor(self):
        tok = self.olha()
        if tok == '[':
            self.prox()
            itens = []
            while self.olha() != ']':
                if self._num(self.olha()) is not None:
                    itens.append(float(self.prox()))
                else:
                    itens.append(self.no())
            self.prox()
            return itens
        if tok in ('TRUE', 'FALSE'):
            self.prox()
            return tok == 'TRUE'
        if tok in ('DEF', 'USE') or (self.i + 1 < len(self.t) and self.t[self.i + 1] == '{'):
            return self.no()
        nums = []
        while self.olha() is not None and self._num(self.olha()) is not None:
            nums.append(float(self.prox()))
        if nums:
            return nums
        return self.prox()


def _rot(eixo_angulo):
    x, y, z, a = eixo_angulo
    n = math.sqrt(x * x + y * y + z * z) or 1.0
    x, y, z = x / n, y / n, z / n
    c, s, t = math.cos(a), math.sin(a), 1 - math.cos(a)
    m = np.eye(4)
    m[:3, :3] = [[t * x * x + c, t * x * y - s * z, t * x * z + s * y],
                 [t * x * y + s * z, t * y * y + c, t * y * z - s * x],
                 [t * x * z - s * y, t * y * z + s * x, t * z * z + c]]
    return m


def _mat_transform(no):
    def tr(v):
        m = np.eye(4)
        m[:3, 3] = v
        return m
    c = np.array(no.get('center', [0, 0, 0]))
    s = np.diag(list(no.get('scale', [1, 1, 1])) + [1])
    so = _rot(no.get('scaleOrientation', [0, 0, 1, 0]))
    return tr(no.get('translation', [0, 0, 0])) @ tr(c) @ _rot(no.get('rotation', [0, 0, 1, 0])) @ so @ s @ so.T @ tr(-c)


def ler_vrml(texto, escala=1.0):
    """{chave do material: (material, [posições Nx3], [normais Nx3])} no mundo, em glTF (y para cima), em metros."""
    leitor = _Leitor(texto)
    raizes = []
    while leitor.olha() is not None:
        raizes.append(leitor.no())
    grupos = {}

    def visita(no, m):
        tipo = no['_tipo']
        if tipo in ('Transform', 'Group'):
            m2 = m @ _mat_transform(no) if tipo == 'Transform' else m
            for f in no.get('children', []):
                visita(f, m2)
        elif tipo == 'Shape':
            geo = no.get('geometry')
            if not geo or geo['_tipo'] != 'IndexedFaceSet':
                return
            mat = (no.get('appearance') or {}).get('material') or {}
            cor = tuple(round(v, 3) for v in mat.get('diffuseColor', [0.8, 0.8, 0.8]))
            transp = round((mat.get('transparency') or [0])[0], 3)
            brilho = round((mat.get('shininess') or [0.2])[0], 2)
            esp = tuple(round(v, 2) for v in mat.get('specularColor', [0, 0, 0]))
            chave = (cor, transp, brilho, esp)
            pts = np.array(geo['coord']['point'], dtype=np.float64).reshape(-1, 3)
            idx = [int(v) for v in geo['coordIndex']]
            nrm = None
            if geo.get('normal') and geo.get('normalPerVertex', True) and 'normalIndex' not in geo:
                nrm = np.array(geo['normal']['vector'], dtype=np.float64).reshape(-1, 3)
            tri = []
            face = []
            for v in idx + [-1]:
                if v < 0:
                    for k in range(1, len(face) - 1):
                        tri += [face[0], face[k], face[k + 1]]
                    face = []
                else:
                    face.append(v)
            if not tri:
                return
            tri = np.array(tri)
            p = np.c_[pts[tri], np.ones(len(tri))] @ m.T
            p = p[:, :3]
            if nrm is not None and len(nrm) == len(pts):
                n = nrm[tri] @ np.linalg.inv(m[:3, :3]).T
            else:   # normal da face
                a, b, c = p[0::3], p[1::3], p[2::3]
                n = np.repeat(np.cross(b - a, c - a), 3, axis=0)
            n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
            if np.linalg.det(m[:3, :3]) < 0:   # espelhado: inverte a ordem dos vértices
                p = p.reshape(-1, 3, 3)[:, ::-1].reshape(-1, 3)
                n = n.reshape(-1, 3, 3)[:, ::-1].reshape(-1, 3)
            g = grupos.setdefault(chave, ([], []))
            g[0].append(p)
            g[1].append(n)
        else:
            for v in no.values():
                if isinstance(v, dict):
                    visita(v, m)
    for r in raizes:
        visita(r, np.eye(4))
    out = {}
    eixo = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]], dtype=np.float64)   # (x, y, z) → (x, z, −y)
    for chave, (ps, ns) in grupos.items():
        p = np.concatenate(ps) @ eixo.T * escala
        n = np.concatenate(ns) @ eixo.T
        out[chave] = (p, n)
    return out


def escrever_glb(grupos, caminho, gerador='vrml_glb.py'):
    """Uma malha por material; vértices sem índice compartilhado (cada triângulo com a normal do VRML)."""
    bin_ = bytearray()
    accessors, views, meshes, materiais, nos = [], [], [], [], []

    def anexa(arr, alvo):
        while len(bin_) % 4:
            bin_.append(0)
        off = len(bin_)
        b = arr.astype(np.float32).tobytes()
        bin_.extend(b)
        views.append({'buffer': 0, 'byteOffset': off, 'byteLength': len(b), 'target': alvo})
        return len(views) - 1

    for i, ((cor, transp, brilho, esp), (p, n)) in enumerate(sorted(grupos.items())):
        # vértices repetidos viram índices (mesma posição e normal): o arquivo fica bem menor
        chave = np.round(np.c_[p, n], 6)
        unicos, inv = np.unique(chave, axis=0, return_inverse=True)
        p_u, n_u = unicos[:, :3], unicos[:, 3:]
        vp = anexa(p_u, 34962)
        vn = anexa(n_u, 34962)
        accessors.append({'bufferView': vp, 'componentType': 5126, 'count': len(p_u), 'type': 'VEC3',
                          'min': p_u.min(axis=0).tolist(), 'max': p_u.max(axis=0).tolist()})
        accessors.append({'bufferView': vn, 'componentType': 5126, 'count': len(n_u), 'type': 'VEC3'})
        ind = inv.reshape(-1).astype(np.uint32)
        while len(bin_) % 4:
            bin_.append(0)
        off = len(bin_)
        bin_.extend(ind.tobytes())
        views.append({'buffer': 0, 'byteOffset': off, 'byteLength': ind.nbytes, 'target': 34963})
        accessors.append({'bufferView': len(views) - 1, 'componentType': 5125, 'count': len(ind), 'type': 'SCALAR'})
        # metal sem mapa de ambiente fica quase preto no WebGL: só um toque de metal nos pinos, ilhas e trilhas
        metal = 0.35 if (min(esp) > 0.4 and brilho > 0.3) else 0.0
        lin = [round(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4, 5) for c in cor]   # glTF: cor linear
        mat = {'name': f'cor_{i}', 'pbrMetallicRoughness': {'baseColorFactor': [*lin, 1 - transp], 'metallicFactor': metal,
                                                           'roughnessFactor': round(max(0.15, 1 - brilho), 2)},
               'doubleSided': True}
        if transp > 0.01:
            mat['alphaMode'] = 'BLEND'
        materiais.append(mat)
        meshes.append({'name': f'cor_{i}', 'primitives': [{'attributes': {'POSITION': len(accessors) - 3, 'NORMAL': len(accessors) - 2},
                                                           'indices': len(accessors) - 1, 'material': i, 'mode': 4}]})
        nos.append({'mesh': i, 'name': f'cor_{i}'})
    js = {'asset': {'version': '2.0', 'generator': gerador}, 'scene': 0,
          'scenes': [{'nodes': list(range(len(nos)))}], 'nodes': nos, 'meshes': meshes, 'materials': materiais,
          'accessors': accessors, 'bufferViews': views, 'buffers': [{'byteLength': len(bin_)}]}
    jb = json.dumps(js, separators=(',', ':')).encode()
    jb += b' ' * (-len(jb) % 4)
    while len(bin_) % 4:
        bin_.append(0)
    total = 12 + 8 + len(jb) + 8 + len(bin_)
    with open(caminho, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, total))
        f.write(struct.pack('<I4s', len(jb), b'JSON') + jb)
        f.write(struct.pack('<I4s', len(bin_), b'BIN\x00') + bytes(bin_))
    return total


def converter(vrml, glb, unidade_mm=True):
    grupos = ler_vrml(open(vrml, encoding='utf-8', errors='replace').read(), 0.001 if unidade_mm else 0.0254)
    return escrever_glb(grupos, glb), len(grupos), sum(len(p) // 3 for p, _ in grupos.values())
