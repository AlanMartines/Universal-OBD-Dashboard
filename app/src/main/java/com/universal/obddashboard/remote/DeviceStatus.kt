package com.universal.obddashboard.remote

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import androidx.core.content.edit
import com.universal.obddashboard.can.Esp32Fault
import com.universal.obddashboard.can.Esp32Info
import org.json.JSONArray
import org.json.JSONObject

/**
 * Saúde do adaptador de escuta (ESP32) e do app, para o painel (POST /api/v1/device-status) e para a tela:
 * - o último estado do ESP32 visto em cada veículo (firmware, identidade do build, motivo do início, contadores, sensores);
 * - a última falha gravada pelo ESP32 (linha "# falha"), guardada até chegar outra;
 * - por que o Android fechou o app (ApplicationExitInfo, Android 11 ou mais novo).
 * Só leitura e envio: nada vai ao ESP32 nem ao carro.
 */
object DeviceStatus {
    private const val PREFS = "device_status"
    private const val KEY_ADAPTER = "adapter_"
    private const val KEY_FAULT = "fault_"
    private const val KEY_SENT_HASH = "sent_hash_"
    private const val KEY_SENT_AT = "sent_at_"
    /** Gravação do estado no aparelho: só quando o estado firme muda, ou a cada minuto (contadores). */
    private const val SAVE_EVERY_MS = 60_000L
    /** Envio ao painel: na hora quando o estado firme muda; senão, no máximo a cada 15 min. */
    const val SEND_EVERY_MS = 15 * 60_000L
    private const val MAX_EXITS = 5
    private const val EXITS_CACHE_MS = 60_000L

    private fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    @Volatile private var lastSavedAt = 0L
    @Volatile private var lastStable: String? = null

    /** Chamado a cada mudança do estado do ESP32 durante a captura. */
    fun onAdapterInfo(c: Context, vehicleId: String, info: Esp32Info, now: Long = System.currentTimeMillis()) {
        if (info.firmware == null && info.frames == null) return
        val adapter = adapterJson(info, now)
        val stable = stableOf(adapter).toString()
        val p = prefs(c)
        info.fault?.let { f ->
            val old = p.getString(KEY_FAULT + vehicleId, null)?.let { runCatching { JSONObject(it) }.getOrNull() }
            if (old == null || !sameFault(old, f)) p.edit { putString(KEY_FAULT + vehicleId, faultJson(f).toString()) }
        }
        if (stable == lastStable && now - lastSavedAt < SAVE_EVERY_MS) return
        lastStable = stable
        lastSavedAt = now
        p.edit { putString(KEY_ADAPTER + vehicleId, adapter.toString()) }
    }

    /** Última falha do adaptador do veículo, para a tela; null sem nenhuma. */
    fun lastFault(c: Context, vehicleId: String): JSONObject? =
        prefs(c).getString(KEY_FAULT + vehicleId, null)?.let { runCatching { JSONObject(it) }.getOrNull() }

    @Volatile private var exitsCache: Pair<Long, JSONArray>? = null

