package com.universal.obddashboard.telemetry

/**
 * Bateria pelo divisor do ESP32 (firmware 1.6), conferida com a tensão que a rede do carro (ou o ELM327) informa:
 * - [restV]: tensão em repouso, lida pelo ESP32 assim que ligou, antes da partida;
 * - [crankV]: a menor tensão desde que ele ligou, depois de o motor pegar (a queda da partida);
 * - [diffV]: média que esquece devagar de ESP32 − carro, com as duas leituras frescas.
 *
 * A queda da partida diz muito da bateria: acima de uns 10 V é saudável; perto de 9,6 V ou menos, ela está fraca.
 *
 * [gainAuto]: o fator da bateria que deixaria o ESP32 igual ao carro, aprendido sozinho com o motor ligado e as duas
 * tensões firmes (sem partida, sem pico de carga). É uma sugestão mostrada ao lado do fator manual (Ajustes → Calibração):
 * não é aplicado sozinho, porque parte da diferença é real (fiação, fusível) e é o que o [diffV] mostra.
 */
class BatteryWatch {

    var restV: Double? = null; private set
    var crankV: Double? = null; private set
    var diffV: Double? = null; private set
    private var engineSeen = false
    private var ratio: Double? = null
    private var ratioS = 0.0
    private var lastCarV: Double? = null
    /** Fator sugerido (multiplica o fator em uso), depois de [GAIN_READY_S] de dados firmes; null antes. */
    val gainAuto: Double? get() = ratio?.takeIf { ratioS >= GAIN_READY_S }

    /** [espRest] e [espLowest] vêm da linha do ESP32; [engineOn] da votação do motor. */
    fun update(espV: Double?, espRest: Double?, espLowest: Double?, carV: Double?, engineOn: Boolean?, dtS: Double = 0.2) {
        if (espRest != null) restV = espRest
        if (engineOn == true) engineSeen = true
        // A menor tensão só é a da partida depois que o motor pegou
        if (engineSeen && espLowest != null) crankV = espLowest
        if (espV != null && carV != null && carV in 6.0..17.5) {
            val d = espV - carV
            diffV = diffV?.let { it + (d - it) * GAIN } ?: d
            // Firme: motor ligado, carregando (13 a 15 V) e a tensão do carro parada desde a volta anterior
            val steady = engineOn == true && carV in 12.8..15.0 && espV > 6 && lastCarV?.let { kotlin.math.abs(it - carV) < STEADY_V } == true
            if (steady) {
                val r = carV / espV
                if (r in RATIO_MIN..RATIO_MAX) {
                    ratioS += dtS
                    val k = dtS / minOf(ratioS, GAIN_TAU_S)
                    ratio = ratio?.let { it + (r - it) * k } ?: r
                }
            }
        }
        lastCarV = carV
    }

    companion object {
        const val GAIN = 0.02
        /** Fator aprendido: tempo firme até valer, memória, variação máxima entre voltas e faixa aceita. */
        const val GAIN_READY_S = 120.0
        const val GAIN_TAU_S = 1800.0
        const val STEADY_V = 0.05
        const val RATIO_MIN = 0.8
        const val RATIO_MAX = 1.25
        const val CRANK_WEAK_V = 9.6
    }
}
