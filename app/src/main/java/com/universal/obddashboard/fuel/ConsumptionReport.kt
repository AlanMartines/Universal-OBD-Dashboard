package com.universal.obddashboard.fuel

import com.universal.obddashboard.db.FuelUpEntity
import com.universal.obddashboard.fuel.FuelCalibration.Fuel
import java.time.Instant
import java.time.ZoneId

/**
 * Tela Resumo (app e painel web, com os mesmos nomes): tanque atual, gasolina × etanol e uso do carro.
 * Sem Android; o painel web repete as mesmas contas em `server/web/src/modules/devices/resumo.js`.
 *
 * - Tanque atual: desde o último abastecimento. Os km saem do hodômetro (o do painel do carro ou o Total do app)
 *   menos o anotado no abastecimento; sem os dois, das viagens gravadas. Os litros são a estimativa do app.
 * - Gasolina × etanol: km/l e R$/km medidos entre tanques cheios, por combustível do tanque (50 % ou mais de etanol
 *   da bomba conta como etanol). Sem tanque fechado de um dos dois, o tanque atual entra como estimativa.
 * - Uso: últimos 7 dias, mês corrente e tudo, pelas viagens (as apagadas também, pelo resumo guardado).
 */
object ConsumptionReport {

    /** Tanque atual só vira comparação com esta distância (antes disso a média ainda pula muito). */
    const val MIN_CURRENT_KM = 50.0
    private const val DAY_MS = 24 * 60 * 60 * 1000L

    data class TripLite(val id: Long, val start: Long, val end: Long?, val km: Double, val liters: Double)

    data class FuelStats(
        /** Tanques fechados (entre dois tanques cheios). */
        val tanks: Int,
        val km: Double,
        val liters: Double,
        val kmPerL: Double?,
        val costPerKm: Double?,
        /** Preço por litro do último abastecimento deste combustível. */
        val lastPricePerL: Double?,
        /** km/l só do tanque atual (sem tanque fechado deste combustível). */
        val estimated: Boolean,
    )

    data class CurrentTank(
        val since: Long,
        val fuel: Fuel,
        val fuelType: String,
        val pricePerL: Double?,
        val km: Double,
        /** "odometer" ou "trips". */
        val kmSource: String,
        val litersEst: Double,
        val kmPerL: Double?,
        val costEst: Double?,
        /** Quantos km um tanque inteiro deste combustível daria nesta média. */
        val fullTankKm: Double?,
        /** km/l do outro combustível (tanques fechados) e quanto este rende em relação a ele. */
        val otherKmPerL: Double?,
        val ratioToOther: Double?,
        /** km do hodômetro rodados sem captura: os litros deles vêm da média do que foi gravado. */
        val uncoveredKm: Double = 0.0,
    )

    data class Usage(val km: Double, val trips: Int, val drivingS: Double, val litersEst: Double, val spent: Double)

    data class ChartPoint(val from: Long, val to: Long, val kmPerL: Double, val fuel: Fuel)

    data class Report(
        val current: CurrentTank?,
        val gasoline: FuelStats,
        val ethanol: FuelStats,
        /** km/l do etanol ÷ km/l da gasolina neste carro. */
        val ratio: Double?,
        val ratioEstimated: Boolean,
        /** Até este preço do etanol por litro ele compensa, pelo último preço da gasolina. */
        val ethanolMaxPrice: Double?,
        /** "ethanol" ou "gasoline": quem sai mais barato por km com os últimos preços. */
        val cheaper: String?,
        /** Quanto o mais barato economiza por km, em fração do outro. */
        val savingPct: Double?,
        val week: Usage,
        val month: Usage,
        val total: Usage,
        val kmPerDay30: Double?,
        val chart: List<ChartPoint>,
    )

    /** Combustível do que foi colocado (gasolina comum ou aditivada = gasolina; mistura pela % informada). */
    fun fuelOfFuelUp(f: FuelUpEntity): Fuel? = when (f.fuelType) {
        FuelLog.GASOLINE, FuelLog.GASOLINE_PREMIUM -> Fuel.GASOLINE
        FuelLog.ETHANOL -> Fuel.ETHANOL
        else -> f.ethanolPct?.let { FuelCalibration.fuelOf(it) }
    }

    fun pricePerL(f: FuelUpEntity): Double? =
        f.pricePerLiter ?: f.totalPrice?.takeIf { f.liters > 0 }?.div(f.liters)

