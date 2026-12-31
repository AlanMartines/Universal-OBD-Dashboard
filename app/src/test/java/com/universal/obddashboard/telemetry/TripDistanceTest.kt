package com.universal.obddashboard.telemetry

import org.junit.Assert.assertEquals
import org.junit.Test

/** Distância da viagem com um buraco no GPS: o trecho entra uma vez só. Coordenadas genéricas (só a longitude anda). */
class TripDistanceTest {

    /** 1° de longitude no equador ≈ 111,32 km; aqui, metros = Δlongitude × 111 320. */
    private fun acc() = TripAccumulator(1, 0, "p", obdSpeedFactor = 1.0) { a, b -> (b.longitude - a.longitude) * 111_320.0 }
    private fun fix(t: Long, lonM: Double) = GpsFix(0.0, lonM / 111_320.0, 72.0, 5f, 90f, t)

    @Test fun gapCountedByCarSpeedIsNotAddedAgainWhenGpsReturns() {
        val a = acc()
        a.onGpsFix(fix(0, 0.0))
        a.onGpsFix(fix(1_000, 20.0))                                   // 20 m pelo GPS
        // 60 s sem GPS a 72 km/h (20 m/s): 1200 m pela velocidade do carro
        for (s in 1..60) a.onTick(1_000L + s * 1_000, 1.0, 72.0, null, 2000.0, null, null, null)
        a.onGpsFix(fix(62_000, 1_240.0))                               // volta 1220 m adiante
        assertEquals(0.02 + 60 * 20 / 1000.0 - 0.1, a.distanceKm, 0.001) // os 5 primeiros s do buraco ainda valem como GPS recente
    }

    @Test fun withoutCarSpeedTheGpsChordStillCoversTheGap() {
        val a = acc()
        a.onGpsFix(fix(0, 0.0))
        for (s in 1..60) a.onTick(s * 1_000L, 1.0, null, null, 2000.0, null, null, null)
        a.onGpsFix(fix(61_000, 1_220.0))
        assertEquals(1.22, a.distanceKm, 1e-9)
    }
}
