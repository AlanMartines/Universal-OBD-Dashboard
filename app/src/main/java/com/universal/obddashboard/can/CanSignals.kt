package com.universal.obddashboard.can

import com.universal.obddashboard.obd.Expr
import com.universal.obddashboard.obd.FormulaEvaluator
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlin.math.abs

/**
 * Sinais lidos da rede CAN do carro por um adaptador de escuta (ESP32 em listen-only), definidos no
 * perfil de cada veículo. A rede, os IDs e as fórmulas mudam de um carro para outro.
 */
@Serializable
data class CanListenSettings(
    /** Só informativo (ex.: 50 ou 33.3): a velocidade da rede fica no firmware do adaptador, que também a acha sozinho. */
    @SerialName("bitrate_kbps") val bitrateKbps: Double? = null,
    val signals: List<CanSignalDefinition> = emptyList(),
)

/**
 * Um sinal da rede CAN, em uma de duas formas:
 * - **por bytes:** [start], [length] e [formula] com A, B, C… (o jeito de mapear à mão);
 * - **por bits**, como no DBC: [startBit], [bitLength], [byteOrder], [signed], [factor] e [offset] (o que vem de um
 *   DBC importado). Valor = bruto × fator + deslocamento.
 */
@Serializable
data class CanSignalDefinition(
    val id: String,
    val name: String = id,
    /** ID do quadro em hexadecimal, ex.: "2A0" (11 bits) ou "18DAF110" (29 bits). */
    val frame: String,
    /** Forma por bytes: primeiro byte usado (0 a 7) e quantos bytes; viram A, B, C… na fórmula. */
    val start: Int? = null,
    val length: Int = 1,
    val formula: String? = null,
    /** Forma por bits: bit inicial na numeração do DBC (no Motorola, o bit mais significativo). */
    @SerialName("start_bit") val startBit: Int? = null,
    @SerialName("bit_length") val bitLength: Int? = null,
    /** "intel" (little-endian, @1 no DBC) ou "motorola" (big-endian, @0). */
    @SerialName("byte_order") val byteOrder: String = CanBits.INTEL,
    val signed: Boolean = false,
    val factor: Double = 1.0,
    val offset: Double = 0.0,
    /** Quadro multiplexado: o sinal só vale quando o campo seletor tem este valor. */
    val multiplex: CanMultiplex? = null,
    val unit: String = "",
    val decimals: Int = 0,
    val min: Double? = null,
    val max: Double? = null,
    /** Situação do mapeamento: "confirmado" ou "provavel" (vai para os comentários do DBC); null = não informada. */
    val status: String? = null,
)

/** Campo seletor de um quadro multiplexado (o "M" do DBC) e o valor em que o sinal vale. */
@Serializable
data class CanMultiplex(
    @SerialName("start_bit") val startBit: Int,
    @SerialName("bit_length") val bitLength: Int,
    @SerialName("byte_order") val byteOrder: String = CanBits.INTEL,
    val value: Long,
)

/**
 * Sinal pronto para decodificar: [expr] na forma por bytes; [bits] (e [mux], se houver) na forma por bits.
 */
class CompiledCanSignal(
    val def: CanSignalDefinition,
    val frameId: Int,
    val expr: Expr?,
    val bits: CanBits.Field? = null,
    val mux: CanBits.Field? = null,
)

/**
 * Campos de bits no quadro, na numeração do DBC: o bit 0 é o menos significativo do byte 0, o bit 8 o do byte 1, e
 * assim por diante. No Intel, o bit inicial é o menos significativo do campo e ele sobe; no Motorola, o inicial é o
 * mais significativo e o campo desce dentro do byte e passa para o bit 7 do byte seguinte.
 */
object CanBits {
    const val INTEL = "intel"
    const val MOTOROLA = "motorola"

    /** Posições dos bits do campo, do mais significativo ao menos. */
    class Field(val startBit: Int, val length: Int, val motorola: Boolean, val positions: IntArray)

