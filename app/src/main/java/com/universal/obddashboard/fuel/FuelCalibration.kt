package com.universal.obddashboard.fuel

import com.universal.obddashboard.db.FuelSample
import kotlin.math.abs
import kotlin.math.sqrt

/**
 * Calibração do consumo com os abastecimentos: compara, em cada intervalo entre tanques cheios,
 * os litros reais com os estimados pelo app (integral do consumo instantâneo gravado) e sugere
 * um fator de correção. Só sugere; quem aplica é o usuário.
 */
object FuelCalibration {

    const val MIN_INTERVALS = 3
    /** Intervalos que fogem mais que isso (abastecimento incompleto, % de etanol errado) ficam de fora. */
    const val MAX_DEVIATION = 0.25
    /** Abaixo disso não vale mexer (variação normal do enchimento na bomba). */
    const val MIN_CHANGE = 0.01
    const val MIN_FACTOR = 0.7
    const val MAX_FACTOR = 1.3
    private const val MAX_GAP_S = 10.0

    /**
     * Correção por combustível: o fator calibrado com gasolina não serve para o etanol (outra relação ar/combustível e
     * outra densidade; a injeção não é a mesma). Tanque com essa % ou mais de etanol da bomba usa a correção do etanol.
     */
    const val ETHANOL_CLASS_MIN_PCT = 50.0

    enum class Fuel { GASOLINE, ETHANOL }

    fun fuelOf(tankEthanolPct: Double): Fuel = if (tankEthanolPct >= ETHANOL_CLASS_MIN_PCT) Fuel.ETHANOL else Fuel.GASOLINE

    /** Correções em vigor: a do etanol, enquanto não for calibrada, segue a da gasolina. */
    data class Corrections(val gasoline: Double, val ethanol: Double? = null) {
        fun forTank(tankEthanolPct: Double): Double =
            if (fuelOf(tankEthanolPct) == Fuel.ETHANOL) ethanol ?: gasoline else gasoline
    }

    /** Litros consumidos segundo o app no período (lacunas acima de 10 s não contam). */
    fun integrateLiters(samples: List<FuelSample>): Double = litersByMinute(samples).values.sum()

    /** A mesma integral, separada pelo minuto de cada amostra (contador de combustível das viagens apagadas). */
    fun litersByMinute(samples: List<FuelSample>): Map<Long, Double> {
        val out = LinkedHashMap<Long, Double>()
        for (i in 1 until samples.size) {
            val dt = (samples[i].timestamp - samples[i - 1].timestamp) / 1000.0
            val lph = samples[i].lph
            if (dt <= 0 || dt > MAX_GAP_S || lph == null || !lph.isFinite()) continue
            val m = samples[i].timestamp - Math.floorMod(samples[i].timestamp, MINUTE_MS)
            out[m] = (out[m] ?: 0.0) + lph * dt / 3600.0
        }
        return out
    }

    private const val MINUTE_MS = 60_000L

    /** Trecho sem captura só conta acima disso (km e fração do intervalo): o hodômetro lê ~2 % abaixo do GPS. */
    const val UNCOVERED_MIN_KM = 5.0
    const val UNCOVERED_MIN_SHARE = 0.05

    /**
     * Litros estimados de um intervalo entre tanques cheios com os km rodados sem captura: os km do hodômetro além dos
     * gravados ([capturedKm], das viagens) ganham os litros da média gravada, como no "desde o abastecimento". Sem isso,
     * o estimado ficava baixo e o fator sugerido subia (31/12: ~52 km sem o app num tanque).
     * Com viagens apagadas no intervalo ([hasDeletedTrips]), os km delas não são conhecidos: fica como está.
     */
    fun withUncovered(estimatedL: Double, odometerKm: Double, capturedKm: Double, hasDeletedTrips: Boolean): Double {
        if (hasDeletedTrips || capturedKm <= 0 || estimatedL <= 0) return estimatedL
        val gap = odometerKm - capturedKm
        return if (gap >= UNCOVERED_MIN_KM && gap >= odometerKm * UNCOVERED_MIN_SHARE) estimatedL + gap * estimatedL / capturedKm else estimatedL
    }

    data class Check(val from: Long, val to: Long, val realL: Double, val estimatedL: Double) {
        val deviation: Double get() = estimatedL / realL - 1
    }

    data class Result(
        val used: List<Check>,
        val ignored: List<Check>,
        val currentFactor: Double,
        /** null: poucos intervalos, ou a correção seria pequena demais. */
        val suggestedFactor: Double?,
    ) {
        val deviation: Double? get() = if (used.isEmpty()) null else used.sumOf { it.estimatedL } / used.sumOf { it.realL } - 1
        val missing: Int get() = (MIN_INTERVALS - used.size).coerceAtLeast(0)
    }

    /**
     * [checks] só dos intervalos que começaram depois da última mudança do fator ([since]): os
     * anteriores foram estimados com outro fator.
     */
    fun evaluate(checks: List<Check>, currentFactor: Double, since: Long): Result {
        val after = checks.filter { it.from >= since && it.realL > 0 && it.estimatedL > 0.5 }
        val (used, ignored) = after.partition { abs(it.deviation) <= MAX_DEVIATION }
        val suggested = if (used.size >= MIN_INTERVALS) {
            val ratio = used.sumOf { it.realL } / used.sumOf { it.estimatedL }
            (currentFactor * ratio).coerceIn(MIN_FACTOR, MAX_FACTOR).takeIf { abs(ratio - 1) >= MIN_CHANGE }
        } else null
        return Result(used, ignored, currentFactor, suggested)
    }

