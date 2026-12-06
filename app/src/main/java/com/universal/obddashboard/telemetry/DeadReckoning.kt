package com.universal.obddashboard.telemetry

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin

/**
 * Percurso sem buracos: sem GPS bom (túnel, garagem, prédios), a posição continua pela velocidade do carro e pelo rumo
 * (bússola do ESP32 ou do celular, com o giro do sensor de movimento entre uma leitura e outra).
 *
 * A conta anda desde o último GPS bom, e não só depois de [GAP_MS]: a curva feita nesses primeiros segundos entra no
 * percurso (antes, a 60 km/h, os 5 s perdidos viravam uns 80 m de erro). O ponto estimado só aparece depois de [GAP_MS].
 *
 * Quando o GPS volta (dois fixes bons seguidos, [RETURN_FIXES]: o primeiro depois de um túnel costuma vir torto), a
 * diferença entre a posição estimada e a real vira uma [Correction]. O erro de um percurso assim tem duas causas
 * principais: o desvio do giroscópio (o rumo gira devagar, sempre para o mesmo lado) e o fator da velocidade (a
 * distância sai curta ou longa). O fechamento acha os dois ([Correction.gyroBiasDps] e [Correction.scale]) que levam o
 * ponto estimado ao do GPS e refaz o trecho com eles; o que sobra é espalhado em linha. Sem solução plausível, a
 * correção é só a linha (zero no começo, inteiro no fim), como antes.
 *
 * Desiste depois de [MAX_M] ou [MAX_MS], quando o erro já seria grande demais para valer a pena.
 */
class DeadReckoning {

    /** Posição estimada agora e a incerteza (m), que cresce com a distância andada sem GPS. */
    data class Estimate(val latitude: Double, val longitude: Double, val accuracyM: Float, val sinceMs: Long, val distanceM: Double)

    /** Um nó da correção: no instante [t], somar ([dLat], [dLon]) ao ponto gravado. */
    data class Knot(val t: Long, val dLat: Double, val dLon: Double)

    /**
     * Trecho estimado de [fromMs] a [toMs]. [knots]: deslocamento em cada nó, crescente no tempo, o primeiro em [fromMs]
     * (zero) e o último em [toMs]; entre dois nós, em linha. [dLat]/[dLon]: o erro no fim (o último nó).
     */
    data class Correction(
        val fromMs: Long,
        val toMs: Long,
        val dLat: Double,
        val dLon: Double,
        val distanceM: Double,
        val knots: List<Knot> = listOf(Knot(fromMs, 0.0, 0.0), Knot(toMs, dLat, dLon)),
        /** Desvio do giroscópio (°/s) e fator da distância achados no fechamento; null quando foi só a linha. */
        val gyroBiasDps: Double? = null,
        val scale: Double? = null,
    ) {
        /** Quanto somar ao ponto gravado em [t] (lat, lon); zero fora do trecho. */
        fun at(t: Long): Pair<Double, Double> {
            if (t < fromMs || t > toMs || toMs <= fromMs || knots.isEmpty()) return 0.0 to 0.0
            for (i in 1 until knots.size) {
                val b = knots[i]
                if (t <= b.t) {
                    val a = knots[i - 1]
                    val k = if (b.t <= a.t) 1.0 else (t - a.t).toDouble() / (b.t - a.t)
                    return (a.dLat + (b.dLat - a.dLat) * k) to (a.dLon + (b.dLon - a.dLon) * k)
                }
            }
            return knots.last().dLat to knots.last().dLon
        }
    }

    /** Um passo andado: instante, segundos desde o começo, metros e rumo (°) usado. */
    private class Step(val t: Long, val tauS: Double, val d: Double, val headingDeg: Double)

    private var lat: Double? = null
    private var lon: Double? = null
    private var startLat = 0.0
    private var startLon = 0.0
    private var headingDeg: Double? = null
    private var lastFixAt = 0L
    private var distanceM = 0.0
    private var gaveUp = false
    private val steps = ArrayList<Step>()
    /** Primeiro fix bom depois de um trecho estimado, esperando o segundo para confirmar. */
    private var returning: GpsFix? = null
    /** Desde quando a bússola discorda do rumo levado pelo giro (ms), ou 0. */
    private var disagreeSince = 0L

    var estimate: Estimate? = null; private set

    /** O ponto estimado já aparece (sem GPS há mais de [GAP_MS]). */
    private fun showing(now: Long) = now - lastFixAt >= GAP_MS && !gaveUp

