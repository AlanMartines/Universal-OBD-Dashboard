package com.universal.obddashboard.telemetry

import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Rumo do carro (0° = norte, 90° = leste), por ordem de preferência:
 * - **GPS:** andando acima de [GPS_MIN_KMH] com boa precisão, o rumo do GPS é o melhor que há.
 * - **Magnetômetro do ESP32** (QMC5883L/QMC5883P/HMC5883L, linha `# mag ...`): parado, devagar ou sem sinal.
 * - **Bússola do celular** ([onPhone]): com o magnetômetro do ESP32 também lendo e os dois concordando (até
 *   [FUSE_MAX_DIFF_DEG]), o rumo é a média ponderada das duas ([SOURCE_BOTH]); discordando, vale a do ESP32, que é
 *   calibrada direção por direção. Sozinha, assume quando o ESP32 não tem magnetômetro. O celular fica no suporte em
 *   qualquer ângulo, então a diferença entre o rumo dele e o do carro é aprendida andando em reta com o GPS. Se o
 *   celular for girado (troca de eixo, discordância com o GPS ou o rumo dele muda com o carro parado), reaprende.
 * - Parado, sem nenhuma bússola: o último rumo do GPS por [GPS_HOLD_MS] (o carro parado não vira).
 *
 * Dentro do carro o campo magnético é torto (lata, motor, fiação), e o norte magnético não é o geográfico.
 * Por isso a bússola se calibra sozinha pelo GPS, sem pedir nada e sem depender de como o módulo foi preso:
 * 1. andando em linha reta, guarda a leitura do magnetômetro em cada faixa de 10° do rumo do GPS. Cada rumo do GPS
 *    entra com peso 1/σ² ([bearingSigmaDeg]: a precisão do rumo que o Android informa ou, sem ela, 2 + 60/v), e é
 *    comparado com o campo de [GPS_LAG_S] antes (o rumo do GPS sai de duas posições, vale para o meio delas);
 * 2. **modelo linear** ([METHOD_LINEAR]): o campo lido é m = A·[cos ψ, sin ψ] + c (ψ = rumo verdadeiro, A 3×2, c o
 *    "ferro" do carro), por mínimos quadrados ponderados nas faixas. Junta ferro duro, ferro mole pequeno, posição do
 *    módulo e declinação, e já serve com poucas faixas espalhadas (uma ida e volta), desde que bem condicionado
 *    ([LINEAR_MAX_COND], [LINEAR_MIN_AXIS_RATIO], [LINEAR_MAX_RMS_DEG]);
 * 3. **círculo com tabela** ([METHOD_CIRCLE], o método de antes): o plano do campo sai das leituras (componentes
 *    principais), o centro do círculo é o ferro e uma tabela de desvio por faixa junta o resto. Precisa das quatro
 *    direções; vale quando o erro dele (deixando cada faixa de fora) é menor que o do modelo linear.
 * Se o módulo for mexido, a bússola passa a discordar do GPS e recomeça do zero.
 *
 * Sem GPS (a bússola vale sozinha), leituras perturbadas (caminhão, ponte, ímã) são descartadas: campo horizontal
 * fora de ±[GATE_RADIUS_FRAC] do raio aprendido ou mais de [GATE_OFF_PLANE_UT] fora do plano ([magDisturbed]).
 *
 * Esquecer a calibração ([reset], Ajustes → Calibração) começa uma nova, mas a anterior continua valendo até a nova
 * ficar pronta ([usingPrevious]); as duas são salvas juntas em [Calibration].
 *
 * Ajuste fino ([headingTrimDeg], Ajustes → Calibração): graus somados ao rumo das bússolas. O do GPS não
 * muda, porque é o de referência.
 *
 * Tempo real ([update] com o giro do carro): o GPS dá um rumo a cada 1 ou 2 s, e já atrasado (sai da diferença entre
 * duas posições). Com o giroscópio, o rumo mostrado gira na hora pelo que o carro virou, e a fonte escolhida acima só
 * corrige devagar ([FUSE_GPS_TAU_S], [FUSE_MAG_TAU_S]) o desvio que o giroscópio acumula. O rumo do GPS é adiantado
 * pelo giro desde a leitura dele ([GPS_LAG_S] a mais). Sem giroscópio, vale a fonte direto, como antes.
 */
class Compass(calibration: Calibration? = null) {

    /**
     * Leitura média do magnetômetro (eixos do módulo) e rumo médio do GPS, por faixa de [BIN_DEG]. [n] conta os
     * rumos do GPS que entraram; [w] é o peso somado deles (1 = um rumo com σ de [SIGMA_REF_DEG]), até [BIN_MAX_W].
     */
    class Bin(val mag: DoubleArray, val sin: Double, val cos: Double, val n: Int, val w: Double = minOf(n.toDouble(), BIN_MAX_W))

    /** Faixas da calibração atual e, enquanto ela não fica pronta, as da anterior ([previous]). */
    data class Calibration(val bins: List<Bin?>, val previous: List<Bin?>? = null) {
        /** Formato: 36 faixas separadas por `|`, cada uma "mx,my,mz,sin,cos,n,w"; a anterior vem depois de `#`. */
        fun encode(): String = encodeBins(bins) + (previous?.let { "#" + encodeBins(it) } ?: "")

        /** Quanto da volta já foi visto (0 a 100%) e se a bússola já dá rumo, para mostrar em Ajustes. */
        val progressPct: Int get() = Compass(this).progressPct
        val ready: Boolean get() = Compass(this).ready

