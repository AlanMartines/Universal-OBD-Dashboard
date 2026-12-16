package com.universal.obddashboard.can

import android.content.Context
import android.util.Log
import com.universal.obddashboard.AppSettings
import com.universal.obddashboard.obd.BluetoothSerialManager
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.IOException

/**
 * Conexão com o adaptador de escuta CAN (ESP32 com o firmware esp32-can-listen). O app lê a rede do carro; o ESP32
 * é listen-only pelo hardware e nada do que o app manda chega ao carro.
 *
 * O que o app escreve ao ESP32, e só nesta conexão:
 * - `SENHA <senha>`, uma vez, depois de o ESP32 pedir (`# senha pedida`, firmware 2.7 ou mais novo);
 * - `SENHA-NOVA <nova>`, quando a pessoa pede a troca ([trocarSenha]) e a senha desta conexão já foi aceita.
 * - `VELOCIDADE AUTO` ou `VELOCIDADE <kbps>` (firmware 3.1), quando a pessoa muda a velocidade da escuta
 *   ([mudarVelocidade]) e a senha desta conexão já foi aceita. Só muda como o ESP32 escuta.
 * Trava de segurança: o ELM327 nunca manda `# senha pedida`, então o app nunca escreve no adaptador OBD por aqui
 * ([EscutaSenha.Sessao]). Firmware até 2.6 não pede senha: o app não manda nada. O que o app manda nunca vai à
 * gravação de diagnóstico ([onRaw] só recebe as linhas que chegam) nem ao log.
 *
 * Senha recusada: o app não tenta de novo com a mesma (o ESP32 bloquearia por excesso de tentativas); espera a pessoa
 * digitar outra em Ajustes. Com `# senha espera s=...`, espera esse tempo antes de reconectar.
 */
