package com.universal.obddashboard.can

/**
 * Como o Bluetooth está entregando as linhas do ESP32 ao celular, medido do lado do app:
 * bytes e linhas por janela, a maior pausa entre duas leituras do soquete e as linhas que a fila
 * interna recusou (o app não deu conta). A leitura do soquete chama [onRead] e [onLine]; quem
 * consome chama [take] de tempos em tempos e recebe a janela fechada.
 *
 * Pausas acima de [idleGapMs] não contam: são o ESP32 em descanso ou o carro desligado, não engasgo.
 */
class LinkMeter(private val idleGapMs: Long = 30_000) {
    data class Window(val seconds: Double, val bytes: Long, val lines: Long, val maxGapMs: Long, val dropped: Long) {
        val linesPerSec get() = if (seconds > 0) lines / seconds else 0.0
        val bytesPerSec get() = if (seconds > 0) bytes / seconds else 0.0
    }

    private var bytes = 0L
    private var lines = 0L
    private var dropped = 0L
    private var maxGap = 0L
    private var lastReadAt = 0L
    private var windowStart = 0L

    @Synchronized
    fun onRead(now: Long, n: Int) {
        if (lastReadAt > 0) {
            val gap = now - lastReadAt
            if (gap in (maxGap + 1) until idleGapMs) maxGap = gap
        }
        lastReadAt = now
        if (windowStart == 0L) windowStart = now
        bytes += n
    }

    @Synchronized
    fun onLine(accepted: Boolean) {
        lines++
        if (!accepted) dropped++
    }

    /** Fecha a janela aberta há pelo menos [minMs] e começa outra; null se ainda é cedo ou não chegou nada. */
    @Synchronized
    fun take(now: Long, minMs: Long = 10_000): Window? {
        if (windowStart == 0L || now - windowStart < minMs) return null
        val w = Window((now - windowStart) / 1000.0, bytes, lines, maxGap, dropped)
        bytes = 0
        lines = 0
        dropped = 0
        maxGap = 0
        windowStart = now
        return w
    }
}
