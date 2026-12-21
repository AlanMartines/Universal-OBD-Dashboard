package com.universal.obddashboard.fuel

import com.universal.obddashboard.db.FuelUpEntity
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Comparativo de combustíveis: os mesmos casos do painel (server/api/test/comparativo.test.js). */
class FuelComparisonTest {

    private val cases: JsonObject = Json.parseToJsonElement(File("src/test/resources/comparativo-combustiveis.json").readText()).jsonObject

    private fun JsonElement.d(): Double? = (this as? JsonPrimitive)?.doubleOrNull

    private val fuelUps = cases.getValue("fuelUps").jsonArray.map { it.jsonObject }.map { o ->
        FuelUpEntity(
            id = o.getValue("id").jsonPrimitive.long, timestamp = o.getValue("ts").jsonPrimitive.long, profileId = "p",
            odometerKm = o["odometerKm"]?.d(), liters = o.getValue("liters").jsonPrimitive.double,
            totalPrice = o["totalPrice"]?.d(), pricePerLiter = o["pricePerLiter"]?.d(),
            fuelType = o.getValue("fuelType").jsonPrimitive.content, ethanolPct = o["ethanolPct"]?.d(),
            fullTank = o.getValue("fullTank").jsonPrimitive.boolean,
        )
    }
    private val trips = cases.getValue("trips").jsonArray.map { it.jsonObject }.map { o ->
        FuelComparison.TripUse(
            o.getValue("start").jsonPrimitive.long, o.getValue("km").jsonPrimitive.double, o.getValue("engineS").jsonPrimitive.double,
            o.getValue("idleS").jsonPrimitive.double, o["acS"]?.d(), o["fastKm"]?.d(),
        )
    }
    private val c = FuelComparison.build(fuelUps, trips, cases.getValue("capacityL").jsonPrimitive.double)
    private val expected = cases.getValue("expected").jsonObject

    private fun check(path: String, expected: JsonElement?, actual: Any?) {
        when {
            expected == null || expected is JsonNull -> assertNull(path, actual)
            expected is JsonPrimitive && expected.booleanOrNull != null && !expected.isString -> assertEquals(path, expected.boolean, actual)
            expected is JsonPrimitive && !expected.isString -> assertEquals(path, expected.double, (actual as Number).toDouble(), 1e-5)
            else -> assertEquals(path, expected.jsonPrimitive.content, actual)
        }
    }

    @Test
    fun sameAsThePanelCases() {
        check("basis", expected["basis"], c.basis)
        check("excludedMix", expected["excludedMix"], c.excludedMix)
        check("excludedUse", expected["excludedUse"], c.excludedUse)
        val ac = expected.getValue("acNote").jsonObject
        check("acNote.fuel", ac["fuel"], c.acNote?.fuel)
        check("acNote.other", ac["other"], c.acNote?.other)
        check("acNote.points", ac["points"], c.acNote?.points)
        val ratio = expected.getValue("ethanolRatio").jsonObject
        assertEquals(ratio.keys, c.ethanolRatio.keys)
        ratio.forEach { (k, v) -> check("ratio.$k", v, c.ethanolRatio[k]) }
        expected.getValue("fuels").jsonObject.forEach { (type, e) ->
            val s = c.fuels.getValue(type)
            val o = e.jsonObject
            check("$type.tanks", o["tanks"], s.tanks)
            check("$type.km", o["km"], s.km)
            check("$type.liters", o["liters"], s.liters)
            check("$type.kmPerL", o["kmPerL"], s.kmPerL)
            check("$type.costPerKm", o["costPerKm"], s.costPerKm)
            check("$type.acPct", o["acPct"], s.acPct)
            check("$type.idlePct", o["idlePct"], s.idlePct)
            check("$type.avgKmh", o["avgKmh"], s.avgKmh)
            check("$type.lastPricePerL", o["lastPricePerL"], s.lastPricePerL)
            check("$type.estimatedFrom", o["estimatedFrom"], s.estimatedFrom)
        }
        val tanks = expected.getValue("tanks").jsonArray
        assertEquals(tanks.size, c.tanks.size)
        tanks.forEachIndexed { i, e ->
            val t = c.tanks[i]
            val o = e.jsonObject
            check("t$i.from", o["from"], t.from)
            check("t$i.to", o["to"], t.to)
            check("t$i.km", o["km"], t.km)
            check("t$i.liters", o["liters"], t.liters)
            check("t$i.cost", o["cost"], t.cost)
            check("t$i.kmPerL", o["kmPerL"], t.kmPerL)
            check("t$i.type", o["type"], t.type)
            check("t$i.ethanolPct", o["ethanolPct"], t.ethanolPct)
            check("t$i.use", o["use"], t.use)
            check("t$i.useSource", o["useSource"], t.useSource)
            check("t$i.coverage", o["coverage"], t.coverage)
            check("t$i.idlePct", o["idlePct"], t.idlePct)
            check("t$i.acPct", o["acPct"], t.acPct)
            check("t$i.fastPct", o["fastPct"], t.fastPct)
            check("t$i.avgKmh", o["avgKmh"], t.avgKmh)
        }
    }

