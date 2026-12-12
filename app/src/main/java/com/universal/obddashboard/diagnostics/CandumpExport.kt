package com.universal.obddashboard.diagnostics

import com.universal.obddashboard.can.Slcan
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.longOrNull

/**
 * Quadros da rede CAN de uma gravação de diagnóstico (.jsonl) no formato de log do candump (`candump -l`), que o
 * SavvyCAN e o can-utils (canplayer, log2asc…) abrem: uma linha por quadro, `(segundos.microssegundos) can0 ID#DADOS`.
 * O ID tem 3 dígitos hexadecimais (11 bits) ou 8 (29 bits); os dados vão em hexadecimal maiúsculo, sem espaço.
 *
 * Entram as duas escutas que o app grava: a do ESP32 durante a captura (`"type":"esp32"`, linha slcan) e a do console
 * pelo ELM327 (`"type":"can"`, linha do ATMA). O horário é o da gravação no celular (milissegundos). Kotlin puro.
 */
object CandumpExport {

    const val INTERFACE = "can0"

    /** Escreve em [out] e devolve quantos quadros saíram. Linhas que não são quadro (estado, sensores) ficam de fora. */
    fun convert(lines: Sequence<String>, out: Appendable, iface: String = INTERFACE): Int {
        var count = 0
        for (line in lines) {
            val frame = frameOf(line) ?: continue
            out.append(format(frame.first, frame.second, frame.third, iface)).append('\n')
            count++
        }
        return count
    }

    /** Uma linha do log: `(1764072000.123000) can0 2A0#0380` ou `(…) can0 18DAF110#0102`. */
    fun format(timeMs: Long, id: String, data: List<Int>, iface: String = INTERFACE): String {
        val sec = Math.floorDiv(timeMs, 1000L)
        val micros = Math.floorMod(timeMs, 1000L) * 1000
        return "(" + sec + "." + micros.toString().padStart(6, '0') + ") " + iface + " " + id + "#" +
            data.joinToString("") { "%02X".format(it) }
    }

    /** (horário em ms, ID já com 3 ou 8 dígitos, dados) de uma linha do .jsonl, ou null se não for quadro CAN. */
    internal fun frameOf(line: String): Triple<Long, String, List<Int>>? {
        // Filtro barato antes do JSON: a maior parte das linhas é OBD, GPS ou sensores.
        val esp = line.contains("\"type\":\"esp32\"")
        if (!esp && !line.contains("\"type\":\"can\"")) return null
        val obj = runCatching { Json.parseToJsonElement(line) as? JsonObject }.getOrNull() ?: return null
        val t = (obj["t"] as? JsonPrimitive)?.longOrNull ?: return null
        val l = (obj["l"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return null
        return when ((obj["type"] as? JsonPrimitive)?.content) {
            "esp32" -> Slcan.parse(l)?.let { f ->
                val extended = l.trim().startsWith("T")
                Triple(t, if (extended) "%08X".format(f.id) else "%03X".format(f.id), f.data.toList())
            }
            "can" -> CanListener.parseFrame(l)?.let { f -> Triple(t, f.id.uppercase(), f.data) }
            else -> null
        }
    }

    /** Ex.: diag_20261123-090000_uno.jsonl → diag_20261123-090000_uno.log */
    fun fileName(recording: String) = recording.substringBeforeLast('.') + ".log"
}
