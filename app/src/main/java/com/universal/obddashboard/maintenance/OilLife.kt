package com.universal.obddashboard.maintenance

import kotlin.math.max
import kotlin.math.min

/**
 * Vida do óleo do motor pelo uso. Cada viagem vira "km de uso": os km rodados, mais a marcha lenta convertida em km,
 * vezes um fator que cresce com a parte do tempo de motor frio ou em rotação alta (até [MAX_FACTOR], a proporção entre
 * o intervalo normal e o severo dos manuais). A troca vence quando os km de uso chegam ao intervalo, que é o menor entre
 * o do manual (item) e a referência da base do óleo colocado.
 *
 * As mesmas regras estão em `assets/oil-life.json`, que o painel web usa (cópia em server/api/src/oil-life.json); um
 * teste falha se as constantes daqui e o arquivo divergirem.
 */
object OilLife {

    const val WEAR_ENGINE_OIL = "engine_oil"

    const val ENGINE_ON_RPM = 300.0
    const val IDLE_MAX_KMH = 3.0
    /** 1 hora em marcha lenta ≈ 33 milhas rodadas (referência da Ford para motores em marcha lenta). */
    const val IDLE_KM_PER_HOUR = 53.0
    const val COLD_BELOW_C = 70.0
    const val HIGH_RPM = 4000.0
    const val MAX_FACTOR = 2.0
    /** Abaixo disso, o fator das viagens desde a troca ainda não diz nada: a estimativa em km reais usa 1. */
    const val MIN_KM_FOR_FACTOR = 50.0

    /** Base do óleo e o intervalo de referência do mercado (não é norma: vale o menor entre ele e o manual). */
    data class Base(val id: String, val label: String, val km: Double, val months: Int)

    val BASES = listOf(
        Base("mineral", "Mineral", 5_000.0, 6),
        Base("semissintetico", "Semissintético", 10_000.0, 12),
        Base("sintetico", "Sintético", 15_000.0, 12),
    )

    /** Viscosidades da SAE J300 vendidas para carros (multigrau e grau único). */
    val VISCOSITIES = listOf(
        "0W-8", "0W-12", "0W-16", "0W-20", "0W-30", "0W-40",
        "5W-20", "5W-30", "5W-40", "5W-50",
        "10W-30", "10W-40", "10W-50", "10W-60",
        "15W-40", "15W-50",
        "20W-40", "20W-50", "20W-60",
        "25W-50", "25W-60",
        "SAE 30", "SAE 40", "SAE 50",
    )

    /** Classificações API para motores a gasolina e flex, da mais antiga à mais nova. */
    val API_GRADES = listOf("SG", "SH", "SJ", "SL", "SM", "SN", "SP")

    fun base(id: String?): Base? = BASES.firstOrNull { it.id == id }

    /** Contadores de uma viagem, em segundos, só com o motor ligado. */
    data class Usage(val km: Double, val engineS: Double, val idleS: Double, val coldS: Double, val highS: Double) {
        companion object {
            val ZERO = Usage(0.0, 0.0, 0.0, 0.0, 0.0)
        }
    }

    /** Km de uso de uma viagem. Sem dados do motor (viagem só com GPS ou antiga), conta os km puros. */
    fun tripOilKm(u: Usage): Double {
        if (u.engineS <= 0) return max(0.0, u.km)
        val base = max(0.0, u.km) + IDLE_KM_PER_HOUR * u.idleS / 3600.0
        return base * (1 + min(MAX_FACTOR - 1, (u.coldS + u.highS) / u.engineS))
    }

    /** Intervalo valendo: o menor entre o do item (manual) e o da base do óleo; null quando nenhum dos dois tem. */
    fun effectiveKm(intervalKm: Double?, base: String?): Double? =
        listOfNotNull(intervalKm?.takeIf { it > 0 }, base(base)?.km).minOrNull()

    fun effectiveMonths(intervalMonths: Int?, base: String?): Int? =
        listOfNotNull(intervalMonths?.takeIf { it > 0 }, base(base)?.months).minOrNull()

    /** Posição da classificação API (-1 = desconhecida). */
    fun apiRank(api: String?): Int = API_GRADES.indexOf(api?.trim()?.uppercase())

