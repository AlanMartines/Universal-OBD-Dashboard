package com.universal.obddashboard.can.ota

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OtaMemoryTest {
    @Test fun offerOnlyWhenTheEspAcceptsAndIsOlder() {
        val m = OtaMemory().seen("2.6", ota = true, voltou = null)
        assertTrue(OtaOffer.of("2.7", m).offer)
        assertTrue(OtaOffer.of("2.7", m).canUpdate)
        // Mesma versão: sem pergunta, mas o botão "Gravar de novo" fica
        assertFalse(OtaOffer.of("2.6", m).offer)
        assertTrue(OtaOffer.of("2.6", m).canUpdate)
        // App mais antigo que o ESP32: nada
        assertFalse(OtaOffer.of("2.5", m).canUpdate)
        // APK sem pacote
        assertFalse(OtaOffer.of(null, m).canUpdate)
    }

    @Test fun oldFirmwareOnlyByUsb() {
        val m = OtaMemory().seen("2.5", ota = false, voltou = null)
        val o = OtaOffer.of("2.6", m)
        assertFalse(o.offer)
        assertFalse(o.canUpdate)
        assertFalse(o.acceptsOta)
    }

    @Test fun unknownEspLetsTheSessionCheck() {
        val o = OtaOffer.of("2.6", OtaMemory())
        assertTrue(o.canUpdate)
        assertFalse(o.offer)
    }

    @Test fun successfulUpdateClearsTheAttempt() {
        var m = OtaMemory().seen("2.6", true, null).trying("2.7", "2.6")
        m = m.seen("2.7", true, false, pending = true)
        assertEquals("2.7", m.tried) // ainda não se confirmou
        m = m.seen("2.7", true, false)
        assertNull(m.tried)
        assertNull(m.invalid)
        assertFalse(OtaOffer.of("2.7", m).offer)
    }

    @Test fun rolledBackUpdateIsRemembered() {
        var m = OtaMemory().seen("2.6", true, null).trying("2.7", "2.6")
        m = m.seen("2.6", true, voltou = true)
        assertEquals("2.7", m.invalid)
        assertEquals("2.6", m.rolledBackTo)
        val o = OtaOffer.of("2.7", m)
        assertEquals("2.7", o.invalid)
        assertFalse(o.offer) // não insiste na versão que falhou
        assertTrue(o.canUpdate) // mas dá para tentar de novo pelo cartão
        // Gravada de novo com sucesso
        m = m.trying("2.7", "2.6").seen("2.7", true, voltou = false)
        assertNull(m.invalid)
    }

    @Test fun failureBeforeWritingKeepsNothing() {
        val m = OtaMemory().seen("2.6", true, null).trying("2.7", "2.6").notWritten()
        assertNull(m.tried)
        assertNull(m.seen("2.6", true, false).invalid)
    }

    @Test fun encodeAndDecode() {
        val m = OtaMemory("2.6", true, "2.7", "2.6", null, null, false)
        assertEquals(m, OtaMemory.decode(m.encode()))
        assertEquals(OtaMemory(), OtaMemory.decode("lixo"))
        assertEquals(OtaMemory(), OtaMemory.decode(null))
    }
}
