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
import org.json.JSONArray
import org.json.JSONObject

/**
 * Ponte JavaScript "AndroidTpms": Ajustes → Pneus (sensores TPMS de bico pareados neste veículo, unidade e calibragem).
 * O pareamento lista os sensores novos vistos (pressão, variação e sinal) e só grava o que o usuário escolher
 * ([pickTpms]). Nada é mandado aos sensores.
 */
class TpmsBridge(private val activity: MainActivity) {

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
        val m = com.universal.obddashboard.tpms.TpmsMonitor
        return JSONObject().put("unit", c.unit).put("targetFrontKpa", c.targetFrontKpa).put("targetRearKpa", c.targetRearKpa)
            .put("sensors", sensors).put("unknownCount", m.unknownCount).put("unknownLast", m.unknownLast ?: JSONObject.NULL).toString()
    }

    /** Unidade da tela e pressão recomendada a frio (kPa manométrico, de 100 a 500). */
    @JavascriptInterface
    fun setTpms(unit: String, frontKpa: Double, rearKpa: Double): String {
        if (unit !in TpmsConfig.UNITS) return "Unidade inválida."
        if (frontKpa !in 100.0..500.0 || rearKpa !in 100.0..500.0) return "Calibragem fora da faixa (1 a 5 bar)."
        AppSettings.setTpmsConfig(activity, AppSettings.tpmsConfig(activity).copy(unit = unit, targetFrontKpa = frontKpa, targetRearKpa = rearKpa))
        return "ok"
    }

    /** Pareamento em andamento: os sensores novos vistos, com a pressão da primeira leitura. */
    private class Seen(val id: String, val token: String, var c: TpmsPairing.Candidate, val firstKpa: Double, val firstAt: Long, var at: Long)
    private val seen = LinkedHashMap<String, Seen>()
    @Volatile private var scanner: TpmsScanner? = null
    @Volatile private var pairStartedAt = 0L

    /**
     * Começa a procurar sensores que ainda não são deste carro (por até 3 minutos). A tela lista todos com a pressão, o
     * quanto ela mudou desde que apareceu e o sinal; quem pareia escolhe (pelo manômetro, ou tirando um pouco de ar da
     * roda: a pressão do sensor certo cai). @return "ok" ou o erro
     */
    @JavascriptInterface
    fun startTpmsPair(): String {
        stopTpmsPair()
        val config = AppSettings.tpmsConfig(activity)
        val sc = TpmsScanner(activity) { id, reading, rssi ->
            if (config.posOf(id) != null) return@TpmsScanner
            val now = System.currentTimeMillis()
            synchronized(seen) {
                val s = seen[id]
                val cand = TpmsPairing.Candidate(id, reading, rssi)
                if (s == null) seen[id] = Seen(id, "s${seen.size + 1}", cand, reading.kpa, now, now)
                else { s.c = cand; s.at = now }
            }
        }
        sc.missingPermission()?.let { p ->
            activity.runOnUiThread { activity.requestPermission(p) }
            return "Permita \"Aparelhos por perto\" e toque em Parear de novo."
        }
        synchronized(seen) { seen.clear() }
        if (!sc.start()) return "Ligue o Bluetooth do celular e tente de novo."
        scanner = sc
        pairStartedAt = System.currentTimeMillis()
        return "ok"
    }

    /**
     * {active, elapsedMs, failed, suggest, sensors:[{token, shortId, format, kpa, firstKpa, tempC, rssi, wheelHint, ageMs}]}
     * (sem o endereço inteiro). Para sozinho depois de 3 minutos.
     */
    @JavascriptInterface
    fun listTpmsPair(): String {
        val now = System.currentTimeMillis()
        if (scanner != null && now - pairStartedAt > PAIR_TIMEOUT_MS) stopTpmsPair()
        val list = synchronized(seen) { seen.values.toList() }
        val suggest = TpmsPairing.suggest(list.filter { now - it.at < FRESH_MS }.map { it.c })
        val arr = JSONArray()
        list.sortedByDescending { it.c.rssi }.forEach { s ->
            arr.put(
                JSONObject().put("token", s.token).put("shortId", TpmsPairing.shortId(s.id)).put("format", s.c.reading.format.label)
                    .put("kpa", s.c.reading.kpa).put("firstKpa", s.firstKpa).put("tempC", s.c.reading.tempC.orNull())
                    .put("rssi", s.c.rssi).put("wheelHint", s.c.reading.wheelHint ?: JSONObject.NULL).put("ageMs", now - s.at),
            )
        }
        return JSONObject().put("active", scanner != null).put("elapsedMs", now - pairStartedAt)
            .put("failed", scanner?.failedCode ?: JSONObject.NULL)
            .put("suggest", list.firstOrNull { it.id == suggest?.id }?.token ?: JSONObject.NULL)
            .put("sensors", arr).toString()
    }

    @JavascriptInterface
    fun stopTpmsPair() {
        scanner?.stop()
        scanner = null
    }

    /** Grava na roda [pos] o sensor escolhido na lista do pareamento ([token] da [listTpmsPair]). */
    @JavascriptInterface
    fun pickTpms(pos: String, token: String): String {
        val s = synchronized(seen) { seen.values.firstOrNull { it.token == token } } ?: return "Sensor não encontrado: procure de novo."
        val r = confirmTpms(pos, s.id, s.c.reading.format.label)
        if (r == "ok") {
            stopTpmsPair()
            synchronized(seen) { seen.clear() }
        }
        return r
    }

    /** Grava o sensor [id] na roda [pos] (usado pelo [pickTpms]). */
    private fun confirmTpms(pos: String, id: String, format: String): String {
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
        const val PAIR_TIMEOUT_MS = 180_000L
        /** Só sugere entre os que mandaram leitura há pouco. */
        const val FRESH_MS = 30_000L
    }
}
