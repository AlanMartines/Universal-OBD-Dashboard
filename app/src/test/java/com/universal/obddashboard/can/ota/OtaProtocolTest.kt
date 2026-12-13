package com.universal.obddashboard.can.ota

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.IOException

class OtaProtocolTest {
    /** 2,5 blocos de 4096 bytes. */
    private val bin = ByteArray(10_240) { (it % 251).toByte() }
    private val pkg = FirmwarePackage.parse(
        """{"versao":"2.6","tamanho":${bin.size},"sha256":"${FirmwarePackage.sha256Hex(bin)}","assinatura":"3006020101020101"}""",
        bin,
    )

    /**
     * ESP32 de mentira: responde ao cabeçalho e a cada bloco como o firmware 2.6. Sem resposta na fila, o [nextLine]
     * devolve null (o tempo-limite, sem esperar de verdade).
     */
    private class FakeEsp32(
        val errorAfterBytes: Int? = null,
        val errorReason: String = "gravacao",
        val silentAfterBytes: Int? = null,
        val dropAfterVerified: Boolean = false,
    ) : OtaLink {
        val out = ArrayDeque<String>()
        var header: String? = null
        val data = ByteArrayOutputStream()
        /** Tamanho de cada envio (pedaço) depois do cabeçalho. */
        val blocks = mutableListOf<Int>()

        init {
            // Restos da escuta que ainda chegam antes da resposta
            out += "t2C110014000000000000"
            out += "# saude v=2.5 ligado=12s ota=1"
        }

        override suspend fun send(data: ByteArray) {
            if (header == null) {
                header = String(data, Charsets.US_ASCII)
                out += "# imu2 1 2 3"
                out += "# ota pronto bloco=4096"
                return
            }
            blocks += data.size
            this.data.write(data)
            val total = this.data.size()
            if (total % 4096 != 0 && total != 10_240) return   // como o firmware: responde só com o bloco inteiro
            if (errorAfterBytes != null && total >= errorAfterBytes) { out += "# ota erro motivo=$errorReason"; return }
            if (silentAfterBytes != null && total >= silentAfterBytes) return
            out += "# ota recebido=$total"
            if (total == 10_240) {
                out += "# ota verificado"
                if (!dropAfterVerified) out += "# ota reiniciando"
            }
        }

        override suspend fun nextLine(timeoutMs: Long): String? {
            if (dropAfterVerified && out.isEmpty() && data.size() == 10_240) throw IOException("conexão caiu")
            return out.removeFirstOrNull()
        }
    }

    private fun failure(block: suspend () -> Unit): OtaException = try {
        runBlocking { block() }
        throw AssertionError("devia ter falhado")
    } catch (e: OtaException) {
        e
    }

    @Test fun happyPathInTwoAndAHalfBlocks() = runBlocking {
        val esp = FakeEsp32()
        val steps = mutableListOf<Pair<OtaProtocol.Step, Int>>()
        OtaProtocol(esp).send(pkg) { s, done, _ -> steps += s to done }
        assertEquals("OTA 10240 ${pkg.sha256} 3006020101020101\n", esp.header)
        assertEquals(List(40) { 256 }, esp.blocks)
        assertArrayEquals(bin, esp.data.toByteArray())
        assertEquals(
            listOf(OtaProtocol.Step.HEADER to 0, OtaProtocol.Step.SENDING to 4096, OtaProtocol.Step.SENDING to 8192,
                OtaProtocol.Step.SENDING to 10_240, OtaProtocol.Step.VERIFYING to 10_240, OtaProtocol.Step.RESTARTING to 10_240),
            steps,
        )
    }

    @Test fun blocksGoInSmallPiecesWithPausesBetweenThem() = runBlocking {
        val esp = FakeEsp32()
        val pauses = mutableListOf<Long>()
        OtaProtocol(esp, chunkBytes = 1000, chunkPauseMs = 7, pause = { pauses += it }).send(pkg)
        // 4096 = 4 × 1000 + 96; o último bloco (2048) = 2 × 1000 + 48; sem pausa depois do fim de cada bloco
        assertEquals(listOf(1000, 1000, 1000, 1000, 96, 1000, 1000, 1000, 1000, 96, 1000, 1000, 48), esp.blocks)
        assertEquals(List(10) { 7L }, pauses)
        assertArrayEquals(bin, esp.data.toByteArray())
    }

    @Test fun connectionDropAfterVerifiedIsTheRestart() = runBlocking {
        OtaProtocol(FakeEsp32(dropAfterVerified = true)).send(pkg)
    }

    @Test fun espErrorInTheMiddle() {
        val esp = FakeEsp32(errorAfterBytes = 8192)
        val e = failure { OtaProtocol(esp).send(pkg) }
        assertEquals("gravacao", e.espReason)
        assertTrue(e.message!!, e.message!!.startsWith("Falhou a gravação na memória do ESP32."))
        assertTrue(e.message!!.endsWith("A versão atual continua."))
        assertEquals(8192, esp.data.size()) // parou: não mandou o terceiro bloco
    }

    @Test fun signatureRefusedAtTheEnd() {
        val e = failure { OtaProtocol(FakeEsp32(errorAfterBytes = 10_240, errorReason = "assinatura")).send(pkg) }
        assertEquals("assinatura", e.espReason)
        assertTrue(e.message!!.contains("assinatura"))
    }

    @Test fun timeoutWhenTheEspStopsAnswering() {
        val esp = FakeEsp32(silentAfterBytes = 4096)
        val e = failure { OtaProtocol(esp).send(pkg) }
        assertEquals(null, e.espReason)
        assertTrue(e.message!!, e.message!!.contains("parou de responder"))
        assertEquals(4096, esp.data.size())
    }

    @Test fun timeoutWithoutReady() {
        val silent = object : OtaLink {
            override suspend fun send(data: ByteArray) {}
            override suspend fun nextLine(timeoutMs: Long): String? = null
        }
        val e = failure { OtaProtocol(silent).send(pkg) }
        assertTrue(e.message!!, e.message!!.contains("não respondeu"))
    }

    @Test fun connectionLostWhileSending() {
        val broken = object : OtaLink {
            var n = 0
            override suspend fun send(data: ByteArray) { if (n++ > 0) throw IOException("socket fechado") }
            override suspend fun nextLine(timeoutMs: Long): String? = "# ota pronto bloco=4096"
        }
        val e = failure { OtaProtocol(broken).send(pkg) }
        assertTrue(e.message!!, e.message!!.contains("caiu"))
    }

    @Test fun everyEspReasonHasAMessage() {
        listOf("cabecalho", "tamanho", "particao", "gravacao", "tempo", "sha", "assinatura", "imagem", "ocupado").forEach {
            val m = OtaProtocol.reasonMessage(it)
            assertTrue(m, !m.contains("($it)") && m.endsWith("A versão atual continua."))
        }
    }
}
