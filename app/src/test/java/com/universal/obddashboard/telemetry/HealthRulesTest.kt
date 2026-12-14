package com.universal.obddashboard.telemetry

import com.universal.obddashboard.telemetry.HealthHistory.Level
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Regras do pré-diagnóstico iguais no app e no painel (assets/health-rules.json) e o normal móvel do carro. */
class HealthRulesTest {

    private val rules: JsonObject = Json.parseToJsonElement(File("src/main/assets/health-rules.json").readText()).jsonObject

    private fun num(o: JsonObject, k: String) = o.getValue(k).jsonPrimitive.double
    private fun flag(o: JsonObject, k: String) = o[k]?.jsonPrimitive?.boolean ?: false

    @Test
    fun constantesBatemComOArquivoDeRegras() {
        assertEquals(HealthHistory.KEEP, rules.getValue("keep").jsonPrimitive.int)
        assertEquals(HealthHistory.REPEAT_WINDOW, rules.getValue("repeatWindow").jsonPrimitive.int)
        assertEquals(HealthHistory.REPEAT_MIN, rules.getValue("repeatMin").jsonPrimitive.int)
        assertEquals(HealthHistory.BASELINE_TRIPS, rules.getValue("baselineTrips").jsonPrimitive.int)

        val base = rules.getValue("baselineRules").jsonObject
        assertEquals(HealthHistory.BASELINE_RULES.keys, base.keys)
        for ((id, r) in HealthHistory.BASELINE_RULES) {
            val j = base.getValue(id).jsonObject
            assertEquals(id, r.margin, num(j, "margin"), 0.0)
            assertEquals(id, r.bothWays, flag(j, "bothWays"))
            assertEquals(id, r.below, flag(j, "below"))
        }

        val rolling = rules.getValue("rollingRules").jsonObject
        assertEquals(HealthHistory.ROLLING_RULES.keys, rolling.keys)
        for ((id, limit) in HealthHistory.ROLLING_RULES) assertEquals(id, limit, rolling.getValue(id).jsonPrimitive.double, 0.0)

        val groups = rules.getValue("groups").jsonArray.map { g ->
            g.jsonObject.getValue("id").jsonPrimitive.content to g.jsonObject.getValue("checks").jsonArray.map { it.jsonPrimitive.content }
        }
        assertEquals(HealthHistory.GROUPS, groups)

        val l = rules.getValue("limits").jsonObject
        val expected = mapOf(
            "warmC" to HealthMonitor.WARM_C,
            "chargeLowV" to HealthMonitor.CHARGE_LOW_V,
            "chargeLowLoadedV" to HealthMonitor.CHARGE_LOW_LOADED_V,
            "chargeHighV" to HealthMonitor.CHARGE_HIGH_V,
            "chargeSevereV" to HealthMonitor.CHARGE_SEVERE_V,
            "restLowV" to HealthMonitor.REST_LOW_V,
            "crankLowV" to HealthMonitor.CRANK_LOW_V,
            "crankSevereV" to HealthMonitor.CRANK_SEVERE_V,
            "crankLongS" to HealthMonitor.CRANK_LONG_S,
            "crankSevereS" to HealthMonitor.CRANK_SEVERE_S,
            "idleMapRatioMax" to HealthMonitor.IDLE_MAP_RATIO_MAX,
            "stftTripMaxPct" to HealthMonitor.STFT_TRIP_MAX_PCT,
            "postLowV" to HealthMonitor.POST_LOW_V,
            "fan2C" to HealthMonitor.Thermal().fan2C,
            "criticalC" to HealthMonitor.Thermal().criticalC,
        )
        assertEquals(expected.keys, l.keys)
        for ((k, v) in expected) assertEquals(k, v, num(l, k), 0.0)
    }

