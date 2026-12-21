package com.universal.obddashboard.fuel

import com.universal.obddashboard.db.FuelUpEntity
import com.universal.obddashboard.db.UseSample

/**
 * Comparativo de combustíveis (tela Resumo do app e do painel web, com os mesmos nomes): etanol, gasolina comum e
 * gasolina aditivada, medidos entre tanques cheios e cruzados com o uso do carro em cada tanque (cidade ou estrada,
 * ar-condicionado, tempo parado). Sem Android; o painel repete as mesmas contas em `server/api/src/comparativo.js`
 * e os dois passam pelos mesmos casos (`app/src/test/resources/comparativo-combustiveis.json`).
 *
 * - Combustível do tanque: o que estava nele logo depois do abastecimento que o abriu. 80 % ou mais de etanol é
 *   etanol; 20 % ou menos é gasolina (comum ou aditivada, pelo que foi colocado); no meio é troca de combustível e
 *   fica fora da comparação.
 * - Uso do tanque: pelas viagens gravadas no período (cidade ou estrada pela parte dos km a 60 km/h ou mais). Sem
 *   viagens que cubram metade dos km, pelos km por dia (250 ou mais é estrada); sem nenhum dos dois, fica sem uso.
 * - A comparação vale entre tanques de uso parecido: a cidade quando o etanol e uma gasolina têm tanque nela; senão
 *   a estrada; senão todos.
 */
object FuelComparison {

    const val ETHANOL = "ethanol"
    const val GASOLINE = "gasoline"
    const val GASOLINE_PREMIUM = "gasoline_premium"
    const val MIX = "mix"
    val TYPES = listOf(ETHANOL, GASOLINE, GASOLINE_PREMIUM)

    const val CITY = "city"
    const val ROAD = "road"

    const val ETHANOL_MIN_PCT = 80.0
    const val GASOLINE_MAX_PCT = 20.0
    /** Velocidade a partir da qual o km conta como de estrada. */
    const val FAST_KMH = 60.0
    /** Parte dos km a [FAST_KMH] ou mais para o tanque ser de estrada. */
    const val ROAD_FAST_SHARE = 0.4
    /** As viagens gravadas precisam cobrir esta parte dos km do tanque para dizer o uso. */
    const val MIN_COVERAGE = 0.5
    /** Sem viagens gravadas: km por dia a partir dos quais o tanque foi de estrada. */
    const val ROAD_KM_PER_DAY = 250.0
    /** Diferença de ar-condicionado ligado (pontos percentuais) que vale um aviso. */
    const val AC_NOTE_POINTS = 15.0
    private const val DAY_MS = 24 * 60 * 60 * 1000.0
    /** Motor ligado e intervalo máximo entre amostras para somar tempo (as mesmas regras do painel). */
    const val ENGINE_ON_RPM = 300.0
    const val MAX_SAMPLE_GAP_S = 30.0
    private val AC = Regex(""""can_ac":(-?[0-9.]+(?:[eE][-+]?[0-9]+)?)""")

    /** Uso de uma viagem: [acS] e [fastKm] nulos quando a viagem não os tem (gravada antes, ou sem a escuta). */
    data class TripUse(val start: Long, val km: Double, val engineS: Double, val idleS: Double, val acS: Double?, val fastKm: Double?)

    data class Tank(
        val from: Long,
        val to: Long,
        val km: Double,
        val liters: Double,
        val cost: Double?,
        val kmPerL: Double,
        val type: String,
        val ethanolPct: Double,
        /** [CITY], [ROAD] ou null (sem como saber). */
        val use: String?,
        /** "trips" (viagens gravadas) ou "kmPerDay". */
        val useSource: String?,
        /** Parte dos km do tanque coberta pelas viagens gravadas. */
        val coverage: Double,
        val idlePct: Double?,
        val acPct: Double?,
        val fastPct: Double?,
        val avgKmh: Double?,
    )

    data class FuelStats(
        val tanks: Int,
        val km: Double,
        val liters: Double,
        val kmPerL: Double?,
        val costPerKm: Double?,
        /** Médias pelos km dos tanques que as têm. */
        val acPct: Double?,
        val idlePct: Double?,
        val avgKmh: Double?,
        val lastPricePerL: Double?,
        /** Sem tanque medido: km/l emprestado desta outra gasolina (comum ↔ aditivada). */
        val estimatedFrom: String?,
    )

