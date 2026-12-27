package com.universal.obddashboard.tpms

import com.universal.obddashboard.obd.AlertLevel
import com.universal.obddashboard.telemetry.ActiveAlert
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.util.Locale

/**
 * Pressão a frio, tendência (vazamento lento e rápido) e avisos dos pneus. Os limites são os mesmos da tela Pneus
 * (`TIRE` em dash.js): a tela e a voz dizem a mesma coisa.
 */
object TireRules {
    const val ATM_KPA = 101.325
    const val REF_C = 20.0
    const val CRIT_PCT = 0.8
    const val CRIT_KPA = 150.0
    const val LOW_PCT = 0.9
    const val HIGH_PCT = 1.2
    const val HOT_C = 75.0
    const val BATT_V = 2.5
    const val BATT_PCT = 20
    const val LOST_MS = 15 * 60_000L

    /** Pressão manométrica a 20 °C: P/T constante com a pressão absoluta; sem temperatura, a própria leitura. */
    fun coldKpa(kpa: Double, tempC: Double?): Double =
        if (tempC == null || !tempC.isFinite()) kpa else (kpa + ATM_KPA) * (REF_C + 273.15) / (tempC + 273.15) - ATM_KPA
}

/** Pontos da pressão a frio de um sensor ao longo dos dias, guardados nos ajustes do veículo (vão no backup). */
@Serializable
data class TpmsHistory(
    val points: Map<String, List<List<Double>>> = emptyMap(),
    /** Por sensor: [início do dia local (ms), menor e maior pressão a frio do dia (kPa)], até 30 dias (minigráfico). */
    val daily: Map<String, List<List<Double>>> = emptyMap(),
) {
    fun encode(): String = JSON.encodeToString(serializer(), this)

    companion object {
        private val JSON = Json { ignoreUnknownKeys = true }
        fun decode(s: String?): TpmsHistory = s?.let { runCatching { JSON.decodeFromString(serializer(), it) }.getOrNull() } ?: TpmsHistory()
    }
}

/**
 * Tendência da pressão a frio de cada sensor.
 *  - Vazamento lento: um ponto por sensor a cada 6 h no máximo, só da primeira leitura dos 10 primeiros minutos de cada
 *    captura (pneu ainda frio). Com 4 pontos ou mais cobrindo 3 dias ou mais (até 21 dias), a reta dá a perda por dia;
 *    perder 0,2 psi/dia ou mais (4× a perda natural de 1 a 2 psi/mês) e somar 1 psi ou mais é vazamento. Calibrar (subir
 *    0,7 psi ou mais) recomeça a conta.
 *  - Vazamento rápido: na captura, a pressão a frio cair 2 psi ou mais em 30 min.
 */
class TpmsTrend(history: TpmsHistory = TpmsHistory()) {
    data class Point(val t: Long, val kpa: Double)

    private val days = HashMap<String, MutableList<Point>>()
    /** Dia local → [menor, maior] pressão a frio, por sensor. */
    private val daily = HashMap<String, java.util.TreeMap<Long, DoubleArray>>()
    private val recent = HashMap<String, ArrayDeque<Point>>()
    private val sampledThisCapture = HashSet<String>()

    init {
        history.points.forEach { (id, list) -> days[id.uppercase()] = list.filter { it.size == 2 }.map { Point(it[0].toLong(), it[1]) }.toMutableList() }
        history.daily.forEach { (id, list) ->
            val m = java.util.TreeMap<Long, DoubleArray>()
            list.filter { it.size == 3 }.forEach { m[it[0].toLong()] = doubleArrayOf(it[1], it[2]) }
            daily[id.uppercase()] = m
        }
    }

    @Synchronized
    fun history(): TpmsHistory = TpmsHistory(
        days.mapValues { (_, l) -> l.map { listOf(it.t.toDouble(), it.kpa) } },
        daily.mapValues { (_, m) -> m.map { (d, v) -> listOf(d.toDouble(), v[0], v[1]) } },
    )

