package com.universal.obddashboard.maintenance

import com.universal.obddashboard.telemetry.TripAccumulator
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.TimeZone

/** Vida do óleo pelo uso: regras iguais no app e no painel (assets/oil-life.json) e as contas. */
class OilLifeTest {

    private val rules: JsonObject = Json.parseToJsonElement(File("src/main/assets/oil-life.json").readText()).jsonObject
    private val utc = TimeZone.getTimeZone("UTC")
    private val day = 24 * 60 * 60 * 1000L

    @Test fun rulesMatchTheJsonThePanelUses() {
        fun d(k: String) = rules[k]!!.jsonPrimitive.double
        assertEquals(OilLife.ENGINE_ON_RPM, d("engineOnRpm"), 0.0)
        assertEquals(OilLife.IDLE_MAX_KMH, d("idleMaxKmh"), 0.0)
        assertEquals(OilLife.IDLE_KM_PER_HOUR, d("idleKmPerHour"), 0.0)
        assertEquals(OilLife.COLD_BELOW_C, d("coldBelowC"), 0.0)
        assertEquals(OilLife.HIGH_RPM, d("highRpm"), 0.0)
        assertEquals(OilLife.MAX_FACTOR, d("maxFactor"), 0.0)
        assertEquals(OilLife.MIN_KM_FOR_FACTOR, d("minKmForFactor"), 0.0)
        val bases = rules["bases"]!!.jsonObject
        assertEquals(OilLife.BASES.map { it.id }, bases.keys.toList())
        for (b in OilLife.BASES) {
            val j = bases[b.id]!!.jsonObject
            assertEquals(b.label, j["label"]!!.jsonPrimitive.content)
            assertEquals(b.km, j["km"]!!.jsonPrimitive.double, 0.0)
            assertEquals(b.months, j["months"]!!.jsonPrimitive.int)
        }
        assertEquals(OilLife.VISCOSITIES, rules["viscosities"]!!.jsonArray.map { it.jsonPrimitive.content })
        assertEquals(OilLife.API_GRADES, rules["apiGrades"]!!.jsonArray.map { it.jsonPrimitive.content })
    }

    @Test fun tripOilKmCountsIdleColdAndHighRpm() {
        // Sem dados do motor: km puros
        assertEquals(10.0, OilLife.tripOilKm(OilLife.Usage(10.0, 0.0, 0.0, 0.0, 0.0)), 1e-9)
        // Estrada quente: igual aos km
        assertEquals(30.0, OilLife.tripOilKm(OilLife.Usage(30.0, 1800.0, 0.0, 0.0, 0.0)), 1e-9)
        // 10 km + 6 min parado (5,3 km) com 1/4 do tempo frio: 15,3 × 1,25
        assertEquals(15.3 * 1.25, OilLife.tripOilKm(OilLife.Usage(10.0, 1440.0, 360.0, 360.0, 0.0)), 1e-9)
        // Tudo frio e em rotação alta: o fator para em 2
        assertEquals(4.0, OilLife.tripOilKm(OilLife.Usage(2.0, 300.0, 0.0, 300.0, 300.0)), 1e-9)
        // Só marcha lenta, 1 hora: 53 km de uso
        assertEquals(53.0, OilLife.tripOilKm(OilLife.Usage(0.0, 3600.0, 3600.0, 0.0, 0.0)), 1e-9)
    }

    @Test fun intervalIsTheSmallerOfTheManualAndTheOilBase() {
        assertEquals(5_000.0, OilLife.effectiveKm(15_000.0, "mineral")!!, 0.0)
        assertEquals(15_000.0, OilLife.effectiveKm(15_000.0, "sintetico")!!, 0.0)
        assertEquals(7_500.0, OilLife.effectiveKm(7_500.0, "semissintetico")!!, 0.0)
        assertEquals(15_000.0, OilLife.effectiveKm(15_000.0, null)!!, 0.0)
        assertEquals(10_000.0, OilLife.effectiveKm(null, "semissintetico")!!, 0.0)
        assertNull(OilLife.effectiveKm(null, "outra"))
        assertEquals(6, OilLife.effectiveMonths(12, "mineral"))
        assertEquals(12, OilLife.effectiveMonths(null, "sintetico"))
    }

    @Test fun specOkComparesViscosityAndApi() {
        assertTrue(OilLife.specOk("5W-30", "SL", "5W-30", "SN"))
        assertTrue(OilLife.specOk("5W-30", "SL", "5w30", null))
        assertFalse(OilLife.specOk("5W-30", "SL", "20W-50", "SL"))
        assertFalse(OilLife.specOk("5W-30", "SL", "5W-30", "SJ"))
        assertTrue(OilLife.specOk("5W-30, 10W-30", null, "10W-30", null))
        assertTrue(OilLife.specOk(null, null, "20W-50", "SG"))
        assertTrue(OilLife.specOk("5W-30", "SL", null, null))
    }

