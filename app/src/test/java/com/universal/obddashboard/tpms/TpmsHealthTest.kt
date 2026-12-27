package com.universal.obddashboard.tpms

import com.universal.obddashboard.obd.AlertLevel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TpmsHealthTest {
    private val id = "00:11:22:33:44:01"
    private val day = 86_400_000L
    private val psi = 6.894757

    @Test fun coldPressureAt20C() {
        // 30 psi medidos a 50 °C ≈ 25,9 psi a 20 °C; a 20 °C não muda; sem temperatura, a própria leitura
        assertEquals(25.85, TireRules.coldKpa(30 * psi, 50.0) / psi, 0.01)
        assertEquals(207.0, TireRules.coldKpa(207.0, 20.0), 1e-9)
        assertEquals(207.0, TireRules.coldKpa(207.0, null), 0.0)
    }

    /** Uma captura por dia, com a leitura nos primeiros minutos. */
    private fun TpmsTrend.daily(vararg kpa: Double, start: Long = 1_000_000L) = kpa.forEachIndexed { i, k ->
        val t = start + i * day
        startCapture()
        onReading(id, k, t + 60_000, captureStartedAt = t)
    }

    @Test fun slowLeakNeedsFourColdPointsOverThreeDays() {
        val t = TpmsTrend()
        t.daily(207.0, 204.0, 201.0) // 3 pontos: pouco
        assertNull(t.lossKpaPerDay(id, 1_000_000L + 3 * day))
        t.daily(198.0, start = 1_000_000L + 3 * day)
        val now = 1_000_000L + 3 * day + 120_000
        assertEquals(3.0, t.lossKpaPerDay(id, now)!!, 0.05)
        assertTrue(t.slowLeak(id, now))
    }

    @Test fun naturalLossIsNotALeak() {
        val t = TpmsTrend()
        t.daily(207.0, 206.8, 206.6, 206.4, 206.2) // 0,2 kPa/dia ≈ 1 psi/mês
        assertFalse(t.slowLeak(id, 1_000_000L + 5 * day))
    }

    @Test fun onlyFirstColdReadingOfCaptureAndRefillRestarts() {
        val t = TpmsTrend()
        t.startCapture()
        assertTrue(t.onReading(id, 207.0, 1_060_000, 1_000_000))
        // Segunda leitura da mesma captura e leitura depois de 10 min não contam
        assertFalse(t.onReading(id, 200.0, 1_120_000, 1_000_000))
        t.startCapture()
        assertFalse(t.onReading(id, 199.0, 1_000_000 + 20 * 60_000, 1_000_000 + 20 * 60_000 - 11 * 60_000))
        t.daily(203.0, 199.0, 195.0, start = 1_000_000L + day)
        assertTrue(t.slowLeak(id, 1_000_000L + 3 * day + 120_000))
        // Calibrou: subiu 1 psi, a conta recomeça
        t.daily(212.0, start = 1_000_000L + 4 * day)
        assertNull(t.lossKpaPerDay(id, 1_000_000L + 4 * day + 120_000))
        assertEquals(1, t.history().points[id]!!.size)
    }

    @Test fun historySurvivesEncodeAndRetain() {
        val t = TpmsTrend()
        t.daily(207.0, 205.0)
        val back = TpmsTrend(TpmsHistory.decode(t.history().encode()))
        assertEquals(2, back.history().points[id]!!.size)
        back.retain(emptyList())
        assertTrue(back.history().points.isEmpty())
    }

    @Test fun fastDropInCapture() {
        val t = TpmsTrend()
        t.startCapture()
        t.onReading(id, 207.0, 0, 0)
        t.onReading(id, 200.0, 5 * 60_000L, 0)
        assertNull(t.fastDrop(id))
        t.onReading(id, 192.0, 10 * 60_000L, 0)
        val (drop, min) = t.fastDrop(id)!!
        assertEquals(15.0, drop, 1e-9)
        assertEquals(10, min)
    }

    private fun wheel(kpa: Double?, tempC: Double? = 20.0, ageMs: Long? = 5_000, battPct: Int? = 90) =
        TireWheel("RL", kpa, tempC, null, battPct, ageMs, false)

    @Test fun verdictsInOrderOfSeverity() {
        val e = TpmsAlertEngine()
        fun v(w: TireWheel, fast: Pair<Double, Int>? = null, slow: Double? = null, cap: Long = 60_000) =
            e.verdict("RL", w, 207.0, "psi", fast, slow, cap)
        assertNull(v(wheel(207.0)))
        assertEquals("low", v(wheel(180.0))!!.kind)
        assertEquals(AlertLevel.CRITICAL, v(wheel(150.0))!!.level) // ≤ 165,6 (80 %) = muito baixo
        assertEquals("high", v(wheel(260.0))!!.kind)
        assertEquals("hot", v(wheel(207.0, tempC = 80.0))!!.kind)
        assertEquals("fast", v(wheel(195.0), fast = 14.0 to 8)!!.kind)
        assertEquals("slow", v(wheel(200.0), slow = 2.0)!!.kind)
        assertEquals(AlertLevel.INFO, v(wheel(207.0, battPct = 10))!!.level)
        // Sem sinal só avisa depois de 15 min de captura
        assertNull(v(wheel(null, ageMs = null)))
        assertEquals("lost", v(wheel(null, ageMs = null), cap = 16 * 60_000L)!!.kind)
        val msg = v(wheel(180.0))!!.message
        assertTrue(msg, msg.startsWith("Pneu traseiro esquerdo com pressão baixa: 26,1 psi a frio (recomendada 30,0 psi)."))
    }

    @Test fun alertsNeedToLastAndRaiseAgainWhenWorse() {
        val e = TpmsAlertEngine()
        val low = e.verdict("RL", wheel(180.0), 207.0, "psi", null, null, 60_000)
        assertTrue(e.evaluate(mapOf("RL" to low), 0).second.isEmpty())
        val (active, raised) = e.evaluate(mapOf("RL" to low), TpmsAlertEngine.SUSTAIN_MS)
        assertEquals(listOf("tpms_RL_low"), raised.map { it.id })
        assertEquals(1, active.size)
        assertTrue(e.evaluate(mapOf("RL" to low), TpmsAlertEngine.SUSTAIN_MS + 1000).second.isEmpty())
        val crit = e.verdict("RL", wheel(150.0), 207.0, "psi", null, null, 60_000)
        e.evaluate(mapOf("RL" to crit), 40_000)
        val r2 = e.evaluate(mapOf("RL" to crit), 40_000 + TpmsAlertEngine.SUSTAIN_MS).second
        assertEquals("tpms_RL_crit", r2.single().id)
        assertTrue(r2.single().notify)
        // Voltou ao normal: some
        assertTrue(e.evaluate(mapOf("RL" to null), 100_000).first.isEmpty())
        val batt = e.verdict("RL", wheel(207.0, battPct = 5), 207.0, "psi", null, null, 60_000)
        e.evaluate(mapOf("RL" to batt), 0)
        assertFalse(e.evaluate(mapOf("RL" to batt), TpmsAlertEngine.SUSTAIN_MS).first.single().notify)
        assertNotNull(batt)
    }

    @Test fun dailyMinMaxFeedsTheSevenDaySpark() {
        val t = TpmsTrend()
        val today = TpmsTrend.dayStart(10 * day + 15 * 3_600_000L, -3 * 3_600_000) // 15 h UTC = meio-dia em Brasília
        assertTrue(t.onDaily(id, 205.0, TpmsTrend.dayBefore(today, 2)))
        assertFalse(t.onDaily(id, 201.0, TpmsTrend.dayBefore(today, 2)))
        assertFalse(t.onDaily(id, 208.0, TpmsTrend.dayBefore(today, 2)))
        assertTrue(t.onDaily(id.lowercase(), 199.0, today))
        // Mais antigo primeiro; dia sem leitura fica null; vale a menor do dia
        assertEquals(listOf(null, null, null, null, 201.0, null, 199.0), t.spark(id, today))
        // Volta do backup igual (menor e maior)
        val back = TpmsTrend(TpmsHistory.decode(t.history().encode()))
        assertEquals(t.spark(id, today), back.spark(id, today))
        assertEquals(listOf(today.toDouble(), 199.0, 199.0), back.history().daily[id]!!.last())
        // Guarda só os últimos 30 dias
        repeat(40) { k -> t.onDaily(id, 200.0 + k, TpmsTrend.dayBefore(today, 40 - k)) }
        assertEquals(TpmsTrend.DAILY_DAYS, t.history().daily[id]!!.size)
    }

    @Test fun dayStartFollowsLocalMidnight() {
        val off = -3 * 3_600_000
        // 02:00 UTC ainda é o dia anterior em Brasília (23:00)
        val lateNight = 5 * day + 2 * 3_600_000L
        assertEquals(4 * day + 3 * 3_600_000L, TpmsTrend.dayStart(lateNight, off))
        assertEquals(TpmsTrend.dayStart(lateNight, off), TpmsTrend.dayStart(TpmsTrend.dayStart(lateNight, off), off))
    }
}