    /**
     * Menor e maior pressão a frio do dia local ([dayStart]). @return true se abriu um dia novo (para gravar logo; no
     * mesmo dia, quem chama grava de tempos em tempos).
     */
    @Synchronized
    fun onDaily(id: String, coldKpa: Double, dayStart: Long): Boolean {
        val m = daily.getOrPut(id.uppercase()) { java.util.TreeMap() }
        val v = m[dayStart]
        if (v != null) {
            v[0] = minOf(v[0], coldKpa)
            v[1] = maxOf(v[1], coldKpa)
            return false
        }
        m[dayStart] = doubleArrayOf(coldKpa, coldKpa)
        while (m.size > DAILY_DAYS) m.remove(m.firstKey())
        return true
    }

    /** Menor pressão a frio de cada um dos últimos [n] dias (o mais antigo primeiro; null no dia sem leitura). */
    @Synchronized
    fun spark(id: String, today: Long, n: Int = 7): List<Double?> {
        val m = daily[id.uppercase()]
        return (n - 1 downTo 0).map { k -> m?.get(dayBefore(today, k))?.get(0) }
    }

    @Synchronized
    fun startCapture() {
        recent.clear()
        sampledThisCapture.clear()
    }

    @Synchronized
    fun retain(ids: Collection<String>) {
        val keep = ids.map { it.uppercase() }.toSet()
        days.keys.retainAll(keep)
        daily.keys.retainAll(keep)
        recent.keys.retainAll(keep)
    }

    /** @return true se o histórico de dias mudou (para gravar) */
    @Synchronized
    fun onReading(id: String, coldKpa: Double, now: Long, captureStartedAt: Long): Boolean {
        val key = id.uppercase()
        val q = recent.getOrPut(key) { ArrayDeque() }
        q.addLast(Point(now, coldKpa))
        while (q.isNotEmpty() && now - q.first().t > FAST_WINDOW_MS) q.removeFirst()

        if (now - captureStartedAt > COLD_WINDOW_MS || !sampledThisCapture.add(key)) return false
        val list = days.getOrPut(key) { mutableListOf() }
        val last = list.lastOrNull()
        if (last != null && now - last.t < MIN_GAP_MS) return false
        if (last != null && coldKpa - last.kpa >= REFILL_KPA) list.clear() // calibrou: recomeça
        list += Point(now, coldKpa)
        list.removeAll { now - it.t > KEEP_MS }
        while (list.size > MAX_POINTS) list.removeAt(0)
        return true
    }

    /** Perda por dia (kPa/dia, positiva perdendo) pela reta dos pontos frios; null com poucos dados. */
    @Synchronized
    fun lossKpaPerDay(id: String, now: Long): Double? {
        val pts = days[id.uppercase()]?.filter { now - it.t <= TREND_SPAN_MS } ?: return null
        if (pts.size < MIN_POINTS || pts.last().t - pts.first().t < MIN_SPAN_MS) return null
        val xs = pts.map { (it.t - pts.first().t) / DAY_MS }
        val ys = pts.map { it.kpa }
        val mx = xs.average()
        val my = ys.average()
        val den = xs.sumOf { (it - mx) * (it - mx) }
        if (den <= 0) return null
        val slope = xs.indices.sumOf { (xs[it] - mx) * (ys[it] - my) } / den
        return -slope
    }

    @Synchronized
    fun slowLeak(id: String, now: Long): Boolean {
        val loss = lossKpaPerDay(id, now) ?: return false
        val pts = days[id.uppercase()].orEmpty().filter { now - it.t <= TREND_SPAN_MS }
        val drop = pts.first().kpa - pts.last().kpa
        return loss >= SLOW_KPA_DAY && drop >= SLOW_TOTAL_KPA
    }

    /** Queda da pressão a frio nos últimos 30 min da captura (kPa), se passou de 2 psi; e em quantos minutos. */
    @Synchronized
    fun fastDrop(id: String): Pair<Double, Int>? {
        val q = recent[id.uppercase()] ?: return null
        if (q.size < 2) return null
        val peak = q.maxBy { it.kpa }
        val last = q.last()
        val drop = peak.kpa - last.kpa
        return if (drop >= FAST_KPA && last.t > peak.t) drop to ((last.t - peak.t) / 60_000L).toInt().coerceAtLeast(1) else null
    }

