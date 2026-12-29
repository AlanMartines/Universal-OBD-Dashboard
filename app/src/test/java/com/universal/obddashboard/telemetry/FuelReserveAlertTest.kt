package com.universal.obddashboard.telemetry

import com.universal.obddashboard.obd.ProfileParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Avisos de reserva do perfil do Uno: pela estimativa e pelo painel do carro, com a autonomia em km. */
class FuelReserveAlertTest {
    private val uno = ProfileParser.parse(File("src/main/assets/profiles/fiat_uno_vivace_7gf.json").readText())

    private fun run(engine: TelemetryEngine, panelReserve: Boolean, seconds: Int): List<ActiveAlert> {
        var raised = emptyList<ActiveAlert>()
        for (i in 0..seconds * 2) {
            val t = 1_000_000L + i * 500L
            val readings = if (panelReserve) mapOf("can_fuel_reserve" to Reading(1.0, t)) else emptyMap()
            raised = raised + engine.compute(DashboardState(readings = readings), null, t, 0.5).newlyRaised
        }
        return raised
    }

    @Test fun estimateWarnsNearReserveWithLitersAndKm() {
        val engine = TelemetryEngine(uno, 0.0, 6.0).apply { rangeKmPerL = 12.0 }
        val alert = run(engine, panelReserve = false, seconds = 11).single { it.id == "fuel_reserve" }
        assertTrue(alert.message, alert.message.startsWith("Pela estimativa, o carro está perto da reserva"))
        assertTrue(alert.message, alert.message.contains("6,0 L") && alert.message.contains("72 km"))
    }

    @Test fun panelReserveSaysEnteredReserveWithKm() {
        val engine = TelemetryEngine(uno, 0.0, 5.0).apply { rangeKmPerL = 10.0 }
        val raised = run(engine, panelReserve = true, seconds = 6)
        val alert = raised.single { it.id == "fuel_reserve_panel" }
        assertEquals("O carro entrou na reserva: dá para rodar uns 50 km. Vá a um posto já.", alert.message)
        assertTrue(raised.none { it.id == "fuel_reserve_panel_no_range" })
        assertTrue(raised.none { it.message.contains("FUEL") })
    }

    @Test fun panelReserveWithoutFuelLevelHasNoKm() {
        val engine = TelemetryEngine(uno, 0.0, null)
        assertNull(engine.fuelRangeKm())
        val raised = run(engine, panelReserve = true, seconds = 6)
        assertEquals("O carro entrou na reserva. Vá a um posto já.", raised.single { it.id == "fuel_reserve_panel_no_range" }.message)
        assertTrue(raised.none { it.id == "fuel_reserve_panel" })
    }

    @Test fun rangeFallsBackToTheInmetroReference() {
        val engine = TelemetryEngine(uno, 0.0, 10.0)
        val km = engine.fuelRangeKm()
        assertNotNull(km)
        assertTrue("$km", km!! in 80.0..160.0)
    }
}
