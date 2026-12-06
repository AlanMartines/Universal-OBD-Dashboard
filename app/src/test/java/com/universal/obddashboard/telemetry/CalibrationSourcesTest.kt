package com.universal.obddashboard.telemetry

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** Fator da velocidade por fonte, ganho aprendido da bateria e altitude acertada devagar pelo GPS. */
class CalibrationSourcesTest {

    /** Anda [km] firmes a [carKmh] (leituras a cada [everyMs]) com o GPS dando [gpsKmh]. */
    private fun SpeedCalibrator.run(carKmh: Double, gpsKmh: Double, km: Double, fromCan: Boolean, everyMs: Long, start: Long = 0L): Long {
        var t = start
        val end = start + (km / carKmh * 3600_000).toLong()
        while (t < end) {
            t += 200
            val carAt = t - t % everyMs
            update(t, 0.2, carKmh, carAt, gpsKmh, 5f, t, 0.0, fromCan)
        }
        return t
    }

    @Test fun eachSpeedSourceHasItsOwnFactor() {
        val c = SpeedCalibrator()
        var t = c.run(60.0, 62.2, 6.0, fromCan = true, everyMs = 100)
        assertEquals(1.037, c.factorFor(true)!!, 0.002)
        assertNull("o OBD ainda não aprendeu", c.factorFor(false))
        t = c.run(59.5, 62.2, 6.0, fromCan = false, everyMs = 1000, start = t)
        assertEquals(62.2 / 59.5, c.factorFor(false)!!, 0.002)
        assertEquals(1.037, c.factorFor(true)!!, 0.002)
        assertEquals("em uso: a última fonte", c.factorFor(false), c.factor)
        // Salva e lê; o formato antigo (só o OBD) continua sendo lido
        val back = SpeedCalibrator(SpeedCalibrator.State.decode(c.state.encode()))
        assertEquals(1.037, back.factorFor(true)!!, 0.002)
        val old = SpeedCalibrator.State.decode("10.0;10.4")!!
        assertEquals(0.0, old.canKm, 0.0)
        assertEquals(1.04, SpeedCalibrator(old).factorFor(false)!!, 1e-9)
    }

    @Test fun imprecisGpsSpeedDoesNotCount() {
        val c = SpeedCalibrator()
        var t = 0L
        while (t < 600_000) {
            t += 200
            c.update(t, 0.2, 60.0, t, 62.0, 5f, t, 0.0, true, gpsSpeedAccuracyMps = 2f)
        }
        assertEquals(0.0, c.learnedKm, 0.0)
    }

    @Test fun batteryGainIsLearnedWithTheEngineRunning() {
        val b = BatteryWatch()
        repeat(1000) { b.update(13.6, null, null, 14.0, engineOn = true, dtS = 0.2) }
        assertEquals(14.0 / 13.6, b.gainAuto!!, 0.002)
        val off = BatteryWatch()
        repeat(1000) { off.update(12.3, null, null, 12.6, engineOn = false, dtS = 0.2) }
        assertNull("motor desligado não conta", off.gainAuto)
    }

    @Test fun altitudeStartsFromTheAverageAndThenMovesSlowly() {
        val a = Altimeter()
        a.onPressure(0, 1013.25)
        // Os primeiros fixes oscilam ±6 m em torno de 500 m: a média, não o primeiro
        repeat(30) { i -> a.onGps(if (i % 2 == 0) 506.0 else 494.0, 4f) }
        assertEquals(500.0, a.altitudeM!!, 0.5)
        // Um fix ruim (vAcc 20 m) 50 m acima quase não mexe
        a.onGps(550.0, 20f)
        assertEquals(500.0, a.altitudeM!!, 0.1)
        assertNotNull(a.baroAltitudeM)
    }
}
