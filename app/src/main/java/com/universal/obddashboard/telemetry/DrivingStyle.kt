package com.universal.obddashboard.telemetry

import com.universal.obddashboard.db.TelemetryLogEntity
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Eventos de direção: o código vai nas amostras (event.type) e é o mesmo no painel web. O impacto ([IMPACT]) não é
 * jeito de dirigir: não entra no aprendizado nem na nota ([MOTION] são os que entram).
 */
enum class DriveEventType(val code: Int, val label: String) {
    BRAKE(1, "Frenagem brusca"),
    ACCEL(2, "Aceleração brusca"),
    TURN(3, "Curva brusca"),
    IMPACT(4, "Impacto");

    companion object {
        fun of(code: Int): DriveEventType? = entries.firstOrNull { it.code == code }
        /** Os eventos aprendidos por [DrivingStyle] e contados na nota (a ordem é a do histograma salvo). */
        val MOTION = listOf(BRAKE, ACCEL, TURN)
    }
}

/** Um evento: instante do pico, tipo, intensidade (g, sempre positiva) e velocidade no começo dele (km/h). */
data class DriveEvent(val at: Long, val type: DriveEventType, val g: Double, val speedKmh: Double)

/**
 * Jeito de dirigir aprendido nas viagens recentes: a distribuição da frenagem, da aceleração e da força de lado
 * (g) por faixa de velocidade. O limiar de um evento brusco é o que esta pessoa quase nunca faz (percentil 98 + uma
 * folga), preso entre um piso e um teto absolutos: quem dirige calmo é avisado antes, quem dirige mais solto não é
 * avisado a cada esquina, e acima do teto é sempre brusco. Por faixa de velocidade porque arrancar em primeira
 * empurra mais que retomar a 90 km/h. Salvo por veículo (vai no backup).
 */
class DrivingStyle(state: State? = null) {
    @Serializable
    data class State(val v: Int = 1, val h: List<List<Double>> = emptyList())

    private val hist = Array(DriveEventType.MOTION.size * SPEED_EDGES.size) { DoubleArray(BINS) }

    init {
        if (state != null && state.v == 1 && state.h.size == hist.size && state.h.all { it.size == BINS }) {
            state.h.forEachIndexed { i, row -> row.forEachIndexed { j, c -> hist[i][j] = c.coerceAtLeast(0.0) } }
        }
    }

    /** Muda a cada leitura aprendida: hora de salvar (no máximo a cada 30 s, quem chama decide). */
    var changes = 0; private set

    val state: State get() = State(h = hist.map { row -> row.map { Math.round(it * 10) / 10.0 } })

    private fun index(type: DriveEventType, speedKmh: Double) = type.ordinal * SPEED_EDGES.size + band(speedKmh)

    /** Leitura andando: só a parte no sentido do eixo conta (frenagem é a aceleração negativa). */
    fun learn(type: DriveEventType, speedKmh: Double, g: Double) {
        if (!g.isFinite() || g <= 0) return
        val h = hist[index(type, speedKmh)]
        h[(g / BIN_G).toInt().coerceIn(0, BINS - 1)] += 1.0
        if (h.sum() > MAX_COUNT) for (k in h.indices) h[k] /= 2   // as viagens antigas pesam menos
        changes++
    }

    fun samples(type: DriveEventType, speedKmh: Double): Double = hist[index(type, speedKmh)].sum()

    /** Limiar do evento brusco (g) nesta velocidade. */
    fun threshold(type: DriveEventType, speedKmh: Double): Double {
        val h = hist[index(type, speedKmh)]
        val n = h.sum()
        if (n < MIN_SAMPLES) return DEFAULT_G[type.ordinal]
        var acc = 0.0
        var q = BINS * BIN_G
        for (k in h.indices) {
            acc += h[k]
            if (acc >= n * QUANTILE) { q = (k + 1) * BIN_G; break }
        }
        return (q + MARGIN_G).coerceIn(FLOOR_G[type.ordinal], CEIL_G[type.ordinal])
    }

