package com.universal.obddashboard.telemetry

import android.location.Location
import com.universal.obddashboard.can.Slcan
import com.universal.obddashboard.db.TripEntity
import com.universal.obddashboard.fuel.FuelComparison
import com.universal.obddashboard.maintenance.OilLife
import com.universal.obddashboard.obd.CompiledAlert
import com.universal.obddashboard.obd.FormulaEvaluator
import com.universal.obddashboard.obd.FuelSettings
import com.universal.obddashboard.obd.LoadedProfile
import com.universal.obddashboard.obd.ShiftIndicatorSettings
import com.universal.obddashboard.obd.VariableResolver
import java.util.Locale
import kotlin.math.abs

/**
 * Métricas derivadas (consumo, marcha, alertas) calculadas periodicamente a partir do
 * [DashboardState]. Não acessa Android além de [Location.distanceBetween].
 */
class TelemetryEngine(
    private val profile: LoadedProfile,
    var ethanolPercent: Double,
    /** Nível de combustível conhecido no início da viagem (L), ou null se desconhecido. */
    var fuelLevelL: Double?,
    /** Correção do consumo calibrada com abastecimentos reais (Abastecimentos → Calibração); 1 = perfil. */
    var fuelCorrection: Double = 1.0,
    /** Correção própria do etanol; null = segue [fuelCorrection] (ver FuelCalibration.Corrections). */
    var fuelCorrectionEthanol: Double? = null,
    userAlerts: List<CompiledAlert> = emptyList(),
    atmosphericKpa: Double? = null,
    /** Preço do último abastecimento, para o custo da viagem. */
    private val fuelPricePerL: Double? = null,
    /** Último abastecimento registrado (ms): a mistura não é julgada nos primeiros minutos depois dele. */
    private val lastFuelUpAt: Long? = null,
    /** Pista do % de etanol na primeira viagem depois de um abastecimento (null fora dela). */
    val ethanolHint: EthanolHint? = null,
    /** Correção escolhida em Mostradores: os cronômetros usam a velocidade que a tela mostra até o fator do GPS ficar pronto. */
    speedCorrectionPct: Double = 0.0,
    /** Orientação aprendida do sensor de movimento do ESP32 (LSM6DS3), salva entre as capturas. */
    imuCalibration: ImuMotion.Calibration? = null,
    /** Tabela da bússola (magnetômetro do ESP32 contra o rumo do GPS), salva entre as capturas. */
    compassCalibration: Compass.Calibration? = null,
    /** Ajuste fino à mão (Ajustes → Calibração). */
    trims: SensorTrims = SensorTrims(),
    /** Orientação aprendida do celular no suporte (reserva do sensor de movimento do ESP32). */
    phoneImuCalibration: ImuMotion.Calibration? = null,
    /** Fator da velocidade do carro aprendido pelo GPS (deste veículo). */
    speedCalibration: SpeedCalibrator.State? = null,
    /** Fator do perfil (velocidade da ECU → distância), até o aprendido ficar pronto. */
    private val profileSpeedFactor: Double = 1.0,
    /** Tabela de eficiência volumétrica aprendida contra a injeção (VeLearner.encode), deste veículo. */
    veTable: String? = null,
    /** % de etanol anidro na gasolina C de hoje (Ajustes → Calibração); null = o do perfil. */
    gasolineEthanolPct: Double? = null,
    /** Reaprendizado da mistura pela central depois do último abastecimento (null sem abastecimento a acompanhar). */
    private val relearn: RefuelRelearn? = null,
    /** Jeito de dirigir aprendido (limiares dos eventos bruscos), deste veículo. */
    drivingStyle: DrivingStyle.State? = null,
    /** Mediana do km/l das viagens recentes deste veículo, para a nota de direção econômica. */
    medianKmPerL: Double? = null,
) {
    private val roles = profile.profile.roles
    private val fuelCalc = profile.profile.fuel?.let { FuelCalculator(it, gasolineEthanolPct) }
    /** Eficiência volumétrica por rotação × MAP, aprendida contra o consumo que a injeção manda pela rede CAN. */
    val veLearner = profile.profile.fuel?.let { f ->
        com.universal.obddashboard.fuel.VeLearner.decode(veTable, f.volumetricEfficiency) ?: com.universal.obddashboard.fuel.VeLearner(f.volumetricEfficiency)
    }
    private var veSavedAt = 0L
    private var veChanged = false
    private val shiftAdvisor = profile.profile.shiftIndicator?.let { ShiftAdvisor(it) }
    private val alertEngine = AlertEngine(profile.alerts + userAlerts)
    private val estimatedLoad = EstimatedLoad(atmosphericKpa)
    private val timers = PerformanceTimers()
    // Eventos de direção e nota de direção econômica
    private val style = DrivingStyle(drivingStyle)
    private val driveEvents = DrivingEventDetector(style)
    private val impacts = ImpactDetector()
    private val highRpm = (profile.profile.shiftIndicator?.upshiftRpmHint ?: 2500.0) + DriveScore.HIGH_RPM_MARGIN
    private val medianKmPerL = medianKmPerL
    private val gasolineRefPct = gasolineEthanolPct

    /** Média real dos abastecimentos (km/l), posta pelo serviço; base da autonomia dos avisos de reserva. */
    var rangeKmPerL: Double? = null

    /**
     * Km que ainda dá para rodar com o nível estimado: pela média dos abastecimentos, senão a das viagens
     * recentes, senão o combinado do Inmetro do perfil (etanol a partir de 50 % no tanque). null sem nível ou sem média.
     */
    fun fuelRangeKm(): Double? {
        val liters = fuelLevelL?.takeIf { it >= 0 } ?: return null
        val kmPerL = (rangeKmPerL ?: medianKmPerL ?: referenceKmPerL())?.takeIf { it > 0 } ?: return null
        return liters * kmPerL
    }

    private fun referenceKmPerL(): Double? {
        val ref = profile.profile.fuel?.referenceFor(gasolineRefPct) ?: return null
        return if (ethanolPercent >= 50) ref.combined(ref.ethanolCity, ref.ethanolHighway)
        else ref.combined(ref.gasolineCity, ref.gasolineHighway)
    }
    var driveScore = DriveScore(medianKmPerL, highRpm); private set
    private var savedStyle = 0
    private var lastStyleSaveAt = 0L
    private val speedFactor = 1 + speedCorrectionPct / 100
    private var lastSpeedAt = 0L
    private var lastCarSpeedAt = 0L
    private var lastCarFromCan = false
    private var lastDetailAt = 0L
    private val imu = ImuMotion(imuCalibration)
    private var lastImuAt = 0L
    private var lastImuSaveAt = 0L
    private var savedManual = 0
    private val compass = Compass(compassCalibration)
    private var lastMagAt = 0L
    private var lastPhoneAt = 0L
    private var lastGpsAt = 0L
    private var savedCompass = 0
    private var lastCompassSaveAt = 0L
    private val altimeter = Altimeter()
    // Fontes cruzadas: reservas do celular, percurso estimado, fator da velocidade, motor, inclinação e ambiente
    private val phoneImu = ImuMotion(phoneImuCalibration)
    private var lastPhoneImuAt = 0L
    private var lastPhoneImuSaveAt = 0L
    private var savedPhoneManual = 0
    private val phoneAltimeter = Altimeter()
    private var lastPhonePressureAt = 0L
    private val dead = DeadReckoning()
    private var lastDeadGpsAt = 0L
    val speedCalibrator = SpeedCalibrator(speedCalibration)
    private var savedSpeedCal = 0
    private var lastSpeedCalSaveAt = 0L
    private val slopeCheck = SlopeCheck()
    private val ambient = AmbientEstimate()
    private val battery = BatteryWatch()
    /** Leituras de antes desta captura (linha da partida de outra viagem) não contam. */
    private val createdAt = System.currentTimeMillis()
    private val vibration = ArrayDeque<Pair<Long, Double>>()
    /** Pré-diagnóstico desta viagem: só junta medidas no regime certo (ver HealthMonitor). */
    /** Correção do consumo do combustível que está no tanque agora (gasolina ou etanol, pela mistura). */
    fun currentFuelCorrection(): Double =
        com.universal.obddashboard.fuel.FuelCalibration.Corrections(fuelCorrection, fuelCorrectionEthanol).forTank(ethanolPercent)

    val health = HealthMonitor(
        profile.profile.thermal?.let { HealthMonitor.Thermal(it.fanStage2C, it.criticalC) } ?: HealthMonitor.Thermal(),
        gears = profile.profile.shiftIndicator?.gearKmhPer1000Rpm.orEmpty(),
        idleTarget = profile.profile.idleRpm,
    )
    private var lastPeakAt = 0L

    init { setTrims(trims) }

    /** Campo magnético horizontal esperado aqui (µT, modelo do Android): a bússola recusa um ajuste fora de 0,5–2×. */
    fun setExpectedField(horizontalUt: Double) {
        compass.expectedHorizontalUt = horizontalUt
    }

    /** Ajuste fino mudou em Ajustes: vale na hora, sem reiniciar a captura. */
    fun setTrims(t: SensorTrims) {
        imu.pitchTrimDeg = t.pitchDeg
        imu.rollTrimDeg = t.rollDeg
        phoneImu.pitchTrimDeg = t.pitchDeg
        phoneImu.rollTrimDeg = t.rollDeg
        compass.headingTrimDeg = t.headingDeg
    }

    private var lastPressureAt = 0L
    private val ecoMid = profile.profile.fuel?.ecoMidLPer100km ?: TripStats.DEFAULT_ECO_MID
    /** Computador de bordo da viagem; numa viagem retomada, refeito pelas amostras gravadas ([restoreStats]). */
    var stats = TripStats(ecoMid); private set
    private val instant = InstantConsumption()
    /** L/h suavizado para a tela (parado, o computador de bordo mostra L/h). */
    private val smoothLph = Smoothed()

    fun restoreStats(logs: List<com.universal.obddashboard.db.TelemetryLogEntity>) {
        // Mesma velocidade de ao vivo (a do carro com o fator aprendido)
        val factor = speedCalibrator.factorFor(false) ?: profileSpeedFactor
        stats = TripStats.fromLogs(logs, ecoMid, factor)
        driveScore = DriveScore.fromLogs(logs, medianKmPerL, highRpm, factor)
    }

    class Result(
        val derived: DerivedMetrics,
        val alerts: List<ActiveAlert>,
        val newlyRaised: List<ActiveAlert>,
        val timedRuns: List<TimedRun> = emptyList(),
        val atmosphericKpa: Double? = null,
        /** Orientação do sensor de movimento para salvar (no máximo a cada 30 s), ou null. */
        val imuCalibration: ImuMotion.Calibration? = null,
        /** Tabela de eficiência volumétrica para salvar (no máximo a cada 30 s), ou null. */
        val veTable: String? = null,
        /** Tabela da bússola para salvar, ou null. */
        val compassCalibration: Compass.Calibration? = null,
        /** Orientação do celular no suporte para salvar, ou null. */
        val phoneImuCalibration: ImuMotion.Calibration? = null,
        /** Somas do fator da velocidade para salvar, ou null. */
        val speedCalibration: SpeedCalibrator.State? = null,
        /** GPS voltou depois de um trecho estimado: acertar os pontos gravados nele. */
        val positionCorrection: DeadReckoning.Correction? = null,
        /** Eventos de direção bruscos que acabaram de terminar. */
        val driveEvents: List<DriveEvent> = emptyList(),
        /** Nota de direção econômica até aqui (drive.*), vazia antes de 1 km. */
        val driveMetrics: Map<String, Double?> = emptyMap(),
        /** Jeito de dirigir aprendido para salvar (no máximo a cada 30 s), ou null. */
        val drivingStyle: DrivingStyle.State? = null,
    )

    /** Ajuste à mão pedido na tela (Zerar nível, Calibrar frente, esquecer calibrações). [TRIMS] vem por [setTrims]. */
    fun imuRequest(r: TelemetryHub.ImuRequest, now: Long) = when (r) {
        TelemetryHub.ImuRequest.LEVEL -> { imu.requestLevel(now); phoneImu.requestLevel(now) }
        TelemetryHub.ImuRequest.FORWARD -> { imu.armForward(now); phoneImu.armForward(now) }
        TelemetryHub.ImuRequest.FORGET_IMU -> { imu.forget(); phoneImu.forget() }
        TelemetryHub.ImuRequest.FORGET_COMPASS -> compass.reset()
        TelemetryHub.ImuRequest.FORGET_PHONE -> compass.forgetPhone()
        TelemetryHub.ImuRequest.TRIMS -> Unit
        TelemetryHub.ImuRequest.FORGET_SPEED -> speedCalibrator.reset()
    }

    fun compute(state: DashboardState, trip: TripAccumulator?, now: Long, dtS: Double): Result {
        val v = { id: String? -> state.value(id, now) }
        val rpm = v(roles.rpm)
        val speed = v(roles.speed)
        val tps = v(roles.throttle)

        val baseVars = VariableResolver { name -> state.value(name, now) ?: Double.NaN }

        // A injeção manda o próprio consumo pela rede CAN (degraus de 0,66 L/h): é a fonte; o MAP dá a resolução dentro
        // do degrau e fica de reserva. A tabela de VE aprende o MAP contra ela, para a reserva ficar certa.
        val canLph = state.value(CAN_FUEL_LPH, now, CAN_FUEL_FRESH_MS)
        // Consumo pelo MAP com a VE do perfil e sem a correção dos abastecimentos (é o que a tabela de VE compara).
        // Com a CAN, o corte de injeção vem dela: pelo MAP, a condição do perfil zerava trechos com injeção (31/12:
        // verdadeira em 8–9 % do tempo, com a injeção zerada em só 16–19 % desses momentos).
        val mapKpa = v(roles.map)
        val mapLphProfile = fuelCalc?.litersPerHour(
            rpm = rpm,
            mapKpa = mapKpa,
            iatC = v(roles.intakeTemp),
            mafGs = v(roles.maf),
            stftPct = v(roles.stft),
            ltftPct = v(roles.ltft),
            ethanolPct = ethanolPercent,
            vars = baseVars,
            applyDecelCut = canLph == null,
        )
        val ve = veLearner
        // Depois de abastecer, a central reaprende a mistura (3,8 km ou 1,2 L): a tabela de VE espera
        relearn?.update(trip?.distanceKm ?: 0.0, trip?.fuelUsedL ?: 0.0)
        val relearning = relearn?.active == true
        if (ve != null && !relearning && mapLphProfile != null && rpm != null && mapKpa != null && ve.update(dtS, rpm, mapKpa, mapLphProfile, canLph)) veChanged = true
        val mapLph = if (ve != null && mapLphProfile != null && rpm != null && mapKpa != null && profile.profile.fuel?.method != "maf") {
            mapLphProfile * ve.ve(rpm, mapKpa) / ve.profileVe
        } else {
            mapLphProfile
        }
        val fuelPick = FuelSource.pick(canLph, mapLph, rpm)
        // A correção dos abastecimentos vale para as duas fontes (as duas deram o mesmo +2,2 % contra a bomba)
        val lph = fuelPick?.lph?.times(currentFuelCorrection())
        val veSave = ve?.takeIf { veChanged && now - veSavedAt >= IMU_SAVE_MS }?.encode()?.also { veSavedAt = now; veChanged = false }

        // Velocidade das contas (sensor de movimento, fator, percurso, inclinação e distância sem GPS): a da rede CAN do
        // painel quando chega (1/16 km/h, dez vezes por segundo); senão a do OBD (inteira, truncada, uma por segundo).
        // A tela continua com a do OBD ([speed]).
        val canSpeedReading = roles.canSpeed?.let { state.readings[it] }?.takeIf { now - it.timestamp < CAN_SPEED_FRESH_MS }
        val carReading = canSpeedReading ?: state.readings[roles.speed]?.takeIf { speed != null }
        val fromCan = canSpeedReading != null
        val carSpeed = carReading?.value
        // Fator da última volta: muda devagar, e o sensor de movimento precisa dele antes de o calibrador andar
        val prevFactor = speedCalibrator.factorFor(fromCan) ?: profileSpeedFactor

        val consumedL = (lph ?: 0.0) * dtS / 3600.0
        fuelLevelL = fuelLevelL?.let { (it - consumedL).coerceAtLeast(0.0) }
        trip?.onTick(
            now = now,
            dtS = dtS,
            obdSpeed = speed,
            distanceSpeed = carSpeed,
            gpsSpeed = state.gps?.takeIf { now - it.timestamp < 5000 }?.speedKmh,
            rpm = rpm,
            coolant = v(roles.coolantTemp),
            volts = v(roles.batteryVolts),
            fuelLph = lph,
            acOn = state.value(CAN_AC, now)?.let { it >= 0.5 },
        )

        // Velocidade de verdade (com o fator aprendido pelo GPS, ~4 % acima da do carro); sem a do carro, a do GPS.
        // Vale para o instantâneo, a faixa do econômetro e os km em movimento; a tela continua com a do OBD ([speed]).
        val realSpeed = carSpeed?.times(prevFactor) ?: state.gps?.takeIf { now - it.timestamp < 5000 }?.speedKmh
        stats.add(dtS, realSpeed, rpm, lph)
        val instantKmL = instant.update(dtS, realSpeed, lph)
        val sLph = smoothLph.update(lph, dtS)
        val ecoBand = instantKmL?.takeIf { (realSpeed ?: 0.0) >= TripStats.ECO_MIN_KMH }?.let { TripStats.band(100.0 / it, ecoMid) }
        val tripKmL = trip?.let { if (it.fuelUsedL > 0.05) it.distanceKm / it.fuelUsedL else null }
        val advice = shiftAdvisor?.advise(speed, rpm, tps)
        // Segunda marcha em diante (relação rotação/velocidade): é para a frente; a relação da ré é parecida com a da primeira
        if ((advice?.estimatedGear ?: 0) >= 2) {
            imu.notReverse()
            phoneImu.notReverse()
        }
        // Pressão do sensor ambiente do ESP32 (hPa → kPa), quando houver: carga ao vivo, vácuo e desvio do MAP
        val loadPct = estimatedLoad.update(rpm, v(roles.map), v(Slcan.CABIN_PRESSURE)?.div(10.0), dtS)
        val fuelUsed = trip?.fuelUsedL ?: 0.0
        // Sensor de movimento: a velocidade de verdade (com o fator aprendido), da melhor fonte; a aceleração sai dela
        if (carReading != null && carReading.timestamp != lastCarSpeedAt) {
            if (fromCan != lastCarFromCan) { imu.onSpeedSourceChanged(); phoneImu.onSpeedSourceChanged() }
            lastCarFromCan = fromCan
            lastCarSpeedAt = carReading.timestamp
            imu.onSpeed(carReading.timestamp, carReading.value * prevFactor)
            phoneImu.onSpeed(carReading.timestamp, carReading.value * prevFactor)
        }

        // Sensor de movimento do ESP32: cada linha nova (5 por segundo) passa pelo ImuMotion
        val ax = state.readings[Slcan.IMU_AX]
        val imuFresh = ax != null && now - ax.timestamp < IMU_STALE_MS
        // Todos os blocos que chegaram desde a última volta, cada um com os seus 200 ms (o Bluetooth entrega em rajadas:
        // o intervalo de chegada não é o do sensor)
        // Detalhe do bloco (firmware 2.3): temperatura do chip para o desvio do giroscópio e a aspereza da rua
        val chipTemp = state.readings[Slcan.IMU_TEMP]?.takeIf { now - it.timestamp < IMU_STALE_MS }
        imu.chipTempC = chipTemp?.value
        val zsd = state.readings[Slcan.IMU_ZSD]
        if (zsd != null && zsd.timestamp != lastDetailAt && now - zsd.timestamp < IMU_STALE_MS) {
            lastDetailAt = zsd.timestamp
            val r = { id: String -> state.readings[id]?.value ?: 0.0 }
            imu.onDetail(doubleArrayOf(r(Slcan.IMU_XSD), r(Slcan.IMU_YSD), zsd.value))
        }
        for (m in TelemetryHub.drainMotion(phone = false)) {
            if (m.t <= lastImuAt - IMU_STALE_MS) continue
            lastImuAt = m.t
            imu.update(m.t, MOTION_BLOCK_S, m.a, m.gyro, m.peak)
        }
        // Reserva: acelerômetro e giroscópio do celular, aprendidos em paralelo (calibração própria)
        val pax = state.readings[PhoneSensors.AX]
        val phoneImuFresh = pax != null && now - pax.timestamp < IMU_STALE_MS
        for (m in TelemetryHub.drainMotion(phone = true)) {
            if (m.t <= lastPhoneImuAt - IMU_STALE_MS) continue
            lastPhoneImuAt = m.t
            phoneImu.update(m.t, MOTION_BLOCK_S, m.a, m.gyro, m.peak)
        }
        // O que vale na tela: o ESP32 (preso no carro); sem ele, o celular
        val usePhone = !imuFresh && phoneImuFresh
        val motion = if (usePhone) phoneImu else imu
        val motionFresh = imuFresh || phoneImuFresh
        val phoneManual = phoneImu.manualChanges != savedPhoneManual
        val phoneImuSave = phoneImu.calibration?.takeIf { phoneManual || now - lastPhoneImuSaveAt >= IMU_SAVE_MS }
            ?.also { lastPhoneImuSaveAt = now; savedPhoneManual = phoneImu.manualChanges }
        // Ajuste à mão salva na hora; o aprendizado automático, no máximo a cada 30 s
        val manual = imu.manualChanges != savedManual
        val imuSave = imu.calibration?.takeIf { manual || now - lastImuSaveAt >= IMU_SAVE_MS }?.also { lastImuSaveAt = now; savedManual = imu.manualChanges }
        val seenImu = lastImuAt != 0L || lastPhoneImuAt != 0L
        // Orientação pronta: a aceleração na frente (já sem a rampa) e a de lado valem para eventos e cronômetros
        val motionReady = motionFresh && motion.stage == 2
        // Cronômetros de desempenho: a velocidade mais rápida do carro (rede CAN quando chega, senão OBD), com o fator
        // aprendido pelo GPS; sem ele, a do OBD com a correção de Mostradores (a que a tela mostra)
        timers.onImu(now, motion.accelG.takeIf { motionReady })
        val timedRuns = if (carReading != null && carReading.timestamp != lastSpeedAt) {
            lastSpeedAt = carReading.timestamp
            val f = speedCalibrator.factorFor(fromCan) ?: if (fromCan) profileSpeedFactor else speedFactor
            timers.onSpeed(carReading.timestamp, carReading.value * f, fromCan, motion.slopePct.takeIf { motionReady })
        } else {
            emptyList()
        }
        // Rumo: GPS andando; magnetômetro do ESP32 parado ou sem sinal (calibrado pelo próprio GPS)
        val gps = state.gps
        if (gps != null && gps.timestamp != lastGpsAt) {
            lastGpsAt = gps.timestamp
            compass.onGps(gps.timestamp, gps.bearing, gps.speedKmh, gps.accuracyM, gps.bearingAccuracyDeg)
            altimeter.onGps(gps.altitudeM, gps.verticalAccuracyM)
            phoneAltimeter.onGps(gps.altitudeM, gps.verticalAccuracyM)
        }
        val mx = state.readings[Slcan.MAG_X]
        val magFresh = mx != null && now - mx.timestamp < IMU_STALE_MS
        if (mx != null && magFresh && mx.timestamp != lastMagAt) {
            lastMagAt = mx.timestamp
            val r = { id: String -> state.readings[id]?.value ?: 0.0 }
            compass.onMag(mx.timestamp, doubleArrayOf(mx.value, r(Slcan.MAG_Y), r(Slcan.MAG_Z)), motion.yawDps.takeIf { motionFresh })
        }
        // Bússola do celular: reserva parado, quando o ESP32 não tem magnetômetro
        val ph = state.phoneHeading
        if (ph != null && ph.timestamp != lastPhoneAt) {
            lastPhoneAt = ph.timestamp
            compass.onPhone(ph.timestamp, ph.azimuthDeg, ph.axis, ph.reliable, motion.yawDps.takeIf { motionFresh })
        }
        // Giro do carro na hora (ESP32; sem ele, o do celular): a rosa dos ventos gira sem esperar o GPS
        compass.update(now, speed, motion.yawNowDps.takeIf { motionFresh })
        val compassSave = compass.calibration.takeIf { compass.changes != savedCompass && now - lastCompassSaveAt >= IMU_SAVE_MS }
            ?.also { savedCompass = compass.changes; lastCompassSaveAt = now }

        // Altitude pela pressão do ESP32
        val pressure = state.readings[Slcan.CABIN_PRESSURE]
        if (pressure != null && pressure.timestamp != lastPressureAt) {
            lastPressureAt = pressure.timestamp
            altimeter.onPressure(pressure.timestamp, pressure.value)
        }
        val pressureFresh = pressure != null && now - pressure.timestamp < DashboardState.STALE_AFTER_MS
        // Reserva: barômetro do celular (outra altitude, acertada pelo GPS do mesmo jeito)
        val phonePressure = state.readings[PhoneSensors.PRESSURE]
        if (phonePressure != null && phonePressure.timestamp != lastPhonePressureAt) {
            lastPhonePressureAt = phonePressure.timestamp
            phoneAltimeter.onPressure(phonePressure.timestamp, phonePressure.value)
        }
        val phonePressureFresh = phonePressure != null && now - phonePressure.timestamp < DashboardState.STALE_AFTER_MS
        val alt = when {
            pressureFresh -> altimeter
            phonePressureFresh -> phoneAltimeter
            else -> null
        }

        // Fator da velocidade aprendido pelo GPS; vale na distância sem GPS e no percurso estimado
        val gpsNow = state.gps
        speedCalibrator.update(
            now, dtS, carSpeed, carReading?.timestamp, gpsNow?.speedKmh, gpsNow?.accuracyM, gpsNow?.timestamp,
            motion.yawDps.takeIf { motionFresh && motion.stage >= 1 }, fromCan, gpsNow?.speedAccuracyMps,
        )
        val factor = speedCalibrator.factorFor(fromCan) ?: profileSpeedFactor
        trip?.obdSpeedFactor = factor
        val speedCalSave = speedCalibrator.state.takeIf { speedCalibrator.changes != savedSpeedCal && now - lastSpeedCalSaveAt >= IMU_SAVE_MS }
            ?.also { savedSpeedCal = speedCalibrator.changes; lastSpeedCalSaveAt = now }

        // Percurso sem buracos: sem GPS, anda pela velocidade e pelo rumo da bússola e do giro
        var correction: DeadReckoning.Correction? = null
        if (gpsNow != null && gpsNow.timestamp != lastDeadGpsAt) {
            lastDeadGpsAt = gpsNow.timestamp
            correction = dead.onGps(gpsNow)
        }
        val estimate = dead.tick(
            now, dtS, carSpeed?.times(factor),
            compass.headingDeg.takeIf { compass.source != Compass.SOURCE_GPS },
            motion.yawDps.takeIf { motionFresh && motion.stage >= 1 },
        )

        // Motor ligado: RPM, tensão (qualquer fonte) ou vibração parado
        val peak = state.readings[Slcan.IMU_PEAK]
        if (peak != null && peak.timestamp != lastPeakAt && imuFresh) {
            lastPeakAt = peak.timestamp
            impacts.onPeak(peak.timestamp, peak.value, carSpeed?.times(prevFactor) ?: speed)
            if ((speed ?: gpsNow?.speedKmh ?: 0.0) < 1.0) vibration.addLast(peak.timestamp to peak.value) else vibration.clear()
        }
        while (vibration.isNotEmpty() && now - vibration.first().first > VIBRATION_WINDOW_MS) vibration.removeFirst()
        val vibrationG = vibration.takeIf { it.size >= 5 }?.map { it.second }?.sorted()?.let { it[it.size / 2] }
        val rpmAny = rpm ?: state.value(PhoneSensors.CAN_RPM, now)
        val espVolts = state.value(Slcan.ESP_BATT_V, now)
        val carVolts = state.value(PhoneSensors.CAN_VOLTAGE, now) ?: v(roles.batteryVolts)
        val engine = EngineVote.decide(rpmAny, listOfNotNull(carVolts, v(roles.batteryVolts), espVolts), vibrationG)

        // Eventos bruscos (limiares aprendidos deste motorista) e a nota de direção econômica
        val driveSpeed = carSpeed?.times(prevFactor) ?: speed
        val newEvents = if (motionReady) {
            driveEvents.update(now, driveSpeed, motion.accelG, motion.lateralG)
        } else {
            driveEvents.reset()
            emptyList()
        }
        newEvents.forEach { _ -> driveScore.onEvent() }
        // Impacto: fora da nota (não é jeito de dirigir), mas vai como evento da viagem e para o aviso por e-mail
        val impact = impacts.onSpeed(now, driveSpeed)
        driveScore.add(now, dtS, driveSpeed, rpmAny, engine.on)
        val styleSave = style.takeIf { it.changes != savedStyle && now - lastStyleSaveAt >= IMU_SAVE_MS }
            ?.also { savedStyle = it.changes; lastStyleSaveAt = now }?.state

        // Inclinação conferida pela subida medida na pressão
        slopeCheck.update(dtS, carSpeed?.times(factor) ?: gpsNow?.takeIf { now - it.timestamp < 3000 }?.speedKmh,
            alt?.baroAltitudeM, motion.slopePct.takeIf { motionFresh && motion.stage == 2 })
        // Temperatura de fora pela admissão
        ambient.update(dtS, v(roles.intakeTemp), v(roles.coolantTemp) ?: state.value(PhoneSensors.CAN_COOLANT, now), speed)
        // Bateria pelo ESP32, conferida com a da rede
        battery.update(espVolts, state.value(Slcan.ESP_BATT_REST, now), state.value(Slcan.ESP_BATT_LOWEST, now), carVolts, engine.on, dtS,
            crankLines = state.canInfo?.firmware?.let { firmwareAtLeast(it, 2, 4) })
        // Partida pela linha própria do ESP32 (firmware 2.4): uma por partida, guardada até a próxima
        state.readings[Slcan.ESP_CRANK_MIN]?.takeIf { it.timestamp >= createdAt }?.let { r ->
            val get = { id: String -> state.readings[id]?.takeIf { it.timestamp == r.timestamp }?.value }
            val peak = get(Slcan.ESP_CRANK_PEAK)
            val dur = get(Slcan.ESP_CRANK_S)
            val rec = get(Slcan.ESP_CRANK_RECOVER_S)
            if (peak != null && dur != null && rec != null) battery.onCrank(r.value, peak, dur, rec)
        }
        // Pré-diagnóstico: rotação e água da rede CAN quando houver (mais rápidas), pressão do ar da melhor fonte
        val flag = { id: String -> state.value(id, now)?.let { it >= 0.5 } }
        val healthIn =
            HealthMonitor.Input(
                now = now, dtS = dtS,
                rpm = state.value(PhoneSensors.CAN_RPM, now, 2000) ?: rpm,
                speedKmh = speed ?: state.value(roles.canSpeed, now),
                coolantC = v(roles.coolantTemp) ?: state.value(PhoneSensors.CAN_COOLANT, now),
                mapKpa = v(roles.map),
                throttlePct = tps,
                baroKpa = pressure?.takeIf { pressureFresh }?.value?.div(10.0)
                    ?: phonePressure?.takeIf { phonePressureFresh }?.value?.div(10.0)
                    ?: estimatedLoad.atmosphericKpa,
                volts = carVolts,
                acOn = flag(CAN_AC),
                loadsOn = flag(CAN_LIGHTS) == true || flag(CAN_DEFOG) == true,
                mapOffsetKpa = estimatedLoad.mapOffsetKpa,
                battRestV = battery.restForHealth,
                // Antes do firmware 1.7 o "menor" é uma leitura de 10 ms: pega o pico do motor de partida engatando
                // (7 a 9 V numa bateria boa), não a tensão sustentada da partida. Só vale do 1.7 em diante.
                battCrankV = battery.crankV.takeIf { firmwareAtLeast(state.canInfo?.firmware, 1, 7) },
                espBattV = espVolts,
                stftPct = v(roles.stft),
                lambdaPostV = v(roles.lambdaPostVoltage),
                intakeC = v(roles.intakeTemp),
                refuelAt = lastFuelUpAt,
                fuelRelearning = relearning,
                crankS = battery.crankS,
            )
        health.update(healthIn)
        ethanolHint?.update(healthIn.now, healthIn.rpm, healthIn.speedKmh, healthIn.coolantC, healthIn.throttlePct, healthIn.stftPct)

        val derived = DerivedMetrics(
            fuelLph = lph,
            instantKmPerL = instantKmL,
            tripKmPerL = tripKmL,
            tripFuelUsedL = trip?.fuelUsedL ?: 0.0,
            fuelRemainingL = fuelLevelL,
            recommendedGear = advice?.recommendedGear,
            estimatedGear = advice?.estimatedGear,
            shiftUp = advice?.shiftUp ?: false,
            estimatedLoadPct = loadPct,
            vacuumKpa = estimatedLoad.vacuumKpa,
            mapOffsetKpa = estimatedLoad.mapOffsetKpa,
            imuStage = if (motionFresh) motion.stage else null,
            accelG = motion.accelG.takeIf { motionFresh },
            lateralG = motion.lateralG.takeIf { motionFresh },
            slopePct = motion.slopePct.takeIf { motionFresh },
            impactG = motion.impactG.takeIf { motionFresh },
            bumps = motion.bumps,
            maxBrakeG = motion.maxBrakeG.takeIf { seenImu },
            maxAccelG = motion.maxAccelG.takeIf { seenImu },
            maxLateralG = motion.maxLateralG.takeIf { seenImu },
            pitchDeg = motion.pitchDeg.takeIf { motionFresh },
            rollDeg = motion.rollDeg.takeIf { motionFresh },
            yawDps = motion.yawDps.takeIf { motionFresh && motion.stage >= 1 },
            maxPitchDeg = motion.maxPitchDeg.takeIf { seenImu && motion.stage == 2 },
            maxRollDeg = motion.maxRollDeg.takeIf { seenImu && motion.stage == 2 },
            // Sem velocidade nova há tanto tempo quanto uma leitura velha, sem sentido
            driveState = motion.direction.takeIf { speed != null },
            imuAction = motion.action(now)?.name,
            headingDeg = compass.headingDeg,
            headingSource = compass.source,
            compassPct = compass.progressPct.takeIf { magFresh },
            compassReady = compass.ready,
            gyroBiasX = imu.gyroBiasDps?.get(0)?.takeIf { imuFresh },
            gyroBiasY = imu.gyroBiasDps?.get(1)?.takeIf { imuFresh },
            gyroBiasZ = imu.gyroBiasDps?.get(2)?.takeIf { imuFresh },
            phoneMountDeg = compass.phoneMountDeg,
            trimPitchDeg = imu.pitchTrimDeg.takeIf { it != 0.0 },
            trimRollDeg = imu.rollTrimDeg.takeIf { it != 0.0 },
            trimHeadingDeg = compass.headingTrimDeg.takeIf { it != 0.0 },
            altitudeM = alt?.altitudeM,
            altitudeTrend = alt?.trend,
            altitudeGps = alt?.calibrated ?: altimeter.calibrated,
            tripCost = fuelPricePerL?.let { it * fuelUsed },
            instantLph = sLph,
            ecoBand = ecoBand,
            movingS = stats.movingS,
            idleS = stats.idleS,
            idleFuelL = stats.idleFuelL,
            fuelCutKm = stats.fuelCutKm,
            avgMovingKmh = stats.avgMovingKmh,
            ecoPct = stats.ecoPct(),
            imuSource = if (usePhone) SOURCE_PHONE else if (imuFresh) SOURCE_ESP32 else null,
            pressureSource = if (pressureFresh) SOURCE_ESP32 else if (phonePressureFresh) SOURCE_PHONE else null,
            positionEstimated = estimate != null,
            estLatitude = estimate?.latitude,
            estLongitude = estimate?.longitude,
            estAccuracyM = estimate?.accuracyM?.toDouble(),
            estDistanceM = estimate?.distanceM,
            speedFactor = speedCalibrator.factor,
            imuTempC = chipTemp?.value,
            gyroTempComp = imu.tempCompensated && imuFresh,
            roughnessG = imu.roughnessG.takeIf { imuFresh },
            imuCalState = if (motionFresh) motion.calState else null,
            battGainAuto = battery.gainAuto,
            fuelSource = when (fuelPick?.source) { FuelSource.SOURCE_CAN -> FUEL_SOURCE_CAN; FuelSource.SOURCE_MAP -> FUEL_SOURCE_MAP; else -> null },
            veCellsPct = veLearner?.readyPct()?.takeIf { it > 0 },
            speedSource = if (carReading == null) null else if (fromCan) SPEED_SOURCE_CAN else SPEED_SOURCE_OBD,
            speedFactorKm = speedCalibrator.learnedKm,
            engineOn = engine.on,
            engineSource = engine.source,
            slopeBaroPct = slopeCheck.baroSlopePct,
            slopeDiffDeg = slopeCheck.differenceDeg,
            slopeSuspicious = slopeCheck.suspicious,
            ambientC = ambient.ambientC,
            ambientSource = ambient.source,
            battRestV = battery.restV,
            battCrankV = battery.crankV,
            battDiffV = battery.diffV,
            battRestSocPct = BatteryWatch.socPct(battery.restV),
            battCrankS = battery.crankS,
            battCrankAttempts = battery.crankAttempts.takeIf { it > 0 },
            battCrankRecoverS = battery.crankRecoverS,
            battCrankPeakV = battery.crankPeakV,
            fuelRelearnPct = relearn?.takeIf { it.active }?.progressPct,
        )

        val vars = VariableResolver { name ->
            when (name) {
                "gps_speed" -> state.gps?.takeIf { now - it.timestamp < 5000 }?.speedKmh ?: Double.NaN
                "fuel_lph" -> lph ?: Double.NaN
                "fuel_kml" -> instantKmL ?: Double.NaN
                "fuel_remaining_l" -> fuelLevelL ?: Double.NaN
                "fuel_range_km" -> fuelRangeKm() ?: Double.NaN
                "trip_distance_km" -> trip?.distanceKm ?: Double.NaN
                "dtc_confirmed_count" -> state.confirmedDtcs.size.toDouble()
                "dtc_pending_count" -> state.pendingDtcs.size.toDouble()
                else -> state.value(name, now) ?: Double.NaN
            }
        }
        val (alerts, raised) = alertEngine.evaluate(now, vars) { id ->
            val value = vars.resolve(id)
            if (value.isNaN()) "--" else formatValue(value, profile.outputs[id]?.decimals ?: if (id == "fuel_range_km") 0 else 1)
        }
        return Result(
            derived, alerts, raised, timedRuns, estimatedLoad.atmosphericKpa, imuSave, veTable = veSave, compassCalibration = compassSave,
            phoneImuCalibration = phoneImuSave, speedCalibration = speedCalSave, positionCorrection = correction,
            driveEvents = newEvents + listOfNotNull(impact),
            driveMetrics = driveScore.result(tripKmL, fuelUsed)?.metrics().orEmpty(),
            drivingStyle = styleSave,
        )
    }

    companion object {
        /** "1.7", "1.10"… ≥ [major].[minor]? Versão desconhecida conta como antiga. */
        fun firmwareAtLeast(version: String?, major: Int, minor: Int): Boolean {
            val p = version?.split('.')?.map { it.toIntOrNull() ?: return false } ?: return false
            val ma = p.getOrElse(0) { 0 }
            val mi = p.getOrElse(1) { 0 }
            return ma > major || (ma == major && mi >= minor)
        }

        /** Sem linha do sensor de movimento há tanto tempo, os valores somem da tela. */
        const val IMU_STALE_MS = 2000L
        /** Cada bloco do sensor de movimento (ESP32 e celular) é a média de 200 ms. */
        const val MOTION_BLOCK_S = 0.2
        const val IMU_SAVE_MS = 30_000L
        /** Velocidade da rede CAN mais velha que isto: volta para a do OBD. */
        const val CAN_SPEED_FRESH_MS = 1500L
        /** Consumo da injeção pela rede CAN (perfis com escuta) e quão velho ainda vale. */
        const val CAN_FUEL_LPH = "can_fuel_lph"
        const val CAN_FUEL_FRESH_MS = 1500L
        const val FUEL_SOURCE_CAN = 1
        const val FUEL_SOURCE_MAP = 2
        const val SPEED_SOURCE_OBD = 1
        const val SPEED_SOURCE_CAN = 2
        const val VIBRATION_WINDOW_MS = 3000L
        /** Sinais da rede CAN usados no pré-diagnóstico (nomes dos perfis com escuta). */
        const val CAN_AC = "can_ac"
        const val CAN_LIGHTS = "can_lights"
        const val CAN_DEFOG = "can_defog"
        const val SOURCE_ESP32 = "esp32"
        const val SOURCE_PHONE = "celular"

        fun formatValue(value: Double, decimals: Int): String =
            String.format(Locale.forLanguageTag("pt-BR"), "%.${decimals.coerceIn(0, 4)}f", value)
    }
}

