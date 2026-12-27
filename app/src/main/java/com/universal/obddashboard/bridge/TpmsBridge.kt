package com.universal.obddashboard.bridge

import android.webkit.JavascriptInterface
import com.universal.obddashboard.AppSettings
import com.universal.obddashboard.MainActivity
import com.universal.obddashboard.orNull
import com.universal.obddashboard.tpms.TpmsConfig
import com.universal.obddashboard.tpms.TpmsDecoder
import com.universal.obddashboard.tpms.TpmsPairing
import com.universal.obddashboard.tpms.TpmsReadings
import com.universal.obddashboard.tpms.TpmsScanner
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException

/**
 * Ponte JavaScript "AndroidTpms": Ajustes → Pneus (sensores TPMS de bico pareados neste veículo, unidade e calibragem).
 * O pareamento escuta os anúncios por até 2 minutos e devolve o sensor novo de sinal mais forte; só grava depois que o
 * usuário confirma ([confirmTpms]). Nada é mandado aos sensores.
 */
class TpmsBridge(private val activity: MainActivity) {

    @Volatile private var pairing: CompletableDeferred<Unit>? = null

    /** {unit, targetFrontKpa, targetRearKpa, sensors: [{pos, id, format, kpa, tempC, ageMs}]} */
    @JavascriptInterface
    fun getTpms(): String {
        val c = AppSettings.tpmsConfig(activity)
        val now = System.currentTimeMillis()
        val sensors = JSONArray()
        c.sensors.forEach { s ->
            val last = TpmsReadings.get(s.id)
            sensors.put(
                JSONObject().put("pos", s.pos).put("id", TpmsPairing.shortId(s.id)).put("format", s.format)
                    .put("kpa", last?.reading?.kpa.orNull()).put("tempC", last?.reading?.tempC.orNull())
                    .put("ageMs", last?.let { now - it.at } ?: JSONObject.NULL),
            )
        }
        return JSONObject().put("unit", c.unit).put("targetFrontKpa", c.targetFrontKpa).put("targetRearKpa", c.targetRearKpa)
            .put("sensors", sensors).toString()
    }

    /** Unidade da tela e pressão recomendada a frio (kPa manométrico, de 100 a 500). */
    @JavascriptInterface
    fun setTpms(unit: String, frontKpa: Double, rearKpa: Double): String {
        if (unit !in TpmsConfig.UNITS) return "Unidade inválida."
        if (frontKpa !in 100.0..500.0 || rearKpa !in 100.0..500.0) return "Calibragem fora da faixa (1 a 5 bar)."
        AppSettings.setTpmsConfig(activity, AppSettings.tpmsConfig(activity).copy(unit = unit, targetFrontKpa = frontKpa, targetRearKpa = rearKpa))
        return "ok"
    }

    /**
     * Procura por até 2 minutos um sensor que ainda não é deste carro. Responde {id, format, kpa, tempC, rssi}
     * (id completo, para o [confirmTpms]) ou o erro. Quando acha o primeiro, espera mais 4 s e fica com o de sinal
     * mais forte: um sensor recém-rosqueado no carro está mais perto que os dos vizinhos.
     */
    @JavascriptInterface
    fun pairTpms(requestId: String) = activity.answerAsync(requestId) {
        val config = AppSettings.tpmsConfig(activity)
        val found = HashMap<String, TpmsPairing.Candidate>()
        val first = CompletableDeferred<Unit>()
        val cancel = CompletableDeferred<Unit>().also { pairing = it }
        val scanner = TpmsScanner(activity) { id, reading, rssi ->
            if (config.posOf(id) != null) return@TpmsScanner
            synchronized(found) { found[id] = TpmsPairing.Candidate(id, reading, rssi) }
            first.complete(Unit)
        }
        scanner.missingPermission()?.let { p ->
            activity.runOnUiThread { activity.requestPermission(p) }
            throw IOException("Permita \"Aparelhos por perto\" e toque em Parear de novo.")
        }
        if (!scanner.start()) throw IOException("Ligue o Bluetooth do celular e tente de novo.")
        try {
            val got = withTimeoutOrNull(PAIR_TIMEOUT_MS) {
                kotlinx.coroutines.selects.select<Boolean> {
                    first.onAwait { true }
                    cancel.onAwait { false }
                }
            }
            if (got == false) throw IOException("Pareamento cancelado.")
            if (got == null) {
                scanner.failedCode?.let { throw IOException("O Android recusou a busca (código $it). Desligue e ligue o Bluetooth.") }
                throw IOException("Nenhum sensor novo em 2 minutos. Rosqueie o sensor no bico (ele só transmite com pressão) e tente de novo.")
            }
            withTimeoutOrNull(SETTLE_MS) { cancel.await() }?.let { throw IOException("Pareamento cancelado.") }
        } finally {
            scanner.stop()
            pairing = null
        }
        val best = TpmsPairing.pick(synchronized(found) { found.values.toList() }) ?: throw IOException("Nenhum sensor novo encontrado.")
        JSONObject().put("id", best.id).put("shortId", TpmsPairing.shortId(best.id)).put("format", best.reading.format.label)
            .put("kpa", best.reading.kpa).put("tempC", best.reading.tempC.orNull()).put("rssi", best.rssi)
            .put("wheelHint", best.reading.wheelHint ?: JSONObject.NULL).put("others", found.size - 1).toString()
    }

    @JavascriptInterface
    fun cancelTpmsPair() {
        pairing?.complete(Unit)
    }

    /** Grava o sensor achado pelo [pairTpms] na roda [pos]. */
    @JavascriptInterface
    fun confirmTpms(pos: String, id: String, format: String): String {
        if (pos !in TpmsConfig.POSITIONS) return "Roda inválida."
        if (TpmsDecoder.Format.entries.none { it.label == format }) return "Formato desconhecido."
        if (!TpmsPairing.validId(id)) return "Sensor inválido."
        val c = AppSettings.tpmsConfig(activity).pair(pos, id, format)
        AppSettings.setTpmsConfig(activity, c)
        forgetOthers(c)
        return "ok"
    }

    @JavascriptInterface
    fun unpairTpms(pos: String): String {
        val c = AppSettings.tpmsConfig(activity)
        c.sensorAt(pos)?.let { TpmsReadings.retain(c.sensors.filter { s -> s.pos != pos }.map { s -> s.id }) }
        AppSettings.setTpmsConfig(activity, c.unpair(pos))
        forgetOthers(c.unpair(pos))
        return "ok"
    }

    /** Rodízio: troca os sensores de duas rodas. */
    @JavascriptInterface
    fun swapTpms(a: String, b: String): String {
        if (a !in TpmsConfig.POSITIONS || b !in TpmsConfig.POSITIONS || a == b) return "Rodas inválidas."
        AppSettings.setTpmsConfig(activity, AppSettings.tpmsConfig(activity).swap(a, b))
        return "ok"
    }

    /** O histórico (vazamento lento) de quem saiu da configuração é apagado; um sensor novo começa do zero. */
    private fun forgetOthers(c: TpmsConfig) {
        val vid = com.universal.obddashboard.Vehicles.selectedId(activity)
        val t = com.universal.obddashboard.tpms.TpmsMonitor.trend(vid) { AppSettings.tpmsHistory(activity, vid) }
        t.retain(c.sensors.map { it.id })
        AppSettings.setTpmsHistory(activity, t.history(), vid)
    }

    private companion object {
        const val PAIR_TIMEOUT_MS = 120_000L
        const val SETTLE_MS = 4_000L
    }
}
