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
    /** Leitura mais velha que isso aparece apagada na tela ("sem sinal"). */
    const val LOST_MS = 15 * 60_000L
    /**
     * Aviso de sensor sem sinal: 10 min rodando acima de 40 km/h sem leitura (Resolução Contran 913/2022, item 3.3.4, e
     * UN R141). Parado, o sensor transmite pouco, e não é falha.
     */
    const val LOST_DRIVE_MS = 10 * 60_000L
    const val LOST_KMH = 40.0
    /** Combustível a mais por psi abaixo da recomendada (DOE/fueleconomy.gov: cerca de 0,2 % por psi). */
    const val FUEL_PCT_PER_PSI = 0.2
    const val PSI_KPA = 6.894757

    /** Pressão manométrica a 20 °C: P/T constante com a pressão absoluta; sem temperatura, a própria leitura. */
    fun coldKpa(kpa: Double, tempC: Double?): Double =
        if (tempC == null || !tempC.isFinite()) kpa else (kpa + ATM_KPA) * (REF_C + 273.15) / (tempC + 273.15) - ATM_KPA

    /** Calibragem certa para o pneu na temperatura [tempC] (o inverso de [coldKpa]): "calibre para X agora". */
    fun targetAt(targetColdKpa: Double, tempC: Double): Double =
        (targetColdKpa + ATM_KPA) * (tempC + 273.15) / (REF_C + 273.15) - ATM_KPA
}

/** Pontos da pressão a frio de um sensor ao longo dos dias, guardados nos ajustes do veículo (vão no backup). */
@Serializable
data class TpmsHistory(
    val points: Map<String, List<List<Double>>> = emptyMap(),
    /** Por sensor: [início do dia local (ms), menor e maior pressão a frio do dia (kPa)], até 30 dias (minigráfico). */
    val daily: Map<String, List<List<Double>>> = emptyMap(),
    /** Por sensor: hora da última leitura (para saber se o carro ficou parado tempo bastante para o pneu esfriar). */
    val seen: Map<String, Long> = emptyMap(),
    /** Última calibragem percebida (subida da pressão a frio) e último lembrete de calibrar. */
    val lastRefillAt: Long? = null,
    val lastReminderAt: Long? = null,
) {
    fun encode(): String = JSON.encodeToString(serializer(), this)

    companion object {
        private val JSON = Json { ignoreUnknownKeys = true }
        fun decode(s: String?): TpmsHistory = s?.let { runCatching { JSON.decodeFromString(serializer(), it) }.getOrNull() } ?: TpmsHistory()
    }
}

/**
 * Tendência da pressão a frio de cada sensor.
 *  - Vazamento lento: um ponto frio por sensor a cada 6 h no máximo. O ponto é a mediana das 3 primeiras leituras dos
 *    10 primeiros minutos da captura (o erro de uma leitura dos sensores baratos chega a ±1,4 psi), e só vale com o
 *    carro parado 3 h ou mais antes (pela última leitura do sensor) e, se a temperatura de fora for conhecida, com o
 *    sensor a até 3 °C dela (pneu frio de verdade, sem sol). Com 6 pontos ou mais cobrindo 7 dias ou mais (até 21), a
 *    reta dá a perda por dia; perder 0,2 psi/dia ou mais (4× a perda natural de 1 a 2 psi/mês) e somar 1 psi ou mais é
 *    vazamento. Calibrar (subir 0,7 psi ou mais) recomeça a conta. Cada ponto guarda também a pressão do ar (barômetro),
 *    para conferir depois se o sensor varia com o tempo e a altitude.
 *  - Vazamento rápido: na captura, as 3 últimas leituras ficarem 2 psi ou mais abaixo do pico dos últimos 30 min.
 */
class TpmsTrend(history: TpmsHistory = TpmsHistory()) {
    data class Point(val t: Long, val kpa: Double, val baroKpa: Double? = null)

    private val days = HashMap<String, MutableList<Point>>()
    /** Dia local → [menor, maior] pressão a frio, por sensor. */
    private val daily = HashMap<String, java.util.TreeMap<Long, DoubleArray>>()
    private val recent = HashMap<String, ArrayDeque<Point>>()
    private val seen = HashMap<String, Long>()
    /** Leituras frias da captura ainda sem ponto (até 3); null = este sensor não dá ponto nesta captura. */
    private val pending = HashMap<String, MutableList<Point>?>()
    var lastRefillAt: Long? = history.lastRefillAt; private set
    var lastReminderAt: Long? = history.lastReminderAt

