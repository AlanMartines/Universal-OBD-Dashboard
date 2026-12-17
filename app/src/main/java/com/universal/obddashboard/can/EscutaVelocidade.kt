package com.universal.obddashboard.can

import com.universal.obddashboard.can.ota.FirmwareVersion

/**
 * Velocidade da rede na escuta CAN (firmware 3.1 ou mais novo). Por padrão o ESP32 acha a velocidade sozinho, sempre em
 * listen-only (sem ACK, sem quadro de erro, sem transmitir). O app pode fixar uma da lista ou voltar à automática.
 *
 * App → ESP32 (só com a senha da conexão aceita): `VELOCIDADE AUTO` ou `VELOCIDADE <kbps>` (`50`, `33.3`...). O comando
 * muda só como o próprio ESP32 escuta: nada sai para a rede do carro.
 *
 * ESP32 → app: `# velocidade automatica`, `# velocidade fixa 50 kbps` ou `# velocidade erro motivo=valor`; depois,
 * `# velocidade procurando` e `# listen-only 50 kbps auto` (ou `fixa`). Na "# saude": `kbps=50 vel=auto`.
 *
 * Só lógica pura (testada sem Android).
 */
object EscutaVelocidade {
    /** Primeira versão que procura a velocidade e aceita o comando. */
    const val FIRMWARE_MIN = "3.1"

    /** As velocidades do firmware, no texto do comando (ponto decimal). */
    val VALORES = listOf("33.3", "50", "83.3", "95.2", "100", "125", "250", "500")

    private val FIXA = Regex("^# velocidade fixa (\\d{1,3}(?:\\.\\d)?) kbps$")
    private val MOTIVO = Regex("\\bmotivo=(\\w{1,24})\\b")

    /** O firmware informado aceita o comando. */
    fun aceita(firmware: String?): Boolean = (FirmwareVersion.compare(firmware, FIRMWARE_MIN) ?: -1) >= 0

    /** Valor da tela ("auto", "50", "33,3" ou "33.3") no texto do comando; null se não está na lista. */
    fun normaliza(valor: String?): String? {
        val v = valor?.trim()?.replace(',', '.') ?: return null
        if (v.equals("auto", ignoreCase = true)) return "AUTO"
        return v.takeIf { it in VALORES }
    }

    /** Linha do comando. @throws IllegalArgumentException valor fora da lista */
    fun linha(valor: String): String {
        val v = requireNotNull(normaliza(valor)) { "Velocidade fora da lista" }
        return "VELOCIDADE $v\r\n"
    }

    /** Velocidade para a tela, com vírgula: "33,3 kbps", "50 kbps". */
    fun texto(kbps: Double): String {
        val v = if (kbps % 1.0 == 0.0) kbps.toLong().toString() else String.format(java.util.Locale.ROOT, "%.1f", kbps).replace('.', ',')
        return "$v kbps"
    }

    /** Resposta do ESP32 ao comando. */
    sealed interface Resposta {
        data object Automatica : Resposta
        data class Fixa(val kbps: Double) : Resposta
        data class Erro(val motivo: String) : Resposta
    }

    /** Resposta ao comando; null se a linha não é uma delas. */
    fun resposta(line: String): Resposta? {
        val l = line.trim()
        if (l == "# velocidade automatica") return Resposta.Automatica
        FIXA.matchEntire(l)?.let { return Resposta.Fixa(it.groupValues[1].toDouble()) }
        if (l.startsWith("# velocidade erro")) return Resposta.Erro(MOTIVO.find(l)?.groupValues?.get(1) ?: "desconhecido")
        return null
    }

    /** Mensagem da tela para cada resposta. */
    fun mensagem(r: Resposta): String = when (r) {
        Resposta.Automatica -> "Velocidade automática: o ESP32 procura a velocidade da rede sozinho."
        is Resposta.Fixa -> "Velocidade fixa em ${texto(r.kbps)}."
        is Resposta.Erro -> if (r.motivo == "valor") "O ESP32 não aceitou essa velocidade." else "O ESP32 não mudou a velocidade (${r.motivo})."
    }
}