    /** Fechamentos recentes do app pelo Android (mais novo primeiro), com cache de um minuto. */
    fun appExits(c: Context, now: Long = System.currentTimeMillis()): JSONArray {
        exitsCache?.let { (at, list) -> if (now - at < EXITS_CACHE_MS) return list }
        val list = JSONArray()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            runCatching {
                val am = c.getSystemService(ActivityManager::class.java)
                am.getHistoricalProcessExitReasons(c.packageName, 0, MAX_EXITS).forEach { e ->
                    list.put(
                        JSONObject().put("at", e.timestamp).put("reason", exitReason(e.reason))
                            .put("description", e.description.orEmpty().filter { it >= ' ' && it != '<' && it != '>' }.take(160))
                            .put("importance", e.importance.coerceIn(0, 1000)),
                    )
                }
            }
        }
        exitsCache = now to list
        return list
    }

    /** Corpo do envio ao painel; null se ainda não há nada a mandar. */
    fun payload(c: Context, vehicleId: String, appVersion: String): JSONObject? {
        val p = prefs(c)
        val adapter = p.getString(KEY_ADAPTER + vehicleId, null)?.let { runCatching { JSONObject(it) }.getOrNull() }
        val fault = lastFault(c, vehicleId)
        val exits = appExits(c)
        val vehicle = com.universal.obddashboard.Vehicles.get(c, vehicleId)?.let { vehicleJson(it.manufactureYear, it.modelYear) }
        // "Pronto para viajar" (o mesmo de Ajustes): o painel mostra o que falta para a captura começar e seguir sozinha
        val ready = runCatching {
            val names = com.universal.obddashboard.obd.ProfileParser.loadSelected(c).profile.adapter.deviceNames
            com.universal.obddashboard.service.TravelReadiness.toStatus(com.universal.obddashboard.service.TravelReadiness.items(c, names))
        }.getOrNull()
        if (adapter == null && fault == null && exits.length() == 0 && vehicle == null && ready == null) return null
        return build(adapter, fault, exits, appVersion, vehicle).apply { if (ready != null) put("ready", ready) }
    }

    /** Manda se o estado firme mudou desde o último envio, ou a cada [SEND_EVERY_MS]. */
    fun shouldSend(c: Context, vehicleId: String, body: JSONObject, now: Long = System.currentTimeMillis()): Boolean {
        val p = prefs(c)
        return hashOf(body) != p.getString(KEY_SENT_HASH + vehicleId, null) || now - p.getLong(KEY_SENT_AT + vehicleId, 0L) >= SEND_EVERY_MS
    }

    fun markSent(c: Context, vehicleId: String, body: JSONObject, now: Long = System.currentTimeMillis()) =
        prefs(c).edit { putString(KEY_SENT_HASH + vehicleId, hashOf(body)).putLong(KEY_SENT_AT + vehicleId, now) }

    // --- Partes puras (testadas sem Android) ---

    internal fun build(adapter: JSONObject?, fault: JSONObject?, exits: JSONArray, appVersion: String, vehicle: JSONObject? = null): JSONObject =
        JSONObject()
            .put("appVersion", appVersion.filter { it.isLetterOrDigit() || it in "._+-" }.take(32))
            .put("adapter", adapter ?: JSONObject.NULL)
            .put("fault", fault ?: JSONObject.NULL)
            .put("appExits", exits)
            .apply { if (vehicle != null) put("vehicle", vehicle) }

    /** Ano de fabricação e do modelo do cadastro do veículo (a placa não vai ao painel); null sem nenhum. */
    internal fun vehicleJson(manufactureYear: Int?, modelYear: Int?): JSONObject? =
        if (manufactureYear == null && modelYear == null) null
        else JSONObject().put("manufactureYear", manufactureYear ?: JSONObject.NULL).put("modelYear", modelYear ?: JSONObject.NULL)

    /** O que muda devagar: o envio só sai na hora se isto mudar (os contadores sobem a cada 10 s). */
    internal fun hashOf(body: JSONObject): String {
        val stable = JSONObject(body.toString())
        stable.optJSONObject("adapter")?.let { stable.put("adapter", stableOf(it)) }
        return stable.toString().hashCode().toString(16)
    }

    private val VOLATILE = setOf("uptimeS", "frames", "seenAt", "rxMissed", "rxOverrun", "busErrors")

    internal fun stableOf(adapter: JSONObject): JSONObject {
        val o = JSONObject(adapter.toString())
        VOLATILE.forEach { o.remove(it) }
        return o
    }

    internal fun adapterJson(i: Esp32Info, now: Long): JSONObject = JSONObject().apply {
        i.firmware?.let { put("firmware", it) }
        i.bootReason?.let { put("bootReason", it) }
        i.elf?.let { put("elf", it) }
        i.idf?.let { put("idf", it) }
        i.core?.let { put("core", it) }
        i.uptimeS?.let { put("uptimeS", it) }
        put("restarts", i.restarts)
        i.abnormalRestarts?.let { put("abnormalRestarts", it) }
        // Velocidade da escuta (firmware 3.1: achada sozinha ou fixada no app)
        i.bitrateKbps?.takeIf { it > 0 && it <= 1000 }?.let { put("bitrateKbps", it) }
        i.bitrateMode?.takeIf { it == "auto" || it == "fixa" || it == "procurando" }?.let { put("bitrateMode", it) }
        i.frames?.let { put("frames", it) }
        i.lost?.let { put("lost", it) }
        i.busErrors?.let { put("busErrors", it) }
        i.rxMissed?.let { put("rxMissed", it) }
        i.rxOverrun?.let { put("rxOverrun", it) }
        i.bmp?.let { put("bmp", it) }
        i.lsm?.let { put("lsm", it) }
        i.mag?.let { put("mag", it) }
        i.magChip?.let { put("magChip", it) }
        i.batt?.let { put("batt", it) }
        put("resting", i.resting)
        i.error?.let { e -> put("error", e.filter { it >= ' ' && it != '<' && it != '>' }.take(120)) }
        // Atualização pelo app (firmware 2.6): aceita, área em uso, versão nova ainda pendente, última que não subiu
        i.ota?.let { put("ota", it) }
        i.particao?.takeIf { it.matches(Regex("[A-Za-z0-9_]{1,8}")) }?.let { put("particao", it) }
        i.otaEstado?.takeIf { it == "ok" || it == "pendente" }?.let { put("otaEstado", it) }
        i.otaVoltou?.let { put("otaVoltou", it) }
        // Senha do Bluetooth (firmware 2.7): só se ainda é a de fábrica; a senha nunca sai do aparelho
        i.senhaPadrao?.let { put("senhaPadrao", it) }
        put("seenAt", now)
    }

    internal fun faultJson(f: Esp32Fault): JSONObject = JSONObject().apply {
        f.task?.let { put("task", it) }
        f.pc?.let { put("pc", it) }
        put("backtrace", JSONArray(f.backtrace))
        f.elf?.let { put("elf", it) }
        f.firmware?.let { put("firmware", it) }
        put("receivedAt", f.receivedAt)
    }

    /** A mesma falha volta a cada conexão (o ESP32 repete a linha até 3 vezes): não troca a data de chegada. */
    internal fun sameFault(old: JSONObject, f: Esp32Fault): Boolean =
        old.optString("pc", "") == (f.pc ?: "") && old.optString("elf", "") == (f.elf ?: "") &&
            old.optString("task", "") == (f.task ?: "") &&
            old.optJSONArray("backtrace")?.let { a -> (0 until a.length()).map { a.optString(it) } } == f.backtrace

    /** Nomes do ApplicationExitInfo (os mesmos que o painel traduz). */
    internal fun exitReason(code: Int): String = when (code) {
        ApplicationExitInfo.REASON_ANR -> "ANR"
        ApplicationExitInfo.REASON_CRASH -> "CRASH"
        ApplicationExitInfo.REASON_CRASH_NATIVE -> "CRASH_NATIVE"
        ApplicationExitInfo.REASON_DEPENDENCY_DIED -> "DEPENDENCY_DIED"
        ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "EXCESSIVE_RESOURCE_USAGE"
        ApplicationExitInfo.REASON_EXIT_SELF -> "EXIT_SELF"
        ApplicationExitInfo.REASON_FREEZER -> "FREEZER"
        ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> "INITIALIZATION_FAILURE"
        ApplicationExitInfo.REASON_LOW_MEMORY -> "LOW_MEMORY"
        ApplicationExitInfo.REASON_OTHER -> "OTHER"
        ApplicationExitInfo.REASON_PACKAGE_STATE_CHANGE -> "PACKAGE_STATE_CHANGE"
        ApplicationExitInfo.REASON_PACKAGE_UPDATED -> "PACKAGE_UPDATED"
        ApplicationExitInfo.REASON_PERMISSION_CHANGE -> "PERMISSION_CHANGE"
        ApplicationExitInfo.REASON_SIGNALED -> "SIGNALED"
        ApplicationExitInfo.REASON_USER_REQUESTED -> "USER_REQUESTED"
        ApplicationExitInfo.REASON_USER_STOPPED -> "USER_STOPPED"
        else -> "UNKNOWN"
    }
}
