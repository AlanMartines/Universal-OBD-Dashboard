package com.universal.obddashboard.telemetry

import com.universal.obddashboard.obd.ProfileParser
import com.universal.obddashboard.obd.VariableResolver
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/** Aviso de reserva do painel do Uno, lido pela escuta CAN (0x380 b4 bit 1, 28/11/2026): com a autonomia em km ou, sem ela, sem km. */
class FuelReservePanelAlertTest {

    private val uno = ProfileParser.parse(File("src/main/assets/profiles/fiat_uno_vivace_7gf.json").readText())

    private fun raised(vars: Map<String, Double>): List<String> {
        val engine = AlertEngine(uno.alerts.filter { it.rule.id.startsWith("fuel_reserve_panel") })
        val r = VariableResolver { vars[it] ?: Double.NaN }
        engine.evaluate(0, r) { "" }
        return engine.evaluate(10_000, r) { "" }.first.map { it.id }
    }

    @Test
    fun theDashboardWarningRaisesTheAlertWithKm() {
        assertEquals(listOf("fuel_reserve_panel"), raised(mapOf("can_fuel_reserve" to 1.0, "fuel_range_km" to 50.0)))
    }

    @Test
    fun withoutRangeTheAlertComesWithoutKm() {
        assertEquals(listOf("fuel_reserve_panel_no_range"), raised(mapOf("can_fuel_reserve" to 1.0)))
    }

    @Test
    fun noWarningOnTheDashboardNoAlert() {
        assertEquals(emptyList<String>(), raised(mapOf("can_fuel_reserve" to 0.0)))
    }

    @Test
    fun withoutTheCanListenerNothingIsRaised() {
        assertEquals(emptyList<String>(), raised(emptyMap()))
    }
}
