#!/usr/bin/env python3
"""Gera o mapa de conferência de cada carro: o markdown da rede CAN e os dados das páginas do painel.

Cada pasta veiculos/<carro>/ com veiculo.json e mapa-conferencia.json ganha as abas Mapa da rede e Medidas na página
do carro, em /projeto/veiculos/<carro> (as pastas que começam com "_" são modelos e ficam de fora; a ficha do carro e
o resto da página saem de server/web/scripts/veiculos.mjs). Fontes, na pasta do carro:
- mapa-conferencia.json: o que já se sabe (sinais confirmados e pendentes, ações sem sinal, medidas);
- inventario-can.json (opcional): o que muda na rede, contado nas gravações por inventario.py.

Situação de cada bit: a do sinal do mapa que o cobre; sem sinal, "nao_verificado" se trocou nas gravações,
"constante" se nunca trocou e "sem_dados" se o ID não apareceu no inventário.

Uso (da raiz do repositório):
    python3 tools/can-capture/inventario.py GRAVAÇÕES... --json veiculos/fiat-uno-vivace-2012/inventario-can.json
    python3 tools/can-capture/mapa_conferencia.py            # regrava o markdown e a cópia do painel
    python3 tools/can-capture/mapa_conferencia.py --conferir # só confere se estão em dia (CI)
"""
import argparse
import json
import os
import sys

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
VEICULOS = os.path.join(ROOT, "veiculos")
# Uma cópia por carro: carros/<pasta>/mapa.json (o resto da pasta é do veiculos.mjs)
PAINEL = os.path.join(ROOT, "server", "web", "src", "modules", "veiculos", "carros")
INVENTARIO_VAZIO = {"gerado": "", "gravacoes": 0, "horas": 0, "quadros": 0, "ids": []}

SITUACOES = {
    "confirmado": "Confirmado",
    "pendente": "Pendente de validação",
    "nao_verificado": "Não verificado",
    "constante": "Constante",
    "sem_dados": "Sem dados",
}
MEDIDAS = {"certo": "Certo", "ajuste_fino": "Ajuste fino", "corrigir": "Corrigir", "andamento": "Em andamento"}


def br_date(iso):
    return "/".join(reversed(iso.split("-"))) if iso else ""


def onde(s):
    """Texto do lugar do sinal: b2 bit 4, b3, b5–b6."""
    if "bit" in s:
        return f"b{s['byte']} bit {s['bit']}"
    if "fim" in s:
        return f"b{s['byte']}–b{s['fim']}"
    return f"b{s['byte']}"


def cobre(s, byte, bit):
    if "bit" in s:
        return s["byte"] == byte and s["bit"] == bit
    return s["byte"] <= byte <= s.get("fim", s["byte"])


