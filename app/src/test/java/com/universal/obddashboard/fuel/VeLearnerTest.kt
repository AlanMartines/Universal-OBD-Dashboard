package com.universal.obddashboard.fuel

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class VeLearnerTest {

    private val profileVe = 0.984

    /** [seconds] de regime parado em [rpm]/[map], com a CAN [ratio] vezes o MAP. Passos de 0,5 s. */
    private fun VeLearner.run(seconds: Double, rpm: Double, map: Double, lphMap: Double, ratio: Double) {
        repeat((seconds / 0.5).toInt()) { update(0.5, rpm, map, lphMap, lphMap * ratio) }
    }

    @Test fun emptyTableFallsBackToTheProfile() {
        val v = VeLearner(profileVe)
        assertEquals(profileVe, v.ve(2500.0, 50.0), 0.0)
        assertEquals(0.0, v.readyFraction(), 0.0)
    }

    @Test fun learnsTheCellRatioAfterTheMinimumTime() {
        val v = VeLearner(profileVe)
        v.run(30.0, 2750.0, 50.0, 4.0, 1.05)
        assertNull("30 s ainda não bastam", v.cellVe(4, 3))
        v.run(30.0, 2750.0, 50.0, 4.0, 1.05)
        assertEquals(profileVe * 1.05, v.cellVe(4, 3)!!, 1e-9)       // 2750 rpm = célula 4, 50 kPa = célula 3
        assertEquals(profileVe * 1.05, v.ve(2750.0, 50.0), 1e-9)
        assertEquals(1.0 / (VeLearner.RPM_CELLS * VeLearner.MAP_CELLS), v.readyFraction(), 1e-12)
    }

    @Test fun bilinearBlendsWithTheProfileWhereCellsAreNotReady() {
        val v = VeLearner(profileVe)
        v.run(60.0, 2750.0, 50.0, 4.0, 1.10)
        // A meio caminho de 3250 rpm (célula vazia): metade de cada
        assertEquals((profileVe * 1.10 + profileVe) / 2, v.ve(3000.0, 50.0), 1e-9)
        v.run(60.0, 3250.0, 50.0, 4.0, 0.90)
        assertEquals(profileVe * (1.10 * 0.75 + 0.90 * 0.25), v.ve(2875.0, 50.0), 1e-9)
        // Fora da grade vale a borda
        assertEquals(profileVe, v.ve(9000.0, 150.0), 0.0)
    }

    @Test fun transientsAndFuelCutAreNotLearned() {
        val v = VeLearner(profileVe)
        // Rotação subindo 400 rpm a cada passo: nunca estável
        var rpm = 1500.0
        repeat(200) { assertFalse(v.update(0.5, rpm, 50.0, 4.0, 4.4)); rpm += 400.0; if (rpm > 6000) rpm = 1500.0 }
        // Estável, mas CAN = 0 (corte)
        repeat(200) { assertFalse(v.update(0.5, 2500.0, 25.0, 1.0, 0.0)) }
        // Lacuna maior que MAX_DT_S reinicia o regime
        repeat(10) { v.update(0.5, 2500.0, 50.0, 4.0, 4.4) }
        assertFalse(v.update(5.0, 2500.0, 50.0, 4.0, 4.4))
        assertFalse(v.update(0.5, 2500.0, 50.0, 4.0, 4.4))
        assertEquals(0.0, v.readyFraction(), 0.0)
    }

    @Test fun cellVeStaysInsideThePhysicalRange() {
        val v = VeLearner(profileVe)
        v.run(60.0, 2750.0, 50.0, 4.0, 2.0)
        assertEquals(VeLearner.VE_MAX, v.cellVe(4, 3)!!, 0.0)
        v.run(60.0, 1750.0, 40.0, 2.0, 0.3)
        assertEquals(VeLearner.VE_MIN, v.cellVe(2, 2)!!, 0.0)
    }

    @Test fun forgetsSlowly() {
        val v = VeLearner(profileVe)
        v.run(VeLearner.MEMORY_S, 2750.0, 50.0, 4.0, 1.00)
        v.run(VeLearner.MEMORY_S, 2750.0, 50.0, 4.0, 1.10)
        val ve = v.cellVe(4, 3)!! / profileVe
        // Depois de uma memória inteira com a razão nova, já passou da metade mas não esqueceu tudo
        assertTrue("$ve", ve > 1.05 && ve < 1.08)
    }

    @Test fun encodeDecodeRoundTripAndProfileChange() {
        val v = VeLearner(profileVe)
        v.run(60.0, 2750.0, 50.0, 4.0, 1.05)
        v.run(20.0, 1250.0, 30.0, 1.5, 0.95)
        val text = v.encode()
        assertTrue(text.startsWith("ve1;12x9;0.984;"))
        val back = VeLearner.decode(text, profileVe)!!
        assertEquals(v.cellVe(4, 3)!!, back.cellVe(4, 3)!!, 1e-4)
        assertEquals(v.readyFraction(), back.readyFraction(), 0.0)
        assertEquals(text, back.encode())
        // VE do perfil mudou: a VE aprendida da célula (absoluta) continua a mesma
        val other = VeLearner.decode(text, 0.95)!!
        assertEquals(v.cellVe(4, 3)!!, other.cellVe(4, 3)!!, 1e-4)
    }

    @Test fun decodeRejectsGarbage() {
        for (bad in listOf(null, "", "lixo", "ve1;12x9", "ve2;12x9;0.98", "ve1;10x9;0.98", "ve1;12x9;abc",
            "ve1;12x9;0.98;1,2,3", "ve1;12x9;0.98;99,2,1,1,1", "ve1;12x9;0.98;1,2,-1,1,1", "ve1;12x9;0.98;1,2,NaN,1,1")) {
            assertNull(bad, VeLearner.decode(bad, profileVe))
        }
        assertNotNull(VeLearner.decode("ve1;12x9;0.98", profileVe))      // tabela vazia é válida
    }
}
