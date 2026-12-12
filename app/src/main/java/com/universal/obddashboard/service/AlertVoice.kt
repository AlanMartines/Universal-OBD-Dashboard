package com.universal.obddashboard.service

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.Locale

/**
 * Voz dos avisos ao dirigir. Fala como as instruções de um navegador: abaixa a música enquanto fala
 * (foco de áudio passageiro) e sai pelo som do carro quando o celular está ligado a ele.
 * Um só motor de voz no app; a captura o libera ao encerrar ([release]).
 */
object AlertVoice {

    private val main = Handler(Looper.getMainLooper())
    private var tts: TextToSpeech? = null
    private var ready = false
    private val pending = ArrayList<String>()
    private var speaking = 0
    private var audio: AudioManager? = null

    private val attributes: AudioAttributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()
    private val focus: AudioFocusRequest = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
        .setAudioAttributes(attributes)
        .build()

    /** Põe o texto na fila (um aviso não corta o outro). */
    fun speak(context: Context, text: String) {
        val clean = text.filterNot { it.isISOControl() }.trim().take(400)
        if (clean.isEmpty()) return
        val app = context.applicationContext
        main.post {
            if (ready) say(clean) else {
                if (pending.size < MAX_PENDING) pending += clean
                if (tts == null) start(app)
            }
        }
    }

    /** Solta o motor de voz (fim da captura). O próximo aviso abre outro. */
    fun release() {
        main.post {
            tts?.stop()
            tts?.shutdown()
            tts = null
            ready = false
            pending.clear()
            if (speaking > 0) audio?.abandonAudioFocusRequest(focus)
            speaking = 0
        }
    }

    private fun start(app: Context) {
        audio = app.getSystemService(AudioManager::class.java)
        tts = TextToSpeech(app) { status ->
            main.post {
                val engine = tts ?: return@post
                if (status != TextToSpeech.SUCCESS) { engine.shutdown(); tts = null; pending.clear(); return@post }
                engine.language = Locale.forLanguageTag("pt-BR")
                engine.setAudioAttributes(attributes)
                engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) {}
                    override fun onDone(utteranceId: String?) { main.post { finished() } }
                    @Deprecated("Deprecated in Java")
                    override fun onError(utteranceId: String?) { main.post { finished() } }
                })
                ready = true
                pending.forEach { say(it) }
                pending.clear()
            }
        }
    }

    private fun say(text: String) {
        val engine = tts ?: return
        if (speaking == 0) audio?.requestAudioFocus(focus)
        speaking++
        if (engine.speak(text, TextToSpeech.QUEUE_ADD, null, "aviso-${System.nanoTime()}") != TextToSpeech.SUCCESS) finished()
    }

    private fun finished() {
        if (speaking == 0) return
        speaking--
        if (speaking == 0) audio?.abandonAudioFocusRequest(focus)
    }

    private const val MAX_PENDING = 5
}
