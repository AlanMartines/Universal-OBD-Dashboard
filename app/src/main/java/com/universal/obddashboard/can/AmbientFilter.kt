package com.universal.obddashboard.can

import kotlin.math.abs

/**
 * Descarta os saltos impossíveis do BMP180 do ESP32 (linha `# bmp180`, uma por segundo) antes de virarem pressão e
 * temperatura no app. Do firmware 2.3 ao 2.7, a temperatura às vezes era lida no meio da conversão e saía com 50 a 90 °C;
 * compensada por ela, a pressão subia junto (980 a 1.080 hPa), e a altitude e a carga do motor iam junto. A 2.8 corrige
 * a causa; este filtro protege enquanto o ESP32 não é atualizado e contra um sensor com defeito no futuro.
 *
 * Regra: uma leitura vale se ficar perto da última aceita (até [baseHpa] + [hpaPerS] por segundo e [baseC] + [cPerS] por
 * segundo; subir uma serra rápido muda ~1 hPa/s, e o módulo esquenta devagar). Fora disso, ela vira candidata a nível
 * novo: [resyncCount] leituras seguidas que concordam entre si (até [resyncHpa] e [resyncC]) passam a valer, para um
 * degrau verdadeiro não ficar preso para sempre. Sem referência (começo da sessão ou mais de [gapMs] sem leitura), a
 * referência nasce de [startCount] leituras seguidas que concordam: o primeiro valor da sessão pode ser um pico.
 */
class AmbientFilter(
    private val baseHpa: Double = 4.0,
    private val hpaPerS: Double = 1.5,
    private val baseC: Double = 3.0,
    private val cPerS: Double = 0.5,
    private val resyncCount: Int = 3,
    private val startCount: Int = 2,
    private val resyncHpa: Double = 1.5,
    private val resyncC: Double = 1.0,
    private val gapMs: Long = 15_000,
) {
    private var lastAt = 0L
    private var lastP = 0.0
    private var lastT = 0.0
    private var hasRef = false
    private var seenAt = 0L
    private var candP = 0.0
    private var candT = 0.0
    private var candN = 0

    /** Leituras descartadas desde que o filtro foi criado. */
    var rejected = 0
        private set

    /** [values] de [Slcan.parseAmbient]; devolve os mesmos valores se valerem, ou null se forem descartados. */
    fun accept(values: Map<String, Double>, now: Long): Map<String, Double>? {
        val p = values[Slcan.CABIN_PRESSURE] ?: return values
        val t = values[Slcan.CABIN_TEMP] ?: return values
        if (seenAt != 0L && now - seenAt > gapMs) {
            hasRef = false
            candN = 0
        }
        seenAt = now
        if (hasRef) {
            val dt = (now - lastAt).coerceAtLeast(0) / 1000.0
            if (abs(p - lastP) <= baseHpa + hpaPerS * dt && abs(t - lastT) <= baseC + cPerS * dt) {
                take(p, t, now)
                return values
            }
        }
        candN = if (candN > 0 && abs(p - candP) <= resyncHpa && abs(t - candT) <= resyncC) candN + 1 else 1
        candP = p
        candT = t
        if (candN >= if (hasRef) resyncCount else startCount) {
            take(p, t, now)
            return values
        }
        rejected++
        return null
    }

    private fun take(p: Double, t: Double, now: Long) {
        lastP = p
        lastT = t
        lastAt = now
        hasRef = true
        candN = 0
    }
}
