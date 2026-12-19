package com.universal.obddashboard.telemetry

import com.universal.obddashboard.db.FuelUpEntity
import com.universal.obddashboard.obd.FuelSettings
import com.universal.obddashboard.obd.FuelType
import com.universal.obddashboard.obd.IdleRpmSettings
import com.universal.obddashboard.obd.ProfileParser
import com.universal.obddashboard.obd.ReferenceConsumption
import com.universal.obddashboard.telemetry.HealthHistory.Level
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** 18ª busca: partida pela linha do ESP32, marcha lenta, reaprendizado depois de abastecer e o teor de etanol da gasolina. */
class RefuelAndCrankTest {

    private var t = 0L

    private fun HealthMonitor.idle(s: Double, rpm: Double, stft: Double? = null, relearning: Boolean? = null, crankS: Double? = null) {
        var left = s
        while (left > 0) {
            t += 250
            left -= 0.25
            update(
                HealthMonitor.Input(
                    t, 0.25, rpm, 0.0, 90.0, 31.0, 4.0, 95.0, 14.1, false, false, null, null, null, null,
                    stftPct = stft, fuelRelearning = relearning, crankS = crankS,
                ),
            )
        }
    }

    // ---------------- Partida (BatteryWatch)

    @Test
    fun failedAttemptsAddUpUntilTheEngineCatches() {
        val b = BatteryWatch()
        b.onCrank(10.4, 9.1, 1.2, -1.0)   // não pegou
        b.onCrank(10.4, 9.1, 1.2, -1.0)   // mesma linha repetida pelo firmware: não conta de novo
        b.onCrank(10.1, 8.9, 0.9, 1.6)    // pegou
        assertEquals(2, b.crankAttempts)
        assertEquals(2.1, b.crankS!!, 1e-9)
        assertEquals(10.1, b.crankV!!, 1e-9)     // a menor das tentativas
        assertEquals(8.9, b.crankPeakV!!, 1e-9)
        assertEquals(1.6, b.crankRecoverS!!, 1e-9)
        // O motor parou e pegou de novo: outra partida
        b.onCrank(10.6, 9.4, 0.7, 1.2)
        assertEquals(1, b.crankAttempts)
        assertEquals(0.7, b.crankS!!, 1e-9)
        assertEquals(10.6, b.crankV!!, 1e-9)
    }

    @Test
    fun crankLineWinsOverTheLowestSinceBoot() {
        val b = BatteryWatch()
        b.onCrank(10.2, 8.8, 0.8, 1.5)
        // O "menor" da linha da bateria (desde que ligou) pode ser outro: vale a linha da partida
        b.update(12.4, 12.5, 9.9, 12.4, engineOn = true)
        assertEquals(10.2, b.crankV!!, 1e-9)
    }

    @Test
    fun restReadInTheMiddleOfTheCrankIsNotRest() {
        val b = BatteryWatch()
        // O ESP32 acordou na partida: 8,77 V de "repouso" e de "menor", sem linha "# partida"
        b.update(8.8, 8.77, 8.77, null, engineOn = false, crankLines = null)
        assertNull(b.restForHealth)
        b.update(14.0, 8.77, 8.77, 14.1, engineOn = true, crankLines = true)
        assertNull(b.restV)
        assertNull(b.restForHealth)
        assertNull("menor de meia partida", b.crankV)
    }

    @Test
    fun chargingVoltageIsNotRestAndKeepsTheOneBefore() {
        val b = BatteryWatch()
        b.update(12.5, 12.43, 12.40, null, engineOn = false, crankLines = true)
        b.onCrank(9.19, 8.9, 0.8, 3.2)
        b.update(14.1, 12.43, 9.19, 14.1, engineOn = true, crankLines = true)
        // O ESP32 reiniciou com o motor ligado
        b.update(14.1, 14.09, 14.0, 14.1, engineOn = true, crankLines = true)
        assertEquals(12.43, b.restV!!, 1e-9)
        assertEquals(12.43, b.restForHealth!!, 1e-9)
        assertEquals(9.19, b.crankV!!, 1e-9)
        val started = BatteryWatch()
        started.update(13.7, 13.73, 12.84, 13.8, engineOn = true, crankLines = true)
        assertNull(started.restV)
        assertNull(started.crankV)
    }

