package com.universal.obddashboard.can

import com.universal.obddashboard.obd.FormulaEvaluator
import java.math.BigDecimal
import java.math.MathContext
import kotlin.math.abs

/**
 * Arquivo DBC (formato da Vector, aberto pelo SavvyCAN, cantools, can-utils e afins) com os sinais da rede CAN do perfil.
 * Kotlin puro, sem Android.
 *
 * O perfil descreve cada sinal por bytes (A, B, C…) e uma fórmula; o DBC quer bit inicial, tamanho, ordem dos bytes,
 * fator e deslocamento. Em vez de interpretar o texto da fórmula, ela é avaliada: primeiro se descobre quais bits do
 * quadro mudam o resultado (um campo contínuo), depois o fator e o deslocamento pelos valores do campo. Os bytes vêm
 * na ordem da fórmula (A é o mais significativo: big-endian, Motorola no DBC). A fórmula original vai no comentário de
 * cada sinal, com a situação (confirmado/provável); quando ela não é uma reta, o comentário avisa.
 *
 * Sinais na forma por bits (de um DBC importado) vão direto, com o multiplex quando houver.
 *
 * Só leitura: o arquivo descreve o que a escuta recebe, e o app não transmite nada na rede.
 */
object CanDbc {

    /** Como o sinal entra no DBC. [startBit] segue a convenção do DBC (no Motorola, o bit mais significativo). */
    data class Layout(
        val startBit: Int,
        val size: Int,
        val bigEndian: Boolean,
        val signed: Boolean,
        val factor: Double,
        val offset: Double,
        /** Aviso para o comentário quando a fórmula não cabe exatamente em fator e deslocamento. */
        val note: String? = null,
    )

    private const val NODE = "Vector__XXX"

    /** Aproximação na conta do fator: a fórmula usa ponto flutuante (ex.: /160). */
    private const val TOLERANCE = 1e-6

