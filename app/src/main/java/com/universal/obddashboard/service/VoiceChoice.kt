package com.universal.obddashboard.service

import kotlin.math.PI
import kotlin.math.min
import kotlin.math.sin

/**
 * Escolhas da voz dos avisos, sem Android: qual voz usar, o som curto antes da fala e os limites dos ajustes.
 * O [AlertVoice] só aplica o que sai daqui.
 */
object VoiceChoice {

    /** O que o motor de voz diz de cada voz (android.speech.tts.Voice). */
    data class VoiceInfo(
        val name: String,
        val localeTag: String,
        val quality: Int,
        val latency: Int,
        val network: Boolean,
        val notInstalled: Boolean,
    )

    /** Som antes do aviso: bipe, ruído quase inaudível (só acorda o Bluetooth) ou nada. */
    const val LEAD_BEEP = "beep"
    const val LEAD_QUIET = "quiet"
    const val LEAD_NONE = "none"

    const val RATE_MIN = 0.8
    const val RATE_MAX = 1.2
    const val RATE_DEFAULT = 1.0

    /** Saída da voz: o caminho comum (como um navegador) ou o canal de chamada do Bluetooth (ver AlertVoice). */
    const val OUTPUT_AUTO = "auto"
    const val OUTPUT_CALL = "call"

    fun normalizeOutput(value: String?): String = if (value == OUTPUT_CALL) OUTPUT_CALL else OUTPUT_AUTO

    fun normalizeLead(value: String?): String = when (value) {
        LEAD_BEEP, LEAD_QUIET, LEAD_NONE -> value
        else -> LEAD_BEEP
    }

    fun normalizeRate(value: Double?): Double =
        value?.takeIf { it.isFinite() }?.coerceIn(RATE_MIN, RATE_MAX) ?: RATE_DEFAULT

    fun isPtBr(tag: String): Boolean {
        val t = tag.replace('_', '-').lowercase()
        return t == "pt-br" || t.startsWith("pt-br-")
    }

    /** Vozes que podem ser escolhidas: português do Brasil, já instaladas e que falam sem internet. */
    fun usable(voices: List<VoiceInfo>): List<VoiceInfo> =
        voices.filter { isPtBr(it.localeTag) && !it.network && !it.notInstalled }
            .sortedWith(compareByDescending<VoiceInfo> { it.quality }.thenBy { it.latency }.thenBy { it.name })

    /**
     * A voz salva, se ainda estiver instalada e sem internet; senão a melhor em português do Brasil
     * (maior qualidade, depois menor atraso). null: fica a voz padrão do motor para o idioma.
     */
    fun pick(voices: List<VoiceInfo>, saved: String?): VoiceInfo? {
        val ok = usable(voices)
        return ok.firstOrNull { it.name == saved } ?: ok.firstOrNull()
    }

    /** Nome curto para a lista: qualidade pela escala do Android (300 normal, 400 alta, 500 muito alta). */
    fun qualityLabel(quality: Int): String = when {
        quality >= 500 -> "muito alta"
        quality >= 400 -> "alta"
        quality >= 300 -> "normal"
        else -> "baixa"
    }

    const val SAMPLE_RATE = 24_000
    private const val QUIET_MS = 300
    private const val QUIET_AMPLITUDE = 58 // cerca de −55 dBFS: não se ouve, mas mantém a saída acordada
    private const val BEEP_MS = 160
    private const val BEEP_GAP_MS = 70
    private const val BEEP_AMPLITUDE = 0.28
    private const val FADE_MS = 10

    /**
     * Som antes da fala, em PCM 16 bits mono a [SAMPLE_RATE]. Começa por um trecho quase mudo, para o Bluetooth
     * do carro já estar tocando quando vier o bipe ou a voz (ele dorme depois de uns segundos sem áudio e corta o começo).
     * Bipe: um tom no aviso de atenção, dois subindo no crítico. Vazio com [LEAD_NONE].
     */
    fun leadPcm(lead: String, critical: Boolean): ShortArray {
        if (normalizeLead(lead) == LEAD_NONE) return ShortArray(0)
        val out = ArrayList<Short>()
        val quiet = SAMPLE_RATE * QUIET_MS / 1000
        var seed = 12345
        repeat(quiet) {
            seed = seed * 1103515245 + 12345
            out += (((seed ushr 16) % (2 * QUIET_AMPLITUDE + 1)) - QUIET_AMPLITUDE).toShort()
        }
        if (normalizeLead(lead) == LEAD_BEEP) {
            val tones = if (critical) listOf(880.0, 1320.0) else listOf(880.0)
            tones.forEachIndexed { i, f ->
                if (i > 0) repeat(SAMPLE_RATE * BEEP_GAP_MS / 1000) { out += 0 }
                val n = SAMPLE_RATE * BEEP_MS / 1000
                val fade = SAMPLE_RATE * FADE_MS / 1000
                for (k in 0 until n) {
                    val env = min(1.0, min(k, n - 1 - k).toDouble() / fade)
                    out += (sin(2 * PI * f * k / SAMPLE_RATE) * env * BEEP_AMPLITUDE * Short.MAX_VALUE).toInt().toShort()
                }
            }
            repeat(SAMPLE_RATE * 120 / 1000) { out += 0 } // pausa curta entre o bipe e a voz
        }
        return out.toShortArray()
    }

    fun durationMs(pcm: ShortArray): Long = pcm.size * 1000L / SAMPLE_RATE
}