    /** null se o campo sai dos 64 bits (8 bytes) do quadro ou se a ordem não é intel/motorola. */
    fun field(startBit: Int, length: Int, byteOrder: String): Field? {
        val motorola = when (byteOrder) {
            INTEL -> false
            MOTOROLA -> true
            else -> return null
        }
        if (startBit !in 0..63 || length !in 1..64) return null
        val pos = IntArray(length)
        if (motorola) {
            var p = startBit
            for (i in 0 until length) {
                if (p !in 0..63) return null
                pos[i] = p
                p = if (p % 8 == 0) p + 15 else p - 1
            }
        } else {
            if (startBit + length > 64) return null
            for (i in 0 until length) pos[i] = startBit + length - 1 - i
        }
        return Field(startBit, length, motorola, pos)
    }

    /** Valor bruto (sem sinal) do campo; null se o quadro é curto demais para ele. */
    fun raw(data: IntArray, f: Field): Long? {
        var r = 0L
        for (p in f.positions) {
            val byte = p / 8
            if (byte >= data.size) return null
            r = (r shl 1) or ((data[byte] shr (p % 8)) and 1).toLong()
        }
        return r
    }

    /** Bruto → número, com o sinal (complemento de dois) quando [signed]. */
    fun number(raw: Long, length: Int, signed: Boolean): Double = when {
        signed && length < 64 && (raw ushr (length - 1)) and 1L == 1L -> (raw - (1L shl length)).toDouble()
        signed || length < 64 -> raw.toDouble()
        else -> raw.toULong().toDouble()
    }
}

/** Linha slcan do firmware: "t2A04016200DE" ou "T18DAF11080102…". Estado ("#…") e RTR viram null. */
object Slcan {
    data class Frame(val id: Int, val data: IntArray)

    private val STD = Regex("^t([0-9A-Fa-f]{3})([0-8])([0-9A-Fa-f]*)$")
    private val EXT = Regex("^T([0-9A-Fa-f]{8})([0-8])([0-9A-Fa-f]*)$")

    fun parse(line: String): Frame? {
        val m = STD.matchEntire(line.trim()) ?: EXT.matchEntire(line.trim()) ?: return null
        val len = m.groupValues[2].toInt()
        val hex = m.groupValues[3]
        if (hex.length != len * 2) return null
        return Frame(m.groupValues[1].toInt(16), IntArray(len) { hex.substring(it * 2, it * 2 + 2).toInt(16) })
    }

    /** Leitura do sensor BMP180 do ESP32 (no módulo, não na rede do carro). */
    const val CABIN_TEMP = "cabin_temp"
    const val CABIN_PRESSURE = "cabin_pressure"
    private val BMP = Regex("^# bmp180 temp=(-?\\d+(?:\\.\\d+)?)C pressao=(\\d+(?:\\.\\d+)?)hPa$")

    /** `# bmp180 temp=24.3C pressao=1013.2hPa` → temperatura (°C) e pressão (hPa); fora da faixa do sensor, null. */
    fun parseAmbient(line: String): Map<String, Double>? {
        val m = BMP.matchEntire(line.trim()) ?: return null
        val t = m.groupValues[1].toDouble()
        val p = m.groupValues[2].toDouble()
        if (t !in -40.0..85.0 || p !in 300.0..1100.0) return null
        return mapOf(CABIN_TEMP to t, CABIN_PRESSURE to p)
    }

    /** Acelerômetro e giroscópio LSM6DS3 do ESP32: aceleração (g), rotação (°/s) e pico do intervalo (g). */
    const val IMU_AX = "imu_ax"
    const val IMU_AY = "imu_ay"
    const val IMU_AZ = "imu_az"
    const val IMU_GX = "imu_gx"
    const val IMU_GY = "imu_gy"
    const val IMU_GZ = "imu_gz"
    const val IMU_PEAK = "imu_peak"
    private const val NUM = "(-?\\d+(?:\\.\\d+)?)"
    private val IMU = Regex("^# lsm6ds3 ax=$NUM ay=$NUM az=$NUM gx=$NUM gy=$NUM gz=$NUM pico=$NUM$")