        companion object {
            /** Lê também o formato antigo (sem o peso e sem a anterior). */
            fun decode(text: String?): Calibration? = runCatching {
                val halves = text!!.split("#")
                require(halves.size <= 2)
                Calibration(decodeBins(halves[0]), halves.getOrNull(1)?.let { decodeBins(it) })
            }.getOrNull()

            private fun encodeBins(bins: List<Bin?>) = bins.joinToString("|") { b ->
                if (b == null) "" else (b.mag.toList() + listOf(b.sin, b.cos, b.n.toDouble(), b.w))
                    .joinToString(",") { "%.4f".format(java.util.Locale.ROOT, it) }
            }

            private fun decodeBins(text: String): List<Bin?> {
                val parts = text.split("|")
                require(parts.size == BINS)
                return parts.map { p ->
                    if (p.isBlank()) null else p.split(",").map { it.toDouble() }.let { v ->
                        require(v.size == 6 || v.size == 7)
                        val n = v[5].toInt()
                        Bin(doubleArrayOf(v[0], v[1], v[2]), v[3], v[4], n, v.getOrNull(6) ?: minOf(n.toDouble(), BIN_MAX_W))
                    }
                }
            }
        }
    }

    private val bins = arrayOfNulls<Bin>(BINS)
    private var previousBins: Array<Bin?>? = null
    /** Muda quando a tabela muda: hora de salvar. */
    var changes = 0; private set

    init {
        calibration?.bins?.forEachIndexed { i, b -> if (i < BINS) bins[i] = b }
        previousBins = calibration?.previous?.let { p -> Array(BINS) { p.getOrNull(it) } }
    }

    val calibration: Calibration get() { fits(); return Calibration(bins.toList(), previousBins?.toList()) }

    /** Rumo (°) e de onde veio: [SOURCE_GPS], [SOURCE_MAG], [SOURCE_PHONE] ou [SOURCE_BOTH]; null sem nenhum. */
    var headingDeg: Double? = null; private set
    var source: String? = null; private set

    /**
     * Quanto da volta a bússola já viu (0 a 100%); não precisa chegar a 100, basta [ready] (o modelo linear fica
     * pronto com uma ida e volta). Antes de pronta, fica em no máximo 99.
     */
    val progressPct: Int get() {
        val pct = bins.count { it != null && it.n >= BIN_MIN_N } * 100 / BINS
        return if (ready) pct else minOf(pct, 99)
    }
    /** A calibração atual já dá rumo (a anterior, se ainda valer, não conta: ver [usingPrevious]). */
    val ready: Boolean get() = fits().chosen != null
    /** Método da calibração atual: [METHOD_LINEAR], [METHOD_CIRCLE] ou null se ainda não está pronta. */
    val method: String? get() = fits().chosen?.method
    /** A atual ainda não está pronta e o rumo do magnetômetro vem da calibração anterior. */
    val usingPrevious: Boolean get() = fits().chosen == null && previousFit() != null
    /** A última leitura do magnetômetro foi descartada como perturbada (sem GPS; ver o cabeçalho da classe). */
    var magDisturbed = false; private set

    /**
     * Intensidade esperada do campo horizontal da Terra no lugar (µT), do modelo geomagnético do Android. Com ela, um
     * ajuste cujo raio fique fora de [EXPECTED_MIN_FRAC] a [EXPECTED_MAX_FRAC] vezes esse valor é recusado.
     */
    var expectedHorizontalUt: Double? = null
        set(v) { if (v != field) { field = v; fitDirty = true; previousDirty = true } }

    private var gpsBearing: Double? = null
    private var gpsAt = 0L
    private var gpsGood = false
    private var gpsTurnDps: Double? = null
    private var magHeading: Double? = null
    private var magAt = 0L
    private var magHeadingAt = 0L
    private var cachedFits = Fits(null, null)
    private var fitDirty = true
    private var cachedPrevious: Model? = null
    private var previousDirty = true
    private var disagreeS = 0.0
    private var lastLearnAt: Long? = null

    /** Leituras recentes do magnetômetro, para casar com o rumo atrasado do GPS. */
    private class MagSample(val t: Long, val mag: DoubleArray, val yawDps: Double?)
    private val magBuffer = ArrayDeque<MagSample>()
    /** Rumo bom do GPS esperando a leitura do magnetômetro do instante em que ele vale. */
    private class PendingFix(val at: Long, val bearing: Double, val weight: Double, val gpsTurnDps: Double?)
    private val pending = ArrayDeque<PendingFix>()

    // Bússola do celular: rumo do eixo escolhido e a diferença aprendida para a frente do carro
    private var phoneAz: Double? = null
    private var phoneAt = 0L
    private var phoneReliable = false
    private var phoneAxis: Int? = null
    private var phoneOffset: Double? = null
    private var phoneLearnedS = 0.0
    private var phoneDisagreeS = 0.0
    private var phoneStopRef: Double? = null
    /** A bússola do celular já sabe onde é a frente do carro. */
    val phoneReady: Boolean get() = phoneOffset != null && phoneLearnedS >= PHONE_LEARN_S
    /** Ângulo do celular no suporte em relação à frente do carro (°), depois de aprendido. */
    val phoneMountDeg: Double? get() = phoneOffset?.takeIf { phoneReady }

    /** Ajuste fino em graus, somado ao rumo das bússolas (positivo gira para a direita, sentido horário). */
    var headingTrimDeg = 0.0

    /** Rumo verdadeiro de uma leitura, a razão entre o campo horizontal e o raio aprendido e o resto fora do plano. */
    private class Reading(val headingDeg: Double, val radiusRatio: Double, val offPlaneUt: Double)

    /** Uma calibração pronta: dá o rumo de uma leitura e diz o quanto erra (deixando cada faixa de fora). */
    private interface Model {
        val method: String
        val radius: Double
        /** Erro médio (°, ponderado) contra o rumo do GPS das faixas, usado para escolher entre os métodos. */
        val score: Double
        fun read(mag: DoubleArray): Reading?
    }

    /** O ajuste escolhido e o modelo linear (mesmo se não escolhido), que dá a leitura esperada num rumo. */
    private class Fits(val chosen: Model?, val linear: LinearFit?)

