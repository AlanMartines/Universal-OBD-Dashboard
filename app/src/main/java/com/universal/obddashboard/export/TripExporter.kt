package com.universal.obddashboard.export

import com.universal.obddashboard.db.DiagnosticTroubleCodeEntity
import com.universal.obddashboard.db.TelemetryLogEntity
import com.universal.obddashboard.db.TripEntity
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import java.math.BigDecimal
import java.time.ZoneOffset
import java.util.Locale
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.roundToLong
import kotlin.math.sin
import kotlin.math.sqrt
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/**
 * Converte a caixa preta de uma viagem em CSV (telemetria completa), GPX 1.1 (trajeto, com dados OBD nas extensões e
 * as falhas como waypoints), VBO (Racelogic VBOX, para vídeos com telemetria) e KML (Google Earth). Kotlin puro, sem
 * Android. O painel monta os mesmos arquivos em server/web/src/modules/devices/trip-export.js.
 */
object TripExporter {

    const val GPX_NS = "http://www.topografix.com/GPX/1/1"
    const val OBD_NS = "https://github.com/AlanMartines/Universal-OBD-Dashboard/gpx/1"

    /** Intervalo sem fix de GPS acima do qual o trajeto é quebrado em outro segmento. */
    private const val SEGMENT_GAP_MS = 30_000L

    private val columns: List<Pair<String, (TelemetryLogEntity) -> Any?>> = listOf(
        "timestamp_ms" to { it.timestamp },
        "time_utc" to { Instant.ofEpochMilli(it.timestamp).toString() },
        "rpm" to { it.rpm },
        "speed_obd_kmh" to { it.speedObdKmh },
        "speed_gps_kmh" to { it.speedGpsKmh },
        "throttle_pct" to { it.throttlePct },
        "map_kpa" to { it.mapKpa },
        "coolant_c" to { it.coolantC },
        "intake_c" to { it.intakeC },
        "voltage" to { it.voltage },
        "timing_advance" to { it.timingAdvance },
        "engine_load_pct" to { it.engineLoadPct },
        "stft_pct" to { it.stftPct },
        "ltft_pct" to { it.ltftPct },
        "lambda_v" to { it.lambdaV },
        "fuel_lph" to { it.fuelLph },
        "latitude" to { it.latitude },
        "longitude" to { it.longitude },
        "gps_accuracy_m" to { it.gpsAccuracyM },
    )

    /** CSV RFC 4180 (vírgula, ponto decimal). Saídas extras do perfil viram colunas ao final. */
    fun csv(samples: List<TelemetryLogEntity>): String {
        val extras = samples.map { parseExtras(it.extraJson) }
        val extraKeys = extras.flatMapTo(sortedSetOf()) { it.keys }.toList()
        val sb = StringBuilder()
        (columns.map { it.first } + extraKeys).joinTo(sb, ",") { csvField(it) }
        sb.append("\r\n")
        samples.forEachIndexed { i, s ->
            val row = columns.map { (_, get) -> number(get(s)) } + extraKeys.map { number(extras[i][it]) }
            row.joinTo(sb, ",") { csvField(it) }
            sb.append("\r\n")
        }
        return sb.toString()
    }

    fun hasGps(samples: List<TelemetryLogEntity>) = samples.any { it.latitude != null && it.longitude != null }

