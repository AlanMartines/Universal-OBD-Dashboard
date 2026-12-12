package com.universal.obddashboard.diagnostics

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Linhas fictícias de uma gravação: só os quadros CAN viram linhas do candump, no formato exato do `candump -l`. */
class CandumpExportTest {

    @Test fun convertsBothListenersToCandumpLog() {
        val jsonl = listOf(
            """{"t":1764072000123,"type":"esp32","l":"t2A04038000DE"}""",
            """{"t":1764072000124,"type":"esp32","l":"# stats quadros=10 perdidos=0 erros=0"}""",
            """{"t":1764072000125,"type":"esp32","l":"# bmp180 temp=24.3C pressao=1013.2hPa"}""",
            """{"t":1764072000200,"type":"esp32","l":"T18DAF11020102"}""",
            """{"t":1764072000300,"type":"obd","cmd":"010C","rx":"41 0C 1A F8"}""",
            """{"t":1764072001005,"type":"can","ms":5,"l":"3a5 01 02 03"}""",
            """{"t":1764072001006,"type":"can","ms":6,"l":"18 DA F1 10 02 7E 00"}""",
            """{"t":1764072001007,"type":"can","ms":7,"l":"BUFFER FULL"}""",
            """{"t":1764072002000,"type":"esp32","l":"t1800"}""",
            "não é json",
        )
        val out = StringBuilder()
        val n = CandumpExport.convert(jsonl.asSequence(), out)
        assertEquals(5, n)
        assertEquals(
            "(1764072000.123000) can0 2A0#038000DE\n" +
                "(1764072000.200000) can0 18DAF110#0102\n" +
                "(1764072001.005000) can0 3A5#010203\n" +
                "(1764072001.006000) can0 18DAF110#027E00\n" +
                "(1764072002.000000) can0 180#\n",
            out.toString(),
        )
    }

    @Test fun lineFormat() {
        assertEquals("(0.007000) vcan0 7FF#FF", CandumpExport.format(7, "7FF", listOf(0xFF), "vcan0"))
        assertNull(CandumpExport.frameOf("""{"t":1,"type":"esp32","l":"r2A00"}"""))
        assertEquals("diag_20261123-090000_uno.log", CandumpExport.fileName("diag_20261123-090000_uno.jsonl"))
    }
}