    /** GPS bom: vira o novo ponto de partida; se havia estimativa, devolve a correção do trecho. */
    fun onGps(fix: GpsFix): Correction? {
        if (fix.accuracyM > GOOD_ACCURACY_M) return null
        val la = lat
        val lo = lon
        val wasShowing = la != null && fix.timestamp - lastFixAt >= GAP_MS && distanceM > 0 && !gaveUp
        if (wasShowing) {
            // Volta do GPS: espera o segundo fix bom seguido, coerente com o primeiro
            val first = returning
            if (first == null || fix.timestamp - first.timestamp > RETURN_WINDOW_MS || !coherent(first, fix)) {
                returning = fix
                return null
            }
        }
        val corr = if (wasShowing && la != null && lo != null) close(fix, la, lo) else null
        lat = fix.latitude
        lon = fix.longitude
        startLat = fix.latitude
        startLon = fix.longitude
        if (fix.bearing != null && (fix.speedKmh ?: 0.0) >= BEARING_MIN_KMH) headingDeg = fix.bearing.toDouble()
        lastFixAt = fix.timestamp
        gaveUp = false
        distanceM = 0.0
        steps.clear()
        returning = null
        disagreeSince = 0L
        estimate = null
        return corr
    }

    /**
     * A cada passo: anda [speedKmh] no rumo. [compassDeg] é o rumo que não vem do GPS (bússola); [yawDps] é o giro do
     * carro (positivo virando à esquerda), que acompanha as curvas entre uma leitura e outra.
     */
    fun tick(now: Long, dtS: Double, speedKmh: Double?, compassDeg: Double?, yawDps: Double?): Estimate? {
        val la = lat ?: return null
        val lo = lon ?: return null
        if (gaveUp) return null
        if (distanceM > MAX_M || now - lastFixAt > MAX_MS) {
            gaveUp = true
            estimate = null
            return null
        }
        // Rumo: o giro acompanha as curvas; a bússola puxa devagar o valor certo (o giro sozinho deriva). Bússola muito
        // longe do giro (garagem, viga, outro carro do lado) fica de fora; se a discordância durar, quem errou foi o giro.
        var h = headingDeg
        if (h != null && yawDps != null) h -= yawDps * dtS
        if (compassDeg != null) {
            val off = if (h == null) 0.0 else wrap(compassDeg - h)
            val trust = h == null || yawDps == null || abs(off) <= COMPASS_GATE_DEG ||
                (disagreeSince != 0L && now - disagreeSince >= COMPASS_PERSIST_MS)
            if (abs(off) > COMPASS_GATE_DEG) { if (disagreeSince == 0L) disagreeSince = now } else disagreeSince = 0L
            if (trust) h = if (h == null || yawDps == null) compassDeg else h + off * (dtS / COMPASS_TAU_S).coerceAtMost(1.0)
        }
        headingDeg = h?.let { norm(it) }
        val v = speedKmh
        val heading = headingDeg
        if (v == null || heading == null) return estimate.takeIf { showing(now) }
        val d = v / 3.6 * dtS
        if (d > 0) {
            val r = heading * PI / 180
            lat = la + d * cos(r) / EARTH_M * 180 / PI
            lon = lo + d * sin(r) / (EARTH_M * cos(la * PI / 180)) * 180 / PI
            distanceM += d
            if (steps.size < MAX_STEPS) steps.add(Step(now, (now - lastFixAt) / 1000.0, d, heading))
        }
        estimate = if (showing(now)) {
            Estimate(lat!!, lon!!, (BASE_ACCURACY_M + distanceM * ERROR_PER_M).toFloat(), now - lastFixAt, distanceM)
        } else {
            null
        }
        return estimate
    }

    /** Dois fixes da volta concordam: a distância entre eles cabe na velocidade e na precisão. */
    private fun coherent(a: GpsFix, b: GpsFix): Boolean {
        val dt = (b.timestamp - a.timestamp) / 1000.0
        if (dt <= 0) return false
        val dist = metersBetween(a.latitude, a.longitude, b.latitude, b.longitude)
        val v = maxOf(a.speedKmh ?: 0.0, b.speedKmh ?: 0.0) / 3.6
        return dist <= v * dt * 1.5 + a.accuracyM + b.accuracyM + 5
    }

