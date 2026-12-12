package com.universal.obddashboard.export

import com.universal.obddashboard.db.DiagnosticTroubleCodeEntity
import com.universal.obddashboard.db.TelemetryLogEntity
import com.universal.obddashboard.db.TripEntity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneId
import javax.xml.parsers.DocumentBuilderFactory

class TripExporterTest {

    private val t0 = 1_761_220_800_000L // 2025-10-23T12:00:00Z
    private val trip = TripEntity(id = 7, profileId = "fiat_uno_vivace_7gf", startTime = t0, endTime = t0 + 60_000)

    private fun sample(dtS: Int, lat: Double? = -23.55, extra: String? = null) = TelemetryLogEntity(
        tripId = 7,
        timestamp = t0 + dtS * 1000L,
        rpm = 2100.0,
        speedObdKmh = 42.0,
        coolantC = 91.0,
        voltage = 14.1,
        latitude = lat,
        longitude = lat?.let { -46.63 },
        gpsAccuracyM = 3.9f,
        extraJson = extra,
    )

    // ---------------- CSV ----------------

    @Test fun csvHasFixedColumnsAndUnionOfExtras() {
        val csv = TripExporter.csv(
            listOf(
                sample(0, extra = """{"lambda_b1s2_v":0.62}"""),
                sample(2, extra = """{"lambda_b1s1_trim":-1.5,"lambda_b1s2_v":0.6}"""),
            ),
        ).lines()

        val header = csv[0].split(',')
        assertEquals(listOf("timestamp_ms", "time_utc", "rpm"), header.take(3))
        assertEquals(listOf("lambda_b1s1_trim", "lambda_b1s2_v"), header.takeLast(2)) // ordenados
        val first = csv[1].split(',')
        assertEquals("1761220800000", first[0])
        assertEquals("2025-10-23T12:00:00Z", first[1])
        assertEquals("2100", first[header.indexOf("rpm")])          // sem ".0"
        assertEquals("3.9", first[header.indexOf("gps_accuracy_m")]) // Float sem ruído binário
        assertEquals("", first[header.indexOf("map_kpa")])           // ausente = vazio
        assertEquals("", first[header.indexOf("lambda_b1s1_trim")])
        assertEquals("-1.5", csv[2].split(',')[header.indexOf("lambda_b1s1_trim")])
        assertEquals(3, csv.count { it.isNotEmpty() })
    }

    @Test fun csvToleratesBrokenExtraJson() {
        val csv = TripExporter.csv(listOf(sample(0, extra = "{quebrado"))).lines()
        assertEquals(TripExporter.csv(listOf(sample(0))).lines()[0], csv[0])
    }

    // ---------------- GPX ----------------

    private fun parse(xml: String) = DocumentBuilderFactory.newInstance().apply { isNamespaceAware = true }
        .newDocumentBuilder().parse(xml.byteInputStream())

    @Test fun gpxIsWellFormedWithTrackPointsAndDtcWaypoints() {
        val dtc = DiagnosticTroubleCodeEntity(
            tripId = 7, code = "P0133", kind = "CONFIRMED", detectedAt = t0 + 2000,
            rpm = 2100.0, speedKmh = 42.0, latitude = -23.551, longitude = -46.631,
        )
        val xml = TripExporter.gpx(trip, listOf(sample(0), sample(2), sample(4, lat = null)), listOf(dtc), ZoneId.of("America/Sao_Paulo"))
        val doc = parse(xml)

        val pts = doc.getElementsByTagNameNS(TripExporter.GPX_NS, "trkpt")
        assertEquals(2, pts.length) // amostra sem GPS fica de fora
        assertEquals("-23.55", pts.item(0).attributes.getNamedItem("lat").nodeValue)
        assertEquals("2025-10-23T12:00:02Z", (pts.item(1) as org.w3c.dom.Element).getElementsByTagNameNS(TripExporter.GPX_NS, "time").item(0).textContent)
        assertEquals("2100", doc.getElementsByTagNameNS(TripExporter.OBD_NS, "rpm").item(0).textContent)

        val wpt = doc.getElementsByTagNameNS(TripExporter.GPX_NS, "wpt")
        assertEquals(1, wpt.length)
        assertTrue(wpt.item(0).textContent.contains("P0133"))
        assertTrue("nome com horário local", xml.contains("<name>Viagem 23/10/2025 09:00</name>"))
    }

    @Test fun gpxSplitsSegmentsOnGpsGaps() {
        val xml = TripExporter.gpx(trip, listOf(sample(0), sample(2), sample(120), sample(122)), emptyList())
        assertEquals(2, parse(xml).getElementsByTagNameNS(TripExporter.GPX_NS, "trkseg").length)
    }

    @Test fun hasGpsDetectsTripsWithoutFixes() {
        assertFalse(TripExporter.hasGps(listOf(sample(0, lat = null))))
        assertTrue(TripExporter.hasGps(listOf(sample(0, lat = null), sample(2))))
    }

