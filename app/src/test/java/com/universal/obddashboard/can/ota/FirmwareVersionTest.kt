package com.universal.obddashboard.can.ota

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FirmwareVersionTest {
    @Test fun numericComponents() {
        assertTrue(FirmwareVersion.isNewer("2.10", "2.9"))
        assertTrue(FirmwareVersion.isNewer("2.6", "2.5"))
        assertTrue(FirmwareVersion.isNewer("3.0", "2.99"))
        assertFalse(FirmwareVersion.isNewer("2.5", "2.6"))
        assertEquals(0, FirmwareVersion.compare("2.6", "2.6.0"))
        assertTrue(FirmwareVersion.compare("2.6.1", "2.6")!! > 0)
    }

    @Test fun invalidVersions() {
        assertNull(FirmwareVersion.compare("2.6", null))
        assertNull(FirmwareVersion.compare("2.6-beta", "2.5"))
        assertNull(FirmwareVersion.compare("", "2.5"))
        assertFalse(FirmwareVersion.isNewer("abc", "2.5"))
    }
}