    /** m = col0·cos ψ + col1·sin ψ + c. */
    private class LinearFit(
        val col0: DoubleArray, val col1: DoubleArray, val c: DoubleArray, val cond: Double,
    ) : Model {
        override val method = METHOD_LINEAR
        private val a00 = dot(col0, col0)
        private val a01 = dot(col0, col1)
        private val a11 = dot(col1, col1)
        private val det = a00 * a11 - a01 * a01
        override val radius = sqrt((a00 + a11) / 2)
        /** Razão entre o menor e o maior eixo da elipse (1 = círculo, sem ferro mole). */
        val axisRatio: Double = run {
            val half = (a00 + a11) / 2
            val d = sqrt(maxOf(0.0, half * half - det))
            if (half + d <= 0) 0.0 else sqrt(maxOf(0.0, half - d) / (half + d))
        }
        override var score = Double.MAX_VALUE

        fun expected(bearingDeg: Double): DoubleArray {
            val r = Math.toRadians(bearingDeg)
            return DoubleArray(3) { col0[it] * cos(r) + col1[it] * sin(r) + c[it] }
        }

        override fun read(mag: DoubleArray): Reading? {
            if (abs(det) < 1e-9) return null
            val d = minus(mag, c)
            val b0 = dot(col0, d)
            val b1 = dot(col1, d)
            // [cos ψ, sin ψ] mais próximo da leitura: (AᵀA)⁻¹·Aᵀ·(m − c)
            val u0 = (a11 * b0 - a01 * b1) / det
            val u1 = (a00 * b1 - a01 * b0) / det
            val len = sqrt(u0 * u0 + u1 * u1)
            if (len < 1e-6) return null
            val rest = DoubleArray(3) { d[it] - col0[it] * u0 - col1[it] * u1 }
            return Reading(norm(Math.toDegrees(atan2(u1, u0))), len, sqrt(dot(rest, rest)))
        }
    }

    /** Plano do campo no módulo (base u1, u2, normal), centro do círculo nele e desvio por faixa. */
    private class CircleFit(
        val u1: DoubleArray, val u2: DoubleArray, val cx: Double, val cy: Double, override val radius: Double,
        val normal: DoubleArray, val normalMean: Double, val dev: DoubleArray, val ok: BooleanArray,
    ) : Model {
        override val method = METHOD_CIRCLE
        override var score = Double.MAX_VALUE

        fun raw(mag: DoubleArray): Double? {
            val hx = dot(mag, u1) - cx
            val hy = dot(mag, u2) - cy
            if (hx * hx + hy * hy < 1e-6) return null
            return norm(Math.toDegrees(atan2(hy, hx)))
        }

        override fun read(mag: DoubleArray): Reading? {
            val raw = raw(mag) ?: return null
            val hx = dot(mag, u1) - cx
            val hy = dot(mag, u2) - cy
            return Reading(norm(raw + deviation(raw)), sqrt(hx * hx + hy * hy) / radius, abs(dot(mag, normal) - normalMean))
        }

        /** Desvio para um rumo cru da bússola. A tabela é por rumo verdadeiro: uma segunda passada acerta a faixa. */
        fun deviation(raw: Double): Double {
            val d = devAt(raw)
            return devAt(raw + d)
        }

        /** Desvio num rumo, interpolado entre os centros das faixas vizinhas que têm leitura. */
        private fun devAt(bearing: Double): Double {
            val pos = norm(bearing) / BIN_DEG - 0.5
            var lo = floor(pos).toInt()
            var steps = 0
            while (!ok[Math.floorMod(lo, BINS)] && steps++ < BINS) lo--
            var hi = floor(pos).toInt() + 1
            steps = 0
            while (!ok[Math.floorMod(hi, BINS)] && steps++ < BINS) hi++
            val a = dev[Math.floorMod(lo, BINS)]
            val b = dev[Math.floorMod(hi, BINS)]
            val w = if (hi == lo) 0.0 else ((pos - lo) / (hi - lo)).coerceIn(0.0, 1.0)
            return a + wrap(b - a) * w
        }
    }

    /**
     * Esquece a calibração (Ajustes → Calibração): começa uma nova, mas a anterior (se estava pronta) continua dando o
     * rumo até a nova ficar pronta. Esquecer de novo antes disso mantém a mesma anterior.
     */
    fun reset() = startOver(keepPrevious = true)

    /** Recomeça do zero. Sem [keepPrevious] (o módulo foi mexido), a anterior também é descartada: já não vale. */
    private fun startOver(keepPrevious: Boolean) {
        previousBins = when {
            !keepPrevious -> null
            fits().chosen != null -> bins.copyOf()
            else -> previousBins
        }
        previousDirty = true
        bins.fill(null)
        cachedFits = Fits(null, null)
        fitDirty = true
        magHeading = null
        disagreeS = 0.0
        lastLearnAt = null
        changes++
    }

    /**
     * Nova posição do GPS. [bearingAccuracyDeg] é a precisão do rumo que o Android informa (1 desvio-padrão, °), se
     * houver; sem ela, a precisão sai da velocidade ([bearingSigmaDeg]).
     */
    fun onGps(t: Long, bearing: Float?, speedKmh: Double?, accuracyM: Float, bearingAccuracyDeg: Float? = null) {
        val good = bearing != null && speedKmh != null && speedKmh >= GPS_MIN_KMH && accuracyM <= GPS_MAX_ACCURACY_M
        if (good) {
            val b = norm(bearing!!.toDouble())
            val prev = gpsBearing
            // Curva pelo próprio GPS, para quem não tem giroscópio
            gpsTurnDps = if (prev != null && gpsGood && t > gpsAt && t - gpsAt <= GPS_FRESH_MS) abs(wrap(b - prev)) * 1000.0 / (t - gpsAt) else null
            gpsBearing = b
            gpsAt = t
            val sigma = bearingSigmaDeg(bearingAccuracyDeg, speedKmh!!)
            pending.addLast(PendingFix(t - GPS_LAG_MS, b, (SIGMA_REF_DEG / sigma).let { it * it }, gpsTurnDps))
            while (pending.size > PENDING_MAX) pending.removeFirst()
            drainPending()
        } else if (speedKmh != null && speedKmh >= GPS_MIN_KMH) {
            // Andando sem rumo bom: o último deixa de valer
            gpsBearing = null
            gpsTurnDps = null
        }
        gpsGood = good
    }