    @Test fun xmlTextIsEscaped() {
        val dtc = DiagnosticTroubleCodeEntity(
            tripId = 7, code = "P<0&1>", kind = "PENDING", detectedAt = t0, latitude = 1.0, longitude = 2.0,
        )
        parse(TripExporter.gpx(trip, listOf(sample(0)), listOf(dtc))) // não lança SAXParseException
    }

    @Test fun fileNameUsesTripIdAndLocalStart() {
        assertEquals("viagem_7_20251023-0900.gpx", TripExporter.fileName(trip, "gpx", ZoneId.of("America/Sao_Paulo")))
    }

    // ---------------- VBO e KML (coordenadas fictícias) ----------------

    private fun fake(dtS: Int, lat: Double?, rpm: Double? = 1500.0, fuel: Double? = null) = TelemetryLogEntity(
        tripId = 7, timestamp = t0 + dtS * 1000L + 250, rpm = rpm, speedObdKmh = 30.5,
        latitude = lat, longitude = lat?.let { -20.0 }, fuelLph = fuel,
    )

    @Test fun vboHasSectionsAndVboxUnits() {
        val vbo = TripExporter.vbo(trip, listOf(fake(0, -10.0, fuel = 1.98), fake(1, null), fake(2, -10.001, rpm = null)))
        val lines = vbo.split("\r\n")
        assertEquals("File created on 23/10/2025 at 12:00:00", lines[0])
        val header = lines.subList(lines.indexOf("[header]") + 1, lines.indexOf("[channel units]") - 1)
        assertEquals(listOf("time", "latitude", "longitude", "velocity kmh", "heading", "rpm", "fuel_lph"), header)
        assertEquals(listOf("rpm", "L/h"), lines.subList(lines.indexOf("[channel units]") + 1, lines.indexOf("[comments]") - 1))
        assertEquals("time lat long velocity heading rpm fuel_lph", lines[lines.indexOf("[column names]") + 1])
        val data = lines.subList(lines.indexOf("[data]") + 1, lines.size).filter { it.isNotEmpty() }
        assertEquals("ponto sem GPS fica de fora", 2, data.size)
        // Latitude ×60 (sul negativo), longitude ×−60 (oeste positivo), hora UTC hhmmss.ss, rumo para o sul (180°).
        assertEquals("120000.25 -000600.00000 +001200.00000 030.500 180.00 +01500.000 +00001.980", data[0])
        // A rotação que faltou repete a última.
        assertEquals("120002.25 -000600.06000 +001200.00000 030.500 180.00 +01500.000 +00001.980", data[1])
        assertTrue(vbo.endsWith("\r\n"))
    }

    @Test fun kmlHasStyledLineAndStartEndMarkers() {
        val kml = TripExporter.kml(trip, listOf(fake(0, -10.0), fake(1, null), fake(2, -10.001), fake(100, -10.002)), ZoneId.of("America/Sao_Paulo"))
        val doc = parse(kml)
        assertEquals(TripExporter.KML_NS, doc.documentElement.namespaceURI)
        assertEquals("Viagem 23/10/2025 09:00", doc.getElementsByTagName("name").item(0).textContent)
        val desc = doc.getElementsByTagName("description").item(0).textContent
        assertTrue(desc, desc.startsWith("Início: 23/10/2025 09:00 · Fim: 23/10/2025 09:01 · Duração: 1 min · Distância pelo GPS: 0,1 km"))
        // Buraco de mais de 30 s: duas linhas dentro de um MultiGeometry; o ponto sem GPS fica de fora.
        val lines = doc.getElementsByTagName("LineString")
        assertEquals(2, lines.length)
        assertEquals("-20,-10 -20,-10.001", (lines.item(0) as org.w3c.dom.Element).getElementsByTagName("coordinates").item(0).textContent)
        val names = (0 until doc.getElementsByTagName("Placemark").length).map {
            (doc.getElementsByTagName("Placemark").item(it) as org.w3c.dom.Element).getElementsByTagName("name").item(0).textContent
        }
        assertEquals(listOf("Percurso", "Início", "Fim"), names)
        assertTrue(kml.contains("<coordinates>-20,-10.002</coordinates>"))
        assertTrue(kml.contains("<color>ff407a0f</color>"))
    }

    @Test fun kmlSingleSegmentIsPlainLineString() {
        val kml = TripExporter.kml(trip, listOf(fake(0, -10.0), fake(2, -10.001)), ZoneId.of("UTC"))
        assertFalse(kml.contains("MultiGeometry"))
        assertEquals(1, parse(kml).getElementsByTagName("LineString").length)
    }

    @Test fun fixedWidthNumbers() {
        assertEquals("-000600.00000", TripExporter.fixed(-600.0, 6, 5, sign = true))
        assertEquals("+000000.00000", TripExporter.fixed(-0.0, 6, 5, sign = true))
        assertEquals("005.00", TripExporter.fixed(4.999, 3, 2))
        assertEquals("235959.99", TripExporter.vboTime(86_399_999L))
    }
}
