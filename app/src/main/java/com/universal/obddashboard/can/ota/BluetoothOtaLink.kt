package com.universal.obddashboard.can.ota

import com.universal.obddashboard.can.Esp32Info
import com.universal.obddashboard.can.EscutaSenha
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
import java.io.IOException

/**
 * [OtaLink] sobre a conexão Bluetooth (SPP) já aberta com o ESP32 da escuta. As linhas chegam pelo mesmo leitor da
 * escuta ([BluetoothSerialManager.listenLines]). Travas de segurança: a imagem só é escrita depois de ver, nesta
 * conexão, uma "# saude" com `ota=1`; a senha do Bluetooth ([senha], firmware 2.7) só depois de `# senha pedida`
 * nesta conexão ([EscutaSenha.Sessao]). O ELM327 nunca manda nenhuma das duas linhas, então nada daqui chega ao
 * adaptador OBD.
 */
class BluetoothOtaLink(private val serial: BluetoothSerialManager, senha: () -> String = { EscutaSenha.PADRAO }) : OtaLink {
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
        if (line.startsWith("# saude ") && Esp32Info.saudeFields(line)?.get("ota") == "1") otaAccepted = true
        sessao.aoReceber(line)?.let { (r, enviar) ->
            senhaResposta = r
            if (enviar != null) withContext(Dispatchers.IO) { serial.writeEscutaLine(enviar) }
        }
        return line
    }

    override suspend fun send(data: ByteArray) {
        if (!otaAccepted) throw IOException("O ESP32 desta conexão não disse que aceita a atualização")
        serial.writeFirmwareBytes(data)
    }

    fun close() {
        job?.cancel()
        serial.close()
    }

    private companion object {
        /** Linhas à espera de leitura; cheia, as mais velhas saem (restos da escuta antes do pedido). */
        const val LINES_MAX = 4000
    }
}