    data class AcNote(val fuel: String, val other: String, val points: Double)

    data class Comparison(
        /** [CITY], [ROAD] ou null (todos os tanques). */
        val basis: String?,
        val fuels: Map<String, FuelStats>,
        /** km/l do etanol ÷ km/l de cada gasolina, na base da comparação. */
        val ethanolRatio: Map<String, Double>,
        val acNote: AcNote?,
        /** Tanques de troca de combustível (fora da comparação). */
        val excludedMix: Int,
        /** Tanques de outro uso ou sem uso conhecido (fora da base). */
        val excludedUse: Int,
        val tanks: List<Tank>,
    )

    /**
     * Ar-condicionado e km a 60 km/h ou mais de uma viagem já gravada, pelas amostras do histórico (o mesmo cálculo
     * que o painel faz com as amostras dele): cada amostra vale até a seguinte, se vier em até 30 s, com o motor
     * ligado. [acS] null se nenhuma amostra tem o ar; [fastKm] null se nenhuma tem a velocidade.
     */
    fun useFromSamples(samples: List<UseSample>): Pair<Double?, Double?> {
        var ac = 0.0
        var fast = 0.0
        var acKnown = false
        var speedKnown = false
        samples.forEachIndexed { i, s ->
            val acOn = s.extra?.let { AC.find(it)?.groupValues?.get(1)?.toDoubleOrNull() }?.let { it >= 0.5 }
            if (acOn != null) acKnown = true
            if (s.speed != null) speedKnown = true
            val next = samples.getOrNull(i + 1) ?: return@forEachIndexed
            val dt = (next.timestamp - s.timestamp) / 1000.0
            if (dt <= 0 || dt > MAX_SAMPLE_GAP_S || (s.rpm ?: 0.0) <= ENGINE_ON_RPM) return@forEachIndexed
            if (acOn == true) ac += dt
            if (s.speed != null && s.speed >= FAST_KMH) fast += s.speed * dt / 3600.0
        }
        return ac.takeIf { acKnown } to fast.takeIf { speedKnown }
    }

    private fun weighted(tanks: List<Tank>, f: (Tank) -> Double?): Double? {
        val w = tanks.filter { f(it) != null }
        val km = w.sumOf { it.km }
        return if (km > 0) w.sumOf { f(it)!! * it.km } / km else null
    }