    init {
        history.points.forEach { (id, list) ->
            days[id.uppercase()] = list.filter { it.size >= 2 }.map { Point(it[0].toLong(), it[1], it.getOrNull(2)) }.toMutableList()
        }
        history.daily.forEach { (id, list) ->
            val m = java.util.TreeMap<Long, DoubleArray>()
            list.filter { it.size == 3 }.forEach { m[it[0].toLong()] = doubleArrayOf(it[1], it[2]) }
            daily[id.uppercase()] = m
        }
        history.seen.forEach { (id, t) -> seen[id.uppercase()] = t }
    }

    @Synchronized
    fun history(): TpmsHistory = TpmsHistory(
        days.mapValues { (_, l) -> l.map { p -> listOfNotNull(p.t.toDouble(), p.kpa, p.baroKpa) } },
        daily.mapValues { (_, m) -> m.map { (d, v) -> listOf(d.toDouble(), v[0], v[1]) } },
        HashMap(seen),
        lastRefillAt,
        lastReminderAt,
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

    /** Em quantos dos últimos [n] dias a menor pressão a frio ficou abaixo de [limitKpa]. */
    @Synchronized
    fun daysBelow(id: String, today: Long, limitKpa: Double, n: Int = DAILY_DAYS): Int {
        val m = daily[id.uppercase()] ?: return 0
        return (0 until n).count { k -> (m[dayBefore(today, k)]?.get(0) ?: Double.MAX_VALUE) < limitKpa }
    }

    /** Nova captura: fecha os pontos frios que ficaram pela metade na anterior. @return true se o histórico mudou */
    @Synchronized
    fun startCapture(): Boolean {
        val changed = flush()
        recent.clear()
        pending.clear()
        return changed
    }

    /** Fecha os pontos frios pendentes (com 1 ou 2 leituras), no fim da captura. @return true se o histórico mudou */
    @Synchronized
    fun flush(): Boolean {
        var changed = false
        for ((key, buf) in pending) if (!buf.isNullOrEmpty() && commit(key, buf)) changed = true
        pending.replaceAll { _, _ -> null }
        return changed
    }

    @Synchronized
    fun retain(ids: Collection<String>) {
        val keep = ids.map { it.uppercase() }.toSet()
        days.keys.retainAll(keep)
        daily.keys.retainAll(keep)
        recent.keys.retainAll(keep)
        seen.keys.retainAll(keep)
        pending.keys.retainAll(keep)
    }

    /**
     * Uma leitura do sensor. [sensorTempC] e [ambientC] decidem se o pneu está frio; [baroKpa] vai junto do ponto.
     * @return true se o histórico de dias mudou (para gravar)
     */
    @Synchronized
    fun onReading(
        id: String,
        coldKpa: Double,
        now: Long,
        captureStartedAt: Long,
        sensorTempC: Double? = null,
        ambientC: Double? = null,
        baroKpa: Double? = null,
    ): Boolean {
        val key = id.uppercase()
        val q = recent.getOrPut(key) { ArrayDeque() }
        q.addLast(Point(now, coldKpa))
        while (q.isNotEmpty() && now - q.first().t > FAST_WINDOW_MS) q.removeFirst()
        val prevSeen = seen.put(key, now)

        val inWindow = now - captureStartedAt <= COLD_WINDOW_MS
        if (!pending.containsKey(key)) {
            // Primeira leitura da captura: decide se este sensor dá um ponto frio
            val parked = prevSeen == null || now - prevSeen >= PARKED_MS
            val nearAmbient = sensorTempC == null || ambientC == null || kotlin.math.abs(sensorTempC - ambientC) <= COLD_AMBIENT_C
            pending[key] = if (inWindow && parked && nearAmbient) mutableListOf() else null
        }
        val buf = pending[key] ?: return false
        if (!inWindow) {
            pending[key] = null
            return buf.isNotEmpty() && commit(key, buf)
        }
        buf += Point(now, coldKpa, baroKpa)
        if (buf.size < COLD_SAMPLES) return false
        pending[key] = null
        return commit(key, buf)
    }

    /** Grava o ponto frio (mediana das leituras). */
    private fun commit(key: String, buf: List<Point>): Boolean {
        val sorted = buf.map { it.kpa }.sorted()
        val kpa = if (sorted.size % 2 == 1) sorted[sorted.size / 2] else (sorted[sorted.size / 2 - 1] + sorted[sorted.size / 2]) / 2
        val first = buf.first()
        val baro = buf.mapNotNull { it.baroKpa }.takeIf { it.isNotEmpty() }?.average()
        val list = days.getOrPut(key) { mutableListOf() }
        val last = list.lastOrNull()
        if (last != null && first.t - last.t < MIN_GAP_MS) return false
        if (last != null && kpa - last.kpa >= REFILL_KPA) {
            list.clear() // calibrou: recomeça
            lastRefillAt = first.t
        }
        list += Point(first.t, kpa, baro)
        list.removeAll { first.t - it.t > KEEP_MS }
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

    /**
     * Queda rápida: as [FAST_CONFIRM] últimas leituras todas 2 psi ou mais abaixo do pico dos últimos 30 min (uma
     * leitura errada não basta). @return queda (kPa) e em quantos minutos
     */
    @Synchronized
    fun fastDrop(id: String): Pair<Double, Int>? {
        val q = recent[id.uppercase()] ?: return null
        if (q.size < FAST_CONFIRM + 1) return null
        val tail = q.toList().takeLast(FAST_CONFIRM)
        val before = q.toList().dropLast(FAST_CONFIRM)
        val peak = before.maxBy { it.kpa }
        if (tail.any { peak.kpa - it.kpa < FAST_KPA }) return null
        val last = tail.last()
        return (peak.kpa - last.kpa) to ((last.t - peak.t) / 60_000L).toInt().coerceAtLeast(1)
    }

    companion object {
        private const val DAY_MS = 86_400_000.0
        const val COLD_WINDOW_MS = 10 * 60_000L
        const val COLD_SAMPLES = 3
        const val PARKED_MS = 3 * 3_600_000L
        const val COLD_AMBIENT_C = 3.0
        const val MIN_GAP_MS = 6 * 3_600_000L
        const val KEEP_MS = 30 * 86_400_000L
        const val TREND_SPAN_MS = 21 * 86_400_000L
        const val MIN_SPAN_MS = 7 * 86_400_000L
        const val MIN_POINTS = 6
        const val MAX_POINTS = 60
        const val REFILL_KPA = 4.8           // 0,7 psi
        const val SLOW_KPA_DAY = 1.38        // 0,2 psi/dia
        const val SLOW_TOTAL_KPA = 6.9       // 1 psi
        const val FAST_WINDOW_MS = 30 * 60_000L
        const val FAST_KPA = 13.8            // 2 psi
        const val FAST_CONFIRM = 3
        const val DAILY_DAYS = 30
        const val REMIND_MS = 30 * 86_400_000L

        /** Início do dia local de [t] ([offsetMs] = fuso, com horário de verão). */
        fun dayStart(t: Long, offsetMs: Int): Long = Math.floorDiv(t + offsetMs, 86_400_000L) * 86_400_000L - offsetMs

        /** [k] dias antes de [today] (já um início de dia); o Brasil não tem horário de verão desde 2019. */
        fun dayBefore(today: Long, k: Int): Long = today - k * 86_400_000L
    }

    /**
     * Lembrete mensal de conferir com o manômetro: 30 dias sem calibrar nem lembrar. Na primeira vez só começa a contar.
     * Marca o lembrete ao dar true (quem chama grava o histórico).
     */
    @Synchronized
    fun dueReminder(now: Long): Boolean {
        val last = maxOf(lastRefillAt ?: 0L, lastReminderAt ?: 0L)
        if (last == 0L) {
            lastReminderAt = now
            return false
        }
        if (now - last < REMIND_MS) return false
        lastReminderAt = now
        return true
    }
}

/**
 * Avisos dos pneus para a captura (notificação e voz), um por roda com o pior estado. O id leva o tipo: piorar de
 * "baixa" para "muito baixa" é um aviso novo. Precisa durar [SUSTAIN_MS] (uma leitura falsa não fala). O texto é curto,
 * para ouvir dirigindo: o número fica na tela Pneus. "Pare em local seguro" só no que pede parar (quente, muito baixo,
 * perdendo ar rápido). Vários pneus com o mesmo problema ao mesmo tempo viram uma fala só.
 */
class TpmsAlertEngine {
    private val trueSince = HashMap<String, Long>()
    private val active = HashMap<String, ActiveAlert>()

    /** Estado de uma roda, na mesma ordem de prioridade da tela. */
    data class Verdict(val kind: String, val level: AlertLevel, val message: String)

    /**
     * @param drivenNoSignalMs tempo rodando acima de 40 km/h desde a última leitura deste sensor (ou desde o começo da
     *   captura, se ele ainda não mandou nada)
     */
    fun verdict(
        pos: String,
        w: TireWheel,
        target: Double?,
        leakFast: Pair<Double, Int>?,
        leakSlowKpaDay: Double?,
        drivenNoSignalMs: Long,
    ): Verdict? {
        val name = POS_NAME[pos] ?: return null
        if (drivenNoSignalMs >= TireRules.LOST_DRIVE_MS) {
            return Verdict("lost", AlertLevel.WARNING, "Sensor do pneu $name sem sinal. Confira a pilha ou se ele saiu do bico.")
        }
        if (w.kpa == null || (w.ageMs != null && w.ageMs > TireRules.LOST_MS)) return null
        val cold = TireRules.coldKpa(w.kpa, w.tempC)
        if (w.tempC != null && w.tempC >= TireRules.HOT_C) {
            return Verdict("hot", AlertLevel.CRITICAL, "Pneu $name quente. Pare em local seguro e confira freio e rolamento.")
        }
        if (target != null && cold <= maxOf(target * TireRules.CRIT_PCT, TireRules.CRIT_KPA)) {
            return Verdict("crit", AlertLevel.CRITICAL, "Pneu $name muito baixo. Pare em local seguro.")
        }
        if (leakFast != null) {
            return Verdict("fast", AlertLevel.CRITICAL, "Pneu $name perdendo ar rápido. Pare em local seguro.")
        }
        if (target != null && cold < target * TireRules.LOW_PCT) {
            return Verdict("low", AlertLevel.WARNING, "Pneu $name com pressão baixa. Calibre no próximo posto.")
        }
        if (target != null && cold > target * TireRules.HIGH_PCT) {
            return Verdict("high", AlertLevel.WARNING, "Pneu $name com pressão alta. Confira a calibragem.")
        }
        if (leakSlowKpaDay != null) {
            return Verdict("slow", AlertLevel.WARNING, "Pneu $name perdendo ar devagar. Confira a válvula e se há furo.")
        }
        val weak = w.battLow || (w.battV != null && w.battV < TireRules.BATT_V) || (w.battPct != null && w.battPct < TireRules.BATT_PCT)
        if (weak) return Verdict("batt", AlertLevel.INFO, "Pilha fraca no sensor do pneu $name.")
        return null
    }

    /**
     * @param verdicts roda → estado (null = tudo certo)
     * @return (avisos ativos, avisos que acabaram de valer: para falar e notificar; dois ou mais pneus com o mesmo
     *   problema no mesmo instante vêm num aviso só)
     */
    fun evaluate(verdicts: Map<String, Verdict?>, now: Long): Pair<List<ActiveAlert>, List<ActiveAlert>> {
        val raised = mutableListOf<Pair<String, ActiveAlert>>()
        val current = verdicts.mapNotNull { (pos, v) -> v?.let { "tpms_${pos}_${it.kind}" to (pos to it) } }.toMap()
        trueSince.keys.retainAll(current.keys)
        active.keys.retainAll(current.keys)
        for ((id, pv) in current) {
            val (pos, v) = pv
            val since = trueSince.getOrPut(id) { now }
            if (now - since < SUSTAIN_MS) continue
            val existing = active[id]
            val alert = ActiveAlert(id, v.level, v.message, existing?.since ?: now, notify = v.level != AlertLevel.INFO)
            if (existing == null) raised += pos to alert
            active[id] = alert
        }
        val activeList = active.values.sortedWith(compareByDescending<ActiveAlert> { it.level }.thenBy { it.since })
        return activeList to combine(raised, now)
    }

    /** Junta os avisos novos do mesmo tipo: "Atenção. Dois pneus com pressão baixa: dianteiro esquerdo e traseiro direito." */
    private fun combine(raised: List<Pair<String, ActiveAlert>>, now: Long): List<ActiveAlert> =
        raised.groupBy { it.second.id.substringAfterLast('_') }.flatMap { (kind, list) ->
            if (list.size < 2) return@flatMap list.map { it.second }
            val names = list.map { POS_NAME.getValue(it.first) }
            val joined = names.dropLast(1).joinToString(", ") + " e " + names.last()
            val count = COUNT.getOrElse(list.size) { list.size.toString() }
            val (what, action) = GROUP_TEXT[kind] ?: return@flatMap list.map { it.second }
            val first = list.first().second
            val text = "$count pneus $what: $joined." + (action?.let { " $it." } ?: "")
            listOf(ActiveAlert("tpms_multi_$kind", first.level, text, now, notify = first.notify))
        }

    companion object {
        const val SUSTAIN_MS = 30_000L
        val POS_NAME = mapOf("FL" to "dianteiro esquerdo", "FR" to "dianteiro direito", "RL" to "traseiro esquerdo", "RR" to "traseiro direito")
        private val COUNT = mapOf(2 to "Dois", 3 to "Três", 4 to "Quatro")
        /** Tipo → (o que acontece, o que fazer). */
        private val GROUP_TEXT: Map<String, Pair<String, String?>> = mapOf(
            "hot" to ("quentes" to "Pare em local seguro"),
            "crit" to ("muito baixos" to "Pare em local seguro"),
            "fast" to ("perdendo ar rápido" to "Pare em local seguro"),
            "low" to ("com pressão baixa" to "Calibre no próximo posto"),
            "high" to ("com pressão alta" to "Confira a calibragem"),
            "slow" to ("perdendo ar devagar" to "Confira as válvulas"),
            "lost" to ("com o sensor sem sinal" to "Confira as pilhas"),
            "batt" to ("com a pilha do sensor fraca" to null),
        )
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
    /** Por sensor: tempo rodando acima de 40 km/h desde a última leitura (aviso de sem sinal). */
    private val drivenNoSignal = HashMap<String, Long>()
    /** Anúncios dos fabricantes conhecidos que não deram leitura (formato novo?): quantos e o último, sem o endereço. */
    @Volatile var unknownCount = 0; private set
    @Volatile var unknownLast: String? = null; private set
    /** Litros abastecidos nos últimos 30 dias e o último preço por litro (custo da pressão baixa); null sem dados. */
    @Volatile var fuelMonth: FuelMonth? = null

    @Synchronized
    fun trend(vehicleId: String, load: () -> TpmsHistory): TpmsTrend {
        val t = trend
        if (t != null && trendVehicle == vehicleId) return t
        return TpmsTrend(load()).also { trend = it; trendVehicle = vehicleId }
    }

    @Synchronized
    fun startCapture(ids: Collection<String>, now: Long) {
        captureStartedAt = now
        drivenNoSignal.clear()
        ids.forEach { drivenNoSignal[it.uppercase()] = 0L }
    }

    @Synchronized
    fun onSensorReading(id: String) {
        drivenNoSignal[id.uppercase()] = 0L
    }

    /** A cada segundo da captura: soma o tempo rodando acima de 40 km/h a todos os sensores. */
    @Synchronized
    fun onTick(dtMs: Long, speedKmh: Double?) {
        if (speedKmh == null || speedKmh < TireRules.LOST_KMH || dtMs <= 0) return
        drivenNoSignal.replaceAll { _, v -> v + dtMs }
    }

    @Synchronized
    fun drivenNoSignalMs(id: String): Long = drivenNoSignal[id.uppercase()] ?: 0L

    fun onUnknown(description: String) {
        unknownCount++
        unknownLast = description
    }

    /** Retrato completo (com vazamento, minigráfico e dias abaixo da calibragem); null sem sensor pareado. */
    fun snapshot(config: TpmsConfig, t: TpmsTrend, now: Long, today: Long): TiresSnapshot? {
        if (config.sensors.isEmpty()) return null
        val wheels = TpmsState.wheels(config, TpmsReadings::get, now).map { w ->
            val id = config.sensorAt(w.pos)!!.id
            val (leak, loss) = leak(t, id, now)
            val target = if (w.pos[0] == 'F') config.targetFrontKpa else config.targetRearKpa
            w.copy(
                leak = leak, lossKpaDay = loss, spark = t.spark(id, today),
                lost = drivenNoSignalMs(id) >= TireRules.LOST_DRIVE_MS,
                lowDays = t.daysBelow(id, today, target * TireRules.LOW_PCT),
            )
        }
        return TiresSnapshot(config.unit, config.targetFrontKpa, config.targetRearKpa, wheels, fuelMonth)
    }

    /** Vazamento (rápido na captura ou lento pelos dias) e a perda por dia, para a tela. */
    fun leak(t: TpmsTrend, id: String, now: Long): Pair<Boolean, Double?> {
        val slow = t.slowLeak(id, now)
        val loss = t.lossKpaPerDay(id, now)
        return (slow || t.fastDrop(id) != null) to loss?.takeIf { slow }
    }
}

/** Combustível do último mês, para a tela estimar o custo da pressão baixa (0,2 % por psi abaixo). */
data class FuelMonth(val liters: Double, val pricePerL: Double)
