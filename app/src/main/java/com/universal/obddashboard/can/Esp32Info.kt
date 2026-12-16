package com.universal.obddashboard.can

/**
 * Estado do adaptador de escuta (firmware esp32-can-listen), montado das linhas "# ..." que ele manda:
 * versão, velocidade da rede, sensores, contadores (a cada 10 s, acumulados desde que ligou), descanso e erro.
 * Só lê o que chega; quem manda a senha do Bluetooth ao ESP32 (firmware 2.7) é o [CanListenLink], com o [EscutaSenha].
 */
data class Esp32Info(
    val firmware: String? = null,
    /** Velocidade em que a escuta está (33,3, 50, 83,3, 95,2, 100, 125, 250 ou 500 kbps); null antes de saber. */
    val bitrateKbps: Double? = null,
    /**
     * Como a velocidade foi escolhida (firmware 3.1): "auto" (achada sozinha), "fixa" (escolhida no app) ou "procurando"
     * (ainda testando as velocidades); null no firmware até 3.0, sempre em 50 kbps.
     */
    val bitrateMode: String? = null,
    /** "ok", "ausente" ou "sem resposta"; null = ainda não informado. */
    val bmp: String? = null,
    val lsm: String? = null,
    /** Magnetômetro (bússola): "ok", "ausente" ou "sem resposta", e o modelo encontrado (qmc5883l, qmc5883p, hmc5883l). */
    val mag: String? = null,
    val magChip: String? = null,
    /** Divisor da bateria (firmware 1.6): "ok" ao chegar a primeira leitura, "ausente" sem ele; null antes. */
    val batt: String? = null,
    val frames: Long? = null,
    val lost: Long? = null,
    val busErrors: Long? = null,
    /** Quadros por segundo entre as duas últimas linhas de contadores. */
    val framesPerSec: Double? = null,
    val statsAt: Long? = null,
    /** Quadros que chegaram ao app nesta conexão (o que o Bluetooth entregou). */
    val appFrames: Long = 0,
    val resting: Boolean = false,
    val error: String? = null,
    /** Quantas vezes o ESP32 reiniciou nesta captura (contador voltou para trás ou nova linha de versão). */
    val restarts: Int = 0,
    /** Bluetooth, pelo ESP32 (linha "# saude"): engasgos por segundo (o celular sem crédito para receber). */
    val btCongPerSec: Double? = null,
    /** Contador acumulado de engasgos e quando chegou, para a taxa acima. */
    val btCong: Long? = null,
    val btCongAt: Long? = null,
    /** O envio que mais esperou a fila do Bluetooth nos últimos 10 s, em ms (firmware 2.2). */
    val btWaitMaxMs: Long? = null,
    /** Bytes que o ESP32 não conseguiu mandar nesta conexão (fila do Bluetooth cheia por 1 s; firmware 2.2). */
    val btFailBytes: Long = 0,
    /** Bluetooth, pelo celular ([LinkMeter]): linhas por segundo e a maior pausa entre leituras na última janela. */
    val linkLinesPerSec: Double? = null,
    val linkGapMaxMs: Long? = null,
    /** Linhas que o app recebeu mas não deu conta de processar nesta conexão. */
    val linkDropped: Long = 0,
    /**
     * Contadores do driver da rede (linha "# saude", firmware 2.4), desde que a escuta começou: quadros perdidos com a fila
     * cheia ou descartados pela correção da errata do ESP32, estouros da FIFO e o contador de erros de recepção agora.
     */
    val rxMissed: Long? = null,
    val rxOverrun: Long? = null,
    val rxErrorCounter: Long? = null,
    /** Linha "# inicio": motivo do último início (energia, travamento, cao_de_guarda...) e a identidade do build (firmware 2.5). */
    val bootReason: String? = null,
    val elf: String? = null,
    val idf: String? = null,
    val core: String? = null,
    /** Linha "# saude": segundos ligado e reinícios anormais desde a última vez que ligou pela energia. */
    val uptimeS: Long? = null,
    val abnormalRestarts: Long? = null,
    /** Última falha gravada pelo ESP32 (core dump; linha "# falha", firmware 2.5). */
    val fault: Esp32Fault? = null,
    /**
     * Atualização pelo app (linha "# saude", firmware 2.6): true = aceita gravar pelo Bluetooth; false = a linha veio sem
     * `ota=1` (só pelo cabo USB); null = nenhuma "# saude" ainda nesta conexão.
     */
    val ota: Boolean? = null,
    /** Partição em uso ("app0" ou "app1"). */
    val particao: String? = null,
    /** "ok" ou "pendente" (acabou de ser gravado pelo app e ainda não se confirmou; vira "ok" depois de 30 s rodando). */
    val otaEstado: String? = null,
    /** A última versão gravada pelo app não subiu e o ESP32 voltou sozinho para a anterior (`ota_voltou=1`). */
    val otaVoltou: Boolean? = null,
    /** Senha do Bluetooth (linha "# saude", firmware 2.7): true = ainda a de fábrica; false = própria; null = não informado. */
    val senhaPadrao: Boolean? = null,
    /**
     * Senha desta conexão, pelas respostas "# senha ...": "pedida" (o ESP32 pediu e o app mandou), "aceita", "recusada"
     * ou "espera" (muitas tentativas erradas); null = o ESP32 não pediu senha (firmware até 2.6) ou ainda não falou.
     */
    val senhaEstado: String? = null,
    /** Segundos de espera dados pelo ESP32 em "# senha espera s=...". */
    val senhaEsperaS: Int? = null,
) {
    /** Junta a janela medida pelo celular. */
    fun withLink(w: LinkMeter.Window): Esp32Info =
        copy(linkLinesPerSec = w.linesPerSec, linkGapMaxMs = w.maxGapMs, linkDropped = linkDropped + w.dropped)

    companion object {
        private val VERSION = Regex("^# esp32-can-listen (\\S+)$")
        private val BITRATE = Regex("^# listen-only (\\d{1,3}(?:\\.\\d)?) kbps(?: (auto|fixa))?$")
        private val KBPS = Regex("^\\d{1,3}(?:\\.\\d)?$")
        private val MODES = setOf("auto", "fixa", "procurando")
        private fun kbps(v: String?): Double? = v?.takeIf { KBPS.matches(it) }?.toDouble()?.takeIf { it > 0 }
        private val STATS = Regex("^# stats quadros=(\\d+) perdidos=(\\d+) erros=(\\d+)$")
        private val SENSOR = Regex("^# (bmp180|lsm6ds3) (ok|ausente|sem resposta)\\b.*$")
        private val MAG = Regex("^# mag (ok|ausente|sem resposta)(?: (qmc5883l|qmc5883p|hmc5883l)\\b)?.*$")
        private val ERROR = Regex("^# ERRO (.+)$")
        private val WORD = Regex("^[A-Za-z0-9._+-]{1,32}$")
        private fun word(v: String?): String? = v?.takeIf { WORD.matches(it) }
        private val VERSION_TEXT = Regex("^\\d{1,3}(?:\\.\\d{1,3}){0,3}$")
        private fun version(v: String?): String? = v?.takeIf { VERSION_TEXT.matches(it) }
        private val FIELD = Regex("(\\w+)=(\\S+)")
        private val UNIT = Regex("^(-?\\d+(?:\\.\\d+)?)(?:ms|s|%)$")

        /** Campos "chave=valor" da linha "# saude", sem as unidades (ms, s, %). */
        fun saudeFields(line: String): Map<String, String>? {
            val l = line.trim()
            if (!l.startsWith("# saude ")) return null
            return FIELD.findAll(l).associate { m ->
                val v = m.groupValues[2]
                m.groupValues[1] to (UNIT.matchEntire(v)?.groupValues?.get(1) ?: v)
            }
        }

        /** Novo estado se a linha diz algo do adaptador; null se não é linha de estado. */
        fun apply(cur: Esp32Info, line: String, now: Long, appFrames: Long): Esp32Info? {
            val l = line.trim()
            if (!l.startsWith("#")) return null
            VERSION.matchEntire(l)?.let { m ->
                // Linha de versão sai a cada vez que o ESP32 liga: depois da primeira, é um reinício
                val again = cur.firmware != null
                return cur.copy(
                    firmware = m.groupValues[1], resting = false, error = null,
                    restarts = cur.restarts + if (again) 1 else 0,
                    framesPerSec = null, statsAt = null, frames = null,
                    btCongPerSec = null, btCong = null, btCongAt = null, btWaitMaxMs = null,
                    bootReason = null, uptimeS = null,
                )
            }
            BITRATE.matchEntire(l)?.let {
                return cur.copy(bitrateKbps = kbps(it.groupValues[1]), bitrateMode = it.groupValues[2].ifEmpty { null })
            }
            if (l == "# velocidade procurando") return cur.copy(bitrateMode = "procurando")
            SENSOR.matchEntire(l)?.let { m ->
                return if (m.groupValues[1] == "bmp180") cur.copy(bmp = m.groupValues[2]) else cur.copy(lsm = m.groupValues[2])
            }
            MAG.matchEntire(l)?.let { m ->
                val chip = m.groupValues[2].ifEmpty { null }
                return cur.copy(mag = m.groupValues[1], magChip = chip ?: cur.magChip.takeIf { m.groupValues[1] != "ausente" })
            }
            STATS.matchEntire(l)?.let { m ->
                val frames = m.groupValues[1].toLong()
                val prev = cur.frames
                val prevAt = cur.statsAt
                val reset = prev != null && frames < prev
                val fps = if (prev != null && prevAt != null && !reset && now > prevAt) (frames - prev) * 1000.0 / (now - prevAt) else null
                return cur.copy(
                    frames = frames, lost = m.groupValues[2].toLong(), busErrors = m.groupValues[3].toLong(),
                    framesPerSec = fps, statsAt = now, appFrames = appFrames, resting = false,
                    restarts = cur.restarts + if (reset && cur.firmware == null) 1 else 0,
                )
            }
            saudeFields(l)?.let { f ->
                val cong = f["bt_engasgos"]?.toLongOrNull()
                val prev = cur.btCong
                val prevAt = cur.btCongAt
                val rate = if (cong != null && prev != null && prevAt != null && cong >= prev && now > prevAt) (cong - prev) * 1000.0 / (now - prevAt) else null
                return cur.copy(
                    btCongPerSec = rate ?: cur.btCongPerSec.takeIf { cong == null },
                    btCong = cong, btCongAt = if (cong != null) now else null,
                    btWaitMaxMs = f["bt_espera_max"]?.toLongOrNull(),
                    btFailBytes = cur.btFailBytes + (f["bt_falhas"]?.toLongOrNull() ?: 0),
                    rxMissed = f["rx_fila"]?.toLongOrNull(),
                    rxOverrun = f["rx_estouro"]?.toLongOrNull(),
                    rxErrorCounter = f["rx_rec"]?.toLongOrNull(),
                    uptimeS = f["ligado"]?.toLongOrNull() ?: cur.uptimeS,
                    abnormalRestarts = f["reinicios_anormais"]?.toLongOrNull() ?: cur.abnormalRestarts,
                    bootReason = cur.bootReason ?: word(f["motivo"]),
                    // Conectando com o ESP32 já ligado, a linha da versão não vem: vale a da "# saude" (v=)
                    firmware = cur.firmware ?: version(f["v"]),
                    ota = f["ota"] == "1",
                    particao = word(f["particao"]),
                    otaEstado = word(f["ota_estado"]),
                    otaVoltou = f["ota_voltou"]?.let { it == "1" },
                    senhaPadrao = when (f["senha"]) { "padrao" -> true; "propria" -> false; else -> null },
                    // Velocidade da escuta (firmware 3.1); sem os campos, fica a da linha "# listen-only"
                    bitrateKbps = kbps(f["kbps"]) ?: cur.bitrateKbps,
                    bitrateMode = f["vel"]?.takeIf { it in MODES } ?: cur.bitrateMode,
                )
            }
            if (l.startsWith("# inicio ")) {
                val f = FIELD.findAll(l).associate { it.groupValues[1] to it.groupValues[2] }
                return cur.copy(
                    bootReason = word(f["motivo"]) ?: cur.bootReason,
                    elf = f["elf"]?.takeIf { it.matches(Regex("^[0-9a-f]{1,16}$")) } ?: cur.elf,
                    idf = word(f["idf"]) ?: cur.idf, core = word(f["core"]) ?: cur.core,
                )
            }
            EscutaSenha.interpreta(l)?.let { r ->
                // "# senha ok" e "# senha trocada" dizem se a senha é a de fábrica (senha=padrao|propria), sem esperar a "# saude"
                val padrao = when (Regex("\\bsenha=(padrao|propria)\\b").find(l)?.groupValues?.get(1)) {
                    "padrao" -> true; "propria" -> false; else -> null
                }
                return when (r) {
                    is EscutaSenha.Resposta.Pedida -> cur.copy(senhaEstado = "pedida", senhaEsperaS = null)
                    EscutaSenha.Resposta.Ok -> cur.copy(senhaEstado = "aceita", senhaEsperaS = null, senhaPadrao = padrao ?: cur.senhaPadrao)
                    EscutaSenha.Resposta.Errada -> cur.copy(senhaEstado = "recusada", senhaEsperaS = null)
                    is EscutaSenha.Resposta.Espera -> cur.copy(senhaEstado = "espera", senhaEsperaS = r.segundos)
                    EscutaSenha.Resposta.Trocada -> cur.copy(senhaPadrao = padrao ?: false)
                    is EscutaSenha.Resposta.Erro -> cur
                }
            }
            // O ESP32 marcou a versão nova como boa (firmware 2.6); as outras linhas "# ota" são do envio
            if (l == "# ota confirmada") return cur.copy(otaEstado = "ok")
            if (l.startsWith("# falha")) return cur.copy(fault = Esp32Fault.parse(l, now, cur.firmware) ?: cur.fault)
            if (l == "# bateria ausente") return cur.copy(batt = "ausente")
            if (l.startsWith("# descanso")) return cur.copy(resting = true, framesPerSec = null)
            if (l.startsWith("# acordou")) return cur.copy(resting = false)
            ERROR.matchEntire(l)?.let { return cur.copy(error = it.groupValues[1]) }
            return null
        }
    }
}

