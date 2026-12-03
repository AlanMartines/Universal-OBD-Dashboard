package com.universal.obddashboard.obd

/**
 * Trava do "carro só consulta": a lista do que pode ir ao adaptador.
 *
 * - Comandos OBD-II só nos modos de consulta: 01 (dados ao vivo), 02 (quadro congelado), 03, 07 e 0A
 *   (falhas confirmadas, pendentes e permanentes) e 09 (VIN e calibração). O modo 04 (apagar falhas)
 *   e qualquer serviço de escrita ou diagnóstico estendido (2E, 2F, 31, 3B, 10, 27...) ficam de fora.
 * - Comandos AT só configuram o próprio ELM327 (protocolo, eco, cabeçalhos, escuta) e não mandam nada ao carro.
 * - Dos comandos ST (chips STN), só a identificação: STPX e parecidos mandariam quadros quaisquer.
 *
 * Conferida ao carregar um perfil ([ProfileParser]) e de novo em cada envio ([BluetoothSerialManager]),
 * para que nem um perfil importado nem um erro de código cheguem à central com outro serviço.
 */
object ObdReadOnly {

    val ALLOWED_MODES = setOf("01", "02", "03", "07", "09", "0A")
    private val ALLOWED_ST = setOf("STI", "STDI")
    private const val HEX = "0123456789ABCDEF"

    fun isAllowed(raw: String): Boolean {
        val cmd = raw.replace(" ", "").uppercase()
        if (cmd.isEmpty()) return false
        if (cmd.startsWith("AT")) return true
        if (cmd.startsWith("ST")) return cmd in ALLOWED_ST
        // Hexadecimal: modo de consulta + PID; um dígito a mais no fim é a contagem de respostas (ex.: 010C1)
        return cmd.length >= 2 && cmd.all { it in HEX } && cmd.substring(0, 2) in ALLOWED_MODES
    }

    /** @throws SecurityException se o comando não estiver na lista */
    fun require(raw: String) {
        if (!isAllowed(raw)) throw SecurityException("Comando '$raw' bloqueado: o app só consulta o carro (modos 01, 02, 03, 07, 09 e 0A)")
    }
}