    companion object {
        /** Começo de cada faixa de velocidade (km/h). */
        val SPEED_EDGES = doubleArrayOf(0.0, 30.0, 60.0, 90.0)
        const val BIN_G = 0.02
        const val BINS = 40
        /** Uns 5 minutos andando na faixa (5 leituras por segundo) antes de valer o aprendido. */
        const val MIN_SAMPLES = 1500.0
        const val MAX_COUNT = 100_000.0
        const val QUANTILE = 0.98
        const val MARGIN_G = 0.03
        /** Frenagem, aceleração e curva, na ordem de [DriveEventType]. */
        val DEFAULT_G = doubleArrayOf(0.35, 0.28, 0.35)
        val FLOOR_G = doubleArrayOf(0.25, 0.20, 0.25)
        val CEIL_G = doubleArrayOf(0.45, 0.40, 0.45)

        fun band(speedKmh: Double): Int = SPEED_EDGES.indexOfLast { speedKmh >= it }.coerceAtLeast(0)

        fun decode(s: String?): State? = s?.let { runCatching { Json.decodeFromString<State>(it) }.getOrNull() }
        fun encode(st: State): String = Json.encodeToString(st)
    }
}

/**
 * Frenagem, aceleração e curva bruscas pelo sensor de movimento (ESP32 ou celular, com a orientação pronta). A
 * aceleração na frente já vem sem a rampa (o [ImuMotion] desconta a inclinação), então subir uma serra não conta
 * como arrancada. Um evento começa acima do limiar aprendido e termina quando cai abaixo de 70 % dele; precisa
 * durar um pouco (um buraco não é frenagem) e não pode durar demais (orientação errada não vira evento sem fim).
 */
class DrivingEventDetector(val style: DrivingStyle) {
    private class Episode(val startedAt: Long, val threshold: Double, val speedKmh: Double) {
        var peak = 0.0
        var peakAt = startedAt
        var tooLong = false
    }

    private val open = arrayOfNulls<Episode>(DriveEventType.MOTION.size)
    private val lastEventAt = LongArray(DriveEventType.MOTION.size) { Long.MIN_VALUE / 2 }

    /** Sem sensor pronto: fecha o que estava aberto sem contar. */
    fun reset() = open.fill(null)

    fun update(t: Long, speedKmh: Double?, accelG: Double?, lateralG: Double?): List<DriveEvent> {
        if (speedKmh == null) { reset(); return emptyList() }
        val out = mutableListOf<DriveEvent>()
        for (type in DriveEventType.MOTION) {
            val value = when (type) {
                DriveEventType.BRAKE -> accelG?.let { -it }
                DriveEventType.ACCEL -> accelG
                DriveEventType.TURN -> lateralG?.let { abs(it) }
                DriveEventType.IMPACT -> null
            }
            val i = type.ordinal
            if (value == null) { open[i] = null; continue }
            if (speedKmh >= LEARN_MIN_KMH) style.learn(type, speedKmh, value)
            val ep = open[i]
            if (ep == null) {
                if (speedKmh >= MIN_KMH[i] && t - lastEventAt[i] >= COOLDOWN_MS) {
                    val th = style.threshold(type, speedKmh)
                    if (value >= th) open[i] = Episode(t, th, speedKmh).also { it.peak = value }
                }
                continue
            }
            if (value > ep.peak) { ep.peak = value; ep.peakAt = t }
            if (t - ep.startedAt > MAX_MS) ep.tooLong = true
            if (value < ep.threshold * RELEASE) {
                open[i] = null
                if (!ep.tooLong && t - ep.startedAt >= MIN_MS[i]) {
                    lastEventAt[i] = t
                    out += DriveEvent(ep.peakAt, type, ep.peak, ep.speedKmh)
                }
            }
        }
        return out
    }