    fun gpx(
        trip: TripEntity,
        samples: List<TelemetryLogEntity>,
        dtcs: List<DiagnosticTroubleCodeEntity>,
        zone: ZoneId = ZoneId.systemDefault(),
        /** Ids das leituras que começam outro trecho (corte da zona de privacidade, ver PrivacyZones.breaks). */
        breakBefore: Set<Long> = emptySet(),
    ): String {
        val name = "Viagem " + DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm").format(Instant.ofEpochMilli(trip.startTime).atZone(zone))
        val sb = StringBuilder()
        sb.append("""<?xml version="1.0" encoding="UTF-8"?>""").append('\n')
        sb.append("""<gpx version="1.1" creator="Universal-OBD-Dashboard" xmlns="$GPX_NS" xmlns:obd="$OBD_NS">""").append('\n')
        sb.append("  <metadata><name>").append(xml(name)).append("</name><time>")
            .append(Instant.ofEpochMilli(trip.startTime)).append("</time></metadata>\n")

        // O esquema GPX exige os waypoints antes das trilhas.
        for (d in dtcs) {
            val lat = d.latitude ?: continue
            val lon = d.longitude ?: continue
            val desc = listOfNotNull(
                if (d.kind == "CONFIRMED") "Confirmada" else "Pendente",
                d.rpm?.let { "${number(it)} RPM" },
                d.speedKmh?.let { "${number(it)} km/h" },
                d.coolantC?.let { "${number(it)} °C" },
            ).joinToString(" · ")
            sb.append("  <wpt lat=\"").append(number(lat)).append("\" lon=\"").append(number(lon)).append("\">")
                .append("<time>").append(Instant.ofEpochMilli(d.detectedAt)).append("</time>")
                .append("<name>").append(xml(d.code)).append("</name>")
                .append("<desc>").append(xml(desc)).append("</desc>")
                .append("<type>dtc</type></wpt>\n")
        }

        sb.append("  <trk><name>").append(xml(name)).append("</name>\n")
        var lastAt: Long? = null
        for (s in samples) {
            val lat = s.latitude ?: continue
            val lon = s.longitude ?: continue
            val prev = lastAt
            if (prev == null || s.timestamp - prev > SEGMENT_GAP_MS || s.id in breakBefore) {
                if (prev != null) sb.append("    </trkseg>\n")
                sb.append("    <trkseg>\n")
            }
            lastAt = s.timestamp
            sb.append("      <trkpt lat=\"").append(number(lat)).append("\" lon=\"").append(number(lon)).append("\">")
                .append("<time>").append(Instant.ofEpochMilli(s.timestamp)).append("</time>")
            val ext = listOf(
                "speed_kmh" to (s.speedObdKmh ?: s.speedGpsKmh),
                "rpm" to s.rpm,
                "coolant_c" to s.coolantC,
                "throttle_pct" to s.throttlePct,
                "fuel_lph" to s.fuelLph,
            ).filter { it.second != null }
            if (ext.isNotEmpty()) {
                sb.append("<extensions>")
                ext.forEach { (k, v) -> sb.append("<obd:").append(k).append('>').append(number(v)).append("</obd:").append(k).append('>') }
                sb.append("</extensions>")
            }
            sb.append("</trkpt>\n")
        }
        if (lastAt != null) sb.append("    </trkseg>\n")
        sb.append("  </trk>\n</gpx>\n")
        return sb.toString()
    }

    /** Canal do carro no VBO: nome (sem espaço, igual no cabeçalho e na coluna), unidade e leitura. */
    private class VboChannel(val name: String, val unit: String, val get: (TelemetryLogEntity) -> Double?)

    private val vboChannels = listOf(
        VboChannel("rpm", "rpm") { it.rpm },
        VboChannel("throttle", "%") { it.throttlePct },
        VboChannel("coolant", "degC") { it.coolantC },
        VboChannel("fuel_lph", "L/h") { it.fuelLph },
    )

    /**
     * VBO da Racelogic (texto, CRLF), aberto pelo RaceRender, Telemetry Overlay, Dashware e Circuit Tools: posição em
     * minutos (latitude × 60; longitude × −60, com o oeste positivo, como no VBOX), hora UTC hhmmss.ss, velocidade em
     * km/h, rumo entre um ponto e o seguinte e os canais do carro que a viagem tiver (o valor que faltar repete o último).
     * Só os pontos com GPS.
     */
    fun vbo(trip: TripEntity, samples: List<TelemetryLogEntity>): String {
        val points = samples.filter { it.latitude != null && it.longitude != null }
        val channels = vboChannels.filter { c -> points.any { c.get(it) != null } }
        val created = DateTimeFormatter.ofPattern("dd/MM/yyyy 'at' HH:mm:ss").format(Instant.ofEpochMilli(trip.startTime).atZone(ZoneOffset.UTC))
        val nl = "\r\n"
        val sb = StringBuilder()
        sb.append("File created on ").append(created).append(nl).append(nl)
        sb.append("[header]").append(nl)
        (listOf("time", "latitude", "longitude", "velocity kmh", "heading") + channels.map { it.name }).forEach { sb.append(it).append(nl) }
        sb.append(nl).append("[channel units]").append(nl)
        channels.forEach { sb.append(it.unit).append(nl) }
        sb.append(nl).append("[comments]").append(nl)
        sb.append("Universal-OBD-Dashboard").append(nl).append("Viagem ").append(trip.id).append(nl)
        sb.append(nl).append("[column names]").append(nl)
        sb.append((listOf("time", "lat", "long", "velocity", "heading") + channels.map { it.name }).joinToString(" ")).append(nl)
        sb.append(nl).append("[data]").append(nl)
        val last = DoubleArray(channels.size)
        var heading = 0.0
        points.forEachIndexed { i, s ->
            val lat = s.latitude!!
            val lon = s.longitude!!
            val (fromLat, fromLon, toLat, toLon) = when {
                i > 0 -> listOf(points[i - 1].latitude!!, points[i - 1].longitude!!, lat, lon)
                points.size > 1 -> listOf(lat, lon, points[1].latitude!!, points[1].longitude!!)
                else -> listOf(lat, lon, lat, lon)
            }
            if (fromLat != toLat || fromLon != toLon) heading = bearing(fromLat, fromLon, toLat, toLon)
            val row = mutableListOf(
                vboTime(s.timestamp),
                fixed(lat * 60, 6, 5, sign = true),
                fixed(-lon * 60, 6, 5, sign = true),
                fixed(s.speedObdKmh ?: s.speedGpsKmh ?: 0.0, 3, 3),
                fixed(heading, 3, 2),
            )
            channels.forEachIndexed { c, ch ->
                ch.get(s)?.takeIf { it.isFinite() }?.let { last[c] = it }
                row += fixed(last[c], 5, 3, sign = true)
            }
            row.joinTo(sb, " ")
            sb.append(nl)
        }
        return sb.toString()
    }