    /**
     * @param fuelUps abastecimentos do veículo
     * @param trips viagens gravadas e apagadas (resumo guardado), sem repetir id
     * @param odometerNowKm hodômetro de agora (painel do carro ou Total do app), se houver
     * @param litersSinceFuelUp litros estimados pelo app desde o último abastecimento
     */
    fun build(
        fuelUps: List<FuelUpEntity>,
        trips: List<TripLite>,
        odometerNowKm: Double?,
        litersSinceFuelUp: Double,
        capacityL: Double,
        now: Long,
        zone: ZoneId = ZoneId.systemDefault(),
    ): Report {
        val sorted = fuelUps.sortedBy { it.timestamp }
        val tankPct = FuelLog.tankEthanolAfterEach(sorted, capacityL)
        val intervals = FuelLog.intervals(sorted)
        val chart = intervals.map { ChartPoint(it.from.timestamp, it.to.timestamp, it.kmPerL, FuelCalibration.fuelOf(tankPct[it.from.id] ?: 0.0)) }

        fun lastPrice(fuel: Fuel) = sorted.lastOrNull { fuelOfFuelUp(it) == fuel && pricePerL(it) != null }?.let(::pricePerL)
        fun closed(fuel: Fuel): FuelStats {
            val iv = intervals.filterIndexed { i, _ -> chart[i].fuel == fuel }
            val km = iv.sumOf { it.distanceKm }
            val lit = iv.sumOf { it.liters }
            val priced = iv.filter { it.cost != null }
            return FuelStats(
                tanks = iv.size, km = km, liters = lit,
                kmPerL = if (lit > 0) km / lit else null,
                costPerKm = if (priced.isNotEmpty()) priced.sumOf { it.cost!! } / priced.sumOf { it.distanceKm } else null,
                lastPricePerL = lastPrice(fuel), estimated = false,
            )
        }
        var gas = closed(Fuel.GASOLINE)
        var eth = closed(Fuel.ETHANOL)

        // Tanque atual
        val last = sorted.lastOrNull()
        val current = last?.let { f ->
            val fuel = FuelCalibration.fuelOf(tankPct[f.id] ?: 0.0)
            val odoKm = if (odometerNowKm != null && f.odometerKm != null && odometerNowKm > f.odometerKm) odometerNowKm - f.odometerKm else null
            val tripKm = trips.filter { it.start >= f.timestamp }.sumOf { it.km }
            val km = odoKm ?: tripKm
            // Km do hodômetro rodados sem captura não têm litros: ganham os da média do que foi gravado (como o
            // computador de bordo, TripComputer.sinceFuelUpByOdometer); só passa de 5 km e de 5 % (o hodômetro lê
            // ~2 % abaixo do GPS). Antes, a média do tanque subia com esses km "de graça".
            val gapKm = if (odoKm != null && tripKm > 0) odoKm - tripKm else 0.0
            val uncovered = if (gapKm >= 5 && gapKm >= odoKm!! * 0.05 && litersSinceFuelUp > 0.2) gapKm else 0.0
            val liters = if (uncovered > 0) litersSinceFuelUp + uncovered / (tripKm / litersSinceFuelUp) else litersSinceFuelUp
            val kml = if (km >= 1 && liters > 0.2) km / liters else null
            val price = pricePerL(f)
            val other = (if (fuel == Fuel.ETHANOL) gas else eth).kmPerL
            CurrentTank(
                since = f.timestamp, fuel = fuel, fuelType = f.fuelType, pricePerL = price,
                km = km, kmSource = if (odoKm != null) "odometer" else "trips",
                litersEst = liters, kmPerL = kml, costEst = price?.times(liters),
                fullTankKm = kml?.times(capacityL), otherKmPerL = other,
                ratioToOther = if (kml != null && other != null && km >= MIN_CURRENT_KM) kml / other else null,
                uncoveredKm = uncovered,
            )
        }
        // Sem tanque fechado deste combustível: o tanque atual vale como estimativa
        if (current?.kmPerL != null && current.km >= MIN_CURRENT_KM) {
            fun est(s: FuelStats) = if (s.kmPerL != null) s else s.copy(
                km = current.km, liters = current.litersEst, kmPerL = current.kmPerL,
                costPerKm = current.pricePerL?.div(current.kmPerL), estimated = true,
            )
            if (current.fuel == Fuel.GASOLINE) gas = est(gas) else eth = est(eth)
        }

        val ratio = if (gas.kmPerL != null && eth.kmPerL != null) eth.kmPerL!! / gas.kmPerL!! else null
        val gp = gas.lastPricePerL
        val ep = eth.lastPricePerL
        val gCost = if (gp != null && gas.kmPerL != null) gp / gas.kmPerL!! else null
        val eCost = if (ep != null && eth.kmPerL != null) ep / eth.kmPerL!! else null
        val cheaper = if (gCost != null && eCost != null) (if (eCost < gCost) "ethanol" else "gasoline") else null
        val saving = if (gCost != null && eCost != null) 1 - minOf(gCost, eCost) / maxOf(gCost, eCost) else null

        // Uso
        val monthStart = Instant.ofEpochMilli(now).atZone(zone).toLocalDate().withDayOfMonth(1).atStartOfDay(zone).toInstant().toEpochMilli()
        fun usage(from: Long): Usage {
            val t = trips.filter { it.start >= from }
            return Usage(
                km = t.sumOf { it.km }, trips = t.size,
                drivingS = t.sumOf { tr -> tr.end?.let { e -> ((e - tr.start) / 1000.0).coerceAtLeast(0.0) } ?: 0.0 },
                litersEst = t.sumOf { it.liters },
                spent = sorted.filter { it.timestamp >= from }.sumOf { it.totalPrice ?: 0.0 },
            )
        }
        val first = trips.minOfOrNull { it.start }
        val km30 = trips.filter { it.start >= now - 30 * DAY_MS }.sumOf { it.km }
        // Média por dia: nos últimos 30 dias, ou desde a primeira viagem se faz menos tempo
        val days30 = first?.let { ((now - maxOf(it, now - 30 * DAY_MS)) / DAY_MS.toDouble()).coerceAtLeast(1.0) }

        return Report(
            current = current, gasoline = gas, ethanol = eth,
            ratio = ratio, ratioEstimated = gas.estimated || eth.estimated,
            ethanolMaxPrice = if (ratio != null && gp != null) gp * ratio else null,
            cheaper = cheaper, savingPct = saving,
            week = usage(now - 7 * DAY_MS), month = usage(monthStart), total = usage(Long.MIN_VALUE),
            kmPerDay30 = days30?.let { km30 / it },
            chart = chart,
        )
    }
}
