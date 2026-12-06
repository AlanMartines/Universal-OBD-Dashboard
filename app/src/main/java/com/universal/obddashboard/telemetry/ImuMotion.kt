package com.universal.obddashboard.telemetry

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.asin
import kotlin.math.exp
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tan

/**
 * Movimento do carro pelo acelerômetro e giroscópio do ESP32 (LSM6DS3, linha `# lsm6ds3 ...`).
 *
 * O módulo pode estar montado em qualquer posição: a orientação é aprendida sozinha.
 * - **Cima:** média da gravidade com o carro parado (velocidade 0, sem rotação). Ao longo de várias
 *   paradas, rampas para um lado e para o outro se compensam.
 * - **Frente:** direção em que o sensor acusa aceleração quando a velocidade do OBD sobe ou desce.
 * - **Remontagem:** parado, se a gravidade ficar longe do "cima" aprendido por [RESET_S], recomeça.
 *
 * Ajuste fino (Ajustes → Calibração): [pitchTrimDeg] e [rollTrimDeg] somam graus à inclinação frontal e
 * lateral, por cima do que foi aprendido (a aceleração e a força lateral acompanham).
 *
 * Dois ajustes à mão (aba Dinâmica), que passam a valer no lugar do aprendizado automático:
 * - **Zerar nível** ([requestLevel]): parado num piso plano, a gravidade de agora vira o "cima". A frente fica.
 * - **Calibrar frente** ([armForward]): na próxima arrancada em linha reta (de 5 a 20 km/h), a direção da
 *   aceleração vira a frente.
 *
 * Saídas (g = gravidade): aceleração para a frente (negativa é frenagem), lateral (positiva é para a
 * esquerda, numa curva à esquerda), inclinação da rua (%, positiva é subida), inclinação frontal e lateral
 * em graus, giro (°/s, positivo à esquerda), sentido (parado, para a frente ou de ré), impactos e máximas.
 * A inclinação frontal vem do acelerômetro na direção da frente menos a aceleração medida pelo OBD; a lateral,
 * do acelerômetro de lado menos a força da curva (velocidade × giro).
 */
class ImuMotion(private val restored: Calibration? = null) {

    /**
     * Orientação aprendida, nos eixos do módulo. Os pesos dizem quanto já foi visto. [upLocked] e [forwardLocked]:
     * definidos à mão (Zerar nível, Calibrar frente); o aprendizado automático não mexe mais neles.
     * [gyroBias]: o último desvio do giroscópio medido (°/s), para a viagem seguinte já mostrar o giro antes da primeira
     * parada quieta (v0.9.94: na volta de 01/12, as curvas só apareceram 8 minutos depois da partida).
     */
    data class Calibration(
        val up: List<Double>,
        val upWeightS: Double,
        val forward: List<Double>?,
        val forwardWeight: Double,
        val upLocked: Boolean = false,
        val forwardLocked: Boolean = false,
        val gyroBias: List<Double>? = null,
        /** Escala do acelerômetro aprendida pela norma parado (1/|a|): o chip do carro marca 0,986 g parado. */
        val accelScale: Double? = null,
        /** Desvio do giroscópio por faixa de temperatura do chip: faixa (°C, múltiplo de [TEMP_BIN_C]) → desvio e peso (s). */
        val biasByTemp: Map<Int, Pair<List<Double>, Double>> = emptyMap(),
    ) {
        fun encode(): String = buildList {
            add(up.joinToString(",") { "%.5f".format(java.util.Locale.ROOT, it) })
            add("%.2f".format(java.util.Locale.ROOT, upWeightS))
            add(forward?.joinToString(",") { "%.5f".format(java.util.Locale.ROOT, it) } ?: "")
            add("%.4f".format(java.util.Locale.ROOT, forwardWeight))
            add((if (upLocked) "U" else "") + (if (forwardLocked) "F" else ""))
            // Campos novos sempre depois dos antigos: uma versão antiga do app lê o começo e ignora o resto
            if (gyroBias != null || accelScale != null || biasByTemp.isNotEmpty()) {
                add(gyroBias?.joinToString(",") { "%.3f".format(java.util.Locale.ROOT, it) } ?: "")
            }
            if (accelScale != null || biasByTemp.isNotEmpty()) add(accelScale?.let { "%.5f".format(java.util.Locale.ROOT, it) } ?: "")
            if (biasByTemp.isNotEmpty()) {
                add(biasByTemp.entries.sortedBy { it.key }.joinToString("|") { (k, v) ->
                    "$k:" + v.first.joinToString(",") { "%.3f".format(java.util.Locale.ROOT, it) } + ":" + "%.1f".format(java.util.Locale.ROOT, v.second)
                })
            }
        }.joinToString(";")

        /** Como o módulo está preso, para mostrar em Ajustes. */
        fun mount(): Mount {
            val u = up.toDoubleArray()
            val (upAxis, upOff) = nearestAxis(u)
            val f = forward?.toDoubleArray()?.let { f -> unit(f.minus(unit(u).times(dot(f, unit(u))))) }?.takeIf { len(it) > 0.5 }
            val fwd = f?.let { nearestAxis(it) }
            return Mount(upAxis, upOff, upLocked, fwd?.first, fwd?.second, forwardLocked)
        }

        companion object {
            fun decode(text: String?): Calibration? = runCatching {
                val p = text!!.split(";")
                val up = p[0].split(",").map { it.toDouble() }
                val fwd = p[2].takeIf { it.isNotBlank() }?.split(",")?.map { it.toDouble() }
                require(up.size == 3 && (fwd == null || fwd.size == 3))
                val flags = p.getOrNull(4).orEmpty()
                val bias = p.getOrNull(5)?.takeIf { it.isNotBlank() }?.split(",")?.map { it.toDouble() }?.takeIf { it.size == 3 }
                val scale = p.getOrNull(6)?.takeIf { it.isNotBlank() }?.toDoubleOrNull()?.takeIf { it in SCALE_MIN..SCALE_MAX }
                val byTemp = p.getOrNull(7)?.takeIf { it.isNotBlank() }?.split("|")?.mapNotNull { e ->
                    val q = e.split(":")
                    val b = q.getOrNull(1)?.split(",")?.mapNotNull { it.toDoubleOrNull() }?.takeIf { it.size == 3 }
                    val w = q.getOrNull(2)?.toDoubleOrNull()
                    val k = q.getOrNull(0)?.toIntOrNull()
                    if (k != null && b != null && w != null && w > 0) k to (b to w) else null
                }?.toMap().orEmpty()
                Calibration(up, p[1].toDouble(), fwd, p[3].toDouble(), 'U' in flags, 'F' in flags, bias, scale, byTemp)
            }.getOrNull()
        }
    }