    @Test
    fun weakBatteryIsStillReportedWhenTheCrankIsComplete() {
        val b = BatteryWatch()
        b.update(11.7, 11.6, 11.6, null, engineOn = false, crankLines = true)
        assertEquals("na tela, antes da partida", 11.6, b.restV!!, 1e-9)
        assertNull("no pré-diagnóstico, só depois de confirmar", b.restForHealth)
        b.onCrank(8.4, 7.6, 2.2, 4.0)
        b.update(14.0, 11.6, 8.4, 14.0, engineOn = true, crankLines = true)
        assertEquals(11.6, b.restForHealth!!, 1e-9)
        assertEquals(8.4, b.crankV!!, 1e-9)
        // Outro início do ESP32, no meio de uma partida: a linha do início anterior não confirma o repouso novo
        b.update(9.0, 9.0, 9.0, null, engineOn = true, crankLines = true)
        assertNull(b.restForHealth)
    }

    @Test
    fun stateOfChargeFromRestVoltage() {
        assertEquals(100.0, BatteryWatch.socPct(12.70)!!, 1e-9)
        assertEquals(50.0, BatteryWatch.socPct(12.24)!!, 1e-9)
        assertEquals(62.5, BatteryWatch.socPct(12.345)!!, 1e-6)
        assertEquals(0.0, BatteryWatch.socPct(11.7)!!, 1e-9)
        assertNull(BatteryWatch.socPct(14.2))   // carregando: não é repouso
        assertNull(BatteryWatch.socPct(null))
    }

    // ---------------- Pré-diagnóstico

    @Test
    fun longCrankIsFlaggedAndComparedWithTheCar() {
        val m = HealthMonitor()
        m.idle(1.0, 850.0, crankS = 4.2)
        val o = m.observations().getValue(HealthMonitor.CRANK_S)
        assertEquals(4.2, o.value, 1e-9)
        assertTrue(o.flagged)
        assertFalse(o.severe)
        assertTrue(HealthMonitor.CRANK_S in HealthHistory.GROUPS.first { it.first == HealthHistory.ELECTRIC }.second)
        // Normal do carro em 1 s; 2,2 s três vezes: atenção, mesmo abaixo do limite fixo de 3 s
        val h = HealthHistory()
        fun trip(id: Long, s: Double) = h.record(id, id, mapOf(HealthMonitor.CRANK_S to HealthMonitor.Observation(s, s > HealthMonitor.CRANK_LONG_S)))
        (1L..5L).forEach { trip(it, 1.0) }
        assertEquals(Level.OK, h.check(HealthMonitor.CRANK_S).level)
        trip(6, 2.2); trip(7, 2.2); trip(8, 2.3)
        assertEquals(Level.WATCH, h.check(HealthMonitor.CRANK_S).level)
    }

    @Test
    fun crankVoltageBelowTheCarsNormal() {
        val h = HealthHistory()
        fun trip(id: Long, v: Double) = h.record(id, id, mapOf(HealthMonitor.CRANK_V to HealthMonitor.Observation(v, v < HealthMonitor.CRANK_LOW_V)))
        (1L..5L).forEach { trip(it, 10.6) }
        assertEquals(Level.OK, h.check(HealthMonitor.CRANK_V).level)
        // 0,6 V abaixo do normal, ainda acima de 9,6 V: a bateria perdendo força
        trip(6, 10.0); trip(7, 10.0); trip(8, 9.95)
        assertEquals(Level.WATCH, h.check(HealthMonitor.CRANK_V).level)
    }