    /** Uma leitura do magnetômetro (µT, eixos do módulo) e o giro do carro (°/s, do giroscópio), se houver. */
    fun onMag(t: Long, mag: DoubleArray, yawDps: Double?) {
        val gpsFresh = gpsGood && t - gpsAt <= GPS_FRESH_MS
        val dt = if (magAt == 0L) 1.0 else ((t - magAt) / 1000.0).coerceIn(0.0, 2.0)
        magAt = t
        magBuffer.addLast(MagSample(t, mag.copyOf(), yawDps))
        while (magBuffer.size > 1 && magBuffer.first().t < t - MAG_BUFFER_MS) magBuffer.removeFirst()
        drainPending()

        val f = activeModel() ?: run { magHeading = null; magDisturbed = false; return }
        val r = f.read(mag) ?: return
        // Sem GPS a bússola vale sozinha: leitura perturbada não mexe no rumo
        magDisturbed = !gpsFresh &&
            (abs(r.radiusRatio - 1) > GATE_RADIUS_FRAC || r.offPlaneUt > GATE_OFF_PLANE_UT)
        if (magDisturbed) return
        val k = 1 - exp(-dt / MAG_TAU_S)
        magHeading = magHeading?.let { norm(it + wrap(r.headingDeg - it) * k) } ?: r.headingDeg
        magHeadingAt = t
    }

    /**
     * Aprende com os rumos do GPS que já têm leitura do magnetômetro no instante em que valem ([GPS_LAG_S] antes de
     * chegarem), interpolada entre as duas leituras vizinhas.
     */
    private fun drainPending() {
        while (pending.isNotEmpty()) {
            val p = pending.first()
            val newest = magBuffer.lastOrNull() ?: return
            if (newest.t < p.at) return   // ainda não chegou a leitura desse instante
            pending.removeFirst()
            val i = magBuffer.indexOfFirst { it.t >= p.at }
            val hi = magBuffer[i]
            val lo = if (hi.t == p.at || i == 0) hi else magBuffer[i - 1]
            if (lo.t > p.at || hi.t - lo.t > MAG_GAP_MS) continue   // sem leitura perto desse instante
            val w = if (hi.t == lo.t) 0.0 else (p.at - lo.t).toDouble() / (hi.t - lo.t)
            val mag = DoubleArray(3) { lo.mag[it] + (hi.mag[it] - lo.mag[it]) * w }
            val yaw = if (lo.yawDps != null && hi.yawDps != null) maxOf(abs(lo.yawDps), abs(hi.yawDps)) else null
            val turn = yaw ?: p.gpsTurnDps
            // Só andando reto: o rumo do GPS atrasa nas curvas
            if (turn != null && turn < LEARN_MAX_DPS) checkAndLearn(p, mag)
        }
    }

    /**
     * Leitura longe da esperada no mesmo rumo: interferência passageira (caminhão, ponte) não entra na tabela; se
     * continuar por [DISAGREE_S], o módulo foi mexido e a bússola recomeça do zero.
     */
    private fun checkAndLearn(p: PendingFix, mag: DoubleArray) {
        val dt = lastLearnAt?.let { ((p.at - it) / 1000.0).coerceIn(0.0, 2.0) } ?: 1.0
        lastLearnAt = p.at
        val fits = fits()
        val chosen = fits.chosen
        val expected = fits.linear?.expected(p.bearing) ?: bins[binOf(p.bearing)]?.takeIf { it.n >= BIN_MIN_N }?.mag
        val off = chosen != null && expected != null &&
            sqrt((0..2).sumOf { (mag[it] - expected[it]).let { x -> x * x } }) > chosen.radius * DISAGREE_FRAC
        if (off) {
            disagreeS += dt
            if (disagreeS > DISAGREE_S) startOver(keepPrevious = false)
        } else {
            disagreeS = maxOf(0.0, disagreeS - dt)
            learn(p.bearing, mag, p.weight)
        }
    }

    /**
     * Uma leitura da bússola do celular: rumo (°) do eixo [axis] do aparelho, se o sistema confia nela, e o giro do
     * carro (°/s, do giroscópio do ESP32), se houver.
     */
    fun onPhone(t: Long, azimuthDeg: Double, axis: Int, reliable: Boolean, yawDps: Double?) {
        val dt = if (phoneAt == 0L) 0.2 else ((t - phoneAt) / 1000.0).coerceIn(0.0, 2.0)
        phoneAt = t
        phoneAz = norm(azimuthDeg)
        phoneReliable = reliable
        if (axis != phoneAxis) { resetPhone(); phoneAxis = axis }
        if (!reliable) return
        val gpsFresh = gpsGood && t - gpsAt <= GPS_FRESH_MS
        val turn = yawDps?.let { abs(it) } ?: gpsTurnDps
        if (!gpsFresh || turn == null || turn >= LEARN_MAX_DPS) return
        val delta = wrap(gpsBearing!! - phoneAz!!)
        val off = phoneOffset
        if (off != null && phoneReady && abs(wrap(delta - off)) > PHONE_DISAGREE_DEG) {
            // Discorda do GPS por muito tempo: o celular mudou de posição no suporte
            phoneDisagreeS += dt
            if (phoneDisagreeS > PHONE_DISAGREE_S) resetPhone()
            return
        }
        phoneDisagreeS = maxOf(0.0, phoneDisagreeS - dt)
        phoneOffset = if (off == null) delta else norm(off + wrap(delta - off) * (1 - exp(-dt / PHONE_TAU_S)))
        phoneLearnedS += dt
    }

