package com.universal.obddashboard.fuel

import java.util.Locale
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.roundToInt

/**
 * Tabela de eficiência volumétrica (VE) por rotação × MAP, aprendida contra o consumo que a injeção manda pela CAN
 * (`can_fuel_lph`). Sem Android.
 *
 * O cálculo pelo MAP usa uma VE só para o motor inteiro; a real varia com a rotação e a carga. Em cada célula a tabela
 * soma os litros das duas fontes no mesmo intervalo (o MAP calculado com a VE do perfil e a CAN), e a VE da célula é
 * `VE do perfil × litros da CAN ÷ litros do MAP`. Somar litros (e não tirar a média das razões) deixa os degraus de
 * 0,66 L/h da CAN se compensarem ao longo do tempo.
 *
 * Só aprende em regime: sem corte (CAN > 0), as duas fontes acima de zero e rotação e MAP estáveis por
 * [STEADY_MIN_S] (diferença para a média móvel de ~[STEADY_TAU_S] s menor que [STEADY_RPM] e [STEADY_MAP_KPA]).
 * Transientes ficam de fora: a injeção enriquece em aceleração e o MAP atrasa, o que confundiria a razão.
 *
 * A célula vale depois de [MIN_READY_S] de dados e esquece devagar: passados [MEMORY_S] segundos de dados nela, os
 * totais antigos encolhem para o novo pesar igual (média exponencial pelo tempo da própria célula).
 *
 * [lphMap] tem de ser o cálculo com a VE do perfil e **sem** o fator de correção dos abastecimentos; se a VE do perfil
 * mudar, [decode] reescala os litros do MAP guardados.
 */
class VeLearner(val profileVe: Double) {

    companion object {
        /** Centros das células: 750 a 6250 rpm de 500 em 500. */
        const val RPM_FIRST = 750.0
        const val RPM_STEP = 500.0
        const val RPM_CELLS = 12

        /** Centros das células: 20 a 100 kPa de 10 em 10. */
        const val MAP_FIRST = 20.0
        const val MAP_STEP = 10.0
        const val MAP_CELLS = 9

        /** Faixa física da VE de uma célula (um motor aspirado de 1,0 L não passa de ~1,1 nem cai de ~0,6 em regime). */
        const val VE_MIN = 0.6
        const val VE_MAX = 1.1

        /** Segundos de dados em regime para a célula valer. */
        const val MIN_READY_S = 45.0

        /** Memória da célula: acima disso, os totais encolhem (esquecimento exponencial pelo tempo de dados). */
        const val MEMORY_S = 1200.0

        /** Regime: rotação e MAP perto da média móvel (constante de tempo [STEADY_TAU_S]) por [STEADY_MIN_S] seguidos. */
        const val STEADY_RPM = 150.0
        const val STEADY_MAP_KPA = 3.0
        const val STEADY_TAU_S = 2.0
        const val STEADY_MIN_S = 2.0

        /** Passo maior que isso (lacuna na leitura) reinicia o regime e não conta. */
        const val MAX_DT_S = 2.0

        /** Abaixo disso o motor está dando a partida ou desligando. */
        const val MIN_RPM = 600.0

        private const val FORMAT = "ve1"

        /**
         * Lê o texto de [encode]. [profileVe] é a VE do perfil de agora: se a gravada for outra, os litros do MAP são
         * reescalados (o MAP é proporcional à VE). Texto estragado, de outra grade ou com número inválido → null.
         */
        fun decode(text: String?, profileVe: Double): VeLearner? {
            if (text.isNullOrBlank() || !profileVe.isFinite() || profileVe <= 0) return null
            val parts = text.trim().split(';')
            if (parts.size < 3 || parts[0] != FORMAT || parts[1] != "${RPM_CELLS}x$MAP_CELLS") return null
            val savedVe = parts[2].toDoubleOrNull()?.takeIf { it.isFinite() && it > 0 } ?: return null
            val scale = profileVe / savedVe
            val out = VeLearner(profileVe)
            for (cell in parts.drop(3)) {
                if (cell.isEmpty()) continue
                val f = cell.split(',')
                if (f.size != 5) return null
                val i = f[0].toIntOrNull()?.takeIf { it in 0 until RPM_CELLS } ?: return null
                val j = f[1].toIntOrNull()?.takeIf { it in 0 until MAP_CELLS } ?: return null
                val nums = f.drop(2).map { it.toDoubleOrNull()?.takeIf { v -> v.isFinite() && v >= 0 } ?: return null }
                val k = i * MAP_CELLS + j
                out.canL[k] = nums[0]
                out.mapL[k] = nums[1] * scale
                out.seconds[k] = nums[2].coerceAtMost(MEMORY_S)
            }
            return out
        }
    }

    private val canL = DoubleArray(RPM_CELLS * MAP_CELLS)
    private val mapL = DoubleArray(RPM_CELLS * MAP_CELLS)
    private val seconds = DoubleArray(RPM_CELLS * MAP_CELLS)

    private var rpmAvg: Double? = null
    private var mapAvg: Double? = null
    private var steadyS = 0.0