    /**
     * Posição do módulo: o eixo dele que aponta para cima e o que aponta para a frente do carro ("+X", "−Z"...), cada um
     * com quantos graus fica fora do eixo exato. Travado: definido à mão (Zerar nível, Calibrar frente).
     */
    data class Mount(
        val upAxis: String,
        val upOffDeg: Double,
        val upLocked: Boolean,
        val forwardAxis: String?,
        val forwardOffDeg: Double?,
        val forwardLocked: Boolean,
    )

    /** Ajuste à mão em andamento ou recém-terminado (mostrado na tela). */
    enum class Action { LEVEL_PENDING, LEVEL_DONE, LEVEL_FAILED, FORWARD_ARMED, FORWARD_CAPTURING, FORWARD_DONE }

    private var upAcc = DoubleArray(3)
    private var upW = 0.0
    private var fwdAcc = DoubleArray(3)
    private var fwdW = 0.0
    private var upLocked = false
    private var fwdLocked = false
    /** Escala do acelerômetro (1/|a| parado, média lenta) e quanto já foi visto (s). */
    private var accelScale = 1.0
    private var scaleW = 0.0

    init {
        restored?.let {
            upW = it.upWeightS
            upAcc = it.up.toDoubleArray().times(upW)
            upLocked = it.upLocked
            if (it.forward != null) {
                fwdW = it.forwardWeight
                fwdAcc = it.forward.toDoubleArray().times(fwdW)
                fwdLocked = it.forwardLocked
            }
            it.accelScale?.let { k -> accelScale = k; scaleW = SCALE_TAU_S }
        }
    }

    val calibration: Calibration?
        get() = if (upW <= 0) null else Calibration(
            unit(upAcc).toList(), upW, if (fwdW > 0) unit(fwdAcc).toList() else null, fwdW, upLocked, fwdLocked && fwdW > 0,
            gyroBiasDps?.toList(),
            accelScale.takeIf { scaleW > 0 },
            biasBins.mapValues { (_, b) -> b.first.toList() to b.second },
        )

    /**
     * Estado da calibração para mostrar: 0 aprendendo, 1 pronta, 2 recalibrando (os últimos blocos da frente discordam
     * do que estava aprendido: o módulo foi mexido, e a frente está sendo refeita).
     */
    val calState: Int get() = when {
        recalibrating -> 2
        stage < 2 -> 0
        else -> 1
    }

    /** Temperatura do chip agora (°C, linha `# imu2` do firmware 2.3); null sem ela. O desvio do giroscópio a segue. */
    var chipTempC: Double? = null
    /** O desvio do giroscópio em uso já vem da tabela por temperatura. */
    val tempCompensated: Boolean get() = biasFromTemp

    /** Aspereza da rua (g): desvio padrão da aceleração na vertical, andando, média lenta. */
    var roughnessG: Double? = null; private set

    /** 0 aprendendo o "cima" (pare o carro), 1 aprendendo a frente (ande), 2 pronto. */
    val stage: Int get() = when {
        upW < UP_READY_S -> 0
        fwdW < FWD_READY -> 1
        else -> 2
    }

    /** Muda quando a orientação é trocada à mão: hora de salvar. */
    var manualChanges = 0; private set

    /** Ajuste fino em graus, somado à inclinação frontal (positivo levanta a frente) e à lateral. */
    var pitchTrimDeg = 0.0
    var rollTrimDeg = 0.0

    var accelG: Double? = null; private set
    var lateralG: Double? = null; private set
    var slopePct: Double? = null; private set
    /** Inclinação frontal (°): positiva com a frente mais alta (subida). */
    var pitchDeg: Double? = null; private set
    /** Inclinação lateral (°): positiva com o lado direito mais baixo, negativa com o esquerdo. */
    var rollDeg: Double? = null; private set
    /** Giro em torno do eixo de cima do carro (°/s): positivo virando para a esquerda. */
    var yawDps: Double? = null; private set
    /** O mesmo giro, sem a suavização: o que a rosa dos ventos usa para girar na hora (null antes do desvio medido). */
    var yawNowDps: Double? = null; private set
    var impactG: Double? = null; private set
    var bumps = 0; private set
    var maxBrakeG = 0.0; private set
    var maxAccelG = 0.0; private set
    var maxLateralG = 0.0; private set
    /** Maiores inclinações (em módulo) vistas com a orientação pronta, em graus. */
    var maxPitchDeg = 0.0; private set
    var maxRollDeg = 0.0; private set

    /** Sentido: [DIR_STOPPED], [DIR_FORWARD] ou [DIR_REVERSE]; null sem velocidade do OBD. */
    var direction: Int? = null; private set
    /** Sentido decidido na arrancada; vale até a próxima parada. */
    private var dirLatched: Int? = null
    /** Hora em que o carro saiu da parada (velocidade do OBD), para decidir o sentido só no começo da arrancada. */
    private var launchAt: Long? = null
    /** Leituras seguidas que concordam com o sentido (positivas para a frente, negativas de ré). */
    private var dirVotes = 0
    /** Aceleração na direção da frente (g) com a hora, para comparar com a velocidade do OBD na mesma janela. */
    private val alongHist = ArrayDeque<Pair<Long, Double>>()

    private var action: Action? = null
    private var actionAt = 0L
    /** Ajuste à mão para mostrar: os de resultado somem depois de [ACTION_SHOW_MS]. */
    fun action(now: Long): Action? = action?.takeIf {
        it == Action.LEVEL_PENDING || it == Action.FORWARD_ARMED || it == Action.FORWARD_CAPTURING || now - actionAt < ACTION_SHOW_MS
    }

