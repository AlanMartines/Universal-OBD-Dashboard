package com.universal.obddashboard.telemetry

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LightHysteresisTest {
    @Test fun firstReadingDecidesAtOnce() {
        assertEquals("night", LightHysteresis().onLux(3f, 0))
        assertEquals("day", LightHysteresis().onLux(500f, 0))
        // Entre os dois limites, a primeira leitura decide pelo meio da faixa
        assertEquals("night", LightHysteresis().onLux(20f, 0))
        assertEquals("day", LightHysteresis().onLux(50f, 0))
    }

    @Test fun changesOnlyAfterThirtySecondsOnTheOtherSide() {
        val h = LightHysteresis()
        h.onLux(500f, 0)
        assertNull(h.onLux(2f, 1_000))
        assertNull(h.onLux(2f, 20_000))
        assertEquals("night", h.onLux(2f, 31_000))
        assertEquals("night", h.scheme)
    }

    @Test fun shortDarkPassDoesNotSwitch() {
        // Túnel ou viaduto: escuro por 15 s e volta a clarear
        val h = LightHysteresis()
        h.onLux(800f, 0)
        assertNull(h.onLux(1f, 1_000))
        assertNull(h.onLux(1f, 16_000))
        assertNull(h.onLux(800f, 17_000))
        assertNull(h.onLux(1f, 40_000))
        assertNull(h.onLux(1f, 60_000)) // o prazo recomeçou em 40 s
        assertEquals("day", h.scheme)
    }

    @Test fun middleBandKeepsTheCurrentScheme() {
        val night = LightHysteresis().apply { onLux(2f, 0) }
        assertNull(night.onLux(40f, 1_000))
        assertNull(night.onLux(40f, 100_000))
        assertEquals("night", night.scheme)
        val day = LightHysteresis().apply { onLux(300f, 0) }
        assertNull(day.onLux(20f, 100_000))
        assertEquals("day", day.scheme)
    }
}