    companion object {
        const val LEARN_MIN_KMH = 5.0
        /** Velocidade mínima no começo: frenagem, aceleração (inclui a arrancada) e curva. */
        val MIN_KMH = doubleArrayOf(10.0, 3.0, 15.0)
        val MIN_MS = longArrayOf(400L, 400L, 600L)
        const val MAX_MS = 10_000L
        const val RELEASE = 0.7
        const val COOLDOWN_MS = 3000L
    }
}

/**
 * Nota de direção econômica da viagem (0 a 100), com os motivos. Cada critério tira pontos até o seu peso:
 * - acelerações fortes: aceleração positiva relativa (RPA, Σ v·a⁺·Δt ÷ distância, em m/s², como no ensaio RDE);
 * - parado com o motor ligado: % do tempo de motor ligado com o carro parado;
 * - rotação alta: % do tempo andando acima de [highRpm];
 * - eventos bruscos (frenagem, aceleração, curva), por 10 km;
 * - consumo contra a mediana das viagens recentes deste carro (km/l), quando há base.
 * A velocidade é a melhor do carro (rede CAN ou OBD), com o fator aprendido.
 */
class DriveScore(private val medianKmPerL: Double?, private val highRpm: Double) {
    var distanceM = 0.0; private set
    var rpaSum = 0.0; private set
    var engineOnS = 0.0; private set
    var idleS = 0.0; private set
    var movingS = 0.0; private set
    var highRpmS = 0.0; private set
    var events = 0; private set
    private var anchorAt = 0L
    private var anchorV: Double? = null

    data class Result(
        val score: Int,
        val rpa: Double,
        val idlePct: Double?,
        val highRpmPct: Double?,
        val events: Int,
        val kmlDiffPct: Double?,
        val penaltyRpa: Double,
        val penaltyIdle: Double,
        val penaltyRpm: Double,
        val penaltyEvents: Double,
        val penaltyKml: Double,
    ) {
        /** Nomes das amostras (os mesmos no painel web). */
        fun metrics(): Map<String, Double?> = mapOf(
            "drive.score" to score.toDouble(),
            "drive.rpa" to round(rpa, 3),
            "drive.idlePct" to idlePct?.let { round(it, 1) },
            "drive.highRpmPct" to highRpmPct?.let { round(it, 1) },
            "drive.events" to events.toDouble(),
            "drive.kmlDiffPct" to kmlDiffPct?.let { round(it, 1) },
            "drive.p.rpa" to round(penaltyRpa, 1),
            "drive.p.idle" to round(penaltyIdle, 1),
            "drive.p.rpm" to round(penaltyRpm, 1),
            "drive.p.events" to round(penaltyEvents, 1),
            "drive.p.kml" to round(penaltyKml, 1),
        )
    }

    fun onEvent() { events++ }

    fun add(t: Long, dtS: Double, speedKmh: Double?, rpm: Double?, engineOn: Boolean?) {
        val on = engineOn ?: (rpm != null && rpm > 300)
        if (dtS > 0 && dtS <= MAX_GAP_S) {
            if (on) {
                engineOnS += dtS
                if (speedKmh != null && speedKmh < STOPPED_KMH) idleS += dtS
            }
            if (speedKmh != null && speedKmh >= MOVING_KMH) {
                movingS += dtS
                if (rpm != null && rpm > highRpm) highRpmS += dtS
            }
        }
        if (speedKmh == null) { anchorV = null; return }
        val v0 = anchorV
        if (v0 == null || t - anchorAt > MAX_GAP_S * 1000) { anchorV = speedKmh; anchorAt = t; return }
        val dt = (t - anchorAt) / 1000.0
        if (dt < STEP_S) return
        // Aceleração em degraus de 1 s: a velocidade do OBD (inteira) não vira ruído
        val vm = (speedKmh + v0) / 2 / 3.6
        val a = (speedKmh - v0) / 3.6 / dt
        distanceM += vm * dt
        if (a > RPA_MIN_A) rpaSum += vm * a * dt
        anchorV = speedKmh
        anchorAt = t
    }