    private var slopeSin: Double? = null
    private var rollSin: Double? = null
    private var smAccel: Double? = null
    private var smLat: Double? = null
    private var smYaw: Double? = null
    /** Média lenta (FELT_TAU_S) da força na frente e de lado, para perceber a mudança rápida (arrancada, frenagem, curva). */
    private var alongSlow: Double? = null
    private var latSlow: Double? = null
    private var lastBumpAt = Long.MIN_VALUE / 2
    private var offS = 0.0
    // Amostras de "parado" esperam STILL_HOLD_MS antes de contar: o OBD demora a acusar a arrancada,
    // e o começo dela não pode entrar como gravidade.
    private val pending = ArrayDeque<Triple<Long, DoubleArray, DoubleArray>>()
    private val pendingNorm = ArrayDeque<Double>()

    // Desvio do giroscópio: cada chip marca alguns °/s parado (a folha de dados do LSM6DS3 aceita até ±10) e o valor
    // muda com a temperatura. Medido em toda parada quieta e descontado de todas as leituras.
    private val gyroBias = DoubleArray(3)
    private var biasW = 0.0
    /** Segundos parados medidos nesta viagem: o desvio salvo da anterior não conta para afinar o "parado". */
    private var liveBiasS = 0.0
    /**
     * Desvio do giroscópio por faixa de temperatura do chip ([TEMP_BIN_C] °C): nas viagens de 12/2026 ele andou 0,5 a
     * 0,8 °/s em 10 a 20 minutos, com o chip esquentando. Medido parado em cada faixa; andando, vale o da faixa de agora
     * (ou a reta entre as faixas conhecidas), sem esperar a próxima parada.
     */
    private val biasBins = HashMap<Int, Pair<DoubleArray, Double>>()
    private var biasFromTemp = false

    init {
        // Desvio da viagem anterior: vale já, e a primeira parada quieta corrige (pesa pouco, como um começo)
        restored?.gyroBias?.let { saved ->
            saved.forEachIndexed { i, x -> gyroBias[i] = x }
            biasW = BIAS_READY_S
        }
        restored?.biasByTemp?.forEach { (k, v) -> biasBins[k] = v.first.toDoubleArray() to v.second.coerceAtMost(BIN_MAX_W) }
    }
    private var prevA: DoubleArray? = null
    /** Desvio do giroscópio medido (°/s, eixos do módulo); null antes da primeira parada. */
    val gyroBiasDps: DoubleArray? get() = gyroBias.copyOf().takeIf { biasW >= BIAS_READY_S }

    // Zerar nível: soma da gravidade parado, até LEVEL_S
    private var levelAcc = DoubleArray(3)
    private var levelS = 0.0
    private var levelSince = 0L
    // Calibrar frente: soma da arrancada em andamento
    private var capAcc = DoubleArray(3)
    private var capW = 0.0

    // Aceleração pelo OBD: inclinação da reta de velocidade nos últimos segundos (km/h inteiros são ruidosos)
    private val speeds = ArrayDeque<Pair<Long, Double>>()
    private var speedKmh: Double? = null
    private var dvdtG: Double? = null

    /** Parado num piso plano: a gravidade dos próximos [LEVEL_S] segundos vira o "cima". */
    fun requestLevel(now: Long) {
        levelAcc = DoubleArray(3)
        levelS = 0.0
        levelSince = now
        action = Action.LEVEL_PENDING
        actionAt = now
    }

    /** A próxima arrancada em linha reta define a frente. Chamar de novo com ela armada cancela. */
    fun armForward(now: Long) {
        if (action == Action.FORWARD_ARMED || action == Action.FORWARD_CAPTURING) {
            action = null
            return
        }
        capAcc = DoubleArray(3)
        capW = 0.0
        action = Action.FORWARD_ARMED
        actionAt = now
    }

    /** A fonte da velocidade mudou (rede CAN ↔ OBD): a reta da aceleração não mistura as duas. */
    fun onSpeedSourceChanged() {
        speeds.clear()
        dvdtG = null
    }

    /** Nova leitura de velocidade do carro (km/h, já com o fator aprendido), com a hora dela. */
    fun onSpeed(t: Long, kmh: Double) {
        speedKmh = kmh
        speeds.addLast(t to kmh)
        // Pelo menos 3 leituras cobrindo SPEED_WINDOW_MS: o ELM manda a velocidade mais ou menos 1 vez por segundo
        while (speeds.size > 3 && t - speeds.elementAt(1).first >= SPEED_WINDOW_MS) speeds.removeFirst()
        val span = t - speeds.first().first
        // Acima de 1,2 g não é carro de rua: salto de leitura (reconexão, valor perdido); ignora
        dvdtG = if (speeds.size >= 3 && span in 800..SPEED_MAX_SPAN_MS) (slope(speeds) / 3.6 / G).takeIf { abs(it) <= 1.2 } else null
        if (kmh < STOP_KMH) {
            if (stoppedAt == null) stoppedAt = t
            dirLatched = null
            launchAt = null
            dirVotes = 0
            direction = DIR_STOPPED
        } else if (direction == null || direction == DIR_STOPPED) {
            stoppedAt = null
            stopUpS = 0.0
            dropTurn()
            direction = DIR_FORWARD   // até a arrancada dizer o contrário
            launchAt = t
        } else {
            stoppedAt = null
            stopUpS = 0.0
            dropTurn()
            if (kmh > REVERSE_MAX_KMH) notReverse()   // de ré ninguém passa disso: a parada entre a ré e a primeira não chegou pelo OBD
        }
    }

    /**
     * Prova de que o carro vai para a frente (velocidade acima de [REVERSE_MAX_KMH], ou segunda marcha em diante pela
     * relação rotação/velocidade): solta uma ré decidida antes. Sem isso, se a leitura de 0 km/h do OBD (uma por segundo)
     * não pegasse a parada curta entre a ré e a primeira, o "R" ficaria até a próxima parada.
     */
    fun notReverse() {
        if (dirLatched == DIR_REVERSE || direction == DIR_REVERSE) {
            dirLatched = DIR_FORWARD
            direction = DIR_FORWARD
            dirVotes = 0
        }
    }