/**
 * Falha gravada pelo ESP32 (core dump na flash), mandada uma vez depois do início: tarefa, PC e backtrace, e os 8 primeiros
 * hex do SHA do ELF que gerou o dump (para decodificar os endereços com o addr2line do mesmo build).
 * Formato: `# falha tarefa=can pc=0x400d1234 bt=0x400d1234,0x400d5678 elf=1a2b3c4d`.
 */
data class Esp32Fault(
    val task: String?,
    val pc: String?,
    val backtrace: List<String>,
    val elf: String?,
    val firmware: String?,
    val receivedAt: Long,
) {
    companion object {
        private val FIELD = Regex("(\\w+)=(\\S+)")
        private val HEX = Regex("^0x[0-9a-fA-F]{1,8}$")

        fun parse(line: String, now: Long, firmware: String?): Esp32Fault? {
            val f = FIELD.findAll(line).associate { it.groupValues[1] to it.groupValues[2] }
            val pc = f["pc"]?.takeIf { HEX.matches(it) }
            val bt = f["bt"]?.split(',')?.filter { HEX.matches(it) }?.take(16).orEmpty()
            val task = f["tarefa"]?.takeIf { it.matches(Regex("^[A-Za-z0-9._-]{1,24}$")) }
            if (pc == null && bt.isEmpty() && task == null) return null
            return Esp32Fault(task, pc, bt, f["elf"]?.takeIf { it.matches(Regex("^[0-9a-f]{1,16}$")) }, firmware, now)
        }
    }
}
