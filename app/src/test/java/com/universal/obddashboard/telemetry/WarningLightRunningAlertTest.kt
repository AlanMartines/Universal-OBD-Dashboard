package com.universal.obddashboard.telemetry

import com.universal.obddashboard.obd.ProfileParser
import com.universal.obddashboard.obd.VariableResolver
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/** Luz do óleo ou da carga acesa com o motor girando, pela escuta CAN do Uno (gravação de 01/12/2026). */
class WarningLightRunningAlertTest {

    private val uno = ProfileParser.parse(File("src/main/assets/profiles/fiat_uno_vivace_7gf.json").readText())

    private fun raised(vars: Map<String, Double>): List<String> {
        val engine = AlertEngine(uno.alerts.filter { it.rule.id == "warning_light_running" })
        val r = VariableResolver { vars[it] ?: Double.NaN }
        engine.evaluate(0, r) { "" }
        return engine.evaluate(10_000, r) { "" }.first.map { it.id }
    }

    @Test
    fun eitherLightOnWithTheEngineRunningRaisesTheAlert() {
        assertEquals(listOf("warning_light_running"), raised(mapOf("can_rpm" to 850.0, "can_warn_a" to 1.0, "can_warn_b" to 0.0)))
        assertEquals(listOf("warning_light_running"), raised(mapOf("can_rpm" to 850.0, "can_warn_a" to 0.0, "can_warn_b" to 1.0)))
    }

    @Test
    fun lightsOnWithTheKeyOnAndTheEngineStoppedAreNormal() {
        assertEquals(emptyList<String>(), raised(mapOf("can_rpm" to 0.0, "can_warn_a" to 1.0, "can_warn_b" to 1.0)))
    }

    @Test
    fun lightsOffWithTheEngineRunningNoAlert() {
        assertEquals(emptyList<String>(), raised(mapOf("can_rpm" to 850.0, "can_warn_a" to 0.0, "can_warn_b" to 0.0)))
    }

    @Test
    fun withoutTheCanListenerNothingIsRaised() {
        assertEquals(emptyList<String>(), raised(emptyMap()))
    }
}