    /** null antes de 1 km: pouca coisa para dar nota. */
    fun result(tripKmPerL: Double?, fuelUsedL: Double): Result? {
        if (distanceM < MIN_DISTANCE_M) return null
        val rpa = rpaSum / distanceM
        val idlePct = if (engineOnS >= 60) idleS / engineOnS * 100 else null
        val highPct = if (movingS >= 60) highRpmS / movingS * 100 else null
        val km = distanceM / 1000
        val kmlDiff = if (medianKmPerL != null && medianKmPerL > 0 && tripKmPerL != null && fuelUsedL >= MIN_FUEL_L) {
            (tripKmPerL / medianKmPerL - 1) * 100
        } else {
            null
        }
        val pRpa = ramp(rpa, RPA_OK, RPA_BAD) * W_RPA
        val pIdle = ramp(idlePct ?: 0.0, IDLE_OK_PCT, IDLE_BAD_PCT) * W_IDLE
        val pRpm = ramp(highPct ?: 0.0, 0.0, HIGH_RPM_BAD_PCT) * W_RPM
        val pEvents = minOf(W_EVENTS, EVENT_POINTS * events * 10 / maxOf(km, 10.0))
        val pKml = ramp(-(kmlDiff ?: 0.0), 0.0, KML_BAD_PCT) * W_KML
        val score = (100 - pRpa - pIdle - pRpm - pEvents - pKml).roundToInt().coerceIn(0, 100)
        return Result(score, rpa, idlePct, highPct, events, kmlDiff, pRpa, pIdle, pRpm, pEvents, pKml)
    }

    companion object {
        const val STOPPED_KMH = 1.0
        const val MOVING_KMH = 5.0
        const val MAX_GAP_S = 5.0
        const val STEP_S = 1.0
        const val RPA_MIN_A = 0.1
        const val MIN_DISTANCE_M = 1000.0
        const val MIN_FUEL_L = 0.3
        /** RPA sem desconto até 0,12 m/s² (direção calma); desconto cheio em 0,30. */
        const val RPA_OK = 0.12
        const val RPA_BAD = 0.30
        const val IDLE_OK_PCT = 15.0
        const val IDLE_BAD_PCT = 50.0
        const val HIGH_RPM_BAD_PCT = 25.0
        const val KML_BAD_PCT = 25.0
        const val EVENT_POINTS = 5.0
        const val W_RPA = 25.0
        const val W_IDLE = 10.0
        const val W_RPM = 20.0
        const val W_EVENTS = 25.0
        const val W_KML = 20.0
        /** Acima do aviso de troca de marcha do perfil, com folga: é giro alto, não troca atrasada. */
        const val HIGH_RPM_MARGIN = 500.0

        private fun ramp(x: Double, ok: Double, bad: Double) = ((x - ok) / (bad - ok)).coerceIn(0.0, 1.0)
        private fun round(v: Double, d: Int): Double { val k = Math.pow(10.0, d.toDouble()); return Math.round(v * k) / k }

        /** Viagem retomada: refeita pelas amostras gravadas (velocidade, rotação e os eventos marcados nelas). */
        fun fromLogs(logs: List<TelemetryLogEntity>, medianKmPerL: Double?, highRpm: Double, speedFactor: Double = 1.0): DriveScore {
            val s = DriveScore(medianKmPerL, highRpm)
            var prev: Long? = null
            for (l in logs) {
                val dt = prev?.let { (l.timestamp - it) / 1000.0 } ?: 0.0
                prev = l.timestamp
                s.add(l.timestamp, dt, l.speedObdKmh?.times(speedFactor) ?: l.speedGpsKmh, l.rpm, null)
                if (l.extraJson?.contains("\"$EVENT_TYPE\"") == true) s.onEvent()
            }
            return s
        }

        /** Mediana do km/l das viagens recentes (de 3 km e 0,3 L para cima); null com menos de 3 viagens. */
        fun medianKmPerL(trips: List<Pair<Double, Double>>): Double? {
            val k = trips.filter { (km, l) -> km >= 3.0 && l >= MIN_FUEL_L }.map { (km, l) -> km / l }.sorted()
            if (k.size < 3) return null
            return if (k.size % 2 == 1) k[k.size / 2] else (k[k.size / 2 - 1] + k[k.size / 2]) / 2
        }

        const val EVENT_TYPE = "event.type"
        const val EVENT_G = "event.g"
        const val EVENT_KMH = "event.kmh"
        /** Corrida medida (perf.0-100 = segundos; perf.100-0.m = metros da frenagem). */
        const val PERF_PREFIX = "perf."
    }
}

