package com.universal.obddashboard.tpms

import com.universal.obddashboard.tpms.TpmsDecoder.Format
import com.universal.obddashboard.tpms.TpmsDecoder.Reading
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Endereços fictícios (faixa de documentação), nunca de um sensor real. */
class TpmsConfigTest {
    private val a = "00:11:22:33:44:01"
    private val b = "00:11:22:33:44:02"

    @Test fun pairMovesSensorAndReplacesWheel() {
        var c = TpmsConfig().pair("FL", a, "SYTPMS").pair("FR", b, "SYTPMS")
        assertEquals("FL", c.posOf(a.lowercase()))
        // O mesmo sensor numa roda nova sai da antiga
        c = c.pair("RL", a, "SYTPMS")
        assertNull(c.sensorAt("FL"))
        assertEquals(a, c.sensorAt("RL")!!.id)
        // Outro sensor na mesma roda substitui
        c = c.pair("RL", b, "TPMSII")
        assertEquals(listOf("RL"), c.sensors.map { it.pos })
    }

    @Test fun swapAndUnpair() {
        val c = TpmsConfig().pair("FL", a, "SYTPMS").pair("RR", b, "SYTPMS").swap("FL", "RR")
        assertEquals(b, c.sensorAt("FL")!!.id)
        assertEquals(a, c.sensorAt("RR")!!.id)
        assertNull(c.unpair("FL").sensorAt("FL"))
    }

    @Test fun encodeDecodeAndBadInput() {
        val c = TpmsConfig(unit = "bar", targetFrontKpa = 220.0).pair("FL", a, "SYTPMS")
        assertEquals(c, TpmsConfig.decode(c.encode()))
        assertEquals(TpmsConfig(), TpmsConfig.decode("lixo"))
        assertEquals(TpmsConfig(), TpmsConfig.decode(null))
        val bad = TpmsConfig.decode("""{"sensors":[{"pos":"XX","id":"$a","format":"SYTPMS"}],"unit":"atm"}""")
        assertTrue(bad.sensors.isEmpty())
        assertEquals("psi", bad.unit)
    }

    @Test fun wheelsOnlyForPairedPositions() {
        val c = TpmsConfig().pair("FL", a, "SYTPMS").pair("RR", b, "TPMSII")
        val sample = TpmsSample(Reading(Format.SYTPMS, 210.0, 26.0, battV = 2.9), at = 1_000L, rssi = -60)
        val w = TpmsState.wheels(c, { id -> if (id == a) sample else null }, now = 61_000L)
        assertEquals(listOf("FL", "RR"), w.map { it.pos })
        assertEquals(210.0, w[0].kpa!!, 0.0)
        assertEquals(60_000L, w[0].ageMs)
        assertNull(w[1].kpa)
        assertNull(w[1].ageMs)
        assertFalse(w[1].alarm)
    }

    @Test fun pickStrongestAndIds() {
        val r = Reading(Format.SYTPMS, 200.0, 20.0)
        val best = TpmsPairing.pick(listOf(TpmsPairing.Candidate(a, r, -85), TpmsPairing.Candidate(b, r, -50)))
        assertEquals(b, best!!.id)
        assertNull(TpmsPairing.pick(emptyList()))
        assertTrue(TpmsPairing.validId(a))
        assertFalse(TpmsPairing.validId("00:11:22"))
        assertEquals("…334401", TpmsPairing.shortId(a))
    }

    @Test fun suggestOnlyWithClearlyStrongerSignal() {
        val r = Reading(Format.SYTPMS, 200.0, 20.0)
        fun c(id: String, rssi: Int) = TpmsPairing.Candidate(id, r, rssi)
        assertEquals(b, TpmsPairing.suggest(listOf(c(a, -80), c(b, -60)))!!.id)
        assertNull(TpmsPairing.suggest(listOf(c(a, -64), c(b, -60)))) // 4 dB: quem pareia escolhe
        assertEquals(a, TpmsPairing.suggest(listOf(c(a, -70)))!!.id)
        assertNull(TpmsPairing.suggest(emptyList()))
    }
}