    // =========================================================================================
    //  Estimativa combinada (filtro de Kalman escalar sobre todos os intervalos)
    // =========================================================================================

    /**
     * Ruído de um intervalo de referência ([REF_INTERVAL_L]): o enchimento da bomba (o gatilho desarma em pontos
     * diferentes) e o que o app não viu. ~1,2 % num tanque típico.
     */
    const val INTERVAL_NOISE = 0.012
    /** Litros do intervalo de referência para [INTERVAL_NOISE]; a variância cai com os litros (peso pelos litros). */
    const val REF_INTERVAL_L = 35.0
    /** Ponto de partida: o perfil já calibrado (fator 1) com incerteza de ±10 % (1 σ). */
    const val PRIOR_FACTOR = 1.0
    const val PRIOR_SIGMA = 0.10
    /** Deriva aceita por dia (1 σ): ~1,5 % por ano (desgaste, lote do combustível); o filtro esquece devagar. */
    val DRIFT_PER_DAY = 0.015 / sqrt(365.0)
    /** Intervalo cuja razão foge mais que isso do estimado até ali (em σ da inovação) fica de fora. */
    const val OUTLIER_SIGMAS = 4.0
    /** Intervalos usados para a combinada sugerir algo. */
    const val MIN_COMBINED = 2
    private const val DAY_MS = 86_400_000.0

    /**
     * Fator combinado e a incerteza. [factor] é a correção total sobre o cálculo bruto (o do perfil, sem correção): o
     * mesmo número que vai em [Corrections]. [sigma] é o desvio padrão (1 σ) do fator.
     */
    data class Combined(
        val used: List<Check>,
        val ignored: List<Check>,
        /** Intervalos sem o fator que valia na época: não dá para desfazer a correção, ficam de fora. */
        val unknownFactor: List<Check>,
        val currentFactor: Double,
        val factor: Double,
        val sigma: Double,
        /** null: poucos intervalos, ou a diferença para o fator atual é pequena/dentro da incerteza. */
        val suggestedFactor: Double?,
    ) {
        /** Incerteza do fator em % (1 σ), para a tela mostrar "± x %". */
        val uncertaintyPct: Double get() = sigma / factor * 100
        /** Meia largura do intervalo de 95 % (1,96 σ), em %. */
        val uncertainty95Pct: Double get() = 1.96 * uncertaintyPct
    }

    /**
     * Litros brutos (sem a correção) de um intervalo. O histórico guarda o consumo **já corrigido** (o motor multiplica
     * pela correção em vigor ao gravar), então o bruto é o estimado ÷ o fator da época.
     */
    fun rawLiters(check: Check, factorInEffect: Double): Double = check.estimatedL / factorInEffect

    /**
     * Combina todos os intervalos num fator só, por filtro de Kalman escalar (mínimos quadrados recursivos com deriva):
     * cada intervalo observa `z = litros reais ÷ litros brutos`, com variância `INTERVAL_NOISE² × REF_INTERVAL_L / litros`
     * (intervalo maior pesa mais). Entre intervalos o fator pode derivar [DRIFT_PER_DAY] por dia.
     *
     * [factorAt] dá o fator que valia num instante (o início do intervalo), ou null se não se sabe. O app guarda só o
     * fator atual e desde quando ([since]); use a sobrecarga com `currentFactor` e `since` quando não houver histórico.
     */
    fun combine(checks: List<Check>, currentFactor: Double, factorAt: (Long) -> Double?): Combined {
        var k = PRIOR_FACTOR
        var p = PRIOR_SIGMA * PRIOR_SIGMA
        var lastTo: Long? = null
        val used = mutableListOf<Check>()
        val ignored = mutableListOf<Check>()
        val unknown = mutableListOf<Check>()
        for (c in checks.sortedBy { it.from }) {
            if (c.realL <= 0 || c.estimatedL <= 0.5) continue
            val f = factorAt(c.from)?.takeIf { it.isFinite() && it > 0 }
            if (f == null) { unknown += c; continue }
            val raw = rawLiters(c, f)
            // Mesmo filtro grosso da sugestão por intervalo: tanque incompleto, etanol informado errado
            if (abs(raw / c.realL - 1) > MAX_DEVIATION) { ignored += c; continue }
            lastTo?.let { t -> p += DRIFT_PER_DAY * DRIFT_PER_DAY * ((c.from - t).coerceAtLeast(0L) / DAY_MS) }
            val z = c.realL / raw
            val r = INTERVAL_NOISE * INTERVAL_NOISE * REF_INTERVAL_L / c.realL
            val s = p + r
            if (used.size >= MIN_COMBINED && abs(z - k) > OUTLIER_SIGMAS * sqrt(s)) { ignored += c; continue }
            val gain = p / s
            k += gain * (z - k)
            p *= 1 - gain
            lastTo = c.to
            used += c
        }
        val sigma = sqrt(p)
        val suggested = if (used.size >= MIN_COMBINED) {
            val diff = abs(k - currentFactor)
            k.coerceIn(MIN_FACTOR, MAX_FACTOR).takeIf { diff / currentFactor >= MIN_CHANGE && diff > 1.96 * sigma }
        } else null
        return Combined(used, ignored, unknown, currentFactor, k, sigma, suggested)
    }

    /**
     * Como o app guarda hoje: só o fator atual e desde quando vale. Intervalos que começaram antes de [since] usaram
     * outro fator, que não ficou guardado: vão para [Combined.unknownFactor].
     */
    fun combine(checks: List<Check>, currentFactor: Double, since: Long): Combined =
        combine(checks, currentFactor) { t -> if (t >= since) currentFactor else null }
}
