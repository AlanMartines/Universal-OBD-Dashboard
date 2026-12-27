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

    /** Uma captura por dia, com 3 leituras nos primeiros minutos (o ponto frio é a mediana delas). */
    private fun TpmsTrend.daily(vararg kpa: Double, start: Long = 1_000_000L) = kpa.forEachIndexed { i, k ->
        val t = start + i * day
        startCapture()
        onReading(id, k + 0.5, t + 60_000, captureStartedAt = t)
        onReading(id, k, t + 90_000, captureStartedAt = t)
        onReading(id, k - 9.0, t + 120_000, captureStartedAt = t) // uma leitura errada não muda a mediana
    }

    @Test fun slowLeakNeedsSixColdPointsOverSevenDays() {
        val t = TpmsTrend()
        t.daily(207.0, 205.0, 203.0, 201.0, 199.0) // 5 pontos em 4 dias: pouco
        assertNull(t.lossKpaPerDay(id, 1_000_000L + 5 * day))
        t.daily(197.0, start = 1_000_000L + 7 * day) // 6º ponto, 7 dias depois do 1º
        val now = 1_000_000L + 7 * day + 180_000
        assertEquals(1.46, t.lossKpaPerDay(id, now)!!, 0.02)
        assertTrue(t.slowLeak(id, now))
        assertEquals(207.0, t.history().points[id]!!.first()[1], 1e-9) // mediana, sem a leitura errada
    }

    @Test fun naturalLossIsNotALeak() {
        val t = TpmsTrend()
        t.daily(207.0, 206.8, 206.6, 206.4, 206.2, 206.0, 205.8, 205.6) // 0,2 kPa/dia ≈ 1 psi/mês
        assertFalse(t.slowLeak(id, 1_000_000L + 8 * day))
    }

    @Test fun coldPointNeedsParkedAndNearAmbient() {
        val t = TpmsTrend()
        t.startCapture()
        // Pneu 15 °C acima do ar de fora (sol, ou acabou de rodar): não é frio
        t.onReading(id, 207.0, 1_060_000, 1_000_000, sensorTempC = 35.0, ambientC = 20.0)
        assertFalse(t.flush())
        assertTrue(t.history().points[id].isNullOrEmpty())
        // Duas horas depois (parado pouco tempo): também não
        t.startCapture()
        val two = 1_000_000L + 2 * 3_600_000L
        t.onReading(id, 207.0, two + 60_000, two, sensorTempC = 21.0, ambientC = 20.0)
        t.flush()
        assertTrue(t.history().points[id].isNullOrEmpty())
        // Parado 3 h ou mais e perto da temperatura de fora: vale, com o barômetro junto
        t.startCapture()
        val later = two + 4 * 3_600_000L
        t.onReading(id, 206.0, later + 60_000, later, sensorTempC = 21.0, ambientC = 20.0, baroKpa = 92.5)
        assertTrue(t.flush())
        assertEquals(listOf((later + 60_000).toDouble(), 206.0, 92.5), t.history().points[id]!!.single())
        // Leitura depois dos 10 primeiros minutos não conta
        t.startCapture()
        val next = later + day
        assertFalse(t.onReading(id, 199.0, next + 11 * 60_000, next))
        assertFalse(t.flush())
    }

    @Test fun refillRestartsAndIsRemembered() {
        val t = TpmsTrend()
        t.daily(203.0, 201.0, 199.0, 197.0, 195.0, 193.0, 191.0, 189.0)
        assertTrue(t.slowLeak(id, 1_000_000L + 7 * day + 180_000))
        // Calibrou: subiu 1 psi ou mais, a conta recomeça e fica a data
        t.daily(212.0, start = 1_000_000L + 8 * day)
        assertNull(t.lossKpaPerDay(id, 1_000_000L + 8 * day + 180_000))
        assertEquals(1, t.history().points[id]!!.size)
        assertEquals(1_000_000L + 8 * day + 60_000, t.history().lastRefillAt)
    }

    @Test fun monthlyReminder() {
        val t = TpmsTrend()
        val t0 = 1_000_000L
        assertFalse(t.dueReminder(t0)) // a primeira vez só começa a contar
        assertFalse(t.dueReminder(t0 + 29 * day))
        assertTrue(t.dueReminder(t0 + 30 * day))
        assertFalse(t.dueReminder(t0 + 31 * day))
        // Volta do backup
        assertEquals(t0 + 30 * day, TpmsTrend(TpmsHistory.decode(t.history().encode())).lastReminderAt)
    }

    @Test fun historySurvivesEncodeAndRetain() {
        val t = TpmsTrend()
        t.daily(207.0, 205.0)
        val back = TpmsTrend(TpmsHistory.decode(t.history().encode()))
        assertEquals(2, back.history().points[id]!!.size)
        assertTrue(back.history().seen.containsKey(id))
        back.retain(emptyList())
        assertTrue(back.history().points.isEmpty())
        // Histórico antigo (pontos só com hora e pressão) continua valendo
        val old = TpmsHistory.decode("""{"points":{"$id":[[1000000,207.0],[2000000,206.0]]}}""")
        assertEquals(2, TpmsTrend(old).history().points[id]!!.size)
    }

    @Test fun fastDropNeedsThreeLowReadings() {
        val t = TpmsTrend()
        t.startCapture()
        t.onReading(id, 207.0, 0, 0)
        t.onReading(id, 192.0, 5 * 60_000L, 0)
        t.onReading(id, 206.0, 6 * 60_000L, 0) // a leitura baixa era erro
        assertNull(t.fastDrop(id))
        t.onReading(id, 192.0, 8 * 60_000L, 0)
        t.onReading(id, 191.0, 9 * 60_000L, 0)
        assertNull(t.fastDrop(id))
        t.onReading(id, 190.0, 10 * 60_000L, 0)
        val (drop, min) = t.fastDrop(id)!!
        assertEquals(17.0, drop, 1e-9)
        assertEquals(10, min)
    }

    @Test fun daysBelowTarget() {
        val t = TpmsTrend()
        val today = 20 * day
        t.onDaily(id, 180.0, today)
        t.onDaily(id, 200.0, today - day)
        t.onDaily(id, 185.0, today - 2 * day)
        assertEquals(2, t.daysBelow(id, today, 207.0 * 0.9))
    }

    private fun wheel(kpa: Double?, tempC: Double? = 20.0, ageMs: Long? = 5_000, battPct: Int? = 90, battLow: Boolean = false) =
        TireWheel("RL", kpa, tempC, null, battPct, ageMs, false, battLow = battLow)

    @Test fun verdictsInOrderOfSeverity() {
        val e = TpmsAlertEngine()
        fun v(w: TireWheel, fast: Pair<Double, Int>? = null, slow: Double? = null, driven: Long = 0) =
            e.verdict("RL", w, 207.0, fast, slow, driven)
        assertNull(v(wheel(207.0)))
        assertEquals("low", v(wheel(180.0))!!.kind)
        assertEquals(AlertLevel.CRITICAL, v(wheel(150.0))!!.level) // ≤ 165,6 (80 %) = muito baixo
        assertEquals("high", v(wheel(260.0))!!.kind)
        assertEquals("hot", v(wheel(207.0, tempC = 80.0))!!.kind)
        val fast = v(wheel(195.0), fast = 14.0 to 8)!!
        assertEquals("fast", fast.kind)
        assertEquals(AlertLevel.CRITICAL, fast.level)
        assertEquals("slow", v(wheel(200.0), slow = 2.0)!!.kind)
        assertEquals(AlertLevel.INFO, v(wheel(207.0, battPct = 10))!!.level)
        assertEquals("batt", v(wheel(207.0, battLow = true))!!.kind)
        // Sem sinal: só depois de 10 min rodando acima de 40 km/h sem leitura (parado não é falha)
        assertNull(v(wheel(null, ageMs = null), driven = 9 * 60_000L))
        assertEquals("lost", v(wheel(null, ageMs = null), driven = 10 * 60_000L)!!.kind)
        // Texto curto para ouvir dirigindo; o número fica na tela
        assertEquals("Pneu traseiro esquerdo com pressão baixa. Calibre no próximo posto.", v(wheel(180.0))!!.message)
        assertEquals("Pneu traseiro esquerdo muito baixo. Pare em local seguro.", v(wheel(150.0))!!.message)
    }

    @Test fun alertsNeedToLastAndRaiseAgainWhenWorse() {
        val e = TpmsAlertEngine()
        val low = e.verdict("RL", wheel(180.0), 207.0, null, null, 0)
        assertTrue(e.evaluate(mapOf("RL" to low), 0).second.isEmpty())
        val (active, raised) = e.evaluate(mapOf("RL" to low), TpmsAlertEngine.SUSTAIN_MS)
        assertEquals(listOf("tpms_RL_low"), raised.map { it.id })
        assertEquals(1, active.size)
        assertTrue(e.evaluate(mapOf("RL" to low), TpmsAlertEngine.SUSTAIN_MS + 1000).second.isEmpty())
        val crit = e.verdict("RL", wheel(150.0), 207.0, null, null, 0)
        e.evaluate(mapOf("RL" to crit), 40_000)
        val r2 = e.evaluate(mapOf("RL" to crit), 40_000 + TpmsAlertEngine.SUSTAIN_MS).second
        assertEquals("tpms_RL_crit", r2.single().id)
        assertTrue(r2.single().notify)
        // Voltou ao normal: some
        assertTrue(e.evaluate(mapOf("RL" to null), 100_000).first.isEmpty())
        val batt = e.verdict("RL", wheel(207.0, battPct = 5), 207.0, null, null, 0)
        e.evaluate(mapOf("RL" to batt), 0)
        assertFalse(e.evaluate(mapOf("RL" to batt), TpmsAlertEngine.SUSTAIN_MS).first.single().notify)
        assertNotNull(batt)
    }

    @Test fun sameProblemOnSeveralTiresIsOneSpokenAlert() {
        val e = TpmsAlertEngine()
        val low = { pos: String -> e.verdict(pos, wheel(180.0).copy(pos = pos), 207.0, null, null, 0) }
        val m = mapOf("FL" to low("FL"), "RR" to low("RR"), "RL" to null)
        e.evaluate(m, 0)
        val (active, raised) = e.evaluate(m, TpmsAlertEngine.SUSTAIN_MS)
        assertEquals(2, active.size) // na tela, um por roda
        assertEquals("Dois pneus com pressão baixa: dianteiro esquerdo e traseiro direito. Calibre no próximo posto.", raised.single().message)
        assertEquals("tpms_multi_low", raised.single().id)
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
