package com.universal.obddashboard.obd

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CompanionLinkTest {

    @Test fun normalizeAcceptsOnlyMacs() {
        assertEquals("AA:BB:CC:DD:EE:01", CompanionLink.normalize(" aa:bb:cc:dd:ee:01 "))
        assertNull(CompanionLink.normalize("OBDII"))
        assertNull(CompanionLink.normalize("AA:BB:CC:DD:EE"))
        assertNull(CompanionLink.normalize(null))
    }

    @Test fun candidatesAreMacsFromEveryListWithoutRepeating() {
        val adapter = listOf("OBDII", "aa:bb:cc:dd:ee:01")
        val can = listOf("ble:24:6f:28:aa:bb:cc")
        val triggers = listOf("CAR MULTIMEDIA", "A4:5E:60:11:22:33", "AA:BB:CC:DD:EE:01")
        assertEquals(
            listOf("AA:BB:CC:DD:EE:01", "24:6F:28:AA:BB:CC", "A4:5E:60:11:22:33"),
            CompanionLink.candidates(adapter, can, triggers),
        )
        assertEquals(emptyList<String>(), CompanionLink.candidates(listOf("OBDII")))
    }
}