    /** Uma linha do sensor: aceleração (g), rotação (°/s) e o maior desvio da gravidade no intervalo (g). */
    fun update(now: Long, dtS: Double, aRaw: DoubleArray, gyroDps: DoubleArray, peakG: Double) {
        val dt = dtS.coerceIn(0.02, 1.0)
        val rawNorm = len(aRaw)
        if (rawNorm < 0.2) return
        // Escala pela norma parado: o chip do carro marca 0,986 g parado; sem isso, 1,4 % da gravidade vira rampa
        val a = aRaw.times(accelScale)
        val norm = len(a)
        val v = speedKmh
        val gyro = gyroDps.minus(gyroBias).minus(tempBiasDelta())
        val rot = len(gyro)
        trackStoppedTurn(now, v, gyro, dt)
        impactG = peakG
        // Aceleração estável entre duas leituras: ninguém mexendo no módulo
        val calm = prevA?.let { len(a.minus(it)) < CALM_G } ?: false
        prevA = a.copyOf()

        // Parado e quieto: aprende o "cima" e o desvio do giroscópio (ou percebe que o módulo mudou de posição).
        // Antes de conhecer o desvio, o giro cru pode passar de STILL_DPS mesmo parado: vale um limite maior.
        val stillDps = if (liveBiasS >= BIAS_READY_S) STILL_DPS else BIAS_MAX_DPS
        val still = v != null && v < STOP_KMH && rot < stillDps && abs(norm - 1) < 0.06 && calm
        if (still) {
            val au = a.times(1 / norm)
            if (upW >= UP_READY_S && dot(au, unit(upAcc)) < RESET_COS && action != Action.LEVEL_PENDING) {
                offS += dt
                if (offS >= RESET_S) reset()
            } else {
                offS = 0.0
            }
            pending.addLast(Triple(now, au.times(dt), gyroDps.copyOf()))
            pendingNorm.addLast(rawNorm)
            while (pending.isNotEmpty() && now - pending.first().first >= STILL_HOLD_MS) {
                val (_, w, gRaw) = pending.removeFirst()
                val n0 = pendingNorm.removeFirstOrNull() ?: rawNorm
                learnBias(gRaw, len(w))
                learnScale(n0, len(w))
                // Cada parada pesa no máximo UP_STOP_MAX_S: uma parada longa numa rampa não manda sozinha no "cima"
                if (!upLocked && stopUpS < UP_STOP_MAX_S) {
                    upAcc = upAcc.plus(w)
                    upW += len(w)
                    stopUpS += len(w)
                }
                if (action == Action.LEVEL_PENDING) {
                    levelAcc = levelAcc.plus(w)
                    levelS += len(w)
                }
            }
            if (upW > UP_MAX_S) { upAcc = upAcc.times(UP_MAX_S / upW); upW = UP_MAX_S }
        } else {
            pending.clear()
            pendingNorm.clear()
        }
        stepLevel(now, v)
        if (upW < UP_READY_S) return clearOutputs()
        val up = unit(upAcc)
        val horiz = a.minus(up.times(dot(a, up)))
        val yaw = dot(gyro, up)
        val ky = 1 - exp(-dt / YAW_TAU_S)
        smYaw = smYaw?.let { it + (yaw - it) * ky } ?: yaw
        // Giro só depois de medir o desvio do giroscópio: antes, uma reta poderia aparecer como curva
        val gyroOk = biasW >= BIAS_READY_S
        yawDps = smYaw.takeIf { gyroOk }
        yawNowDps = yaw.takeIf { gyroOk }

        // Aprende a frente (de ré não, que inverteria) pela variação da velocidade e também pelas curvas: numa curva, o
        // sensor sente para o lado a força v·ω, e a frente é perpendicular a ela (restrição não holonômica: o carro não
        // anda de lado). Juntas, dv·horiz + c·(horiz × cima) = (dv² + c²)·frente, sem vazar a curva para a frente.
        val dv = dvdtG
        if (!fwdLocked && direction != DIR_REVERSE && v != null && v > 10) {
            val c = if (gyroOk && v > CURVE_MIN_KMH && abs(yaw) > CURVE_MIN_DPS) (v / 3.6) * (yaw * PI / 180) / G else 0.0
            val dvT = if (dv != null && abs(dv) > 0.04 && (abs(yaw) < 6 || c != 0.0)) dv else 0.0
            // Conferência física: a força medida no plano tem de ter o tamanho da esperada (√(dv² + c²)); um salto de
            // leitura da velocidade (reconexão) daria um dv enorme sem nada no sensor, e viraria uma frente errada
            val expected = sqrt(dvT * dvT + c * c)
            val consistent = expected < CONSISTENT_MIN_G || len(horiz) / expected in CONSISTENT_RATIO_MIN..CONSISTENT_RATIO_MAX
            if ((dvT != 0.0 || c != 0.0) && consistent) {
                val add = horiz.times(dvT).plus(cross(horiz, up).times(c)).times(dt)
                val w = (dvT * dvT + c * c) * dt
                fwdAcc = fwdAcc.plus(add)
                fwdW += w
                if (fwdW > FWD_MAX) { fwdAcc = fwdAcc.times(FWD_MAX / fwdW); fwdW = FWD_MAX }
                addToBlock(add, w, up)
            }
        }
        stepForward(now, v, dv, horiz, yaw, dt)
        if (fwdW < FWD_READY) return clearOutputs()
        val f0 = fwdAcc.minus(up.times(dot(fwdAcc, up)))
        if (len(f0) < 1e-6) return clearOutputs()
        val fwd = unit(f0)
        val left = cross(up, fwd)

        val along = dot(a, fwd)
        val lat = dot(a, left)
        alongHist.addLast(now to along)
        while (alongHist.isNotEmpty() && now - alongHist.first().first > SPEED_MAX_SPAN_MS + 1000) alongHist.removeFirst()
        decideDirection(now, v, dv)
        // A velocidade do OBD não tem sinal: de ré, a aceleração e a curva vão ao contrário.
        // Na arrancada, até saber o sentido, a rampa e a inclinação lateral ficam como estavam parado.
        val moving = v != null && v >= STOP_KMH
        val known = !moving || dirLatched != null || (v ?: 0.0) > DIR_DECIDE_MAX_KMH
        val sgn = if (direction == DIR_REVERSE) -1.0 else 1.0
        // Filtro complementar: o giroscópio responde na hora e o acelerômetro corrige devagar, em SLOPE_TAU_S, o desvio
        // que o giroscópio acumula. Sem o desvio do giroscópio medido, só o acelerômetro, como antes.
        // O giro entra em 3D: a vertical de verdade, escrita nos eixos do carro (frente, esquerda e cima aprendidos), é
        // girada ao contrário do giro do carro (du/dt = -ω × u). Assim uma curva em torno da vertical não mexe na
        // inclinação, mesmo com o carro inclinado (pista com caimento); somar o giro eixo por eixo vazava a curva para a
        // inclinação (v0.9.86: 23 °/s de curva com 7° de caimento davam uns 11° de erro).
        val s0 = slopeSin
        val r0 = rollSin
        if (gyroOk && s0 != null && r0 != null) {
            val u = fwd.times(s0).plus(left.times(r0)).plus(up.times(sqrt((1 - s0 * s0 - r0 * r0).coerceAtLeast(0.0))))
            val w = gyro.times(PI / 180)
            val turned = unit(u.minus(cross(w, u).times(dt)))
            slopeSin = dot(turned, fwd).coerceIn(-0.5, 0.5)
            rollSin = dot(turned, left).coerceIn(-0.5, 0.5)
        }
        // Arrancando, freando ou em curva forte, a conta do acelerômetro erra (a velocidade do OBD chega atrasada e a força
        // da curva é estimada): com o giroscópio segurando a resposta, ele quase não corrige nesses momentos
        // O próprio acelerômetro também acusa, antes de a velocidade do OBD (uma por segundo, atrasada) mostrar: a força
        // na frente (ou de lado) mudou depressa em relação à média dos últimos segundos. Só a mudança rápida conta: uma
        // rampa, um caimento ou um erro da estimativa ficam parados e não seguram a correção
        val kf = 1 - exp(-dt / FELT_TAU_S)
        val aSlow = (alongSlow ?: along).also { alongSlow = it + (along - it) * kf }
        val lSlow = (latSlow ?: lat).also { latSlow = it + (lat - it) * kf }
        val felt = abs(along - aSlow) > BUSY_FELT_G || abs(lat - lSlow) > BUSY_FELT_G
        val busy = gyroOk && (abs(dv ?: 0.0) > BUSY_G || abs(yaw) > BUSY_DPS || felt)
        val k = 1 - exp(-dt / if (busy) SLOPE_BUSY_TAU_S else SLOPE_TAU_S)
        // Parado não há aceleração: o que sobra na frente é a rampa. Andando, desconta a aceleração do OBD.
        val sinNow = when {
            !moving && v != null -> along
            known && dv != null -> along - sgn * dv
            else -> null
        }
        if (sinNow != null) {
            val x = sinNow.coerceIn(-0.5, 0.5)
            slopeSin = slopeSin?.let { it + (x - it) * k } ?: x
        }
        // De lado, parado é só a inclinação; andando, desconta a força da curva (velocidade × giro)
        val rollNow = when {
            !moving && v != null -> lat
            known && v != null -> lat - sgn * (v / 3.6) * (yaw * PI / 180) / G
            else -> null
        }
        if (rollNow != null) {
            val x = rollNow.coerceIn(-0.5, 0.5)
            rollSin = rollSin?.let { it + (x - it) * k } ?: x
        }
        val s = slopeSin?.let { trimmed(it, pitchTrimDeg) }
        slopePct = s?.let { tan(asin(it)) * 100 }
        pitchDeg = s?.let { Math.toDegrees(asin(it)) }
        val r = rollSin?.let { trimmed(it, rollTrimDeg) }
        // rollSin > 0: o lado esquerdo do carro aponta para cima, ou seja, o direito está mais baixo
        rollDeg = r?.let { Math.toDegrees(asin(it)) }

        val kg = 1 - exp(-dt / G_TAU_S)
        val acc = along - (s ?: 0.0)
        smAccel = smAccel?.let { it + (acc - it) * kg } ?: acc
        val latK = lat - (r ?: 0.0)
        smLat = smLat?.let { it + (latK - it) * kg } ?: latK
        accelG = smAccel
        lateralG = smLat

        pitchDeg?.let { maxPitchDeg = maxOf(maxPitchDeg, abs(it)) }
        rollDeg?.let { maxRollDeg = maxOf(maxRollDeg, abs(it)) }
        if (v != null && v > 5) {
            maxAccelG = maxOf(maxAccelG, smAccel ?: 0.0)
            maxBrakeG = maxOf(maxBrakeG, -(smAccel ?: 0.0))
            maxLateralG = maxOf(maxLateralG, abs(smLat ?: 0.0))
            if (peakG >= BUMP_G && now - lastBumpAt >= BUMP_GAP_MS) {
                bumps++
                lastBumpAt = now
            }
        }
    }