    /** Fechamento: desvio do giro e fator da distância que levam o fim estimado ao GPS; o resto, em linha. */
    private fun close(fix: GpsFix, la: Double, lo: Double): Correction {
        val cosLat = cos(startLat * PI / 180)
        val mPerDegLat = EARTH_M * PI / 180
        val mPerDegLon = mPerDegLat * cosLat
        val dLat = fix.latitude - la
        val dLon = fix.longitude - lo
        val linear = Correction(lastFixAt, fix.timestamp, dLat, dLon, distanceM)
        if (steps.size < MIN_STEPS) return linear
        // Alvo: deslocamento do GPS desde a partida, em metros (norte, leste)
        val gN = (fix.latitude - startLat) * mPerDegLat
        val gE = (fix.longitude - startLon) * mPerDegLon
        if (hypot(gN, gE) < MIN_CLOSE_M) return linear
        // Newton em (b, s): s · Σ d·(cos, sin)(θ + b·τ) = alvo
        var b = 0.0
        var s = 1.0
        repeat(NEWTON_ITER) {
            var n = 0.0; var e = 0.0; var dnb = 0.0; var deb = 0.0
            for (st in steps) {
                val th = (st.headingDeg + b * st.tauS) * PI / 180
                n += st.d * cos(th); e += st.d * sin(th)
                dnb -= st.d * sin(th) * st.tauS * PI / 180
                deb += st.d * cos(th) * st.tauS * PI / 180
            }
            val fN = s * n - gN
            val fE = s * e - gE
            // Jacobiano [[s·dnb, n], [s·deb, e]]
            val a11 = s * dnb; val a12 = n; val a21 = s * deb; val a22 = e
            val det = a11 * a22 - a12 * a21
            if (abs(det) < 1e-9) return linear
            b -= (fN * a22 - fE * a12) / det
            s -= (a11 * fE - a21 * fN) / det
        }
        if (!b.isFinite() || !s.isFinite() || abs(b) > MAX_BIAS_DPS || s !in MIN_SCALE..MAX_SCALE) return linear
        // Refaz o trecho com (b, s): o deslocamento de cada ponto é a diferença para o percurso original
        val out = ArrayList<Knot>()
        out.add(Knot(lastFixAt, 0.0, 0.0))
        var oN = 0.0; var oE = 0.0; var cN = 0.0; var cE = 0.0
        val every = maxOf(1, steps.size / MAX_KNOTS)
        steps.forEachIndexed { i, st ->
            val th0 = st.headingDeg * PI / 180
            val th1 = (st.headingDeg + b * st.tauS) * PI / 180
            oN += st.d * cos(th0); oE += st.d * sin(th0)
            cN += s * st.d * cos(th1); cE += s * st.d * sin(th1)
            if ((i + 1) % every == 0 || i == steps.size - 1) out.add(Knot(st.t, (cN - oN) / mPerDegLat, (cE - oE) / mPerDegLon))
        }
        // O que sobrou no fim (o resto do modelo e o último trecho até o fix) vai em linha
        val last = out.last()
        val restLat = dLat - last.dLat
        val restLon = dLon - last.dLon
        val span = (fix.timestamp - lastFixAt).toDouble().coerceAtLeast(1.0)
        val knots = out.map { k ->
            val f = (k.t - lastFixAt) / span
            Knot(k.t, k.dLat + restLat * f, k.dLon + restLon * f)
        }.toMutableList()
        if (knots.last().t < fix.timestamp) knots.add(Knot(fix.timestamp, dLat, dLon))
        return Correction(lastFixAt, fix.timestamp, dLat, dLon, distanceM, knots, b, s)
    }

    private fun metersBetween(la1: Double, lo1: Double, la2: Double, lo2: Double): Double {
        val n = (la2 - la1) * EARTH_M * PI / 180
        val e = (lo2 - lo1) * EARTH_M * PI / 180 * cos(la1 * PI / 180)
        return hypot(n, e)
    }

    private fun wrap(d: Double): Double { var x = d % 360; if (x > 180) x -= 360; if (x < -180) x += 360; return x }
    private fun norm(d: Double): Double { val x = d % 360; return if (x < 0) x + 360 else x }

    companion object {
        /** GPS que serve de ponto de partida (m). */
        const val GOOD_ACCURACY_M = 25f
        /** Sem GPS há este tempo, o ponto estimado aparece (a conta já vinha andando desde o último GPS). */
        const val GAP_MS = 5000L
        /** Na volta, fixes bons seguidos (até [RETURN_WINDOW_MS] um do outro) antes de fechar o trecho. */
        const val RETURN_FIXES = 2
        const val RETURN_WINDOW_MS = 3500L
        /** Desiste depois disto: o erro já seria grande. */
        const val MAX_M = 5000.0
        const val MAX_MS = 10 * 60 * 1000L
        const val BEARING_MIN_KMH = 8.0
        const val COMPASS_TAU_S = 3.0
        /** Bússola mais longe que isto do rumo do giro fica de fora, a não ser que a diferença dure [COMPASS_PERSIST_MS]. */
        const val COMPASS_GATE_DEG = 25.0
        const val COMPASS_PERSIST_MS = 10_000L
        const val BASE_ACCURACY_M = 15.0
        /** O erro cresce uns 5% da distância andada sem GPS. */
        const val ERROR_PER_M = 0.05
        /** Fechamento: passos e distância mínimos, iterações, limites do desvio e do fator, nós no máximo. */
        const val MIN_STEPS = 10
        const val MIN_CLOSE_M = 50.0
        const val NEWTON_ITER = 8
        const val MAX_BIAS_DPS = 2.0
        const val MIN_SCALE = 0.85
        const val MAX_SCALE = 1.15
        const val MAX_KNOTS = 60
        private const val MAX_STEPS = 4000
        private const val EARTH_M = 6_371_000.0
    }
}
