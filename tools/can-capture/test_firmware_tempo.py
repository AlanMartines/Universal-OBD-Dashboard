"""Conta de tempo do firmware da escuta (3.2): um quadro que chega depois de o `agora` ser lido não pode virar 49 dias.

Tira a função do próprio .ino e a compila no computador; sem compilador C++, só a conferência do texto roda."""
import pathlib
import re
import shutil
import subprocess
import tempfile
import unittest

INO = pathlib.Path(__file__).resolve().parents[2] / "firmware/esp32-can-listen/esp32-can-listen.ino"
PROGRAMA = """#include <cassert>
#include <cstdint>
%s
int main() {
  const uint32_t IDLE_MS = 120000;
  assert(passouDesde(1000, 1000) == 0);
  assert(passouDesde(1000, 1001) == 0);              // quadro 1 ms depois do `agora`: o descanso indevido
  assert(passouDesde(0xFFFFFFFFu, 0) == 0);          // o mesmo, na volta do contador
  assert(passouDesde(50, 0xFFFFFFF0u) == 66);        // contador que deu a volta
  assert(passouDesde(1000 + IDLE_MS, 1000) >= IDLE_MS);       // 2 min sem quadros: descansa
  assert(passouDesde(1000 + IDLE_MS - 1, 1000) < IDLE_MS);
}
"""


class TempoDoFirmware(unittest.TestCase):
    def setUp(self):
        self.ino = INO.read_text(encoding="utf-8")

    def test_descanso_e_prazo_da_senha_usam_a_conta_segura(self):
        self.assertRegex(self.ino, r"semQuadro = passouDesde\(now, ultimoQuadro\.load\(\)\)")
        self.assertRegex(self.ino, r"semQuadro >= IDLE_MS")
        self.assertRegex(self.ino, r"passouDesde\(now, btAbertoEm\.load\(\)\) > SENHA_PRAZO_MS")
        self.assertNotRegex(self.ino, r"(now|agora|millis\(\)) - (ultimoQuadro|btAbertoEm)")

    @unittest.skipUnless(shutil.which("g++"), "sem g++")
    def test_instante_na_frente_vale_zero(self):
        funcao = re.search(r"^uint32_t passouDesde\(.*?^}", self.ino, re.S | re.M).group(0)
        with tempfile.TemporaryDirectory() as pasta:
            fonte = pathlib.Path(pasta, "t.cpp")
            fonte.write_text(PROGRAMA % funcao, encoding="utf-8")
            exe = pathlib.Path(pasta, "t")
            subprocess.run(["g++", "-Wall", "-Wextra", "-Werror", str(fonte), "-o", str(exe)], check=True)
            subprocess.run([str(exe)], check=True)


if __name__ == "__main__":
    unittest.main()