class CanListenLink(
    private val context: Context,
    private val signals: List<CompiledCanSignal>,
    private val onValues: (Map<String, Double>, Long) -> Unit,
    private val onStatus: (String) -> Unit = {},
    /** Cada linha recebida, como chegou (gravação de diagnóstico). */
    private val onRaw: ((String) -> Unit)? = null,
    /** Estado da conexão: [LINK_CONNECTING], [LINK_CONNECTED] ou [LINK_LOST]. */
    private val onLink: (String) -> Unit = {},
    /** Estado do adaptador (versão, sensores, contadores), a cada linha "# ..." que muda algo. */
    private val onInfo: (Esp32Info) -> Unit = {},
    /** Veículo da escuta: de onde vem a senha do Bluetooth e onde fica a senha trocada. */
    val vehicleId: String? = null,
) {
    @Volatile var info = Esp32Info()
        private set

    private val decoder = CanDecoder(signals)

    /** Saltos impossíveis do BMP180 (firmware 2.3 a 2.7) ficam de fora; a linha crua continua na gravação. */
    private val ambient = AmbientFilter()

    @Volatile var frames = 0L
        private set
    @Volatile var decoded = 0L
        private set

    /** Medidor do Bluetooth do lado do celular, um por conexão. */
    @Volatile private var meter = LinkMeter()

    /** Conexão em uso: [close] a derruba na hora, sem esperar o cancelamento chegar à leitura. */
    @Volatile private var activeSerial: BluetoothSerialManager? = null

    /** Fecha a conexão com o ESP32 agora (ao encerrar a captura). O laço termina pelo cancelamento. */
    fun close() {
        activeSerial?.close()
    }

    /** Senha desta conexão (uma por conexão). */
    @Volatile private var sessao: EscutaSenha.Sessao? = null
    /** Resposta da troca de senha em andamento ([trocarSenha]). */
    @Volatile private var trocaResposta: CompletableDeferred<Pair<Boolean, String>>? = null

    private fun senhaAtual(): String = vehicleId?.let { AppSettings.esp32Senha(context, it) } ?: EscutaSenha.PADRAO

    /** A conexão está de pé com a senha aceita: dá para trocar a senha agora. */
    fun podeTrocarSenha(): Boolean = sessao?.let { it.pedida && it.aceita && it.trocaPendente == null } == true && activeSerial != null

    /**
     * Pede ao ESP32 a troca da senha do Bluetooth e espera a resposta (até [TROCA_ESPERA_MS]). Com `# senha trocada`, a
     * nova já fica gravada nos ajustes do veículo (em [handle]). Devolve (ok, mensagem para a tela).
     */
    suspend fun trocarSenha(nova: String): Pair<Boolean, String> {
        EscutaSenha.problema(nova)?.let { return false to it }
        val s = sessao
        val serial = activeSerial
        if (s == null || serial == null) return false to "A escuta CAN não está conectada."
        val d = CompletableDeferred<Pair<Boolean, String>>()
        trocaResposta = d
        val linha = s.pedirTroca(nova) ?: return false to "Para trocar, a escuta precisa estar conectada com a senha aceita."
        try {
            withContext(Dispatchers.IO) { serial.writeEscutaLine(linha) }
        } catch (e: IOException) {
            s.encerrarTroca()
            return false to "A conexão com a escuta caiu. A senha não foi trocada."
        }
        // Sem resposta, a troca fica pendente nesta conexão: se o "trocada" chegar depois, a nova ainda é gravada
        return withTimeoutOrNull(TROCA_ESPERA_MS) { d.await() }
            ?: (false to "O ESP32 não respondeu à troca. Se a escuta deixar de conectar, digite a senha nova em “Senha que o app usa”.")
    }

    /** Resposta do comando de velocidade em andamento ([mudarVelocidade]). */
    @Volatile private var velocidadeResposta: CompletableDeferred<Pair<Boolean, String>>? = null

    /** Conectada com a senha aceita e firmware 3.1 ou mais novo: dá para mudar a velocidade da escuta agora. */
    fun podeMudarVelocidade(): Boolean =
        sessao?.let { it.pedida && it.aceita } == true && activeSerial != null && EscutaVelocidade.aceita(info.firmware)

    /**
     * Fixa a velocidade da escuta no ESP32 ou volta à automática ("auto") e espera a resposta (até [TROCA_ESPERA_MS]).
     * Só muda como o ESP32 escuta: nada vai à rede do carro. Devolve (ok, mensagem para a tela).
     */
    suspend fun mudarVelocidade(valor: String): Pair<Boolean, String> {
        if (EscutaVelocidade.normaliza(valor) == null) return false to "Escolha uma velocidade da lista."
        val serial = activeSerial
        if (serial == null || !podeMudarVelocidade()) {
            return false to "Para mudar, a escuta precisa estar conectada (firmware ${EscutaVelocidade.FIRMWARE_MIN} ou mais novo) com a senha aceita."
        }
        val d = CompletableDeferred<Pair<Boolean, String>>()
        velocidadeResposta = d
        try {
            withContext(Dispatchers.IO) { serial.writeEscutaLine(EscutaVelocidade.linha(valor)) }
        } catch (e: IOException) {
            velocidadeResposta = null
            return false to "A conexão com a escuta caiu. A velocidade não mudou."
        }
        return withTimeoutOrNull(TROCA_ESPERA_MS) { d.await() } ?: (false to "O ESP32 não respondeu. Confira a velocidade no cartão da escuta.")
    }

    private fun handleVelocidade(line: String) {
        val r = EscutaVelocidade.resposta(line) ?: return
        velocidadeResposta?.complete((r !is EscutaVelocidade.Resposta.Erro) to EscutaVelocidade.mensagem(r))
        velocidadeResposta = null
    }

    /** Respostas "# senha ...": manda a senha quando pedida, guarda a nova quando trocada, avisa a tela. */
    private fun handleSenha(line: String) {
        val s = sessao ?: return
        val (r, enviar) = s.aoReceber(line) ?: return
        if (enviar != null) {
            try {
                activeSerial?.writeEscutaLine(enviar)
            } catch (e: IOException) {
                Log.i(TAG, "Escuta CAN: senha não enviada (${e.message})")
            }
        }
        when (r) {
            EscutaSenha.Resposta.Ok -> ativa = this
            EscutaSenha.Resposta.Errada, is EscutaSenha.Resposta.Espera -> {
                if (ativa === this) ativa = null
                trocaResposta?.complete(false to "O ESP32 recusou a senha desta conexão. A senha não foi trocada.")
            }
            EscutaSenha.Resposta.Trocada -> {
                s.encerrarTroca()?.let { nova -> vehicleId?.let { AppSettings.setEsp32Senha(context, it, nova) } }
                vehicleId?.let { AppSettings.setEsp32SenhaPadraoVista(context, it, false) }
                trocaResposta?.complete(true to "Senha do Bluetooth trocada. O app já usa a nova.")
            }
            is EscutaSenha.Resposta.Erro -> {
                s.encerrarTroca()
                trocaResposta?.complete(false to EscutaSenha.mensagemErro(r.motivo))
            }
            is EscutaSenha.Resposta.Pedida -> Unit
        }
        val estado = when (r) {
            is EscutaSenha.Resposta.Pedida -> "pedida"
            EscutaSenha.Resposta.Ok -> "aceita"
            EscutaSenha.Resposta.Errada -> "recusada"
            is EscutaSenha.Resposta.Espera -> "espera"
            else -> null
        }
        if (estado != null && vehicleId != null) {
            val now = System.currentTimeMillis()
            ultimaSenha = EscutaSenhaVisto(vehicleId, estado, (r as? EscutaSenha.Resposta.Espera)?.segundos?.let { now + it * 1000L }, now)
        }
        EscutaSenha.statusTexto(r)?.let(onStatus)
    }

    private fun handle(line: String) {
        onRaw?.invoke(line)
        if (line.startsWith("# senha")) handleSenha(line)
        if (line.startsWith("# velocidade ")) handleVelocidade(line)
        val now = System.currentTimeMillis()
        meter.take(now)?.let { w ->
            info = info.withLink(w)
            onInfo(info)
            onValues(mapOf(LINK_LINES_S to w.linesPerSec, LINK_GAP_MS to w.maxGapMs.toDouble(), LINK_DROPPED to info.linkDropped.toDouble()), now)
        }
        if (line.startsWith("#")) Esp32Info.apply(info, line, now, frames)?.let {
            info = it
            onInfo(it)
            if (line.startsWith("# saude ")) {
                saudeReadings(it).takeIf { r -> r.isNotEmpty() }?.let { r -> onValues(r, now) }
                it.senhaPadrao?.let { p -> vehicleId?.let { vid -> AppSettings.setEsp32SenhaPadraoVista(context, vid, p) } }
            }
            return
        }
        Slcan.parseAmbient(line)?.let { ambient.accept(it, now)?.let { v -> onValues(v, now) }; return }
        Slcan.parseImu(line)?.let { onValues(it, System.currentTimeMillis()); return }
        Slcan.parseImu2(line)?.let { onValues(it, System.currentTimeMillis()); return }
        Slcan.parseMag(line)?.let { onValues(it, System.currentTimeMillis()); return }
        Slcan.parseCrank(line)?.let { onValues(it, System.currentTimeMillis()); return }
        Slcan.parseBattery(line)?.let {
            if (info.batt != "ok") { info = info.copy(batt = "ok"); onInfo(info) }
            onValues(it, System.currentTimeMillis())
            return
        }
        val frame = Slcan.parse(line) ?: return
        frames++
        val values = decoder.decode(frame)
        if (values.isNotEmpty()) {
            decoded++
            onValues(values, System.currentTimeMillis())
        }
    }

    /** Conecta e lê até [durationMs] (null = até cancelar), reconectando se o link cair. */
    suspend fun run(names: List<String>, durationMs: Long? = null) {
        val serial = BluetoothSerialManager(context)
        activeSerial = serial
        try {
            if (durationMs == null) loop(serial, names) else withTimeoutOrNull(durationMs) { loop(serial, names) }
        } finally {
            activeSerial = null
            serial.close()
        }
    }

    private suspend fun loop(serial: BluetoothSerialManager, names: List<String>) {
        var waitMs = RETRY_MIN_MS
        while (true) {
            if (!serial.hasConnectPermission()) { onStatus("Sem permissão de Bluetooth"); onLink(LINK_LOST); return }
            val device = serial.findBondedDevice(names)
            if (device == null) { onStatus("Adaptador de escuta não pareado"); onLink(LINK_LOST); return }
            val sessaoAqui = EscutaSenha.Sessao(::senhaAtual)
            try {
                onStatus("Conectando à escuta CAN…")
                onLink(LINK_CONNECTING)
                serial.connect(device)
                onStatus("Escuta CAN conectada")
                onLink(LINK_CONNECTED)
                waitMs = RETRY_MIN_MS
                meter = LinkMeter()
                sessao = sessaoAqui
                info = info.copy(senhaEstado = null, senhaEsperaS = null)
                serial.listenLines(meter, ::handle)
            } catch (e: CancellationException) {
                throw e
            } catch (e: IOException) {
                Log.i(TAG, "Escuta CAN: ${e.message}")
                onLink(LINK_LOST)
            } finally {
                if (ativa === this) ativa = null
                sessao = null
                trocaResposta?.complete(false to "A conexão com a escuta caiu. A senha pode não ter sido trocada.")
                serial.close()
            }
            when (info.senhaEstado) {
                // Senha recusada: tentar de novo com a mesma só levaria o ESP32 a bloquear; espera a pessoa digitar outra
                "recusada" -> {
                    onStatus("Senha do Bluetooth da escuta recusada")
                    val recusada = sessaoAqui.senhaEnviada
                    while (senhaAtual() == recusada) delay(SENHA_CONFERE_MS)
                    waitMs = RETRY_MIN_MS
                    continue
                }
                "espera" -> {
                    val s = info.senhaEsperaS
                    onStatus(EscutaSenha.statusTexto(EscutaSenha.Resposta.Espera(s)) ?: "Escuta CAN sem conexão; tentando de novo")
                    delay(maxOf(waitMs, (s ?: 60) * 1000L + 1000L))
                    continue
                }
                else -> onStatus("Escuta CAN sem conexão; tentando de novo")
            }
            delay(waitMs)
            waitMs = (waitMs * 2).coerceAtMost(RETRY_MAX_MS)
        }
    }

    companion object {
        /** Leituras do Bluetooth da escuta (vão à gravação e ao painel). */
        const val LINK_LINES_S = "esp_link_lines_s"
        const val LINK_GAP_MS = "esp_link_gap_ms"
        const val LINK_DROPPED = "esp_link_dropped"
        const val BT_CONG_S = "esp_bt_cong_s"
        const val BT_WAIT_MS = "esp_bt_wait_ms"
        const val BT_FAIL_B = "esp_bt_fail_b"
        /** Contadores do driver da rede (firmware 2.4): perdidos com a fila cheia ou pela correção da errata, estouro da FIFO e erros de recepção agora. */
        const val RX_MISSED = "esp_rx_missed"
        const val RX_OVERRUN = "esp_rx_overrun"
        const val RX_REC = "esp_rx_rec"

        /** Leituras da linha "# saude" já aplicada a [i]: só as que o firmware mandou. */
        fun saudeReadings(i: Esp32Info): Map<String, Double> = buildMap {
            i.btCongPerSec?.let { put(BT_CONG_S, it) }
            i.rxMissed?.let { put(RX_MISSED, it.toDouble()) }
            i.rxOverrun?.let { put(RX_OVERRUN, it.toDouble()) }
            i.rxErrorCounter?.let { put(RX_REC, it.toDouble()) }
            i.btWaitMaxMs?.let { put(BT_WAIT_MS, it.toDouble()); put(BT_FAIL_B, i.btFailBytes.toDouble()) }
        }

        /** Conexão com a escuta que está de pé com a senha aceita agora (para a troca pela tela); null sem nenhuma. */
        @Volatile var ativa: CanListenLink? = null
            private set
        /** O que a última conexão disse da senha (memória do processo, para a tela). */
        @Volatile var ultimaSenha: EscutaSenhaVisto? = null
            private set

        /** A pessoa digitou outra senha: a recusa da conexão anterior deixa de valer para a tela (a próxima conexão diz). */
        fun esquecerRecusa(vehicleId: String) {
            ultimaSenha?.let { if (it.vehicleId == vehicleId && it.estado == "recusada") ultimaSenha = null }
        }
        private const val TROCA_ESPERA_MS = 8_000L
        private const val SENHA_CONFERE_MS = 2_000L

        const val LINK_CONNECTING = "connecting"
        const val LINK_CONNECTED = "connected"
        const val LINK_LOST = "lost"
        private const val TAG = "CanListen"
        private const val RETRY_MIN_MS = 5_000L
        private const val RETRY_MAX_MS = 60_000L
    }
}