    /** Reaprende onde o celular está no suporte (Ajustes → Calibração). */
    fun forgetPhone() = resetPhone()

    private fun resetPhone() {
        phoneOffset = null
        phoneLearnedS = 0.0
        phoneDisagreeS = 0.0
        phoneStopRef = null
    }

    private fun binOf(bearing: Double) = (bearing / BIN_DEG).toInt().coerceIn(0, BINS - 1)

    /**
     * Escolhe o rumo de agora: GPS bom; senão as bússolas (as duas juntas quando concordam, ou a que estiver lendo);
     * parado, o último do GPS por até [GPS_HOLD_MS].
     */
    fun update(now: Long, speedKmh: Double?, yawDps: Double? = null) {
        val gpsFresh = gpsGood && now - gpsAt <= GPS_FRESH_MS
        val mag = magHeading?.takeIf { now - magHeadingAt <= MAG_FRESH_MS }
        val stopped = (speedKmh ?: 0.0) < 1
        // Parado o carro não vira: se o rumo do celular muda, foi o celular que girou no suporte
        val az = phoneAz?.takeIf { now - phoneAt <= PHONE_FRESH_MS }
        if (stopped && az != null && phoneReady) {
            val ref = phoneStopRef ?: az.also { phoneStopRef = it }
            if (abs(wrap(az - ref)) > PHONE_MOVED_DEG) resetPhone()
        } else if (!stopped) {
            phoneStopRef = null
        }
        val phone = az?.takeIf { phoneReady && phoneReliable }?.let { norm(it + phoneOffset!!) }
        val stoppedHold = gpsBearing != null && now - gpsAt <= GPS_HOLD_MS && stopped
        when {
            gpsFresh -> { headingDeg = gpsBearing; source = SOURCE_GPS }
            mag != null && phone != null && abs(wrap(phone - mag)) <= FUSE_MAX_DIFF_DEG -> {
                headingDeg = norm(mag + wrap(phone - mag) * PHONE_WEIGHT + headingTrimDeg); source = SOURCE_BOTH
            }
            mag != null -> { headingDeg = norm(mag + headingTrimDeg); source = SOURCE_MAG }
            phone != null -> { headingDeg = norm(phone + headingTrimDeg); source = SOURCE_PHONE }
            stoppedHold -> { headingDeg = gpsBearing; source = SOURCE_GPS }
            else -> { headingDeg = null; source = null }
        }
        fuseGyro(now, yawDps)
    }

    private var fusedDeg: Double? = null
    private var fusedAt = 0L

    /** Gira o rumo pelo giroscópio e corrige devagar pela fonte escolhida (ver o cabeçalho da classe). */
    private fun fuseGyro(now: Long, yawDps: Double?) {
        val chosen = headingDeg
        val prev = fusedDeg
        if (chosen == null || yawDps == null) {
            fusedDeg = null
            return
        }
        val dt = if (prev == null) 0.0 else ((now - fusedAt) / 1000.0).coerceIn(0.0, 0.5)
        fusedAt = now
        // Positivo virando para a esquerda: o rumo (contado no sentido horário) diminui
        val target = if (source == SOURCE_GPS) norm(chosen - yawDps * (((now - gpsAt) / 1000.0).coerceAtMost(GPS_FRESH_MS / 1000.0) + GPS_LAG_S)) else chosen
        if (prev == null || abs(wrap(target - prev)) > FUSE_RESET_DEG) {
            fusedDeg = target
        } else {
            val spun = prev - yawDps * dt
            val tau = if (source == SOURCE_GPS) FUSE_GPS_TAU_S else FUSE_MAG_TAU_S
            fusedDeg = norm(spun + wrap(target - spun) * (1 - exp(-dt / tau)))
        }
        headingDeg = fusedDeg
    }

    private fun learn(bearing: Double, mag: DoubleArray, weight: Double) {
        val i = binOf(bearing)
        val r = Math.toRadians(bearing)
        val old = bins[i]
        bins[i] = if (old == null) {
            Bin(mag.copyOf(), sin(r), cos(r), 1, minOf(weight, BIN_MAX_W))
        } else {
            // Média ponderada (1/σ²) que esquece devagar: o peso guardado para em BIN_MAX_W, então, com o carro mudando
            // (som ligado, ventoinha), a tabela acompanha
            val k = weight / (old.w + weight)
            Bin(
                DoubleArray(3) { old.mag[it] + (mag[it] - old.mag[it]) * k },
                old.sin + (sin(r) - old.sin) * k, old.cos + (cos(r) - old.cos) * k,
                old.n + 1, minOf(old.w + weight, BIN_MAX_W),
            )
        }
        if (old == null || (old.n + 1) % 5 == 0) { fitDirty = true; changes++ }
    }

    private fun fits(): Fits {
        if (fitDirty) {
            cachedFits = computeFits(bins)
            fitDirty = false
            // A nova ficou pronta: a anterior sai
            if (cachedFits.chosen != null && previousBins != null) { previousBins = null; previousDirty = true; changes++ }
        }
        return cachedFits
    }

    private fun previousFit(): Model? {
        if (previousDirty) { cachedPrevious = previousBins?.let { computeFits(it).chosen }; previousDirty = false }
        return cachedPrevious
    }

    /** A calibração que dá o rumo agora: a atual, se pronta; senão a anterior. */
    private fun activeModel(): Model? = fits().chosen ?: previousFit()

