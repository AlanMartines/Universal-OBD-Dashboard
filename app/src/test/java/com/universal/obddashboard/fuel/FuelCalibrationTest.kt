package com.universal.obddashboard.fuel

import com.universal.obddashboard.db.FuelSample
import com.universal.obddashboard.fuel.FuelCalibration.Check
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FuelCalibrationTest {

    @Test fun integratesSkippingGapsAndNulls() {
        // 1 h a 6 L/h amostrado a cada 2 s, com uma lacuna de 5 min e amostras sem consumo
        val samples = (0..1800).map { FuelSample(it * 2000L, if (it % 100 == 0) null else 6.0) } +
            (0..150).map { FuelSample(3_900_000L + it * 2000L, 6.0) }
        // 1 h + 5 min, menos 18 trechos de 2 s com amostra nula; a lacuna entre os blocos não conta
        assertEquals(6.0 + 0.5 - 18 * 2 * 6.0 / 3600, FuelCalibration.integrateLiters(samples), 1e-6)
    }

    @Test fun litersByMinuteSplitsTheSameIntegral() {
        // 3 min a 6 L/h, uma amostra a cada 2 s, começando no meio de um minuto
        val samples = (0..90).map { FuelSample(90_000L + it * 2000L, 6.0) }
        val byMinute = FuelCalibration.litersByMinute(samples)
        assertEquals(listOf(60_000L, 120_000L, 180_000L, 240_000L), byMinute.keys.toList())
        assertEquals(FuelCalibration.integrateLiters(samples), byMinute.values.sum(), 1e-12)
        assertEquals(0.3, byMinute.values.sum(), 1e-9)
        // Cada amostra conta no minuto em que chegou: 30 trechos de 2 s num minuto cheio
        assertEquals(30 * 2 * 6.0 / 3600, byMinute[120_000L]!!, 1e-12)
    }

    private fun c(from: Long, real: Double, est: Double) = Check(from, from + 1, real, est)

    @Test fun suggestsAfterThreeGoodIntervalsIgnoringOutliers() {
        // Ida da viagem de teste (real × estimado) e um intervalo com o etanol errado (+42%)
        val checks = listOf(c(1, 32.2, 31.6), c(2, 37.4, 37.5), c(3, 31.6, 45.0), c(4, 31.4, 32.4))
        val r = FuelCalibration.evaluate(checks, 1.0, since = 0)
        assertEquals(3, r.used.size)
        assertEquals(1, r.ignored.size)
        assertNull("desvio < 1%: não precisa", r.suggestedFactor)
        val off = FuelCalibration.evaluate(listOf(c(1, 30.0, 33.0), c(2, 30.0, 33.6), c(3, 30.0, 32.4)), 1.0, 0)
        assertEquals(30.0 * 3 / 99.0, off.suggestedFactor!!, 1e-9)       // app 10% acima → fator 0,909
        assertEquals(0.1, off.deviation!!, 1e-9)
    }

    @Test fun onlyIntervalsAfterTheLastChangeCount() {
        val checks = listOf(c(1, 30.0, 33.0), c(2, 30.0, 33.0), c(10, 30.0, 30.3), c(11, 30.0, 30.0))
        val r = FuelCalibration.evaluate(checks, 0.909, since = 10)
        assertEquals(2, r.used.size)
        assertEquals(1, r.missing)
        assertNull(r.suggestedFactor)
    }

    // ---------------- Por combustível

    @Test
    fun fuelClassFollowsTheTankMix() {
        assertEquals(FuelCalibration.Fuel.GASOLINE, FuelCalibration.fuelOf(0.0))
        assertEquals(FuelCalibration.Fuel.GASOLINE, FuelCalibration.fuelOf(49.9))
        assertEquals(FuelCalibration.Fuel.ETHANOL, FuelCalibration.fuelOf(50.0))
        assertEquals(FuelCalibration.Fuel.ETHANOL, FuelCalibration.fuelOf(100.0))
    }

    @Test
    fun ethanolUsesItsOwnCorrectionOrFollowsGasoline() {
        val sem = FuelCalibration.Corrections(gasoline = 1.02)
        assertEquals(1.02, sem.forTank(0.0), 1e-9)
        assertEquals(1.02, sem.forTank(80.0), 1e-9)             // etanol sem correção própria: a da gasolina
        val com = FuelCalibration.Corrections(gasoline = 1.02, ethanol = 0.95)
        assertEquals(1.02, com.forTank(30.0), 1e-9)
        assertEquals(0.95, com.forTank(80.0), 1e-9)
    }

    // ---------------- Estimativa combinada (Kalman)

    private val day = 86_400_000L
    private fun t(d: Int, real: Double, est: Double) = Check(d * day, (d + 7) * day, real, est)

    @Test fun rawLitersUndoTheFactorInEffect() {
        assertEquals(30.0, FuelCalibration.rawLiters(Check(0, 1, 31.0, 30.6), 1.02), 1e-9)
    }

    @Test fun combinedConvergesWithShrinkingUncertainty() {
        // App 2 % abaixo da bomba (bruto), fator atual 1: reais = 1,02 × bruto, com ±1 % de ruído
        val checks = listOf(t(0, 35.7 * 1.01, 35.0), t(8, 30.6 * 0.99, 30.0), t(16, 40.8, 40.0), t(24, 35.7 * 1.005, 35.0))
        val one = FuelCalibration.combine(checks.take(1), 1.0, since = 0)
        val all = FuelCalibration.combine(checks, 1.0, since = 0)
        assertEquals(4, all.used.size)
        assertEquals(1.02, all.factor, 0.006)
        assertTrue("mais tanques, menos incerteza", all.sigma < one.sigma)
        assertTrue(all.uncertaintyPct in 0.4..0.9)
        assertEquals(1.96 * all.uncertaintyPct, all.uncertainty95Pct, 1e-12)
        assertNull("um intervalo só não sugere", one.suggestedFactor)
        assertEquals(all.factor, all.suggestedFactor!!, 0.0)
    }

    @Test fun combinedWorksOnRawLitersWhenACorrectionIsApplied() {
        // Mesmo carro, mas os litros gravados já vieram × 1,02: o bruto é o mesmo e o fator total também
        val raw = listOf(t(0, 35.7, 35.0), t(8, 30.6, 30.0), t(16, 40.8, 40.0))
        val corrected = raw.map { it.copy(estimatedL = it.estimatedL * 1.02) }
        val a = FuelCalibration.combine(raw, 1.0, since = 0)
        val b = FuelCalibration.combine(corrected, 1.02, since = 0)
        assertEquals(a.factor, b.factor, 1e-12)
        assertNotNull(a.suggestedFactor)
        assertNull("já está no fator certo", b.suggestedFactor)
    }

    @Test fun biggerIntervalsWeighMore() {
        // Dois intervalos discordantes: o de 40 L puxa mais que o de 20 L
        val r = FuelCalibration.combine(listOf(t(0, 20.0 * 1.04, 20.0), t(8, 40.0, 40.0)), 1.0, since = 0)
        assertTrue(r.factor < 1.02)
        assertTrue(r.factor > 1.0)
    }

    @Test fun combinedSetsAsideOutliersAndUnknownFactors() {
        val checks = listOf(
            t(0, 35.0, 35.0), t(8, 35.0, 35.2), t(16, 35.0, 34.9),
            t(24, 35.0, 31.0),                       // 11 % fora: tanque mal cheio, passa no filtro grosso mas não no de σ
            t(32, 35.0, 50.0),                       // 30 % fora: filtro grosso
        )
        val r = FuelCalibration.combine(checks, 1.0, since = 0)
        assertEquals(3, r.used.size)
        assertEquals(2, r.ignored.size)
        assertEquals(1.0, r.factor, 0.003)
        assertNull(r.suggestedFactor)
        // Intervalos antes da última mudança do fator: o da época não ficou guardado
        val after = FuelCalibration.combine(checks, 1.0, since = 16 * day)
        assertEquals(2, after.unknownFactor.size)
        // Com o histórico do fator, entram pelo bruto
        val hist = FuelCalibration.combine(checks.take(3).map { it.copy(estimatedL = it.estimatedL * 0.95) }, 1.0) { 0.95 }
        assertEquals(1.0, hist.factor, 0.003)
    }

    @Test fun kmWithoutCaptureGetTheRecordedAverage() {
        // 449 km no hodômetro, 397 gravados com 31,4 L: os 52 km sem captura ganham 52 × 31,4 / 397
        assertEquals(31.4 + 52 * 31.4 / 397, FuelCalibration.withUncovered(31.4, 449.0, 397.0, false), 1e-9)
        assertEquals(31.4, FuelCalibration.withUncovered(31.4, 405.0, 397.0, false), 1e-9)   // 8 km < 5 %: não conta
        assertEquals(31.4, FuelCalibration.withUncovered(31.4, 449.0, 397.0, true), 1e-9)    // viagens apagadas: fica
        assertEquals(0.0, FuelCalibration.withUncovered(0.0, 449.0, 0.0, false), 1e-9)       // nada gravado
    }
}
