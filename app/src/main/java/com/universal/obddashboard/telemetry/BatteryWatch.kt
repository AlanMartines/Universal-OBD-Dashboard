package com.universal.obddashboard.telemetry

/**
 * Bateria pelo divisor do ESP32 (firmware 1.6), conferida com a tensão que a rede do carro (ou o ELM327) informa:
 * - [restV]: tensão em repouso, lida pelo ESP32 assim que ligou, antes da partida. Se ele acordou com o motor já ligado
 *   (alternador carregando) ou no meio da partida, a leitura não é repouso e fica de fora;
 * - [crankV]: a menor tensão desde que ele ligou, depois de o motor pegar (a queda da partida);
 * - [diffV]: média que esquece devagar de ESP32 − carro, com as duas leituras frescas.
 *
 * A queda da partida diz muito da bateria: acima de uns 10 V é saudável; perto de 9,6 V ou menos, ela está fraca.
 *
 * Com o firmware 2.4, cada partida chega numa linha própria ([onCrank]): a menor tensão sustentada, o pico, quanto tempo o
 * motor de partida girou e quanto tempo o alternador levou para carregar. Tentativas que não pegam (sem carga) somam no
 * tempo da partida e nas [crankAttempts]; a primeira que pega fecha a partida.
 *
 * [gainAuto]: o fator da bateria que deixaria o ESP32 igual ao carro, aprendido sozinho com o motor ligado e as duas
 * tensões firmes (sem partida, sem pico de carga). É uma sugestão mostrada ao lado do fator manual (Ajustes → Calibração):
 * não é aplicado sozinho, porque parte da diferença é real (fiação, fusível) e é o que o [diffV] mostra.
 */
class BatteryWatch {

    /** Repouso aceito; uma leitura baixa só aparece enquanto o motor não ligou, ou depois da linha "# partida" deste início. */
    val restV: Double? get() = rest?.takeIf { restTrusted || !engineSeen }
    /** O mesmo, só com o que já dá para confiar: é o que vai para o pré-diagnóstico. */
    val restForHealth: Double? get() = rest?.takeIf { restTrusted }
    private var rest: Double? = null
    /** Leitura de repouso do início atual do ESP32 (muda quando ele reinicia). */
    private var rawRest: Double? = null
    /** Este início do ESP32 viu a partida inteira: mandou a linha "# partida". */
    private var crankLineThisBoot = false
    private var crankLines: Boolean? = null
    private val restTrusted: Boolean
        get() = rest?.let { it >= REST_SURE_V || crankLineThisBoot || crankLines == false } == true
    var crankV: Double? = null; private set
    var diffV: Double? = null; private set
    /** Partida pela linha "# partida" (firmware 2.4): tempo total girando (s), tentativas, recuperação (s) e o pico (V). */
    var crankS: Double? = null; private set
    var crankAttempts = 0; private set
    var crankRecoverS: Double? = null; private set
    var crankPeakV: Double? = null; private set
    private var crankLineMin: Double? = null
    private var crankDone = false
    /** Linhas desta partida já contadas: o firmware repete as linhas a cada 10 s. */
    private val crankSeen = mutableSetOf<List<Double>>()
    private var engineSeen = false
    private var ratio: Double? = null
    private var ratioS = 0.0
    private var lastCarV: Double? = null
    /** Fator sugerido (multiplica o fator em uso), depois de [GAIN_READY_S] de dados firmes; null antes. */
    val gainAuto: Double? get() = ratio?.takeIf { ratioS >= GAIN_READY_S }

    /**
     * [espRest] e [espLowest] vêm da linha do ESP32; [engineOn] da votação do motor. [crankLines]: o firmware manda a linha
     * "# partida" (2.4 em diante; null enquanto a versão não chegou). Com ela, só ela diz a tensão da partida: a menor
     * desde que o ESP32 ligou pode ser de meia partida, quando ele acorda no meio dela.
     */
    fun update(
        espV: Double?, espRest: Double?, espLowest: Double?, carV: Double?, engineOn: Boolean?, dtS: Double = 0.2,
        crankLines: Boolean? = false,
    ) {
        if (crankLines != null) this.crankLines = crankLines
        if (espRest != null && espRest != rawRest) {
            rawRest = espRest
            // Acima disto o alternador já carregava quando o ESP32 ligou: fica o repouso de antes, se houver
            if (espRest < EngineVote.ALTERNATOR_V) {
                rest = espRest
                crankLineThisBoot = false
            }
        }
        if (engineOn == true) engineSeen = true
        // A menor tensão só é a da partida depois que o motor pegou
        if (engineSeen && espLowest != null && crankLineMin == null && this.crankLines == false) crankV = espLowest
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

    /** Uma linha "# partida" (já com o fator da bateria). A mesma linha repetida pelo firmware não conta de novo. */
    fun onCrank(minV: Double, peakV: Double, durationS: Double, recoverS: Double) {
        crankLineThisBoot = true
        val key = listOf(minV, peakV, durationS, recoverS)
        if (key in crankSeen) return
        if (crankDone) {   // nova partida depois de uma que pegou (o motor parou e ligou de novo)
            crankS = null; crankAttempts = 0; crankLineMin = null; crankPeakV = null; crankRecoverS = null; crankDone = false
            crankSeen.clear()
        }
        crankSeen += key
        crankAttempts++
        crankS = (crankS ?: 0.0) + durationS
        crankLineMin = minOf(crankLineMin ?: minV, minV)
        crankPeakV = minOf(crankPeakV ?: peakV, peakV)
        crankV = crankLineMin
        if (recoverS >= 0) { crankRecoverS = recoverS; crankDone = true }
    }

    companion object {
        /** Repouso daqui para cima vale sozinho. Abaixo pode ser bateria fraca ou meia partida: só a linha da partida confirma. */
        const val REST_SURE_V = 12.0
        /**
         * Carga estimada pela tensão em repouso (tabela BCI, Battery University BU-903, 12 V a ~26 °C): vale de verdade
         * com a bateria parada há 4 h ou mais; logo depois de rodar, a tensão de superfície dá um número alto demais.
         */
        private val SOC = listOf(11.89 to 0.0, 12.06 to 25.0, 12.24 to 50.0, 12.45 to 75.0, 12.65 to 100.0)

        fun socPct(restV: Double?): Double? {
            if (restV == null || !restV.isFinite() || restV < 10.0 || restV > 13.5) return null
            if (restV <= SOC.first().first) return 0.0
            if (restV >= SOC.last().first) return 100.0
            val i = SOC.indexOfFirst { it.first >= restV }
            val (v0, p0) = SOC[i - 1]
            val (v1, p1) = SOC[i]
            return p0 + (restV - v0) / (v1 - v0) * (p1 - p0)
        }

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