/**
 * Consumo instantâneo por speed-density (MAP/RPM/IAT) ou MAF, com correção pelos fuel trims. [gasolineEthanolPct]: teor de
 * etanol anidro da gasolina C de hoje (null = o do perfil; ver [FuelSettings.gasolineFor]).
 */
class FuelCalculator(private val s: FuelSettings, gasolineEthanolPct: Double? = null) {

    /** Gasolina C usada nas contas, já com o teor de etanol de hoje. */
    val gasoline = s.gasolineFor(gasolineEthanolPct)

    private val decelCut = s.decelFuelCutCondition?.let { FormulaEvaluator.compile(it) }

    fun litersPerHour(
        rpm: Double?,
        mapKpa: Double?,
        iatC: Double?,
        mafGs: Double?,
        stftPct: Double?,
        ltftPct: Double?,
        ethanolPct: Double,
        vars: VariableResolver,
        /** false com o consumo da rede CAN chegando: o corte vem dela (b4 = 0), não da condição do perfil. */
        applyDecelCut: Boolean = true,
    ): Double? {
        if (rpm == null) return null
        if (rpm < 300) return 0.0                                    // motor desligado
        if (applyDecelCut && decelCut != null && FormulaEvaluator.truthy(decelCut.eval(vars))) return 0.0

        val airGs = when {
            s.method == "maf" && mafGs != null -> mafGs
            mapKpa != null -> {
                val iatK = (iatC ?: 25.0) + 273.15
                // m_ar [g/s] = P·V_cil·(RPM/120)·VE / (R·T)
                mapKpa * 1000.0 * (s.displacementL / 1000.0) * (rpm / 120.0) * s.volumetricEfficiency /
                    (R_AIR * iatK) * 1000.0
            }
            mafGs != null -> mafGs
            else -> return null
        }
        val (afr, density) = blend(ethanolPct)
        // Limita a correção: um PID de trim mal decodificado não pode zerar ou inverter o consumo.
        val trim = 1.0 + ((stftPct ?: 0.0) + (ltftPct ?: 0.0)).coerceIn(-MAX_TRIM_PCT, MAX_TRIM_PCT) / 100.0
        val fuelGs = airGs / afr * trim
        return fuelGs * 3600.0 / density
    }

