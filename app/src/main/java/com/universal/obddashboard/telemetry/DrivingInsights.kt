package com.universal.obddashboard.telemetry

import kotlin.math.abs

/** Carga pela pressão do coletor sobre a atmosférica, medida com o motor parado. Para ECUs cuja carga informada não acompanha o motor. */
/**
 * Carga estimada pelo coletor: MAP ÷ pressão atmosférica.
 *
 * A pressão atmosférica vem do sensor ambiente do ESP32 (BMP180) quando ele manda leitura: vale ao vivo,
 * também numa subida de serra. Sem o sensor, é o MAP lido com a chave ligada e o motor parado, guardado
 * entre viagens. Com os dois, mede também o vácuo do coletor e o desvio do sensor MAP (só diagnóstico:
 * o consumo não é corrigido por ele, porque a calibração pelos abastecimentos já absorve o erro médio).
 */
class EstimatedLoad(atmosphericKpa: Double?) {
    var atmosphericKpa: Double? = atmosphericKpa
        private set
    /** Pressão atmosférica menos o MAP, com o motor ligado (kPa). */
    var vacuumKpa: Double? = null
        private set
    /** MAP menos a pressão do sensor ambiente, com o motor parado (kPa), suavizado. */
    var mapOffsetKpa: Double? = null
        private set

    /** Segundos seguidos com o motor parado; null se ele ainda não girou (chave ligada antes da partida). */
    private var stoppedS: Double? = null

    /**
     * @param ambientKpa pressão do sensor ambiente (kPa), se houver leitura recente.
     * @param dtS tempo desde a chamada anterior: o MAP parado só vale [SETTLE_S] depois de o motor parar.
     */
    fun update(rpm: Double?, mapKpa: Double?, ambientKpa: Double? = null, dtS: Double = 0.2): Double? {
        val ambient = ambientKpa?.takeIf { it in ATMOSPHERIC_RANGE }
        if (ambient != null) atmosphericKpa = ambient
        vacuumKpa = null
        if (rpm != null) stoppedS = if (rpm > 0) 0.0 else stoppedS?.plus(dtS)
        if (rpm == null || mapKpa == null) return null
        if (rpm < ENGINE_RUNNING_RPM) {
            // Na partida e logo depois de desligar, o coletor ainda tem vácuo (e o último MAP pode ser do motor ligado)
            if (rpm > 0 || stoppedS?.let { it < SETTLE_S } == true) return null
            if (ambient != null) {
                if (mapKpa in ATMOSPHERIC_RANGE) {
                    val d = mapKpa - ambient
                    mapOffsetKpa = mapOffsetKpa?.let { it + (d - it) * OFFSET_SMOOTHING } ?: d
                }
            } else if (mapKpa in ATMOSPHERIC_RANGE) {
                atmosphericKpa = mapKpa
            }
            return null
        }
        val atm = atmosphericKpa ?: return null
        vacuumKpa = (atm - mapKpa).coerceAtLeast(0.0)
        return (mapKpa / atm * 100).coerceIn(0.0, 100.0)
    }

    private companion object {
        const val ENGINE_RUNNING_RPM = 300.0
        val ATMOSPHERIC_RANGE = 50.0..110.0
        const val OFFSET_SMOOTHING = 0.2
        /** O coletor volta à pressão do ar em 1 a 2 s; o resto é folga para chegar uma leitura nova do MAP. */
        const val SETTLE_S = 3.0
    }
}

/** Corrida medida: faixa ("0-100", "60-100", "100-0"), tempo e, na frenagem, a distância até parar (m). */
data class TimedRun(val band: String, val seconds: Double, val distanceM: Double? = null)

/**
 * Mede sozinho arrancadas, retomadas e a frenagem de 100 a 0 km/h. Só valem corridas limpas: sem buraco de leitura,
 * sem troca de fonte da velocidade no meio (rede CAN ↔ OBD), com a inclinação média pequena e a aceleração (ou a
 * freada) contínua. O sensor de movimento ([onImu]) acerta o instante em que o carro sai da parada e em que para:
 * a velocidade do OBD chega uma vez por segundo e atrasada.
 */
class PerformanceTimers {
    private class Band(val from: Double, val to: Double) {
        val name = "${from.toInt()}-${to.toInt()}"
        var startedAt: Double? = null
        var peak = 0.0
        var slopeSum = 0.0
        var slopeN = 0
    }

