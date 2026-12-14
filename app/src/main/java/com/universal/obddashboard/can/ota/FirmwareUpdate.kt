package com.universal.obddashboard.can.ota

import android.bluetooth.BluetoothDevice
import android.content.Context
import android.os.Build
import android.util.Log
import com.universal.obddashboard.AppSettings
import com.universal.obddashboard.BuildConfig
import com.universal.obddashboard.Vehicles
import com.universal.obddashboard.can.Esp32Info
import com.universal.obddashboard.can.EscutaSenha
import com.universal.obddashboard.diagnostics.DiagnosticRecorder
import com.universal.obddashboard.obd.BluetoothSerialManager
import com.universal.obddashboard.service.ObdForegroundService
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.put
import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Atualização do firmware do ESP32 da escuta CAN pelo Bluetooth, numa sessão avulsa (fora da captura), pedida em
 * Ajustes → Conexões → Escuta CAN:
 *
 * 1. confere o pacote do APK; encerra a captura, se houver (a pessoa já confirmou), e espera ela parar;
 * 2. conecta ao ESP32 escolhido para a escuta (mandando a senha do Bluetooth do veículo, se o firmware 2.7 pedir) e
 *    espera a "# saude" (até 15 s): só segue com `ota=1` e versão não mais nova; com a mesma versão do app, só grava de
 *    novo se a pessoa já confirmou ([run] com `overwrite`), senão para e devolve [Result.sameVersion] para a tela
 *    perguntar;
 * 3. manda a imagem ([OtaProtocol]) mostrando o progresso;
 * 4. depois do reinício, reconecta (até 60 s) e espera a versão nova se confirmar (`ota_estado=ok` ou "# ota confirmada",
 *    até 90 s). A versão antiga ou `ota_voltou=1` = não subiu (o ESP32 voltou sozinho para a anterior).
 *
 * Roda num escopo próprio: fechar a tela não interrompe a gravação. Uma por vez.
 *
 * Cada tentativa vira uma gravação de diagnóstico própria (`diag_<data>_firmware-ota.jsonl`, em Ajustes → Diagnóstico),
 * mesmo com a gravação da captura desligada: as fases da tela (`ota_phase`), as conexões (`ota_connect`), o pacote
 * (`ota_package`), cada linha do ESP32 e o que o app mandou ([BluetoothOtaLink]) e o resultado (`ota_result`).
 */
object FirmwareUpdate {
    /** Fases para a tela: preparando, encerrando, conectando, conferindo, enviando, verificando, reiniciando, reconectando, confirmando, concluido, erro. */
    data class Progress(
        val phase: String = "parado",
        val pct: Int? = null,
        val sent: Int = 0,
        val total: Int = 0,
        val message: String = "",
        val active: Boolean = false,
        val ok: Boolean? = null,
        val at: Long = 0,
    )

    /** [sameVersion]: o ESP32 já tem esta versão e a pessoa ainda não confirmou gravar de novo (nada foi enviado). */
    data class Result(val ok: Boolean, val message: String, val sameVersion: String? = null)

    @Volatile var progress = Progress()
        private set

    val isActive: Boolean get() = running.get()

    /** Nome da gravação de diagnóstico desta atualização, enquanto ela roda (não pode ser apagada). */
    @Volatile var activeFile: String? = null
        private set

    @Volatile private var recorder: DiagnosticRecorder? = null
    const val FILE_TAG = "firmware-ota"

    private val running = AtomicBoolean(false)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private const val TAG = "FirmwareUpdate"
    private const val SAUDE_WAIT_MS = 15_000L
    private const val CAPTURE_STOP_WAIT_MS = 30_000L
    private const val RECONNECT_WINDOW_MS = 60_000L
    private const val CONFIRM_WINDOW_MS = 90_000L
    private const val RESTART_PAUSE_MS = 2_500L
    private const val RETRY_PAUSE_MS = 3_000L

    private class Stop(message: String) : Exception(message)

