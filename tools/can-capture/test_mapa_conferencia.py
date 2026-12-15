"""Testes do gerador do mapa de conferência: situação de cada bit e arquivos gerados em dia."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mapa_conferencia as mc  # noqa: E402


def inv_byte(byte, trocas_por_bit, valores=2):
    return {"byte": byte, "valores": valores, "muda": any(trocas_por_bit.values()),
            "bits": [{"bit": b, "trocas": trocas_por_bit.get(b, 0), "gravacoes": 1 if trocas_por_bit.get(b) else 0}
                     for b in range(7, -1, -1)]}


MAPA = {
    "veiculo": "Carro de teste", "atualizado": "2026-01-02",
    "can": {
        "rede": "Rede de teste.",
        "ids": [
            {"id": "281", "nome": "Motor", "sinais": [
                {"byte": 0, "bit": 6, "nome": "A/C", "formula": "1 ligado", "exemplo": "40", "situacao": "confirmado", "data": "2026-01-01", "prova": "teste"},
                {"byte": 1, "fim": 2, "nome": "Rotação", "formula": "x", "exemplo": "00 10", "situacao": "pendente", "data": "2026-01-01", "prova": "teste"},
            ]},
            {"id": "700", "nome": "Só no mapa", "sinais": [
                {"byte": 0, "nome": "Algo", "formula": "A", "exemplo": "01", "situacao": "confirmado", "data": "2026-01-01", "prova": "p"}]},
        ],
        "sem_sinal": [{"acao": "Porta", "data": "2026-01-01", "como": "Roteiro"}],
        "a_testar": ["Ré"],
    },
    "medidas": [{"nome": "Velocidade", "compara": "OBD × GPS", "situacao": "certo", "data": "2026-01-01", "resultado": "ok", "proximo": ""}],
}
INV = {"gerado": "2026-01-02", "gravacoes": 2, "horas": 1.5, "quadros": 1000, "ids": [
    {"id": "281", "quadros": 900, "hz": 10.0, "tamanho": [4], "gravacoes": 2, "bytes": [
        inv_byte(0, {6: 3, 1: 5}), inv_byte(1, {b: 9 for b in range(8)}, valores=200), inv_byte(2, {}),
        inv_byte(3, {b: 4 for b in range(8)}, valores=40)]},
    {"id": "2C1", "quadros": 100, "hz": None, "tamanho": [1], "gravacoes": 1, "bytes": [inv_byte(0, {})]},
]}


def sit(d, fid, byte, bit):
    i = next(x for x in d["ids"] if x["id"] == fid)
    return next(x for x in i["grade"][byte]["bits"] if x["bit"] == bit)["situacao"]


class MapaTest(unittest.TestCase):
    def setUp(self):
        self.d = mc.montar(MAPA, INV)

    def test_bit_situations(self):
        self.assertEqual(sit(self.d, "281", 0, 6), "confirmado")
        self.assertEqual(sit(self.d, "281", 0, 1), "nao_verificado")
        self.assertEqual(sit(self.d, "281", 0, 0), "constante")
        self.assertEqual(sit(self.d, "281", 2, 3), "pendente")  # b1–b2 inteiros
        self.assertEqual(sit(self.d, "700", 0, 0), "confirmado")  # só no mapa, sem inventário
        self.assertEqual(sit(self.d, "2C1", 0, 0), "constante")

    def test_ids_sorted_and_unknown_ids_kept(self):
        self.assertEqual([i["id"] for i in self.d["ids"]], ["281", "2C1", "700"])
        self.assertEqual(self.d["ids"][1]["nome"], "Desconhecido")
        self.assertEqual(self.d["ids"][2]["gravacoes"], 0)

    def test_open_bits_text(self):
        abertos = self.d["ids"][0]["abertos"]
        self.assertEqual(abertos, ["b0 bit 1 (5× em 1)", "b3 inteiro (40 valores)"])

    def test_counts_and_markdown(self):
        conta = {c["situacao"]: c["bits"] for c in self.d["contagem"]}
        self.assertEqual(conta["confirmado"], 1 + 8)
        self.assertEqual(conta["pendente"], 16)
        md = mc.markdown(self.d)
        self.assertIn("### `0x281`: Motor", md)
        self.assertIn("| b1–b2 | Rotação |", md)
        self.assertIn("**Certo** (01/01/2026)", md)

    def test_car_without_recordings_or_can(self):
        # Carro novo de um colaborador: só as medidas, sem inventário nem rede CAN mapeada
        d = mc.montar({"veiculo": "Carro sem escuta", "atualizado": "2026-01-02", "medidas": []}, mc.INVENTARIO_VAZIO, "sem-escuta")
        self.assertEqual((d["ids"], d["contagem"], d["semSinal"], d["aTestar"]), ([], [], [], []))
        self.assertIn("/projeto/veiculos/sem-escuta", mc.markdown(d))

    def test_every_car_folder_has_its_copy(self):
        saida = mc.gerar()
        nomes = mc.carros()
        self.assertIn("fiat-uno-vivace-2012", nomes)
        self.assertFalse(any(n.startswith("_") for n in nomes))
        self.assertEqual(sorted(p for p in saida if p.startswith(mc.PAINEL)),
                         sorted(os.path.join(mc.PAINEL, n, "mapa.json") for n in nomes))

    def test_repository_files_are_up_to_date(self):
        self.assertEqual(mc.main(["--conferir"]), 0, "rode python3 tools/can-capture/mapa_conferencia.py")


if __name__ == "__main__":
    unittest.main()
