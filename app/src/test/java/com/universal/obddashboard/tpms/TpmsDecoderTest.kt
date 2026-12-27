package com.universal.obddashboard.tpms

import com.universal.obddashboard.tpms.TpmsDecoder.Format
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Pacotes publicados nos projetos abertos de TPMS (os endereços são os do exemplo, não de um carro real). */
class TpmsDecoderTest {

    private fun hex(s: String) = s.chunked(2).map { it.toInt(16).toByte() }.toByteArray()

    /** Como o Android parte os 7 bytes do SYTPMS: os 2 primeiros viram o id do "fabricante" (little-endian). */
    private fun sytpms(frame: String, name: String? = "BR", service: Boolean = true): TpmsDecoder.Reading? {
        val b = hex(frame)
        val company = (b[0].toInt() and 0xFF) or ((b[1].toInt() and 0xFF) shl 8)
        return TpmsDecoder.decode(mapOf(company to b.copyOfRange(2, b.size)), if (service) listOf(0x27A5) else emptyList(), name)
    }

    @Test fun sytpmsBenchFrame() {
        val r = (sytpms("281D130105A376"))!!
        assertEquals(Format.SYTPMS, r.format)
        assertEquals(11.6 * 6.894757, r.kpa, 0.05)
        assertEquals(19.0, r.tempC!!, 0.0)
        assertEquals(2.9, r.battV!!, 1e-9)
        assertFalse(r.alarm)
    }

    @Test fun sytpmsForumFramesInBar() {
        assertEquals(1.30, sytpms("281E11014D8511")!!.kpa / 100, 0.01)
        assertEquals(2.49, sytpms("401E1501FA0FF8")!!.kpa / 100, 0.01)
    }

    @Test fun sytpmsByNameOrServiceOnly() {
        assertNotNull(sytpms("281D130105A376", name = null))
        assertNotNull(sytpms("281D130105A376", service = false))
        assertNull(sytpms("281D130105A376", name = "Fone", service = false))
    }

    @Test fun sytpmsStatusByte() {
        // 0x28: parado há ~15 min (bit 5) e caindo abaixo de 20,7 psi (bit 3)
        val parked = sytpms("281D130105A376")!!
        assertEquals(true, parked.parked)
        assertEquals(false, parked.moving)
        assertEquals(-1, parked.trend)
        assertFalse(parked.battLow)
        // 0x40: girando
        assertEquals(true, sytpms("401E1501FA0FF8")!!.moving)
        // 0x84: alarme de pressão zero e subindo
        val alarm = sytpms("841D130105A376")!!
        assertTrue(alarm.alarm)
        assertEquals(1, alarm.trend)
        // 0xFF: pilha fraca (não é alarme nem movimento)
        val weak = sytpms("FF1D130105A376")!!
        assertTrue(weak.battLow)
        assertFalse(weak.alarm)
        assertNull(weak.moving)
        assertNull(weak.trend)
    }

    @Test fun unknownFrameDescribedWithoutAddressOrData() {
        val d = TpmsDecoder.describeUnknown(mapOf(0x1234 to ByteArray(9)), listOf(0x27A5, 0x180F), "BR")
        assertEquals("serviço 0x27A5 · nome BR · fabricante 0x1234, 9 bytes", d)
        assertNull(TpmsDecoder.describeUnknown(emptyMap(), emptyList(), "Fone de ouvido"))
    }

    @Test fun sytpmsNegativeTemperature() {
        // TT = 0xF6 = −10 °C
        assertEquals(-10.0, sytpms("281EF6014D8511")!!.tempC!!, 0.0)
    }

    @Test fun tpmsiiFrames() {
        val a = (TpmsDecoder.decode(mapOf(0x0100 to hex("82eaca334fe2d91e0300f40900006200")), emptyList(), "TPMS2_334fe2"))!!
        assertEquals(Format.TPMSII, a.format)
        assertEquals(204.505, a.kpa, 0.001)
        assertEquals(25.48, a.tempC!!, 1e-9)
        assertEquals(98, a.battPct)
        assertEquals(2, a.wheelHint)
        assertFalse(a.alarm)

        val b = (TpmsDecoder.decode(mapOf(0x0100 to hex("82eaca334fe2467e0300930600005f00")), emptyList(), null))!!
        assertEquals(228.934, b.kpa, 0.001)
        assertEquals(16.83, b.tempC!!, 1e-9)
        assertEquals(95, b.battPct)
        assertNull(b.wheelHint)
    }

    @Test fun tpmsiiAlarmBitAndShortFrame() {
        assertTrue(TpmsDecoder.decode(mapOf(0x0100 to hex("82eaca334fe2d91e0300f40900006201")), emptyList(), null)!!.alarm)
        assertNull(TpmsDecoder.decode(mapOf(0x0100 to hex("82eaca334fe2d91e")), emptyList(), null))
    }

    @Test fun itpmsFrame() {
        val r = (TpmsDecoder.decode(mapOf(0x00AC to hex("BE3356000A76009628")), emptyList(), null))!!
        assertEquals(Format.ITPMS, r.format)
        assertEquals(1.60, r.kpa / 100, 0.01)
        assertEquals(31.0, r.tempC!!, 0.0)
        assertEquals(3.12, r.battV!!, 1e-9)
    }

    @Test fun itpmsHighPressureFlag() {
        // byte 6 = 1 soma 256 unidades: 0x10 + 256 = 272 × 3,144 kPa
        assertEquals(272 * 3.144, TpmsDecoder.decode(mapOf(0x00AC to hex("BE1056000A760196")), emptyList(), null)!!.kpa, 1e-6)
    }

    @Test fun unknownAndImplausibleAreIgnored() {
        assertNull(TpmsDecoder.decode(mapOf(0x004C to hex("0215")), emptyList(), "Fone"))
        // TPMSII com 50 bar: outro aparelho usando o mesmo id
        assertNull(TpmsDecoder.decode(mapOf(0x0100 to hex("82eaca334fe2404b4c00f40900006200")), emptyList(), null))
    }
}
