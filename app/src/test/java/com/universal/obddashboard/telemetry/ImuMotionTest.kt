package com.universal.obddashboard.telemetry

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

/** O módulo vai torto de propósito: a orientação tem que sair só do uso (paradas, arrancadas e frenagens). */
class ImuMotionTest {
    private fun unit(v: DoubleArray): DoubleArray { val l = sqrt(v.sumOf { it * it }); return DoubleArray(3) { v[it] / l } }
    private fun dot(a: DoubleArray, b: DoubleArray) = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
    private fun cross(a: DoubleArray, b: DoubleArray) =
        doubleArrayOf(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])

    // Eixos do carro (frente, esquerda, cima) escritos nos eixos do módulo
    private val up = unit(doubleArrayOf(0.1, 0.95, 0.3))
    private val fwd = unit(doubleArrayOf(0.8, -0.1, 0.5).let { v -> val k = dot(v, up); DoubleArray(3) { v[it] - k * up[it] } })
    private val left = cross(up, fwd)

    /** Força específica (o que o acelerômetro mede) dada nos eixos do carro, em g. */
    private fun sensor(f: Double, l: Double, u: Double) = DoubleArray(3) { f * fwd[it] + l * left[it] + u * up[it] }

    private var t = 0L
    private var speed = 0.0
    /** Desvio do giroscópio do módulo (°/s, eixos do módulo): zero nos testes antigos. */
    private var bias = DoubleArray(3)
    /** Intervalo da velocidade do OBD: 250 ms nos testes antigos; o ELM real manda mais ou menos 1 vez por segundo. */
    private var speedEveryMs = 250L

    /** Anda [s] segundos com a velocidade mudando [kmhPerS], com a força nos eixos do carro; velocidade a cada [speedEveryMs], sensor a cada 200 ms. */
    private fun ImuMotion.drive(s: Double, kmhPerS: Double, f: Double, l: Double, u: Double, peak: Double = 0.02, yawDps: Double = 0.0) {
        val end = t + (s * 1000).toLong()
        while (t < end) {
            t += 50
            speed = (speed + kmhPerS * 0.05).coerceAtLeast(0.0)
            if (t % speedEveryMs == 0L) onSpeed(t, Math.round(speed).toDouble())   // OBD em km/h inteiros
            if (t % 200 == 0L) update(t, 0.2, sensor(f, l, u), DoubleArray(3) { up[it] * yawDps + bias[it] }, peak)
        }
    }

    private fun learned(): ImuMotion {
        val m = ImuMotion()
        m.drive(5.0, 0.0, 0.0, 0.0, 1.0)
        assertEquals("parado aprende o cima", 1, m.stage)
        val a = 7.0 / 3.6 / ImuMotion.G
        repeat(2) {
            m.drive(9.0, 7.0, a, 0.0, 1.0)      // arrancada
            m.drive(8.0, -7.0, -a, 0.0, 1.0)    // frenagem
        }
        return m
    }

    @Test fun gyroBiasOfTheBenchModuleIsMeasuredAndRemoved() {
        // Desvio medido na bancada (13/11/2026): parado, o giro total passa de 3 °/s
        bias = doubleArrayOf(1.8, -3.0, -2.3)
        val m = learned()
        assertEquals("calibra mesmo com o desvio", 2, m.stage)
        val b = m.gyroBiasDps!!
        for (i in 0..2) assertEquals(bias[i], b[i], 0.05)
        // Reta: giro perto de zero, sem curva falsa
        m.drive(4.0, 0.0, 0.0, 0.0, 1.0)
        m.drive(3.0, 0.0, 0.0, 0.0, 1.0)
        assertEquals(0.0, m.yawDps!!, 0.2)
        // Curva à esquerda de 10 °/s
        speed = 40.0
        m.drive(3.0, 0.0, 0.0, 40 / 3.6 * Math.toRadians(10.0) / ImuMotion.G, 1.0, yawDps = 10.0)
        assertEquals(10.0, m.yawDps!!, 0.3)
    }

    @Test fun noYawBeforeTheBiasIsKnown() {
        bias = doubleArrayOf(1.8, -3.0, -2.3)
        val m = ImuMotion()
        speed = 40.0
        m.drive(3.0, 0.0, 0.0, 0.0, 1.0)
        assertNull(m.yawDps)
    }

    @Test fun savedBiasShowsTheYawFromTheStartOfTheNextTrip() {
        // Volta de 01/12/2026: sem parada quieta no começo, as curvas só apareceram 8 minutos depois da partida
        bias = doubleArrayOf(1.0, -2.4, -1.6)
        val cal = learned().calibration!!
        assertEquals(3, cal.gyroBias!!.size)
        val next = ImuMotion(ImuMotion.Calibration.decode(cal.encode()))
        speed = 40.0
        next.drive(3.0, 0.0, 0.0, 40 / 3.6 * Math.toRadians(10.0) / ImuMotion.G, 1.0, yawDps = 10.0)
        assertEquals("giro já na saída, sem parar", 10.0, next.yawDps!!, 0.3)
        // O chip mudou um pouco com a temperatura: a primeira parada corrige
        bias = doubleArrayOf(1.6, -2.0, -1.2)
        speed = 0.0
        next.drive(30.0, 0.0, 0.0, 0.0, 1.0)
        for (i in 0..2) assertEquals(bias[i], next.gyroBiasDps!![i], 0.1)
        // Calibração salva antes desta versão (sem o desvio): continua valendo, e o giro espera a parada
        val old = ImuMotion.Calibration.decode(cal.copy(gyroBias = null).encode())!!
        assertNull(old.gyroBias)
        assertNull(ImuMotion(old).gyroBiasDps)
    }

    /**
     * Andando reto a 50 km/h, o carro inclina de [p0] a [p1] graus de frente e de [r0] a [r1] de lado em [s] segundos: o
     * acelerômetro vê a gravidade mudar e o giroscópio vê o giro (nariz para cima é giro negativo em torno da esquerda;
     * o lado esquerdo subindo, positivo em torno da frente).
     */
    private fun ImuMotion.tilt(s: Double, p0: Double, p1: Double, r0: Double, r1: Double) {
        val start = t
        val end = t + (s * 1000).toLong()
        val pr = (p1 - p0) / s
        val rr = (r1 - r0) / s
        while (t < end) {
            t += 50
            if (t % speedEveryMs == 0L) onSpeed(t, 50.0)
            if (t % 200 == 0L) {
                val k = (t - start) / 1000.0 / s
                val f = sin(Math.toRadians(p0 + (p1 - p0) * k))
                val l = sin(Math.toRadians(r0 + (r1 - r0) * k))
                update(t, 0.2, sensor(f, l, sqrt(1 - f * f - l * l)), DoubleArray(3) { -pr * left[it] + rr * fwd[it] + bias[it] }, 0.02)
            }
        }
    }

    @Test fun gyroMakesTheTiltFollowAtOnce() {
        val m = learned()
        speed = 50.0
        m.drive(15.0, 0.0, 0.0, 0.0, 1.0)   // reta até a leitura assentar depois da última frenagem
        assertEquals(0.0, m.pitchDeg!!, 0.5)
        // Subida de 6° e inclinação lateral de 4° em 0,4 s: só com o acelerômetro (2,5 s de filtro), mal sairia do zero
        m.tilt(0.4, 0.0, 6.0, 0.0, 4.0)
        assertEquals("frente na hora", 6.0, m.pitchDeg!!, 1.0)
        assertEquals("lado na hora", 4.0, m.rollDeg!!, 1.0)
        // Parado na nova inclinação, o acelerômetro confirma: nada escorrega
        m.tilt(5.0, 6.0, 6.0, 4.0, 4.0)
        assertEquals(6.0, m.pitchDeg!!, 0.5)
        assertEquals(4.0, m.rollDeg!!, 0.5)
        // E volta na hora
        m.tilt(0.4, 6.0, 0.0, 4.0, 0.0)
        assertEquals(0.0, m.pitchDeg!!, 1.0)
        assertEquals(0.0, m.rollDeg!!, 1.0)
    }

    @Test fun aTurnOnACamberedRoadDoesNotTiltTheCar() {
        // Viagem de 27/11/2026: curvas de uns 23 °/s numa pista com caimento davam inclinação falsa de 10° a 25°
        val m = learned()
        speed = 20.0
        m.drive(15.0, 0.0, 0.0, 0.0, 1.0)
        val c = Math.toRadians(7.0)   // caimento: o lado esquerdo do carro 7° mais alto
        val u = DoubleArray(3) { sin(c) * left[it] + cos(c) * up[it] }       // a vertical de verdade, nos eixos do módulo
        val hl = DoubleArray(3) { cos(c) * left[it] - sin(c) * up[it] }      // a esquerda na horizontal
        fun run(s: Double, yawDps: Double) {
            val latG = (20 / 3.6) * Math.toRadians(yawDps) / ImuMotion.G   // força da curva para a esquerda
            val end = t + (s * 1000).toLong()
            while (t < end) {
                t += 50
                if (t % speedEveryMs == 0L) m.onSpeed(t, 20.0)
                if (t % 200 == 0L) m.update(t, 0.2, DoubleArray(3) { u[it] + hl[it] * latG }, DoubleArray(3) { u[it] * yawDps + bias[it] }, 0.02)
            }
        }
        run(12.0, 0.0)
        assertEquals("parado no caimento", 7.0, m.rollDeg!!, 1.0)
        // Curva de 23 °/s por 4 s em torno da vertical de verdade: a inclinação não muda
        run(4.0, 23.0)
        assertEquals("a curva não vira inclinação de frente", 0.0, m.pitchDeg!!, 1.0)
        assertEquals("nem de lado", 7.0, m.rollDeg!!, 1.5)
    }

    @Test fun gyroDriftIsPulledBackByTheAccelerometer() {
        val m = learned()
        speed = 50.0
        m.drive(15.0, 0.0, 0.0, 0.0, 1.0)
        // Desvio de 0,5 °/s aparece depois de medido (esquentou): em 20 s seriam 10°, mas o acelerômetro segura
        bias = DoubleArray(3) { -0.5 * left[it] }
        m.tilt(20.0, 0.0, 0.0, 0.0, 0.0)
        assertEquals(0.0, m.pitchDeg!!, 1.5)
    }

    @Test fun learnsMountingFromStopsAndSpeedChanges() {
        val m = learned()
        assertEquals("andando aprende a frente", 2, m.stage)
        val cal = m.calibration!!
        assertEquals(1.0, dot(cal.up.toDoubleArray(), up), 0.01)
        assertEquals(1.0, dot(cal.forward!!.toDoubleArray(), fwd), 0.02)
    }

    @Test fun slopeAccelerationAndLateral() {
        val m = learned()
        speed = 50.0
        // Subida de 5% em velocidade constante: o OBD não acusa aceleração, o que sobra é a rampa
        val s = 0.05 / sqrt(1 + 0.05 * 0.05)
        m.drive(15.0, 0.0, s, 0.0, sqrt(1 - s * s))
        assertEquals(5.0, m.slopePct!!, 0.6)
        assertEquals(0.0, m.accelG!!, 0.03)
        // Curva à esquerda, no plano: 0,3 g a 50 km/h é um giro de v·ω = 0,3 g. Antes, um trecho reto no plano (o
        // sensor do teste não gira ao sair da rampa: sem isso, o resto da rampa giraria junto com a curva e viraria
        // inclinação lateral, o que é o certo para uma curva em cima de uma rampa)
        m.drive(15.0, 0.0, 0.0, 0.0, 1.0)
        val yaw = Math.toDegrees(0.3 * ImuMotion.G / (50 / 3.6))
        m.drive(4.0, 0.0, 0.0, 0.3, 1.0, yawDps = yaw)
        assertEquals(0.3, m.lateralG!!, 0.03)
        assertEquals("curva não é inclinação", 0.0, m.rollDeg!!, 1.5)
        assertEquals(yaw, m.yawDps!!, 0.5)
        // Frenagem forte no plano
        m.drive(3.0, -15.0, -15.0 / 3.6 / ImuMotion.G, 0.0, 1.0)
        assertTrue(m.accelG!! < -0.3)
        assertTrue(m.maxBrakeG > 0.3)
        assertTrue(m.maxLateralG > 0.25)
    }

    @Test fun countsBumpsOncePerImpact() {
        val m = learned()
        speed = 40.0
        val before = m.bumps
        m.drive(0.4, 0.0, 0.0, 0.0, 1.0, peak = 0.7)   // duas linhas no mesmo buraco
        m.drive(2.0, 0.0, 0.0, 0.0, 1.0)
        m.drive(0.2, 0.0, 0.0, 0.0, 1.0, peak = 0.5)
        assertEquals(before + 2, m.bumps)
        speed = 0.0
        m.drive(0.2, 0.0, 0.0, 0.0, 1.0, peak = 0.9)   // parado (porta batendo) não conta
        assertEquals(before + 2, m.bumps)
    }

    @Test fun calibrationSurvivesRestartAndRemountResets() {
        val cal = learned().calibration!!
        val again = ImuMotion(ImuMotion.Calibration.decode(cal.encode()))
        assertEquals(2, again.stage)
        assertNull("sem leitura ainda", again.accelG)
        speed = 0.0
        again.drive(1.0, 0.0, 0.0, 0.0, 1.0)
        assertNotNull(again.slopePct)
        // Módulo remontado: parado, a gravidade aparece em outro eixo do módulo
        val m = ImuMotion(cal)
        val end = t + 12_000
        while (t < end) {
            t += 200
            m.onSpeed(t, 0.0)
            m.update(t, 0.2, doubleArrayOf(fwd[0], fwd[1], fwd[2]), DoubleArray(3), 0.0)
        }
        assertTrue("recomeça a aprender", m.stage < 2)
        assertNull(ImuMotion.Calibration.decode("lixo"))
    }

    @Test fun fineTrimShiftsTheTiltAndZeroUndoesIt() {
        val m = learned()
        speed = 0.0
        m.drive(5.0, 0.0, 0.0, 0.0, 1.0)
        assertEquals(0.0, m.pitchDeg!!, 0.3)
        // Ajuste fino: +2° na frente e −1,5° de lado, por cima do aprendido
        m.pitchTrimDeg = 2.0
        m.rollTrimDeg = -1.5
        m.drive(1.0, 0.0, 0.0, 0.0, 1.0)
        assertEquals(2.0, m.pitchDeg!!, 0.3)
        assertEquals(-1.5, m.rollDeg!!, 0.3)
        assertEquals(Math.tan(Math.toRadians(2.0)) * 100, m.slopePct!!, 0.6)
        // A calibração aprendida não muda com o ajuste
        assertEquals(2, m.stage)
        m.pitchTrimDeg = 0.0
        m.rollTrimDeg = 0.0
        m.drive(1.0, 0.0, 0.0, 0.0, 1.0)
        assertEquals(0.0, m.pitchDeg!!, 0.3)
        assertEquals(0.0, m.rollDeg!!, 0.3)
    }

    @Test fun forgetStartsOverButKeepsTheGyroBias() {
        bias = doubleArrayOf(0.4, -0.1, -1.2)
        val m = learned()
        assertNotNull(m.calibration)
        m.forget()
        assertNull(m.calibration)
        assertEquals(0, m.stage)
        assertNull(m.pitchDeg)
        // O desvio é do chip, não da posição: continua valendo
        assertEquals(-1.2, m.gyroBiasDps!![2], 0.05)
        // Parado de novo, aprende o cima outra vez
        speed = 0.0
        m.drive(5.0, 0.0, 0.0, 0.0, 1.0)
        assertEquals(1, m.stage)
    }

    @Test fun mountShowsTheModuleAxisThatPointsUpAndForward() {
        // Módulo de pé, de lado: o eixo X aponta para baixo, uns 15° fora do prumo (como no teste da mesa)
        val tilt = Math.toRadians(15.0)
        val cal = ImuMotion.Calibration(listOf(-Math.cos(tilt), Math.sin(tilt), 0.0), 600.0, listOf(0.0, 0.0, 1.0), 30.0, upLocked = true)
        val m = cal.mount()
        assertEquals("−X", m.upAxis)
        assertEquals(15.0, m.upOffDeg, 0.1)
        assertTrue(m.upLocked)
        assertEquals("+Z", m.forwardAxis)
        assertEquals(0.0, m.forwardOffDeg!!, 0.1)
        // Sem frente aprendida
        val noFwd = ImuMotion.Calibration(listOf(0.0, 0.0, 1.0), 10.0, null, 0.0).mount()
        assertEquals("+Z", noFwd.upAxis)
        assertNull(noFwd.forwardAxis)
    }

    @Test fun lateralTiltParkedAndDriving() {
        val m = learned()
        // Parado com o lado direito 5° mais baixo: o eixo da esquerda aponta um pouco para cima
        val s5 = Math.sin(Math.toRadians(5.0))
        m.drive(8.0, 0.0, 0.0, s5, Math.cos(Math.toRadians(5.0)))
        assertEquals(5.0, m.rollDeg!!, 0.5)
        assertEquals(0.0, m.pitchDeg!!, 0.5)
        // Andando reto na mesma pista inclinada: continua 5°, e a força lateral é zero
        speed = 40.0
        m.drive(10.0, 0.0, 0.0, s5, Math.cos(Math.toRadians(5.0)))
        assertEquals(5.0, m.rollDeg!!, 0.6)
        assertEquals(0.0, m.lateralG!!, 0.02)
        assertTrue(m.maxRollDeg >= 4.5)
    }

    @Test fun parkDriveAndReverse() {
        val m = learned()
        speed = 0.0
        m.drive(2.0, 0.0, 0.0, 0.0, 1.0)
        assertEquals(ImuMotion.DIR_STOPPED, m.direction)
        // Arrancada de ré: a velocidade sobe, mas o sensor acusa aceleração para trás
        val a = 4.0 / 3.6 / ImuMotion.G
        m.drive(2.5, 4.0, -a, 0.0, 1.0)
        assertEquals(ImuMotion.DIR_REVERSE, m.direction)
        // Freando a ré continua ré até parar
        m.drive(1.0, -4.0, a, 0.0, 1.0)
        assertEquals(ImuMotion.DIR_REVERSE, m.direction)
        m.drive(3.0, -4.0, 0.0, 0.0, 1.0)
        assertEquals(ImuMotion.DIR_STOPPED, m.direction)
        // Arrancada para a frente
        m.drive(2.5, 4.0, a, 0.0, 1.0)
        assertEquals(ImuMotion.DIR_FORWARD, m.direction)
    }

    @Test fun reverseIsReleasedWhenTheStopIsMissed() {
        // Ré na saída da garagem e, sem o OBD acusar a parada (leitura de 1 em 1 s), primeira até 25 km/h: não fica "R"
        val m = learned()
        speed = 0.0
        m.drive(2.0, 0.0, 0.0, 0.0, 1.0)
        val a = 4.0 / 3.6 / ImuMotion.G
        m.drive(2.5, 4.0, -a, 0.0, 1.0)
        assertEquals(ImuMotion.DIR_REVERSE, m.direction)
        speedEveryMs = 1000L
        m.drive(1.0, -6.0, a, 0.0, 1.0)            // freia a ré até perto de zero, mas o OBD não mostra 0
        speed = maxOf(speed, 2.0)
        m.drive(4.0, 6.0, 6.0 / 3.6 / ImuMotion.G, 0.0, 1.0)
        assertTrue(speed > ImuMotion.REVERSE_MAX_KMH)
        assertEquals(ImuMotion.DIR_FORWARD, m.direction)
        // A marcha estimada também solta (segunda marcha a 12 km/h)
        speed = 0.0
        speedEveryMs = 250L
        val r = learned()
        speed = 0.0
        r.drive(2.0, 0.0, 0.0, 0.0, 1.0)
        r.drive(2.5, 4.0, -a, 0.0, 1.0)
        assertEquals(ImuMotion.DIR_REVERSE, r.direction)
        r.notReverse()
        assertEquals(ImuMotion.DIR_FORWARD, r.direction)
    }

    @Test fun brakingDoesNotTiltTheNoseDown() {
        // Frenagem de 0,15 g no plano: o OBD chega atrasado, mas a frente não pode afundar (antes, uns 7°)
        val m = learned()
        speed = 50.0
        speedEveryMs = 1000L
        m.drive(15.0, 0.0, 0.0, 0.0, 1.0)
        val b = 0.15
        m.drive(2.5, -b * ImuMotion.G * 3.6, -b, 0.0, 1.0)
        assertEquals("frenagem não é descida", 0.0, m.pitchDeg!!, 2.5)
    }

    @Test fun levelButtonZeroesTheSlopeAndKeepsForward() {
        val m = learned()
        val fwdBefore = m.calibration!!.forward!!.toDoubleArray()
        speed = 0.0
        m.drive(120.0, 0.0, 0.0, 0.0, 1.0)   // bastante tempo parado no plano: o "cima" automático firma
        // Parado numa rampa de 3°: antes do ajuste aparece 3°
        val s3 = Math.sin(Math.toRadians(3.0))
        m.drive(6.0, 0.0, s3, 0.0, Math.cos(Math.toRadians(3.0)))
        assertEquals(3.0, m.pitchDeg!!, 0.5)
        m.requestLevel(t)
        assertEquals(ImuMotion.Action.LEVEL_PENDING, m.action(t))
        m.drive(6.0, 0.0, s3, 0.0, Math.cos(Math.toRadians(3.0)))
        assertEquals(ImuMotion.Action.LEVEL_DONE, m.action(t))
        assertEquals(0.0, m.pitchDeg!!, 0.3)
        val cal = m.calibration!!
        assertTrue(cal.upLocked)
        assertEquals("a frente fica", 1.0, dot(cal.forward!!.toDoubleArray(), fwdBefore), 0.01)
        // Travado: paradas depois não mexem no zero
        m.drive(30.0, 0.0, 0.0, 0.0, 1.0)
        assertEquals(-3.0, m.pitchDeg!!, 0.5)
        val back = ImuMotion.Calibration.decode(cal.encode())!!
        assertTrue(back.upLocked && !back.forwardLocked)
        // Calibração antiga (sem as travas) continua valendo
        assertTrue(!ImuMotion.Calibration.decode(cal.encode().split(";").take(4).joinToString(";"))!!.upLocked)
    }

    @Test fun levelFailsIfTheCarMoves() {
        val m = learned()
        speed = 0.0
        m.drive(2.0, 0.0, 0.0, 0.0, 1.0)
        m.requestLevel(t)
        m.drive(2.0, 4.0, 0.1, 0.0, 1.0)
        assertEquals(ImuMotion.Action.LEVEL_FAILED, m.action(t))
    }

    @Test fun forwardButtonUsesTheNextStraightLaunch() {
        val m = ImuMotion()
        speed = 0.0
        m.drive(5.0, 0.0, 0.0, 0.0, 1.0)
        assertEquals(1, m.stage)
        m.armForward(t)
        assertEquals(ImuMotion.Action.FORWARD_ARMED, m.action(t))
        // Uma arrancada só, de 0 a 25 km/h em reta, basta
        val a = 6.0 / 3.6 / ImuMotion.G
        m.drive(4.5, 6.0, a, 0.0, 1.0)
        assertEquals(ImuMotion.Action.FORWARD_DONE, m.action(t))
        assertEquals(2, m.stage)
        val cal = m.calibration!!
        assertTrue(cal.forwardLocked)
        assertEquals(1.0, dot(cal.forward!!.toDoubleArray(), fwd), 0.02)
    }

    @Test fun forwardButtonIgnoresALaunchInACurve() {
        val m = ImuMotion()
        speed = 0.0
        m.drive(5.0, 0.0, 0.0, 0.0, 1.0)
        m.armForward(t)
        val a = 6.0 / 3.6 / ImuMotion.G
        m.drive(4.5, 6.0, a, 0.2, 1.0, yawDps = 15.0)
        assertEquals(ImuMotion.Action.FORWARD_ARMED, m.action(t))
        // Apertar de novo cancela
        m.armForward(t)
        assertNull(m.action(t))
    }

    @Test fun learnsForwardAndFollowsTheSlopeWithTheElmSpeedRate() {
        // Gravação de 14/11/2026: com a velocidade a cada ~1 s, a aceleração do OBD não saía e a frente levou 13 min
        speedEveryMs = 1000L
        val m = learned()
        assertEquals("aprende a frente nas primeiras arrancadas", 2, m.stage)
        // Andando a 40 km/h, a rua passa de plana para subida de 4°: a inclinação acompanha (não fica congelada)
        val acc = 8.0 / 3.6 / ImuMotion.G
        m.drive(5.0, 8.0, acc, 0.0, 1.0)
        m.drive(8.0, 0.0, 0.0, 0.0, 1.0)
        assertEquals(0.0, m.pitchDeg!!, 0.5)
        val s4 = Math.sin(Math.toRadians(4.0))
        m.drive(8.0, 0.0, s4, 0.0, Math.cos(Math.toRadians(4.0)))
        assertEquals(4.0, m.pitchDeg!!, 0.6)
    }

    @Test fun forwardButtonWorksWithTheElmSpeedRate() {
        speedEveryMs = 1000L
        val m = ImuMotion()
        m.drive(5.0, 0.0, 0.0, 0.0, 1.0)
        m.armForward(t)
        val a = 5.0 / 3.6 / ImuMotion.G
        m.drive(6.0, 5.0, a, 0.0, 1.0)   // 0 a 30 km/h em linha reta
        assertEquals(ImuMotion.Action.FORWARD_DONE, m.action(t))
        assertEquals(2, m.stage)
    }

    @Test fun reverseThenGentleForwardStaysForward() {
        // Gravação de 14/11/2026: rézinha, parada e saída para a frente bem suave, com a velocidade estabilizando
        // logo; a aceleração do OBD (média de ~2 s) atrasada contra o sensor do instante marcava ré até a próxima parada
        speedEveryMs = 1000L
        val m = learned()
        speed = 0.0
        m.drive(3.0, 0.0, 0.0, 0.0, 1.0)
        val a = 3.0 / 3.6 / ImuMotion.G
        m.drive(2.5, 3.0, -a, 0.0, 1.0)
        assertEquals(ImuMotion.DIR_REVERSE, m.direction)
        m.drive(2.5, -3.0, a, 0.0, 1.0)
        m.drive(2.0, 0.0, 0.0, 0.0, 1.0)
        assertEquals(ImuMotion.DIR_STOPPED, m.direction)
        // Para a frente: 2 s de 2 km/h/s, depois velocidade constante
        val g = 2.0 / 3.6 / ImuMotion.G
        m.drive(2.0, 2.0, g, 0.0, 1.0)
        m.drive(3.0, 0.0, 0.0, 0.0, 1.0)
        assertEquals(ImuMotion.DIR_FORWARD, m.direction)
        // Passados os primeiros segundos não decide mais: uma leitura estranha não vira ré
        m.drive(2.0, 1.0, -0.1, 0.0, 1.0)
        assertEquals(ImuMotion.DIR_FORWARD, m.direction)
    }

    // ---------------------------------------------------------------- 17ª busca: calibração automática

    /** Gira [v] em torno de [axis] (unitário) por [deg] graus (Rodrigues). */
    private fun rotate(v: DoubleArray, axis: DoubleArray, deg: Double): DoubleArray {
        val r = Math.toRadians(deg)
        val c = cross(axis, v)
        val k = dot(axis, v)
        return DoubleArray(3) { v[it] * Math.cos(r) + c[it] * Math.sin(r) + axis[it] * k * (1 - Math.cos(r)) }
    }

    private fun forwardOf(m: ImuMotion) = m.calibration!!.forward!!.toDoubleArray().let { f ->
        val k = dot(f, up); unit(DoubleArray(3) { f[it] - k * up[it] })
    }

    @Test fun forwardIsLearnedFromCurvesAlone() {
        val m = ImuMotion()
        m.drive(5.0, 0.0, 0.0, 0.0, 1.0)        // parado: cima e desvio do giroscópio
        speed = 40.0
        val v = 40 / 3.6
        // Só curvas a velocidade constante: nenhuma arrancada nem frenagem
        repeat(6) { i ->
            val w = if (i % 2 == 0) 15.0 else -15.0
            m.drive(4.0, 0.0, 0.0, v * Math.toRadians(w) / ImuMotion.G, 1.0, yawDps = w)
        }
        assertEquals("pronta só pelas curvas", 2, m.stage)
        assertTrue(dot(forwardOf(m), fwd) > Math.cos(Math.toRadians(3.0)))
    }

    @Test fun aModuleTurnedWhileParkedTakesTheOrientationAlong() {
        val m = learned()
        speed = 0.0
        m.drive(4.0, 0.0, 0.0, 0.0, 1.0)        // parado há mais de 3 s
        val before = forwardOf(m)
        // Alguém gira o módulo 30° em torno da vertical: a gravidade não muda, só o giroscópio vê
        m.drive(1.0, 0.0, 0.0, 0.0, 1.0, yawDps = 30.0)
        m.drive(3.0, 0.0, 0.0, 0.0, 1.0)
        assertEquals(1, m.turnedCount)
        val after = forwardOf(m)
        val ang = Math.toDegrees(Math.acos(dot(before, after).coerceIn(-1.0, 1.0)))
        assertEquals(30.0, ang, 2.0)
    }

    @Test fun aSmallGyroErrorWhileParkedDoesNotTurnAnything() {
        val m = learned()
        speed = 0.0
        bias = DoubleArray(3) { up[it] * 1.0 }   // 1 °/s de desvio novo, abaixo do limite de giro
        m.drive(20.0, 0.0, 0.0, 0.0, 1.0)
        assertEquals(0, m.turnedCount)
        bias = DoubleArray(3)
    }

    @Test fun aModuleMovedWhileDrivingIsRecalibratedFromTheBlocks() {
        val m = learned()
        val fwd2 = rotate(fwd, up, 40.0)
        val a = 7.0 / 3.6 / ImuMotion.G
        fun go(s: Double, kmhPerS: Double, f: Double) {
            val end = t + (s * 1000).toLong()
            while (t < end) {
                t += 50
                speed = (speed + kmhPerS * 0.05).coerceAtLeast(0.0)
                if (t % speedEveryMs == 0L) m.onSpeed(t, Math.round(speed).toDouble())
                if (t % 200 == 0L) m.update(t, 0.2, DoubleArray(3) { f * fwd2[it] + up[it] }, DoubleArray(3), 0.02)
            }
        }
        repeat(4) { go(9.0, 7.0, a); go(8.0, -7.0, -a) }
        assertTrue("recomeçou a frente", m.recalibrations >= 1)
        assertTrue(dot(forwardOf(m), fwd2) > Math.cos(Math.toRadians(5.0)))
    }

    @Test fun gyroBiasFollowsTheChipTemperature() {
        val m = ImuMotion()
        val bA = DoubleArray(3) { up[it] * 0.4 }
        val bB = DoubleArray(3) { up[it] * 1.2 }
        m.chipTempC = 22.0; bias = bA
        m.drive(20.0, 0.0, 0.0, 0.0, 1.0)
        m.chipTempC = 37.0; bias = bB
        m.drive(20.0, 0.0, 0.0, 0.0, 1.0)
        // Última parada fria; depois anda com o chip quente: o desvio novo vem da tabela, não aparece como curva
        m.chipTempC = 22.0; bias = bA
        m.drive(20.0, 0.0, 0.0, 0.0, 1.0)
        speed = 40.0
        m.drive(1.0, 0.0, 0.0, 0.0, 1.0)
        m.chipTempC = 37.0; bias = bB
        m.drive(3.0, 0.0, 0.0, 0.0, 1.0)
        assertTrue(m.tempCompensated)
        // Sem a tabela sobrariam 0,8 °/s de giro falso; com ela, o resto é da média lenta da parada curta (19 s)
        assertEquals(0.0, m.yawDps!!, 0.25)
        bias = DoubleArray(3)
    }

    @Test fun accelerometerScaleIsLearnedFromTheNormWhenParked() {
        val m = ImuMotion()
        m.drive(150.0, 0.0, 0.0, 0.0, 0.986)
        assertEquals(1 / 0.986, m.calibration!!.accelScale!!, 0.002)
        // Salva e lê de volta com os campos novos; o formato antigo continua sendo lido
        val again = ImuMotion.Calibration.decode(m.calibration!!.encode())!!
        assertEquals(1 / 0.986, again.accelScale!!, 0.002)
        val old = ImuMotion.Calibration.decode("0.1,0.9,0.3;10.00;0.8,0.1,0.5;1.0000;;0.100,0.200,0.300")!!
        assertNull(old.accelScale)
        assertTrue(old.biasByTemp.isEmpty())
    }

    @Test fun roughnessComesFromTheVerticalSpread() {
        val m = learned()
        speed = 40.0
        m.drive(1.0, 0.0, 0.0, 0.0, 1.0)
        repeat(300) { m.onDetail(DoubleArray(3) { up[it] * 0.05 }) }
        assertEquals(0.05, m.roughnessG!!, 0.005)
    }
}