/** Eventos, nota e corridas de uma viagem, pelas amostras gravadas (Histórico → Resumo). */
object TripDriving {
    data class Event(val at: Long, val type: DriveEventType, val g: Double, val speedKmh: Double?, val lat: Double?, val lon: Double?)
    data class Run(val at: Long, val band: String, val seconds: Double, val distanceM: Double?)
    data class Summary(val score: Map<String, Double>?, val events: List<Event>, val runs: List<Run>)

    fun fromLogs(logs: List<TelemetryLogEntity>): Summary {
        var score: Map<String, Double>? = null
        val events = mutableListOf<Event>()
        val runs = mutableListOf<Run>()
        for (l in logs) {
            val raw = l.extraJson ?: continue
            val hasScore = raw.contains("\"drive.score\"")
            val hasEvent = raw.contains("\"${DriveScore.EVENT_TYPE}\"")
            val hasRun = raw.contains("\"${DriveScore.PERF_PREFIX}")
            if (!hasScore && !hasEvent && !hasRun) continue
            val o = runCatching { Json.parseToJsonElement(raw).jsonObject }.getOrNull() ?: continue
            val num = { k: String -> (o[k] as? JsonPrimitive)?.doubleOrNull?.takeIf { it.isFinite() } }
            if (hasScore) score = o.keys.filter { it.startsWith("drive.") }.mapNotNull { k -> num(k)?.let { k to it } }.toMap()
            if (hasEvent) {
                val type = num(DriveScore.EVENT_TYPE)?.toInt()?.let { DriveEventType.of(it) }
                val g = num(DriveScore.EVENT_G)
                if (type != null && g != null) events += Event(l.timestamp, type, g, num(DriveScore.EVENT_KMH), l.latitude, l.longitude)
            }
            if (hasRun) runs += runsOf(o, l.timestamp)
        }
        return Summary(score, events, runs)
    }

    private fun runsOf(o: JsonObject, at: Long): List<Run> = o.keys
        .filter { it.startsWith(DriveScore.PERF_PREFIX) && !it.endsWith(".m") }
        .mapNotNull { k ->
            val s = (o[k] as? JsonPrimitive)?.doubleOrNull ?: return@mapNotNull null
            val m = (o["$k.m"] as? JsonPrimitive)?.doubleOrNull
            Run(at, k.removePrefix(DriveScore.PERF_PREFIX), s, m)
        }
}

/**
 * Impacto (possível batida): uma pancada forte no sensor do ESP32 com o carro andando, seguida de parada logo depois.
 * Só o pico não serve: nos dados do Uno, porta e porta-malas batendo com o carro parado chegam a 3–5 g, e buracos a
 * 28–38 km/h passam de 3 g; mas depois de um buraco o carro segue andando. A pancada abre uma suspeita (fica a maior
 * dentro da janela) e ela só vira evento se a velocidade cair a quase zero em até [STOP_WINDOW_MS]. O sensor mede até
 * ±4 g: acima disso o pico fica no teto, o que basta para o limiar.
 */
