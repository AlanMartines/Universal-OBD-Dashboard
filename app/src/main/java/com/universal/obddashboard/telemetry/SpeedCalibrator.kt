package com.universal.obddashboard.telemetry

import kotlin.math.abs

/**
 * Fator da velocidade do carro aprendido pelo GPS: em trechos firmes (velocidade constante, GPS preciso, sem curva), soma
 * a distância pelo GPS e pela velocidade do carro. O fator (GPS ÷ carro) vale onde a velocidade do carro substitui o GPS:
 * a distância sem GPS e o percurso estimado ([DeadReckoning]). Pega a calibragem e a troca de pneus.
 *
 * Duas fontes, cada uma com as suas somas: a velocidade do OBD (PID 010D, inteira e truncada: nas gravações de 12/2026
 * ficou 0,48 km/h abaixo da do painel, e o fator saía 1,045 a 1,050) e a da rede CAN do painel (0x2A0, 1/16 km/h, dez vezes
 * por segundo; fator 1,037 nas mesmas viagens). Trocar de fonte não mistura os fatores.
 *
 * A velocidade do carro é comparada com a do GPS no instante do fix (interpolada entre as leituras), e não com a última
 * leitura: o fix chega atrasado e, acelerando, a diferença entre os dois instantes virava erro do fator.
 *
 * As somas esquecem devagar (no máximo [MEMORY_KM] de carro), para acompanhar uma mudança de pneu. O fator só vale
 * depois de [READY_KM]; até lá, fica o do perfil.
 */
class SpeedCalibrator(saved: State? = null) {

    /** Somas em km, salvas entre as viagens (por veículo): OBD ([carKm], [gpsKm]) e rede CAN ([canKm], [canGpsKm]). */
    data class State(val carKm: Double, val gpsKm: Double, val canKm: Double = 0.0, val canGpsKm: Double = 0.0) {
        fun encode() = "$carKm;$gpsKm;$canKm;$canGpsKm"
        companion object {
            /** Lê o formato antigo (só o OBD, dois números) e o novo (quatro). */
            fun decode(text: String?): State? = runCatching {
                val p = text!!.split(';').map { it.toDouble() }
                require(p.size == 2 || p.size == 4)
                State(p[0], p[1], p.getOrElse(2) { 0.0 }, p.getOrElse(3) { 0.0 })
                    .takeIf { s -> p.all { it >= 0 && it.isFinite() } && s.carKm >= 0 }
            }.getOrNull()
        }
    }

    /** Somas e últimas leituras de uma fonte. */
    private class Track(var carKm: Double, var gpsKm: Double) {
        val history = ArrayDeque<Pair<Long, Double>>()
        val factor: Double? get() = if (carKm >= READY_KM && carKm > 0) (gpsKm / carKm).takeIf { it in MIN_FACTOR..MAX_FACTOR } else null
    }

    private val obd = Track(saved?.carKm ?: 0.0, saved?.gpsKm ?: 0.0)
    private val can = Track(saved?.canKm ?: 0.0, saved?.canGpsKm ?: 0.0)
    /** Fonte da última velocidade recebida: é a que vale em [factor] e [learnedKm]. */
    var usingCan = false; private set
    /** Quantas vezes as somas mudaram (para salvar de tempos em tempos). */
    var changes = 0; private set

    val state: State get() = State(obd.carKm, obd.gpsKm, can.carKm, can.gpsKm)
    private val current: Track get() = if (usingCan) can else obd
    val learnedKm: Double get() = current.carKm
    val ready: Boolean get() = current.carKm >= READY_KM

    /** Fator aprendido da fonte em uso, ou null antes de [READY_KM]. */
    val factor: Double? get() = current.factor

    /** Fator de uma fonte (true = rede CAN), ou null antes de [READY_KM]. */
    fun factorFor(fromCan: Boolean): Double? = (if (fromCan) can else obd).factor

