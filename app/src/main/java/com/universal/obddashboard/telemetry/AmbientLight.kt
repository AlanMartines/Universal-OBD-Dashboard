package com.universal.obddashboard.telemetry

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Handler
import android.os.Looper

/**
 * Dia ou noite pela luz do ambiente, para o "Luz auto" dos mostradores. Muda só quando a luz fica do outro lado do
 * limite por [HOLD_MS] seguidos (um túnel, a sombra de um viaduto ou um farol de frente não trocam o tema), e os dois
 * limites são afastados (histerese): escurece abaixo de [NIGHT_LUX] e clareia acima de [DAY_LUX].
 */
class LightHysteresis {
    /** "day" ou "night"; null até a primeira decisão. */
    var scheme: String? = null
        private set
    private var pending: String? = null
    private var pendingSince = 0L

    /** @return o novo estado quando ele muda; null quando continua igual */
    fun onLux(lux: Float, now: Long): String? {
        val wants = when {
            lux < NIGHT_LUX -> "night"
            lux > DAY_LUX -> "day"
            else -> scheme ?: if (lux < (NIGHT_LUX + DAY_LUX) / 2) "night" else "day"
        }
        if (wants == scheme) {
            pending = null
            return null
        }
        // Primeira leitura: decide logo (não espera 30 s para o tema certo ao abrir o app)
        if (scheme == null) {
            scheme = wants
            return wants
        }
        if (pending != wants) {
            pending = wants
            pendingSince = now
            return null
        }
        if (now - pendingSince < HOLD_MS) return null
        scheme = wants
        pending = null
        return wants
    }

    companion object {
        const val NIGHT_LUX = 10f
        const val DAY_LUX = 60f
        const val HOLD_MS = 30_000L
    }
}

/**
 * Sensor de luz do celular ligado só com a tela do app à vista (gasto quase nulo). Sem sensor, não faz nada.
 * O sensor só avisa quando o valor muda; parado no escuro ele pode ficar calado, então a cada [TICK_MS] a última
 * leitura é conferida de novo (para completar os 30 s) e o estado é reenviado a cada [RESEND_MS] (a tela
 * descarta a luz ambiente que fica velha e volta ao relógio).
 */
class AmbientLight(context: Context, private val onScheme: (String) -> Unit) : SensorEventListener {
    private val manager = context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
    private val sensor = manager?.getDefaultSensor(Sensor.TYPE_LIGHT)
    private val logic = LightHysteresis()
    private val handler = Handler(Looper.getMainLooper())
    private var lastLux: Float? = null
    private var lastSent = 0L
    private val tick = object : Runnable {
        override fun run() {
            lastLux?.let { feed(it, System.currentTimeMillis()) }
            handler.postDelayed(this, TICK_MS)
        }
    }

    val available get() = sensor != null

    fun start() {
        sensor ?: return
        manager?.registerListener(this, sensor, SensorManager.SENSOR_DELAY_NORMAL)
        logic.scheme?.let { send(it, System.currentTimeMillis()) } // ao voltar ao app, a tela recebe o último estado
        handler.removeCallbacks(tick)
        handler.postDelayed(tick, TICK_MS)
    }

    fun stop() {
        manager?.unregisterListener(this)
        handler.removeCallbacks(tick)
    }

    override fun onSensorChanged(event: SensorEvent) {
        lastLux = event.values[0]
        feed(event.values[0], System.currentTimeMillis())
    }

    private fun feed(lux: Float, now: Long) {
        val changed = logic.onLux(lux, now)
        when {
            changed != null -> send(changed, now)
            now - lastSent >= RESEND_MS -> logic.scheme?.let { send(it, now) }
        }
    }

    private fun send(scheme: String, now: Long) {
        lastSent = now
        onScheme(scheme)
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit

    companion object {
        const val TICK_MS = 10_000L
        const val RESEND_MS = 60_000L
    }
}
