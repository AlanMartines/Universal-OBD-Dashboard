package com.universal.obddashboard.telemetry

import com.universal.obddashboard.AppSettings
import com.universal.obddashboard.db.TelemetryLogEntity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DrivingStyleTest {
    /** Série de 200 em 200 ms: [g] na frente (negativo = freando) e de lado, velocidade fixa. */
    private fun run(d: DrivingEventDetector, from: Long, ms: Long, speed: Double, accel: Double, lateral: Double = 0.0): List<DriveEvent> =
        (0 until ms / 200).flatMap { k -> d.update(from + k * 200, speed, accel, lateral) }

    @Test fun hardBrakeIsAnEventAndAShortBumpIsNot() {
        val d = DrivingEventDetector(DrivingStyle())
        assertTrue(run(d, 0, 2000, 60.0, 0.0).isEmpty())
        val brake = run(d, 2000, 1000, 60.0, -0.5) + run(d, 3000, 1000, 40.0, 0.0)
        assertEquals(1, brake.size)
        assertEquals(DriveEventType.BRAKE, brake[0].type)
        assertEquals(0.5, brake[0].g, 1e-9)
        assertEquals("velocidade no começo da freada", 60.0, brake[0].speedKmh, 0.0)
        // Um buraco: 200 ms acima do limiar não é frenagem
        val bump = run(d, 10_000, 200, 60.0, -0.6) + run(d, 10_200, 1000, 60.0, 0.0)
        assertTrue(bump.isEmpty())
    }

    @Test fun sharpTurnNeedsSpeedAndEndlessEpisodeIsIgnored() {
        val d = DrivingEventDetector(DrivingStyle())
        assertTrue("manobra devagar", (run(d, 0, 2000, 8.0, 0.0, 0.5) + run(d, 2000, 600, 8.0, 0.0)).isEmpty())
        val turn = run(d, 10_000, 1200, 40.0, 0.0, -0.5) + run(d, 11_200, 600, 40.0, 0.0)
        assertEquals(DriveEventType.TURN, turn.single().type)
        // Orientação errada: força "de lado" constante por 15 s não vira evento
        assertTrue((run(d, 20_000, 15_000, 50.0, 0.0, 0.5) + run(d, 35_000, 600, 50.0, 0.0)).isEmpty())
    }

    @Test fun thresholdIsRelativeToTheDriverWithinFloorAndCeiling() {
        val calm = DrivingStyle()
        assertEquals("sem base, o padrão", DrivingStyle.DEFAULT_G[0], calm.threshold(DriveEventType.BRAKE, 50.0), 0.0)
        repeat(3000) { calm.learn(DriveEventType.BRAKE, 50.0, 0.05) }
        assertEquals("motorista calmo: o piso", DrivingStyle.FLOOR_G[0], calm.threshold(DriveEventType.BRAKE, 50.0), 0.0)
        val firm = DrivingStyle()
        repeat(3000) { k -> firm.learn(DriveEventType.BRAKE, 50.0, if (k % 10 == 0) 0.30 else 0.1) }
        val th = firm.threshold(DriveEventType.BRAKE, 50.0)
        assertTrue("acima do que ele costuma fazer: $th", th > 0.30 && th < DrivingStyle.CEIL_G[0])
        // Outra faixa de velocidade não aprendeu nada
        assertEquals(DrivingStyle.DEFAULT_G[0], firm.threshold(DriveEventType.BRAKE, 100.0), 0.0)
        repeat(3000) { firm.learn(DriveEventType.ACCEL, 20.0, 0.6) }
        assertEquals("teto: acima dele é sempre brusco", DrivingStyle.CEIL_G[1], firm.threshold(DriveEventType.ACCEL, 20.0), 0.0)
        // Salva e volta igual
        val back = DrivingStyle(DrivingStyle.decode(DrivingStyle.encode(firm.state)))
        assertEquals(th, back.threshold(DriveEventType.BRAKE, 50.0), 1e-9)
        assertNull(DrivingStyle.decode("lixo"))
    }

    @Test fun firmDriverIsNotFlaggedForHisUsualBraking() {
        val style = DrivingStyle()
        repeat(3000) { k -> style.learn(DriveEventType.BRAKE, 50.0, if (k % 10 == 0) 0.36 else 0.1) }
        val d = DrivingEventDetector(style)
        assertTrue((run(d, 0, 1000, 50.0, -0.36) + run(d, 1000, 600, 50.0, 0.0)).isEmpty())
        assertEquals(1, (run(d, 5000, 1000, 50.0, -0.6) + run(d, 6000, 600, 50.0, 0.0)).size)
    }

    private fun score(med: Double? = null, block: DriveScore.() -> Unit): DriveScore = DriveScore(med, 3000.0).apply(block)

    @Test fun calmCruiseScores100AndJerkyDrivingLosesPoints() {
        val calm = score { for (k in 0..300) add(k * 1000L, 1.0, 50.0, 2000.0, true) }
        val r = calm.result(14.0, 0.4)!!
        assertEquals(100, r.score)
        assertEquals(0.0, r.rpa, 1e-9)
        // Arranca e freia: 0 → 60 em 6 s, 60 → 0 em 3 s, várias vezes
        val jerky = score {
            var t = 0L
            repeat(20) {
                for (v in 0..60 step 10) { add(t, 1.0, v.toDouble(), 3500.0, true); t += 1000 }
                for (v in listOf(40, 20, 0)) { add(t, 1.0, v.toDouble(), 1500.0, true); t += 1000 }
            }
        }
        val j = jerky.result(null, 0.0)!!
        assertTrue("RPA alta: ${j.rpa}", j.rpa > DriveScore.RPA_BAD)
        assertEquals(DriveScore.W_RPA, j.penaltyRpa, 1e-9)
        assertTrue(j.penaltyRpm > 0)
        assertTrue(j.score < 60)
        assertNull("sem base de consumo, sem desconto", j.kmlDiffPct)
    }

    @Test fun idleEventsAndConsumptionAgainstTheMedian() {
        val s = score(med = 14.0) {
            for (k in 0..200) add(k * 1000L, 1.0, 50.0, 2000.0, true)
            for (k in 201..300) add(k * 1000L, 1.0, 0.0, 800.0, true)   // 100 s parado
            repeat(2) { onEvent() }
        }
        val r = s.result(10.5, 0.5)!!
        assertEquals(100.0 / 300, r.idlePct!! / 100, 0.01)
        assertEquals(-25.0, r.kmlDiffPct!!, 1e-9)
        assertEquals(DriveScore.W_KML, r.penaltyKml, 1e-9)
        assertEquals("2 eventos em menos de 10 km", 10.0, r.penaltyEvents, 1e-9)
        val m = r.metrics()
        assertEquals(r.score.toDouble(), m["drive.score"]!!, 0.0)
        assertEquals(2.0, m["drive.events"]!!, 0.0)
        assertNull("menos de 1 km: sem nota", score { add(0, 0.0, 30.0, 2000.0, true); add(60_000, 60.0, 30.0, 2000.0, true) }.result(null, 0.0))
    }

    @Test fun medianNeedsThreeRealTrips() {
        assertNull(DriveScore.medianKmPerL(listOf(10.0 to 1.0, 12.0 to 1.0)))
        assertNull("viagens curtas não contam", DriveScore.medianKmPerL(listOf(1.0 to 0.1, 2.0 to 0.2, 2.5 to 0.2)))
        assertEquals(12.0, DriveScore.medianKmPerL(listOf(10.0 to 1.0, 12.0 to 1.0, 15.0 to 1.0, 1.0 to 0.1))!!, 1e-9)
        assertEquals(12.5, DriveScore.medianKmPerL(listOf(10.0 to 1.0, 12.0 to 1.0, 13.0 to 1.0, 15.0 to 1.0))!!, 1e-9)
    }

    @Test fun sampleMarksSendOneEventPerSampleAndTheScoreEvery30s() {
        val marks = SampleMarks()
        val ev = { at: Long -> DriveEvent(at, DriveEventType.BRAKE, 0.456, 61.4) }
        marks.onResult(listOf(ev(1), ev(2)), listOf(TimedRun("0-100", 14.234), TimedRun("100-0", 3.51, 41.27), TimedRun("0-100", 15.0)), mapOf("drive.score" to 90.0, "drive.kmlDiffPct" to null))
        val a = marks.take(1000)
        assertEquals(1.0, a["event.type"]!!, 0.0)
        assertEquals(0.46, a["event.g"]!!, 0.0)
        assertEquals(61.0, a["event.kmh"]!!, 0.0)
        assertEquals(14.23, a["perf.0-100"]!!, 0.0)
        assertEquals(41.3, a["perf.100-0.m"]!!, 0.0)
        assertEquals(90.0, a["drive.score"]!!, 0.0)
        assertFalse(a.containsKey("drive.kmlDiffPct"))
        val b = marks.take(3000)
        assertEquals("o segundo evento vai na amostra seguinte", 1.0, b["event.type"]!!, 0.0)
        assertEquals("a corrida repetida da mesma faixa também", 15.0, b["perf.0-100"]!!, 0.0)
        assertEquals("junto do evento vai a nota", 90.0, b["drive.score"]!!, 0.0)
        assertTrue(marks.take(5000).isEmpty())
        assertEquals(90.0, marks.take(40_000)["drive.score"]!!, 0.0)
    }

    @Test fun tripDrivingReadsScoreEventsAndRunsFromSamples() {
        val logs = listOf(
            TelemetryLogEntity(tripId = 1, timestamp = 1000, extraJson = """{"speed_x":1}"""),
            TelemetryLogEntity(tripId = 1, timestamp = 2000, latitude = -10.0, longitude = -20.0,
                extraJson = """{"event.type":3,"event.g":0.41,"event.kmh":45,"drive.score":80,"drive.p.rpa":5}"""),
            TelemetryLogEntity(tripId = 1, timestamp = 3000, extraJson = """{"perf.100-0":3.4,"perf.100-0.m":42.5,"perf.0-100":15.1}"""),
            TelemetryLogEntity(tripId = 1, timestamp = 4000, extraJson = """{"drive.score":76,"drive.events":1}"""),
        )
        val d = TripDriving.fromLogs(logs)
        assertEquals("vale a última nota", 76.0, d.score!!["drive.score"]!!, 0.0)
        val e = d.events.single()
        assertEquals(DriveEventType.TURN, e.type)
        assertEquals(-10.0, e.lat!!, 0.0)
        assertEquals(2, d.runs.size)
        val brake = d.runs.single { it.band == "100-0" }
        assertEquals(42.5, brake.distanceM!!, 0.0)
        assertNull(d.runs.single { it.band == "0-100" }.distanceM)
        // Viagem retomada: a nota volta a contar o evento gravado
        assertEquals(1, DriveScore.fromLogs(logs, null, 3000.0).events)
    }

    // ------------------------------------------------------------------ Medidor de desempenho

    /** Velocidade a cada [stepMs] por uma rampa constante de [from] a [to] em [seconds]. */
    private fun ramp(t0: Long, from: Double, to: Double, seconds: Double, stepMs: Long): List<Pair<Long, Double>> {
        val n = (seconds * 1000 / stepMs).toInt()
        return (0..n).map { k -> t0 + k * stepMs to from + (to - from) * k / n }
    }

    private fun feed(timers: PerformanceTimers, pts: List<Pair<Long, Double>>, fromCan: Boolean = true, slope: Double? = null) =
        pts.flatMap { (t, v) -> timers.onSpeed(t, v, fromCan, slope) }

    @Test fun zeroToHundredAndRollOnsWithCanSpeed() {
        val timers = PerformanceTimers()
        val runs = feed(timers, listOf(0L to 0.0, 100L to 0.0) + ramp(200, 0.0, 120.0, 18.0, 100))
        // Parte da última leitura abaixo de 1 km/h (0,7 km/h em 300 ms)
        assertEquals(14.9, runs.single { it.band == "0-100" }.seconds, 0.02)
        assertEquals(6.0, runs.single { it.band == "60-100" }.seconds, 0.02)
        assertEquals(6.0, runs.single { it.band == "80-120" }.seconds, 0.02)
    }

    @Test fun imuRefinesTheLaunchInstant() {
        val timers = PerformanceTimers()
        // OBD uma vez por segundo: parado em 0 e 1000; o sensor sente a saída em 1700
        timers.onSpeed(0, 0.0)
        timers.onSpeed(1000, 0.0)
        timers.onImu(1500, 0.01)
        timers.onImu(1700, 0.2)
        val runs = (2..10).flatMap { k -> timers.onSpeed(k * 1000L, (k - 1) * 10.0 - 3.0) } + timers.onSpeed(11_000, 70.0)
        // 60 km/h cruzado em 7000 + 300 ms; partida pelo sensor em 1700
        assertEquals(5.6, runs.single { it.band == "0-60" }.seconds, 1e-6)
    }

    @Test fun brakingFromHundredGivesTimeAndDistance() {
        val timers = PerformanceTimers()
        // 100 → 0 a 0,8 g, rede CAN a cada 100 ms: 3,54 s e 49,2 m. O sensor dá a freada para achar a parada.
        val rate = 0.8 * 9.80665 * 3.6
        val secs = 100 / rate
        val pts = mutableListOf(0L to 110.0, 900L to 100 + rate * 0.1)
        var k = 0
        while (100 - rate * k * 0.1 > 0) { pts += 1000L + k * 100 to 100 - rate * k * 0.1; k++ }
        pts += 1000L + k * 100 to 0.0
        val runs = pts.flatMap { (t, v) -> timers.onImu(t, -0.8); timers.onSpeed(t, v, true) }
        val r = runs.single { it.band == "100-0" }
        assertEquals(secs, r.seconds, 1e-6)
        assertEquals(100 / 3.6 * secs / 2, r.distanceM!!, 1e-6)
    }

    @Test fun onlyCleanRunsCount() {
        // Buraco de leitura no meio da frenagem
        val gap = feed(PerformanceTimers(), listOf(0L to 110.0, 1000L to 90.0, 1100L to 85.0, 3000L to 40.0, 3100L to 35.0) + ramp(3200, 30.0, 0.0, 1.0, 100))
        assertTrue(gap.none { it.band == "100-0" })
        // Troca de fonte no meio da arrancada
        val t = PerformanceTimers()
        val half = ramp(0, 0.0, 50.0, 6.0, 100)
        val rest = ramp(6100, 50.0, 110.0, 8.0, 1000)
        assertTrue((feed(t, half, fromCan = true) + feed(t, rest, fromCan = false)).none { it.band == "0-100" })
        // Ladeira abaixo (6 %): ajuda demais, não vale
        val downhill = feed(PerformanceTimers(), listOf(0L to 0.0) + ramp(100, 0.0, 110.0, 12.0, 100), slope = -6.0)
        assertTrue(downhill.none { it.band == "0-100" })
        // Parando devagar (20 s) não é frenagem de medir
        assertTrue(feed(PerformanceTimers(), listOf(0L to 105.0) + ramp(100, 100.0, 0.0, 20.0, 100)).none { it.band == "100-0" })
    }

    @Test fun bestBrakeIsTheShortestDistance() {
        val a = AppSettings.bestOf(null, TimedRun("100-0", 3.6, 45.0), 1)
        val b = AppSettings.bestOf(a, TimedRun("100-0", 3.4, 47.0), 2)
        assertEquals(45.0, b.bestM!!, 0.0)
        assertEquals(3.6, b.best, 0.0)
        assertEquals(47.0, b.lastM!!, 0.0)
        val c = AppSettings.bestOf(b, TimedRun("100-0", 3.8, 42.0), 3)
        assertEquals(42.0, c.bestM!!, 0.0)
        val d = AppSettings.bestOf(AppSettings.bestOf(null, TimedRun("0-100", 15.0), 1), TimedRun("0-100", 14.0), 2)
        assertEquals(14.0, d.best, 0.0)
        assertNotNull(d)
    }

    @Test fun impactNeedsAHardHitWhileMovingAndAStopRightAfter() {
        val d = ImpactDetector()
        // Buraco a 38 km/h (3,2 g) e o carro segue andando: nada
        d.onPeak(1_000, 3.2, 38.0)
        assertNull(d.onSpeed(1_200, 36.0))
        assertNull(d.onSpeed(11_500, 35.0))
        // Porta batendo com o carro parado (5 g): nada, mesmo parado depois
        d.onPeak(20_000, 5.0, 0.0)
        assertNull(d.onSpeed(20_200, 0.0))
        // Pancada a 45 km/h, uma maior logo depois, e o carro para em 4 s: um impacto, com a maior e a velocidade de antes
        d.onPeak(30_000, 2.8, 45.0)
        d.onPeak(30_200, 3.9, 30.0)
        assertNull(d.onSpeed(31_000, 20.0))
        val hit = d.onSpeed(34_000, 1.0)
        assertNotNull(hit)
        assertEquals(DriveEventType.IMPACT, hit!!.type)
        assertEquals(3.9, hit.g, 0.0)
        assertEquals(45.0, hit.speedKmh, 0.0)
        assertEquals(30_200L, hit.at)
        assertNull("uma vez só", d.onSpeed(34_200, 0.0))
        // Logo em seguida (dentro de 1 min), outra pancada não repete o aviso
        d.onPeak(50_000, 3.5, 40.0)
        assertNull(d.onSpeed(52_000, 0.0))
        // Abaixo do limiar não abre suspeita
        d.onPeak(200_000, 2.4, 60.0)
        assertNull(d.onSpeed(201_000, 0.0))
    }

    @Test fun impactIsNotLearnedNorBreaksTheSavedStyle() {
        // O histograma salvo continua do mesmo tamanho (só frenagem, aceleração e curva): o aprendido não se perde
        val st = DrivingStyle().state
        assertEquals(DriveEventType.MOTION.size * DrivingStyle.SPEED_EDGES.size, st.h.size)
        assertEquals(3, DriveEventType.MOTION.size)
        assertEquals(DriveEventType.IMPACT, DriveEventType.of(4))
    }
}
