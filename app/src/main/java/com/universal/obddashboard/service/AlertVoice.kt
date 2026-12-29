package com.universal.obddashboard.service

import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Log
import com.universal.obddashboard.AppSettings
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

/**
 * Voz dos avisos ao dirigir e do roteiro de captura. Fala como as instruções de um navegador: abaixa a música
 * enquanto fala (foco de áudio passageiro) e sai pelo som do carro quando o celular está ligado a ele.
 * Usa o motor de voz e a voz escolhidos em Ajustes (ou a melhor voz em português do Brasil instalada, sem internet),
 * com a velocidade escolhida e um som curto antes da fala ([VoiceChoice.leadPcm]).
 * Um só motor de voz no app; a captura o libera ao encerrar ([release]).
 */
object AlertVoice {

    private const val TAG = "AlertVoice"
    private val main = Handler(Looper.getMainLooper())
    private var tts: TextToSpeech? = null
    private var ready = false
    private var engineInUse: String? = null
    private var voiceInUse: String? = null
    private var voices: List<VoiceChoice.VoiceInfo> = emptyList()
    private var languageOk = false
    private val pending = ArrayList<Utterance>()
    private val afterLead = ArrayList<Utterance>()
    private var leading: AudioTrack? = null
    private var speaking = 0
    private var lastAudioAt = 0L
    private var audio: AudioManager? = null
    private var app: Context? = null

    private data class Utterance(val text: String, val critical: Boolean, val flush: Boolean)

    private val attributes: AudioAttributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()
    private val focus: AudioFocusRequest = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
        .setAudioAttributes(attributes)
        .build()

    /**
     * Põe o texto na fila (um aviso não corta o outro). [critical] muda o bipe; [flush] corta o que estiver
     * falando (o roteiro de captura, que fala um passo de cada vez).
     */
    fun speak(context: Context, text: String, critical: Boolean = false, flush: Boolean = false) {
        val clean = text.filterNot { it.isISOControl() }.trim().take(400)
        if (clean.isEmpty()) return
        val u = Utterance(clean, critical, flush)
        val ctx = context.applicationContext
        main.post {
            if (ready) say(u) else {
                if (flush) pending.clear()
                if (pending.size < MAX_PENDING) pending += u
                if (tts == null) start(ctx)
            }
        }
    }

    /** Abre o motor de voz antes do primeiro aviso (início da captura), para ele não chegar atrasado. */
    fun prewarm(context: Context) {
        val ctx = context.applicationContext
        main.post { if (tts == null) start(ctx) }
    }

    /** Solta o motor de voz (fim da captura ou troca de motor/voz nos Ajustes). O próximo aviso abre outro. */
    fun release() {
        main.post { shutdown() }
    }

    /**
     * Motores de voz instalados, vozes em português do Brasil do motor em uso e o que está valendo, para os Ajustes:
     * {loading, engines:[{pkg,label}], engine, defaultEngine, voices:[{name,quality,latency,label}], voice, languageOk}.
     * Sem motor aberto, abre um e devolve loading (a tela pergunta de novo).
     */
    fun options(context: Context): String {
        val ctx = context.applicationContext
        val engines = JSONArray()
        installedEngines(ctx).forEach { (pkg, label) -> engines.put(JSONObject().put("pkg", pkg).put("label", label)) }
        val out = JSONObject().put("engines", engines)
            .put("savedEngine", AppSettings.alertVoiceEngine(ctx) ?: "")
            .put("savedVoice", AppSettings.alertVoiceName(ctx) ?: "")
        val r = java.util.concurrent.CountDownLatch(1)
        val snap = arrayOfNulls<JSONObject>(1)
        main.post {
            if (!ready) {
                if (tts == null) start(ctx)
                snap[0] = JSONObject().put("loading", true)
            } else {
                val list = JSONArray()
                VoiceChoice.usable(voices).forEach {
                    list.put(JSONObject().put("name", it.name).put("quality", it.quality).put("latency", it.latency)
                        .put("label", VoiceChoice.qualityLabel(it.quality)))
                }
                snap[0] = JSONObject().put("loading", false).put("engine", engineInUse ?: "")
                    .put("defaultEngine", tts?.defaultEngine ?: "").put("voices", list)
                    .put("voice", voiceInUse ?: "").put("languageOk", languageOk)
            }
            r.countDown()
        }
        if (Looper.myLooper() != Looper.getMainLooper()) r.await(2, java.util.concurrent.TimeUnit.SECONDS)
        snap[0]?.keys()?.forEach { k -> out.put(k, snap[0]!!.get(k)) }
        return out.toString()
    }

