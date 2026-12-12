package com.universal.obddashboard.can

import com.universal.obddashboard.obd.ProfileParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** DBC gerado do perfil: sintaxe estável e os valores de cada sinal batendo com a fórmula. */
class CanDbcTest {
    private val uno = ProfileParser.parse(File("src/main/assets/profiles/fiat_uno_vivace_7gf.json").readText())
    private val dbc = CanDbc.generate(uno.id, uno.profile.vehicleName, uno.canSignals)
    private fun sg(id: String) = dbc.lines().single { it.startsWith(" SG_ $id ") }

    private fun signal(json: String) = ProfileParser.parse(
        File("src/main/assets/profiles/generic_obd2.json").readText().replaceFirst("{", "{\"can_listen\":{\"signals\":[$json]},"),
    ).canSignals.single()

    @Test fun headerAndMessagesAreStable() {
        val lines = dbc.lines()
        assertEquals("VERSION \"\"", lines[0])
        assertTrue(lines.contains("NS_ :"))
        assertTrue(lines.contains("BS_:"))
        assertTrue(lines.contains("BU_:"))
        // Uma mensagem por ID, em ordem crescente, com o ID em decimal e o nome em hexadecimal.
        val bo = lines.filter { it.startsWith("BO_ ") }
        assertEquals(listOf(0x180, 0x281, 0x2A0, 0x380, 0x3C0, 0x3E0, 0x603, 0x643).map { it.toString() }, bo.map { it.split(' ')[1] })
        assertEquals("BO_ 672 ID_2A0: 8 Vector__XXX", bo[2])
        assertEquals("gerar duas vezes dá o mesmo arquivo", dbc, CanDbc.generate(uno.id, uno.profile.vehicleName, uno.canSignals))
        assertEquals(uno.canSignals.size, lines.count { it.startsWith(" SG_ ") })
        assertEquals(uno.canSignals.size, lines.count { it.startsWith("CM_ SG_ ") })
        assertTrue("comentário geral de só leitura", lines.any { it.startsWith("CM_ \"") && it.contains("listen-only") })
    }

    @Test fun signalsHaveStartBitSizeOrderFactorAndOffset() {
        assertEquals(" SG_ can_speed : 7|16@0+ (0.0625,0) [0|250] \"km/h\" Vector__XXX", sg("can_speed"))
        assertEquals(" SG_ odometer_km : 15|24@0+ (1,0) [0|2000000] \"km\" Vector__XXX", sg("odometer_km"))
        assertEquals(" SG_ trip_km : 47|24@0+ (0.00625,0) [0|100000] \"km\" Vector__XXX", sg("trip_km"))
        assertEquals(" SG_ can_coolant_temp : 24|8@1+ (1,-40) [-40|150] \"°C\" Vector__XXX", sg("can_coolant_temp"))
        assertEquals(" SG_ can_voltage : 8|8@1+ (0.16,0) [0|20] \"V\" Vector__XXX", sg("can_voltage"))
        assertEquals(" SG_ can_fuel_lph : 32|8@1+ (0.66,0) [0|40] \"L/h\" Vector__XXX", sg("can_fuel_lph"))
        // Bits soltos: (A >> 6) & 1 no byte 2 → bit 2×8+6.
        assertEquals(" SG_ can_ac : 22|1@1+ (1,0) [0|1] \"\" Vector__XXX", sg("can_ac"))
        assertEquals(" SG_ can_oil_light : 15|1@1+ (1,0) [0|1] \"\" Vector__XXX", sg("can_oil_light"))
        // Rotação: A*32 + 16 com o motor girando, 0 parado; o comentário avisa.
        assertEquals(" SG_ can_rpm : 48|8@1+ (32,16) [0|8000] \"RPM\" Vector__XXX", sg("can_rpm"))
        assertTrue(dbc.lines().single { it.startsWith("CM_ SG_ 641 can_rpm ") }.contains("Com o valor bruto 0, o perfil dá 0"))
    }

    @Test fun commentsCarryStatusAndFormula() {
        val reserve = dbc.lines().single { it.startsWith("CM_ SG_ 896 can_fuel_reserve ") }
        assertTrue(reserve, reserve.contains("Situação: confirmado"))
        assertTrue(reserve, reserve.contains("Fórmula do perfil: (A >> 1) & 1"))
        val speed = dbc.lines().single { it.startsWith("CM_ SG_ 672 can_speed ") }
        assertTrue(speed, speed.contains("Situação: confirmado"))
        assertTrue(speed.endsWith("\";"))
    }

    @Test fun decodingWithTheDbcMatchesTheProfile() {
        // Para cada sinal, um quadro fictício: o valor pelo DBC (bits, fator, deslocamento) bate com a fórmula.
        val frame = intArrayOf(0x12, 0xC1, 0x5A, 0x7B, 0x0A, 0x3C, 0x5F, 0x91)
        for (s in uno.canSignals) {
            val l = CanDbc.layout(s)
            val raw = extract(frame, l)
            val byDbc = raw * l.factor + l.offset
            val byProfile = CanDecoder(listOf(s)).decode(Slcan.Frame(s.frameId, frame))[s.def.id] ?: continue
            assertEquals(s.def.id, byProfile, byDbc, 1e-9)
        }
    }

    @Test fun signedAndExtendedFrames() {
        val s = signal("""{"id":"torque","frame":"18DAF110","start":2,"length":2,"formula":"signed16(A*256+B)/10","unit":"Nm"}""")
        val l = CanDbc.layout(s)
        assertTrue(l.signed)
        assertEquals(0.1, l.factor, 1e-12)
        val dbc = CanDbc.generate("p", "Carro", listOf(s))
        assertTrue(dbc, dbc.contains("BO_ ${0x18DAF110L or 0x80000000L} ID_18DAF110: 8 Vector__XXX"))
        assertTrue(dbc, dbc.contains(" SG_ torque : 23|16@0- (0.1,0) [-3276.8|3276.7] \"Nm\" Vector__XXX"))
        assertTrue("sem situação no perfil", dbc.contains("Situação: não informada no perfil"))
    }

    @Test fun fileName() = assertEquals("fiat_uno_vivace_7gf.dbc", CanDbc.fileName("fiat_uno_vivace_7gf"))

    /** Lê o campo do quadro como uma ferramenta de DBC faria. */
    private fun extract(frame: IntArray, l: CanDbc.Layout): Double {
        var raw = 0L
        if (l.bigEndian) {
            // Motorola: começa no bit mais significativo e anda para o menos significativo, no padrão "dente de serra".
            var byte = l.startBit / 8
            var bit = l.startBit % 8
            repeat(l.size) {
                raw = (raw shl 1) or ((frame[byte] shr bit) and 1).toLong()
                if (bit == 0) { bit = 7; byte++ } else bit--
            }
        } else {
            for (i in 0 until l.size) {
                val pos = l.startBit + i
                raw = raw or (((frame[pos / 8] shr (pos % 8)) and 1).toLong() shl i)
            }
        }
        if (l.signed && raw >= (1L shl (l.size - 1))) raw -= 1L shl l.size
        return raw.toDouble()
    }
}
