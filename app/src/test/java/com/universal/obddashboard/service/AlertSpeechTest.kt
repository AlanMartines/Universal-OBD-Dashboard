package com.universal.obddashboard.service

import com.universal.obddashboard.obd.AlertLevel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AlertSpeechTest {

    @Test fun modes() {
        assertEquals(AlertSpeech.ALL, AlertSpeech.normalizeMode(null))
        assertEquals(AlertSpeech.ALL, AlertSpeech.normalizeMode("qualquer"))
        assertEquals(AlertSpeech.OFF, AlertSpeech.normalizeMode("off"))
        assertFalse(AlertSpeech.shouldSpeak("off", AlertLevel.CRITICAL))
        assertTrue(AlertSpeech.shouldSpeak("critical", AlertLevel.CRITICAL))
        assertFalse(AlertSpeech.shouldSpeak("critical", AlertLevel.WARNING))
        assertTrue(AlertSpeech.shouldSpeak("all", AlertLevel.WARNING))
        assertFalse(AlertSpeech.shouldSpeak("all", AlertLevel.INFO))
    }

    @Test fun criticalSaysEverythingWithUnitsInWords() {
        assertEquals(
            "Alerta crítico. Superaquecimento: 112 graus. Pare em local seguro e desligue o motor.",
            AlertSpeech.text(AlertLevel.CRITICAL, "Superaquecimento: 112 °C. Pare em local seguro e desligue o motor."),
        )
    }

    @Test fun warningSaysOnlyTheFirstSentence() {
        assertEquals(
            "Atenção. Tensão baixa com motor ligado, 12,1 volts: verifique alternador ou correia.",
            AlertSpeech.text(AlertLevel.WARNING, "Tensão baixa com motor ligado (12.1 V): verifique alternador/correia."),
        )
        assertEquals(
            "Atenção. Marcha lenta fora do normal: 1100 rotações por minuto, especificado 815 mais ou menos 50.",
            AlertSpeech.text(AlertLevel.WARNING, "Marcha lenta fora do normal: 1100 RPM (especificado 815 ± 50). Verifique corpo de borboleta."),
        )
    }

    @Test fun symbolsCodesAndPlurals() {
        assertEquals("Luz de injeção acesa: 2 falhas armazenadas.", AlertSpeech.spoken("Luz de injeção (MIL) acesa: 2 falha(s) armazenada(s)."))
        assertEquals("Nova falha registrada: P 0 3 0 1, falha de ignição no cilindro 1.", AlertSpeech.spoken("⚠ Nova falha registrada: P0301 (falha de ignição no cilindro 1)."))
        assertEquals("Pela estimativa, o carro está perto da reserva: cerca de 6,1 litros, uns 74 quilômetros. Programe o abastecimento.", AlertSpeech.spoken("Pela estimativa, o carro está perto da reserva: cerca de 6,1 L, uns 74 km. Programe o abastecimento."))
        assertEquals("O carro entrou na reserva: dá para rodar uns 52 quilômetros. Vá a um posto já.", AlertSpeech.spoken("O carro entrou na reserva: dá para rodar uns 52 km. Vá a um posto já."))
    }

    @Test fun unitsSingularFeminineAndAbbreviations() {
        assertEquals("Tanque com 1 litro.", AlertSpeech.spoken("Tanque com 1 L."))
        assertEquals("Pneu com uma libra a menos.", AlertSpeech.spoken("Pneu com 1 psi a menos."))
        assertEquals("Faltam duas horas e 15 minutos.", AlertSpeech.spoken("Faltam 2 h e 15 min."))
        assertEquals("Vinte e uma libras.", AlertSpeech.spoken("21 psi.").replaceFirstChar { it.uppercase() })
        assertEquals("Parado há 3 segundos com o ar-condicionado ligado.", AlertSpeech.spoken("Parado há 3 s com o A/C ligado."))
        assertEquals("A central do motor não respondeu.", AlertSpeech.spoken("A ECU não respondeu."))
        assertEquals("Velocidade 1 quilômetro por hora.", AlertSpeech.spoken("Velocidade 1 km/h."))
        assertEquals("cento e uma", AlertSpeech.feminineNumber(101))
        assertEquals("duzentas e trinta", AlertSpeech.feminineNumber(230))
        assertEquals("cem", AlertSpeech.feminineNumber(100))
    }

    @Test fun tirePressureUnitsAreSpokenInFull() {
        assertEquals(
            "Atenção. Pneu traseiro esquerdo com pressão baixa: 26,1 libras a frio, recomendada 30,0 libras.",
            AlertSpeech.text(com.universal.obddashboard.obd.AlertLevel.WARNING, "Pneu traseiro esquerdo com pressão baixa: 26,1 psi a frio (recomendada 30,0 psi). Calibre assim que puder."),
        )
        assertEquals("190 quilopascais", AlertSpeech.spoken("190 kPa"))
    }
}