    fun generate(profileId: String, vehicleName: String, signals: List<CompiledCanSignal>): String {
        val sb = StringBuilder()
        sb.append("VERSION \"\"\n\n\n")
        sb.append("NS_ :\n")
        listOf("NS_DESC_", "CM_", "BA_DEF_", "BA_", "VAL_", "CAT_DEF_", "CAT_", "FILTER", "BA_DEF_DEF_", "EV_DATA_",
            "ENVVAR_DATA_", "SGTYPE_", "SGTYPE_VAL_", "BA_DEF_SGTYPE_", "BA_SGTYPE_", "SIG_TYPE_REF_", "VAL_TABLE_",
            "SIG_GROUP_", "SIG_VALTYPE_", "SIGTYPE_VALTYPE_", "BO_TX_BU_", "BA_DEF_REL_", "BA_REL_", "BA_DEF_DEF_REL_",
            "BU_SG_REL_", "BU_EV_REL_", "BU_BO_REL_", "SG_MUL_VAL_").forEach { sb.append('\t').append(it).append('\n') }
        sb.append("\nBS_:\n\nBU_:\n\n")

        val comments = mutableListOf<String>()
        comments += "CM_ \"" + text("Sinais da rede CAN do perfil $profileId ($vehicleName), gerados pelo Universal OBD Dashboard. " +
            "Só leitura: a escuta é passiva (listen-only) e nada é transmitido para o carro.") + "\";"
        val byFrame = signals.groupBy { it.frameId }.toSortedMap()
        for ((frameId, list) in byFrame) {
            val extended = list.any { it.def.frame.trim().length > 3 } || frameId > 0x7FF
            val dbcId = if (extended) (frameId.toLong() or 0x80000000L) else frameId.toLong()
            val hexId = if (extended) "%08X".format(frameId) else "%03X".format(frameId)
            sb.append("BO_ ").append(dbcId).append(" ID_").append(hexId).append(": 8 ").append(NODE).append('\n')
            val laid = list.map { it to layout(it) }.sortedWith(compareBy({ it.second.startBit }, { it.first.def.id }))
            // Quadro multiplexado: um seletor (M) por quadro, o do primeiro sinal que tem multiplex.
            val selector = list.firstNotNullOfOrNull { it.def.multiplex }
            if (selector != null) {
                val max = if (selector.bitLength >= 63) Long.MAX_VALUE else (1L shl selector.bitLength) - 1
                sb.append(" SG_ MUX_").append(hexId).append(" M : ").append(selector.startBit).append('|')
                    .append(selector.bitLength).append('@').append(if (selector.byteOrder == CanBits.MOTOROLA) '0' else '1')
                    .append("+ (1,0) [0|").append(max).append("] \"\" ").append(NODE).append('\n')
            }
            for ((s, l) in laid) {
                val m = s.def.multiplex?.takeIf {
                    it.startBit == selector?.startBit && it.bitLength == selector.bitLength && it.byteOrder == selector.byteOrder
                }
                val rawMax = if (l.signed) (1L shl (l.size - 1)) - 1 else (1L shl l.size) - 1
                val rawMin = if (l.signed) -(1L shl (l.size - 1)) else 0L
                val a = rawMin * l.factor + l.offset
                val b = rawMax * l.factor + l.offset
                val min = s.def.min ?: minOf(a, b)
                val max = s.def.max ?: maxOf(a, b)
                sb.append(" SG_ ").append(name(s.def.id)).append(if (m != null) " m${m.value}" else "").append(" : ")
                    .append(l.startBit).append('|').append(l.size).append('@').append(if (l.bigEndian) '0' else '1')
                    .append(if (l.signed) '-' else '+')
                    .append(" (").append(num(l.factor)).append(',').append(num(l.offset)).append(") [")
                    .append(num(min)).append('|').append(num(max)).append("] \"").append(text(s.def.unit)).append("\" ")
                    .append(NODE).append('\n')
                val status = when (s.def.status?.lowercase()) {
                    "confirmado" -> "confirmado"
                    "provavel", "provável" -> "provável"
                    null, "" -> "não informada no perfil"
                    else -> s.def.status
                }
                val comment = buildString {
                    append(s.def.name).append(". Situação: ").append(status).append('.')
                    val start = s.def.start
                    if (s.bits == null && start != null) {
                        append(" Fórmula do perfil: ").append(s.def.formula).append(" (bytes ").append(start).append(" a ")
                            .append(start + s.def.length - 1).append(").")
                    }
                    if (s.def.multiplex != null && m == null) append(" Vale só com o seletor ${s.def.multiplex.value} de outro campo do quadro.")
                    l.note?.let { append(' ').append(it) }
                }
                comments += "CM_ SG_ $dbcId ${name(s.def.id)} \"" + text(comment) + "\";"
            }
            sb.append('\n')
        }
        comments.forEach { sb.append(it).append('\n') }
        return sb.toString()
    }

    /** Ex.: fiat_uno_vivace_7gf.dbc */
    fun fileName(profileId: String) = profileId.replace(Regex("[^A-Za-z0-9_.-]"), "_") + ".dbc"

