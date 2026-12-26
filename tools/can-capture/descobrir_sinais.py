#!/usr/bin/env python3
"""Descoberta de sinais da rede CAN: compara cada pedaço dos quadros com as leituras do OBD.

Lê as gravações de diagnóstico do app (.jsonl, .jsonl.gz, os .zip exportados ou pastas, como o inventario.py): os
quadros do ESP32 (eventos "esp32") e as leituras de referência das amostras do app (eventos "snapshot", campo
"readings": rotação, velocidade, temperatura da água, tensão...). Para cada ID, testa como sinal cada byte (8 bits) e
cada par de bytes (16 bits, nas duas ordens), sem e com sinal:

1. descarta o que fica parado e o que anda como contador (sobe de um em um a cada quadro, com a volta);
2. pega o valor do quadro em cada instante de uma referência, com atrasos de -2 a +2 s, e mede a correlação de
   Spearman (só a ordem dos valores: vale também para sinal não linear); atraso positivo = o quadro vem depois do OBD;
3. nos melhores, ajusta referência = escala × bruto + deslocamento (mínimos quadrados) e dá o R².

Método do CSS Electronics (correlação por postos com busca de atraso contra uma referência do OBD, contadores fora),
reescrito aqui só com a biblioteca padrão. A saída é uma tabela por referência e, com --dbc, um arquivo DBC com o
melhor candidato de cada referência acima do limite, para importar na página DBC do painel (/projeto/perfis/dbc) e
conferir. Correlação não é prova: confira cada sinal no Roteiro de captura antes de pôr no perfil. Leituras que mudam
devagar e sempre para o mesmo lado (temperatura do ar admitido subindo na viagem) parecem com qualquer outra coisa que
também sobe devagar; nelas, desconfie e compare em várias gravações.

Não grava valores dos quadros: só a posição, a correlação, a escala e o deslocamento. Só lê os arquivos.

Uso:
    python3 tools/can-capture/descobrir_sinais.py GRAVAÇÕES... [--ref rpm --ref speed_obd_kmh] [--min 0.9]
        [--top 5] [--dbc candidatos.dbc]
"""
import argparse
import bisect
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from inventario import parse_frame, recordings  # noqa: E402

# Leituras do OBD (ids do perfil) usadas como referência quando --ref não é dado. Ficam de fora as que o app tira da
# própria rede CAN (can_*, nível do tanque, hodômetro): comparar a rede com ela mesma só acharia o que já se sabe.
REFS = ("rpm", "speed", "coolant_temp", "battery_volts", "throttle", "map", "intake_temp", "engine_load")
# -2 a +2 s, a cada 0,25 s; o zero primeiro, para descartar logo o que não tem relação
LAGS_S = sorted((x / 4 for x in range(-8, 9)), key=abs)
MIN_POINTS = 30
SCREEN = 0.5   # |rho| no atraso zero para valer a busca de atraso


def load(paths):
    """Quadros por ID [(t_ms, bytes)] e referências por nome [(t_ms, valor)], de todas as gravações, em ordem de tempo."""
    frames, refs = {}, {}
    for _name, lines in recordings(paths):
        for raw in lines:
            if '"esp32"' not in raw and '"snapshot"' not in raw:
                continue
            try:
                ev = json.loads(raw)
            except ValueError:
                continue
            t = ev.get("t")
            if not isinstance(t, (int, float)):
                continue
            if ev.get("type") == "esp32":
                f = parse_frame(str(ev.get("l", "")))
                if f:
                    frames.setdefault(f[0], []).append((t, f[1]))
            elif ev.get("type") == "snapshot":
                for k, v in (ev.get("readings") or {}).items():
                    if isinstance(v, (int, float)) and math.isfinite(v):
                        refs.setdefault(k, []).append((t, float(v)))
    for d in (frames, refs):
        for k in d:
            d[k].sort(key=lambda x: x[0])
    return frames, refs


def candidates(length):
    """(nome, início, bits, ordem, com sinal, função bytes→valor) de um quadro com [length] bytes."""
    out = []
    for b in range(length):
        out.append((f"b{b}", b, 8, "le", False, lambda d, b=b: d[b]))
    for b in range(length - 1):
        out.append((f"b{b}-{b + 1} BE", b, 16, "be", False, lambda d, b=b: (d[b] << 8) | d[b + 1]))
        out.append((f"b{b}-{b + 1} LE", b, 16, "le", False, lambda d, b=b: d[b] | (d[b + 1] << 8)))
        out.append((f"b{b}-{b + 1} BE±", b, 16, "be", True, lambda d, b=b: _signed((d[b] << 8) | d[b + 1])))
        out.append((f"b{b}-{b + 1} LE±", b, 16, "le", True, lambda d, b=b: _signed(d[b] | (d[b + 1] << 8))))
    return out


