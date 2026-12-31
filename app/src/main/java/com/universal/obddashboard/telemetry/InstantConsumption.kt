package com.universal.obddashboard.telemetry

/**
 * Consumo instantâneo em km/l como razão de somas: km ÷ litros dos últimos [windowKm] (no máximo [maxWindowS]),
 * como fazem os computadores de bordo. Dividir uma velocidade suavizada por um L/h suavizado, cada um por conta própria,
 * dava picos em baixa velocidade e na saída do corte de injeção.
 *
 * Sem número (null) abaixo de [MIN_KMH], em que a tela mostra L/h, e no corte de injeção (fluxo de agora abaixo de
 * [TripStats.CUT_LPH]), em que a tela mostra "corte". A velocidade já vem com o fator aprendido pelo GPS.
 */
class InstantConsumption(private val windowKm: Double = WINDOW_KM, private val maxWindowS: Double = MAX_WINDOW_S) {

    private class Step(val s: Double, val km: Double, val l: Double)

    private val steps = ArrayDeque<Step>()
    private var km = 0.0
    private var liters = 0.0
    private var seconds = 0.0

    /** Um passo de [dtS] segundos; devolve o km/l da janela ou null. */
    fun update(dtS: Double, speedKmh: Double?, lph: Double?): Double? {
        // Sem leitura ou com um buraco no tempo, a janela recomeça: não mistura antes e depois
        if (speedKmh == null || lph == null || dtS <= 0 || dtS > MAX_STEP_S) {
            clear()
            return null
        }
        val step = Step(dtS, speedKmh * dtS / 3600.0, lph * dtS / 3600.0)
        steps.addLast(step)
        km += step.km
        liters += step.l
        seconds += step.s
        // Tira os passos mais velhos enquanto a janela continua com a distância toda, ou se passou do tempo
        while (steps.size > 1) {
            val first = steps.first()
            if (km - first.km >= windowKm || seconds - first.s >= maxWindowS) {
                steps.removeFirst()
                km -= first.km
                liters -= first.l
                seconds -= first.s
            } else {
                break
            }
        }
        if (speedKmh < MIN_KMH || lph < TripStats.CUT_LPH || liters <= MIN_LITERS) return null
        return km / liters
    }

    fun clear() {
        steps.clear()
        km = 0.0
        liters = 0.0
        seconds = 0.0
    }

    companion object {
        /** Janela por distância: ~15 s a 100 km/h. */
        const val WINDOW_KM = 0.4
        /** Em baixa velocidade a janela fica no tempo: 30 s. */
        const val MAX_WINDOW_S = 30.0
        /** Abaixo disso a tela mostra L/h (km/l perde sentido parado ou quase). */
        const val MIN_KMH = 10.0
        private const val MAX_STEP_S = 5.0
        private const val MIN_LITERS = 1e-6
    }
}