    @Test
    fun cusumBateComOArquivoDeRegras() {
        val d = rules.getValue("drift").jsonObject
        assertEquals(HealthHistory.DRIFT_REF_TRIPS, d.getValue("refTrips").jsonPrimitive.int)
        assertEquals(HealthHistory.DRIFT_MIN_AFTER, d.getValue("minAfter").jsonPrimitive.int)
        assertEquals(HealthHistory.DRIFT_K, num(d, "k"), 0.0)
        assertEquals(HealthHistory.DRIFT_H, num(d, "h"), 0.0)
        val checks = d.getValue("checks").jsonObject
        assertEquals(HealthHistory.DRIFT_RULES.keys, checks.keys)
        for ((id, r) in HealthHistory.DRIFT_RULES) {
            val j = checks.getValue(id).jsonObject
            assertEquals(id, r.sigmaMin, num(j, "sigmaMin"), 0.0)
            assertEquals(id, r.bothWays, flag(j, "bothWays"))
            assertEquals(id, r.below, flag(j, "below"))
        }
    }

    /** As mesmas séries do teste do painel (web.test.js, "CUSUM como o app"). */
    private fun series(values: List<Double>) = values.mapIndexed { i, v -> HealthHistory.Entry(i.toLong(), i * 1000L, v, false, false) }

    @Test
    fun cusumPegaMudancaPequenaEConstante() {
        // Repouso da bateria: 12,50 V nas 8 primeiras viagens, depois 12,42 V (0,08 V abaixo; a margem é 0,15)
        val rest = series(List(8) { 12.50 } + List(6) { 12.42 })
        val d = HealthHistory.drift(HealthMonitor.REST_V, rest)!!
        assertEquals(-1, d.dir)
        assertEquals(12.50, d.from, 1e-9)
        assertEquals(12.42, d.to, 1e-9)
        // Só 4 viagens depois do normal: ainda não julga
        assertNull(HealthHistory.drift(HealthMonitor.REST_V, series(List(8) { 12.50 } + List(4) { 12.42 })))
        // Subir não importa no repouso (só cair)
        assertNull(HealthHistory.drift(HealthMonitor.REST_V, series(List(8) { 12.50 } + List(6) { 12.60 })))
        // Ruído em volta do normal não soma: 0,02 V para cada lado
        assertNull(HealthHistory.drift(HealthMonitor.REST_V, series(List(8) { 12.50 } + List(10) { if (it % 2 == 0) 12.52 else 12.48 })))
        // Marcha lenta vale para os dois lados: 848 → 880 rpm
        assertEquals(1, HealthHistory.drift(HealthMonitor.IDLE_LEVEL, series(List(8) { 848.0 } + List(5) { 880.0 }))!!.dir)
        // Checagem sem regra de CUSUM
        assertNull(HealthHistory.drift(HealthMonitor.OVERHEAT, series(List(8) { 90.0 } + List(8) { 99.0 })))
    }

    @Test
    fun cusumDeixaACheckagemEmAtencao() {
        val h = HealthHistory()
        (List(8) { 12.50 } + List(6) { 12.42 }).forEachIndexed { i, v -> h.trip(i + 1L, HealthMonitor.REST_V, v) }
        val c = h.check(HealthMonitor.REST_V)
        assertEquals(Level.WATCH, c.level)
        assertEquals(0, c.flaggedRecent)
        assertEquals(-1, c.drift!!.dir)
    }

    private fun HealthHistory.trip(id: Long, check: String, v: Double, flagged: Boolean = false) =
        record(id, id * 1000, mapOf(check to HealthMonitor.Observation(v, flagged)))

