package com.universal.obddashboard.tpms

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.util.concurrent.ConcurrentHashMap

/** Um sensor pareado: a roda (FL, FR, RL, RR), o endereço Bluetooth dele e o formato do anúncio. */
@Serializable
data class TpmsSensor(val pos: String, val id: String, val format: String)

/**
 * Pressão dos pneus de um veículo (Ajustes → Pneus): sensores pareados, unidade da tela e pressão recomendada a frio
 * (manométrica, kPa). Fica nos ajustes do veículo e vai no backup.
 */
@Serializable
data class TpmsConfig(
    val sensors: List<TpmsSensor> = emptyList(),
    val unit: String = "psi",
    val targetFrontKpa: Double = DEFAULT_TARGET_KPA,
    val targetRearKpa: Double = DEFAULT_TARGET_KPA,
) {
    fun sensorAt(pos: String) = sensors.firstOrNull { it.pos == pos }
    fun posOf(id: String) = sensors.firstOrNull { it.id.equals(id, ignoreCase = true) }?.pos

    /** Pareia [id] na roda [pos]; o sensor sai da roda em que estava e a roda perde o sensor anterior. */
    fun pair(pos: String, id: String, format: String): TpmsConfig {
        require(pos in POSITIONS) { "Roda inválida: $pos" }
        return copy(sensors = sensors.filterNot { it.pos == pos || it.id.equals(id, ignoreCase = true) } + TpmsSensor(pos, id.uppercase(), format))
    }

    fun unpair(pos: String) = copy(sensors = sensors.filterNot { it.pos == pos })

    /** Troca os sensores de duas rodas (rodízio dos pneus). */
    fun swap(a: String, b: String): TpmsConfig {
        require(a in POSITIONS && b in POSITIONS) { "Roda inválida" }
        return copy(sensors = sensors.map { s -> when (s.pos) { a -> s.copy(pos = b); b -> s.copy(pos = a); else -> s } })
    }

    fun encode(): String = JSON.encodeToString(serializer(), this)

    companion object {
        val POSITIONS = listOf("FL", "FR", "RL", "RR")
        /** 30 psi: a calibragem mais comum dos carros pequenos; o usuário ajusta pela etiqueta da porta ou o manual. */
        const val DEFAULT_TARGET_KPA = 206.8
        val UNITS = setOf("psi", "bar", "kpa")
        private val JSON = Json { ignoreUnknownKeys = true; encodeDefaults = true }

        fun decode(s: String?): TpmsConfig = s?.let { runCatching { JSON.decodeFromString(serializer(), it) }.getOrNull() }
            ?.let { c -> c.copy(sensors = c.sensors.filter { it.pos in POSITIONS }, unit = c.unit.takeIf { it in UNITS } ?: "psi") }
            ?: TpmsConfig()
    }
}

/** Última leitura de um sensor, com o instante (relógio de parede, ms). */
data class TpmsSample(val reading: TpmsDecoder.Reading, val at: Long, val rssi: Int)

/**
 * Últimas leituras dos sensores pareados, em memória (só enquanto o app está aberto). Leituras de sensores que não são
 * deste carro nunca chegam aqui: o leitor descarta antes, sem gravar nada.
 */
object TpmsReadings {
    private val latest = ConcurrentHashMap<String, TpmsSample>()

    fun put(id: String, sample: TpmsSample) {
        latest[id.uppercase()] = sample
    }

    fun get(id: String): TpmsSample? = latest[id.uppercase()]

    /** Esquece leituras de quem saiu da configuração (sensor removido ou outro veículo). */
    fun retain(ids: Collection<String>) {
        val keep = ids.map { it.uppercase() }.toSet()
        latest.keys.removeAll { it !in keep }
    }

    fun clear() = latest.clear()
}

/** Uma roda para a tela (state.tires.wheels). */
data class TireWheel(
    val pos: String,
    val kpa: Double?,
    val tempC: Double?,
    val battV: Double?,
    val battPct: Int?,
    val ageMs: Long?,
    val alarm: Boolean,
    val leak: Boolean = false,
    /** Perda por dia (kPa) quando há vazamento lento; null sem vazamento. */
    val lossKpaDay: Double? = null,
    /** Menor pressão a frio de cada um dos últimos 7 dias (o mais antigo primeiro). */
    val spark: List<Double?> = emptyList(),
    /** Sem leitura depois de 10 min rodando acima de 40 km/h: falha do sensor (a luz pisca e depois fica acesa). */
    val lost: Boolean = false,
    /** Dias dos últimos 30 com a menor pressão a frio abaixo de 90 % da recomendada. */
    val lowDays: Int = 0,
    /** O próprio sensor avisa que a pilha está fraca. */
    val battLow: Boolean = false,
)

/** Retrato dos pneus para a tela e o painel web (state.tires). */
data class TiresSnapshot(
    val unit: String,
    val targetFrontKpa: Double,
    val targetRearKpa: Double,
    val wheels: List<TireWheel>,
    /** Só na tela do app (não vai ao painel, que tem os abastecimentos): custo da pressão baixa. */
    val fuelMonth: FuelMonth? = null,
)

object TpmsState {
    /** Rodas da tela: as 4 posições com sensor pareado; sem leitura ainda, os valores vêm nulos. */
    fun wheels(config: TpmsConfig, sample: (String) -> TpmsSample?, now: Long): List<TireWheel> =
        TpmsConfig.POSITIONS.mapNotNull { pos ->
            val sensor = config.sensorAt(pos) ?: return@mapNotNull null
            val s = sample(sensor.id)
            TireWheel(
                pos = pos,
                kpa = s?.reading?.kpa,
                tempC = s?.reading?.tempC,
                battV = s?.reading?.battV,
                battPct = s?.reading?.battPct,
                ageMs = s?.let { (now - it.at).coerceAtLeast(0) },
                alarm = s?.reading?.alarm == true,
                battLow = s?.reading?.battLow == true,
            )
        }
}

object TpmsPairing {
    data class Candidate(val id: String, val reading: TpmsDecoder.Reading, val rssi: Int)

    /** O sensor de sinal mais forte: o recém-rosqueado no carro está mais perto que os dos vizinhos. */
    fun pick(candidates: List<Candidate>): Candidate? = candidates.maxByOrNull { it.rssi }

    /**
     * Sugestão só quando o sinal mais forte passa o segundo por [MARGIN_DB] ou mais: o sinal medido pelo celular varia
     * com o corpo e a distância, e perto de outro carro a escolha fica com quem está pareando.
     */
    fun suggest(candidates: List<Candidate>): Candidate? {
        val sorted = candidates.sortedByDescending { it.rssi }
        val best = sorted.firstOrNull() ?: return null
        val second = sorted.getOrNull(1) ?: return best
        return best.takeIf { it.rssi - second.rssi >= MARGIN_DB }
    }

    const val MARGIN_DB = 6

    /** Endereço Bluetooth (AA:BB:CC:DD:EE:FF). */
    fun validId(id: String) = Regex("^[0-9A-Fa-f]{2}(:[0-9A-Fa-f]{2}){5}$").matches(id)

    /** Só o fim do endereço, para a tela reconhecer o sensor sem mostrar o endereço inteiro. */
    fun shortId(id: String) = "…" + id.uppercase().replace(":", "").takeLast(6)
}