    @Test
    fun idleLevelAgainstTheManual() {
        val target = IdleRpmSettings(800.0, 50.0)
        val ok = HealthMonitor(idleTarget = target)
        ok.idle(150.0, 820.0)
        assertFalse(ok.observations().getValue(HealthMonitor.IDLE_LEVEL).flagged)
        assertEquals(820.0, ok.observations().getValue(HealthMonitor.IDLE_LEVEL).value, 1e-9)
        val low = HealthMonitor(idleTarget = target)
        low.idle(150.0, 640.0)   // 160 abaixo: borboleta suja ou ar falso
        assertTrue(low.observations().getValue(HealthMonitor.IDLE_LEVEL).flagged)
        // Sem o alvo no perfil, só mede (o estado vem do normal do carro)
        val free = HealthMonitor()
        free.idle(150.0, 640.0)
        assertFalse(free.observations().getValue(HealthMonitor.IDLE_LEVEL).flagged)
    }

    @Test
    fun mixtureWaitsForTheRelearnNotForTheClock() {
        val m = HealthMonitor()
        m.idle(300.0, 850.0, stft = 15.0, relearning = true)
        assertNull(m.observations()[HealthMonitor.STFT_IDLE])
        m.idle(60.0, 850.0, stft = 2.0, relearning = false)
        assertEquals(2.0, m.observations().getValue(HealthMonitor.STFT_IDLE).value, 1e-9)
    }

    // ---------------- Reaprendizado depois de abastecer

    private fun fuelUp(liters: Double) = FuelUpEntity(timestamp = 1000, profileId = "p", liters = liters, fuelType = "gasoline")

    @Test
    fun relearnEndsAt38KmOr12Liters() {
        val r = RefuelRelearn.of(fuelUp(30.0), 48.0, kmSince = 1.0, litersSince = 0.1)!!
        assertTrue(r.active)
        r.update(tripKm = 10.0, tripLiters = 0.5)    // viagem retomada: começa de onde estava
        assertEquals(1.0, r.km, 1e-9)
        r.update(tripKm = 12.0, tripLiters = 0.65)
        assertEquals(3.0, r.km, 1e-9)
        assertTrue(r.active)
        assertEquals(3.0 / 3.8 * 100, r.progressPct, 1e-6)
        r.update(tripKm = 12.9, tripLiters = 0.7)
        assertFalse(r.active)
        // Pelos litros: parado em marcha lenta, 1,2 L antes dos 3,8 km
        val idle = RefuelRelearn.of(fuelUp(30.0), 48.0, 0.0, 0.0)!!
        idle.update(0.0, 0.0)
        idle.update(0.5, 1.25)
        assertFalse(idle.active)
    }

    @Test
    fun smallTopUpOrFinishedRelearnIsNotFollowed() {
        assertNull(RefuelRelearn.of(fuelUp(1.0), 48.0, 0.0, 0.0))     // menos de 3 % do tanque
        assertNull(RefuelRelearn.of(fuelUp(30.0), 48.0, 5.0, 0.4))    // já rodou 5 km
        assertNull(RefuelRelearn.of(null, 48.0, 0.0, 0.0))
        assertNotNull(RefuelRelearn.of(fuelUp(30.0), 48.0, 0.0, 0.0))
    }

    // ---------------- Gasolina C com outro teor de etanol

    private val fuel = FuelSettings(
        tankCapacityL = 48.0,
        gasoline = FuelType("Gasolina C (E32)", 12.73, 756.0),
        ethanol = FuelType("Etanol hidratado", 8.7, 809.0),
        gasolineEthanolPct = 32.0,
        gasolineA = FuelType("Gasolina A", 14.6, 740.0),
        anhydrousEthanol = FuelType("Etanol anidro", 9.0, 789.0),
    )

    @Test
    fun gasolineAtTheProfileContentIsTheProfileOne() {
        assertSame(fuel.gasoline, fuel.gasolineFor(null))
        assertSame(fuel.gasoline, fuel.gasolineFor(32.0))
        // Perfil sem gasolina A e etanol anidro: não há como ajustar
        val plain = FuelSettings(tankCapacityL = 48.0)
        assertSame(plain.gasoline, plain.gasolineFor(27.0))
    }

