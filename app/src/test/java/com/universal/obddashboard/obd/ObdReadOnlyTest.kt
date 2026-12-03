package com.universal.obddashboard.obd

import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** O carro só é consultado: nenhum perfil nem envio passa com o modo 04 ou serviço de escrita. */
class ObdReadOnlyTest {

    private fun asset(name: String) = File("src/main/assets/profiles/$name").readText()

    @Test
    fun `consultas e comandos do adaptador passam`() {
        listOf("0100", "010C", "010C1", "0200", "03", "07", "0A", "0902", "ATZ", "ATSP5", "ATMA", "ATCSM1", "AT@1", "STI", "01 0d")
            .forEach { assertTrue(it, ObdReadOnly.isAllowed(it)) }
    }

    @Test
    fun `apagar falhas, escrita e diagnóstico estendido são bloqueados`() {
        listOf("04", "0400", "2E1234", "3B01", "2F", "31", "1003", "2701", "14FF00", "08", "05", "06", "STPX", "", "0G")
            .forEach { assertFalse(it, ObdReadOnly.isAllowed(it)) }
        assertThrows(SecurityException::class.java) { ObdReadOnly.require("04") }
    }

    @Test
    fun `perfil com modo 04 é recusado ao carregar`() {
        val bad = asset("generic_obd2.json").replaceFirst("\"command\": \"03\"", "\"command\": \"04\"")
        assertTrue("o perfil de teste precisa ter o modo 03", bad.contains("\"command\": \"04\""))
        val e = assertThrows(ProfileException::class.java) { ProfileParser.parse(bad) }
        assertTrue(e.message, e.message!!.contains("só consulta"))
    }

    @Test
    fun `inicialização só aceita comandos AT`() {
        val bad = asset("generic_obd2.json").replaceFirst("\"ATZ\"", "\"04\"")
        assertThrows(ProfileException::class.java) { ProfileParser.parse(bad) }
    }

    @Test
    fun `perfis do app passam pela trava`() {
        File("src/main/assets/profiles").listFiles { f -> f.extension == "json" }!!.forEach { ProfileParser.parse(it.readText()) }
    }
}