    /** Frenagem em andamento: começou ao cruzar 100 km/h para baixo. */
    private class Brake(val startedAt: Double) {
        var distanceM = 0.0
        var low = BRAKE_FROM
        var slopeSum = 0.0
        var slopeN = 0
    }

    private val bands = BANDS.map { (from, to) -> Band(from, to) }
    private var brake: Brake? = null
    private var lastT: Long? = null
    private var lastSpeed = 0.0
    private var lastFromCan: Boolean? = null
    /** Instante em que o sensor de movimento sentiu o carro sair da parada (antes da velocidade mostrar). */
    private var launchAt: Long? = null
    private var accelG: Double? = null

    /** Cada volta do cálculo: a aceleração na frente (g, sem a rampa), ou null sem o sensor pronto. */
    fun onImu(t: Long, accelG: Double?) {
        this.accelG = accelG
        if (lastSpeed >= STOPPED_KMH || accelG == null) return
        if (accelG >= LAUNCH_G) { if (launchAt == null) launchAt = t } else if (accelG < LAUNCH_G / 2) launchAt = null
    }

    fun onSpeed(t: Long, speed: Double, fromCan: Boolean = false, slopePct: Double? = null): List<TimedRun> {
        val prevT = lastT
        val prev = lastSpeed
        if (prevT != null && t <= prevT) return emptyList()
        val sourceChanged = lastFromCan != null && lastFromCan != fromCan
        lastT = t
        lastSpeed = speed
        lastFromCan = fromCan
        val gap = prevT == null || sourceChanged || t - prevT > if (fromCan) CAN_MAX_GAP_MS else MAX_GAP_MS
        val runs = mutableListOf<TimedRun>()
        for (b in bands) {
            if (gap) b.startedAt = null
            // Em arrancada, o relógio parte da última leitura parada (ou de quando o sensor sentiu o carro sair)
            if (b.from == 0.0 && speed < STOPPED_KMH) { b.startedAt = t.toDouble(); b.peak = speed; b.slopeSum = 0.0; b.slopeN = 0; continue }
            if (gap) continue
            val start = b.startedAt
            if (start == null) {
                if (b.from > 0 && prev < b.from && speed >= b.from) {
                    b.startedAt = crossing(prevT!!, prev, t, speed, b.from)
                    b.peak = speed
                    b.slopeSum = 0.0
                    b.slopeN = 0
                }
            } else if (speed < b.peak - MAX_DROP_KMH || t - start > MAX_RUN_MS) {
                b.startedAt = null
            } else {
                if (b.from == 0.0 && prev < STOPPED_KMH) {
                    launchAt?.takeIf { it > start && it < t }?.let { b.startedAt = it.toDouble() }
                }
                if (speed > b.peak) b.peak = speed
                slopePct?.let { b.slopeSum += it; b.slopeN++ }
                if (prev < b.to && speed >= b.to) {
                    val seconds = (crossing(prevT!!, prev, t, speed, b.to) - b.startedAt!!) / 1000.0
                    if (seconds > 0 && (b.to - b.from) / seconds <= MAX_KMH_PER_S && flat(b.slopeSum, b.slopeN)) runs += TimedRun(b.name, seconds)
                    b.startedAt = null
                }
            }
        }
        if (speed >= STOPPED_KMH) launchAt = null
        brakeRun(t, speed, prevT, prev, gap, slopePct)?.let { runs += it }
        return runs
    }

    private fun brakeRun(t: Long, speed: Double, prevT: Long?, prev: Double, gap: Boolean, slopePct: Double?): TimedRun? {
        if (gap || prevT == null) { brake = null; return null }
        val b = brake
        if (b == null) {
            if (prev >= BRAKE_FROM && speed < BRAKE_FROM) {
                val start = crossing(prevT, prev, t, speed, BRAKE_FROM)
                brake = Brake(start).also { it.distanceM = (BRAKE_FROM + speed) / 2 / 3.6 * (t - start) / 1000.0; it.low = speed }
            }
            return null
        }
        slopePct?.let { b.slopeSum += it; b.slopeN++ }
        if (speed > b.low + MAX_RISE_KMH || t - b.startedAt > BRAKE_MAX_MS) { brake = null; return null }
        if (speed >= STOPPED_KMH) {
            b.distanceM += (prev + speed) / 2 / 3.6 * (t - prevT) / 1000.0
            b.low = minOf(b.low, speed)
            return null
        }
        brake = null
        // Parou entre as duas leituras: pela freada que o sensor mede, ou em linha reta até zero
        val decel = accelG?.let { -it }?.takeIf { it >= MIN_STOP_DECEL_G }
        val tStop = if (decel != null) {
            (prevT + prev / 3.6 / (decel * G) * 1000).coerceIn(prevT.toDouble(), t.toDouble())
        } else {
            prevT + (t - prevT) * prev / (prev - speed).coerceAtLeast(1e-6)
        }
        val distance = b.distanceM + prev / 2 / 3.6 * (tStop - prevT) / 1000.0
        val seconds = (tStop - b.startedAt) / 1000.0
        if (seconds <= 0 || BRAKE_FROM / 3.6 / seconds / G > MAX_BRAKE_G || !flat(b.slopeSum, b.slopeN)) return null
        return TimedRun(BRAKE_BAND, seconds, distance)
    }

