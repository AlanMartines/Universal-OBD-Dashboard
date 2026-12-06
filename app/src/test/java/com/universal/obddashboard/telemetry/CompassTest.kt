package com.universal.obddashboard.telemetry

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

/** O módulo vai torto, com "ferro" do carro e declinação: a bússola tem que acertar só com o GPS como referência. */
class CompassTest {
    private fun unit(v: DoubleArray): DoubleArray { val l = sqrt(v.sumOf { it * it }); return DoubleArray(3) { v[it] / l } }
    private fun dot(a: DoubleArray, b: DoubleArray) = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
    private fun cross(a: DoubleArray, b: DoubleArray) =
        doubleArrayOf(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])

    private val up = unit(doubleArrayOf(0.1, 0.95, 0.3))
    private val fwd = unit(doubleArrayOf(0.8, -0.1, 0.5).let { v -> val k = dot(v, up); DoubleArray(3) { v[it] - k * up[it] } })
    private val left = cross(up, fwd)

    /** Declinação (o norte magnético fica 14° a oeste do geográfico) e o ferro do carro (µT, eixos do carro). */
    private val declination = -14.0
    private val iron = doubleArrayOf(12.0, -7.0, 20.0)

    /**
     * O que o magnetômetro lê com o carro apontando [heading] (rumo verdadeiro). [soft] acrescenta ferro mole (o campo
     * horizontal vira uma elipse levemente torta); [distortDeg] entorta o rumo de um jeito que nenhum modelo linear
     * pega (amplitude de um desvio 3·ψ, como de um alto-falante perto).
     */
    private fun mag(heading: Double, soft: Boolean = false, distortDeg: Double = 0.0, h: Double = 22.0): DoubleArray {
        val a = Math.toRadians(heading - declination + distortDeg * sin(Math.toRadians(3 * heading)))
        var f = h * cos(a)
        var l = h * sin(a)
        if (soft) { val f0 = f; f = 1.12 * f0 + 0.08 * l; l = 0.08 * f0 + 0.93 * l }
        f += iron[0]
        l += iron[1]
        val u = 10.0 + iron[2]
        return DoubleArray(3) { f * fwd[it] + l * left[it] + u * up[it] }
    }

    private var t = 0L

    /**
     * Uma volta (ou o trecho [from] → [to]) devagar, a [dps] °/s, em reta para o GPS, com GPS bom. O rumo do GPS chega
     * atrasado: o que ele informa é o de [Compass.GPS_LAG_S] antes, como no carro.
     */
    private fun Compass.learn(
        from: Double = 0.0, to: Double = 360.0, dps: Double = 2.4,
        field: (Double) -> DoubleArray = { mag(it) },
    ) {
        var h = from
        while (h < to) {
            t += 200
            onGps(t, (h - dps * Compass.GPS_LAG_S).toFloat(), 30.0, 5f)
            onMag(t, field(h), dps)
            update(t, 30.0)
            h += dps * 0.2
        }
    }

    private fun Compass.learnCircle() = learn()

    /** Sem GPS (túnel), só a bússola: o rumo dela com o carro em [h] por [steps] leituras de 0,2 s. */
    private fun Compass.tunnel(h: Double, steps: Int = 20, field: (Double) -> DoubleArray = { mag(it) }): Double? {
        repeat(steps) {
            t += 200
            onGps(t, null, 30.0, 50f)
            onMag(t, field(h), 0.0)
            update(t, 30.0)
        }
        return headingDeg
    }

    /** Rumo médio guardado numa faixa da calibração. */
    private fun Compass.binBearing(i: Int) = calibration.bins[i]!!.let { Compass.norm(Math.toDegrees(atan2(it.sin, it.cos))) }

    @Test fun gpsWinsWhenMovingWithGoodFix() {
        val c = Compass()
        t += 200
        c.onGps(t, 77f, 40.0, 4f)
        c.update(t, 40.0)
        assertEquals(77.0, c.headingDeg!!, 0.01)
        assertEquals(Compass.SOURCE_GPS, c.source)
    }

    @Test fun gyroTurnsTheHeadingBetweenLateGpsFixes() {
        // Curva à direita de 20 °/s: o GPS só dá rumo a cada 1 s e ele vale para meio segundo antes
        fun run(gyro: Boolean): Double {
            val c = Compass()
            var true0 = 90.0
            val start = t
            var worst = 0.0
            repeat(25) { i ->
                t += 200
                val now = 90.0 + 20.0 * (t - start) / 1000.0
                true0 = now
                if (i % 5 == 0) c.onGps(t, (now - 20.0 * 0.5).toFloat(), 40.0, 4f)
                c.update(t, 40.0, if (gyro) -20.0 else null)
                if (i >= 5) worst = maxOf(worst, abs(((c.headingDeg!! - true0) % 360 + 540) % 360 - 180))
            }
            return worst
        }
        assertTrue("com o giroscópio acompanha a curva", run(gyro = true) < 3.0)
        assertTrue("sem ele, atrasa como antes", run(gyro = false) > 10.0)
    }

    @Test fun learnsFromGpsAndPointsRightWithoutIt() {
        val c = Compass()
        c.learnCircle()
        assertTrue(c.ready)
        assertTrue(c.progressPct >= 90)
        // Túnel: sem rumo do GPS, só a bússola
        for (h in listOf(5.0, 93.0, 181.0, 268.0, 333.0)) {
            val got = c.tunnel(h)
            assertEquals(Compass.SOURCE_MAG, c.source)
            assertEquals("rumo $h", 0.0, Compass.wrap(got!! - h), 2.0)
        }
        // A tabela sobrevive ao reinício do app
        val again = Compass(Compass.Calibration.decode(c.calibration.encode()))
        t += 200
        again.onMag(t, mag(140.0), 0.0)
        again.update(t, 0.0)
        assertEquals(140.0, again.headingDeg!!, 2.0)
    }

    @Test fun gpsLagIsAlignedWithTheMagnetometer() {
        // Virando sem parar a 2,4 °/s: casar o rumo atrasado com o campo de agora erraria 1,2° em todas as faixas
        val c = Compass()
        c.learnCircle()
        for (h in listOf(10.0, 100.0, 190.0, 280.0)) assertEquals("rumo $h", 0.0, Compass.wrap(c.tunnel(h)!! - h), 0.3)
    }

    @Test fun bearingSigmaComesFromAndroidOrFromSpeed() {
        assertEquals(4.0, Compass.bearingSigmaDeg(null, 30.0), 1e-9)          // 2 + 60/30
        assertEquals(6.0, Compass.bearingSigmaDeg(null, 15.0), 1e-9)          // 2 + 60/15
        assertEquals(2.5, Compass.bearingSigmaDeg(2.5f, 15.0), 1e-9)          // a do Android manda
        assertEquals(Compass.SIGMA_MIN_DEG, Compass.bearingSigmaDeg(0.3f, 80.0), 1e-9)
        assertEquals(6.0, Compass.bearingSigmaDeg(0f, 15.0), 1e-9)            // 0 = o Android não sabe
    }

    @Test fun preciseBearingsWeighMoreInTheBin() {
        // Carro reto a 42°; metade dos rumos do GPS vêm 7° tortos, mas com precisão ruim (15°) informada pelo Android
        val c = Compass()
        repeat(60) { i ->
            t += 200
            val bad = i % 2 == 1
            c.onGps(t, if (bad) 49f else 42f, 40.0, 5f, bearingAccuracyDeg = if (bad) 15f else 1.5f)
            c.onMag(t, mag(42.0), 0.0)
        }
        assertEquals(42.0, c.binBearing(4), 0.2)   // sem peso daria 45,5°
        // Sem a precisão do Android: devagar (13 km/h, σ 6,6°) pesa menos que rápido (80 km/h, σ 2,75°)
        val d = Compass()
        repeat(60) { i ->
            t += 200
            val slow = i % 2 == 1
            d.onGps(t, if (slow) 49f else 42f, if (slow) 13.0 else 80.0, 5f)
            d.onMag(t, mag(42.0), 0.0)
        }
        val got = d.binBearing(4)
        assertTrue("faixa em $got", got > 42.6 && got < 43.5)   // ponderado: 43,0°; sem peso, 45,5°
    }

    @Test fun roundTripIsEnoughForTheLinearModel() {
        // Só uma ida e volta numa avenida levemente curva (8 faixas), com ferro mole: o modelo linear já dá o rumo
        val field = { h: Double -> mag(h, soft = true) }
        val c = Compass()
        c.learn(20.0, 60.0, 1.0, field)
        assertFalse("só a ida", c.ready)
        c.learn(60.0, 200.0, 15.0, field)   // retorno: curva rápida, não entra na tabela
        c.learn(200.0, 240.0, 1.0, field)
        assertTrue("faixas ${c.calibration.bins.count { it != null && it.n >= Compass.BIN_MIN_N }}", c.ready)
        assertEquals(Compass.METHOD_LINEAR, c.method)
        assertTrue("${c.progressPct}%", c.progressPct in 15..30)
        // Inclusive nas direções que ainda não viu
        for (h in listOf(40.0, 220.0, 130.0, 310.0)) assertEquals("rumo $h", 0.0, Compass.wrap(c.tunnel(h, field = field)!! - h), 1.0)
    }

    @Test fun quarterCircleIsNotEnough() {
        val c = Compass()
        c.learn(0.0, 85.0, 2.0)
        assertFalse(c.ready)
        assertNull(c.method)
        assertTrue(c.progressPct in 1..99)
    }

    @Test fun halfACircleIsEnoughForTheLinearModelButNotForTheCircle() {
        val c = Compass()
        c.learn(0.0, 170.0, 2.0)
        assertTrue(c.ready)
        assertEquals(Compass.METHOD_LINEAR, c.method)
        assertEquals(0.0, Compass.wrap(c.tunnel(260.0)!! - 260.0), 1.0)
    }

    @Test fun circleWithTableWinsWhenTheDistortionIsNotLinear() {
        val field = { h: Double -> mag(h, distortDeg = 6.0) }
        val c = Compass()
        c.learn(field = field)
        assertTrue(c.ready)
        assertEquals(Compass.METHOD_CIRCLE, c.method)
        var worst = 0.0
        for (h in listOf(15.0, 75.0, 135.0, 195.0, 255.0, 315.0)) worst = maxOf(worst, abs(Compass.wrap(c.tunnel(h, field = field)!! - h)))
        assertTrue("pior erro $worst°", worst < 2.0)
        // Sem a tabela, o rumo erraria até 6°: o círculo com tabela é mesmo o melhor aqui
        val clean = Compass()
        clean.learn()
        assertEquals(Compass.METHOD_LINEAR, clean.method)
    }

    @Test fun disturbedReadingsAreIgnoredWithoutGps() {
        val c = Compass()
        c.learnCircle()
        assertEquals(100.0, c.tunnel(100.0)!!, 1.0)
        assertFalse(c.magDisturbed)
        // Caminhão passando (2 s): o campo horizontal 30% mais forte, puxando para 130°
        val strong = { h: Double -> val m = mag(h); val base = mag(h, h = 0.0); DoubleArray(3) { base[it] + (m[it] - base[it]) * 1.3 } }
        c.tunnel(100.0, steps = 10) { strong(130.0) }
        assertTrue(c.magDisturbed)
        assertEquals(100.0, c.headingDeg!!, 1.0)
        c.tunnel(100.0, steps = 2)
        assertFalse(c.magDisturbed)
        // Fora do plano: 5 µT na vertical do carro, puxando para 160°
        c.tunnel(100.0, steps = 10) { mag(160.0).let { m -> DoubleArray(3) { m[it] + 5.0 * up[it] } } }
        assertTrue(c.magDisturbed)
        assertEquals(100.0, c.headingDeg!!, 1.0)
        // Leitura boa de novo: volta a valer
        assertEquals(200.0, c.tunnel(200.0)!!, 1.0)
        assertFalse(c.magDisturbed)
        // Com GPS, a porteira não age (o GPS é quem manda e a tabela confere)
        t += 200
        c.onGps(t, 200f, 30.0, 5f)
        c.onMag(t, strong(200.0), 0.0)
        assertFalse(c.magDisturbed)
    }

    @Test fun expectedFieldRejectsAFitWithTheWrongRadius() {
        val far = Compass().apply { expectedHorizontalUt = 60.0 }
        far.learnCircle()
        assertFalse("raio 22 µT para 60 esperados", far.ready)
        val near = Compass().apply { expectedHorizontalUt = 25.0 }
        near.learnCircle()
        assertTrue(near.ready)
        near.expectedHorizontalUt = 8.0
        assertFalse("raio acima de 2× o esperado", near.ready)
        near.expectedHorizontalUt = null
        assertTrue(near.ready)
    }

    @Test fun forgettingKeepsThePreviousUntilTheNewIsReady() {
        val c = Compass()
        c.learnCircle()
        c.reset()
        assertFalse(c.ready)
        assertTrue(c.usingPrevious)
        assertEquals(140.0, c.tunnel(140.0)!!, 1.0)
        assertEquals(Compass.SOURCE_MAG, c.source)
        // Salva e volta com a anterior
        val saved = Compass.Calibration.decode(c.calibration.encode())!!
        assertNotNull(saved.previous)
        assertFalse(saved.ready)
        val again = Compass(saved)
        assertTrue(again.usingPrevious)
        assertEquals(250.0, again.tunnel(250.0)!!, 1.0)
        // Esquecer de novo antes da nova ficar pronta mantém a mesma anterior
        again.reset()
        assertTrue(again.usingPrevious)
        // A nova ficou pronta: a anterior sai
        again.learnCircle()
        assertTrue(again.ready)
        assertFalse(again.usingPrevious)
        assertNull(again.calibration.previous)
    }

    @Test fun readsTheOldSavedFormat() {
        val c = Compass()
        c.learnCircle()
        // Formato de antes: 6 números por faixa (sem o peso) e sem a calibração anterior
        val old = c.calibration.bins.joinToString("|") { b ->
            if (b == null) "" else (b.mag.toList() + listOf(b.sin, b.cos, b.n.toDouble())).joinToString(",") { "%.4f".format(java.util.Locale.ROOT, it) }
        }
        val cal = Compass.Calibration.decode(old)!!
        assertNull(cal.previous)
        assertTrue(cal.ready)
        assertEquals(minOf(cal.bins.first { it != null }!!.n.toDouble(), Compass.BIN_MAX_W), cal.bins.first { it != null }!!.w, 1e-9)
        assertEquals(300.0, Compass(cal).tunnel(300.0)!!, 1.0)
        assertNull(Compass.Calibration.decode("lixo"))
    }

    @Test fun stoppedKeepsTheLastGpsHeadingForAWhile() {
        val c = Compass()
        t += 200
        c.onGps(t, 200f, 30.0, 5f)
        c.update(t, 30.0)
        t += 10_000
        c.onGps(t, null, 0.0, 5f)
        c.update(t, 0.0)
        assertEquals(200.0, c.headingDeg!!, 0.01)
        t += Compass.GPS_HOLD_MS
        c.update(t, 0.0)
        assertNull(c.headingDeg)
    }

    @Test fun withoutGyroUsesTheGpsTurnRate() {
        val c = Compass()
        var h = 0.0
        while (h < 360) {
            t += 200
            c.onGps(t, h.toFloat(), 30.0, 5f)
            c.onMag(t, mag(h), null)
            h += 0.5
        }
        assertTrue(c.ready)
    }

    @Test fun movedModuleStartsOver() {
        val c = Compass()
        c.learnCircle()
        assertTrue(c.ready)
        // Módulo virado: a leitura não bate mais com o GPS, por mais de um minuto andando reto
        repeat(400) {
            t += 200
            c.onGps(t, 90f, 40.0, 5f)
            val m = mag(270.0)
            c.onMag(t, doubleArrayOf(m[1], m[2], m[0]), 0.0)
        }
        assertFalse(c.ready)
        // A calibração antiga também não vale mais: sem GPS, a bússola não dá rumo
        assertFalse(c.usingPrevious)
        t += Compass.GPS_HOLD_MS
        assertNull(c.tunnel(90.0))
    }

    @Test fun cardinalPointsInPortuguese() {
        assertEquals("N", Compass.cardinal(359.0))
        assertEquals("NE", Compass.cardinal(45.0))
        assertEquals("L", Compass.cardinal(92.0))
        assertEquals("SO", Compass.cardinal(225.0))
        assertEquals("O", Compass.cardinal(268.0))
        assertTrue(abs(Compass.wrap(350.0 - 10.0) + 20.0) < 1e-9)
    }
}
