package com.universal.obddashboard.telemetry

import com.universal.obddashboard.obd.ProfileParser
import com.universal.obddashboard.obd.VariableResolver
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/**
 * Luzes do óleo e da carga pela escuta CAN do Uno. O teste do conector do sensor do óleo (05/12/2026)
 * separou as duas: a do óleo é o 0x281 b1 bit 7 (bit 6 = piscando, sensor desligado); A e B são da carga.
 */
class OilAndChargeLightAlertTest {

    private val uno = ProfileParser.parse(File("src/main/assets/profiles/fiat_uno_vivace_7gf.json").readText())
    private val ids = setOf("oil_light_running", "oil_sensor_off", "charge_light_running")

    private fun raised(vars: Map<String, Double>): List<String> {
        val engine = AlertEngine(uno.alerts.filter { it.rule.id in ids })
        val r = VariableResolver { vars[it] ?: Double.NaN }
        engine.evaluate(0, r) { "" }
        return engine.evaluate(10_000, r) { "" }.first.map { it.id }.sorted()
    }

    private val running = mapOf("can_rpm" to 850.0, "can_oil_light" to 0.0, "can_oil_sensor_off" to 0.0, "can_warn_a" to 0.0, "can_warn_b" to 0.0)

    @Test
    fun oilLightWithTheEngineRunningIsCritical() {
        assertEquals(listOf("oil_light_running"), raised(running + ("can_oil_light" to 1.0)))
        assertEquals("critical", uno.alerts.first { it.rule.id == "oil_light_running" }.rule.level)
    }

    @Test
    fun eitherChargeLightWithTheEngineRunningRaisesTheChargeAlert() {
        assertEquals(listOf("charge_light_running"), raised(running + ("can_warn_a" to 1.0)))
        assertEquals(listOf("charge_light_running"), raised(running + ("can_warn_b" to 1.0)))
    }

    @Test
    fun unpluggedOilSensorOnlyWarnsAboutTheSensor() {
        // Chave ligada, motor parado, conector solto: b1 = C1 (bits 7 e 6)
        val keyOn = mapOf("can_rpm" to 0.0, "can_oil_light" to 1.0, "can_oil_sensor_off" to 1.0, "can_warn_a" to 1.0, "can_warn_b" to 1.0)
        assertEquals(listOf("oil_sensor_off"), raised(keyOn))
        assertEquals(listOf("oil_sensor_off"), raised(running + mapOf("can_oil_light" to 1.0, "can_oil_sensor_off" to 1.0)))
    }

    @Test
    fun lightsOnWithTheKeyOnAndTheEngineStoppedAreNormal() {
        assertEquals(emptyList<String>(), raised(mapOf("can_rpm" to 0.0, "can_oil_light" to 1.0, "can_oil_sensor_off" to 0.0, "can_warn_a" to 1.0, "can_warn_b" to 1.0)))
    }

    @Test
    fun lightsOffWithTheEngineRunningNoAlert() {
        assertEquals(emptyList<String>(), raised(running))
    }

    @Test
    fun withoutTheCanListenerNothingIsRaised() {
        assertEquals(emptyList<String>(), raised(emptyMap()))
    }
}