    /**
     * Um passo de [dtS]: leitura da velocidade do carro (km/h, sem fator, e o instante dela; [fromCan] diz a fonte), GPS
     * (velocidade, precisão e instante) e o giro (°/s). Só conta com as duas velocidades firmes e parecidas.
     */
    fun update(
        now: Long, dtS: Double, carKmh: Double?, carAt: Long?, gpsKmh: Double?, gpsAccuracyM: Float?, gpsAt: Long?,
        yawDps: Double?, fromCan: Boolean = false, gpsSpeedAccuracyMps: Float? = null,
    ) {
        usingCan = fromCan
        val tr = current
        if (carKmh != null && carAt != null && carAt != tr.history.lastOrNull()?.first) {
            tr.history.addLast(carAt to carKmh)
            while (tr.history.size > 2 && carAt - tr.history.first().first > HISTORY_MS) tr.history.removeFirst()
        }
        if (carKmh == null || carAt == null || gpsKmh == null || gpsAccuracyM == null || gpsAt == null) return
        if (now - gpsAt > GPS_FRESH_MS || now - carAt > CAR_FRESH_MS) return
        if (carKmh < MIN_KMH || gpsKmh < MIN_KMH || gpsAccuracyM > MAX_ACCURACY_M) return
        // O Android diz quanto confia na velocidade do fix: acima de 1 m/s (3,6 km/h), não serve para um fator de 1 %
        if (gpsSpeedAccuracyMps != null && gpsSpeedAccuracyMps > MAX_SPEED_ACCURACY_MPS) return
        if (yawDps != null && abs(yawDps) > MAX_YAW_DPS) return
        // Firme: a velocidade do carro mudou pouco nos últimos segundos (de ponta a ponta do histórico curto)
        val h = tr.history
        if (h.size < 2) return
        val first = h.first()
        val gapS = (carAt - first.first) / 1000.0
        if (gapS <= 0 || gapS > HISTORY_MS / 1000.0 + 1 || abs(carKmh - first.second) / gapS > MAX_DV_KMH_S) return
        if (h.any { abs(it.second - carKmh) / maxOf(gapS, 1.0) > MAX_DV_KMH_S }) return
        val carAtFix = at(h, gpsAt) ?: carKmh
        val ratio = gpsKmh / carAtFix
        if (ratio !in MIN_FACTOR..MAX_FACTOR) return
        tr.carKm += carAtFix * dtS / 3600
        tr.gpsKm += gpsKmh * dtS / 3600
        if (tr.carKm > MEMORY_KM) {
            val k = MEMORY_KM / tr.carKm
            tr.carKm *= k
            tr.gpsKm *= k
        }
        changes++
    }

    /** Velocidade do carro no instante [t], interpolada entre as leituras; null fora delas. */
    private fun at(h: ArrayDeque<Pair<Long, Double>>, t: Long): Double? {
        if (h.isEmpty() || t < h.first().first || t > h.last().first) return null
        for (i in 1 until h.size) {
            val (t1, v1) = h[i]
            if (t <= t1) {
                val (t0, v0) = h[i - 1]
                return if (t1 == t0) v1 else v0 + (v1 - v0) * (t - t0) / (t1 - t0)
            }
        }
        return h.last().second
    }

    fun reset() {
        for (tr in listOf(obd, can)) {
            tr.carKm = 0.0
            tr.gpsKm = 0.0
        }
        changes++
    }

    companion object {
        /** Fator da velocidade do OBD para refazer contas fora da captura: o aprendido salvo, senão o do perfil. */
        fun obdFactor(saved: State?, profileFactor: Double): Double = SpeedCalibrator(saved).factorFor(false) ?: profileFactor

        const val MIN_KMH = 30.0
        const val MAX_ACCURACY_M = 10f
        const val MAX_SPEED_ACCURACY_MPS = 1.0f
        const val GPS_FRESH_MS = 2500L
        const val CAR_FRESH_MS = 2500L
        const val MAX_YAW_DPS = 3.0
        /** Variação máxima da velocidade do carro (km/h por segundo) para contar como firme. */
        const val MAX_DV_KMH_S = 1.5
        /** Leituras guardadas para achar a velocidade no instante do fix e conferir se está firme. */
        const val HISTORY_MS = 3000L
        const val MIN_FACTOR = 0.85
        const val MAX_FACTOR = 1.15
        const val READY_KM = 5.0
        const val MEMORY_KM = 300.0
    }
}
