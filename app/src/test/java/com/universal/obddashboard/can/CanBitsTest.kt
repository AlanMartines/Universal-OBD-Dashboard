package com.universal.obddashboard.can

import com.universal.obddashboard.obd.ProfileException
import com.universal.obddashboard.obd.ProfileParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Test
import java.io.File

/** Sinais na forma por bits (como no DBC). Quadros e valores fictícios. */
class CanBitsTest {
    private fun profile(signals: String, kbps: String = "50") = ProfileParser.parse(
        File("src/main/assets/profiles/generic_obd2.json").readText()
            .replaceFirst("{", "{\"can_listen\":{\"bitrate_kbps\":$kbps,\"signals\":[$signals]},"),
    )

    private fun decode(signals: String, line: String) =
        CanDecoder(profile(signals).canSignals).decode(Slcan.parse(line)!!)

    @Test fun intelAndMotorolaPositions() {
        val intel = CanBits.field(4, 12, CanBits.INTEL)!!
        assertEquals((15 downTo 4).toList(), intel.positions.toList())
        // Motorola: do bit 3 desce até o 0 e passa para o bit 15 (o 7 do byte 1).
        val moto = CanBits.field(3, 12, CanBits.MOTOROLA)!!
        assertEquals(listOf(3, 2, 1, 0, 15, 14, 13, 12, 11, 10, 9, 8), moto.positions.toList())
        assertNull("passa do byte 7", CanBits.field(60, 8, CanBits.INTEL))
        assertNull("Motorola passa do fim", CanBits.field(56, 9, CanBits.MOTOROLA))
        assertNull(CanBits.field(0, 8, "big"))
    }

    @Test fun rawAndSign() {
        val data = intArrayOf(0x34, 0x12, 0xFF)
        assertEquals(0x1234L, CanBits.raw(data, CanBits.field(0, 16, CanBits.INTEL)!!))
        assertEquals(0x3412L, CanBits.raw(data, CanBits.field(7, 16, CanBits.MOTOROLA)!!))
        assertEquals(0x412L, CanBits.raw(data, CanBits.field(3, 12, CanBits.MOTOROLA)!!))
        assertNull("quadro curto", CanBits.raw(data, CanBits.field(16, 16, CanBits.INTEL)!!))
        assertEquals(-1.0, CanBits.number(0xFF, 8, true), 0.0)
        assertEquals(255.0, CanBits.number(0xFF, 8, false), 0.0)
        assertEquals(-2048.0, CanBits.number(0x800, 12, true), 0.0)
    }

    @Test fun decodesBitSignalsWithFactorOffsetAndSign() {
        val signals = """
            {"id":"veloc","frame":"1A0","start_bit":0,"bit_length":16,"factor":0.01,"unit":"km/h"},
            {"id":"temp","frame":"1A0","start_bit":23,"bit_length":8,"byte_order":"motorola","offset":-40},
            {"id":"torque","frame":"1A0","start_bit":24,"bit_length":12,"signed":true,"factor":0.5}
        """
        // veloc = 0x1388 = 5000 × 0,01 = 50; temp = 0x82 − 40 = 90; torque = 0xF38 (12 bits) = −200 × 0,5 = −100.
        val v = decode(signals, "t1A0588138238FF")
        assertEquals(50.0, v["veloc"]!!, 1e-9)
        assertEquals(90.0, v["temp"]!!, 1e-9)
        assertEquals(-100.0, v["torque"]!!, 1e-9)
    }

    @Test fun multiplexedSignalOnlyWithItsSelector() {
        val signals = """
            {"id":"a","frame":"2B0","start_bit":8,"bit_length":8,"multiplex":{"start_bit":0,"bit_length":4,"value":1}},
            {"id":"b","frame":"2B0","start_bit":8,"bit_length":8,"multiplex":{"start_bit":0,"bit_length":4,"value":2}}
        """
        assertEquals(mapOf("a" to 0x40.toDouble()), decode(signals, "t2B020140"))
        assertEquals(mapOf("b" to 0x41.toDouble()), decode(signals, "t2B020241"))
        assertTrue(decode(signals, "t2B020341").isEmpty())
    }

