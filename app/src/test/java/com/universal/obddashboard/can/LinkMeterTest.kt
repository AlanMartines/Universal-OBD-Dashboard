package com.universal.obddashboard.can

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LinkMeterTest {

    @Test fun windowCountsBytesLinesGapsAndDrops() {
        val m = LinkMeter()
        m.onRead(1_000, 100)
        m.onRead(1_050, 200)
        m.onRead(1_400, 300) // pausa de 350 ms
        repeat(10) { m.onLine(true) }
        m.onLine(false)
        assertNull(m.take(5_000)) // menos de 10 s
        val w = m.take(11_000)!!
        assertEquals(600, w.bytes)
        assertEquals(11, w.lines)
        assertEquals(1, w.dropped)
        assertEquals(350, w.maxGapMs)
        assertEquals(1.1, w.linesPerSec, 1e-9)
        // A janela seguinte começa zerada
        m.onRead(11_100, 10)
        val w2 = m.take(21_000)!!
        assertEquals(10, w2.bytes)
        assertEquals(0, w2.dropped)
        assertEquals(0, w2.lines)
    }

    @Test fun idleGapIsNotAStall() {
        val m = LinkMeter(idleGapMs = 30_000)
        m.onRead(0 + 1, 10)
        m.onRead(60_001, 10) // carro desligado: não é engasgo
        assertEquals(0, m.take(70_000)!!.maxGapMs)
    }

    @Test fun nothingReadNoWindow() {
        assertNull(LinkMeter().take(100_000))
    }
}
