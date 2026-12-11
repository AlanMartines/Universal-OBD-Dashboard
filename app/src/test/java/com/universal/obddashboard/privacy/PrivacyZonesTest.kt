package com.universal.obddashboard.privacy

import com.universal.obddashboard.db.DiagnosticTroubleCodeEntity
import com.universal.obddashboard.db.TelemetryLogEntity
import com.universal.obddashboard.db.TripEntity
import com.universal.obddashboard.export.TripExporter
import com.universal.obddashboard.remote.RemotePayload
import com.universal.obddashboard.remote.RemoteUploader
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneOffset

/** Coordenadas fictícias: uma reta de oeste para leste em lat −10, passando pelo centro da zona (−10, −20). */
class PrivacyZonesTest {
    private val casa = PrivacyZone("Casa", -10.0, -20.0, 300)
    private fun lonAt(i: Int) = Math.round((-20.02 + i * 0.001) * 1e6) / 1e6
    private fun entity(i: Int, lat: Double? = -10.0, lon: Double? = lonAt(i)) = TelemetryLogEntity(
        id = i.toLong() + 1, tripId = 7, timestamp = 1_790_000_000_000 + i * 2000L, rpm = 1500.0, speedObdKmh = 40.0,
        latitude = lat, longitude = lon, speedGpsKmh = 40.0, gpsAccuracyM = 4f,
    )
    private val route = (0..40).map { entity(it) }

    @Test fun distanciaEDentroOuFora() {
        assertEquals(109.6, PrivacyZones.distanceM(-10.0, -20.0, -10.0, -19.999), 1.0)
        assertTrue(PrivacyZones.inside(-10.0, -20.002, listOf(casa)))
        assertFalse(PrivacyZones.inside(-10.0, -20.003, listOf(casa)))
        assertFalse(PrivacyZones.inside(null, null, listOf(casa)))
        assertFalse(PrivacyZones.inside(-10.0, -20.0, emptyList()))
    }

    @Test fun retaPorDentroDaZona() {
        assertTrue(PrivacyZones.crosses(-10.0, -20.01, -10.0, -19.99, listOf(casa)))
        assertFalse(PrivacyZones.crosses(-10.01, -20.01, -10.01, -19.99, listOf(casa)))
    }

    @Test fun validaENormaliza() {
        assertNull(PrivacyZones.problem(listOf(casa)))
        assertTrue(PrivacyZones.problem(listOf(casa.copy(radiusM = 50))) != null)
        assertTrue(PrivacyZones.problem(listOf(casa.copy(lat = 95.0))) != null)
        assertTrue(PrivacyZones.problem(listOf(casa, casa, casa, casa)) != null)
        assertTrue(PrivacyZones.problem(PrivacyZones.normalize(listOf(casa.copy(name = " <> ")))) != null)
        assertEquals("Casa", PrivacyZones.normalize(listOf(casa.copy(name = " Casa\n"))).single().name)
        assertEquals(-10.123457, PrivacyZones.normalize(listOf(casa.copy(lat = -10.1234567))).single().lat, 0.0)
    }

    @Test fun textoGuardadoIdaEVolta() {
        assertEquals(listOf(casa), PrivacyZones.decode(PrivacyZones.encode(listOf(casa))))
        assertEquals(emptyList<PrivacyZone>(), PrivacyZones.decode("não é json"))
        assertEquals(emptyList<PrivacyZone>(), PrivacyZones.decode(null))
        // Zona fora dos limites (backup antigo, edição manual) fica de fora sem derrubar as outras
        val mix = """[{"name":"Casa","lat":-10.0,"lon":-20.0,"radiusM":300},{"name":"X","lat":0,"lon":0,"radiusM":5}]"""
        assertEquals(listOf(casa), PrivacyZones.decode(mix))
    }

    @Test fun envioAoPainelSemPosicaoDentroDaZona() {
        val zones = listOf(casa)
        val dentro = RemotePayload.sample(entity(20), sendGps = true, privacyZones = zones)
        assertFalse("gps" in dentro.keys)
        assertTrue("as medidas continuam", dentro["metrics"].toString().contains("\"speed\":40.0"))
        assertTrue("gps" in RemotePayload.sample(entity(0), sendGps = true, privacyZones = zones).keys)
        val live = Json.parseToJsonElement(RemotePayload.live(entity(20), true, emptyList(), emptyMap(), privacyZones = zones)).jsonObject
        assertFalse("gps" in live.keys)
    }

    @Test fun lotesDoEnvioRespeitamAZona() = runBlocking {
        val bodies = mutableListOf<String>()
        val source = object : RemoteUploader.Source {
            override suspend fun samplesAfter(id: Long, limit: Int) = route.filter { it.id > id }.take(limit)
            override suspend fun maxId() = route.last().id
            override var cursor = 0L
            override val sendGps = true
            override fun currentDtcs() = emptyList<String>()
            override val privacyZones = listOf(casa)
        }
        RemoteUploader(source) { bodies += it; 200 }.drain()
        val samples = bodies.flatMap { Json.parseToJsonElement(it).jsonObject["samples"]!!.jsonArray }
        assertEquals(41, samples.size)
        val withGps = samples.count { "gps" in it.jsonObject.keys }
        assertTrue(withGps in 30..36)
    }

    @Test fun exportacaoSemPosicaoDentroDaZonaECortadaNaBorda() {
        val zones = listOf(casa)
        val hidden = PrivacyZones.hideSamples(route, zones)
        assertEquals(route.size, hidden.size)
        assertTrue(hidden.filter { it.latitude == null }.size >= 5)
        assertTrue(hidden.all { it.latitude == null || !PrivacyZones.inside(it.latitude, it.longitude, zones) })
        assertEquals(route.map { it.speedObdKmh }, hidden.map { it.speedObdKmh })
        val breaks = PrivacyZones.breaks(route, zones)
        assertEquals(1, breaks.size)
        val trip = TripEntity(id = 7, profileId = "p", startTime = route.first().timestamp)
        val gpx = TripExporter.gpx(trip, hidden, emptyList(), ZoneOffset.UTC, breaks)
        assertEquals(2, Regex("<trkseg>").findAll(gpx).count())
        assertFalse(gpx.contains("lon=\"-20\""))
        // Só as pontas de um percurso: a reta passaria pela zona, então também corta
        assertEquals(setOf(route.last().id), PrivacyZones.breaks(listOf(route.first(), route.last()), zones))
        assertTrue(PrivacyZones.breaks(route, emptyList()).isEmpty())
        val csv = TripExporter.csv(hidden)
        assertEquals(route.size + 1, csv.trim().lines().size)
    }

    @Test fun falhaDentroDaZonaPerdeOLugar() {
        val dtc = DiagnosticTroubleCodeEntity(tripId = 7, code = "P0301", kind = "CONFIRMED", detectedAt = 1L, latitude = -10.0, longitude = -20.0)
        val out = PrivacyZones.hideDtcs(listOf(dtc, dtc.copy(latitude = -11.0)), listOf(casa))
        assertNull(out[0].latitude)
        assertEquals(-11.0, out[1].latitude!!, 0.0)
    }
}
