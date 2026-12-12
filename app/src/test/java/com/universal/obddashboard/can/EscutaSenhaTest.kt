package com.universal.obddashboard.can

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class EscutaSenhaTest {

    @Test fun formato() {
        assertTrue(EscutaSenha.valida(EscutaSenha.PADRAO))
        assertTrue(EscutaSenha.valida("abcD1234"))
        assertTrue(EscutaSenha.valida("a".repeat(16)))
        listOf(null, "", "123", "a".repeat(17), "12 34", "senha!", "çabc", "12-34", "1234\r\nOTA").forEach {
            assertFalse("$it", EscutaSenha.valida(it))
        }
    }

    @Test fun mensagensDaTroca() {
        assertEquals("Digite a senha.", EscutaSenha.problemaTroca("", ""))
        assertEquals("A senha precisa ter pelo menos 4 caracteres.", EscutaSenha.problemaTroca("abc", "abc"))
        assertEquals("A senha pode ter no máximo 16 caracteres.", EscutaSenha.problema("a".repeat(17)))
        assertNotNull(EscutaSenha.problema("ab cd"))
        assertEquals("As duas senhas não são iguais.", EscutaSenha.problemaTroca("abcd1", "abcd2"))
        assertNull(EscutaSenha.problemaTroca("Abcd12", "Abcd12"))
    }

    @Test fun linhasDeComando() {
        assertEquals("SENHA 1234\r\n", EscutaSenha.linhaSenha("1234"))
        assertEquals("SENHA-NOVA Nova99\r\n", EscutaSenha.linhaNova("Nova99"))
        // Nada fora do formato vira comando (nem quebra de linha embutida)
        assertTrue(runCatching { EscutaSenha.linhaSenha("12\r\n34") }.isFailure)
        assertTrue(runCatching { EscutaSenha.linhaNova("ab") }.isFailure)
    }

    @Test fun interpretaAsRespostas() {
        assertEquals(EscutaSenha.Resposta.Pedida("2.7"), EscutaSenha.interpreta("# senha pedida v=2.7"))
        assertEquals(EscutaSenha.Resposta.Pedida(null), EscutaSenha.interpreta("# senha pedida"))
        assertEquals(EscutaSenha.Resposta.Ok, EscutaSenha.interpreta("# senha ok\r"))
        assertEquals(EscutaSenha.Resposta.Errada, EscutaSenha.interpreta("# senha errada"))
        assertEquals(EscutaSenha.Resposta.Espera(60), EscutaSenha.interpreta("# senha espera s=60"))
        assertEquals(EscutaSenha.Resposta.Trocada, EscutaSenha.interpreta("# senha trocada"))
        assertEquals(EscutaSenha.Resposta.Erro("formato"), EscutaSenha.interpreta("# senha erro motivo=formato"))
        assertEquals(EscutaSenha.Resposta.Erro("gravacao"), EscutaSenha.interpreta("# senha erro motivo=gravacao"))
        assertNull(EscutaSenha.interpreta("# senhas ok"))
        assertNull(EscutaSenha.interpreta("# senha qualquer"))
        assertNull(EscutaSenha.interpreta("# saude v=2.7 senha=padrao"))
        assertNull(EscutaSenha.interpreta("t2C18..."))
        assertTrue(EscutaSenha.mensagemErro("formato").contains("4 a 16"))
        assertTrue(EscutaSenha.mensagemErro("gravacao").contains("anterior continua"))
    }

    @Test fun mandaASenhaSoDepoisDoPedidoEUmaVez() {
        val s = EscutaSenha.Sessao { "Minha123" }
        // Linhas da escuta e do ELM327 não fazem o app escrever nada
        listOf("t2C18000000000000000", "ELM327 v1.5", ">", "# saude v=2.6 ota=1", "# senha ok").forEach {
            assertNull(it, s.aoReceber(it)?.second)
        }
        assertFalse("ok sem pedido não vale", s.aceita)
        assertNull("troca sem senha aceita", s.pedirTroca("Nova1234"))
        assertEquals("SENHA Minha123\r\n", s.aoReceber("# senha pedida v=2.7")!!.second)
        assertEquals("Minha123", s.senhaEnviada)
        assertNull("não manda de novo na mesma conexão", s.aoReceber("# senha pedida v=2.7")!!.second)
        s.aoReceber("# senha ok")
        assertTrue(s.aceita)
    }

    @Test fun senhaInvalidaGuardadaVaiComoAPadrao() {
        val s = EscutaSenha.Sessao { "x y" }
        assertEquals("SENHA 1234\r\n", s.aoReceber("# senha pedida")!!.second)
    }

    @Test fun trocaSoComSenhaAceitaEUmaPorVez() {
        val s = EscutaSenha.Sessao { "1234" }
        s.aoReceber("# senha pedida v=2.7")
        assertNull("antes do ok", s.pedirTroca("Nova1234"))
        s.aoReceber("# senha ok")
        assertNull("formato inválido", s.pedirTroca("n o"))
        assertEquals("SENHA-NOVA Nova1234\r\n", s.pedirTroca("Nova1234"))
        assertNull("uma troca por vez", s.pedirTroca("Outra123"))
        assertEquals(EscutaSenha.Resposta.Trocada, s.aoReceber("# senha trocada")!!.first)
        assertEquals("Nova1234", s.encerrarTroca())
        assertNull(s.encerrarTroca())
        assertEquals("SENHA-NOVA Outra123\r\n", s.pedirTroca("Outra123"))
    }

    @Test fun recusadaFechaATroca() {
        val s = EscutaSenha.Sessao { "1234" }
        s.aoReceber("# senha pedida")
        s.aoReceber("# senha ok")
        s.aoReceber("# senha errada")
        assertFalse(s.aceita)
        assertNull(s.pedirTroca("Nova1234"))
    }

    @Test fun textosDeEstadoSemASenha() {
        assertEquals("Senha do Bluetooth da escuta recusada", EscutaSenha.statusTexto(EscutaSenha.Resposta.Errada))
        assertEquals("Escuta CAN: muitas senhas erradas; o ESP32 recusa novas tentativas por 60 s", EscutaSenha.statusTexto(EscutaSenha.Resposta.Espera(60)))
        assertNull(EscutaSenha.statusTexto(EscutaSenha.Resposta.Trocada))
    }
}