    companion object {
        private const val DAY_MS = 86_400_000.0
        const val COLD_WINDOW_MS = 10 * 60_000L
        const val MIN_GAP_MS = 6 * 3_600_000L
        const val KEEP_MS = 30 * 86_400_000L
        const val TREND_SPAN_MS = 21 * 86_400_000L
        const val MIN_SPAN_MS = 3 * 86_400_000L
        const val MIN_POINTS = 4
        const val MAX_POINTS = 60
        const val REFILL_KPA = 4.8           // 0,7 psi
        const val SLOW_KPA_DAY = 1.38        // 0,2 psi/dia
        const val SLOW_TOTAL_KPA = 6.9       // 1 psi
        const val FAST_WINDOW_MS = 30 * 60_000L
        const val FAST_KPA = 13.8            // 2 psi
        const val DAILY_DAYS = 30

        /** Início do dia local de [t] ([offsetMs] = fuso, com horário de verão). */
        fun dayStart(t: Long, offsetMs: Int): Long = Math.floorDiv(t + offsetMs, 86_400_000L) * 86_400_000L - offsetMs

        /** [k] dias antes de [today] (já um início de dia); o Brasil não tem horário de verão desde 2019. */
        fun dayBefore(today: Long, k: Int): Long = today - k * 86_400_000L
    }
}

/**
 * Avisos dos pneus para a captura (notificação e voz), um por roda com o pior estado. O id leva o tipo: piorar de
 * "baixa" para "muito baixa" é um aviso novo. Precisa durar [SUSTAIN_MS] (uma leitura falsa não fala), e o sensor sem
 * sinal só avisa depois de 15 min de captura.
 */
class TpmsAlertEngine {
    private val trueSince = HashMap<String, Long>()
    private val active = HashMap<String, ActiveAlert>()

    /** Estado de uma roda, na mesma ordem de prioridade da tela. */
    data class Verdict(val kind: String, val level: AlertLevel, val message: String)

    fun verdict(
        pos: String,
        w: TireWheel,
        target: Double?,
        unit: String,
        leakFast: Pair<Double, Int>?,
        leakSlowKpaDay: Double?,
        captureMs: Long,
    ): Verdict? {
        val name = POS_NAME[pos] ?: return null
        val u = UNIT[unit] ?: UNIT.getValue("psi")
        fun f(kpa: Double) = String.format(Locale.ROOT, "%.${u.second}f", kpa / u.first).replace('.', ',')
        val label = if (unit == "kpa") "kPa" else unit
        if (w.kpa == null || (w.ageMs != null && w.ageMs > TireRules.LOST_MS)) {
            if (captureMs < TireRules.LOST_MS) return null
            val min = (w.ageMs ?: captureMs) / 60_000
            return Verdict("lost", AlertLevel.WARNING, "Sensor do pneu $name sem sinal há $min min. Confira a pilha ou se ele saiu do bico.")
        }
        val cold = TireRules.coldKpa(w.kpa, w.tempC)
        val rec = target?.let { " (recomendada ${f(it)} $label)" } ?: ""
        if (w.tempC != null && w.tempC >= TireRules.HOT_C) {
            return Verdict("hot", AlertLevel.CRITICAL, "Pneu $name quente: ${w.tempC.toInt()} °C. Pare em local seguro e confira freio e rolamento.")
        }
        if (target != null && cold <= maxOf(target * TireRules.CRIT_PCT, TireRules.CRIT_KPA)) {
            return Verdict("crit", AlertLevel.CRITICAL, "Pneu $name muito baixo: ${f(cold)} $label a frio$rec. Pare em local seguro e confira o pneu.")
        }
        if (leakFast != null) {
            return Verdict("fast", AlertLevel.WARNING, "Pneu $name perdendo ar: caiu ${f(leakFast.first)} $label em ${leakFast.second} min. Confira se há furo.")
        }
        if (target != null && cold < target * TireRules.LOW_PCT) {
            return Verdict("low", AlertLevel.WARNING, "Pneu $name com pressão baixa: ${f(cold)} $label a frio$rec. Calibre assim que puder.")
        }
        if (target != null && cold > target * TireRules.HIGH_PCT) {
            return Verdict("high", AlertLevel.WARNING, "Pneu $name com pressão alta: ${f(cold)} $label a frio$rec. Confira a calibragem.")
        }
        if (leakSlowKpaDay != null) {
            return Verdict("slow", AlertLevel.WARNING, "Pneu $name perdendo ar devagar: cerca de ${f(leakSlowKpaDay)} $label por dia. Confira a válvula e se há furo.")
        }
        val weak = (w.battV != null && w.battV < TireRules.BATT_V) || (w.battPct != null && w.battPct < TireRules.BATT_PCT)
        if (weak) return Verdict("batt", AlertLevel.INFO, "Pilha fraca no sensor do pneu $name. Troque logo (CR1632 na maioria).")
        return null
    }

