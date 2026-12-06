package com.universal.obddashboard.telemetry

import kotlin.math.roundToInt

/**
 * Escolhe o consumo instantâneo entre as duas fontes, sem Android.
 *
 * - **CAN** (`can_fuel_lph`, quadro 0x281 b4 × 0,66 L/h, ~20 Hz): é o que a própria injeção calcula. Acerta o nível
 *   (conferido ±3 % em viagens), mas vem em degraus inteiros de 0,66 L/h; na lenta fica parado em 2 (1,32 L/h).
 * - **MAP** (speed-density, [FuelCalculator]): resolução fina e resposta rápida, mas o nível depende da eficiência
 *   volumétrica do perfil.
 *
 * Com as duas, o resultado é o MAP preso dentro do degrau que a CAN mostra: a resolução vem do MAP e o nível, da
 * injeção. O b4 = 0 só é corte de combustível com o motor girando (acima de [CUT_MIN_RPM]); com a rotação baixa ou
 * desconhecida é o motor desligando, e o MAP (se houver) diz melhor o que ainda está sendo queimado.
 */
object FuelSource {

    /** L/h por unidade do b4 do 0x281 (fórmula `A*0.66` do perfil). */
    const val CAN_LPH_PER_STEP = 0.66

    /** Com b4 = 0 e rotação acima disso, é corte de combustível (desaceleração com o pé fora do acelerador). */
    const val CUT_MIN_RPM = 1000.0

    const val SOURCE_CAN = "can"
    const val SOURCE_MAP = "map"

    /** Consumo escolhido (L/h) e de onde veio ([SOURCE_CAN] ou [SOURCE_MAP]). */
    data class Pick(val lph: Double, val source: String)

    /** Valor inteiro do b4 que deu [canLph] (o sinal já vem multiplicado por [CAN_LPH_PER_STEP]). */
    fun step(canLph: Double): Int = (canLph / CAN_LPH_PER_STEP).roundToInt()

    /** Faixa de L/h que cabe no degrau [b4]: de (b4 − 0,5)·k a (b4 + 0,5)·k, nunca abaixo de zero. */
    fun stepRange(b4: Int): ClosedFloatingPointRange<Double> =
        ((b4 - 0.5) * CAN_LPH_PER_STEP).coerceAtLeast(0.0)..((b4 + 0.5) * CAN_LPH_PER_STEP)

    /**
     * [canLph]: valor da CAN já em L/h, ou null se não chegou ou está velho (quem chama decide o prazo).
     * [mapLph]: cálculo pelo MAP, ou null. [rpm]: rotação, ou null.
     * @return null sem nenhuma das duas fontes.
     */
    fun pick(canLph: Double?, mapLph: Double?, rpm: Double?): Pick? {
        val can = canLph?.takeIf { it.isFinite() && it >= 0 }
        val map = mapLph?.takeIf { it.isFinite() && it >= 0 }
        if (can == null) return map?.let { Pick(it, SOURCE_MAP) }
        val b4 = step(can)
        if (b4 == 0) {
            // Motor girando sem injeção: corte. Rotação baixa ou desconhecida: motor desligando, vale o MAP.
            if (rpm != null && rpm > CUT_MIN_RPM) return Pick(0.0, SOURCE_CAN)
            return map?.let { Pick(it, SOURCE_MAP) } ?: Pick(0.0, SOURCE_CAN)
        }
        if (map == null) return Pick(can, SOURCE_CAN)
        val range = stepRange(b4)
        return Pick(map.coerceIn(range.start, range.endInclusive), SOURCE_CAN)
    }
}