    /**
     * Ré: na arrancada (velocidade do OBD subindo), o sensor acusa aceleração para trás. Para a frente, para a frente.
     * Só no começo da arrancada (até [DIR_DECIDE_MAX_KMH] e [DIR_DECIDE_MS]) e com [DIR_VOTES] leituras seguidas
     * concordando; passado isso sem decidir, é para a frente. Decidido, vale até parar.
     */
    private fun decideDirection(now: Long, v: Double?, dv: Double?) {
        if (v == null || v < STOP_KMH) return
        dirLatched?.let { direction = it; return }
        val since = launchAt
        if (v > DIR_DECIDE_MAX_KMH || (since != null && now - since > DIR_DECIDE_MS)) {
            dirLatched = DIR_FORWARD
            direction = DIR_FORWARD
            return
        }
        if (dv == null || dv < DIR_MIN_G) return
        // O dv é a média das leituras de velocidade (uns 2 s para trás): compara com a média do sensor no mesmo
        // intervalo, descontada a rampa de quando estava parado
        val from = speeds.first().first
        val to = speeds.last().first
        val inWindow = alongHist.filter { it.first in from..to }
        if (inWindow.size < 3) return
        val acc = inWindow.sumOf { it.second } / inWindow.size - (slopeSin ?: 0.0)
        val vote = when {
            acc < -DIR_MIN_G -> -1
            acc > DIR_MIN_G -> 1
            else -> 0
        }
        dirVotes = if (vote == 0) 0 else if (dirVotes * vote > 0) dirVotes + vote else vote
        when {
            dirVotes <= -DIR_VOTES -> { dirLatched = DIR_REVERSE; direction = DIR_REVERSE }
            dirVotes >= DIR_VOTES -> { dirLatched = DIR_FORWARD; direction = DIR_FORWARD }
        }
    }

