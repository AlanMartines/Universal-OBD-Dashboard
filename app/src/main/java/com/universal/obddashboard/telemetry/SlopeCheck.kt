package com.universal.obddashboard.telemetry

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan

/**
 * Confere a inclinação do sensor de movimento pela subida medida na pressão: a cada [SEGMENT_M] andados, a reta (mínimos
 * quadrados) da altitude pela pressão contra a distância dá a inclinação média da rua. Comparada com a média do sensor no
 * mesmo trecho, a diferença mostra se a calibração saiu do lugar (módulo mexido, "cima" aprendido torto).
 *
 * A reta usa todas as leituras do trecho (no mínimo [MIN_POINTS]), não só a primeira e a última: com a pressão a cada
 * segundo (firmware 2.3), o ruído de uma leitura não decide o trecho. A altitude é só a da pressão, sem o ajuste do GPS
 * (que mexeria no meio do trecho). Trechos com a velocidade muito diferente no começo e no fim ficam de fora: o vento na
 * cabine muda a pressão como alguns metros de subida.
 *
 * A diferença é uma média que esquece devagar, em graus: positiva quando o sensor marca mais subida que a pressão.
 * Só vale depois de [MIN_SEGMENTS] trechos; [suspicious] acende acima de [WARN_DEG].
 */
class SlopeCheck {

    private var distM = 0.0
    private var imuSum = 0.0
    private var imuDist = 0.0
    private var diffDeg: Double? = null
    private var startKmh = 0.0
    private var lastAlt: Double? = null
    /** Leituras do trecho: (distância desde o começo, altitude). */
    private val points = ArrayList<Pair<Double, Double>>()
    var segments = 0; private set
    /** Inclinação do último trecho pela pressão (%). */
    var baroSlopePct: Double? = null; private set

    /** Diferença média sensor − pressão (graus), depois de [MIN_SEGMENTS] trechos. */
    val differenceDeg: Double? get() = diffDeg?.takeIf { segments >= MIN_SEGMENTS }
    val suspicious: Boolean get() = differenceDeg?.let { abs(it) > WARN_DEG } ?: false

    /**
     * Um passo: [speedKmh] (já com o fator), altitude só pela pressão ([altitudeM], só a forma importa) e a inclinação
     * do sensor ([imuSlopePct]). Sem altitude ou parado, recomeça o trecho.
     */
    fun update(dtS: Double, speedKmh: Double?, altitudeM: Double?, imuSlopePct: Double?) {
        if (altitudeM == null || speedKmh == null || speedKmh < MIN_KMH) {
            restart(speedKmh)
            return
        }
        if (points.isEmpty() && distM == 0.0) startKmh = speedKmh
        val d = speedKmh / 3.6 * dtS
        distM += d
        if (imuSlopePct != null) {
            imuSum += imuSlopePct * d
            imuDist += d
        }
        // Leitura nova da pressão (a altitude só muda quando chega uma)
        if (altitudeM != lastAlt) {
            lastAlt = altitudeM
            points.add(distM to altitudeM)
        }
        if (distM < SEGMENT_M) return
        val fit = fitSlope()
        if (fit != null) {
            val baro = fit * 100
            baroSlopePct = baro
            val sameSpeed = abs(speedKmh - startKmh) <= MAX_SPEED_CHANGE_KMH
            if (sameSpeed && imuDist >= distM * 0.8 && abs(baro) <= MAX_SLOPE_PCT) {
                val imu = imuSum / imuDist
                val diff = deg(imu) - deg(baro)
                diffDeg = diffDeg?.let { it + (diff - it) * GAIN } ?: diff
                segments++
            }
        }
        restart(speedKmh)
    }

    /** Inclinação (m por m) da reta da altitude contra a distância; null com poucas leituras. */
    private fun fitSlope(): Double? {
        if (points.size < MIN_POINTS) return null
        val n = points.size
        val mx = points.sumOf { it.first } / n
        val my = points.sumOf { it.second } / n
        var sxy = 0.0
        var sxx = 0.0
        for ((x, y) in points) {
            sxy += (x - mx) * (y - my)
            sxx += (x - mx) * (x - mx)
        }
        return if (sxx < 1.0) null else sxy / sxx
    }

    private fun restart(speedKmh: Double?) {
        distM = 0.0
        imuSum = 0.0
        imuDist = 0.0
        points.clear()
        lastAlt = null
        startKmh = speedKmh ?: 0.0
    }

    private fun deg(pct: Double) = atan(pct / 100) * 180 / PI

    companion object {
        /** Trecho de 400 m: com a pressão a cada segundo, umas 25 leituras na reta. */
        const val SEGMENT_M = 400.0
        const val MIN_POINTS = 5
        const val MIN_KMH = 15.0
        const val MAX_SLOPE_PCT = 25.0
        /** Velocidade no fim do trecho no máximo isto longe da do começo (km/h). */
        const val MAX_SPEED_CHANGE_KMH = 15.0
        const val GAIN = 0.1
        const val MIN_SEGMENTS = 10
        const val WARN_DEG = 1.5
    }
}