    /** `# lsm6ds3 ax=0.012 ay=-0.034 az=0.998 gx=0.1 gy=-0.2 gz=0.0 pico=0.15`; fora da faixa do sensor, null. */
    fun parseImu(line: String): Map<String, Double>? {
        val m = IMU.matchEntire(line.trim()) ?: return null
        val v = m.groupValues.drop(1).map { it.toDouble() }
        if (v.take(3).any { abs(it) > 4.5 } || v.subList(3, 6).any { abs(it) > 300 } || v[6] !in 0.0..8.0) return null
        return listOf(IMU_AX, IMU_AY, IMU_AZ, IMU_GX, IMU_GY, IMU_GZ, IMU_PEAK).zip(v).toMap()
    }

    /**
     * Detalhe do mesmo bloco de 200 ms do LSM6DS3 (firmware 2.3, linha `# imu2`, logo depois da `# lsm6ds3`): quantas
     * amostras entraram na média, a temperatura do chip (°C) e, por eixo do módulo, o menor, o maior e o desvio padrão da
     * aceleração (g). A temperatura acompanha o desvio do giroscópio; os eixos separam um buraco (vertical) de uma porta
     * batendo ou de uma frenagem.
     */
    const val IMU_N = "imu_n"
    const val IMU_TEMP = "imu_temp"
    const val IMU_XMIN = "imu_xmin"
    const val IMU_XMAX = "imu_xmax"
    const val IMU_YMIN = "imu_ymin"
    const val IMU_YMAX = "imu_ymax"
    const val IMU_ZMIN = "imu_zmin"
    const val IMU_ZMAX = "imu_zmax"
    const val IMU_XSD = "imu_xsd"
    const val IMU_YSD = "imu_ysd"
    const val IMU_ZSD = "imu_zsd"
    private val IMU2 = Regex(
        "^# imu2 n=$NUM temp=$NUM xmin=$NUM xmax=$NUM ymin=$NUM ymax=$NUM zmin=$NUM zmax=$NUM xsd=$NUM ysd=$NUM zsd=$NUM$",
    )

    /** `# imu2 n=40 temp=31.25 xmin=-0.123 xmax=0.456 ymin=… zsd=0.030`; fora da faixa do sensor, null. */
    fun parseImu2(line: String): Map<String, Double>? {
        val m = IMU2.matchEntire(line.trim()) ?: return null
        val v = m.groupValues.drop(1).map { it.toDouble() }
        if (v[0] !in 1.0..1000.0 || v[1] !in -40.0..85.0) return null
        if (v.subList(2, 8).any { abs(it) > 16.5 } || v.subList(8, 11).any { it !in 0.0..16.0 }) return null
        if (v[2] > v[3] || v[4] > v[5] || v[6] > v[7]) return null
        return listOf(IMU_N, IMU_TEMP, IMU_XMIN, IMU_XMAX, IMU_YMIN, IMU_YMAX, IMU_ZMIN, IMU_ZMAX, IMU_XSD, IMU_YSD, IMU_ZSD)
            .zip(v).toMap()
    }

    /** Tensão da bateria pelo divisor do ESP32 (firmware 1.6), em volts. */
    const val ESP_BATT_V = "esp_batt_v"
    const val ESP_BATT_MIN = "esp_batt_min"
    const val ESP_BATT_REST = "esp_batt_rest"
    const val ESP_BATT_LOWEST = "esp_batt_lowest"
    private val BATT = Regex("^# bateria v=$NUM min=$NUM repouso=$NUM menor=$NUM$")

    /** `# bateria v=12.63 min=12.41 repouso=12.58 menor=9.87`; fora de 3 a 20 V, null. */
    fun parseBattery(line: String): Map<String, Double>? {
        val m = BATT.matchEntire(line.trim()) ?: return null
        val v = m.groupValues.drop(1).map { it.toDouble() }
        if (v.any { it !in 3.0..20.0 }) return null
        return listOf(ESP_BATT_V, ESP_BATT_MIN, ESP_BATT_REST, ESP_BATT_LOWEST).zip(v).toMap()
    }