def montar(mapa, inventario, slug=""):
    can = {"rede": "", "ids": [], "sem_sinal": [], "a_testar": [], **mapa.get("can", {})}
    inv_ids = {i["id"]: i for i in inventario["ids"]}
    ids = []
    for nome_id in sorted(set(inv_ids) | {i["id"] for i in can["ids"]}, key=lambda x: int(x, 16)):
        m = next((i for i in can["ids"] if i["id"] == nome_id), {"id": nome_id, "nome": "Desconhecido", "sinais": []})
        inv = inv_ids.get(nome_id)
        sinais = [dict(s, onde=onde(s), situacaoTexto=SITUACOES[s["situacao"]], quando=br_date(s.get("data"))) for s in m["sinais"]]
        nbytes = max([len(inv["bytes"]) if inv else 0] + [s.get("fim", s["byte"]) + 1 for s in m["sinais"]])
        grade, abertos = [], []
        for b in range(nbytes):
            inv_b = inv["bytes"][b] if inv and b < len(inv["bytes"]) else None
            bits = []
            for bit in range(7, -1, -1):
                s = next((x for x in sinais if cobre(x, b, bit)), None)
                trocas = next((x["trocas"] for x in inv_b["bits"] if x["bit"] == bit), 0) if inv_b else 0
                grav = next((x["gravacoes"] for x in inv_b["bits"] if x["bit"] == bit), 0) if inv_b else 0
                if s:
                    sit = s["situacao"]
                elif not inv_b:
                    sit = "sem_dados"
                else:
                    sit = "nao_verificado" if trocas else "constante"
                bits.append({"bit": bit, "situacao": sit, "trocas": trocas, "gravacoes": grav,
                             "titulo": f"b{b} bit {bit}: {s['nome'] if s else SITUACOES[sit]}"
                             + (f" ({trocas} trocas em {grav} gravações)" if trocas else "")})
            livres = [x for x in bits if x["situacao"] == "nao_verificado"]
            if livres:
                if len(livres) == 8 and inv_b["valores"] > 16:
                    texto = f"b{b} inteiro ({inv_b['valores']} valores)"
                elif len(livres) > 3:
                    tr = sorted(x["trocas"] for x in livres)
                    texto = f"b{b}, {len(livres)} bits ({tr[0]} a {tr[-1]} trocas)"
                else:
                    texto = f"b{b} " + ", ".join(f"bit {x['bit']} ({x['trocas']}× em {x['gravacoes']})" for x in livres)
                abertos.append(texto)
            grade.append({"byte": b, "bits": bits, "valores": inv_b["valores"] if inv_b else None})
        ids.append({
            "id": nome_id,
            "nome": m["nome"],
            "nota": m.get("nota", ""),
            "hz": inv["hz"] if inv else None,
            "gravacoes": inv["gravacoes"] if inv else 0,
            "tamanho": inv["tamanho"] if inv else [],
            "sinais": sinais,
            "grade": grade,
            "abertos": abertos,
        })
    conta = {k: 0 for k in SITUACOES}
    for i in ids:
        for b in i["grade"]:
            for x in b["bits"]:
                conta[x["situacao"]] += 1
    medidas = [dict(m, situacaoTexto=MEDIDAS[m["situacao"]], quando=br_date(m.get("data"))) for m in mapa.get("medidas", [])]
    return {
        "slug": slug,
        "veiculo": mapa["veiculo"],
        "atualizado": br_date(mapa["atualizado"]),
        "atualizadoIso": mapa["atualizado"],
        "rede": can["rede"],
        "inventario": {"gravacoes": inventario["gravacoes"], "horas": inventario["horas"],
                       "quadros": inventario["quadros"], "gerado": br_date(inventario["gerado"])},
        "contagem": [{"situacao": k, "texto": SITUACOES[k], "bits": v} for k, v in conta.items() if v],
        "sinais": {k: sum(1 for i in ids for s in i["sinais"] if s["situacao"] == k) for k in ("confirmado", "pendente")},
        "ids": ids,
        "semSinal": [dict(a, quando=br_date(a.get("data"))) for a in can["sem_sinal"]],
        "aTestar": can["a_testar"],
        "medidas": medidas,
        "fontes": mapa.get("fontes", []),
        "medidasContagem": [{"situacao": k, "texto": t, "total": sum(1 for m in medidas if m["situacao"] == k)}
                            for k, t in MEDIDAS.items() if any(m["situacao"] == k for m in medidas)],
    }


def esc(t):
    return str(t).replace("|", "\\|")


