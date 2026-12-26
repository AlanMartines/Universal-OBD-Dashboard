"""Testes da descoberta de sinais com uma gravação sintética (nada real)."""
import gzip
import json
import os
import tempfile
import unittest

import descobrir_sinais as ds


def gravacao(path, n=400):
    """Quadros a 10 por segundo e uma amostra do app por segundo: 0x2A0 b0-1 = velocidade × 16 (meio segundo
    depois da do OBD), 0x281 b6 = (rpm − 16) / 32, 0x111 b0 contador, 0x222 parado."""
    with gzip.open(path, "wt", encoding="utf-8") as fh:
        t0 = 1_700_000_000_000
        for i in range(n * 10):
            t = t0 + i * 100
            sec = i / 10
            speed = 40 + 30 * ((sec % 60) / 60)
            rpm = 900 + 2000 * abs(((sec % 40) / 20) - 1)
            raw_speed = int(round((40 + 30 * (((sec - 0.5) % 60) / 60)) * 16))
            fh.write(json.dumps({"t": t, "type": "esp32", "l": "t2A02%04X" % raw_speed}) + "\n")
            fh.write(json.dumps({"t": t, "type": "esp32", "l": "t2817000000000000%02X" % int(round((rpm - 16) / 32))}) + "\n")
            fh.write(json.dumps({"t": t, "type": "esp32", "l": "t1111%02X" % (i % 256)}) + "\n")
            fh.write(json.dumps({"t": t, "type": "esp32", "l": "t2221AA"}) + "\n")
            if i % 10 == 0:
                fh.write(json.dumps({"t": t, "type": "snapshot", "readings": {"speed": speed, "rpm": rpm}}) + "\n")


class DescobrirSinais(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dir = tempfile.TemporaryDirectory()
        cls.path = os.path.join(cls.dir.name, "diag_teste.jsonl.gz")
        gravacao(cls.path)
        cls.frames, cls.refs = ds.load([cls.path])
        cls.found = ds.discover(cls.frames, cls.refs, ("speed", "rpm"))

    @classmethod
    def tearDownClass(cls):
        cls.dir.cleanup()

    def test_acha_velocidade_com_atraso_e_escala(self):
        best = self.found["speed"][0]
        self.assertEqual((best["id"], best["signal"]), (0x2A0, "b0-1 BE"))
        self.assertGreater(best["rho"], 0.99)
        self.assertAlmostEqual(best["scale"], 0.0625, places=3)
        self.assertEqual(best["lag_s"], 0.5)   # o quadro vem meio segundo depois do OBD
        # sem os repetidos: o mesmo par com sinal e o byte de dentro que perde
        self.assertFalse(any(r["signal"] == "b0-1 BE±" for r in self.found["speed"]))

    def test_acha_rotacao_num_byte(self):
        best = self.found["rpm"][0]
        self.assertEqual((best["id"], best["signal"]), (0x281, "b6"))
        self.assertAlmostEqual(best["scale"], 32, delta=0.5)
        self.assertAlmostEqual(best["offset"], 16, delta=20)

    def test_contador_e_parado_ficam_de_fora(self):
        ids = {r["id"] for rows in self.found.values() for r in rows}
        self.assertNotIn(0x111, ids)
        self.assertNotIn(0x222, ids)
        self.assertTrue(ds.is_counter(list(range(250)) * 2, 8))
        self.assertFalse(ds.is_counter([1, 5, 2, 9, 3, 7] * 5, 8))

    def test_spearman_e_postos(self):
        self.assertEqual(ds.ranks([10, 20, 20, 5]), [2.0, 3.5, 3.5, 1.0])
        self.assertAlmostEqual(ds.spearman([1, 2, 3, 4], [1, 4, 9, 16]), 1.0)
        self.assertAlmostEqual(ds.spearman([1, 2, 3, 4], [4, 3, 2, 1]), -1.0)
        self.assertIsNone(ds.spearman([1, 1, 1], [1, 2, 3]))

    def test_dbc_com_os_melhores(self):
        text = ds.dbc(self.found, 0.9)
        self.assertIn("BO_ 672 ID2A0: 2 Vector__XXX", text)
        self.assertIn(' SG_ speed_cand : 7|16@0+ (0.0625,', text)
        self.assertIn("BO_ 641 ID281: 7 Vector__XXX", text)
        self.assertIn(' SG_ rpm_cand : 48|8@1+ (', text)
        self.assertEqual(ds.dbc(self.found, 1.01).count("SG_"), 0)

    def test_linha_de_comando(self):
        out = os.path.join(self.dir.name, "c.dbc")
        self.assertEqual(ds.main([self.path, "--ref", "speed", "--dbc", out]), 0)
        with open(out, encoding="utf-8") as fh:
            self.assertIn("speed_cand", fh.read())


if __name__ == "__main__":
    unittest.main()
