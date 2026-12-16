package com.universal.obddashboard.service

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

@RunWith(AndroidJUnit4::class)
@Config(sdk = [34])
class TravelReadinessTest {

    private val items = listOf(
        TravelReadiness.Item("battery", "Sem restrição de bateria", false, "dica"),
        TravelReadiness.Item("companion", "Vínculo com o Android", true, "dica"),
    )

    @Test fun panelGetsOnlyIdAndOk() {
        val s = TravelReadiness.toStatus(items)
        assertEquals(2, s.length())
        assertEquals(setOf("id", "ok"), s.getJSONObject(0).keys().asSequence().toSet())
        assertEquals("companion", s.getJSONObject(1).getString("id"))
        assertTrue(s.getJSONObject(1).getBoolean("ok"))
    }

    @Test fun screenGetsLabelsAndHints() {
        val j = TravelReadiness.toJson(items).getJSONObject(0)
        assertEquals("Sem restrição de bateria", j.getString("label"))
        assertFalse(j.getBoolean("ok"))
        assertEquals("dica", j.getString("hint"))
    }

    @Test fun linkAndTriggerAreOptional() {
        assertEquals(setOf("companion", "trigger"), TravelReadiness.OPTIONAL)
    }
}
