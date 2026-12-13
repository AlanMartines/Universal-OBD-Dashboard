package com.universal.obddashboard.can.ota

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import java.io.IOException

/**
 * Canal com o ESP32 durante a atualização: mandar bytes e receber as linhas que ele escreve. No app é o Bluetooth
 * ([BluetoothOtaLink]); nos testes, um ESP32 de mentira.
 */
interface OtaLink {
    /** @throws IOException se a conexão caiu */
    suspend fun send(data: ByteArray)

    /** Próxima linha recebida, sem o fim de linha; null se nada chegou em [timeoutMs]. @throws IOException se a conexão caiu */
    suspend fun nextLine(timeoutMs: Long): String?
}

/** Falha da atualização, com a mensagem para a tela. [espReason] é o motivo dado pelo ESP32 (`# ota erro motivo=...`). */
class OtaException(message: String, val espReason: String? = null) : Exception(message)

/**
 * Protocolo de atualização do firmware 2.6 pela conexão da escuta CAN:
 *
 * 1. o app manda `OTA <tamanho> <sha256> <assinatura>\n`;
 * 2. o ESP32 responde `# ota pronto bloco=4096`;
 * 3. o app manda blocos crus de min(bloco, restante) bytes e, depois de cada um, espera `# ota recebido=<total>`. Cada
 *    bloco sai em pedaços de [chunkBytes] com [chunkPauseMs] entre eles: a BluetoothSerial do pacote esp32 3.0.7 guarda
 *    o que chega numa fila de 512 bytes e descarta o que não cabe, sem avisar. Com o bloco de 4 KB de uma vez, alguns
 *    bytes se perdiam e o ESP32 ficava esperando o resto (a primeira atualização real, 2.7 → 2.8, parou no terceiro bloco);

 * 4. no fim, o ESP32 confere o SHA-256 e a assinatura: `# ota verificado` e `# ota reiniciando` (a conexão cai);
 * 5. qualquer falha vem como `# ota erro motivo=<...>`: a versão antiga continua intacta.
 *
 * Cada resposta tem [responseTimeoutMs]; sem ela, desiste (o ESP32 também desiste sozinho depois de 15 s sem bytes).
 * Linhas que não começam por "# ota " (restos da escuta) são ignoradas.
 */
class OtaProtocol(
    private val link: OtaLink,
    private val responseTimeoutMs: Long = RESPONSE_TIMEOUT_MS,
    private val clock: () -> Long = System::currentTimeMillis,
    private val chunkBytes: Int = CHUNK_BYTES,
    private val chunkPauseMs: Long = CHUNK_PAUSE_MS,
    private val pause: suspend (Long) -> Unit = { delay(it) },
) {
    /** Etapas do envio, para a tela. */
    enum class Step { HEADER, SENDING, VERIFYING, RESTARTING }

    /**
     * Envia [pkg] e volta quando o ESP32 avisou que vai reiniciar com a versão nova (ou a conexão caiu logo depois do
     * "verificado", que é o reinício).
     * @param onProgress etapa, bytes confirmados pelo ESP32 e o total
     * @throws OtaException com a mensagem para a tela
     */
    suspend fun send(pkg: FirmwarePackage, onProgress: (Step, Int, Int) -> Unit = { _, _, _ -> }) {
        val total = pkg.size
        onProgress(Step.HEADER, 0, total)
        io { link.send(pkg.header().toByteArray(Charsets.US_ASCII)) }
        val ready = expect("pronto")
        val block = READY.find(ready)?.groupValues?.get(1)?.toIntOrNull()?.takeIf { it in MIN_BLOCK..MAX_BLOCK } ?: MAX_BLOCK

        var sent = 0
        while (sent < total) {
            val n = minOf(block, total - sent)
            val end = sent + n
            var off = sent
            while (off < end) {
                val m = minOf(chunkBytes, end - off)
                io { link.send(pkg.bytes.copyOfRange(off, off + m)) }
                off += m
                if (off < end) pause(chunkPauseMs)
            }
            sent = end
            val ack = expect("recebido")
            val got = RECEIVED.find(ack)?.groupValues?.get(1)?.toLongOrNull()
            if (got != sent.toLong()) throw OtaException("O ESP32 recebeu um pedaço fora de ordem. Tente de novo; a versão atual continua.")
            onProgress(Step.SENDING, sent, total)
        }

        onProgress(Step.VERIFYING, total, total)
        expect("verificado")
        onProgress(Step.RESTARTING, total, total)
        // O "reiniciando" pode não chegar: o ESP32 reinicia logo e a conexão cai. Com o "verificado", já está gravado.
        try {
            expect("reiniciando")
        } catch (e: OtaException) {
            if (e.espReason != null) throw e
        }
    }

    /** Espera a próxima resposta "# ota <word>...", tratando o erro do ESP32, o tempo-limite e a queda da conexão. */
    private suspend fun expect(word: String): String {
        val deadline = clock() + responseTimeoutMs
        while (true) {
            val left = deadline - clock()
            if (left <= 0) throw timeout(word)
            val line = io { link.nextLine(left) }?.trim() ?: throw timeout(word)
            if (!line.startsWith(PREFIX)) continue
            ERROR.find(line)?.let { m -> val r = m.groupValues[1]; throw OtaException(reasonMessage(r), r) }
            if (line.removePrefix(PREFIX).startsWith(word)) return line
        }
    }

    private fun timeout(word: String) = OtaException(
        if (word == "pronto") "O ESP32 não respondeu ao pedido de atualização. A versão atual continua."
        else "O ESP32 parou de responder durante a gravação. A versão atual continua.",
    )

    private suspend fun <T> io(block: suspend () -> T): T = try {
        block()
    } catch (e: CancellationException) {
        throw e
    } catch (e: IOException) {
        throw OtaException("A conexão com o ESP32 caiu durante a gravação. A versão atual continua; tente de novo mais perto do carro.")
    }

    companion object {
        const val RESPONSE_TIMEOUT_MS = 15_000L
        const val MAX_BLOCK = 4096

        /** Pedaço de cada envio e a pausa entre eles: no máximo ~256 bytes na fila de 512 do ESP32 (~25 KB/s, ~1 min). */
        const val CHUNK_BYTES = 256
        const val CHUNK_PAUSE_MS = 10L
        private const val MIN_BLOCK = 256
        private const val PREFIX = "# ota "
        private val READY = Regex("\\bbloco=(\\d+)")
        private val RECEIVED = Regex("\\brecebido=(\\d+)")
        private val ERROR = Regex("^# ota erro motivo=(\\w+)")

        /** Mensagem da tela para o motivo dado pelo ESP32. */
        fun reasonMessage(reason: String): String = when (reason) {
            "cabecalho" -> "O ESP32 não entendeu o pedido de atualização."
            "tamanho" -> "O firmware é grande demais para o ESP32."
            "particao" -> "O ESP32 não achou onde gravar a versão nova."
            "gravacao" -> "Falhou a gravação na memória do ESP32."
            "tempo" -> "O ESP32 esperou demais pelos dados."
            "sha" -> "O firmware chegou corrompido (o SHA-256 não confere)."
            "assinatura" -> "A assinatura do firmware não confere: o ESP32 recusou a gravação."
            "imagem" -> "O ESP32 recusou a imagem: não é um firmware válido."
            "ocupado" -> "O ESP32 já está recebendo uma atualização."
            else -> "O ESP32 recusou a atualização ($reason)."
        } + " A versão atual continua."
    }
}