    fun build(fuelUps: List<FuelUpEntity>, trips: List<TripUse>, capacityL: Double): Comparison {
        val sorted = fuelUps.sortedBy { it.timestamp }
        val tankPct = FuelLog.tankEthanolAfterEach(sorted, capacityL)
        val tanks = mutableListOf<Tank>()
        var start: FuelUpEntity? = null
        var liters = 0.0
        val between = mutableListOf<FuelUpEntity>()
        for (f in sorted) {
            val s = start
            if (s != null) liters += f.liters
            if (f.fullTank) {
                if (s != null && s.odometerKm != null && f.odometerKm != null && f.odometerKm > s.odometerKm && liters > 0) {
                    tanks += tank(s, f, between.toList(), f.odometerKm - s.odometerKm, liters, tankPct[s.id] ?: 0.0, trips)
                }
                start = f
                liters = 0.0
                between.clear()
            } else if (s != null) {
                between += f
            }
        }

        fun group(type: String, use: String?): List<Tank> = tanks.filter { it.type == type && (use == null || it.use == use) }
        fun hasBoth(use: String) = group(ETHANOL, use).isNotEmpty() && (group(GASOLINE, use).isNotEmpty() || group(GASOLINE_PREMIUM, use).isNotEmpty())
        val basis = when {
            hasBoth(CITY) -> CITY
            hasBoth(ROAD) -> ROAD
            else -> null
        }
        fun lastPrice(type: String) = sorted.lastOrNull { it.fuelType == type && ConsumptionReport.pricePerL(it) != null }
            ?.let(ConsumptionReport::pricePerL)
        fun stats(type: String): FuelStats {
            val g = group(type, basis)
            val km = g.sumOf { it.km }
            val lit = g.sumOf { it.liters }
            val priced = g.filter { it.cost != null }
            val pricedKm = priced.sumOf { it.km }
            return FuelStats(
                tanks = g.size, km = km, liters = lit, kmPerL = if (lit > 0) km / lit else null,
                costPerKm = if (pricedKm > 0) priced.sumOf { it.cost!! } / pricedKm else null,
                acPct = weighted(g) { it.acPct }, idlePct = weighted(g) { it.idlePct }, avgKmh = weighted(g) { it.avgKmh },
                lastPricePerL = lastPrice(type), estimatedFrom = null,
            )
        }
        val fuels = TYPES.associateWith(::stats).toMutableMap()
        // Uma gasolina sem tanque medido usa o km/l da outra (as duas rendem perto uma da outra), marcada
        for ((a, b) in listOf(GASOLINE to GASOLINE_PREMIUM, GASOLINE_PREMIUM to GASOLINE)) {
            val s = fuels.getValue(a)
            val o = fuels.getValue(b)
            if (s.tanks == 0 && o.tanks > 0) fuels[a] = s.copy(kmPerL = o.kmPerL, estimatedFrom = b)
        }
        val eth = fuels.getValue(ETHANOL)
        val ratio = buildMap {
            for (g in listOf(GASOLINE, GASOLINE_PREMIUM)) {
                val k = fuels.getValue(g).kmPerL
                if (eth.kmPerL != null && k != null) put(g, eth.kmPerL / k)
            }
        }
        val acNote = listOf(GASOLINE, GASOLINE_PREMIUM)
            .map { fuels.getValue(it) }.zip(listOf(GASOLINE, GASOLINE_PREMIUM))
            .filter { (s, _) -> s.tanks > 0 && s.acPct != null }
            .maxByOrNull { (s, _) -> s.km }
            ?.let { (g, name) ->
                val e = eth.acPct ?: return@let null
                val diff = (e - g.acPct!!) * 100
                when {
                    eth.tanks == 0 -> null
                    diff >= AC_NOTE_POINTS -> AcNote(ETHANOL, name, diff)
                    -diff >= AC_NOTE_POINTS -> AcNote(name, ETHANOL, -diff)
                    else -> null
                }
            }
        return Comparison(
            basis = basis,
            fuels = fuels,
            ethanolRatio = ratio,
            acNote = acNote,
            excludedMix = tanks.count { it.type == MIX },
            excludedUse = if (basis == null) 0 else tanks.count { it.type != MIX && it.use != basis },
            tanks = tanks,
        )
    }

    private fun tank(s: FuelUpEntity, f: FuelUpEntity, between: List<FuelUpEntity>, km: Double, liters: Double, pct: Double, trips: List<TripUse>): Tank {
        val gasKinds = (listOf(s) + between).map { it.fuelType }.filter { it == GASOLINE || it == GASOLINE_PREMIUM }.toSet()
        val type = when {
            pct >= ETHANOL_MIN_PCT -> ETHANOL
            pct <= GASOLINE_MAX_PCT && gasKinds.size == 1 -> gasKinds.first()
            else -> MIX
        }
        val t = trips.filter { it.start >= s.timestamp && it.start < f.timestamp }
        val recKm = t.sumOf { it.km }
        val engineS = t.sumOf { it.engineS }
        val idleS = t.sumOf { it.idleS }
        val withAc = t.filter { it.acS != null }
        val acBase = withAc.sumOf { it.engineS }
        val withFast = t.filter { it.fastKm != null }
        val fastBase = withFast.sumOf { it.km }
        val fastPct = if (fastBase > 0) withFast.sumOf { it.fastKm!! } / fastBase else null
        val coverage = recKm / km
        val days = (f.timestamp - s.timestamp) / DAY_MS
        val (use, source) = when {
            coverage >= MIN_COVERAGE && fastPct != null -> (if (fastPct >= ROAD_FAST_SHARE) ROAD else CITY) to "trips"
            days > 0 && km / days >= ROAD_KM_PER_DAY -> ROAD to "kmPerDay"
            else -> null to null
        }
        val moving = engineS - idleS
        return Tank(
            from = s.timestamp, to = f.timestamp, km = km, liters = liters, cost = FuelLog.burnedCost(s, f, between), kmPerL = km / liters,
            type = type, ethanolPct = pct, use = use, useSource = source, coverage = coverage,
            idlePct = if (engineS > 0) idleS / engineS else null,
            acPct = if (acBase > 0) withAc.sumOf { it.acS!! } / acBase else null,
            fastPct = fastPct,
            avgKmh = if (moving > 0) recKm / (moving / 3600) else null,
        )
    }
}