    /** Mistura gasolina/etanol: AFR ponderado em massa, densidade ponderada em volume. */
    fun blend(ethanolPct: Double): Pair<Double, Double> {
        val g = gasoline
        val e = s.ethanol ?: return g.afr to g.densityGPerL
        val v = (ethanolPct / 100.0).coerceIn(0.0, 1.0)
        val massE = v * e.densityGPerL
        val massG = (1 - v) * g.densityGPerL
        val w = massE / (massE + massG)
        return (w * e.afr + (1 - w) * g.afr) to (massE + massG)
    }

    private companion object {
        const val R_AIR = 287.05 // J/(kg·K)
        const val MAX_TRIM_PCT = 30.0
    }
}

data class ShiftAdvice(val recommendedGear: Int?, val estimatedGear: Int?, val shiftUp: Boolean)

/** Indicador de troca de marcha baseado na tabela de velocidades econômicas do manual. */
class ShiftAdvisor(private val s: ShiftIndicatorSettings) {

    fun advise(speed: Double?, rpm: Double?, tps: Double?): ShiftAdvice {
        if (speed == null || speed < 3) return ShiftAdvice(if (speed != null) 1 else null, null, false)
        val recommended = 1 + s.upshiftSpeedsKmh.count { speed >= it }
        val estimated = estimateGear(speed, rpm)
        val lightLoad = tps == null || tps < s.maxTpsForHintPct
        val shiftUp = when {
            !lightLoad -> false
            estimated != null -> estimated < recommended
            // Sem relações calibradas: sugere subir se já passou do 1º limite e o giro está alto.
            rpm != null -> rpm > s.upshiftRpmHint && speed >= (s.upshiftSpeedsKmh.firstOrNull() ?: Double.MAX_VALUE)
            else -> false
        }
        return ShiftAdvice(recommended, estimated, shiftUp)
    }