    /** Óleo colocado conforme o manual: mesma viscosidade e API igual ou mais nova. Sem o que comparar, true. */
    fun specOk(itemViscosity: String?, itemApiMin: String?, viscosity: String?, api: String?): Boolean {
        val wanted = itemViscosity?.split(',')?.map { norm(it) }?.filter { it.isNotEmpty() }.orEmpty()
        if (wanted.isNotEmpty() && viscosity != null && norm(viscosity) !in wanted) return false
        val min = apiRank(itemApiMin)
        val got = apiRank(api)
        return !(min >= 0 && got >= 0 && got < min)
    }

    private fun norm(v: String) = v.trim().uppercase().replace(" ", "").replace("-", "")

    /** Resultado da vida do óleo desde a última troca. */
    data class Life(
        val lifePct: Double,
        /** Km de uso desde a troca. */
        val usedKm: Double,
        /** Km rodados desde a troca (viagens do app). */
        val realKm: Double,
        /** Km de uso ÷ km rodados (1 a [MAX_FACTOR]); 1 enquanto houver menos de [MIN_KM_FOR_FACTOR] km. */
        val factor: Double,
        val intervalKm: Double,
        /** Estimativa em km rodados até a troca, no ritmo de uso desde a última. Negativo = vencida. */
        val remainingKm: Double,
    )

    /**
     * Vida do óleo com as viagens desde a troca (cada uma com os seus contadores: o fator é de cada viagem); null sem
     * intervalo em km ou sem dados do motor em nenhuma delas (aí vale a regra do hodômetro).
     */
    fun life(intervalKm: Double?, trips: List<Usage>): Life? {
        if (intervalKm == null || intervalKm <= 0 || trips.none { it.engineS > 0 }) return null
        return lifeOf(intervalKm, trips.sumOf { max(0.0, it.km) }, trips.sumOf(::tripOilKm))
    }

    /** Vida a partir dos totais já somados viagem a viagem ([usedKm] = soma de [tripOilKm]). */
    fun lifeOf(intervalKm: Double, realKm: Double, usedKm: Double): Life {
        val factor = if (realKm >= MIN_KM_FOR_FACTOR) (usedKm / realKm).coerceIn(1.0, MAX_FACTOR) else 1.0
        val pct = (100 * (1 - usedKm / intervalKm)).coerceIn(0.0, 100.0)
        return Life(pct, usedKm, realKm, factor, intervalKm, (intervalKm - usedKm) / factor)
    }
}

/** Situação do item do óleo: a regra do hodômetro (com o intervalo efetivo e a próxima troca anotada) e a vida pelo uso. */
data class OilStatus(
    val status: Maintenance.Status,
    val life: OilLife.Life?,
    val intervalKm: Double?,
    val intervalMonths: Int?,
    val base: String?,
    val viscosity: String?,
    val api: String?,
    val specOk: Boolean,
)

/**
 * Vale o pior entre a regra de sempre (hodômetro, data e a próxima troca que o mecânico anotou) e a vida pelo uso.
 * [trips] = viagens desde a última troca, cada uma com os seus contadores.
 */
fun OilLife.status(
    intervalKm: Double?, intervalMonths: Int?, lastKm: Double?, lastAt: Long?, currentKm: Double?, now: Long,
    setNextKm: Double?, setNextAt: Long?, trips: List<OilLife.Usage>,
    base: String?, viscosity: String?, api: String?, itemViscosity: String?, itemApiMin: String?,
    tz: java.util.TimeZone = java.util.TimeZone.getDefault(),
): OilStatus {
    val effKm = effectiveKm(intervalKm, base)
    val effMonths = effectiveMonths(intervalMonths, base)
    val old = Maintenance.status(effKm, effMonths, lastKm, lastAt, currentKm, now, tz, setNextKm, setNextAt)
    val life = if (lastAt != null) life(effKm, trips) else null
    val status = if (life == null) old else {
        val lifeLevel = when {
            life.remainingKm <= 0 -> Maintenance.Level.DUE
            life.remainingKm <= Maintenance.soonKm(life.intervalKm) -> Maintenance.Level.SOON
            else -> Maintenance.Level.OK
        }
        val level = listOf(old.level, lifeLevel).filter { it != Maintenance.Level.UNKNOWN }.maxByOrNull { it.ordinal } ?: lifeLevel
        val remaining = listOfNotNull(old.remainingKm, life.remainingKm).minOrNull()
        val next = if (currentKm != null && remaining != null) currentKm + remaining else old.nextKm
        Maintenance.Status(level, next, remaining, old.nextAt, old.remainingDays)
    }
    return OilStatus(status, life, effKm, effMonths, base, viscosity, api, specOk(itemViscosity, itemApiMin, viscosity, api))
}
