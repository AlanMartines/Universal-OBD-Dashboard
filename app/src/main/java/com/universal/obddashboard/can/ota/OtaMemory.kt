package com.universal.obddashboard.can.ota

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * O que o app lembra do firmware do ESP32 de um veículo (fica nos ajustes, vai no backup): a última versão vista, se ela
 * aceita atualização pelo app e o resultado da última tentativa. Assim a atualização pode ser oferecida com o app
 * aberto sem conexão com o ESP32.
 */
@Serializable
data class OtaMemory(
    /** Última versão vista na escuta. */
    val firmware: String? = null,
    /** A última "# saude" tinha `ota=1`; null = ainda sem "# saude" de nenhuma versão. */
    val ota: Boolean? = null,
    /** Versão que o app mandou gravar e ainda não se confirmou, e a que estava antes. */
    val tried: String? = null,
    val triedFrom: String? = null,
    /** Versão gravada pelo app que não subiu (o ESP32 voltou sozinho para a anterior). */
    val invalid: String? = null,
    /** Versão para a qual o ESP32 voltou, para a mensagem. */
    val rolledBackTo: String? = null,
    /** O ESP32 diz que a última atualização não subiu (`ota_voltou=1`), mesmo sem saber qual. */
    val rolledBack: Boolean = false,
) {
    /**
     * Atualiza com uma "# saude" vista agora: [version] (v=), [ota] (`ota=1`) e [voltou] (`ota_voltou`, null sem o campo).
     * Uma tentativa pendente se resolve aqui: subiu se veio a versão tentada sem `ota_voltou=1`; não subiu se veio outra
     * versão ou `ota_voltou=1`. Com a versão tentada ainda [pending] (`ota_estado=pendente`), espera a confirmação.
     */
    fun seen(version: String?, ota: Boolean, voltou: Boolean?, pending: Boolean = false): OtaMemory {
        var m = copy(firmware = version ?: firmware, ota = ota)
        if (voltou != null) m = m.copy(rolledBack = voltou)
        val t = tried
        if (t != null && version != null && !(version == t && pending && voltou != true)) {
            m = if (version == t && voltou != true) {
                m.copy(tried = null, triedFrom = null, invalid = null, rolledBackTo = null, rolledBack = false)
            } else {
                m.copy(tried = null, triedFrom = null, invalid = t, rolledBackTo = version)
            }
        }
        // Gravada de novo (pelo app ou pelo cabo): a versão que tinha falhado agora está rodando
        if (m.invalid != null && version == m.invalid && voltou != true) m = m.copy(invalid = null, rolledBackTo = null)
        if (voltou == false) m = m.copy(invalid = null, rolledBackTo = null)
        return m
    }

    /** O app vai mandar gravar [version] por cima de [from]. */
    fun trying(version: String, from: String?): OtaMemory = copy(tried = version, triedFrom = from)

    /** O envio falhou antes de o ESP32 aceitar a imagem: nada mudou nele. */
    fun notWritten(): OtaMemory = copy(tried = null, triedFrom = null)

    fun encode(): String = json.encodeToString(serializer(), this)

    companion object {
        private val json = Json { ignoreUnknownKeys = true }

        fun decode(s: String?): OtaMemory =
            s?.let { runCatching { json.decodeFromString(serializer(), it) }.getOrNull() } ?: OtaMemory()
    }
}

/**
 * O que a tela mostra no cartão da escuta CAN: versões, se dá para atualizar e se vale perguntar.
 * [appVersion] = versão do pacote do APK (null sem pacote).
 */
data class OtaOffer(
    val appVersion: String?,
    val espVersion: String?,
    val acceptsOta: Boolean,
    /** Botão no cartão: "Atualizar o firmware" ou "Gravar de novo". */
    val canUpdate: Boolean,
    /** Pergunta ao abrir o app (versão do app mais nova, ESP32 aceita, e essa versão não falhou antes). */
    val offer: Boolean,
    val invalid: String?,
    val rolledBackTo: String?,
    /** O ESP32 avisa que a última atualização não subiu (mesmo quando o app não sabe qual versão foi). */
    val rolledBack: Boolean,
) {
    companion object {
        fun of(appVersion: String?, mem: OtaMemory): OtaOffer {
            val esp = mem.firmware
            val accepts = mem.ota == true
            val cmp = FirmwareVersion.compare(appVersion, esp)
            // Versão do ESP32 ainda desconhecida: o botão aparece e a sessão confere antes de mandar qualquer coisa
            val canUpdate = appVersion != null && (esp == null || mem.ota == null || (accepts && cmp != null && cmp >= 0))
            val offer = appVersion != null && accepts && cmp != null && cmp > 0 && mem.invalid != appVersion
            return OtaOffer(appVersion, esp, accepts, canUpdate, offer, mem.invalid, mem.rolledBackTo, mem.rolledBack)
        }
    }
}