    private fun estimateGear(speed: Double, rpm: Double?): Int? {
        if (s.gearKmhPer1000Rpm.isEmpty() || rpm == null || rpm < 900) return null
        val ratio = speed / (rpm / 1000.0)
        var best = -1
        var bestErr = Double.MAX_VALUE
        s.gearKmhPer1000Rpm.forEachIndexed { i, r ->
            val err = abs(ratio - r) / r
            if (err < bestErr) { bestErr = err; best = i }
        }
        return if (best >= 0 && bestErr <= s.gearMatchTolerance) best + 1 else null // embreagem/ponto morto
    }
}

/** Avalia as regras de alerta do perfil, com debounce (sustain_ms). */
class AlertEngine(private val rules: List<CompiledAlert>) {

    private val trueSince = HashMap<String, Long>()
    private val active = LinkedHashMap<String, ActiveAlert>()
    private val placeholder = Regex("\\{([A-Za-z_][A-Za-z0-9_]*)\\}")

    /** @return (alertas ativos ordenados por severidade, alertas que acabaram de disparar) */
    fun evaluate(
        now: Long,
        vars: VariableResolver,
        format: (String) -> String,
    ): Pair<List<ActiveAlert>, List<ActiveAlert>> {
        val raised = mutableListOf<ActiveAlert>()
        for (a in rules) {
            val id = a.rule.id
            if (FormulaEvaluator.truthy(a.condition.eval(vars))) {
                val since = trueSince.getOrPut(id) { now }
                if (now - since >= a.rule.sustainMs) {
                    val message = placeholder.replace(a.rule.message) { format(it.groupValues[1]) }
                    val existing = active[id]
                    val alert = ActiveAlert(id, a.level, message, existing?.since ?: now, a.rule.notify)
                    if (existing == null) raised += alert
                    active[id] = alert
                }
            } else {
                trueSince.remove(id)
                active.remove(id)
            }
        }
        val sorted = active.values.sortedWith(compareByDescending<ActiveAlert> { it.level }.thenBy { it.since })
        return sorted to raised
    }
}

