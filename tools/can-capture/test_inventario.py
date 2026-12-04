"""Testes do inventário da rede CAN, com gravações sintéticas (.jsonl, .gz e .zip)."""
import gzip
import io
import json
import os
import sys
import tempfile
import unittest
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import inventario as inv  # noqa: E402


def frame(fid, data):
    return f"t{fid:03X}{len(data)}" + "".join(f"{b:02X}" for b in data)


def recording(seconds=20, light_at=None):
    """10 quadros/s do 0x281 (b2 bit 6 liga em light_at s) e 1/s do 0x603 (contador no b3)."""
    lines = [json.dumps({"t": 0, "type": "session", "trip_id": 1})]
    for i in range(seconds * 10):
        t = 1_000_000 + i * 100
        b2 = 0x40 if light_at is not None and i >= light_at * 10 else 0x00
        lines.append(json.dumps({"t": t, "type": "esp32", "l": frame(0x281, [0, 0, b2, 0x75, 0, 0, 0, 0])}))
        if i % 10 == 0:
            lines.append(json.dumps({"t": t, "type": "esp32", "l": frame(0x603, [0, 1, 2, i // 10 % 256])}))
    lines.append(json.dumps({"t": 2_000_000, "type": "esp32", "l": "# saude v=2.2"}))
    return "\n".join(lines) + "\n"


def bit(inventory, fid, byte, b):
    i = next(x for x in inventory["ids"] if x["id"] == fid)
    return next(x for x in i["bytes"][byte]["bits"] if x["bit"] == b)


class InventarioTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()

    def write(self, name, text):
        path = os.path.join(self.dir, name)
        if name.endswith(".gz"):
            with gzip.open(path, "wt", encoding="utf-8") as fh:
                fh.write(text)
        else:
            with open(path, "w", encoding="utf-8") as fh:
                fh.write(text)
        return path

    def test_counts_toggles_and_recordings(self):
        a = self.write("diag_a.jsonl", recording(light_at=5))
        b = self.write("diag_b.jsonl.gz", recording())
        r = inv.inventory([a, b])
        self.assertEqual(r["gravacoes"], 2)
        self.assertEqual(r["quadros"], 2 * (200 + 20))
        light = bit(r, "281", 2, 6)
        self.assertEqual((light["trocas"], light["gravacoes"]), (1, 1))
        self.assertNotIn("uns", light)
        self.assertEqual(bit(r, "281", 3, 0)["trocas"], 0)
        i281 = next(x for x in r["ids"] if x["id"] == "281")
        self.assertEqual(i281["gravacoes"], 2)
        self.assertAlmostEqual(i281["hz"], 10, delta=0.2)
        self.assertFalse(i281["bytes"][3]["muda"])
        self.assertEqual(inv.bits_text(i281["bytes"][3]), "constante")

    def test_reads_zip_and_folder_without_repeating(self):
        z = os.path.join(self.dir, "diagnostico.zip")
        with zipfile.ZipFile(z, "w") as zf:
            zf.writestr("diag_a.jsonl", recording(light_at=5))
            zf.writestr("notas.txt", "ignorado")
        self.write("diag_a.jsonl", recording(light_at=5))
        r = inv.inventory([self.dir])
        self.assertEqual(r["gravacoes"], 1)

    def test_output_has_no_byte_values(self):
        a = self.write("diag_a.jsonl", recording(seconds=30))
        r = inv.inventory([a])
        counter = next(x for x in r["ids"] if x["id"] == "603")["bytes"][3]
        self.assertEqual(counter["valores"], 30)
        self.assertNotIn("min", json.dumps(r))
        self.assertNotIn("max", json.dumps(r))
        out = io.StringIO()
        inv.report(r, out)
        self.assertIn("0x603", out.getvalue())

    def test_glued_lines_are_not_frames(self):
        ok = "t3C3" + "8" + "0000700000000000"
        self.assertEqual(inv.parse_frame(ok), (0x3C3, bytes([0, 0, 0x70, 0, 0, 0, 0, 0])))
        self.assertIsNone(inv.parse_frame(ok + "1A04"))
        self.assertIsNone(inv.parse_frame(ok[:-2]))
        self.assertEqual(inv.parse_frame("T1234567820102"), (0x12345678, bytes([1, 2])))

    def test_rare_ids_have_no_rate(self):
        lines = [json.dumps({"t": 1000 + i, "type": "esp32", "l": frame(0x041, [i])}) for i in range(3)]
        r = inv.inventory([self.write("diag_r.jsonl", "\n".join(lines) + "\n")])
        self.assertIsNone(r["ids"][0]["hz"])

    def test_main_fails_without_frames(self):
        empty = self.write("diag_e.jsonl", json.dumps({"t": 1, "type": "session"}) + "\n")
        self.assertEqual(inv.main([empty]), 1)


if __name__ == "__main__":
    unittest.main()
