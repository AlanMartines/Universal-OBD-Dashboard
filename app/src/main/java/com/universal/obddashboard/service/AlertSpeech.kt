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
        s = s.replace(Regex("(\\d)\\s*km/h\\b"), "$1 quilômetros por hora")
        s = s.replace(Regex("(\\d)\\s*km/l\\b"), "$1 quilômetros por litro")
        s = s.replace(Regex("(\\d)\\s*km\\b(?!/)"), "$1 quilômetros")
        s = s.replace(Regex("(\\d)\\s*L/h\\b"), "$1 litros por hora")
        s = s.replace(Regex("(\\d)\\s*L\\b"), "$1 litros")
        s = s.replace(Regex("(\\d)\\s*V\\b"), "$1 volts")
        s = s.replace(Regex("(\\d)\\s*psi\\b"), "$1 libras")
        s = s.replace(Regex("(\\d)\\s*kPa\\b"), "$1 quilopascais")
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
}