    /**
     * Faz a atualização inteira e devolve o resultado. [stopCapture]: a pessoa aceitou encerrar a captura em andamento.
     * [overwrite]: a pessoa confirmou gravar de novo a mesma versão que o ESP32 já tem.
     */
    suspend fun run(context: Context, stopCapture: Boolean, overwrite: Boolean = false): Result {
        if (!running.compareAndSet(false, true)) return Result(false, "Já há uma atualização do firmware em andamento.")
        val c = context.applicationContext
        val job = scope.async {
            val rec = openRecorder(c, stopCapture, overwrite)
            try {
                val r = try {
                    session(c, stopCapture, overwrite)
                } catch (e: Stop) {
                    Result(false, e.message ?: "Falhou.")
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    Log.w(TAG, "Atualização do firmware", e)
                    rec?.error("firmware_ota", e)
                    Result(false, "Falha inesperada: ${e.message ?: e.javaClass.simpleName}. A versão atual continua.")
                }
                val p = progress
                if (r.sameVersion != null) set("mesma_versao", null, r.message, active = false)
                else set(if (r.ok) "concluido" else "erro", if (r.ok) 100 else p.pct, r.message, p.sent, p.total, active = false, ok = r.ok)
                rec?.event("ota_result") {
                    put("ok", r.ok)
                    put("message", r.message)
                    r.sameVersion?.let { put("same_version", it) }
                    put("sent", p.sent)
                    put("total", p.total)
                }
                r
            } finally {
                recorder = null
                activeFile = null
                rec?.close()
                running.set(false)
            }
        }
        return job.await()
    }

    /**
     * Lembra a versão do ESP32 vista numa "# saude" (captura ou sessão), para oferecer a atualização depois sem conexão.
     * Só grava quando algo muda.
     */
    fun remember(c: Context, vehicleId: String, info: Esp32Info) {
        val ota = info.ota ?: return
        val key = listOf(vehicleId, info.firmware, ota, info.otaVoltou, info.otaEstado).joinToString("|")
        if (key == lastRemembered) return
        lastRemembered = key
        val cur = AppSettings.esp32Firmware(c, vehicleId)
        val next = cur.seen(info.firmware, ota, info.otaVoltou, info.otaEstado == "pendente")
        if (next != cur) AppSettings.setEsp32Firmware(c, vehicleId, next)
    }

    @Volatile private var lastRemembered: String? = null

    private fun set(phase: String, pct: Int?, message: String, sent: Int = 0, total: Int = 0, active: Boolean = true, ok: Boolean? = null) {
        val before = progress
        progress = Progress(phase, pct, sent, total, message, active, ok, System.currentTimeMillis())
        // Só as mudanças de fase ou de frase: o avanço de cada bloco já aparece nas linhas "# ota recebido=".
        if (phase != before.phase || message != before.message) recorder?.event("ota_phase") {
            put("phase", phase)
            pct?.let { put("pct", it) }
            put("message", message)
        }
    }

    /** Abre a gravação de diagnóstico da tentativa; sem ela (disco, permissão), a atualização segue sem gravar. */
    private fun openRecorder(c: Context, stopCapture: Boolean, overwrite: Boolean): DiagnosticRecorder? = try {
        DiagnosticRecorder(DiagnosticRecorder.newFile(ObdForegroundService.diagnosticsDir(c), FILE_TAG)).also { rec ->
            recorder = rec
            activeFile = rec.file.name
            rec.event("session") {
                put("mode", "firmware_ota")
                put("app_version", BuildConfig.VERSION_NAME)
                put("app_build", BuildConfig.VERSION_CODE)
                put("device", "${Build.MANUFACTURER} ${Build.MODEL}")
                put("stop_capture", stopCapture)
                put("overwrite", overwrite)
            }
        }
    } catch (e: Exception) {
        Log.w(TAG, "Gravação de diagnóstico da atualização", e)
        null
    }

    private fun fail(message: String): Nothing = throw Stop(message)

    /** A mesma frase da tela, antes de gravar de novo a versão que o ESP32 já tem. */
    fun sameVersionMessage(version: String) = "O ESP32 já está com o firmware $version, a versão deste app. Gravar de novo mesmo assim?"

