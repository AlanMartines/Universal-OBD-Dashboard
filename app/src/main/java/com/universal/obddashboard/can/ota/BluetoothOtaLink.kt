package com.universal.obddashboard.can.ota

import com.universal.obddashboard.can.Esp32Info
import com.universal.obddashboard.can.EscutaSenha
import com.universal.obddashboard.diagnostics.DiagnosticRecorder
import com.universal.obddashboard.obd.BluetoothSerialManager
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.put
import java.io.IOException

/**
 * [OtaLink] sobre a conexão Bluetooth (SPP) já aberta com o ESP32 da escuta. As linhas chegam pelo mesmo leitor da
 * escuta ([BluetoothSerialManager.listenLines]). Travas de segurança: a imagem só é escrita depois de ver, nesta
 * conexão, uma "# saude" com `ota=1`; a senha do Bluetooth ([senha], firmware 2.7) só depois de `# senha pedida`
 * nesta conexão ([EscutaSenha.Sessao]). O ELM327 nunca manda nenhuma das duas linhas, então nada daqui chega ao
 * adaptador OBD.
 *
 * Com [recorder], grava a conversa na gravação de diagnóstico: cada linha recebida (`esp32`, com `tx` = bytes da imagem
 * já enviados quando a linha é "# ota ..."), o pedido `OTA ...` (`esp32_tx`, só dados públicos: tamanho, SHA-256 e
 * assinatura) e o envio da senha só como `{"kind":"senha"}`: a senha nunca é gravada.
 */
class BluetoothOtaLink(
    private val serial: BluetoothSerialManager,
    senha: () -> String = { EscutaSenha.PADRAO },
    private val recorder: DiagnosticRecorder? = null,
) : OtaLink {
    private val sessao = EscutaSenha.Sessao(senha)

    /** Última resposta do ESP32 sobre a senha nesta conexão (null = não pediu senha, firmware até 2.6). */
    @Volatile var senhaResposta: EscutaSenha.Resposta? = null
        private set

    private val lines = Channel<String>(LINES_MAX, BufferOverflow.DROP_OLDEST)
    @Volatile private var closedBy: IOException? = null
    @Volatile private var job: Job? = null

    /** O ESP32 desta conexão disse que aceita a atualização pelo app. */
    @Volatile var otaAccepted = false
        private set

    /** Bytes da imagem já escritos nesta conexão (sem contar o pedido). */
    @Volatile private var imageBytes = 0L

    fun start(scope: CoroutineScope) {
        job = scope.launch(Dispatchers.IO) {
            try {
                serial.listenLines(null) { lines.trySend(it) }
                closedBy = IOException("Conexão encerrada")
            } catch (e: CancellationException) {
                closedBy = IOException("Conexão encerrada")
                throw e
            } catch (e: IOException) {
                closedBy = e
            } finally {
                lines.close()
            }
        }
    }

    override suspend fun nextLine(timeoutMs: Long): String? {
        val r = withTimeoutOrNull(timeoutMs.coerceAtLeast(1)) { lines.receiveCatching() } ?: return null
        val line = r.getOrNull() ?: throw (closedBy ?: IOException("Conexão encerrada"))
        recorder?.event("esp32") {
            put("l", line)
            if (line.startsWith(OTA_PREFIX)) put("tx", imageBytes)
        }
        if (line.startsWith("# saude ") && Esp32Info.saudeFields(line)?.get("ota") == "1") otaAccepted = true
        sessao.aoReceber(line)?.let { (r, enviar) ->
            senhaResposta = r
            if (enviar != null) {
                recorder?.event("esp32_tx") { put("kind", "senha") }
                withContext(Dispatchers.IO) { serial.writeEscutaLine(enviar) }
            }
        }
        return line
    }

    override suspend fun send(data: ByteArray) {
        if (!otaAccepted) throw IOException("O ESP32 desta conexão não disse que aceita a atualização")
        val request = requestText(data)
        if (request != null) recorder?.event("esp32_tx") { put("kind", "ota_pedido"); put("l", request) }
        serial.writeFirmwareBytes(data)
        if (request == null) imageBytes += data.size
    }

    fun close() {
        job?.cancel()
        serial.close()
    }

    internal companion object {
        /**
         * O texto do pedido "OTA ..." se [data] for ele; null para os pedaços da imagem (que começa pelo byte 0xE9 do
         * formato do ESP32, nunca por "OTA ").
         */
        fun requestText(data: ByteArray): String? {
            if (data.size !in 4..REQUEST_MAX) return null
            if (String(data, 0, 4, Charsets.US_ASCII) != "OTA ") return null
            return String(data, Charsets.US_ASCII).trim()
        }

        /** Linhas à espera de leitura; cheia, as mais velhas saem (restos da escuta antes do pedido). */
        const val LINES_MAX = 4000
        const val OTA_PREFIX = "# ota "
        const val REQUEST_MAX = 512
    }
}
