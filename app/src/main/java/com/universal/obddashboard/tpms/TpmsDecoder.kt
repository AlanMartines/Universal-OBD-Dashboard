package com.universal.obddashboard.tpms

/**
 * Decodifica o anúncio Bluetooth (BLE) dos sensores TPMS de bico. Os sensores só anunciam: não há conexão nem
 * pareamento Bluetooth, e nada é enviado a eles. Formatos com layout público e conferido com pacotes reais
 * (projeto bkbilly/tpms_ble, MIT, e os repositórios andi38/TPMS, julianjc84/TPMS e ra6070/BLE-TPMS):
 *
 *  - SYTPMS (app SYTPMS, kits "BR" como o B6T): serviço 0x27A5, nome "BR". São 7 bytes depois do tipo 0xFF
 *    (SS BB TT PPPP CCCC); o Android lê os dois primeiros como "fabricante" (SS | BB << 8) e entrega os 5 seguintes.
 *    SS estado, BB bateria em décimos de volt, TT temperatura em °C com sinal, PPPP pressão absoluta em décimos de
 *    psi (big-endian; manométrica = PPPP / 10 − 14,5), CCCC conferência de algoritmo desconhecido (não validada).
 *  - TPMSII (app TPMSII; ZEEPIN, TP630 e revendas; nome "TPMS{N}_xxxxxx", N = roda): fabricante 0x0100 e 16 bytes:
 *    0–5 endereço do sensor, 6–9 pressão manométrica em Pa (int32 little-endian), 10–13 temperatura em centésimos de
 *    °C, 14 bateria em %, 15 alarme (bit 0).
 *  - ITPMS (app ITPMS (K), Careud/LYTPMS): fabricante 0x00AC. Byte 0 tensão (× 0,01 + 1,22 V), byte 1 pressão em
 *    unidades de 0,03144 bar (+ 256 se o byte 6 = 1), byte 2 temperatura + 55 °C, byte 3 estado.
 *
 * Funções puras (sem tipos do Android), testadas com os pacotes publicados.
 */
object TpmsDecoder {
    const val COMPANY_TPMSII = 0x0100
    const val COMPANY_ITPMS = 0x00AC
    const val SERVICE_SYTPMS = 0x27A5

    private const val PSI_TO_KPA = 6.894757
    private const val ATM_PSI = 14.5

    enum class Format(val label: String) { SYTPMS("SYTPMS"), TPMSII("TPMSII"), ITPMS("ITPMS") }

    /**
     * Uma leitura. [kpa] é a pressão manométrica (a do calibrador), [battV]/[battPct] o que o formato manda e
     * [wheelHint] a roda que o próprio sensor diz (1 a 4 no nome dos TPMSII), quando houver.
     */
    data class Reading(
        val format: Format,
        val kpa: Double,
        val tempC: Double?,
        val battV: Double? = null,
        val battPct: Int? = null,
        val alarm: Boolean = false,
        val wheelHint: Int? = null,
    )

    /**
     * @param manufacturer dados de fabricante como o Android entrega (id do fabricante → bytes depois dele)
     * @param services16 serviços de 16 bits anunciados
     * @param name nome anunciado (pode faltar)
     * @return a leitura, ou null se o anúncio não for de um formato conhecido ou trouxer valores impossíveis
     */
    fun decode(manufacturer: Map<Int, ByteArray>, services16: Collection<Int>, name: String?): Reading? {
        val r = manufacturer[COMPANY_TPMSII]?.let { tpmsii(it, name) }
            ?: manufacturer[COMPANY_ITPMS]?.let { itpms(it) }
            ?: sytpms(manufacturer, services16, name)
        return r?.takeIf { plausible(it) }
    }

    private fun u8(b: ByteArray, i: Int) = b[i].toInt() and 0xFF
    private fun le32(b: ByteArray, i: Int) = u8(b, i) or (u8(b, i + 1) shl 8) or (u8(b, i + 2) shl 16) or (b[i + 3].toInt() shl 24)

    private fun tpmsii(d: ByteArray, name: String?): Reading? {
        if (d.size < 16) return null
        val wheel = name?.let { Regex("^TPMS([1-4])_").find(it)?.groupValues?.get(1)?.toInt() }
        return Reading(
            Format.TPMSII,
            kpa = le32(d, 6) / 1000.0,
            tempC = le32(d, 10) / 100.0,
            battPct = u8(d, 14).takeIf { it <= 100 },
            alarm = (u8(d, 15) and 1) != 0,
            wheelHint = wheel,
        )
    }

    private fun itpms(d: ByteArray): Reading? {
        if (d.size < 7) return null
        val raw = u8(d, 1) + if (u8(d, 6) == 1) 256 else 0
        return Reading(
            Format.ITPMS,
            kpa = raw * 3.144,
            tempC = (u8(d, 2) - 55).toDouble(),
            battV = u8(d, 0) * 0.01 + 1.22,
            alarm = u8(d, 3) != 0,
        )
    }

    private fun sytpms(manufacturer: Map<Int, ByteArray>, services16: Collection<Int>, name: String?): Reading? {
        if (SERVICE_SYTPMS !in services16 && name != "BR") return null
        // Os 7 bytes vêm partidos: os 2 primeiros viram o "fabricante" e sobram 5
        val (company, d) = manufacturer.entries.firstOrNull { it.value.size == 5 }?.let { it.key to it.value } ?: return null
        val status = company and 0xFF
        val psiAbs = ((u8(d, 1) shl 8) or u8(d, 2)) / 10.0
        return Reading(
            Format.SYTPMS,
            kpa = (psiAbs - ATM_PSI) * PSI_TO_KPA,
            tempC = d[0].toDouble(),
            battV = ((company shr 8) and 0xFF) / 10.0,
            alarm = (status and 0x80) != 0,
        )
    }

    /** Descarta o impossível (ruído, outro aparelho com o mesmo fabricante): até 10 bar e −40 a 130 °C. */
    private fun plausible(r: Reading): Boolean =
        r.kpa in -15.0..1000.0 && (r.tempC == null || r.tempC in -40.0..130.0) &&
            (r.battV == null || r.battV in 1.5..3.8)
}
