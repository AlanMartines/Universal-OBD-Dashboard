package com.universal.obddashboard.remote

import androidx.test.ext.junit.runners.AndroidJUnit4
import com.universal.obddashboard.can.Esp32Fault
import com.universal.obddashboard.can.Esp32Info
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

@RunWith(AndroidJUnit4::class)
@Config(sdk = [34])
class DeviceStatusTest {

    private val info = Esp32Info(
        firmware = "2.5", bootReason = "energia", elf = "1a2b3c4d", core = "3.0.7", uptimeS = 60, frames = 1000, lost = 0,
        bmp = "ok", lsm = "ok", mag = "ausente", error = "linha <ruim>\u0001",
    )

    @Test fun adapterJsonCarriesOnlyWhatTheFirmwareSent() {
        val a = DeviceStatus.adapterJson(info, 5L)
        assertEquals("2.5", a.getString("firmware"))
        assertEquals("ausente", a.getString("mag"))
        assertFalse(a.has("idf"))
        assertEquals("linha ruim", a.getString("error"))
        assertEquals(5L, a.getLong("seenAt"))
    }

    @Test fun adapterJsonCarriesTheAppUpdateState() {
        val a = DeviceStatus.adapterJson(info.copy(firmware = "2.6", ota = true, particao = "app1", otaEstado = "pendente", otaVoltou = false), 5L)
        assertEquals(true, a.getBoolean("ota"))
        assertEquals("app1", a.getString("particao"))
        assertEquals("pendente", a.getString("otaEstado"))
        assertEquals(false, a.getBoolean("otaVoltou"))
        // Firmware sem os campos (2.5): nada sai; valor estranho também não
        assertFalse(DeviceStatus.adapterJson(info, 5L).has("ota"))
        assertFalse(DeviceStatus.adapterJson(info.copy(otaEstado = "outro", particao = "a b"), 5L).has("otaEstado"))
    }

    @Test fun adapterJsonCarriesOnlyWhetherThePasswordIsTheFactoryOne() {
        val a = DeviceStatus.adapterJson(info.copy(firmware = "2.7", senhaPadrao = true, senhaEstado = "aceita"), 5L)
        assertEquals(true, a.getBoolean("senhaPadrao"))
        assertFalse(a.has("senhaEstado"))
        assertFalse("a senha nunca vai", a.toString().contains("1234"))
        assertEquals(false, DeviceStatus.adapterJson(info.copy(senhaPadrao = false), 5L).getBoolean("senhaPadrao"))
        assertFalse(DeviceStatus.adapterJson(info, 5L).has("senhaPadrao"))
    }

    @Test fun countersDoNotForceAnUploadButFirmwareChangesDo() {
        val body = { i: Esp32Info, now: Long -> DeviceStatus.build(DeviceStatus.adapterJson(i, now), null, JSONArray(), "0.9.119") }
        val a = body(info, 1L)
        assertEquals(DeviceStatus.hashOf(a), DeviceStatus.hashOf(body(info.copy(uptimeS = 600, frames = 9000), 999L)))
        assertNotEquals(DeviceStatus.hashOf(a), DeviceStatus.hashOf(body(info.copy(bmp = "sem resposta"), 1L)))
        assertNotEquals(DeviceStatus.hashOf(a), DeviceStatus.hashOf(body(info.copy(firmware = "2.6"), 1L)))
    }

    @Test fun sameFaultKeepsTheFirstArrival() {
        val f = Esp32Fault("can", "0x400d1234", listOf("0x400d1234"), "1a2b3c4d", "2.5", 10L)
        val saved = DeviceStatus.faultJson(f)
        assertTrue(DeviceStatus.sameFault(saved, f.copy(receivedAt = 99L)))
        assertFalse(DeviceStatus.sameFault(saved, f.copy(pc = "0x400d9999")))
    }

    @Test fun payloadShapeMatchesTheServer() {
        val p = DeviceStatus.build(null, null, JSONArray().put(JSONObject().put("at", 1L).put("reason", "LOW_MEMORY")), "0.9.119 (debug)")
        assertEquals("0.9.119debug", p.getString("appVersion"))
        assertTrue(p.isNull("adapter"))
        assertEquals("LOW_MEMORY", p.getJSONArray("appExits").getJSONObject(0).getString("reason"))
    }
}