    @Test
    fun citySideBySideAndTheBurnedFuelPrice() {
        assertEquals(FuelComparison.CITY, c.basis)
        assertEquals(780.0 / 80, c.fuels.getValue(FuelComparison.GASOLINE_PREMIUM).kmPerL!!, 1e-9)
        assertEquals(590.0 / 82, c.fuels.getValue(FuelComparison.ETHANOL).kmPerL!!, 1e-9)
        assertEquals(FuelComparison.GASOLINE_PREMIUM, c.fuels.getValue(FuelComparison.GASOLINE).estimatedFrom)
        // Tanque de aditivada fechado com etanol: os 40 L valem pelo preço da aditivada (6,20)
        assertEquals(248.0, c.tanks[3].cost!!, 1e-9)
        assertTrue(c.acNote!!.points >= FuelComparison.AC_NOTE_POINTS)
    }

    @Test
    fun burnedCostRules() {
        val start = FuelUpEntity(timestamp = 0, profileId = "p", liters = 40.0, totalPrice = 248.0, pricePerLiter = 6.2, fuelType = "gasoline_premium")
        val end = FuelUpEntity(timestamp = 1, profileId = "p", liters = 40.0, totalPrice = 160.0, pricePerLiter = 4.0, fuelType = "ethanol")
        assertEquals(248.0, FuelLog.burnedCost(start, end, emptyList())!!, 1e-9)
        assertEquals(160.0, FuelLog.burnedCost(start, end.copy(fuelType = "gasoline_premium"), emptyList())!!, 1e-9)
        assertEquals(298.0, FuelLog.burnedCost(start, end, listOf(end.copy(totalPrice = 50.0)))!!, 1e-9)
        assertNull(FuelLog.burnedCost(start, end, listOf(end.copy(totalPrice = null))))
        assertNull(FuelLog.burnedCost(start.copy(totalPrice = null, pricePerLiter = null), end, emptyList()))
    }

    @Test
    fun useOfAnOldTripFromItsSamples() {
        fun u(t: Long, rpm: Double?, speed: Double?, ac: Double?) =
            com.universal.obddashboard.db.UseSample(t, rpm, speed, ac?.let { """{"x":1,"can_ac":$it}""" })
        val (ac, fast) = FuelComparison.useFromSamples(
            listOf(
                u(0, 800.0, 0.0, 1.0),        // 2 s parado com o ar
                u(2_000, 2500.0, 72.0, 1.0),  // 2 s a 72 km/h com o ar
                u(4_000, 2500.0, 72.0, 0.0),  // até a próxima passa de 30 s: não conta
                u(60_000, 0.0, 0.0, 1.0),     // motor desligado: não conta
                u(62_000, 900.0, 10.0, null),
            ),
        )
        assertEquals(4.0, ac!!, 1e-9)
        assertEquals(72.0 * 2 / 3600, fast!!, 1e-9)
        val (noAc, noFast) = FuelComparison.useFromSamples(listOf(u(0, 800.0, null, null), u(1_000, 800.0, null, null)))
        assertNull(noAc)
        assertNull(noFast)
    }
}
