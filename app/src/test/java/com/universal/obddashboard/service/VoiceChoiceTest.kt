package com.universal.obddashboard.service

import com.universal.obddashboard.service.VoiceChoice.VoiceInfo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class VoiceChoiceTest {
    private val local400 = VoiceInfo("pt-br-x-afs-local", "pt-BR", 400, 200, network = false, notInstalled = false)
    private val local300 = VoiceInfo("pt-br-x-ptd-local", "pt-BR", 300, 100, network = false, notInstalled = false)
    private val net500 = VoiceInfo("pt-br-x-afs-network", "pt-BR", 500, 400, network = true, notInstalled = false)
    private val missing500 = VoiceInfo("pt-br-x-new-local", "pt-BR", 500, 200, network = false, notInstalled = true)
    private val portugal = VoiceInfo("pt-pt-x-sfs-local", "pt-PT", 500, 100, network = false, notInstalled = false)

    @Test fun picksTheBestInstalledOfflineBrazilianVoice() {
        assertEquals(local400, VoiceChoice.pick(listOf(local300, net500, missing500, portugal, local400), null))
    }

    @Test fun savedVoiceWinsWhileItIsStillUsable() {
        assertEquals(local300, VoiceChoice.pick(listOf(local400, local300), "pt-br-x-ptd-local"))
        assertEquals(local400, VoiceChoice.pick(listOf(local400, net500), "pt-br-x-afs-network"))
        assertEquals(local400, VoiceChoice.pick(listOf(local400), "voz-que-sumiu"))
    }

    @Test fun noBrazilianVoiceLeavesTheEngineDefault() {
        assertNull(VoiceChoice.pick(listOf(portugal, net500), null))
    }

    @Test fun localeTagsWithUnderscoreAndVariantsCount() {
        assertTrue(VoiceChoice.isPtBr("pt_BR"))
        assertTrue(VoiceChoice.isPtBr("pt-BR-x-afs"))
        assertTrue(!VoiceChoice.isPtBr("pt-PT"))
    }

    @Test fun rateAndLeadAreClamped() {
        assertEquals(1.2, VoiceChoice.normalizeRate(3.0), 0.0)
        assertEquals(0.8, VoiceChoice.normalizeRate(0.1), 0.0)
        assertEquals(1.0, VoiceChoice.normalizeRate(Double.NaN), 0.0)
        assertEquals(VoiceChoice.LEAD_BEEP, VoiceChoice.normalizeLead("qualquer"))
        assertEquals(VoiceChoice.LEAD_NONE, VoiceChoice.normalizeLead("none"))
        assertEquals(VoiceChoice.OUTPUT_CALL, VoiceChoice.normalizeOutput("call"))
        assertEquals(VoiceChoice.OUTPUT_AUTO, VoiceChoice.normalizeOutput(null))
        assertEquals(VoiceChoice.OUTPUT_AUTO, VoiceChoice.normalizeOutput("qualquer"))
    }

    @Test fun leadSoundsHaveTheExpectedShape() {
        assertEquals(0, VoiceChoice.leadPcm(VoiceChoice.LEAD_NONE, critical = true).size)
        val quiet = VoiceChoice.leadPcm(VoiceChoice.LEAD_QUIET, critical = false)
        assertEquals(300L, VoiceChoice.durationMs(quiet))
        assertTrue("quase mudo", quiet.all { kotlin.math.abs(it.toInt()) <= 58 })
        val warning = VoiceChoice.leadPcm(VoiceChoice.LEAD_BEEP, critical = false)
        val critical = VoiceChoice.leadPcm(VoiceChoice.LEAD_BEEP, critical = true)
        assertTrue(critical.size > warning.size)
        assertTrue("bipe audível", warning.any { kotlin.math.abs(it.toInt()) > 5000 })
        assertTrue("curto", VoiceChoice.durationMs(critical) < 1000)
    }
}