    /** Abre a tela do motor de voz para baixar vozes (a de português do Brasil de alta qualidade). */
    fun installVoicesIntent(context: Context): Intent {
        val i = Intent(TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        AppSettings.alertVoiceEngine(context)?.let { i.setPackage(it) }
        return i
    }

    private fun installedEngines(ctx: Context): List<Pair<String, String>> {
        val pm = ctx.packageManager
        return runCatching {
            pm.queryIntentServices(Intent(TextToSpeech.Engine.INTENT_ACTION_TTS_SERVICE), 0)
                .map { it.serviceInfo.packageName to it.loadLabel(pm).toString() }
                .distinctBy { it.first }.sortedBy { it.second.lowercase() }
        }.getOrDefault(emptyList())
    }

    private fun shutdown() {
        leading?.let { runCatching { it.stop(); it.release() } }
        leading = null
        afterLead.clear()
        tts?.stop()
        tts?.shutdown()
        tts = null
        ready = false
        pending.clear()
        if (speaking > 0) audio?.abandonAudioFocusRequest(focus)
        speaking = 0
    }

    private fun start(ctx: Context) {
        app = ctx
        audio = ctx.getSystemService(AudioManager::class.java)
        val wanted = AppSettings.alertVoiceEngine(ctx)?.takeIf { pkg -> installedEngines(ctx).any { it.first == pkg } }
        val listener = TextToSpeech.OnInitListener { status ->
            main.post {
                val engine = tts ?: return@post
                if (status != TextToSpeech.SUCCESS) {
                    Log.w(TAG, "motor de voz não abriu ($status)")
                    engine.shutdown(); tts = null; pending.clear(); return@post
                }
                configure(ctx, engine)
                engine.setAudioAttributes(attributes)
                engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) {}
                    override fun onDone(utteranceId: String?) { main.post { finished() } }
                    override fun onStop(utteranceId: String?, interrupted: Boolean) { main.post { finished() } }
                    override fun onError(utteranceId: String?, errorCode: Int) {
                        Log.w(TAG, "erro na fala ($errorCode)")
                        main.post { finished() }
                    }
                    @Deprecated("Deprecated in Java")
                    override fun onError(utteranceId: String?) { main.post { finished() } }
                })
                ready = true
                pending.forEach { say(it) }
                pending.clear()
            }
        }
        tts = if (wanted != null) TextToSpeech(ctx, listener, wanted) else TextToSpeech(ctx, listener)
        engineInUse = wanted
    }

    /** Idioma, voz e velocidade. A voz salva só vale se ainda estiver instalada e falar sem internet. */
    private fun configure(ctx: Context, engine: TextToSpeech) {
        val res = engine.setLanguage(Locale.forLanguageTag("pt-BR"))
        languageOk = res != TextToSpeech.LANG_MISSING_DATA && res != TextToSpeech.LANG_NOT_SUPPORTED
        if (!languageOk) Log.w(TAG, "português do Brasil indisponível no motor de voz ($res)")
        voices = runCatching {
            engine.voices.orEmpty().map { v ->
                VoiceChoice.VoiceInfo(
                    v.name, v.locale.toLanguageTag(), v.quality, v.latency, v.isNetworkConnectionRequired,
                    v.features.orEmpty().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED),
                )
            }
        }.getOrDefault(emptyList())
        val chosen = VoiceChoice.pick(voices, AppSettings.alertVoiceName(ctx))
        voiceInUse = chosen?.let { c -> engine.voices?.firstOrNull { it.name == c.name }?.let { engine.voice = it; c.name } }
        if (engineInUse == null) engineInUse = engine.defaultEngine
    }

    private fun say(u: Utterance) {
        val engine = tts ?: return
        val ctx = app
        if (u.flush) {
            leading?.let { runCatching { it.stop(); it.release() } }
            leading = null
            afterLead.clear()
            engine.stop() // onStop baixa o contador das falas cortadas
        }
        if (leading != null) { afterLead += u; return }
        val starting = speaking == 0
        if (starting) {
            val granted = audio?.requestAudioFocus(focus)
            if (granted != null && granted != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) Log.w(TAG, "foco de áudio negado ($granted)")
        }
        speaking++
        if (ctx != null) engine.setSpeechRate(AppSettings.alertVoiceRate(ctx).toFloat())
        val idle = SystemClock.elapsedRealtime() - lastAudioAt > LEAD_AFTER_IDLE_MS
        val lead = if (ctx != null && starting && idle) VoiceChoice.leadPcm(AppSettings.alertVoiceLead(ctx), u.critical) else ShortArray(0)
        if (lead.isNotEmpty() && playLead(lead)) { afterLead += u; return }
        utter(engine, u)
    }

    private fun utter(engine: TextToSpeech, u: Utterance) {
        if (engine.speak(u.text, TextToSpeech.QUEUE_ADD, null, "aviso-${System.nanoTime()}") != TextToSpeech.SUCCESS) finished()
    }

    /** Toca o som antes da fala e só depois solta as falas que chegaram nesse meio-tempo. */
    private fun playLead(pcm: ShortArray): Boolean = runCatching {
        val track = AudioTrack.Builder()
            .setAudioAttributes(attributes)
            .setAudioFormat(
                AudioFormat.Builder().setSampleRate(VoiceChoice.SAMPLE_RATE)
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build(),
            )
            .setTransferMode(AudioTrack.MODE_STATIC)
            .setBufferSizeInBytes(pcm.size * 2)
            .build()
        track.write(pcm, 0, pcm.size)
        track.play()
        leading = track
        main.postDelayed({
            if (leading !== track) return@postDelayed
            runCatching { track.stop(); track.release() }
            leading = null
            lastAudioAt = SystemClock.elapsedRealtime()
            val engine = tts
            val queued = afterLead.toList()
            afterLead.clear()
            queued.forEachIndexed { i, q ->
                if (engine == null) { if (i == 0) finished(); return@forEachIndexed }
                if (i > 0) speaking++
                utter(engine, q)
            }
        }, VoiceChoice.durationMs(pcm) + 40)
        true
    }.getOrElse { Log.w(TAG, "som antes da fala falhou", it); false }

    private fun finished() {
        lastAudioAt = SystemClock.elapsedRealtime()
        if (speaking == 0) return
        speaking--
        if (speaking == 0) audio?.abandonAudioFocusRequest(focus)
    }

    private const val MAX_PENDING = 5
    /** O Bluetooth do carro dorme uns 3 s depois do último som; antes disso não precisa do som de abertura. */
    private const val LEAD_AFTER_IDLE_MS = 2500L
}