/** Estatísticas de viagem acumuladas em memória e persistidas periodicamente na tabela `trips`. */
class TripAccumulator(
    val tripId: Long,
    val startTime: Long,
    val profileId: String,
    /** Ver VehicleProfile.obdSpeedFactor: só afeta a distância integrada pela velocidade da ECU. Trocado pelo aprendido. */
    obdSpeedFactor: Double = 1.0,
    val vehicleId: String = "v1",
    /** Distância em metros entre dois fixes (trocável nos testes, onde o Location do Android não calcula). */
    private val distanceM: (GpsFix, GpsFix) -> Double = { a, b ->
        val out = FloatArray(1)
        Location.distanceBetween(a.latitude, a.longitude, b.latitude, b.longitude, out)
        out[0].toDouble()
    },
) {

    @Volatile var obdSpeedFactor: Double = obdSpeedFactor

    var distanceKm = 0.0; private set
    var maxSpeedKmh = 0.0; private set
    var maxRpm = 0.0; private set
    var maxCoolantC: Double? = null; private set
    var minVoltage: Double? = null; private set
    var fuelUsedL = 0.0; private set
    /** Uso do motor para a vida do óleo (segundos com o motor ligado; ver OilLife). */
    var engineS = 0.0; private set
    var idleS = 0.0; private set
    var coldS = 0.0; private set
    var highRpmS = 0.0; private set
    /** Comparativo de combustíveis: tempo com o motor e o ar ligados (só se o ar foi lido) e km a 60 km/h ou mais. */
    var acS = 0.0; private set
    private var acKnown = false
    var fastKm = 0.0; private set

    private var lastFix: GpsFix? = null
    private var lastGoodFixAt = 0L

    /** Continua os totais de uma viagem retomada (ver CapturePolicy.tripToResume). */
    @Synchronized
    fun restore(e: TripEntity) {
        distanceKm = e.distanceKm
        maxSpeedKmh = e.maxSpeedKmh
        maxRpm = e.maxRpm
        maxCoolantC = e.maxCoolantC
        minVoltage = e.minVoltage
        fuelUsedL = e.fuelUsedL
        engineS = e.engineS
        idleS = e.idleS
        coldS = e.coldS
        highRpmS = e.highRpmS
        acS = e.acS ?: 0.0
        acKnown = e.acS != null
        fastKm = e.fastKm ?: 0.0
    }

    @Synchronized
    fun onGpsFix(fix: GpsFix) {
        if (fix.accuracyM > MAX_GPS_ACCURACY_M) return
        val prev = lastFix
        lastFix = fix
        lastGoodFixAt = fix.timestamp
        if (prev == null || (fix.speedKmh ?: 0.0) < 2.0) return
        val m = distanceM(prev, fix)
        val dtS = (fix.timestamp - prev.timestamp) / 1000.0
        // Descarta saltos impossíveis (> 250 km/h entre dois fixes).
        if (dtS > 0 && m / dtS < 70) distanceKm += m / 1000.0
    }

    @Synchronized
    fun onTick(
        now: Long,
        dtS: Double,
        obdSpeed: Double?,
        gpsSpeed: Double?,
        rpm: Double?,
        coolant: Double?,
        volts: Double?,
        fuelLph: Double?,
        /** Velocidade para a distância sem GPS (rede CAN do painel ou OBD), sem fator; [obdSpeedFactor] é o dela. */
        distanceSpeed: Double? = obdSpeed,
        /** Ar-condicionado ligado (rede CAN do painel); null = sem a leitura. */
        acOn: Boolean? = null,
    ) {
        // Sem GPS confiável recente, integra a velocidade do carro. O último fix sai de cena: quando o GPS voltar, a reta
        // dele até o novo fix não entra de novo (o trecho já foi contado pela velocidade; antes, depois de um túnel ou
        // garagem, ele entrava duas vezes). Sem a velocidade do carro, a reta continua sendo a única medida do buraco.
        if (now - lastGoodFixAt > 5000 && distanceSpeed != null) {
            distanceKm += distanceSpeed * obdSpeedFactor * dtS / 3600.0
            lastFix = null
        }
        (obdSpeed ?: gpsSpeed)?.let { if (it > maxSpeedKmh) maxSpeedKmh = it }
        rpm?.let { if (it > maxRpm) maxRpm = it }
        coolant?.let { c -> if (maxCoolantC == null || c > maxCoolantC!!) maxCoolantC = c }
        volts?.takeIf { it > 6.0 }?.let { u -> if (minVoltage == null || u < minVoltage!!) minVoltage = u }
        fuelLph?.let { fuelUsedL += it * dtS / 3600.0 }
        if (rpm != null && rpm > OilLife.ENGINE_ON_RPM && dtS > 0 && dtS <= MAX_USAGE_DT_S) {
            engineS += dtS
            val speed = obdSpeed ?: distanceSpeed ?: gpsSpeed
            if (speed != null && speed < OilLife.IDLE_MAX_KMH) idleS += dtS
            if (coolant != null && coolant < OilLife.COLD_BELOW_C) coldS += dtS
            if (rpm >= OilLife.HIGH_RPM) highRpmS += dtS
            acOn?.let { acKnown = true; if (it) acS += dtS }
            // Km rápidos pela velocidade de verdade (a do carro com o fator), como a distância; sem ela, a do GPS
            val real = distanceSpeed?.times(obdSpeedFactor) ?: gpsSpeed
            if (real != null && real >= FuelComparison.FAST_KMH) fastKm += real * dtS / 3600.0
        }
    }

    @Synchronized
    fun toEntity(endTime: Long? = null, endReason: String? = null) = TripEntity(
        id = tripId,
        profileId = profileId,
        startTime = startTime,
        endTime = endTime,
        distanceKm = distanceKm,
        maxSpeedKmh = maxSpeedKmh,
        maxRpm = maxRpm,
        maxCoolantC = maxCoolantC,
        minVoltage = minVoltage,
        fuelUsedL = fuelUsedL,
        endReason = endReason,
        engineS = engineS,
        idleS = idleS,
        coldS = coldS,
        highRpmS = highRpmS,
        acS = acS.takeIf { acKnown },
        fastKm = fastKm,
        vehicleId = vehicleId,
    )

    private companion object {
        const val MAX_GPS_ACCURACY_M = 25f
        /** Intervalo maior entre dois ticks (app parado em segundo plano) não conta no uso do motor. */
        const val MAX_USAGE_DT_S = 30.0
    }
}