    private suspend fun session(c: Context, stopCapture: Boolean, overwrite: Boolean): Result {
        lastRemembered = null
        val vehicleId = Vehicles.selectedId(c)
        set("preparando", null, "Conferindo o pacote do firmware…")
        val loaded = FirmwarePackage.fromAssets(c)
        val pkg = loaded.pkg ?: fail(loaded.problem ?: "Este app não traz firmware para o ESP32.")
        recorder?.event("ota_package") {
            put("version", pkg.version)
            put("size", pkg.size)
            put("sha256", pkg.sha256)
        }

        if (ObdForegroundService.isRunning) {
            if (!stopCapture) fail("Encerre a captura antes de atualizar o firmware.")
            set("encerrando", null, "Encerrando a captura…")
            ObdForegroundService.stop(c)
            withTimeoutOrNull(CAPTURE_STOP_WAIT_MS) { while (ObdForegroundService.isRunning) delay(300) }
                ?: fail("A captura não encerrou. Encerre pelo botão e tente de novo.")
            delay(RESTART_PAUSE_MS) // o ESP32 solta a conexão da captura
        }

        val serial = BluetoothSerialManager(c)
        if (!serial.hasConnectPermission()) fail("Permita o Bluetooth para o app.")
        if (!serial.isBluetoothOn()) fail("Ligue o Bluetooth do celular.")
        val names = AppSettings.canAdapterNames(c)
        if (names.isEmpty()) fail("Escolha o adaptador de escuta CAN (ESP32) e salve.")
        val device = serial.findBondedDevice(names) ?: fail("O ESP32 da escuta não está pareado neste celular.")

        set("conectando", null, "Conectando ao ESP32…")
        val senha = { AppSettings.esp32Senha(c, vehicleId) }
        val link = connect(serial, device, senha, attempts = 3) ?: fail("Não deu para conectar ao ESP32. Confira se a chave está ligada e o celular perto do carro.")
        val before: Esp32Info
        try {
            set("conferindo", null, "Esperando o ESP32 dizer a versão (até 15 s)…")
            before = waitSaude(link, SAUDE_WAIT_MS)
                ?: fail("O ESP32 não disse a versão em 15 s. Confira se a chave está ligada e tente de novo.")
            remember(c, vehicleId, before)
            val esp = before.firmware
            if (before.ota != true) fail("O firmware ${esp ?: "deste ESP32"} não aceita atualização pelo app: gravação só pelo cabo USB.")
            val cmp = FirmwareVersion.compare(pkg.version, esp) ?: fail("O ESP32 não informou uma versão válida.")
            if (cmp < 0) fail("O ESP32 já tem uma versão mais nova ($esp) que a do app (${pkg.version}).")
            if (cmp == 0 && !overwrite) return Result(false, sameVersionMessage(pkg.version), sameVersion = pkg.version)

            AppSettings.setEsp32Firmware(c, vehicleId, AppSettings.esp32Firmware(c, vehicleId).trying(pkg.version, esp))
            set("enviando", 0, "Enviando o firmware ao ESP32…", 0, pkg.size)
            try {
                OtaProtocol(link).send(pkg) { step, done, total ->
                    when (step) {
                        OtaProtocol.Step.HEADER -> set("enviando", 0, "Pedindo ao ESP32 para receber o firmware…", 0, total)
                        OtaProtocol.Step.SENDING -> set("enviando", done * 100 / total, "Enviando o firmware ao ESP32…", done, total)
                        OtaProtocol.Step.VERIFYING -> set("verificando", 100, "O ESP32 está conferindo a imagem e a assinatura…", done, total)
                        OtaProtocol.Step.RESTARTING -> set("reiniciando", 100, "Firmware conferido. O ESP32 está reiniciando com a versão nova…", done, total)
                    }
                }
            } catch (e: OtaException) {
                AppSettings.setEsp32Firmware(c, vehicleId, AppSettings.esp32Firmware(c, vehicleId).notWritten())
                fail(e.message ?: "Falhou a gravação. A versão atual continua.")
            }
        } finally {
            link.close()
        }

        delay(RESTART_PAUSE_MS)
        return confirm(c, vehicleId, serial, device, senha, pkg.version, before.firmware)
    }