def _signed(v):
    return v - 0x10000 if v & 0x8000 else v


def is_counter(values, bits):
    """Contador: muda em quase todo quadro, sempre pelo mesmo passo (com a volta no fim da faixa)."""
    if len(values) < 10:
        return False
    mod = 1 << bits
    steps = [(b - a) % mod for a, b in zip(values, values[1:])]
    moving = [s for s in steps if s]
    if len(moving) < 0.9 * len(steps):
        return False
    common = max(set(moving), key=moving.count)
    return moving.count(common) >= 0.9 * len(moving) and common in (1, mod - 1, 2, 4, 16)


def ranks(xs):
    """Postos com empate pela média (para o Spearman)."""
    order = sorted(range(len(xs)), key=xs.__getitem__)
    r = [0.0] * len(xs)
    i = 0
    while i < len(order):
        j = i
        while j + 1 < len(order) and xs[order[j + 1]] == xs[order[i]]:
            j += 1
        avg = (i + j) / 2 + 1
        for k in range(i, j + 1):
            r[order[k]] = avg
        i = j + 1
    return r


def pearson(xs, ys):
    n = len(xs)
    if n < 3:
        return None
    mx, my = sum(xs) / n, sum(ys) / n
    sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    sxx = sum((x - mx) ** 2 for x in xs)
    syy = sum((y - my) ** 2 for y in ys)
    if sxx <= 0 or syy <= 0:
        return None
    return sxy / math.sqrt(sxx * syy)


def spearman(xs, ys):
    return pearson(ranks(xs), ranks(ys))


def sample(times, values, at):
    """Último valor do quadro até cada instante de [at]; None antes do primeiro ou com mais de 2 s sem quadro."""
    out = []
    for t in at:
        i = bisect.bisect_right(times, t) - 1
        out.append(values[i] if i >= 0 and t - times[i] <= 2000 else None)
    return out


def fit(raw, ref):
    """referência = escala × bruto + deslocamento (mínimos quadrados): (escala, deslocamento, R²)."""
    n = len(raw)
    mx, my = sum(raw) / n, sum(ref) / n
    sxx = sum((x - mx) ** 2 for x in raw)
    if sxx <= 0:
        return None
    a = sum((x - mx) * (y - my) for x, y in zip(raw, ref)) / sxx
    b = my - a * mx
    ss_res = sum((y - (a * x + b)) ** 2 for x, y in zip(raw, ref))
    ss_tot = sum((y - my) ** 2 for y in ref)
    r2 = 1 - ss_res / ss_tot if ss_tot > 0 else 0.0
    return a, b, r2


def nice(v):
    """Arredonda para 3 algarismos significativos (escala e deslocamento legíveis no DBC)."""
    if v == 0 or not math.isfinite(v):
        return 0.0
    return round(v, 2 - int(math.floor(math.log10(abs(v)))))


def discover(frames, refs, names=REFS, min_points=MIN_POINTS):
    """Candidatos por referência, do melhor para o pior: dicts com id, nome, posição, rho, atraso, escala, R²."""
    found = {}
    for ref in names:
        series = refs.get(ref)
        if not series or len(series) < min_points:
            continue
        rt = [t for t, _ in series]
        rv = [v for _, v in series]
        if max(rv) == min(rv):
            continue
        rows = []
        for can_id, fr in frames.items():
            if len(fr) < min_points:
                continue
            length = min(len(d) for _, d in fr)
            times = [t for t, _ in fr]
            for name, start, bits, order, signed, get in candidates(length):
                vals = [get(d) for _, d in fr]
                if max(vals) == min(vals) or is_counter(vals, bits):
                    continue
                best = None
                for lag in LAGS_S:
                    got = sample(times, vals, [t + lag * 1000 for t in rt])
                    pairs = [(x, y) for x, y in zip(got, rv) if x is not None]
                    if len(pairs) < min_points:
                        continue
                    xs, ys = zip(*pairs)
                    if max(xs) == min(xs):
                        continue
                    rho = spearman(list(xs), list(ys))
                    if rho is None:
                        continue
                    if best is None or abs(rho) > abs(best[0]):
                        best = (rho, lag, list(xs), list(ys))
                    if lag == 0 and abs(rho) < SCREEN:
                        break   # sem relação no atraso zero: não vale buscar os outros
                if best is None or abs(best[0]) < SCREEN:
                    continue
                f = fit(best[2], best[3])
                if f is None:
                    continue
                rows.append({
                    "id": can_id, "signal": name, "start": start, "bits": bits, "order": order, "signed": signed,
                    "rho": best[0], "lag_s": best[1], "scale": nice(f[0]), "offset": nice(f[1]), "r2": f[2],
                    "points": len(best[2]),
                })
        found[ref] = simplest(rows)
    return found