    /**
     * Um passo de [dtS] segundos. [lphMap]: consumo pelo MAP com a VE do perfil, sem correção. [lphCan]: o da injeção.
     * @return true se o passo entrou na tabela.
     */
    @Synchronized
    fun update(dtS: Double, rpm: Double?, mapKpa: Double?, lphMap: Double?, lphCan: Double?): Boolean {
        if (rpm == null || mapKpa == null || !rpm.isFinite() || !mapKpa.isFinite() || !dtS.isFinite() || dtS <= 0 || dtS > MAX_DT_S) {
            resetSteady()
            return false
        }
        val ra = rpmAvg
        val ma = mapAvg
        if (ra == null || ma == null) {
            rpmAvg = rpm
            mapAvg = mapKpa
            steadyS = 0.0
            return false
        }
        val stable = abs(rpm - ra) <= STEADY_RPM && abs(mapKpa - ma) <= STEADY_MAP_KPA
        val a = 1 - exp(-dtS / STEADY_TAU_S)
        rpmAvg = ra + a * (rpm - ra)
        mapAvg = ma + a * (mapKpa - ma)
        steadyS = if (stable) steadyS + dtS else 0.0
        if (steadyS < STEADY_MIN_S || rpm < MIN_RPM) return false
        val can = lphCan?.takeIf { it.isFinite() && it > 0 } ?: return false     // corte ou sem CAN
        val map = lphMap?.takeIf { it.isFinite() && it > 0 } ?: return false
        val k = index(cellOf(rpm, RPM_FIRST, RPM_STEP, RPM_CELLS), cellOf(mapKpa, MAP_FIRST, MAP_STEP, MAP_CELLS))
        canL[k] += can * dtS / 3600.0
        mapL[k] += map * dtS / 3600.0
        seconds[k] += dtS
        if (seconds[k] > MEMORY_S) {
            val shrink = MEMORY_S / seconds[k]
            canL[k] *= shrink
            mapL[k] *= shrink
            seconds[k] = MEMORY_S
        }
        return true
    }

    /** Lacuna ou leitura faltando: o regime recomeça do zero. */
    @Synchronized
    fun resetSteady() {
        rpmAvg = null
        mapAvg = null
        steadyS = 0.0
    }

    /** VE aprendida da célula (índices da grade), ou null enquanto não tem [MIN_READY_S] de dados. */
    @Synchronized
    fun cellVe(rpmIndex: Int, mapIndex: Int): Double? {
        val k = index(rpmIndex, mapIndex)
        if (seconds[k] < MIN_READY_S || mapL[k] <= 0) return null
        return (profileVe * canL[k] / mapL[k]).coerceIn(VE_MIN, VE_MAX)
    }

    /**
     * VE para [rpm] e [mapKpa]: interpolação bilinear entre os quatro centros vizinhos; célula ainda não pronta entra com
     * a VE do perfil (a tabela vazia devolve o perfil). Fora da grade vale a borda.
     */
    @Synchronized
    fun ve(rpm: Double, mapKpa: Double): Double {
        if (!rpm.isFinite() || !mapKpa.isFinite()) return profileVe
        val (i0, fi) = position(rpm, RPM_FIRST, RPM_STEP, RPM_CELLS)
        val (j0, fj) = position(mapKpa, MAP_FIRST, MAP_STEP, MAP_CELLS)
        val i1 = (i0 + 1).coerceAtMost(RPM_CELLS - 1)
        val j1 = (j0 + 1).coerceAtMost(MAP_CELLS - 1)
        fun v(i: Int, j: Int) = cellVe(i, j) ?: profileVe
        val low = v(i0, j0) * (1 - fj) + v(i0, j1) * fj
        val high = v(i1, j0) * (1 - fj) + v(i1, j1) * fj
        return low * (1 - fi) + high * fi
    }

    /** Fração (0 a 1) das células prontas. */
    @Synchronized
    fun readyFraction(): Double = seconds.count { it >= MIN_READY_S }.toDouble() / seconds.size

    /** Percentual (0 a 100) das células prontas, para a tela. */
    fun readyPct(): Double = readyFraction() * 100.0

    /**
     * Texto compacto para guardar por veículo: `ve1;12x9;<VE do perfil>;i,j,litrosCan,litrosMap,segundos;...`
     * (só as células com dados).
     */
    @Synchronized
    fun encode(): String = buildString {
        append(FORMAT).append(';').append("${RPM_CELLS}x$MAP_CELLS").append(';').append(num(profileVe))
        for (k in seconds.indices) {
            if (seconds[k] <= 0) continue
            append(';').append(k / MAP_CELLS).append(',').append(k % MAP_CELLS).append(',')
                .append(num(canL[k])).append(',').append(num(mapL[k])).append(',').append(num(seconds[k]))
        }
    }

    private fun num(v: Double) = String.format(Locale.ROOT, "%.5g", v).let { s ->
        if ('e' in s || 'E' in s || '.' !in s) s else s.trimEnd('0').trimEnd('.')
    }

    private fun index(i: Int, j: Int) = i * MAP_CELLS + j

    /** Célula de centro mais próximo. */
    private fun cellOf(v: Double, first: Double, step: Double, n: Int) = ((v - first) / step).roundToInt().coerceIn(0, n - 1)

    /** Célula de baixo e a fração até a de cima, presas na grade. */
    private fun position(v: Double, first: Double, step: Double, n: Int): Pair<Int, Double> {
        val x = ((v - first) / step).coerceIn(0.0, (n - 1).toDouble())
        val i = x.toInt().coerceAtMost(n - 2)
        return i to (x - i)
    }
}
