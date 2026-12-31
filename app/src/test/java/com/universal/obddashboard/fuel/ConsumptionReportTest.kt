package com.universal.obddashboard.fuel

import com.universal.obddashboard.db.FuelUpEntity
import com.universal.obddashboard.fuel.ConsumptionReport.TripLite
import com.universal.obddashboard.fuel.FuelCalibration.Fuel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDateTime
import java.time.ZoneId

class ConsumptionReportTest {

    private val zone = ZoneId.of("America/Sao_Paulo")
    private fun at(d: Int, m: Int = 3, h: Int = 12) = LocalDateTime.of(2026, m, d, h, 0).atZone(zone).toInstant().toEpochMilli()
    private var nextId = 1L
    private fun fu(ts: Long, odo: Double?, liters: Double, total: Double?, type: String, full: Boolean = true) =
        FuelUpEntity(id = nextId++, timestamp = ts, profileId = "p", odometerKm = odo, liters = liters, totalPrice = total,
            fuelType = type, fullTank = full)

    /** Dois tanques de gasolina fechados (10 e 9,5 km/l) e um de etanol em andamento. Valores genéricos. */
    private val ups = listOf(
        fu(at(1), 1000.0, 40.0, 260.0, FuelLog.GASOLINE),
        fu(at(10), 1400.0, 40.0, 260.0, FuelLog.GASOLINE),
        fu(at(20), 1780.0, 40.0, 166.0, FuelLog.ETHANOL),
    )
    private val trips = listOf(
        TripLite(1, at(2), at(2) + 1_800_000, 30.0, 3.0),
        TripLite(2, at(21), at(21) + 3_600_000, 60.0, 8.0),
        TripLite(3, at(22), at(22) + 3_600_000, 60.0, 8.5),
        TripLite(4, at(1, 4), at(1, 4) + 1_200_000, 20.0, 3.0),
    )

    private fun report(odo: Double? = 1943.0, liters: Double = 22.6, now: Long = at(3, 4), trips: List<TripLite> = this.trips) =
        ConsumptionReport.build(ups, trips, odo, liters, 48.0, now, zone)

    /** Viagens cobrindo os 163 km do hodômetro (sem trecho sem captura). */
    private val fullTrips = trips.map { if (it.id == 4L) it.copy(km = 43.0) else it }

    @Test fun currentTankUsesOdometerAndEstimatedLiters() {
        val c = report().current!!
        assertEquals(Fuel.ETHANOL, c.fuel)
        assertEquals(163.0, c.km, 1e-9)
        assertEquals("odometer", c.kmSource)
        // 23 km do hodômetro sem captura ganham os litros da média gravada (140 km com 22,6 L)
        assertEquals(23.0, c.uncoveredKm, 1e-9)
        val liters = 22.6 + 23.0 / (140.0 / 22.6)
        assertEquals(liters, c.litersEst, 1e-9)
        assertEquals(163.0 / liters, c.kmPerL!!, 1e-9)
        assertEquals(4.15 * liters, c.costEst!!, 1e-9)
        assertEquals(163.0 / liters * 48, c.fullTankKm!!, 1e-9)
        // Gasolina: 780 km com 80 L = 9,75 km/l
        assertEquals(9.75, c.otherKmPerL!!, 1e-9)
        assertEquals(163.0 / liters / 9.75, c.ratioToOther!!, 1e-9)
    }

    @Test fun smallGapBetweenOdometerAndTripsIsNotUncovered() {
        val c = report(odo = 1923.0).current!!
        assertEquals(143.0, c.km, 1e-9)
        assertEquals(0.0, c.uncoveredKm, 1e-9)
        assertEquals(22.6, c.litersEst, 1e-9)
    }

    @Test fun withoutOdometerTheTripsSinceTheFuelUpCount() {
        val c = report(odo = null).current!!
        assertEquals("trips", c.kmSource)
        assertEquals(140.0, c.km, 1e-9)
    }

    @Test fun ethanolWithoutClosedTankIsEstimatedFromTheCurrentOne() {
        val r = report(trips = fullTrips)
        assertEquals(2, r.gasoline.tanks)
        assertFalse(r.gasoline.estimated)
        assertEquals(6.5, r.gasoline.lastPricePerL!!, 1e-9)
        assertTrue(r.ethanol.estimated)
        assertEquals(163.0 / 22.6, r.ethanol.kmPerL!!, 1e-9)
        assertTrue(r.ratioEstimated)
        val ratio = 163.0 / 22.6 / 9.75
        assertEquals(ratio, r.ratio!!, 1e-9)
        assertEquals(6.5 * ratio, r.ethanolMaxPrice!!, 1e-9)
        // Etanol a 4,15/(7,21 km/l) = 0,575/km contra 6,5/9,75 = 0,667/km
        assertEquals("ethanol", r.cheaper)
        assertEquals(1 - (4.15 / (163.0 / 22.6)) / (6.5 / 9.75), r.savingPct!!, 1e-9)
    }

    @Test fun shortCurrentTankDoesNotCompare() {
        val r = report(odo = 1810.0, liters = 4.0)
        assertNull(r.current!!.ratioToOther)
        assertNull(r.ethanol.kmPerL)
        assertNull(r.ratio)
        assertNull(r.cheaper)
    }

    @Test fun usageByPeriod() {
        val r = report()
        assertEquals(1, r.week.trips)
        assertEquals(20.0, r.week.km, 1e-9)
        assertEquals(1, r.month.trips)
        assertEquals(4, r.total.trips)
        assertEquals(170.0, r.total.km, 1e-9)
        assertEquals((1800 + 3600 + 3600 + 1200).toDouble(), r.total.drivingS, 1e-9)
        assertEquals(686.0, r.total.spent, 1e-9)
        assertEquals(0.0, r.month.spent, 1e-9)
        // Últimos 30 dias (desde 04/03): 60 + 60 + 20 km
        assertEquals(140.0 / 30, r.kmPerDay30!!, 1e-9)
    }

    @Test fun chartHasOnePointPerClosedTank() {
        val r = report()
        assertEquals(2, r.chart.size)
        assertEquals(10.0, r.chart[0].kmPerL, 1e-9)
        assertEquals(380.0 / 40, r.chart[1].kmPerL, 1e-9)
        assertTrue(r.chart.all { it.fuel == Fuel.GASOLINE })
    }

    @Test fun noFuelUpsStillGivesUsage() {
        val r = ConsumptionReport.build(emptyList(), trips, null, 0.0, 48.0, at(3, 4), zone)
        assertNull(r.current)
        assertNull(r.ratio)
        assertEquals(4, r.total.trips)
    }
}
