package com.universal.obddashboard.telemetry

import com.universal.obddashboard.db.FuelUpEntity

/**
 * Reaprendizado da mistura pela central depois de um abastecimento. Pela apostila da Fiat do motor do Novo Uno (IAW 7GF,
 * "Gestión electrónica del motor y mecánica 327"), a injeção só libera o aprendizado do combustível quando o nível do
 * tanque sobe 3 % ou mais, e o confirma depois de 3,8 km ou 1,2 L (motores 1.0 e 1.4). Até lá, a correção de mistura e
 * o consumo que a injeção calcula ainda estão se acertando ao que entrou: o pré-diagnóstico da mistura e o aprendizado da
 * eficiência volumétrica esperam.
 *
 * [kmBefore] e [litersBefore]: o que já foi rodado e gasto desde o abastecimento até o começo desta captura (viagens
 * gravadas). A viagem atual soma a partir da primeira chamada de [update].
 */
class RefuelRelearn(val refuelAt: Long, private val kmBefore: Double, private val litersBefore: Double) {

    private var km0: Double? = null
    private var liters0 = 0.0
    var km = kmBefore; private set
    var liters = litersBefore; private set

    /** [tripKm] e [tripLiters]: acumulados da viagem (podem começar acima de zero numa viagem retomada). */
    fun update(tripKm: Double, tripLiters: Double) {
        val k0 = km0 ?: tripKm.also { km0 = it; liters0 = tripLiters }
        km = kmBefore + (tripKm - k0).coerceAtLeast(0.0)
        liters = litersBefore + (tripLiters - liters0).coerceAtLeast(0.0)
    }

    /** Ainda reaprendendo: nem 3,8 km nem 1,2 L desde o abastecimento. */
    val active: Boolean get() = km < KM && liters < LITERS

    /** Quanto já andou do reaprendizado (0 a 100 %), pelo que chegar primeiro. */
    val progressPct: Double get() = (maxOf(km / KM, liters / LITERS) * 100).coerceIn(0.0, 100.0)

    companion object {
        const val KM = 3.8
        const val LITERS = 1.2
        /** Subida mínima do nível (fração do tanque) para a central reaprender. */
        const val MIN_RISE = 0.03

        /** Acompanhamento do último abastecimento, ou null se ele foi pequeno demais ou o reaprendizado já acabou. */
        fun of(last: FuelUpEntity?, tankL: Double, kmSince: Double, litersSince: Double): RefuelRelearn? {
            if (last == null || last.liters < MIN_RISE * tankL) return null
            return RefuelRelearn(last.timestamp, kmSince.coerceAtLeast(0.0), litersSince.coerceAtLeast(0.0)).takeIf { it.active }
        }
    }
}
