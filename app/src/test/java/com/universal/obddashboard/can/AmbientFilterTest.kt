package com.universal.obddashboard.can

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class AmbientFilterTest {

    private fun v(t: Double, p: Double) = mapOf(Slcan.CABIN_TEMP to t, Slcan.CABIN_PRESSURE to p)

    /** Passa as leituras, uma por segundo a partir de [start], e devolve quais valeram. */
    private fun AmbientFilter.run(vararg r: Pair<Double, Double>, start: Long = 1_000L): List<Boolean> =
        r.mapIndexed { i, (t, p) -> accept(v(t, p), start + i * 1000L) != null }

    @Test fun normalReadingsPassAfterTheFirstPair() {
        val f = AmbientFilter()
        val ok = f.run(29.2 to 945.5, 29.2 to 945.6, 29.3 to 945.4, 29.4 to 944.9, 29.5 to 944.2)
        assertEquals(listOf(false, true, true, true, true), ok)
        assertEquals(1, f.rejected)
    }

    @Test fun spikesLikeFirmware23To27AreDropped() {
        // Trecho real de uma viagem com o firmware 2.3 (06/12): começa num pico e alterna picos e leituras boas
        val f = AmbientFilter()
        val ok = f.run(
            60.2 to 975.32, 75.72 to 1072.1, 29.16 to 945.54, 91.22 to 1051.57, 44.67 to 987.67,
            60.2 to 975.31, 75.73 to 1072.12, 29.17 to 945.49, 29.16 to 945.45, 29.17 to 945.53,
            60.2 to 975.2, 75.71 to 1072.02, 29.17 to 945.55, 29.19 to 945.56,
        )
        assertEquals(
            listOf(false, false, false, false, false, false, false, false, true, true, false, false, true, true),
            ok,
        )
    }

    @Test fun realStepIsAcceptedAfterThreeAgreeingReadings() {
        val f = AmbientFilter()
        f.run(30.0 to 950.0, 30.0 to 950.0)
        // Degrau verdadeiro (sensor trocado de lugar, por exemplo): três leituras que concordam passam a valer
        val ok = f.run(40.0 to 960.0, 40.1 to 960.2, 40.1 to 960.1, 40.2 to 960.3, start = 3_000L)
        assertEquals(listOf(false, false, true, true), ok)
    }

    @Test fun slowClimbPasses() {
        val f = AmbientFilter()
        // Serra rápida: ~1 hPa por segundo
        val ok = f.run(*Array(30) { i -> 25.0 to 950.0 - i * 1.0 })
        assertEquals(29, ok.count { it })
    }

    @Test fun longGapStartsOverWithoutTrustingTheFirstReading() {
        val f = AmbientFilter()
        f.run(30.0 to 950.0, 30.0 to 950.0)
        // 20 s sem leitura (ESP32 reconectando): a referência recomeça e o primeiro valor espera o par
        assertNull(f.accept(v(80.0, 1060.0), 22_000L))
        assertNull(f.accept(v(31.0, 949.0), 23_000L))
        assertNotNull(f.accept(v(31.0, 949.1), 24_000L))
    }

    @Test fun lineWithoutBothValuesPassesUntouched() {
        val only = mapOf(Slcan.CABIN_TEMP to 30.0)
        assertEquals(only, AmbientFilter().accept(only, 1_000L))
    }
}