    @Test fun lifeSumsTripByTripAndEstimatesRealKm() {
        assertNull(OilLife.life(10_000.0, emptyList()))
        assertNull(OilLife.life(10_000.0, listOf(OilLife.Usage(100.0, 0.0, 0.0, 0.0, 0.0))))
        assertNull(OilLife.life(null, listOf(OilLife.Usage(100.0, 3600.0, 0.0, 0.0, 0.0))))
        // Duas viagens: uma fria (fator 2) e uma quente (fator 1); o fator é de cada uma
        val trips = listOf(OilLife.Usage(50.0, 3600.0, 0.0, 3600.0, 0.0), OilLife.Usage(50.0, 3600.0, 0.0, 0.0, 0.0))
        val l = OilLife.life(1_000.0, trips)!!
        assertEquals(150.0, l.usedKm, 1e-9)
        assertEquals(100.0, l.realKm, 1e-9)
        assertEquals(1.5, l.factor, 1e-9)
        assertEquals(85.0, l.lifePct, 1e-9)
        assertEquals(850.0 / 1.5, l.remainingKm, 1e-9)
        // Poucos km: fator 1 na estimativa (ainda não diz nada)
        assertEquals(1.0, OilLife.life(1_000.0, listOf(OilLife.Usage(10.0, 600.0, 0.0, 600.0, 0.0)))!!.factor, 0.0)
        // Passou do intervalo: vida 0 e km restantes negativos
        val over = OilLife.lifeOf(1_000.0, 800.0, 1_200.0)
        assertEquals(0.0, over.lifePct, 0.0)
        assertTrue(over.remainingKm < 0)
    }

    @Test fun statusIsTheWorstOfTheOdometerAndTheLife() {
        val now = 1_000 * day
        val lastAt = now - 100 * day
        // Uso severo: 4.000 km rodados valem 8.000 de uso; o hodômetro ainda diria "faltam 11.000"
        val severe = List(40) { OilLife.Usage(100.0, 3600.0, 0.0, 3600.0, 0.0) }
        val s = OilLife.status(15_000.0, 12, 100_000.0, lastAt, 104_000.0, now, null, null, severe,
            "semissintetico", "5W-30", "SN", "5W-30", "SL", utc)
        assertEquals(10_000.0, s.intervalKm!!, 0.0)
        assertEquals(8_000.0, s.life!!.usedKm, 1e-6)
        assertEquals(2.0, s.life!!.factor, 1e-9)
        assertEquals(1_000.0, s.status.remainingKm!!, 1e-6)   // (10.000 − 8.000) ÷ 2
        assertEquals(105_000.0, s.status.nextKm!!, 1e-6)
        // Faltam 1.000 km reais e o aviso é de 10 % do intervalo (1.000 km): perto de vencer, com o hodômetro folgado
        assertEquals(Maintenance.Level.SOON, s.status.level)
        assertTrue(s.specOk)
        // Mais 12 viagens severas: vencida pelo uso
        val s2 = OilLife.status(15_000.0, 12, 100_000.0, lastAt, 105_200.0, now, null, null, severe + severe.take(12),
            "semissintetico", "5W-30", "SN", "5W-30", "SL", utc)
        assertEquals(Maintenance.Level.DUE, s2.status.level)
        // O mecânico anotou a próxima troca antes: vale a dele
        val s3 = OilLife.status(15_000.0, 12, 100_000.0, lastAt, 104_000.0, now, 104_100.0, null, severe,
            null, null, null, null, null, utc)
        assertEquals(100.0, s3.status.remainingKm!!, 1e-6)
        assertEquals(Maintenance.Level.SOON, s3.status.level)
        // Sem viagens com o motor: só o hodômetro, com o intervalo da base
        val s4 = OilLife.status(15_000.0, 12, 100_000.0, lastAt, 104_000.0, now, null, null, emptyList(),
            "mineral", "20W-50", "SJ", "5W-30", "SL", utc)
        assertNull(s4.life)
        assertEquals(5_000.0, s4.intervalKm!!, 0.0)
        assertEquals(1_000.0, s4.status.remainingKm!!, 1e-6)
        assertFalse(s4.specOk)
        // Pela data: a base mineral vence em 6 meses
        assertNotNull(s4.status.remainingDays)
        assertTrue(s4.status.remainingDays!! < 100)
    }

    @Test fun tripAccumulatorCountsEngineUsage() {
        val acc = TripAccumulator(1, 0, "p")
        acc.onTick(1_000, 2.0, obdSpeed = 0.0, gpsSpeed = null, rpm = 850.0, coolant = 40.0, volts = null, fuelLph = null)
        acc.onTick(3_000, 2.0, obdSpeed = 50.0, gpsSpeed = null, rpm = 4_200.0, coolant = 90.0, volts = null, fuelLph = null)
        acc.onTick(5_000, 2.0, obdSpeed = 0.0, gpsSpeed = null, rpm = 0.0, coolant = 90.0, volts = null, fuelLph = null)   // desligado
        acc.onTick(65_000, 60.0, obdSpeed = 0.0, gpsSpeed = null, rpm = 850.0, coolant = 90.0, volts = null, fuelLph = null)   // salto
        val e = acc.toEntity()
        assertEquals(4.0, e.engineS, 0.0)
        assertEquals(2.0, e.idleS, 0.0)
        assertEquals(2.0, e.coldS, 0.0)
        assertEquals(2.0, e.highRpmS, 0.0)
        val again = TripAccumulator(1, 0, "p").apply { restore(e) }
        assertEquals(4.0, again.toEntity().engineS, 0.0)
    }
}
