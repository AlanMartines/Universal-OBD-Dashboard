package com.universal.obddashboard.can

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class Esp32InfoTest {

    private fun feed(vararg lines: Pair<Long, String>): Esp32Info =
        lines.fold(Esp32Info()) { acc, (t, l) -> Esp32Info.apply(acc, l, t, 0) ?: acc }

    @Test fun bootLines() {
        val i = feed(0L to "# esp32-can-listen 1.4", 1L to "# listen-only 50 kbps", 2L to "# bmp180 ok", 3L to "# lsm6ds3 ok em 0x6A (id 0x69)")
        assertEquals("1.4", i.firmware)
        assertEquals(50.0, i.bitrateKbps!!, 0.0)
        assertNull("firmware até 3.0: sem modo", i.bitrateMode)
        assertEquals("ok", i.bmp)
        assertEquals("ok", i.lsm)
        assertEquals(0, i.restarts)
    }

    @Test fun velocidadeAutomatica() {
        // Firmware 3.1: procura, acha e diz o modo; velocidade com decimal
        val procurando = feed(0L to "# esp32-can-listen 3.1", 1L to "# velocidade procurando")
        assertEquals("procurando", procurando.bitrateMode)
        assertNull(procurando.bitrateKbps)
        val achou = Esp32Info.apply(procurando, "# listen-only 33.3 kbps auto", 2L, 0L)!!
        assertEquals(33.3, achou.bitrateKbps!!, 0.001)
        assertEquals("auto", achou.bitrateMode)
        assertEquals("fixa", feed(0L to "# listen-only 500 kbps fixa").bitrateMode)
        // A "# saude" traz os dois (quem conecta depois não vê a linha "# listen-only")
        val saude = feed(0L to "# saude v=3.1 ligado=10s bt_engasgos=0 kbps=83.3 vel=auto")
        assertEquals(83.3, saude.bitrateKbps!!, 0.001)
        assertEquals("auto", saude.bitrateMode)
        // Valor estranho não entra
        val ruim = feed(0L to "# listen-only 50 kbps fixa", 1L to "# saude v=3.1 ligado=10s kbps=abc vel=talvez")
        assertEquals(50.0, ruim.bitrateKbps!!, 0.0)
        assertEquals("fixa", ruim.bitrateMode)
        assertNull(Esp32Info.apply(Esp32Info(), "# listen-only 50 kbps qualquer", 0L, 0L)?.bitrateKbps)
    }

    @Test fun magnetometerStatusAndModel() {
        val i = feed(0L to "# mag ok qmc5883l em 0x0D")
        assertEquals("ok", i.mag)
        assertEquals("qmc5883l", i.magChip)
        assertEquals("sem resposta", feed(0L to "# mag ok hmc5883l em 0x1E", 1L to "# mag sem resposta").mag)
        assertEquals("ausente", feed(0L to "# mag ausente").mag)
        // A linha de leitura não é de estado: segue para o leitor de valores
        assertEquals(null, Esp32Info.apply(Esp32Info(), "# mag x=1.0 y=2.0 z=3.0", 0L, 0L))
    }

    @Test fun absentSensors() {
        val i = feed(0L to "# bmp180 ausente", 1L to "# lsm6ds3 sem resposta")
        assertEquals("ausente", i.bmp)
        assertEquals("sem resposta", i.lsm)
    }

    @Test fun framesPerSecondFromCumulativeCounters() {
        val i = feed(0L to "# stats quadros=1000 perdidos=0 erros=0", 10_000L to "# stats quadros=3500 perdidos=2 erros=1")
        assertEquals(250.0, i.framesPerSec!!, 0.01)
        assertEquals(2L, i.lost)
        assertEquals(1L, i.busErrors)
    }

    @Test fun firstStatsHasNoRate() {
        assertNull(feed(0L to "# stats quadros=10 perdidos=0 erros=0").framesPerSec)
    }

    @Test fun counterGoingBackIsRestart() {
        val i = feed(0L to "# stats quadros=9000 perdidos=0 erros=0", 10_000L to "# stats quadros=200 perdidos=0 erros=0")
        assertNull(i.framesPerSec)
        assertEquals(1, i.restarts)
    }

    @Test fun secondVersionLineIsRestart() {
        val i = feed(0L to "# esp32-can-listen 1.4", 5L to "# stats quadros=50 perdidos=0 erros=0", 9L to "# esp32-can-listen 1.4")
        assertEquals(1, i.restarts)
        assertNull(i.frames)
    }

    @Test fun restAndWake() {
        assertTrue(feed(0L to "# descanso: rede parada ha 120 s").resting)
        assertFalse(feed(0L to "# descanso: rede parada ha 120 s", 1L to "# acordou: atividade na rede CAN").resting)
    }

    @Test fun errorLine() {
        assertEquals("TWAI nao iniciou", feed(0L to "# ERRO TWAI nao iniciou").error)
    }

    @Test fun framesAndReadingsAreIgnored() {
        assertNull(Esp32Info.apply(Esp32Info(), "t2A04016200DE", 0, 0))
        assertNull(Esp32Info.apply(Esp32Info(), "# bmp180 temp=24.3C pressao=1013.2hPa", 0, 0))
    }

    @Test fun batteryDividerAbsentAndReadingsPassThrough() {
        assertEquals("ausente", feed(0L to "# bateria ausente").batt)
        // A leitura não é estado: segue para os valores (o "ok" vem de quem lê a linha)
        assertNull(Esp32Info.apply(Esp32Info(), "# bateria v=12.63 min=12.41 repouso=12.58 menor=9.87", 0L, 0L))
    }

    private val SAUDE = "# saude v=2.2 ligado=123s heap_min=150000 buffer_max=3%% descartados=0 bt=1 alertas_erro=0 " +
        "passivo=0 fila_cheia=0 reinicios_can=0 i2c_rec=0 falsos_despertares=0 motivo=descanso reinicios_anormais=0 " +
        "bt_conexoes=1 bt_quedas=0 bt_engasgos=%d bt_espera_max=%dms bt_espera_total=40ms bt_envios=250 bt_bytes=27000 bt_falhas=%d"

    @Test fun saudeLineBluetoothFields() {
        val f = Esp32Info.saudeFields(SAUDE.format(5, 3, 0))!!
        assertEquals("123", f["ligado"])
        assertEquals("3", f["buffer_max"])
        assertEquals("descanso", f["motivo"])
        assertEquals("2.2", f["v"])
        val i = feed(0L to "# esp32-can-listen 2.2", 1_000L to SAUDE.format(100, 3, 0), 11_000L to SAUDE.format(150, 80, 120), 21_000L to SAUDE.format(150, 5, 30))
        assertEquals(0.0, i.btCongPerSec!!, 1e-9)
        assertEquals(5L, i.btWaitMaxMs)
        assertEquals(150L, i.btFailBytes)
        val mid = feed(1_000L to SAUDE.format(100, 3, 0), 11_000L to SAUDE.format(150, 80, 0))
        assertEquals(5.0, mid.btCongPerSec!!, 1e-9)
        assertEquals(80L, mid.btWaitMaxMs)
    }

    @Test fun saudeFromOlderFirmwareHasNoWait() {
        // Firmware 2.1: sem bt_espera_max nem bt_falhas
        val i = feed(0L to "# saude v=2.1 ligado=10s bt_engasgos=4", 10_000L to "# saude v=2.1 ligado=20s bt_engasgos=24")
        assertEquals(2.0, i.btCongPerSec!!, 1e-9)
        assertNull(i.btWaitMaxMs)
        assertEquals(0L, i.btFailBytes)
        assertNull(Esp32Info.saudeFields("# stats quadros=1 perdidos=0 erros=0"))
    }

    @Test fun saudeTwaiCountersFromFirmware24() {
        val i = feed(0L to "# saude v=2.4 ligado=10s bt_engasgos=0 rx_fila=3 rx_estouro=1 rx_rec=0")
        assertEquals(3L, i.rxMissed)
        assertEquals(1L, i.rxOverrun)
        assertEquals(0L, i.rxErrorCounter)
        val r = CanListenLink.saudeReadings(i)
        assertEquals(3.0, r.getValue(CanListenLink.RX_MISSED), 1e-9)
        assertEquals(1.0, r.getValue(CanListenLink.RX_OVERRUN), 1e-9)
        // Firmware antigo: sem os campos
        assertNull(feed(0L to "# saude v=2.3 ligado=10s").rxMissed)
    }

    @Test fun counterResetAfterRestartGivesNoRate() {
        val i = feed(0L to "# saude v=2.2 bt_engasgos=500", 10_000L to "# saude v=2.2 bt_engasgos=3")
        assertNull(i.btCongPerSec)
    }

    @Test fun linkWindowAccumulatesDrops() {
        val w = LinkMeter.Window(10.0, 25_000, 820, 140, 2)
        val i = Esp32Info().withLink(w).withLink(w.copy(dropped = 3))
        assertEquals(82.0, i.linkLinesPerSec!!, 1e-9)
        assertEquals(140L, i.linkGapMaxMs)
        assertEquals(5L, i.linkDropped)
    }

    @Test fun bootIdentityAndFault() {
        val i = feed(
            0L to "# esp32-can-listen 2.5",
            1L to "# inicio motivo=cao_de_guarda adc_cal=efuse_tp elf=1a2b3c4d idf=v5.1.4 core=3.0.7",
            2L to "# falha tarefa=can pc=0x400d1234 bt=0x400d1234,0x400d5678,lixo elf=1a2b3c4d",
            3L to "# saude v=2.5 ligado=120s heap_min=150000 motivo=cao_de_guarda reinicios_anormais=2",
        )
        assertEquals("cao_de_guarda", i.bootReason)
        assertEquals("1a2b3c4d", i.elf)
        assertEquals("v5.1.4", i.idf)
        assertEquals("3.0.7", i.core)
        assertEquals(120L, i.uptimeS)
        assertEquals(2L, i.abnormalRestarts)
        val f = i.fault!!
        assertEquals("can", f.task)
        assertEquals("0x400d1234", f.pc)
        assertEquals(listOf("0x400d1234", "0x400d5678"), f.backtrace)
        assertEquals("2.5", f.firmware)
        assertEquals(2L, f.receivedAt)
        // Linha de falha sem nada aproveitável não apaga a anterior; firmware antigo (sem # inicio) usa o motivo da # saude
        assertEquals(f, Esp32Info.apply(i, "# falha", 9L, 0)!!.fault)
        assertEquals("energia", feed(0L to "# saude v=2.3 ligado=5s motivo=energia").bootReason)
        // Novo início limpa o motivo e o tempo ligado, mas não a falha
        val again = Esp32Info.apply(i, "# esp32-can-listen 2.5", 10L, 0)!!
        assertNull(again.bootReason)
        assertNull(again.uptimeS)
        assertEquals(f, again.fault)
    }

    @Test fun otaFieldsFromSaude() {
        val i = feed(0L to "# saude v=2.6 ligado=40s ota=1 particao=app1 ota_estado=pendente ota_voltou=0")
        assertEquals(true, i.ota)
        assertEquals("app1", i.particao)
        assertEquals("pendente", i.otaEstado)
        assertEquals(false, i.otaVoltou)
        // Conectando com o ESP32 já ligado, a versão vem da "# saude"
        assertEquals("2.6", i.firmware)
        // "# ota confirmada": a versão nova se marcou como boa
        assertEquals("ok", feed(0L to "# saude v=2.6 ota=1 ota_estado=pendente", 1L to "# ota confirmada").otaEstado)
        assertEquals(true, feed(0L to "# saude v=2.5 ota=1 ota_voltou=1").otaVoltou)
    }

    @Test fun otaAbsentInOldFirmware() {
        val i = feed(0L to "# esp32-can-listen 2.5", 1L to "# saude v=2.5 ligado=10s bt_engasgos=0")
        assertEquals(false, i.ota)
        assertNull(i.otaEstado)
        assertNull(i.otaVoltou)
        assertEquals("2.5", i.firmware)
        assertEquals(0, i.restarts)
        // Antes da primeira "# saude", não se sabe
        assertNull(feed(0L to "# esp32-can-listen 2.6").ota)
        // As outras linhas do envio não são de estado
        assertNull(Esp32Info.apply(Esp32Info(), "# ota recebido=4096", 0L, 0L))
        // Versão da linha de início prevalece; a da "# saude" só preenche quando falta
        assertEquals("2.6", feed(0L to "# esp32-can-listen 2.6", 1L to "# saude v=lixo! ota=1").firmware)
        assertNull(feed(0L to "# saude v=lixo! ota=1").firmware)
    }

    @Test fun senhaDoBluetooth() {
        // Firmware até 2.6: nada sobre a senha
        val antigo = feed(0L to "# saude v=2.6 ota=1")
        assertNull(antigo.senhaPadrao)
        assertNull(antigo.senhaEstado)
        val i = feed(0L to "# senha pedida v=2.7", 1L to "# senha ok", 2L to "# saude v=2.7 ota=1 senha=padrao")
        assertEquals("aceita", i.senhaEstado)
        assertEquals(true, i.senhaPadrao)
        assertEquals("2.7", i.firmware)
        assertEquals(0, i.restarts)
        assertEquals(false, Esp32Info.apply(i, "# senha trocada", 3L, 0)!!.senhaPadrao)
        assertEquals(false, feed(0L to "# saude v=2.7 senha=propria").senhaPadrao)
        assertEquals("recusada", feed(0L to "# senha pedida", 1L to "# senha errada").senhaEstado)
        // 2.7: o "# senha ok" e o "# senha trocada" já dizem se é a de fábrica
        assertEquals(true, feed(0L to "# senha pedida v=2.7", 1L to "# senha ok senha=padrao").senhaPadrao)
        assertEquals("aceita", feed(0L to "# senha pedida v=2.7", 1L to "# senha ok senha=propria").senhaEstado)
        assertEquals(true, Esp32Info.apply(i, "# senha trocada senha=padrao", 3L, 0)!!.senhaPadrao)
        val e = feed(0L to "# senha espera s=120")
        assertEquals("espera", e.senhaEstado)
        assertEquals(120, e.senhaEsperaS)
        assertEquals("pedida", feed(0L to "# senha pedida v=2.7").senhaEstado)
    }
}
