package com.universal.obddashboard.can.ota

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** O que a gravação de diagnóstico da atualização registra do que o app manda ao ESP32. */
class BluetoothOtaLinkTest {
    private val bin = ByteArray(1024) { if (it == 0) 0xE9.toByte() else (it % 251).toByte() }
    private val pkg = FirmwarePackage.parse(
        """{"versao":"3.0","tamanho":${bin.size},"sha256":"${FirmwarePackage.sha256Hex(bin)}","assinatura":"3006020101020101"}""",
        bin,
    )

    @Test
    fun `o pedido OTA e gravado como texto sem o fim de linha`() {
        val header = pkg.header()
        assertEquals(header.trim(), BluetoothOtaLink.requestText(header.toByteArray(Charsets.US_ASCII)))
    }

    @Test
    fun `os pedacos da imagem nao viram texto`() {
        assertNull(BluetoothOtaLink.requestText(bin.copyOfRange(0, 256)))
        assertNull(BluetoothOtaLink.requestText(bin.copyOfRange(256, 512)))
    }

    @Test
    fun `pedaco que comeca por OTA mas e grande demais nao e o pedido`() {
        val big = ("OTA " + "x".repeat(600)).toByteArray(Charsets.US_ASCII)
        assertNull(BluetoothOtaLink.requestText(big))
        assertNull(BluetoothOtaLink.requestText("OT".toByteArray()))
    }
}
