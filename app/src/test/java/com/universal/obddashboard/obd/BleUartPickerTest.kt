package com.universal.obddashboard.obd

import com.universal.obddashboard.obd.BleUartPicker.Characteristic
import com.universal.obddashboard.obd.BleUartPicker.PROP_INDICATE
import com.universal.obddashboard.obd.BleUartPicker.PROP_NOTIFY
import com.universal.obddashboard.obd.BleUartPicker.PROP_WRITE
import com.universal.obddashboard.obd.BleUartPicker.PROP_WRITE_NO_RESPONSE
import com.universal.obddashboard.obd.BleUartPicker.Service
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.UUID

class BleUartPickerTest {
    private fun short(hex: String) = UUID.fromString("0000$hex-0000-1000-8000-00805f9b34fb")
    private val gap = Service(short("1800"), listOf(Characteristic(short("2a00"), 0x02)))
    private val info = Service(short("180a"), listOf(Characteristic(short("2a29"), PROP_NOTIFY or PROP_WRITE)))

    @Test
    fun `adaptador FFF0 usa FFF1 para receber e FFF2 para escrever sem resposta`() {
        val fff0 = Service(short("fff0"), listOf(Characteristic(short("fff1"), PROP_NOTIFY), Characteristic(short("fff2"), PROP_WRITE or PROP_WRITE_NO_RESPONSE)))
        val p = BleUartPicker.pick(listOf(gap, info, fff0))!!
        assertEquals("FFF0", p.label)
        assertEquals(short("fff1"), p.notify.uuid)
        assertEquals(short("fff2"), p.write.uuid)
        assertTrue(p.writeWithoutResponse)
    }

    @Test
    fun `HM-10 usa a mesma caracteristica para as duas coisas`() {
        val ffe0 = Service(short("ffe0"), listOf(Characteristic(short("ffe1"), PROP_NOTIFY or PROP_WRITE_NO_RESPONSE)))
        val p = BleUartPicker.pick(listOf(gap, ffe0))!!
        assertEquals("FFE0", p.label)
        assertEquals(p.notify.uuid, p.write.uuid)
    }

    @Test
    fun `servico proprio cai no generico e ignora os servicos padrao`() {
        val own = Service(UUID.fromString("12345678-1234-1234-1234-123456789abc"), listOf(
            Characteristic(UUID.fromString("12345678-1234-1234-1234-000000000001"), PROP_INDICATE),
            Characteristic(UUID.fromString("12345678-1234-1234-1234-000000000002"), PROP_WRITE),
        ))
        val p = BleUartPicker.pick(listOf(info, own))!!
        assertEquals("genérico", p.label)
        assertFalse(p.writeWithoutResponse)
        assertEquals(UUID.fromString("12345678-1234-1234-1234-000000000002"), p.write.uuid)
    }

    @Test
    fun `sem porta serial nao escolhe nada`() {
        assertNull(BleUartPicker.pick(listOf(gap, info)))
        // FFF0 sem a característica de escrita não serve
        assertNull(BleUartPicker.pick(listOf(Service(short("fff0"), listOf(Characteristic(short("fff1"), PROP_NOTIFY))))))
    }

    @Test
    fun `endereco ble so com MAC valido`() {
        assertEquals("AA:BB:CC:DD:EE:0F", BleUartPicker.address("ble:aa:bb:cc:dd:ee:0f"))
        assertEquals("AA:BB:CC:DD:EE:0F", BleUartPicker.address(" BLE:AA:BB:CC:DD:EE:0F "))
        assertNull(BleUartPicker.address("AA:BB:CC:DD:EE:0F"))
        assertNull(BleUartPicker.address("ble:OBDII"))
        assertNull(BleUartPicker.address("OBDII"))
    }
}
