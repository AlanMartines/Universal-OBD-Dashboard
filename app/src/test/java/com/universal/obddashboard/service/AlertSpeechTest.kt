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
        assertEquals("Reserva estimada: 6,1 litros restantes.", AlertSpeech.spoken("Reserva estimada: 6.1 L restantes."))
        assertEquals("Reserva no painel do carro, FUEL piscando.", AlertSpeech.spoken("Reserva no painel do carro (FUEL piscando)."))
    }

    @Test fun tirePressureUnitsAreSpokenInFull() {
        assertEquals(
            "Atenção. Pneu traseiro esquerdo com pressão baixa: 26,1 libras a frio, recomendada 30,0 libras.",
            AlertSpeech.text(com.universal.obddashboard.obd.AlertLevel.WARNING, "Pneu traseiro esquerdo com pressão baixa: 26,1 psi a frio (recomendada 30,0 psi). Calibre assim que puder."),
        )
        assertEquals("190 quilopascais", AlertSpeech.spoken("190 kPa"))
    }
}
