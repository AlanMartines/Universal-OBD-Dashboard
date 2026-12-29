package com.universal.obddashboard.service

import com.universal.obddashboard.obd.AlertLevel

/**
 * Avisos falados ao dirigir (Ajustes → Painel e alertas → Ao dirigir): quais avisos falam e o texto dito.
 * O texto sai sem símbolos e com as unidades por extenso, para a voz em português ler direito.
 */
object AlertSpeech {
    const val OFF = "off"
    const val CRITICAL = "critical"
    const val ALL = "all"

    /** Valor guardado → modo válido; sem valor ou desconhecido, críticos e de atenção. */
    fun normalizeMode(value: String?): String = when (value) {
        OFF, CRITICAL, ALL -> value
        else -> ALL
    }

    fun shouldSpeak(mode: String, level: AlertLevel): Boolean = when (normalizeMode(mode)) {
        OFF -> false
        CRITICAL -> level == AlertLevel.CRITICAL
        else -> level != AlertLevel.INFO
    }

    /**
     * "Alerta crítico." ou "Atenção." e a mensagem. O crítico fala tudo (traz o que fazer);
     * o de atenção, só a primeira frase, para não ocupar a atenção de quem dirige.
     */
    fun text(level: AlertLevel, message: String): String {
        val clean = spoken(message)
        val body = if (level == AlertLevel.CRITICAL) clean else firstSentence(clean)
        val prefix = if (level == AlertLevel.CRITICAL) "Alerta crítico." else "Atenção."
        return "$prefix $body".trim().take(MAX_CHARS)
    }

    internal fun spoken(message: String): String {
        var s = message.filterNot { it.isISOControl() }
        s = s.replace(Regex("(\\p{L})\\(s\\)"), "$1s")                       // falha(s) → falhas
        s = s.replace(Regex("\\(MIL\\)"), "")
        // Código de falha soletrado: P0301 → "P 0 3 0 1"
        s = s.replace(Regex("\\b([PBCU])([0-9A-F]{4})\\b")) { m -> m.groupValues[1] + " " + m.groupValues[2].toList().joinToString(" ") }
        s = s.replace(Regex("(\\d)\\.(\\d)"), "$1,$2")                       // 12.1 → 12,1
        s = s.replace(Regex("\\s*°\\s*C\\b"), " graus")
        s = s.replace(Regex("\\bA/C\\b"), "ar-condicionado")
        s = s.replace(Regex("\\bECU\\b"), "central do motor")
        for (u in UNITS) s = u.regex.replace(s) { m -> u.say(m.groupValues[1]) }
        s = s.replace(Regex("(\\d)\\s*%"), "$1 por cento")
        s = s.replace(Regex("\\bRPM\\b", RegexOption.IGNORE_CASE), "rotações por minuto")
        s = s.replace("±", " mais ou menos ")
        s = s.replace(Regex("(\\p{L})/(\\p{L})"), "$1 ou $2")                 // alternador/correia
        s = s.replace(Regex("\\s*\\(([^()]*)\\)"), ", $1,")                   // parênteses viram pausas
        // Ícones e emojis (⚠, ▲…) não são lidos: saem depois de o "°" virar "graus"
        s = s.filter { Character.getType(it) != Character.OTHER_SYMBOL.toInt() && !it.isSurrogate() }
        s = s.replace(Regex(",\\s*([,.:;])"), "$1")
        s = s.replace(Regex("\\s+"), " ").trim()
        return s
    }

    private fun firstSentence(s: String): String {
        val end = Regex("[.!?](\\s|$)").find(s) ?: return s
        return s.substring(0, end.range.first + 1)
    }

    private const val MAX_CHARS = 400

    /**
     * Unidade depois de um número, por extenso: singular só com 1 exato, e número feminino por extenso
     * (uma libra, duas horas, vinte e uma libras), que a voz leria no masculino.
     */
    private class SpokenUnit(symbol: String, val singular: String, val plural: String, val feminine: Boolean = false) {
        val regex = Regex("(?<![\\d,])(\\d+(?:,\\d+)?)\\s*$symbol")
        fun say(n: String): String {
            val word = if (n == "1") singular else plural
            val number = if (feminine && n.all { it.isDigit() }) feminineNumber(n.toInt()) ?: n else n
            return "$number $word"
        }
    }

    private val UNITS = listOf(
        SpokenUnit("km/h\\b", "quilômetro por hora", "quilômetros por hora"),
        SpokenUnit("km/l\\b", "quilômetro por litro", "quilômetros por litro"),
        SpokenUnit("km\\b(?!/)", "quilômetro", "quilômetros"),
        SpokenUnit("L/h\\b", "litro por hora", "litros por hora"),
        SpokenUnit("L\\b(?!/)", "litro", "litros"),
        SpokenUnit("V\\b", "volt", "volts"),
        SpokenUnit("psi\\b", "libra", "libras", feminine = true),
        SpokenUnit("kPa\\b", "quilopascal", "quilopascais"),
        SpokenUnit("min\\b", "minuto", "minutos"),
        SpokenUnit("h\\b(?!/)", "hora", "horas", feminine = true),
        SpokenUnit("s\\b(?!/)", "segundo", "segundos"),
    )

    private val ONES_F = listOf(
        "zero", "uma", "duas", "três", "quatro", "cinco", "seis", "sete", "oito", "nove", "dez", "onze", "doze", "treze",
        "catorze", "quinze", "dezesseis", "dezessete", "dezoito", "dezenove",
    )
    private val TENS = listOf("", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa")
    private val HUNDREDS_F = listOf(
        "", "cento", "duzentas", "trezentas", "quatrocentas", "quinhentas", "seiscentas", "setecentas", "oitocentas", "novecentas",
    )

    /** 0 a 999 por extenso no feminino; null fora disso (a voz lê os algarismos). */
    internal fun feminineNumber(n: Int): String? {
        if (n !in 0..999) return null
        if (n == 100) return "cem"
        val parts = ArrayList<String>()
        if (n >= 100) parts += HUNDREDS_F[n / 100]
        val rest = n % 100
        if (rest in 1..19 || (n == 0)) parts += ONES_F[rest]
        else if (rest >= 20) parts += if (rest % 10 == 0) TENS[rest / 10] else "${TENS[rest / 10]} e ${ONES_F[rest % 10]}"
        return parts.joinToString(" e ")
    }
}