class ImpactDetector {
    private var suspect: DriveEvent? = null
    private var lastAt = Long.MIN_VALUE / 2

    /** Um pico novo do sensor (g, desvio da gravidade) e a velocidade agora. */
    fun onPeak(t: Long, g: Double, speedKmh: Double?) {
        if (!g.isFinite() || g < IMPACT_G || t - lastAt < COOLDOWN_MS) return
        val open = suspect
        if (open != null && t - open.at <= STOP_WINDOW_MS) {
            if (g > open.g) suspect = open.copy(at = t, g = g)
            return
        }
        if (speedKmh != null && speedKmh >= MIN_KMH) suspect = DriveEvent(t, DriveEventType.IMPACT, g, speedKmh)
    }

    /** A cada cálculo: devolve o impacto confirmado (o carro parou depois da pancada), uma vez só. */
    fun onSpeed(t: Long, speedKmh: Double?): DriveEvent? {
        val open = suspect ?: return null
        if (t - open.at > STOP_WINDOW_MS) { suspect = null; return null }
        if (speedKmh == null || speedKmh > STOP_KMH) return null
        suspect = null
        lastAt = t
        return open
    }

    companion object {
        const val IMPACT_G = 2.5
        const val MIN_KMH = 20.0
        const val STOP_KMH = 3.0
        const val STOP_WINDOW_MS = 10_000L
        const val COOLDOWN_MS = 60_000L
    }
}

/**
 * O que vai só em algumas amostras, para o painel web com pouco volume: cada evento na amostra em que aconteceu
 * (um por amostra; o próximo vai na seguinte), cada corrida medida na amostra seguinte a ela, e a nota a cada 30 s
 * (ou junto de um evento, para a contagem bater).
 */
class SampleMarks(private val scoreEveryMs: Long = 30_000L) {
    private val events = ArrayDeque<DriveEvent>()
    private val runs = ArrayDeque<TimedRun>()
    private var score: Map<String, Double?> = emptyMap()
    private var scoreSentAt = Long.MIN_VALUE / 2

    @Synchronized
    fun onResult(newEvents: List<DriveEvent>, newRuns: List<TimedRun>, driveMetrics: Map<String, Double?>) {
        events.addAll(newEvents)
        runs.addAll(newRuns)
        if (driveMetrics.isNotEmpty()) score = driveMetrics
        while (events.size > MAX_PENDING) events.removeFirst()
        while (runs.size > MAX_PENDING) runs.removeFirst()
    }

    @Synchronized
    fun take(now: Long): Map<String, Double> {
        val out = LinkedHashMap<String, Double>()
        events.removeFirstOrNull()?.let { e ->
            out[DriveScore.EVENT_TYPE] = e.type.code.toDouble()
            out[DriveScore.EVENT_G] = Math.round(e.g * 100) / 100.0
            out[DriveScore.EVENT_KMH] = Math.round(e.speedKmh).toDouble()
        }
        // Uma corrida de cada faixa por amostra
        val seen = HashSet<String>()
        val later = ArrayDeque<TimedRun>()
        while (runs.isNotEmpty()) {
            val r = runs.removeFirst()
            if (!seen.add(r.band)) { later.addLast(r); continue }
            out[DriveScore.PERF_PREFIX + r.band] = Math.round(r.seconds * 100) / 100.0
            r.distanceM?.let { out[DriveScore.PERF_PREFIX + r.band + ".m"] = Math.round(it * 10) / 10.0 }
        }
        runs.addAll(later)
        if (score.isNotEmpty() && (now - scoreSentAt >= scoreEveryMs || out.containsKey(DriveScore.EVENT_TYPE))) {
            scoreSentAt = now
            for ((k, v) in score) if (v != null && v.isFinite()) out[k] = v
        }
        return out
    }

    private companion object {
        const val MAX_PENDING = 20
    }
}
