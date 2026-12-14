package com.universal.obddashboard.diagnostics

import android.content.Context
import android.os.Build
import com.universal.obddashboard.AppSettings
import com.universal.obddashboard.BuildConfig
import com.universal.obddashboard.obd.BleSerialManager
import com.universal.obddashboard.obd.BluetoothSerialManager
import com.universal.obddashboard.obd.ObdAdapters
import com.universal.obddashboard.obd.ObdLink
import com.universal.obddashboard.obd.ProfileParser
import com.universal.obddashboard.service.ObdForegroundService
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.serialization.json.put

/**
 * Console de diagnóstico (Ajustes → Diagnóstico → Console da rede): uma escuta passiva de [CanListener] por vez,
 * com conexão Bluetooth própria. Cada execução vira um arquivo diag_<data>_console-escuta.jsonl,
 * listado, exportado e apagado como os demais arquivos de diagnóstico.
 *
 * As linhas ficam num buffer com número de sequência; a tela busca as novas a cada poucos
 * centésimos ([poll]), então sair e voltar para a tela não perde nada.
 */
object ConsoleSession {

    const val FILE_TAG = "console-escuta"
    const val FILE_TAG_IDENTIFY = "console-identificar"

    enum class Mode { LISTEN, IDENTIFY }
    private const val MAX_LINES = 2000

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val lock = Any()
    private val lines = ArrayDeque<String>()
    private var seq = 0L
    private var job: Job? = null

    /** Enquanto true, o gatilho automático por Bluetooth não inicia a captura (o adaptador é do console). */
    @Volatile var isActive = false
        private set

    @Volatile var activeFile: String? = null
        private set

    class Snapshot(val running: Boolean, val seq: Long, val lines: List<String>, val file: String?)

    /** @return null se começou, ou o motivo de não poder começar. */
    fun start(context: Context, baud: CanListener.Baud?, mode: Mode = Mode.LISTEN): String? {
        val app = context.applicationContext
        synchronized(lock) {
            if (isActive) return "O console já está escutando"
            if (ObdForegroundService.isRunning) return "Encerre a captura antes de usar o console: o adaptador só atende um de cada vez"
            isActive = true
            lines.clear()
        }
        job = scope.launch { run(app, baud, mode) }
        return null
    }

    fun stop() {
        job?.cancel()
    }

    /** Linhas com sequência maior que [since] (no máximo as últimas [MAX_LINES]). */
    fun poll(since: Long): Snapshot = synchronized(lock) {
        val first = seq - lines.size + 1
        // [since] vem da interface: fora da faixa conhecida, vale o começo ou o fim (sem estourar a conta)
        val from = since.coerceIn(first - 1, seq) + 1
        Snapshot(isActive, seq, lines.drop((from - first).toInt()), activeFile)
    }

    private fun out(line: String) = synchronized(lock) {
        lines.addLast(line)
        if (lines.size > MAX_LINES) lines.removeFirst()
        seq++
    }

    private suspend fun run(context: Context, baud: CanListener.Baud?, mode: Mode) {
        val serial = BluetoothSerialManager(context)
        val ble = BleSerialManager(context)
        var recorder: DiagnosticRecorder? = null
        try {
            if (!serial.hasConnectPermission()) {
                out("! Sem permissão de Bluetooth")
                return
            }
            val defaults = runCatching { ProfileParser.loadSelected(context).profile.adapter.deviceNames }.getOrDefault(emptyList())
            val names = AppSettings.adapterNames(context, defaults)
            val choice = ObdAdapters.choose(serial, names)
            if (choice is ObdAdapters.Choice.NotPaired) {
                out("! Adaptador não pareado (${names.joinToString()})")
                return
            }
            val address = when (choice) {
                is ObdAdapters.Choice.Ble -> choice.address
                is ObdAdapters.Choice.Classic -> choice.device.address
                ObdAdapters.Choice.NotPaired -> return
            }
            val dir = ObdForegroundService.diagnosticsDir(context)
            val rec = DiagnosticRecorder(DiagnosticRecorder.newFile(dir, if (mode == Mode.IDENTIFY) FILE_TAG_IDENTIFY else FILE_TAG))
            recorder = rec
            activeFile = rec.file.name
            rec.event("session") {
                put("mode", if (mode == Mode.IDENTIFY) "adapter_identify" else "can_listen")
                put("baud_requested", baud?.name ?: "auto")
                put("app_version", BuildConfig.VERSION_NAME)
                put("app_build", BuildConfig.VERSION_CODE)
                put("device", "${Build.MANUFACTURER} ${Build.MODEL}")
                put("adapter", address)
                put("transport", if (choice is ObdAdapters.Choice.Ble) "ble" else "classic")
            }
            out("# Conectando a ${ObdAdapters.displayName(names)}…")
            val link: ObdLink = when (choice) {
                is ObdAdapters.Choice.Ble -> ble.also { it.connect(choice.address) }
                is ObdAdapters.Choice.Classic -> serial.also { it.connect(choice.device) }
                ObdAdapters.Choice.NotPaired -> return
            }
            if (link === ble) rec.event("adapter_ble") { put("service", ble.serviceLabel ?: ""); put("payload", ble.payloadBytes) }
            if (mode == Mode.IDENTIFY) {
                out("# Conectado. Só comandos internos do adaptador: nada é enviado ao carro.")
                AdapterIdentify(link, rec, ::out).run()
            } else {
                out("# Conectado. Modo somente escuta: nada é enviado ao carro.")
                CanListener(link, rec, ::out).run(baud)
            }
            out("# Fim. Gravado em ${rec.file.name}")
        } catch (e: CancellationException) {
            out("# Interrompido")
            recorder?.event("can_listen") { put("phase", "cancelled") }
            throw e
        } catch (e: CanListener.NotSilentException) {
            out("! ${e.message}")
        } catch (e: Exception) {
            out("! Falha: ${e.message ?: e}")
            recorder?.error("console", e)
        } finally {
            serial.close()
            ble.close()
            recorder?.close()
            activeFile = null
            isActive = false
        }
    }
}