    /**
     * KML 2.2 para o Google Earth: o percurso numa linha (quebrada em mais de uma onde o GPS ficou mais de 30 s sem
     * ponto), com estilo, e marcadores de início e fim. Nome e descrição iguais aos do painel.
     */
    fun kml(
        trip: TripEntity,
        samples: List<TelemetryLogEntity>,
        zone: ZoneId = ZoneId.systemDefault(),
        /** Ids das leituras que começam outro trecho (corte da zona de privacidade, como no GPX). */
        breakBefore: Set<Long> = emptySet(),
    ): String {
        val points = samples.filter { it.latitude != null && it.longitude != null }
        val fmt = DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm")
        fun at(ms: Long) = fmt.format(Instant.ofEpochMilli(ms).atZone(zone))
        val end = trip.endTime ?: samples.lastOrNull()?.timestamp ?: trip.startTime
        val name = "Viagem " + at(trip.startTime)
        val description = kmlDescription(at(trip.startTime), at(end), end - trip.startTime, trackKm(points.map { it.latitude!! to it.longitude!! }, points.map { it.timestamp }))
        val segments = mutableListOf<MutableList<TelemetryLogEntity>>()
        var lastAt: Long? = null
        for (p in points) {
            val prev = lastAt
            if (prev == null || p.timestamp - prev > SEGMENT_GAP_MS || p.id in breakBefore) segments += mutableListOf<TelemetryLogEntity>()
            segments.last() += p
            lastAt = p.timestamp
        }
        fun coord(p: TelemetryLogEntity) = number(p.longitude) + "," + number(p.latitude)
        fun line(seg: List<TelemetryLogEntity>) =
            "<LineString><tessellate>1</tessellate><coordinates>" + seg.joinToString(" ") { coord(it) } + "</coordinates></LineString>"
        val sb = StringBuilder()
        sb.append("""<?xml version="1.0" encoding="UTF-8"?>""").append('\n')
        sb.append("""<kml xmlns="$KML_NS">""").append('\n')
        sb.append("<Document>\n")
        sb.append("  <name>").append(xml(name)).append("</name>\n")
        sb.append("  <description>").append(xml(description)).append("</description>\n")
        sb.append("  ").append(KML_STYLES).append('\n')
        if (segments.isNotEmpty()) {
            val geometry = if (segments.size == 1) line(segments[0]) else "<MultiGeometry>" + segments.joinToString("") { line(it) } + "</MultiGeometry>"
            sb.append("  <Placemark><name>Percurso</name><styleUrl>#percurso</styleUrl>").append(geometry).append("</Placemark>\n")
            val first = points.first()
            val last = points.last()
            sb.append("  <Placemark><name>Início</name><description>").append(xml(at(first.timestamp))).append("</description><styleUrl>#inicio</styleUrl><Point><coordinates>")
                .append(coord(first)).append("</coordinates></Point></Placemark>\n")
            sb.append("  <Placemark><name>Fim</name><description>").append(xml(at(last.timestamp))).append("</description><styleUrl>#fim</styleUrl><Point><coordinates>")
                .append(coord(last)).append("</coordinates></Point></Placemark>\n")
        }
        sb.append("</Document>\n</kml>\n")
        return sb.toString()
    }

    const val KML_NS = "http://www.opengis.net/kml/2.2"

    /** Verde da marca (#0F7A40) no percurso e no início, vermelho no fim; o KML usa aabbggrr. */
    private const val KML_STYLES = "<Style id=\"percurso\"><LineStyle><color>ff407a0f</color><width>4</width></LineStyle></Style>" +
        "<Style id=\"inicio\"><IconStyle><color>ff407a0f</color></IconStyle></Style>" +
        "<Style id=\"fim\"><IconStyle><color>ff2f2fd3</color></IconStyle></Style>"