    @Test fun bitrateAcceptsFractions() {
        assertEquals(33.3, profile("", "33.3").profile.canListen!!.bitrateKbps!!, 1e-9)
    }

    @Test fun rejectsMixedOrBrokenForms() {
        fun fails(json: String) = try {
            profile(json); false
        } catch (_: ProfileException) {
            true
        }
        assertTrue("as duas formas juntas", fails("""{"id":"x","frame":"1","start":0,"formula":"A","start_bit":0,"bit_length":8}"""))
        assertTrue("fora do quadro", fails("""{"id":"x","frame":"1","start_bit":60,"bit_length":8}"""))
        assertTrue("fator zero", fails("""{"id":"x","frame":"1","start_bit":0,"bit_length":8,"factor":0}"""))
        assertTrue("sem forma", fails("""{"id":"x","frame":"1"}"""))
        assertTrue("seletor não cabe", fails("""{"id":"x","frame":"1","start_bit":8,"bit_length":8,"multiplex":{"start_bit":0,"bit_length":2,"value":4}}"""))
        assertTrue("multiplex na forma por bytes", fails("""{"id":"x","frame":"1","start":0,"formula":"A","multiplex":{"start_bit":0,"bit_length":2,"value":1}}"""))
    }

    @Test fun dbcExportKeepsTheBitLayout() {
        val p = profile(
            """
            {"id":"veloc","frame":"1A0","start_bit":0,"bit_length":16,"factor":0.01,"unit":"km/h","status":"provavel"},
            {"id":"temp","frame":"1A0","start_bit":23,"bit_length":8,"byte_order":"motorola","offset":-40},
            {"id":"a","frame":"2B0","start_bit":8,"bit_length":8,"signed":true,"multiplex":{"start_bit":0,"bit_length":4,"value":1}}
            """,
        )
        val dbc = CanDbc.generate(p.id, "Teste", p.canSignals).lines()
        assertTrue(dbc.any { it.startsWith(" SG_ veloc : 0|16@1+ (0.01,0) ") })
        assertTrue(dbc.any { it.startsWith(" SG_ temp : 23|8@0+ (1,-40) ") })
        assertTrue(dbc.any { it.startsWith(" SG_ MUX_2B0 M : 0|4@1+ (1,0) [0|15] ") })
        assertTrue(dbc.any { it.startsWith(" SG_ a m1 : 8|8@1- (1,0) ") })
        assertTrue("sem fórmula no comentário da forma por bits", dbc.none { it.startsWith("CM_ SG_ 416 veloc") && it.contains("Fórmula") })
    }

    /**
     * Caso comum com o painel (server/web/test/fixtures/dbc-exemplo.json): os sinais que o conversor de DBC gera do
     * exemplo fictício e os valores de referência do cantools. O decodificador do app precisa chegar aos mesmos.
     */
    @Test fun sameValuesAsThePanelConverterAndCantools() {
        val caso = Json.parseToJsonElement(File("../server/web/test/fixtures/dbc-exemplo.json").readText()).jsonObject
        val signals = caso["signals"]!!.jsonArray.joinToString(",") { it.toString() }
        val decoder = CanDecoder(profile(signals).canSignals)
        val quadros = caso["quadros"]!!.jsonArray
        assertTrue(quadros.size >= 10)
        for (q in quadros.map { it.jsonObject }) {
            val linha = q["linha"]!!.jsonPrimitive.content
            val esperado = (q["valores"] as JsonObject).mapValues { it.value.jsonPrimitive.double }
            val obtido = decoder.decode(Slcan.parse(linha)!!)
            assertEquals(linha, esperado.keys, obtido.keys)
            for ((k, v) in esperado) assertEquals("$linha $k", v, obtido[k]!!, 1e-6)
        }
    }
}
