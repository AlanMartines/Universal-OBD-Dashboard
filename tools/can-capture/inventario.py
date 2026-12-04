#!/usr/bin/env python3
"""Inventário da rede CAN: o que muda em cada ID, byte e bit, em várias gravações do app.

Lê os quadros do ESP32 (eventos "esp32") dos arquivos de diagnóstico do app: .jsonl, .jsonl.gz, os .zip
que o app exporta (com os .jsonl dentro) e pastas com qualquer um deles. Para cada ID conta os quadros,
o ritmo e o tamanho; para cada byte, quantos valores diferentes; para cada bit, quantas vezes trocou,
e em quantas gravações trocou.

Serve para achar o que ainda não foi mapeado: bit que troca e não está no mapa é "não verificado".
A saída não traz valores dos bytes nem a fração do tempo em 1 (num bit parado, ela daria o valor do
hodômetro): só contagens. Só lê os arquivos.

Uso:
    python3 tools/can-capture/inventario.py GRAVAÇÕES... [--json inventario.json]
"""
import argparse
import gzip
import io
import json
import os
import sys
import zipfile
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from roteiro_app import parse_frame as _parse  # noqa: E402


def parse_frame(line):
    """Como o do roteiro_app, mas recusa linha com sobra: duas linhas emendadas pelo caminho (raro,
    2 em 1,2 milhão de 01 a 04/12) viravam um quadro falso, com o ID de uma e os bytes de outra."""
    f = _parse(line)
    if not f:
        return None
    head = 5 if line.startswith("t") else 10
    return f if len(line.rstrip()) == head + 2 * len(f[1]) else None

DIAG_EXT = (".jsonl", ".jsonl.gz")


def _lines(name, data):
    raw = gzip.decompress(data) if name.endswith(".gz") else data
    return io.TextIOWrapper(io.BytesIO(raw), encoding="utf-8", errors="replace")


def recordings(paths):
    """(nome, linhas) de cada gravação, abrindo .zip e pastas. Em ordem de nome, sem repetir."""
    seen = set()
    for path in paths:
        if os.path.isdir(path):
            inner = sorted(os.path.join(path, n) for n in os.listdir(path))
            yield from recordings([p for p in inner if p.endswith(DIAG_EXT + (".zip",))])
            continue
        if path.endswith(".zip"):
            with zipfile.ZipFile(path) as z:
                for name in sorted(z.namelist()):
                    base = os.path.basename(name)
                    if base.endswith(DIAG_EXT) and base not in seen:
                        seen.add(base)
                        yield base, _lines(name, z.read(name))
            continue
        base = os.path.basename(path)
        if base.endswith(DIAG_EXT) and base not in seen:
            seen.add(base)
            with open(path, "rb") as fh:
                yield base, _lines(path, fh.read())


class IdStats:
    def __init__(self):
        self.frames = 0
        self.span_s = 0.0
        self.dlc = set()
        self.recs = 0
        self.values = [set() for _ in range(8)]
        self.toggles = [[0] * 8 for _ in range(8)]
        self.toggle_recs = [[0] * 8 for _ in range(8)]


def scan(lines, stats):
    """Soma uma gravação em stats (dict id → IdStats). Devolve (quadros, segundos)."""
    first, last, prev = {}, {}, {}
    toggled = {}
    n, t0, t1 = 0, None, None
    for raw in lines:
        if '"esp32"' not in raw:
            continue
        try:
            o = json.loads(raw)
        except ValueError:
            continue
        if o.get("type") != "esp32":
            continue
        f = parse_frame(o.get("l", ""))
        if not f:
            continue
        t, (fid, data) = o["t"] / 1000.0, f
        n += 1
        t0 = t if t0 is None else min(t0, t)
        t1 = t if t1 is None else max(t1, t)
        s = stats.setdefault(fid, IdStats())
        s.frames += 1
        s.dlc.add(len(data))
        first.setdefault(fid, t)
        last[fid] = t
        p = prev.get(fid)
        for b, v in enumerate(data):
            s.values[b].add(v)
            if p is not None and b < len(p) and p[b] != v:
                diff = p[b] ^ v
                for bit in range(8):
                    if diff >> bit & 1:
                        s.toggles[b][bit] += 1
                        toggled.setdefault(fid, set()).add((b, bit))
        prev[fid] = data
    for fid in first:
        stats[fid].span_s += last[fid] - first[fid]
        stats[fid].recs += 1
        for b, bit in toggled.get(fid, ()):
            stats[fid].toggle_recs[b][bit] += 1
    return n, (t1 - t0) if n else 0.0


def inventory(paths):
    stats, recs, frames, seconds = {}, [], 0, 0.0
    for name, lines in recordings(paths):
        n, secs = scan(lines, stats)
        if n:
            recs.append(name)
            frames += n
            seconds += secs
    ids = []
    for fid in sorted(stats):
        s = stats[fid]
        nbytes = max(s.dlc)
        byte_list = []
        for b in range(nbytes):
            bits = []
            for bit in range(7, -1, -1):
                bits.append({
                    "bit": bit,
                    "trocas": s.toggles[b][bit],
                    "gravacoes": s.toggle_recs[b][bit],
                })
            byte_list.append({
                "byte": b,
                "valores": len(s.values[b]),
                "muda": any(x["trocas"] for x in bits),
                "bits": bits,
            })
        ids.append({
            "id": f"{fid:03X}" if fid <= 0x7FF else f"{fid:08X}",
            "quadros": s.frames,
            # Ritmo só com quadros suficientes (0x040/0x041 passam em rajadas a cada ~180 s).
            "hz": round(s.frames / s.span_s, 2) if s.span_s >= 10 and s.frames >= 20 else None,
            "tamanho": sorted(s.dlc),
            "gravacoes": s.recs,
            "bytes": byte_list,
        })
    return {
        "gerado": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        "gravacoes": len(recs),
        "horas": round(seconds / 3600, 2),
        "quadros": frames,
        "ids": ids,
    }


def bits_text(byte):
    changing = [b for b in byte["bits"] if b["trocas"]]
    if not changing:
        return "constante"
    if len(changing) == 8 and byte["valores"] > 16:
        return f"valor ({byte['valores']} valores)"
    return " ".join(f"b{b['bit']}:{b['trocas']}x/{b['gravacoes']}g" for b in changing)


def report(inv, out=sys.stdout):
    print(f"{inv['gravacoes']} gravações, {inv['horas']} h, {inv['quadros']} quadros", file=out)
    for i in inv["ids"]:
        hz = f"{i['hz']} Hz" if i["hz"] else "-"
        print(f"\n0x{i['id']}  {i['quadros']} quadros, {hz}, {i['tamanho']} bytes, em {i['gravacoes']} gravações", file=out)
        for b in i["bytes"]:
            print(f"  b{b['byte']}: {bits_text(b)}", file=out)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("paths", nargs="+", help="gravações .jsonl(.gz), .zip do app ou pastas")
    ap.add_argument("--json", help="grava o inventário neste arquivo JSON")
    args = ap.parse_args(argv)
    inv = inventory(args.paths)
    if not inv["gravacoes"]:
        print("Nenhum quadro do ESP32 nos arquivos.", file=sys.stderr)
        return 1
    if args.json:
        with open(args.json, "w", encoding="utf-8") as fh:
            json.dump(inv, fh, ensure_ascii=False, indent=1)
            fh.write("\n")
    report(inv)
    return 0


if __name__ == "__main__":
    sys.exit(main())
