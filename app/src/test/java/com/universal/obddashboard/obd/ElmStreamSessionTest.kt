package com.universal.obddashboard.obd

import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.IOException

/** A conversa com o ELM327 sobre o BLE: respostas em pedaços de notificação, monitoramento, quedas e a trava do modo 04. */
class ElmStreamSessionTest {
    /** Adaptador de mentira: responde a cada comando em pedaços de 20 bytes, como as notificações BLE. */
    private class FakeBle(val answer: (String) -> String?) {
        val sent = mutableListOf<String>()
        lateinit var session: ElmStreamSession
        val write: suspend (ByteArray) -> Unit = { bytes ->
            val cmd = String(bytes, Charsets.US_ASCII)
            sent += cmd
            answer(cmd.trim())?.toByteArray(Charsets.US_ASCII)?.toList()?.chunked(20)?.forEach { session.onBytes(it.toByteArray()) }
        }
    }

    private fun session(answer: (String) -> String?) = FakeBle(answer).also { it.session = ElmStreamSession(it.write) }

    @Test
    fun `resposta em varias notificacoes junta ate o prompt`() = runBlocking {
        val f = session { if (it == "0100") "SEARCHING...\r41 00 BE 3F A8 13\r\r>" else null }
        assertEquals("SEARCHING...\r41 00 BE 3F A8 13\r\r", f.session.sendRaw("0100", 1000))
        assertEquals(listOf("0100\r"), f.sent)
    }

    @Test
    fun `zeros de preenchimento da notificacao sao ignorados`() = runBlocking {
        val f = session { null }
        val r = async { f.session.sendRaw("ATI", 1000) }
        kotlinx.coroutines.yield()
        f.session.onBytes(byteArrayOf('E'.code.toByte(), 'L'.code.toByte(), 'M'.code.toByte(), 0, 0, '>'.code.toByte()))
        assertEquals("ELM", r.await())
    }

    @Test
    fun `sem prompt da tempo esgotado e o link continua`() = runBlocking {
        val f = session { if (it == "ATZ") "ELM327 v1.5\r\r>" else null }
        try {
            f.session.sendRaw("010C", 50)
            fail("devia esgotar o tempo")
        } catch (e: ElmTimeoutException) {
        }
        assertTrue(f.session.sendRaw("ATZ", 1000).contains("ELM327"))
    }

    @Test
    fun `queda do link termina o comando em voo`() = runBlocking {
        val f = session { null }
        val r = async { runCatching { f.session.sendRaw("010D", 5000) } }
        kotlinx.coroutines.yield()
        f.session.fail(IOException("Adaptador BLE desconectado"))
        assertTrue(r.await().exceptionOrNull() is IOException)
    }

    @Test
    fun `modo 04 nunca sai pelo BLE`() = runBlocking {
        val f = session { "44\r>" }
        try {
            f.session.sendRaw("04", 1000)
            fail("o modo 04 devia ser recusado")
        } catch (e: Exception) {
        }
        assertTrue(f.sent.isEmpty())
    }

    @Test
    fun `monitoramento entrega cada linha e para com o prompt`() = runBlocking {
        val f = session { if (it == "ATMA") "7E8 03 41 0D 20\r7E8 03 41 0C 10\rSTOPPED\r>" else null }
        val lines = mutableListOf<String>()
        f.session.monitor("ATMA", 1000) { lines += it }
        assertEquals(listOf("7E8 03 41 0D 20", "7E8 03 41 0C 10", "STOPPED"), lines)
    }
}