    /**
     * Acha o campo de bits e a reta do sinal. Os bytes do sinal formam um número big-endian (A no topo); o bit 0 dele é
     * o menos significativo do último byte.
     */
    fun layout(s: CompiledCanSignal): Layout {
        s.bits?.let { b ->
            // Forma por bits: o perfil já diz tudo o que o DBC quer.
            return Layout(b.startBit, b.length, b.motorola, s.def.signed, round(s.def.factor), round(s.def.offset))
        }
        val nBits = s.def.length * 8
        val eval = { raw: Long -> evalRaw(s, raw) }
        // Quais bits mudam o resultado, a partir de alguns valores de base.
        val all = if (nBits >= 63) Long.MAX_VALUE else (1L shl nBits) - 1
        val bases = listOf(0L, all, 0x5555555555555555L and all, 0x2AAAAAAAAAAAAAAAL and all, 1L and all)
        val used = (0 until nBits).filter { bit ->
            bases.any { base -> differs(eval(base), eval(base xor (1L shl bit))) }
        }
        val lo = used.minOrNull() ?: 0
        val hi = used.maxOrNull() ?: (nBits - 1)
        val size = hi - lo + 1
        val note = if (used.isNotEmpty() && used.size != size) "Os bits usados não são contínuos: o DBC traz o trecho inteiro." else null

        fun value(field: Long) = eval(field shl lo)
        val fieldMax = if (size >= 63) Long.MAX_VALUE else (1L shl size) - 1
        val samples = listOf(0L, 1L, 2L, 3L, fieldMax / 3, fieldMax / 2, fieldMax - 1, fieldMax).filter { it in 0..fieldMax }.distinct()

        val byteOf = { bit: Int -> (s.def.start ?: 0) + (s.def.length - 1 - bit / 8) }
        val sameByte = lo / 8 == hi / 8
        val startBit = if (sameByte) byteOf(lo) * 8 + lo % 8 else byteOf(hi) * 8 + hi % 8

        fun fit(raw: (Long) -> Long, from: List<Long>): Pair<Double, Double>? {
            val pts = from.mapNotNull { f -> value(f).takeIf { it.isFinite() }?.let { raw(f).toDouble() to it } }
            if (pts.size < 2) return null
            val (x0, y0) = pts[0]
            val (x1, y1) = pts.first { it.first != x0 }
            val factor = (y1 - y0) / (x1 - x0)
            val offset = y0 - factor * x0
            val ok = pts.all { (x, y) -> abs(factor * x + offset - y) <= TOLERANCE * maxOf(1.0, abs(y)) }
            return if (ok) round(factor) to round(offset) else null
        }
        val unsigned = { f: Long -> f }
        val signed = { f: Long -> if (size < 64 && f >= (1L shl (size - 1))) f - (1L shl size) else f }

        fit(unsigned, samples)?.let { (f, o) -> return Layout(startBit, size, !sameByte, false, f, o, note) }
        if (size >= 2) fit(signed, samples)?.let { (f, o) -> return Layout(startBit, size, !sameByte, true, f, o, note) }
        // Reta fora do zero (ex.: rotação com 0 = motor parado e A*32+16 no resto).
        fit(unsigned, samples.filter { it > 0 })?.let { (f, o) ->
            val zero = value(0)
            val n = listOfNotNull(note, "Com o valor bruto 0, o perfil dá ${num(zero)}; o resto segue a reta.").joinToString(" ")
            return Layout(startBit, size, !sameByte, false, f, o, n)
        }
        val n = listOfNotNull(note, "A fórmula não é uma reta: o DBC traz o valor bruto, e o valor real sai da fórmula do perfil.")
            .joinToString(" ")
        return Layout(startBit, size, !sameByte, false, 1.0, 0.0, n)
    }

    private fun evalRaw(s: CompiledCanSignal, raw: Long): Double {
        val expr = s.expr ?: return Double.NaN
        val bytes = IntArray(s.def.length) { i -> ((raw ushr ((s.def.length - 1 - i) * 8)) and 0xFF).toInt() }
        return FormulaEvaluator.evaluateBytes(expr, bytes)
    }

    private fun differs(a: Double, b: Double) = when {
        a.isNaN() && b.isNaN() -> false
        a.isNaN() || b.isNaN() -> true
        else -> abs(a - b) > TOLERANCE * maxOf(1.0, abs(a))
    }

    /** Tira o ruído do ponto flutuante: 0.06250000001 → 0.0625. */
    private fun round(v: Double): Double =
        if (v == 0.0) 0.0 else BigDecimal(v).round(MathContext(10)).toDouble()

    private fun num(v: Double): String = round(v).let { if (it == 0.0) "0" else BigDecimal.valueOf(it).stripTrailingZeros().toPlainString() }

    /** Nome de sinal válido no DBC (letras, números e _; não começa com número). */
    private fun name(id: String): String {
        val n = id.replace(Regex("[^A-Za-z0-9_]"), "_")
        return if (n.firstOrNull()?.isDigit() != false) "S_$n" else n
    }

    /** Texto entre aspas no DBC: sem aspas duplas nem quebras de linha dentro. */
    private fun text(s: String) = s.replace('"', '\'').replace(Regex("[\\r\\n]+"), " ")
}