    private fun flat(sum: Double, n: Int) = n == 0 || abs(sum / n) <= MAX_SLOPE_PCT

    private fun crossing(t0: Long, v0: Double, t1: Long, v1: Double, target: Double): Double =
        t0 + (t1 - t0) * (target - v0) / (v1 - v0)

    companion object {
        val BANDS = listOf(0.0 to 60.0, 0.0 to 100.0, 40.0 to 60.0, 60.0 to 80.0, 60.0 to 100.0, 80.0 to 120.0)
        /** Frenagem de 100 a 0 km/h: tempo e distância. */
        const val BRAKE_BAND = "100-0"
        /** Todas as faixas, na ordem das telas. */
        val ALL_BANDS: List<String> = BANDS.map { (f, t) -> "${f.toInt()}-${t.toInt()}" } + BRAKE_BAND
        private const val BRAKE_FROM = 100.0
        private const val STOPPED_KMH = 1.0
        private const val MAX_GAP_MS = 3000L
        /** A rede CAN manda a velocidade dez vezes por segundo: um buraco de 1 s já é leitura perdida. */
        private const val CAN_MAX_GAP_MS = 1000L
        private const val MAX_DROP_KMH = 5.0
        private const val MAX_RISE_KMH = 2.0
        private const val MAX_RUN_MS = 60_000L
        /** Frenagem que leva mais que isso não é uma freada de medir (é o carro parando aos poucos). */
        private const val BRAKE_MAX_MS = 12_000L
        /** Acima disso é erro de leitura, não aceleração de carro de rua. */
        private const val MAX_KMH_PER_S = 40.0
        private const val MAX_BRAKE_G = 1.3
        /** Inclinação média da corrida (em módulo): acima disso a rampa ajuda ou atrapalha demais. */
        private const val MAX_SLOPE_PCT = 3.0
        private const val LAUNCH_G = 0.05
        private const val MIN_STOP_DECEL_G = 0.1
        private const val G = 9.80665
    }
}

/** Diferença entre GPS e ECU em trechos de velocidade estável, para sugerir a correção do mostrador. */
object SpeedCalibration {
    data class Sample(val timestamp: Long, val obd: Double, val gps: Double, val accuracy: Float?)
    data class Suggestion(val pct: Double, val samples: Int)

    private const val MIN_SPEED = 20.0
    private const val MAX_ACCURACY_M = 10f
    private const val MAX_STEP_KMH = 2.0
    private const val MAX_GAP_MS = 3000L
    private const val MIN_SAMPLES = 60
    private val ALLOWED = -10.0..15.0

    /** @param samples em ordem de tempo. */
    fun suggest(samples: List<Sample>): Suggestion? {
        val ratios = samples.zipWithNext().filter { (a, b) ->
            b.timestamp - a.timestamp in 1..MAX_GAP_MS &&
                b.obd >= MIN_SPEED && a.obd >= MIN_SPEED &&
                b.accuracy != null && b.accuracy <= MAX_ACCURACY_M &&
                abs(b.obd - a.obd) <= MAX_STEP_KMH && abs(b.gps - a.gps) <= MAX_STEP_KMH
        }.map { (_, b) -> b.gps / b.obd }.sorted()
        if (ratios.size < MIN_SAMPLES) return null
        val median = ratios[ratios.size / 2]
        val pct = Math.round((median - 1) * 200) / 2.0
        return if (pct in ALLOWED) Suggestion(pct, ratios.size) else null
    }
}