    @Test
    fun normalAcompanhaAsViagensAnterioresAJanela() {
        val h = HealthHistory()
        val id = HealthMonitor.CRANK_V
        (1L..4L).forEach { h.trip(it, id, 10.6) }
        assertNull(h.baseline(id))
        assertEquals(Level.LEARNING, h.check(id).level)
        h.trip(5, id, 10.6)
        // 5 viagens: ainda sem viagens antigas bastantes, vale a mediana das 5 primeiras
        assertEquals(10.6, h.baseline(id)!!, 1e-9)
        (6L..9L).forEach { h.trip(it, id, 10.6) }
        assertEquals(10.6, h.baseline(id)!!, 1e-9)
        // A partida cai devagar (0,03 V por viagem, 0,63 V em 21 viagens): o normal vai junto e não marca nenhuma viagem
        // (o normal fixo das 5 primeiras marcaria), mas a soma dos desvios para baixo (CUSUM) dá atenção. Uma mudança de
        // estação, em meses, mexe poucos centésimos dentro das 25 viagens guardadas e não soma.
        var v = 10.6
        (10L..30L).forEach { v -= 0.03; h.trip(it, id, v) }
        assertEquals(HealthHistory.KEEP, h.entries(id).size)
        val older = h.entries(id).dropLast(HealthHistory.REPEAT_WINDOW).map { it.value }
        assertEquals(HealthMonitor.median(older), h.baseline(id)!!, 1e-9)
        val lento = h.check(id)
        assertEquals(0, lento.flaggedRecent)
        assertEquals(-1, lento.drift!!.dir)
        assertEquals(Level.WATCH, lento.level)
        // Queda de repente (0,6 V abaixo do normal das viagens de antes): atenção
        (31L..33L).forEach { h.trip(it, id, v - 0.6) }
        assertEquals(Level.WATCH, h.check(id).level)
    }

    @Test
    fun formatoAntigoContinuaSendoLido() {
        // Versão antiga: 10 viagens e o normal fixo guardado em "baselines" (lido, mas agora o normal sai das viagens)
        val entries = (1..10).joinToString(",") { """{"tripId":$it,"at":${it * 1000},"value":0.4${if (it > 5) 9 else 3},"flagged":false,"severe":false}""" }
        val old = """{"trips":{"idle_vacuum":[$entries]},"central":null,"baselines":{"idle_vacuum":0.43}}"""
        val h = HealthHistory.decode(old)
        assertEquals(10, h.entries(HealthMonitor.IDLE_VACUUM).size)
        assertEquals(0.43, h.baseline(HealthMonitor.IDLE_VACUUM)!!, 1e-9)
        assertTrue(h.resets().isEmpty())
        // Regravado no formato novo, sem o normal fixo
        assertFalse(h.encode().contains("baselines"))
        assertEquals(h.check(HealthMonitor.IDLE_VACUUM), HealthHistory.decode(h.encode()).check(HealthMonitor.IDLE_VACUUM))
    }

    @Test
    fun observacoesParaOPainel() {
        val obs = mapOf(
            HealthMonitor.CHARGING to HealthMonitor.Observation(14.1, false),
            HealthMonitor.CRANK_V to HealthMonitor.Observation(9.4, true),
            HealthMonitor.OVERHEAT to HealthMonitor.Observation(107.0, true, severe = true),
        )
        val m = HealthHistory.panelMetrics(42, 1_700_000_000_000, obs, mapOf(HealthHistory.ELECTRIC to 1_699_000_000_000))
        assertEquals(42.0, m.getValue("ht.trip"), 0.0)
        assertEquals(1_700_000_000_000.0, m.getValue("ht.at"), 0.0)
        assertEquals(14.1, m.getValue("hv.charging"), 0.0)
        assertNull(m["hf.charging"])
        assertEquals(1.0, m.getValue("hf.crank_v"), 0.0)
        assertEquals(2.0, m.getValue("hf.overheat"), 0.0)
        assertEquals(1_699_000_000_000.0, m.getValue("hr.electric"), 0.0)
        // Nomes dentro do formato aceito pelo servidor
        assertTrue(m.keys.all { Regex("^[A-Za-z0-9_.-]{1,48}$").matches(it) })
        assertTrue(HealthHistory.panelMetrics(1, 1, emptyMap(), emptyMap()).isEmpty())
    }

    @Test
    fun zerarGuardaAHoraParaOPainel() {
        val h = HealthHistory()
        h.trip(1, HealthMonitor.CHARGING, 14.0)
        assertTrue(h.clearSubsystem(HealthHistory.ELECTRIC, 5000))
        assertEquals(mapOf(HealthHistory.ELECTRIC to 5000L), HealthHistory.decode(h.encode()).resets())
        val r = HealthHistory.restarted(7000)
        assertEquals(HealthHistory.GROUPS.map { it.first }.toSet(), r.resets().keys)
        assertTrue(r.resets().values.all { it == 7000L })
    }
}