    private fun stepLevel(now: Long, v: Double?) {
        if (action != Action.LEVEL_PENDING) return
        if ((v != null && v >= STOP_KMH) || now - levelSince > LEVEL_TIMEOUT_MS) {
            action = Action.LEVEL_FAILED
            actionAt = now
            return
        }
        if (levelS < LEVEL_S) return
        upAcc = unit(levelAcc).times(UP_MAX_S)
        upW = UP_MAX_S
        upLocked = true
        slopeSin = null
        rollSin = null
        offS = 0.0
        action = Action.LEVEL_DONE
        actionAt = now
        manualChanges++
    }

    private fun stepForward(now: Long, v: Double?, dv: Double?, horiz: DoubleArray, yaw: Double, dt: Double) {
        if (action != Action.FORWARD_ARMED && action != Action.FORWARD_CAPTURING) return
        if (v == null) return
        if (v < FWD_CAL_FROM_KMH) {
            // Parado ou quase: espera a arrancada (uma tentativa que não chegou a 20 km/h recomeça)
            if (action == Action.FORWARD_CAPTURING) action = Action.FORWARD_ARMED
            capAcc = DoubleArray(3)
            capW = 0.0
            return
        }
        if (v <= FWD_CAL_TO_KMH) {
            if (abs(yaw) >= 6 || (dv != null && dv < 0)) {
                // Curva ou freada no meio: não serve; tenta na próxima arrancada
                capAcc = DoubleArray(3)
                capW = -1.0
                action = Action.FORWARD_ARMED
                return
            }
            if (capW < 0) return
            action = Action.FORWARD_CAPTURING
            if (dv != null && dv > 0.02) {
                capAcc = capAcc.plus(horiz.times(dv * dt))
                capW += dv * dv * dt
            }
            return
        }
        // Passou de 20 km/h: fecha a tentativa
        if (action == Action.FORWARD_CAPTURING && capW >= FWD_CAL_MIN && len(capAcc) > 1e-9) {
            fwdAcc = unit(capAcc).times(FWD_MAX)
            fwdW = FWD_MAX
            fwdLocked = true
            dirLatched = DIR_FORWARD
            direction = DIR_FORWARD
            action = Action.FORWARD_DONE
            actionAt = now
            manualChanges++
        } else if (action == Action.FORWARD_CAPTURING) {
            action = Action.FORWARD_ARMED
        }
        capAcc = DoubleArray(3)
        capW = 0.0
    }

    private fun clearOutputs() {
        accelG = null
        lateralG = null
        slopePct = null
        pitchDeg = null
        rollDeg = null
    }

    /** Seno da inclinação com o ajuste fino somado ao ângulo. */
    private fun trimmed(sinA: Double, trimDeg: Double): Double {
        val x = sinA.coerceIn(-0.45, 0.45)
        if (trimDeg == 0.0) return x
        return sin(asin(x) + Math.toRadians(trimDeg)).coerceIn(-0.45, 0.45)
    }

    /**
     * Esquece o nível e a frente (Ajustes → Calibração, ao trocar o módulo de lugar): volta a aprender do
     * zero. O desvio do giroscópio fica, porque é do chip e não da posição.
     */
    fun forget() {
        reset()
        maxPitchDeg = 0.0
        maxRollDeg = 0.0
    }

    /** Média do giro cru parado: as primeiras paradas acertam rápido; depois, acompanha devagar a temperatura. */
    private fun learnBias(raw: DoubleArray, dt: Double) {
        biasW += dt
        liveBiasS += dt
        val k = dt / minOf(biasW, BIAS_TAU_S)
        for (i in 0..2) gyroBias[i] += (raw[i] - gyroBias[i]) * k
        // A mesma medida entra na faixa da temperatura de agora
        val tc = chipTempC ?: return
        biasTempAtStop = tc
        val key = Math.floorDiv(tc.toInt(), TEMP_BIN_C) * TEMP_BIN_C
        val (b, w) = biasBins[key] ?: (raw.copyOf() to 0.0)
        val nw = (w + dt).coerceAtMost(BIN_MAX_W)
        val kb = dt / nw
        biasBins[key] = DoubleArray(3) { b[it] + (raw[it] - b[it]) * kb } to nw
    }

    /** Temperatura da última medida parado do desvio. */
    private var biasTempAtStop: Double? = null

    /** Desvio do giroscópio pela tabela de temperatura: modelo(T agora) − modelo(T da última parada). */
    private fun tempBiasDelta(): DoubleArray {
        val t = chipTempC
        val t0 = biasTempAtStop
        val m = if (t == null || t0 == null || abs(t - t0) < 0.5) null else biasModel(t)?.let { b1 -> biasModel(t0)?.let { b0 -> b1.minus(b0) } }
        biasFromTemp = m != null
        return m ?: DoubleArray(3)
    }

    /** Desvio pela temperatura: reta entre as faixas conhecidas mais próximas (no máximo [TEMP_EXTRAP_C] além delas). */
    private fun biasModel(t: Double): DoubleArray? {
        val pts = biasBins.filter { it.value.second >= BIN_READY_S }.map { (k, v) -> (k + TEMP_BIN_C / 2.0) to v.first }.sortedBy { it.first }
        if (pts.size < 2) return null
        val tc = t.coerceIn(pts.first().first - TEMP_EXTRAP_C, pts.last().first + TEMP_EXTRAP_C)
        val i = pts.indexOfFirst { it.first >= tc }.let { if (it <= 0) 1 else it }.coerceAtMost(pts.size - 1)
        val (x0, b0) = pts[i - 1]
        val (x1, b1) = pts[i]
        val f = (tc - x0) / (x1 - x0)
        return DoubleArray(3) { b0[it] + (b1[it] - b0[it]) * f }
    }

    /** Escala do acelerômetro: 1/|a| parado, média lenta, presa numa faixa plausível. */
    private fun learnScale(norm: Double, dt: Double) {
        if (norm < 0.5) return
        scaleW += dt
        val k = dt / minOf(scaleW, SCALE_TAU_S)
        accelScale = (accelScale + (1 / norm - accelScale) * k).coerceIn(SCALE_MIN, SCALE_MAX)
    }

    /** Aspereza: desvio padrão do bloco por eixo (linha `# imu2`), levado à vertical aprendida; só andando. */
    fun onDetail(sdG: DoubleArray) {
        if (upW < UP_READY_S || (speedKmh ?: 0.0) < ROUGH_MIN_KMH) return
        val up = unit(upAcc)
        val vert = sqrt((0..2).sumOf { (sdG[it] * up[it]).let { x -> x * x } }) * accelScale
        roughnessG = roughnessG?.let { it + (vert - it) * ROUGH_K } ?: vert
    }