def simplest(rows):
    """Do melhor para o pior, sem o par de bytes que não ganha do byte sozinho que ele contém (o mesmo sinal, maior)."""
    rows = sorted(rows, key=lambda r: (-abs(r["rho"]), r["bits"], -r["r2"]))
    byte = {(r["id"], r["start"]): abs(r["rho"]) for r in rows if r["bits"] == 8}
    plain = {(r["id"], r["start"], r["order"]): abs(r["rho"]) for r in rows if r["bits"] == 16 and not r["signed"]}
    out = []
    for r in rows:
        # Com sinal só fica se ganhar da mesma posição sem sinal (nunca passou da metade da faixa: é o mesmo valor)
        if r["signed"] and abs(r["rho"]) <= plain.get((r["id"], r["start"], r["order"]), 0) + 0.001:
            continue
        if r["bits"] == 16:
            inner = max(byte.get((r["id"], r["start"]), 0), byte.get((r["id"], r["start"] + 1), 0))
            if abs(r["rho"]) <= inner + 0.01:
                continue
        out.append(r)
    return out


def dbc_start(row):
    """Bit inicial no DBC: Intel (@1) é o bit menos significativo; Motorola (@0), o mais significativo."""
    if row["order"] == "le" or row["bits"] == 8:
        return row["start"] * 8
    return row["start"] * 8 + 7


def dbc(found, minimum):
    """DBC com o melhor candidato de cada referência com |rho| ≥ [minimum] (um sinal por posição)."""
    by_id, used = {}, set()
    for ref, rows in found.items():
        for row in rows:
            if abs(row["rho"]) < minimum:
                break
            key = (row["id"], row["start"], row["bits"], row["order"])
            if key in used:
                continue
            used.add(key)
            by_id.setdefault(row["id"], []).append((ref, row))
            break
    out = ['VERSION ""', "", "NS_ :", "", "BS_:", "", "BU_:", ""]
    for can_id in sorted(by_id):
        length = max(r["start"] + r["bits"] // 8 for _, r in by_id[can_id])
        out.append(f"BO_ {can_id} ID{can_id:03X}: {max(length, 1)} Vector__XXX")
        for ref, r in by_id[can_id]:
            endian = "1" if r["order"] == "le" or r["bits"] == 8 else "0"
            sign = "-" if r["signed"] else "+"
            out.append(f' SG_ {ref}_cand : {dbc_start(r)}|{r["bits"]}@{endian}{sign} ({r["scale"]},{r["offset"]}) [0|0] "" Vector__XXX')
        out.append("")
    out.append('CM_ "Candidatos achados por correlação com o OBD (descobrir_sinais.py): conferir no Roteiro antes de usar.";')
    return "\n".join(out) + "\n"


def report(found, top, out=sys.stdout):
    for ref, rows in found.items():
        print(f"\n## {ref}", file=out)
        if not rows:
            print("  nenhum candidato", file=out)
            continue
        print("  ID     posição       rho    atraso  escala      deslocamento  R²     pontos", file=out)
        for r in rows[:top]:
            print(f"  0x{r['id']:03X}  {r['signal']:<12} {r['rho']:+.3f}  {r['lag_s']:+.2f}s  {r['scale']:<10g}  {r['offset']:<12g}  {r['r2']:.3f}  {r['points']}", file=out)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("paths", nargs="+", help="gravações do app (.jsonl, .jsonl.gz, .zip ou pastas)")
    ap.add_argument("--ref", action="append", help=f"leitura de referência (padrão: {', '.join(REFS)})")
    ap.add_argument("--top", type=int, default=5, help="candidatos mostrados por referência")
    ap.add_argument("--min", type=float, default=0.9, help="|rho| mínimo para entrar no DBC")
    ap.add_argument("--dbc", help="grava os melhores candidatos neste arquivo DBC")
    a = ap.parse_args(argv)
    frames, refs = load(a.paths)
    if not frames:
        print("Nenhum quadro do ESP32 nas gravações.", file=sys.stderr)
        return 1
    found = discover(frames, refs, tuple(a.ref) if a.ref else REFS)
    report(found, a.top)
    if a.dbc:
        with open(a.dbc, "w", encoding="utf-8") as fh:
            fh.write(dbc(found, a.min))
        print(f"\nDBC gravado em {a.dbc}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