    @Test
    fun lessEthanolInTheGasolineRaisesTheAirFuelRatio() {
        val e30 = fuel.gasolineFor(30.0)
        // Modelo por massa: E30 → 12,844 e E32 → 12,729: a diferença (+0,115) vai sobre a gasolina do perfil
        assertEquals(12.73 + 0.1147, e30.afr, 0.001)
        assertEquals(756.0 - 0.98, e30.densityGPerL, 0.01)
        assertEquals("Gasolina C (E30)", e30.name)
        val e27 = fuel.gasolineFor(27.0)
        assertTrue(e27.afr > e30.afr)
        // O calculador usa a gasolina ajustada: menos combustível pela mesma massa de ar
        val calc30 = FuelCalculator(fuel, 30.0)
        val calc32 = FuelCalculator(fuel, null)
        assertTrue(calc30.blend(0.0).first > calc32.blend(0.0).first)
        assertEquals(calc32.blend(100.0).first, calc30.blend(100.0).first, 1e-9)   // etanol puro: igual
    }

    @Test
    fun officialCombinedConsumption() {
        val r = ReferenceConsumption("PBE", 12.3, 14.5, 8.3, 9.4)
        // 55 % cidade e 45 % estrada, média harmônica
        assertEquals(1 / (0.55 / 12.3 + 0.45 / 14.5), r.combined(r.gasolineCity, r.gasolineHighway)!!, 1e-9)
        assertEquals(13.2, r.combined(r.gasolineCity, r.gasolineHighway)!!, 0.05)
        assertNull(r.combined(null, 9.4))
    }

    @Test
    fun unoProfileCarriesIdleTargetAndTheOfficialFigures() {
        val p = ProfileParser.parse(File("src/main/assets/profiles/fiat_uno_vivace_7gf.json").readText()).profile
        assertEquals(800.0, p.idleRpm!!.target, 1e-9)
        val f = p.fuel!!
        assertEquals(32.0, f.gasolineEthanolPct!!, 1e-9)
        assertNotNull(f.gasolineA)
        assertNotNull(f.anhydrousEthanol)
        assertSame(f.gasoline, f.gasolineFor(32.0))
        val r = f.referenceConsumption!!
        assertEquals(12.3, r.gasolineCity!!, 1e-9)
        assertEquals(9.4, r.ethanolHighway!!, 1e-9)
    }

    @Test
    fun officialGasolineIsCorrectedFromTheE22TestFuel() {
        val f = ProfileParser.parse(File("src/main/assets/profiles/fiat_uno_vivace_7gf.json").readText()).profile.fuel!!
        // ANP: gasolina A 740 g/L × 43,54 MJ/kg; anidro 789 g/L × 28,26 MJ/kg. E32 ÷ E22 = 29,05 ÷ 30,04
        val e32 = f.gasolineEnergyFactor(null)!!
        assertEquals(0.967, e32, 0.001)
        assertEquals(1.0, f.gasolineEnergyFactor(22.0)!!, 1e-12)
        assertTrue(f.gasolineEnergyFactor(27.0)!! > e32)
        val r = f.referenceFor(null)!!
        assertEquals(12.3 * e32, r.gasolineCity!!, 1e-9)
        assertEquals(14.5 * e32, r.gasolineHighway!!, 1e-9)
        assertEquals(8.3, r.ethanolCity!!, 1e-9)   // etanol hidratado: o mesmo combustível do ensaio
        // Sem o teor do ensaio ou sem o poder calorífico, nada muda
        val semEnsaio = f.copy(referenceConsumption = f.referenceConsumption!!.copy(gasolineTestEthanolPct = null))
        assertNull(semEnsaio.gasolineEnergyFactor(32.0))
        assertEquals(12.3, semEnsaio.referenceFor(32.0)!!.gasolineCity!!, 1e-9)
    }
}