    /**
     * Partida pelo divisor do ESP32 (firmware 2.4), uma linha por partida: menor média de 100 ms (V), menor leitura de 10 ms
     * (V), tempo com o motor de partida girando (s), tempo até o alternador carregar (s; −1 = não carregou em 10 s) e a
     * tensão de antes (V).
     */
    const val ESP_CRANK_MIN = "esp_crank_min"
    const val ESP_CRANK_PEAK = "esp_crank_peak"
    const val ESP_CRANK_S = "esp_crank_s"
    const val ESP_CRANK_RECOVER_S = "esp_crank_recover_s"
    const val ESP_CRANK_BEFORE = "esp_crank_before"
    private val CRANK = Regex("^# partida menor=$NUM pico=$NUM duracao=${NUM}s recupera=${NUM}s antes=$NUM$")

    /** `# partida menor=9.87 pico=8.95 duracao=0.85s recupera=1.60s antes=12.48`; tensões fora de 3 a 20 V, null. */
    fun parseCrank(line: String): Map<String, Double>? {
        val m = CRANK.matchEntire(line.trim()) ?: return null
        val v = m.groupValues.drop(1).map { it.toDouble() }
        if (listOf(v[0], v[1], v[4]).any { it !in 3.0..20.0 } || v[2] !in 0.0..60.0 || v[3] !in -1.0..60.0) return null
        return listOf(ESP_CRANK_MIN, ESP_CRANK_PEAK, ESP_CRANK_S, ESP_CRANK_RECOVER_S, ESP_CRANK_BEFORE).zip(v).toMap()
    }

    /** Magnetômetro do ESP32 (QMC5883L, QMC5883P ou HMC5883L): campo magnético em µT, nos eixos impressos no módulo. */
    const val MAG_X = "mag_x"
    const val MAG_Y = "mag_y"
    const val MAG_Z = "mag_z"
    private val MAG = Regex("^# mag x=$NUM y=$NUM z=$NUM$")

    /** `# mag x=12.3 y=-4.5 z=30.1`; o campo da Terra tem 25 a 65 µT, fora de ±800 µT é leitura quebrada. */
    fun parseMag(line: String): Map<String, Double>? {
        val m = MAG.matchEntire(line.trim()) ?: return null
        val v = m.groupValues.drop(1).map { it.toDouble() }
        if (v.any { abs(it) > 800 }) return null
        return listOf(MAG_X, MAG_Y, MAG_Z).zip(v).toMap()
    }
}

/** Converte quadros em leituras com os sinais do perfil. Valor fora de min/max é descartado. */
class CanDecoder(signals: List<CompiledCanSignal>) {
    private val byFrame = signals.groupBy { it.frameId }

    fun decode(frame: Slcan.Frame): Map<String, Double> {
        val list = byFrame[frame.id] ?: return emptyMap()
        val out = HashMap<String, Double>()
        for (s in list) {
            val v = value(s, frame.data) ?: continue
            if (!v.isFinite()) continue
            if ((s.def.min != null && v < s.def.min) || (s.def.max != null && v > s.def.max)) continue
            out[s.def.id] = v
        }
        return out
    }

    private fun value(s: CompiledCanSignal, data: IntArray): Double? {
        val bits = s.bits
        if (bits != null) {
            s.mux?.let { m -> if (CanBits.raw(data, m) != s.def.multiplex?.value) return null }
            val raw = CanBits.raw(data, bits) ?: return null
            return CanBits.number(raw, bits.length, s.def.signed) * s.def.factor + s.def.offset
        }
        val start = s.def.start ?: return null
        val expr = s.expr ?: return null
        if (start < 0 || start + s.def.length > data.size) return null
        return FormulaEvaluator.evaluateBytes(expr, data.copyOfRange(start, start + s.def.length))
    }
}