    /**
     * Os dois ajustes pelas faixas com leituras suficientes; vale o de menor erro contra o GPS (o linear com a correção
     * pelos graus de liberdade, o do círculo deixando cada faixa de fora da tabela de desvio). O círculo só ganha se
     * errar pelo menos [CIRCLE_MIN_GAIN_DEG] a menos.
     */
    private fun computeFits(from: Array<Bin?>): Fits {
        val pts = from.mapIndexedNotNull { i, b -> b?.takeIf { it.n >= BIN_MIN_N && it.w > 0 }?.let { i to it } }
        val linear = computeLinear(pts)
        val circle = computeCircle(pts)
        val chosen = when {
            linear == null -> circle
            circle == null -> linear
            // Empate fica com o linear (menos parâmetros, não copia o erro do GPS de cada faixa)
            circle.score + CIRCLE_MIN_GAIN_DEG >= linear.score -> linear
            else -> circle
        }
        return Fits(chosen, linear)
    }

    /** Raio dentro do esperado pelo modelo geomagnético (quando informado). */
    private fun radiusOk(radius: Double): Boolean {
        val e = expectedHorizontalUt ?: return true
        return radius >= e * EXPECTED_MIN_FRAC && radius <= e * EXPECTED_MAX_FRAC
    }

    /**
     * Modelo linear m = A·[cos ψ, sin ψ] + c, por mínimos quadrados ponderados (peso de cada faixa = [Bin.w]), um
     * eixo do módulo por vez. Só vale bem condicionado: número de condição de Σw·x·xᵀ/Σw (x = [cos ψ, sin ψ, 1]) até
     * [LINEAR_MAX_COND] (rumos espalhados o bastante), elipse não achatada demais ([LINEAR_MIN_AXIS_RATIO]) e erro
     * contra o GPS das faixas até [LINEAR_MAX_RMS_DEG].
     */
    private fun computeLinear(pts: List<Pair<Int, Bin>>): LinearFit? {
        if (pts.size < LINEAR_MIN_BINS) return null
        val n = Array(3) { DoubleArray(3) }
        val rhs = Array(3) { DoubleArray(3) }
        var wSum = 0.0
        val psi = pts.map { (_, b) -> Math.toDegrees(atan2(b.sin, b.cos)) }
        pts.forEachIndexed { j, (_, b) ->
            // [cos ψ, sin ψ] médio da faixa (sem normalizar): a média do campo é exatamente A·(essa média) + c
            val x = doubleArrayOf(b.cos, b.sin, 1.0)
            for (row in 0..2) {
                for (col in 0..2) n[row][col] += b.w * x[row] * x[col]
                for (k in 0..2) rhs[k][row] += b.w * x[row] * b.mag[k]
            }
            wSum += b.w
        }
        val eig = eigenSym3(Array(3) { r -> DoubleArray(3) { c -> n[r][c] / wSum } })
        val cond = if (eig.min() <= 1e-12) Double.MAX_VALUE else eig.max() / eig.min()
        if (cond > LINEAR_MAX_COND) return null
        val p = Array(3) { k -> solve3(n, rhs[k]) ?: return null }
        val fit = LinearFit(DoubleArray(3) { p[it][0] }, DoubleArray(3) { p[it][1] }, DoubleArray(3) { p[it][2] }, cond)
        if (fit.axisRatio < LINEAR_MIN_AXIS_RATIO || !radiusOk(fit.radius)) return null
        var sq = 0.0
        pts.forEachIndexed { j, (_, b) ->
            val got = fit.read(b.mag) ?: return null
            sq += b.w * wrap(psi[j] - got.headingDeg).let { it * it }
        }
        val m = pts.size
        fit.score = sqrt(sq / wSum * m / (m - 3))
        return fit.takeIf { it.score <= LINEAR_MAX_RMS_DEG }
    }

    /**
     * Plano e círculo pelas faixas. Precisa das quatro direções: com só metade da volta, o centro sai errado.
     * O plano é o dos dois maiores eixos de espalhamento das leituras (o campo da Terra girando com o carro).
     */
    private fun computeCircle(pts: List<Pair<Int, Bin>>): CircleFit? {
        if (pts.size < MIN_BINS) return null
        val quads = IntArray(4)
        pts.forEach { (i, _) -> quads[(i * BIN_DEG / 90).toInt().coerceIn(0, 3)]++ }
        if (quads.any { it < MIN_PER_QUADRANT }) return null

        val mean = DoubleArray(3) { k -> pts.sumOf { it.second.mag[k] } / pts.size }
        val cov = Array(3) { DoubleArray(3) }
        for ((_, b) in pts) {
            val d = DoubleArray(3) { b.mag[it] - mean[it] }
            for (r in 0..2) for (c in 0..2) cov[r][c] += d[r] * d[c] / pts.size
        }
        val u1 = principal(cov) ?: return null
        // Segundo eixo: o maior espalhamento que sobra, perpendicular ao primeiro
        val l1 = quad(cov, u1)
        val defl = Array(3) { r -> DoubleArray(3) { c -> cov[r][c] - l1 * u1[r] * u1[c] } }
        var u2 = principal(defl)?.let { v -> unit(minus(v, times(u1, dot(v, u1)))) } ?: return null
        if (quad(cov, u2) < 1.0) return null   // quase sem giro: não é um círculo

        fun solve(u2: DoubleArray): Pair<DoubleArray, Double>? {
            // Círculo x² + y² + D·x + E·y + F = 0 (mínimos quadrados, Kåsa)
            val m = Array(3) { DoubleArray(3) }
            val v = DoubleArray(3)
            for ((_, b) in pts) {
                val x = dot(b.mag, u1)
                val y = dot(b.mag, u2)
                val row = doubleArrayOf(x, y, 1.0)
                val rhs = -(x * x + y * y)
                for (r in 0..2) { for (c in 0..2) m[r][c] += row[r] * row[c]; v[r] += row[r] * rhs }
            }
            val sol = solve3(m, v) ?: return null
            return doubleArrayOf(-sol[0] / 2, -sol[1] / 2) to sol[2]
        }
        var (c, f) = solve(u2) ?: return null
        val r2 = c[0] * c[0] + c[1] * c[1] - f
        if (r2 <= 1.0 || !radiusOk(sqrt(r2))) return null
        fun raw(b: Bin, u2: DoubleArray, c: DoubleArray) = norm(Math.toDegrees(atan2(dot(b.mag, u2) - c[1], dot(b.mag, u1) - c[0])))
        // Sentido: o ângulo da bússola tem que crescer junto com o rumo do GPS; se diminui, inverte o segundo eixo
        var turn = 0.0
        for (j in pts.indices) {
            val a = pts[j].second
            val b = pts[(j + 1) % pts.size].second
            turn += wrap(raw(b, u2, c) - raw(a, u2, c))
        }
        if (turn < 0) {
            u2 = times(u2, -1.0)
            c = doubleArrayOf(c[0], -c[1])
        }
        val dev = DoubleArray(BINS)
        val ok = BooleanArray(BINS)
        for ((i, b) in pts) {
            dev[i] = wrap(norm(Math.toDegrees(atan2(b.sin, b.cos))) - raw(b, u2, c))
            ok[i] = true
        }
        val normal = unit(cross(u1, u2))
        val fit = CircleFit(u1, u2, c[0], c[1], sqrt(r2), normal, dot(mean, normal), dev, ok)
        // Erro de cada faixa com a tabela feita sem ela (senão o erro seria zero por construção)
        var sq = 0.0
        var wSum = 0.0
        for ((i, b) in pts) {
            val raw = fit.raw(b.mag) ?: continue
            ok[i] = false
            val got = norm(raw + fit.deviation(raw))
            ok[i] = true
            sq += b.w * wrap(Math.toDegrees(atan2(b.sin, b.cos)) - got).let { it * it }
            wSum += b.w
        }
        fit.score = if (wSum > 0) sqrt(sq / wSum) else Double.MAX_VALUE
        return fit
    }