    /** "Início: … · Fim: … · Duração: 12 min · Distância pelo GPS: 3,4 km" (igual ao do painel). */
    internal fun kmlDescription(start: String, end: String, durationMs: Long, km: Double): String =
        "Início: $start · Fim: $end · Duração: ${(durationMs / 60_000.0).roundToLong()} min · " +
            "Distância pelo GPS: " + String.format(Locale.US, "%.1f", km).replace('.', ',') + " km"

    /** Soma do percurso em km, sem atravessar os buracos de mais de 30 s sem GPS. */
    internal fun trackKm(points: List<Pair<Double, Double>>, times: List<Long>): Double {
        var km = 0.0
        for (i in 1 until points.size) {
            if (times[i] - times[i - 1] > SEGMENT_GAP_MS) continue
            km += haversineKm(points[i - 1].first, points[i - 1].second, points[i].first, points[i].second)
        }
        return km
    }

    private fun haversineKm(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
        val dLat = Math.toRadians(lat2 - lat1)
        val dLon = Math.toRadians(lon2 - lon1)
        val a = sin(dLat / 2).let { it * it } + cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) * sin(dLon / 2).let { it * it }
        return 6371.0 * 2 * atan2(sqrt(a), sqrt(1 - a))
    }

    /** Rumo de um ponto ao outro, em graus de 0 a 360 (0 = norte). */
    internal fun bearing(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
        val p1 = Math.toRadians(lat1)
        val p2 = Math.toRadians(lat2)
        val dl = Math.toRadians(lon2 - lon1)
        val y = sin(dl) * cos(p2)
        val x = cos(p1) * sin(p2) - sin(p1) * cos(p2) * cos(dl)
        return (Math.toDegrees(atan2(y, x)) + 360) % 360
    }

    /** Hora UTC no formato do VBOX: hhmmss.ss. */
    internal fun vboTime(ms: Long): String {
        val t = Instant.ofEpochMilli(ms).atZone(ZoneOffset.UTC)
        val cs = (ms % 1000 + 1000) % 1000 / 10
        return String.format(Locale.US, "%02d%02d%02d.%02d", t.hour, t.minute, t.second, cs)
    }

    /** Número de largura fixa: [int] dígitos antes da vírgula (com zeros à esquerda), [dec] depois e, se pedido, o sinal. */
    internal fun fixed(v: Double, int: Int, dec: Int, sign: Boolean = false): String {
        val x = if (v.isFinite()) BigDecimal.valueOf(v).setScale(dec, java.math.RoundingMode.HALF_UP) else BigDecimal.ZERO.setScale(dec)
        val neg = x.signum() < 0
        val body = x.abs().toPlainString().padStart(int + 1 + dec, '0')
        return when {
            neg -> "-$body"
            sign -> "+$body"
            else -> body
        }
    }

    /** Ex.: viagem_7_20251023-0900.csv (início da viagem no fuso local). */
    fun fileName(trip: TripEntity, extension: String, zone: ZoneId = ZoneId.systemDefault()): String =
        "viagem_${trip.id}_" + DateTimeFormatter.ofPattern("yyyyMMdd-HHmm").format(Instant.ofEpochMilli(trip.startTime).atZone(zone)) +
            ".$extension"

    private fun parseExtras(json: String?): Map<String, Double> {
        if (json.isNullOrBlank()) return emptyMap()
        val obj = runCatching { Json.parseToJsonElement(json) as? JsonObject }.getOrNull() ?: return emptyMap()
        return obj.mapNotNull { (k, v) -> (v as? JsonPrimitive)?.doubleOrNull?.let { k to it } }.toMap()
    }

    /** Números sem notação científica nem ".0" supérfluo; Float sem ruído binário (3.9f → "3.9"). */
    private fun number(v: Any?): String = when (v) {
        null -> ""
        is Double -> if (v.isFinite()) BigDecimal.valueOf(v).stripTrailingZeros().toPlainString() else ""
        is Float -> if (v.isFinite()) BigDecimal(v.toString()).stripTrailingZeros().toPlainString() else ""
        else -> v.toString()
    }

    private fun csvField(s: String) =
        if (s.any { it == ',' || it == '"' || it == '\n' || it == '\r' }) "\"" + s.replace("\"", "\"\"") + "\"" else s

    private fun xml(s: String) = buildString(s.length) {
        for (c in s) when (c) {
            '&' -> append("&amp;")
            '<' -> append("&lt;")
            '>' -> append("&gt;")
            '"' -> append("&quot;")
            else -> append(c)
        }
    }
}