    // --- Módulo girado com o carro parado (ninguém vira o carro no lugar): a orientação acompanha o giro
    private var stoppedAt: Long? = null
    private var stopUpS = 0.0
    private var turnUp: DoubleArray? = null
    private var turnFwd: DoubleArray? = null
    private var turnDeg = 0.0
    private var turnQuietS = 0.0

    private fun dropTurn() {
        turnUp = null; turnFwd = null; turnDeg = 0.0; turnQuietS = 0.0
    }

    /**
     * Parado há [TURN_STOPPED_MS], um giro acima de [TURN_MIN_DPS] só pode ser o módulo mexido: o "cima" e a frente
     * giram junto (du/dt = −ω × u). Depois de [TURN_QUIET_S] quieto, se o total passou de [TURN_MIN_DEG], vale.
     * O carro saindo da parada no meio descarta.
     */
    private fun trackStoppedTurn(now: Long, v: Double?, gyro: DoubleArray, dt: Double) {
        val since = stoppedAt
        if (v == null || v >= STOP_KMH || since == null || now - since < TURN_STOPPED_MS || upW < UP_READY_S || biasW < BIAS_READY_S) {
            if (v == null || v >= STOP_KMH) dropTurn()
            return
        }
        val r = len(gyro)
        if (r > TURN_MIN_DPS) {
            if (turnUp == null) {
                turnUp = unit(upAcc)
                turnFwd = if (fwdW > 0) unit(fwdAcc) else null
            }
            val w = gyro.times(PI / 180 * dt)
            turnUp = turnUp?.let { unit(it.minus(cross(w, it))) }
            turnFwd = turnFwd?.let { unit(it.minus(cross(w, it))) }
            turnDeg += r * dt
            turnQuietS = 0.0
            return
        }
        if (turnUp == null) return
        turnQuietS += dt
        if (turnQuietS < TURN_QUIET_S) return
        if (turnDeg >= TURN_MIN_DEG) {
            upAcc = turnUp!!.times(upW)
            turnFwd?.let { f -> fwdAcc = f.times(fwdW) }
            slopeSin = null; rollSin = null; smAccel = null; smLat = null; alongSlow = null; latSlow = null; offS = 0.0
            blocks.clear()
            pending.clear()
            pendingNorm.clear()
            turnedCount++
        }
        dropTurn()
    }

    /** Vezes que a orientação acompanhou um giro do módulo parado (para os testes e o registro). */
    var turnedCount = 0; private set

    // --- Blocos da frente: a dispersão entre eles mostra um módulo mexido andando (como o calibrationd do openpilot)
    private val blocks = ArrayDeque<DoubleArray>()
    private var blockAcc = DoubleArray(3)
    private var blockW = 0.0
    private var recalibrating = false

    private fun addToBlock(add: DoubleArray, w: Double, up: DoubleArray) {
        blockAcc = blockAcc.plus(add)
        blockW += w
        if (blockW < BLOCK_W) return
        val h = blockAcc.minus(up.times(dot(blockAcc, up)))
        blockAcc = DoubleArray(3)
        blockW = 0.0
        if (len(h) < 1e-9) return
        blocks.addLast(unit(h))
        while (blocks.size > BLOCKS_KEPT) blocks.removeFirst()
        checkBlocks(up)
    }

    /**
     * Os últimos [RECAL_BLOCKS] blocos concordam entre si e discordam da frente aprendida por mais de [RECAL_DEG]: a frente
     * recomeça deles (o resto da memória era de outra posição). Dois blocos fora já mostram "recalibrando".
     */
    private fun checkBlocks(up: DoubleArray) {
        if (fwdLocked || fwdW < FWD_READY || blocks.size < 2) { recalibrating = false; return }
        val f0 = fwdAcc.minus(up.times(dot(fwdAcc, up)))
        if (len(f0) < 1e-9) return
        val cur = unit(f0)
        val cosR = kotlin.math.cos(Math.toRadians(RECAL_DEG))
        val lastTwoOff = blocks.takeLast(2).all { dot(it, cur) < cosR }
        if (blocks.size >= RECAL_BLOCKS) {
            val recent = blocks.takeLast(RECAL_BLOCKS)
            val mean = unit(recent.fold(DoubleArray(3)) { acc, b -> acc.plus(b) })
            val cosA = kotlin.math.cos(Math.toRadians(BLOCK_AGREE_DEG))
            if (dot(mean, cur) < cosR && recent.all { dot(it, mean) > cosA }) {
                fwdW = BLOCK_W * RECAL_BLOCKS
                fwdAcc = mean.times(fwdW)
                blocks.clear()
                slopeSin = null; rollSin = null
                recalibrating = false
                recalibrations++
                return
            }
        }
        recalibrating = lastTwoOff
    }

    /** Vezes que a frente recomeçou pelos blocos (módulo mexido andando). */
    var recalibrations = 0; private set

    private fun reset() {
        upAcc = DoubleArray(3); upW = 0.0
        fwdAcc = DoubleArray(3); fwdW = 0.0
        upLocked = false; fwdLocked = false
        slopeSin = null; rollSin = null; smAccel = null; smLat = null; smYaw = null; alongSlow = null; latSlow = null; offS = 0.0
        yawDps = null; yawNowDps = null
        dirLatched = null
        launchAt = null
        dirVotes = 0
        alongHist.clear()
        pending.clear()
        pendingNorm.clear()
        blocks.clear()
        blockAcc = DoubleArray(3); blockW = 0.0
        recalibrating = false
        dropTurn()
        clearOutputs()
    }