def markdown(d):
    L = [
        f"# Mapa da rede CAN: {d['veiculo']}",
        "",
        "<!-- Gerado por tools/can-capture/mapa_conferencia.py a partir de mapa-conferencia.json e inventario-can.json. Não editar à mão. -->",
        "",
        f"{d['rede']} Atualizado em {d['atualizado']}. A mesma informação está no painel, em `/projeto/veiculos/{d['slug']}`.",
        "",
        f"Inventário: {d['inventario']['gravacoes']} gravações, {str(d['inventario']['horas']).replace('.', ',')} h, "
        f"{d['inventario']['quadros']} quadros (gerado em {d['inventario']['gerado']}).",
        "",
        "**Situações:**",
        "- **Confirmado:** conferido com o painel, o ELM327, a bomba ou um teste do Roteiro de captura.",
        "- **Pendente de validação:** visto nas gravações, falta o teste que comprova.",
        "- **Não verificado:** o bit muda nas gravações e ninguém sabe ainda o que é.",
        "- **Constante:** nunca mudou nas gravações do inventário.",
        "",
        "Os exemplos são fictícios.",
        "",
        "## Resumo",
        "",
        "| Situação | Bits |",
        "|---|---|",
    ]
    L += [f"| {c['texto']} | {c['bits']} |" for c in d["contagem"]]
    L += ["", "## Sinais por ID", ""]
    for i in d["ids"]:
        hz = f", ~{str(i['hz']).replace('.', ',')} por segundo" if i["hz"] else ""
        tam = "/".join(str(t) for t in i["tamanho"]) or "?"
        L.append(f"### `0x{i['id']}`: {i['nome']}")
        L.append("")
        L.append(f"{tam} bytes{hz}, em {i['gravacoes']} gravações." + (f" {i['nota']}" if i["nota"] else ""))
        L.append("")
        if i["sinais"]:
            L += ["| Onde | Sinal | Fórmula | Exemplo | Situação | Prova | No app |", "|---|---|---|---|---|---|---|"]
            for s in i["sinais"]:
                app = f"`{s['app']}`" if s.get("app") else ""
                L.append(f"| {s['onde']} | {esc(s['nome'])} | {esc(s['formula'])} | `{esc(s['exemplo'])}` | "
                         f"**{s['situacaoTexto']}** ({s['quando']}) | {esc(s['prova'])} | {app} |")
            L.append("")
        if i["abertos"]:
            L.append("Não verificado: " + "; ".join(i["abertos"]) + ".")
            L.append("")
    L += ["## Ações sem sinal na rede", "", "| Ação | Quando | Como |", "|---|---|---|"]
    L += [f"| {esc(a['acao'])} | {a['quando']} | {esc(a['como'])} |" for a in d["semSinal"]]
    L += ["", "## A testar", ""] + [f"- {t}" for t in d["aTestar"]]
    if d["fontes"]:
        L += ["", "## Fontes cruzadas", "",
              "Nenhuma fonte publica o mapa do Uno 2011+. Estas ajudaram a levantar hipóteses, sempre conferidas nas gravações deste carro:", ""]
        L += [f"- [{f['nome']}]({f['url']})" if f.get("url") else f"- {f['nome']} (material de treinamento, sem link público)"
              for f in d["fontes"]]
    L += ["", "## Conferência das medidas", "", "| Medida | Compara | Situação | Resultado | Próximo passo |", "|---|---|---|---|---|"]
    L += [f"| {esc(m['nome'])} | {esc(m['compara'])} | **{m['situacaoTexto']}** ({m['quando']}) | {esc(m['resultado'])} | {esc(m['proximo'])} |"
          for m in d["medidas"]]
    L += ["", "## Como atualizar", "",
          "1. Inventário com as gravações novas (só contagens, sem valores): "
          f"`python3 tools/can-capture/inventario.py GRAVAÇÕES... --json veiculos/{d['slug']}/inventario-can.json`.",
          "2. O que se descobriu vai para `mapa-conferencia.json`.",
          "3. `python3 tools/can-capture/mapa_conferencia.py` regrava este arquivo e a página do painel.", ""]
    return "\n".join(L)


def carros():
    """Pastas de veiculos/ com veiculo.json e mapa-conferencia.json, em ordem; as que começam com "_" são modelos."""
    return [n for n in sorted(os.listdir(VEICULOS)) if not n.startswith("_")
            and all(os.path.isfile(os.path.join(VEICULOS, n, f)) for f in ("veiculo.json", "mapa-conferencia.json"))]


def ler(caminho, padrao=None):
    if padrao is not None and not os.path.exists(caminho):
        return padrao
    with open(caminho, encoding="utf-8") as fh:
        return json.load(fh)


def gerar():
    """Arquivos a gravar: {caminho: texto} (o markdown na pasta de cada carro e a cópia do painel)."""
    saida = {}
    for slug in carros():
        pasta = os.path.join(VEICULOS, slug)
        d = montar(ler(os.path.join(pasta, "mapa-conferencia.json")),
                   ler(os.path.join(pasta, "inventario-can.json"), INVENTARIO_VAZIO), slug)
        saida[os.path.join(pasta, "mapa-can.md")] = markdown(d)
        saida[os.path.join(PAINEL, slug, "mapa.json")] = json.dumps(d, ensure_ascii=False, indent=1) + "\n"
    return saida


def sobras(saida):
    """Cópias do mapa no painel de carros que não têm mais mapa."""
    if not os.path.isdir(PAINEL):
        return []
    return [p for p in (os.path.join(PAINEL, n, "mapa.json") for n in sorted(os.listdir(PAINEL)))
            if os.path.exists(p) and p not in saida]


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--conferir", action="store_true", help="só confere se os arquivos gerados estão em dia")
    args = ap.parse_args(argv)
    saida = gerar()
    if args.conferir:
        velhos = [p for p, novo in saida.items() if not os.path.exists(p) or open(p, encoding="utf-8").read() != novo]
        for p in velhos:
            print(f"desatualizado: {os.path.relpath(p, ROOT)} (rode tools/can-capture/mapa_conferencia.py)", file=sys.stderr)
        for p in sobras(saida):
            print(f"sobrando: {os.path.relpath(p, ROOT)} (rode tools/can-capture/mapa_conferencia.py)", file=sys.stderr)
        return 1 if velhos or sobras(saida) else 0
    for p in sobras(saida):
        os.remove(p)
        print(f"removido: {os.path.relpath(p, ROOT)}")
    for p, texto in saida.items():
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w", encoding="utf-8") as fh:
            fh.write(texto)
        print(f"ok: {os.path.relpath(p, ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
