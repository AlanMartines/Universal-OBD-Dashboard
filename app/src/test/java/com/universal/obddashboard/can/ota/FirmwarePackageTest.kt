package com.universal.obddashboard.can.ota

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class FirmwarePackageTest {
    private val bin = ByteArray(10_240) { (it * 7).toByte() }
    private val sha = FirmwarePackage.sha256Hex(bin)
    private val sig = "3045022100" + "ab".repeat(32) + "0220" + "cd".repeat(32)

    private fun manifest(versao: String = "2.6", tamanho: Int = bin.size, sha256: String = sha, assinatura: String = sig) =
        """{"versao":"$versao","tamanho":$tamanho,"sha256":"$sha256","assinatura":"$assinatura"}"""

    @Test fun validPackage() {
        val p = FirmwarePackage.parse(manifest(), bin)
        assertEquals("2.6", p.version)
        assertEquals(10_240, p.size)
        assertEquals("OTA 10240 $sha $sig\n", p.header())
    }

    @Test fun shaFromManifestInUppercaseIsAccepted() {
        assertEquals(sha, FirmwarePackage.parse(manifest(sha256 = sha.uppercase()), bin).sha256)
    }

    @Test fun wrongShaIsRefused() {
        val other = FirmwarePackage.sha256Hex(byteArrayOf(1, 2, 3))
        assertThrows(FirmwarePackage.InvalidPackage::class.java) { FirmwarePackage.parse(manifest(sha256 = other), bin) }
    }

    @Test fun corruptedImageIsRefused() {
        val bad = bin.copyOf().also { it[100] = (it[100] + 1).toByte() }
        assertThrows(FirmwarePackage.InvalidPackage::class.java) { FirmwarePackage.parse(manifest(), bad) }
    }

    @Test fun wrongSizeOrBadFieldsAreRefused() {
        assertThrows(FirmwarePackage.InvalidPackage::class.java) { FirmwarePackage.parse(manifest(tamanho = 10_000), bin) }
        assertThrows(FirmwarePackage.InvalidPackage::class.java) { FirmwarePackage.parse(manifest(versao = "dois"), bin) }
        assertThrows(FirmwarePackage.InvalidPackage::class.java) { FirmwarePackage.parse(manifest(assinatura = "xyz"), bin) }
        assertThrows(FirmwarePackage.InvalidPackage::class.java) { FirmwarePackage.parse(manifest(assinatura = "a b"), bin) }
        assertThrows(FirmwarePackage.InvalidPackage::class.java) { FirmwarePackage.parse("não é json", bin) }
    }
}