    /** Reconecta depois do reinício e espera a versão nova se confirmar. */
    private suspend fun confirm(
        c: Context, vehicleId: String, serial: BluetoothSerialManager, device: BluetoothDevice, senha: () -> String, version: String, old: String?,
    ): Result {
        set("reconectando", 100, "Reconectando ao ESP32 depois do reinício (até 1 min)…")
        val reconnectUntil = System.currentTimeMillis() + RECONNECT_WINDOW_MS
        var confirmUntil: Long? = null
        var sawPending = false
        while (System.currentTimeMillis() < (confirmUntil ?: reconnectUntil)) {
            val link = connect(serial, device, senha, attempts = 1)
            if (link == null) {
                delay(RETRY_PAUSE_MS)
                continue
            }
            if (confirmUntil == null) confirmUntil = System.currentTimeMillis() + CONFIRM_WINDOW_MS
            set("confirmando", 100, "Conectado. Esperando o ESP32 confirmar a versão nova…")
            try {
                var info = Esp32Info()
                while (true) {
                    val left = confirmUntil - System.currentTimeMillis()
                    if (left <= 0) break
                    val line = link.nextLine(left) ?: break
                    senhaRecusada(link.senhaResposta)?.let { return Result(false, "$it O firmware $version já foi gravado; confira a versão quando a escuta conectar.") }
                    info = Esp32Info.apply(info, line, System.currentTimeMillis(), 0) ?: continue
                    if (line.startsWith("# saude ")) {
                        remember(c, vehicleId, info)
                        if (info.firmware != version || info.otaVoltou == true) {
                            return Result(false, "A versão $version não subiu; o ESP32 voltou para a ${info.firmware ?: old ?: "anterior"}. Ele continua funcionando com ela.")
                        }
                        if (info.otaEstado != "pendente") return Result(true, "Firmware $version gravado e confirmado no ESP32.")
                        sawPending = true
                        set("confirmando", 100, "O ESP32 subiu com a $version; esperando ele se confirmar (cerca de 30 s)…")
                    } else if (line == "# ota confirmada" && info.firmware == version) {
                        remember(c, vehicleId, info.copy(ota = info.ota ?: true))
                        return Result(true, "Firmware $version gravado e confirmado no ESP32.")
                    }
                }
            } catch (e: IOException) {
                Log.i(TAG, "Conexão caiu esperando a confirmação: ${e.message}")
            } finally {
                link.close()
            }
            delay(RETRY_PAUSE_MS)
        }
        return when {
            sawPending -> Result(false, "O ESP32 subiu com a $version, mas ainda não se confirmou. Deixe a chave ligada mais um minuto e confira aqui de novo.")
            confirmUntil != null -> Result(false, "O ESP32 voltou a conectar, mas não disse a versão. Confira aqui de novo daqui a pouco.")
            else -> Result(false, "O ESP32 não voltou a conversar depois de reiniciar. Desligue e ligue a chave; se ele voltar na versão anterior, a atualização não pegou.")
        }
    }

    private suspend fun connect(serial: BluetoothSerialManager, device: BluetoothDevice, senha: () -> String, attempts: Int): BluetoothOtaLink? {
        repeat(attempts) { n ->
            try {
                serial.connect(device)
                recorder?.event("ota_connect") { put("attempt", n + 1); put("ok", true) }
                return BluetoothOtaLink(serial, senha, recorder).also { it.start(scope) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: IOException) {
                Log.i(TAG, "Conexão com o ESP32 (tentativa ${n + 1}): ${e.message}")
                recorder?.event("ota_connect") { put("attempt", n + 1); put("ok", false); put("error", e.message ?: e.toString()) }
                serial.close()
                if (n < attempts - 1) delay(RETRY_PAUSE_MS)
            } catch (e: SecurityException) {
                fail("Permita o Bluetooth para o app.")
            }
        }
        return null
    }

    /** Espera a primeira "# saude" da conexão e devolve o estado montado até ela; null no tempo-limite. */
    private suspend fun waitSaude(link: BluetoothOtaLink, timeoutMs: Long): Esp32Info? {
        val until = System.currentTimeMillis() + timeoutMs
        var info = Esp32Info()
        try {
            while (true) {
                val left = until - System.currentTimeMillis()
                if (left <= 0) return null
                val line = link.nextLine(left) ?: return null
                senhaRecusada(link.senhaResposta)?.let { fail("$it A versão atual continua.") }
                info = Esp32Info.apply(info, line, System.currentTimeMillis(), 0) ?: continue
                if (line.startsWith("# saude ")) return info
            }
        } catch (e: IOException) {
            senhaRecusada(link.senhaResposta)?.let { fail("$it A versão atual continua.") }
            fail("A conexão com o ESP32 caiu antes de começar. A versão atual continua.")
        }
    }

    /** Mensagem se o ESP32 recusou a senha do Bluetooth nesta conexão (firmware 2.7); null se não. */
    internal fun senhaRecusada(r: EscutaSenha.Resposta?): String? = when (r) {
        EscutaSenha.Resposta.Errada -> "o ESP32 recusou a senha do Bluetooth. Digite a senha em Ajustes → Escuta CAN → Senha do Bluetooth."
        is EscutaSenha.Resposta.Espera -> "o ESP32 recusou a senha do Bluetooth (muitas tentativas erradas). Espere${r.segundos?.let { " $it s" }.orEmpty()} e confira a senha em Ajustes → Escuta CAN."
        else -> null
    }?.replaceFirstChar { it.uppercase() }
}