    companion object {
        /** Quanto o rumo do GPS chega atrasado (s): ele sai de duas posições seguidas, então vale para o meio delas. */
        const val GPS_LAG_S = 0.5
        private const val GPS_LAG_MS = (GPS_LAG_S * 1000).toLong()
        /** Correção do giroscópio pelo GPS e pelas bússolas (s): o giroscópio manda no curto prazo, a fonte no longo. */
        const val FUSE_GPS_TAU_S = 1.5
        /** Sem GPS a bússola corrige o giroscópio devagar: ruído ou perturbação curta quase não mexe no rumo. */
        const val FUSE_MAG_TAU_S = 6.0
        /** Diferença acima disso entre o rumo girado e a fonte: recomeça da fonte (primeira leitura, troca brusca). */
        const val FUSE_RESET_DEG = 45.0
        const val SOURCE_GPS = "gps"
        const val SOURCE_MAG = "mag"
        const val SOURCE_PHONE = "phone"
        /** As duas bússolas juntas (magnetômetro do ESP32 e celular). */
        const val SOURCE_BOTH = "both"
        /** Calibração pelo modelo linear e pelo círculo com tabela de desvio (ver o cabeçalho da classe). */
        const val METHOD_LINEAR = "linear"
        const val METHOD_CIRCLE = "circle"
        /** Juntas só se concordam até aqui; o peso do celular na média (o ESP32 é calibrado direção por direção). */
        const val FUSE_MAX_DIFF_DEG = 20.0
        const val PHONE_WEIGHT = 0.35
        const val BIN_DEG = 10.0
        const val BINS = 36
        /** Rumos do GPS (um por posição, ~1 s) para a faixa contar. */
        const val BIN_MIN_N = 3
        /** Peso máximo guardado numa faixa (em rumos de σ = [SIGMA_REF_DEG]): daí em diante a média esquece devagar. */
        const val BIN_MAX_W = 60.0
        /** Precisão do rumo do GPS (°): a de referência (peso 1), a mínima aceita e a fórmula sem ela, 2 + 60/v. */
        const val SIGMA_REF_DEG = 4.0
        const val SIGMA_MIN_DEG = 1.5
        const val SIGMA_BASE_DEG = 2.0
        const val SIGMA_SPEED_DEG_KMH = 60.0
        /** Círculo: faixas e faixas por quadrante. */
        const val MIN_BINS = 12
        const val MIN_PER_QUADRANT = 2
        /** Modelo linear: faixas mínimas, número de condição máximo, achatamento e erro máximos (ver [computeLinear]). */
        const val LINEAR_MIN_BINS = 6
        const val LINEAR_MAX_COND = 40.0
        const val LINEAR_MIN_AXIS_RATIO = 0.5
        const val LINEAR_MAX_RMS_DEG = 5.0
        /** Quanto o círculo com tabela tem que errar a menos (°) para ser escolhido no lugar do modelo linear. */
        const val CIRCLE_MIN_GAIN_DEG = 0.5
        /** Raio aceito em relação a [expectedHorizontalUt]. */
        const val EXPECTED_MIN_FRAC = 0.5
        const val EXPECTED_MAX_FRAC = 2.0
        /** Sem GPS: leitura descartada com o campo horizontal fora de ±15% do raio ou mais de 3 µT fora do plano. */
        const val GATE_RADIUS_FRAC = 0.15
        const val GATE_OFF_PLANE_UT = 3.0
        const val GPS_MIN_KMH = 12.0
        const val GPS_MAX_ACCURACY_M = 25f
        const val GPS_FRESH_MS = 3000L
        const val GPS_HOLD_MS = 120_000L
        const val MAG_FRESH_MS = 3000L
        const val MAG_TAU_S = 0.6
        /** Leituras do magnetômetro guardadas para casar com o rumo atrasado do GPS, e o maior vão para interpolar. */
        const val MAG_BUFFER_MS = 3000L
        const val MAG_GAP_MS = 1000L
        private const val PENDING_MAX = 8
        const val LEARN_MAX_DPS = 3.0
        /**
         * Leitura a mais de 15% do raio da esperada naquele rumo (pelo modelo linear; sem ele, a média da faixa), por
         * [DISAGREE_S] andando reto: o módulo mudou. A mesma folga da porteira sem GPS ([GATE_RADIUS_FRAC]).
         */
        const val DISAGREE_FRAC = 0.15
        const val DISAGREE_S = 30.0
        /** Celular: segundos andando em reta com GPS até confiar na diferença aprendida, e quão rápido ela se ajusta. */
        const val PHONE_LEARN_S = 8.0
        const val PHONE_TAU_S = 5.0
        /** Celular discordando do GPS mais que isso, por [PHONE_DISAGREE_S] em reta: mudou de posição, reaprende. */
        const val PHONE_DISAGREE_DEG = 25.0
        const val PHONE_DISAGREE_S = 10.0
        /** Parado, o rumo do celular mudou mais que isso: ele girou no suporte. */
        const val PHONE_MOVED_DEG = 20.0
        const val PHONE_FRESH_MS = 3000L

        /**
         * Precisão (1 desvio-padrão, °) de um rumo do GPS: a informada pelo Android, se houver; senão 2 + 60/v (v em
         * km/h; devagar o rumo, que sai de duas posições próximas, erra mais). Nunca abaixo de [SIGMA_MIN_DEG].
         */
        fun bearingSigmaDeg(bearingAccuracyDeg: Float?, speedKmh: Double): Double =
            (bearingAccuracyDeg?.toDouble()?.takeIf { it > 0 && it.isFinite() }
                ?: (SIGMA_BASE_DEG + SIGMA_SPEED_DEG_KMH / maxOf(speedKmh, 1.0))).coerceAtLeast(SIGMA_MIN_DEG)

        /** Pontos cardeais e colaterais em português (N, NE, L, SE, S, SO, O, NO). */
        fun cardinal(deg: Double): String = listOf("N", "NE", "L", "SE", "S", "SO", "O", "NO")[Math.floorMod(Math.round(norm(deg) / 45.0).toInt(), 8)]

        fun norm(d: Double): Double { val r = d % 360.0; return if (r < 0) r + 360.0 else r }
        /** Diferença de ângulos entre −180 e 180. */
        fun wrap(d: Double): Double { val r = norm(d); return if (r > 180) r - 360 else r }

        private fun dot(a: DoubleArray, b: DoubleArray) = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
        private fun times(a: DoubleArray, k: Double) = DoubleArray(3) { a[it] * k }
        private fun minus(a: DoubleArray, b: DoubleArray) = DoubleArray(3) { a[it] - b[it] }
        private fun unit(a: DoubleArray): DoubleArray { val l = sqrt(dot(a, a)); return if (l < 1e-12) a else times(a, 1 / l) }
        private fun cross(a: DoubleArray, b: DoubleArray) =
            doubleArrayOf(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
        private fun quad(m: Array<DoubleArray>, v: DoubleArray) = (0..2).sumOf { r -> v[r] * (0..2).sumOf { c -> m[r][c] * v[c] } }

        /** Maior eixo de uma matriz simétrica (iteração de potência). */
        private fun principal(m: Array<DoubleArray>): DoubleArray? {
            var v = doubleArrayOf(0.577, 0.577, 0.577)
            // Começa pela coluna mais forte: evita partir justo perpendicular ao eixo procurado
            val col = (0..2).maxBy { c -> (0..2).sumOf { r -> m[r][c] * m[r][c] } }
            if ((0..2).sumOf { r -> m[r][col] * m[r][col] } > 1e-12) v = unit(DoubleArray(3) { m[it][col] })
            repeat(60) {
                val w = DoubleArray(3) { r -> (0..2).sumOf { c -> m[r][c] * v[c] } }
                val l = sqrt(dot(w, w))
                if (l < 1e-12) return null
                v = times(w, 1 / l)
            }
            return v
        }

        /** Autovalores de uma matriz simétrica 3×3 (Jacobi). */
        private fun eigenSym3(m: Array<DoubleArray>): DoubleArray {
            val a = Array(3) { m[it].copyOf() }
            repeat(50) {
                var p = 0
                var q = 1
                for ((i, j) in listOf(0 to 1, 0 to 2, 1 to 2)) if (abs(a[i][j]) > abs(a[p][q])) { p = i; q = j }
                if (abs(a[p][q]) < 1e-15) return DoubleArray(3) { a[it][it] }
                val theta = (a[q][q] - a[p][p]) / (2 * a[p][q])
                val t = (if (theta >= 0) 1.0 else -1.0) / (abs(theta) + sqrt(theta * theta + 1))
                val c = 1 / sqrt(t * t + 1)
                val s = t * c
                // a ← Jᵀ·a·J, com J a rotação no plano (p, q)
                for (k in 0..2) {
                    val akp = a[k][p]
                    val akq = a[k][q]
                    a[k][p] = c * akp - s * akq
                    a[k][q] = s * akp + c * akq
                }
                for (k in 0..2) {
                    val apk = a[p][k]
                    val aqk = a[q][k]
                    a[p][k] = c * apk - s * aqk
                    a[q][k] = s * apk + c * aqk
                }
            }
            return DoubleArray(3) { a[it][it] }
        }

        private fun solve3(a: Array<DoubleArray>, b: DoubleArray): DoubleArray? {
            val m = Array(3) { r -> DoubleArray(4) { c -> if (c < 3) a[r][c] else b[r] } }
            for (c in 0..2) {
                val p = (c..2).maxBy { abs(m[it][c]) }
                if (abs(m[p][c]) < 1e-12) return null
                val tmp = m[c]; m[c] = m[p]; m[p] = tmp
                for (r in 0..2) if (r != c) {
                    val f = m[r][c] / m[c][c]
                    for (k in c..3) m[r][k] -= f * m[c][k]
                }
            }
            return DoubleArray(3) { m[it][3] / m[it][it] }
        }
    }
}