    /**
     * @param verdicts roda → estado (null = tudo certo)
     * @return (avisos ativos, avisos que acabaram de valer)
     */
    fun evaluate(verdicts: Map<String, Verdict?>, now: Long): Pair<List<ActiveAlert>, List<ActiveAlert>> {
        val raised = mutableListOf<ActiveAlert>()
        val current = verdicts.mapNotNull { (pos, v) -> v?.let { "tpms_${pos}_${it.kind}" to it } }.toMap()
        trueSince.keys.retainAll(current.keys)
        active.keys.retainAll(current.keys)
        for ((id, v) in current) {
            val since = trueSince.getOrPut(id) { now }
            if (now - since < SUSTAIN_MS) continue
            val existing = active[id]
            val alert = ActiveAlert(id, v.level, v.message, existing?.since ?: now, notify = v.level != AlertLevel.INFO)
            if (existing == null) raised += alert
            active[id] = alert
        }
        return active.values.sortedWith(compareByDescending<ActiveAlert> { it.level }.thenBy { it.since }) to raised
    }

    companion object {
        const val SUSTAIN_MS = 30_000L
        private val POS_NAME = mapOf("FL" to "dianteiro esquerdo", "FR" to "dianteiro direito", "RL" to "traseiro esquerdo", "RR" to "traseiro direito")
        private val UNIT = mapOf("psi" to (6.894757 to 1), "bar" to (100.0 to 2), "kpa" to (1.0 to 0))
    }
}

/**
 * Estado compartilhado da captura e da tela: a tendência (carregada dos ajustes do veículo uma vez) e os avisos.
 * O leitor (no serviço de captura) alimenta; a tela e a ponte só leem.
 */
object TpmsMonitor {
    @Volatile private var trend: TpmsTrend? = null
    @Volatile private var trendVehicle: String? = null
    val alerts = TpmsAlertEngine()
    @Volatile var captureStartedAt = 0L

    @Synchronized
    fun trend(vehicleId: String, load: () -> TpmsHistory): TpmsTrend {
        val t = trend
        if (t != null && trendVehicle == vehicleId) return t
        return TpmsTrend(load()).also { trend = it; trendVehicle = vehicleId }
    }

    /** Retrato completo (com vazamento e minigráfico); null sem sensor pareado. */
    fun snapshot(config: TpmsConfig, t: TpmsTrend, now: Long, today: Long): TiresSnapshot? {
        if (config.sensors.isEmpty()) return null
        val wheels = TpmsState.wheels(config, TpmsReadings::get, now).map { w ->
            val id = config.sensorAt(w.pos)!!.id
            val (leak, loss) = leak(t, id, now)
            w.copy(leak = leak, lossKpaDay = loss, spark = t.spark(id, today))
        }
        return TiresSnapshot(config.unit, config.targetFrontKpa, config.targetRearKpa, wheels)
    }

    /** Vazamento (rápido na captura ou lento pelos dias) e a perda por dia, para a tela. */
    fun leak(t: TpmsTrend, id: String, now: Long): Pair<Boolean, Double?> {
        val slow = t.slowLeak(id, now)
        val loss = t.lossKpaPerDay(id, now)
        return (slow || t.fastDrop(id) != null) to loss?.takeIf { slow }
    }
}
