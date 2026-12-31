package com.universal.obddashboard.telemetry

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class InstantConsumptionTest {
    @Test fun ratioOfSumsOverTheWindow() {
        val c = InstantConsumption()
        // 100 km/h a 10 L/h por 30 s: 10 km/l
        var r: Double? = null
        repeat(150) { r = c.update(0.2, 100.0, 10.0) }
        assertEquals(10.0, r!!, 1e-9)
        // Muda para 5 L/h: depois de passar a janela de 400 m (~15 s), só o novo trecho conta
        repeat(100) { r = c.update(0.2, 100.0, 5.0) }
        assertEquals(20.0, r!!, 0.3)
    }

    @Test fun noNumberSlowCutOrGap() {
        val c = InstantConsumption()
        repeat(50) { c.update(0.2, 60.0, 6.0) }
        // Abaixo de 10 km/h a tela mostra L/h
        assertNull(c.update(0.2, 8.0, 1.0))
        // Corte de injeção: "corte", não um km/l enorme
        assertNull(c.update(0.2, 60.0, 0.0))
        // Sem leitura ou com buraco no tempo, recomeça
        assertNull(c.update(0.2, null, 6.0))
        assertEquals(10.0, c.update(0.2, 60.0, 6.0)!!, 1e-9)
        assertNull(c.update(8.0, 60.0, 6.0))
    }
}