    companion object {
        const val G = 9.80665
        const val UP_READY_S = 3.0
        const val UP_MAX_S = 600.0
        const val FWD_READY = 0.15      // soma de (dv/dt em g)² × s: umas duas arrancadas e uma frenagem
        const val FWD_MAX = 30.0
        const val STILL_DPS = 3.0
        /** Desvio do giroscópio: limite antes de medir, tempo parado até valer e quão devagar acompanha. */
        const val BIAS_MAX_DPS = 12.0
        const val BIAS_READY_S = 2.0
        const val BIAS_TAU_S = 30.0
        /** Diferença máxima da aceleração entre duas leituras (g) para contar como parado e quieto. */
        const val CALM_G = 0.05
        const val STILL_HOLD_MS = 1000L
        const val RESET_COS = 0.94      // cerca de 20° fora do "cima" aprendido
        const val RESET_S = 10.0
        const val SLOPE_TAU_S = 2.5
        /**
         * Com o giroscópio, arrancando, freando ou em curva forte: o acelerômetro quase não corrige (20 s em vez de 2,5 s),
         * porque a conta dele erra nesses poucos segundos e o giroscópio segura sozinho (o desvio dele é lento).
         */
        const val SLOPE_BUSY_TAU_S = 20.0
        const val BUSY_G = 0.05
        /** Mudança rápida da força (g) que conta como arrancada, frenagem ou curva. */
        const val BUSY_FELT_G = 0.08
        const val FELT_TAU_S = 3.0
        const val BUSY_DPS = 5.0
        const val G_TAU_S = 0.4
        const val YAW_TAU_S = 0.4
        const val BUMP_G = 0.4          // desvio da gravidade que conta como buraco ou impacto
        const val BUMP_GAP_MS = 1000L
        /** Peso máximo de uma parada no "cima" (s). */
        const val UP_STOP_MAX_S = 20.0
        /** Escala do acelerômetro: faixa aceita e quão devagar acompanha (s parado). */
        const val SCALE_MIN = 0.95
        const val SCALE_MAX = 1.05
        const val SCALE_TAU_S = 120.0
        /** Desvio por temperatura: largura da faixa (°C), peso mínimo para valer e máximo guardado (s), extrapolação. */
        const val TEMP_BIN_C = 5
        const val BIN_READY_S = 10.0
        const val BIN_MAX_W = 600.0
        const val TEMP_EXTRAP_C = 10.0
        /** Frente pelas curvas: só com giro acima do ruído do desvio e velocidade de verdade. */
        const val CURVE_MIN_DPS = 4.0
        /** Força no plano ÷ esperada aceita para aprender a frente (só acima de [CONSISTENT_MIN_G]: abaixo, a rampa pesa). */
        const val CONSISTENT_MIN_G = 0.08
        const val CONSISTENT_RATIO_MIN = 0.4
        const val CONSISTENT_RATIO_MAX = 2.5
        const val CURVE_MIN_KMH = 15.0
        /** Blocos da frente: peso de cada um (uma arrancada forte), quantos guardar e o critério de recomeçar. */
        const val BLOCK_W = 0.05
        const val BLOCKS_KEPT = 10
        const val RECAL_BLOCKS = 3
        const val RECAL_DEG = 12.0
        const val BLOCK_AGREE_DEG = 8.0
        /** Giro do módulo parado: tempo parado antes, giro mínimo, total mínimo e tempo quieto para valer. */
        const val TURN_STOPPED_MS = 3000L
        const val TURN_MIN_DPS = 2.0
        const val TURN_MIN_DEG = 3.0
        const val TURN_QUIET_S = 2.0
        /** Aspereza: velocidade mínima e o ganho da média (blocos de 200 ms; uns 10 s). */
        const val ROUGH_MIN_KMH = 10.0
        const val ROUGH_K = 0.02
        /** Velocidade do OBD: a aceleração sai da reta das leituras que cobrem esta janela (no mínimo 3)... */
        const val SPEED_WINDOW_MS = 1500L
        /** ...desde que não passem disto (leitura atrasada ou perdida). */
        const val SPEED_MAX_SPAN_MS = 4000L
        const val STOP_KMH = 0.5

        const val DIR_STOPPED = 0
        const val DIR_FORWARD = 1
        const val DIR_REVERSE = 2
        /** Aceleração mínima (g) para decidir o sentido na arrancada, até que velocidade e por quanto tempo ainda decide. */
        const val DIR_MIN_G = 0.03
        /** Acima disso não é manobra de ré. */
        const val REVERSE_MAX_KMH = 15.0
        const val DIR_DECIDE_MAX_KMH = 10.0
        const val DIR_DECIDE_MS = 6000L
        /** Leituras seguidas do sensor (5 por segundo) que precisam concordar. */
        const val DIR_VOTES = 2

        const val LEVEL_S = 3.0
        const val LEVEL_TIMEOUT_MS = 20_000L
        const val FWD_CAL_FROM_KMH = 5.0
        const val FWD_CAL_TO_KMH = 20.0
        /** Peso mínimo da arrancada: cerca de 0,05 g por 2 s. */
        const val FWD_CAL_MIN = 0.004
        const val ACTION_SHOW_MS = 6000L

        /** Eixo do módulo mais perto do vetor ("+X", "−Y"...) e quantos graus o vetor fica fora dele. */
        fun nearestAxis(v: DoubleArray): Pair<String, Double> {
            val l = len(v)
            val i = (0..2).maxBy { abs(v[it]) }
            val name = (if (v[i] >= 0) "+" else "−") + "XYZ"[i]
            val off = if (l < 1e-12) 0.0 else Math.toDegrees(acos((abs(v[i]) / l).coerceAtMost(1.0)))
            return name to off
        }

        private fun dot(a: DoubleArray, b: DoubleArray) = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
        private fun len(a: DoubleArray) = sqrt(dot(a, a))
        private fun unit(a: DoubleArray): DoubleArray { val l = len(a); return if (l < 1e-12) a.copyOf() else a.times(1 / l) }
        private fun cross(a: DoubleArray, b: DoubleArray) =
            doubleArrayOf(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
        private fun DoubleArray.times(k: Double) = DoubleArray(3) { this[it] * k }
        private fun DoubleArray.plus(b: DoubleArray) = DoubleArray(3) { this[it] + b[it] }
        private fun DoubleArray.minus(b: DoubleArray) = DoubleArray(3) { this[it] - b[it] }

        /** Inclinação da reta (mínimos quadrados) de velocidade por tempo, em km/h por segundo. */
        private fun slope(pts: Collection<Pair<Long, Double>>): Double {
            val t0 = pts.first().first
            val n = pts.size
            val mx = pts.sumOf { (it.first - t0) / 1000.0 } / n
            val my = pts.sumOf { it.second } / n
            var sxy = 0.0
            var sxx = 0.0
            for ((t, y) in pts) {
                val x = (t - t0) / 1000.0 - mx
                sxy += x * (y - my)
                sxx += x * x
            }
            return if (sxx < 1e-9) 0.0 else sxy / sxx
        }
    }
}
