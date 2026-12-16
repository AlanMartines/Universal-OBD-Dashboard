package com.universal.obddashboard.can

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class EscutaVelocidadeTest {

    @Test fun firmwareQueAceita() {
        assertFalse(EscutaVelocidade.aceita("3.0"))
        assertFalse(EscutaVelocidade.aceita(null))
        assertTrue(EscutaVelocidade.aceita("3.1"))
        assertTrue(EscutaVelocidade.aceita("3.10"))
        assertTrue(EscutaVelocidade.aceita("4.0"))
    }

    @Test fun comandoSoComValorDaLista() {
        assertEquals("VELOCIDADE AUTO\r\n", EscutaVelocidade.linha("auto"))
        assertEquals("VELOCIDADE 50\r\n", EscutaVelocidade.linha("50"))
        assertEquals("VELOCIDADE 33.3\r\n", EscutaVelocidade.linha("33,3"))
        assertNull(EscutaVelocidade.normaliza("47"))
        assertNull(EscutaVelocidade.normaliza("50\r\nOTA 1"))
        assertNull(EscutaVelocidade.normaliza(""))
        assertThrowsIllegal { EscutaVelocidade.linha("1000") }
    }

    @Test fun respostas() {
        assertEquals(EscutaVelocidade.Resposta.Automatica, EscutaVelocidade.resposta("# velocidade automatica"))
        assertEquals(EscutaVelocidade.Resposta.Fixa(33.3), EscutaVelocidade.resposta("# velocidade fixa 33.3 kbps"))
        assertEquals(EscutaVelocidade.Resposta.Erro("valor"), EscutaVelocidade.resposta("# velocidade erro motivo=valor"))
        assertNull("a procura não é resposta ao comando", EscutaVelocidade.resposta("# velocidade procurando"))
        assertEquals("Velocidade fixa em 33,3 kbps.", EscutaVelocidade.mensagem(EscutaVelocidade.Resposta.Fixa(33.3)))
        assertEquals("50 kbps", EscutaVelocidade.texto(50.0))
    }

    @Test fun mesmasVelocidadesDoFirmware() {
        // A lista do app é a mesma da tabela VELOCIDADES do firmware (bps → texto do comando)
        val ino = java.io.File("../firmware/esp32-can-listen/esp32-can-listen.ino").readText()
        val bps = Regex("\\{(\\d{5,6}), \\d{1,3}\\}").findAll(ino).map { it.groupValues[1].toInt() }.toList()
        val textos = bps.map { if (it % 1000 == 0) "${it / 1000}" else "${it / 1000}.${it % 1000 / 100}" }.sorted()
        assertEquals(EscutaVelocidade.VALORES.sorted(), textos)
        // E as opções da tela
        val html = java.io.File("src/main/assets/web/index.html").readText()
        val opcoes = Regex("<option value=\"([\\d.]+)\">[\\d,]+ kbps</option>").findAll(html).map { it.groupValues[1] }.toList()
        assertEquals(EscutaVelocidade.VALORES, opcoes)
    }

    private fun assertThrowsIllegal(block: () -> Unit) {
        try {
            block()
        } catch (e: IllegalArgumentException) {
            return
        }
        throw AssertionError("esperava IllegalArgumentException")
    }
}