/**
 * Nível do tanque pela rede CAN: andando, o valor balança com curvas e inclinação. Só vale a média
 * de leituras com o carro parado há [STILL_MS], e só muda a estimativa se diferir mais que [MIN_CHANGE_L].
 *
 * O valor da rede é o do ponteiro do painel, amortecido: depois de abastecer ele só sobe com o motor
 * ligado, e devagar (no Uno, ~40 min de motor para ir de 17% a 97%). Por isso:
 * - subindo há menos de [SETTLE_MS], o ponteiro ainda está alcançando o tanque: só puxa a estimativa para cima;
 * - depois de um nível informado pela pessoa (abastecimento ou ajuste, [manualAt]), o ponteiro atrasado
 *   não baixa a estimativa até alcançá-la (ou por até [HOLD_MS], caso o registro estivesse errado).
 */
class TankAnchor(private val capacityL: Double) {
    private val window = ArrayDeque<Double>()
    private var stillSince: Long? = null
    private var lastPct: Double? = null
    private var lastRiseAt: Long? = null
    /** Nível informado cujo ponteiro já alcançou: a partir daí volta a valer o painel. */
    private var caughtUpFor: Long? = null

    /** @return novo nível em litros para a estimativa, ou null se ainda não há medida firme. */
    fun onReading(pct: Double, speedKmh: Double?, now: Long, currentEstimateL: Double?, manualAt: Long? = null): Double? {
        lastPct?.let { if (pct >= it + 1) lastRiseAt = now }
        lastPct = pct
        if (speedKmh == null || speedKmh >= 1) {
            stillSince = null
            window.clear()
            return null
        }
        if (stillSince == null) stillSince = now
        window.addLast(pct)
        if (window.size > MAX_SAMPLES) window.removeFirst()
        if (now - stillSince!! < STILL_MS || window.size < MIN_SAMPLES) return null
        val liters = window.sorted()[window.size / 2] / 100 * capacityL
        if (currentEstimateL == null) return liters
        val diff = liters - currentEstimateL
        val held = manualAt != null && now - manualAt in 0 until HOLD_MS && caughtUpFor != manualAt
        if (held && kotlin.math.abs(diff) <= MIN_CHANGE_L) caughtUpFor = manualAt
        val rising = lastRiseAt?.let { now - it < SETTLE_MS } == true
        if ((held || rising) && diff < 0) return null
        return if (kotlin.math.abs(diff) > MIN_CHANGE_L) liters else null
    }

    private companion object {
        const val STILL_MS = 10_000L
        const val MIN_SAMPLES = 5
        const val MAX_SAMPLES = 60
        const val MIN_CHANGE_L = 1.0
        const val SETTLE_MS = 10 * 60_000L
        const val HOLD_MS = 24 * 60 * 60_000L
    }
}
