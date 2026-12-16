package com.universal.obddashboard.obd

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CompanionLinkTest {

    @Test fun normalizeAcceptsOnlyMacs() {
        assertEquals("00:1D:A5:68:98:8B", CompanionLink.normalize(" 00:1d:a5:68:98:8b "))
        assertNull(CompanionLink.normalize("OBDII"))
        assertNull(CompanionLink.normalize("00:1D:A5:68:98"))
        assertNull(CompanionLink.normalize(null))
    }

    @Test fun candidatesAreMacsFromEveryListWithoutRepeating() {
        val adapter = listOf("OBDII", "00:1d:a5:68:98:8b")
        val can = listOf("ble:24:6f:28:aa:bb:cc")
        val triggers = listOf("CAR MULTIMEDIA", "A4:5E:60:11:22:33", "00:1D:A5:68:98:8B")
        assertEquals(
            listOf("00:1D:A5:68:98:8B", "24:6F:28:AA:BB:CC", "A4:5E:60:11:22:33"),
            CompanionLink.candidates(adapter, can, triggers),
        )
        assertEquals(emptyList<String>(), CompanionLink.candidates(listOf("OBDII")))
    }
}
