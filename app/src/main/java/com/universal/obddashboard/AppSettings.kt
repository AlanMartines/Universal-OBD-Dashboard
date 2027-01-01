package com.universal.obddashboard

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit
import com.universal.obddashboard.obd.DashboardOverride
import com.universal.obddashboard.obd.DashboardSettings
import com.universal.obddashboard.obd.LoadedProfile
import com.universal.obddashboard.obd.ProfileParser
import com.universal.obddashboard.obd.UserAlarm
import com.universal.obddashboard.remote.DashPrefs
import com.universal.obddashboard.telemetry.ImuMotion
import com.universal.obddashboard.telemetry.TimedRun
import com.universal.obddashboard.telemetry.TripMark
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
data class TimedRunRecord(
    val best: Double,
    val last: Double,
    val at: Long,
    /** Frenagem (100-0): distância da melhor e da última, em metros. */
    val bestM: Double? = null,
    val lastM: Double? = null,
)

/** Preferências do usuário (perfil ativo, combustível, gatilhos Bluetooth). */
object AppSettings {

    private const val FILE = "obd_dashboard_settings"
    private const val KEY_PROFILE = "selected_profile"
    private const val KEY_ETHANOL_PCT = "ethanol_pct"
    private const val KEY_GASOLINE_ETHANOL_PCT = "gasoline_ethanol_pct"
    private const val KEY_EXTRA_TRIGGERS = "extra_trigger_devices"
    private const val KEY_ADAPTER_NAMES = "adapter_device_names"
    private const val KEY_FUEL_LEVEL = "fuel_level_l"
    private const val KEY_FUEL_LEVEL_AT = "fuel_level_updated_at"
    private const val KEY_FUEL_LEVEL_MANUAL_AT = "fuel_level_manual_at"
    private const val KEY_DIAGNOSTICS = "diagnostic_recording"
    private const val KEY_IDLE_TIMEOUT_MIN = "idle_timeout_min"
private const val KEY_ALERT_VOICE = "alert_voice"
private const val KEY_ALERT_VOICE_ENGINE = "alert_voice_engine"
private const val KEY_ALERT_VOICE_NAME = "alert_voice_name"
private const val KEY_ALERT_VOICE_RATE = "alert_voice_rate"
private const val KEY_ALERT_VOICE_LEAD = "alert_voice_lead"
private const val KEY_ALERT_VOICE_OUTPUT = "alert_voice_output"
    private const val KEY_RESUME_WINDOW_MIN = "resume_window_min"
    private const val KEY_LAST_SCAN_PREFIX = "last_scan_at_"
    private const val KEY_DIAG_TRIP_ID = "diag_trip_id"
    private const val KEY_DIAG_FILE = "diag_file"
    private const val KEY_ODOMETER_KM = "odometer_ref_km"
    private const val KEY_ODOMETER_SINCE = "odometer_ref_since"
    private const val KEY_TRIP_MARK_PREFIX = "trip_mark_"
    const val MARK_TRIP_A = "a"
    const val MARK_FUEL_UP = "fuel"
    private const val KEY_FUEL_CORR_PREFIX = "fuel_correction_"
    private const val KEY_FUEL_CORR_SINCE_PREFIX = "fuel_correction_since_"
    /** Correção do consumo própria do etanol (tanque com metade ou mais de etanol da bomba), por veículo. */
    private const val KEY_FUEL_CORR_E = "fuel_correction_ethanol"
    private const val KEY_FUEL_CORR_E_SINCE = "fuel_correction_ethanol_since"
    private const val KEY_DASHBOARD_PREFIX = "dashboard_"
    private const val KEY_USER_ALARMS_PREFIX = "user_alarms_"
    private const val KEY_TIMED_RUNS_PREFIX = "timed_runs_"
    private const val KEY_DRIVING_STYLE = "driving_style_"
    private const val KEY_ATMOSPHERIC_KPA = "atmospheric_kpa"
    private const val KEY_IMU_CALIBRATION = "imu_calibration"
    private const val KEY_PHONE_IMU_CALIBRATION = "phone_imu_calibration"
    private const val KEY_SPEED_CALIBRATION = "speed_calibration_"
    private const val KEY_VE_TABLE = "ve_table_"
    /** Quando o fator da velocidade foi reaprendido: a sugestão do histórico só usa leituras depois disso. */
    private const val KEY_SPEED_RESET_AT = "speed_reset_at_"
    private const val KEY_BATTERY_CALIBRATION = "battery_calibration_"
    private const val KEY_HEALTH = "health_"
    private const val KEY_COMPASS_CALIBRATION = "compass_calibration"
    private const val KEY_CAN_ADAPTER = "can_adapter_names"
    /** Firmware do ESP32 do veículo (versão vista, atualização pelo app e a última tentativa), em JSON. */
    private const val KEY_ESP32_FIRMWARE = "esp32_firmware"
    private const val KEY_TPMS = "tpms_config"
    private const val KEY_TPMS_HISTORY = "tpms_history"
    /** Senha do Bluetooth da escuta (firmware 2.7), por veículo. É uma chave: fica fora do backup ([BACKUP_EXCLUDED_PREFIXES]). */
    private const val KEY_ESP32_SENHA = "esp32_senha"
    /** Última situação da senha dita pelo ESP32 ("padrao" ou "propria"), por veículo; vai no backup (não é a senha). */
    private const val KEY_ESP32_SENHA_VISTA = "esp32_senha_vista"
    /** Ajustes que são chaves e não entram no backup completo (como a chave da IA). */
    val BACKUP_EXCLUDED_PREFIXES = listOf("$KEY_ESP32_SENHA@")
    private const val KEY_SENSOR_TRIMS = "sensor_trims"
    private const val KEY_DASH_PREFS = "dash_prefs"
    /** Zonas de privacidade (JSON), da pessoa e não do veículo: valem para todos. */
    private const val KEY_PRIVACY_ZONES = "privacy_zones"

    /** Chave do ajuste no veículo selecionado (ver [Vehicles]). */
    private fun sk(context: Context, key: String) = Vehicles.scopedKey(key, vid(context))

    private fun vid(context: Context) = Vehicles.selectedId(context)

    private fun prefs(context: Context): SharedPreferences =
        context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    /** Zonas de privacidade: o que sai do celular (painel, exportações) perde a posição dentro delas. Vão no backup. */
    fun privacyZones(context: Context): List<com.universal.obddashboard.privacy.PrivacyZone> =
        com.universal.obddashboard.privacy.PrivacyZones.decode(prefs(context).getString(KEY_PRIVACY_ZONES, null))

    fun setPrivacyZones(context: Context, zones: List<com.universal.obddashboard.privacy.PrivacyZone>) =
        prefs(context).edit { putString(KEY_PRIVACY_ZONES, com.universal.obddashboard.privacy.PrivacyZones.encode(zones)) }

    /** Tema, dia/noite e cor dos mostradores escolhidos na tela; vão ao painel web com a leitura ao vivo. */
    fun dashPrefs(context: Context): DashPrefs? = DashPrefs.parse(prefs(context).getString(KEY_DASH_PREFS, null))

    fun setDashPrefs(context: Context, value: DashPrefs) =
        prefs(context).edit { putString(KEY_DASH_PREFS, value.encode()) }

    /** Mostradores do perfil com o que o usuário ajustou para ele. */
    fun dashboard(context: Context, loaded: LoadedProfile): DashboardSettings =
        DashboardOverride.decode(prefs(context).getString(KEY_DASHBOARD_PREFIX + vid(context), null))
            ?.applyTo(loaded.profile.dashboard) ?: loaded.profile.dashboard

    fun hasDashboardOverride(context: Context): Boolean =
        prefs(context).contains(KEY_DASHBOARD_PREFIX + vid(context))

    fun setDashboardOverride(context: Context, override: DashboardOverride) =
        prefs(context).edit { putString(KEY_DASHBOARD_PREFIX + vid(context), override.encode()) }

    fun clearDashboardOverride(context: Context) =
        prefs(context).edit { remove(KEY_DASHBOARD_PREFIX + vid(context)) }

    fun userAlarms(context: Context): List<UserAlarm> =
        UserAlarm.decode(prefs(context).getString(KEY_USER_ALARMS_PREFIX + vid(context), null))

    fun setUserAlarms(context: Context, alarms: List<UserAlarm>) =
        prefs(context).edit { putString(KEY_USER_ALARMS_PREFIX + vid(context), UserAlarm.encode(alarms)) }

    /** Última pressão atmosférica medida: vale ao ligar o app com o motor já em funcionamento. */
    /** Orientação aprendida do sensor de movimento do ESP32 (LSM6DS3); vai no backup com os outros ajustes. */
    // O módulo fica preso num carro: desde 12/2026 a orientação e a bússola são guardadas por veículo. A chave antiga
    // (sem veículo) ainda é lida enquanto o veículo não tiver a própria, e é apagada junto ao esquecer.
    fun imuCalibration(context: Context, vehicleId: String = Vehicles.selectedId(context)): ImuMotion.Calibration? =
        ImuMotion.Calibration.decode(prefs(context).getString(KEY_IMU_CALIBRATION + "_" + vehicleId, null) ?: prefs(context).getString(KEY_IMU_CALIBRATION, null))

    fun setImuCalibration(context: Context, cal: ImuMotion.Calibration, vehicleId: String = Vehicles.selectedId(context)) {
        prefs(context).edit { putString(KEY_IMU_CALIBRATION + "_" + vehicleId, cal.encode()) }
    }

    /** Tabela da bússola (magnetômetro do ESP32 contra o rumo do GPS); também vai no backup. */
    fun compassCalibration(context: Context, vehicleId: String = Vehicles.selectedId(context)): com.universal.obddashboard.telemetry.Compass.Calibration? =
        com.universal.obddashboard.telemetry.Compass.Calibration.decode(
            prefs(context).getString(KEY_COMPASS_CALIBRATION + "_" + vehicleId, null) ?: prefs(context).getString(KEY_COMPASS_CALIBRATION, null),
        )

    fun setCompassCalibration(context: Context, cal: com.universal.obddashboard.telemetry.Compass.Calibration, vehicleId: String = Vehicles.selectedId(context)) {
        prefs(context).edit { putString(KEY_COMPASS_CALIBRATION + "_" + vehicleId, cal.encode()) }
    }

    fun clearImuCalibration(context: Context, vehicleId: String = Vehicles.selectedId(context)) = prefs(context).edit {
        remove(KEY_IMU_CALIBRATION); remove(KEY_IMU_CALIBRATION + "_" + vehicleId); remove(KEY_PHONE_IMU_CALIBRATION)
    }

    /** Orientação do celular no suporte (reserva do sensor de movimento do ESP32); vai no backup. */
    fun phoneImuCalibration(context: Context): ImuMotion.Calibration? =
        ImuMotion.Calibration.decode(prefs(context).getString(KEY_PHONE_IMU_CALIBRATION, null))

    fun setPhoneImuCalibration(context: Context, cal: ImuMotion.Calibration) {
        prefs(context).edit { putString(KEY_PHONE_IMU_CALIBRATION, cal.encode()) }
    }

    /** Somas do fator da velocidade aprendido pelo GPS, por veículo; vai no backup. */
    fun speedCalibration(context: Context, vehicleId: String): com.universal.obddashboard.telemetry.SpeedCalibrator.State? =
        com.universal.obddashboard.telemetry.SpeedCalibrator.State.decode(prefs(context).getString(KEY_SPEED_CALIBRATION + vehicleId, null))

    fun setSpeedCalibration(context: Context, vehicleId: String, st: com.universal.obddashboard.telemetry.SpeedCalibrator.State) {
        prefs(context).edit { putString(KEY_SPEED_CALIBRATION + vehicleId, st.encode()) }
    }

    fun clearSpeedCalibration(context: Context, vehicleId: String) = prefs(context).edit { remove(KEY_SPEED_CALIBRATION + vehicleId) }

    /** Tabela de eficiência volumétrica aprendida contra a injeção (VeLearner.encode), por veículo; vai no backup. */
    fun veTable(context: Context, vehicleId: String): String? = prefs(context).getString(KEY_VE_TABLE + vehicleId, null)
    fun setVeTable(context: Context, vehicleId: String, encoded: String) = prefs(context).edit { putString(KEY_VE_TABLE + vehicleId, encoded) }

    fun speedResetAt(context: Context, vehicleId: String): Long = prefs(context).getLong(KEY_SPEED_RESET_AT + vehicleId, 0L)

    fun setSpeedResetAt(context: Context, vehicleId: String, at: Long) = prefs(context).edit { putLong(KEY_SPEED_RESET_AT + vehicleId, at) }

    /** Pré-diagnóstico do veículo: últimas viagens de cada checagem e o último estado da central; vai no backup. */
    fun health(context: Context, vehicleId: String): com.universal.obddashboard.telemetry.HealthHistory =
        com.universal.obddashboard.telemetry.HealthHistory.decode(prefs(context).getString(KEY_HEALTH + vehicleId, null))

    fun setHealth(context: Context, vehicleId: String, h: com.universal.obddashboard.telemetry.HealthHistory) {
        prefs(context).edit { putString(KEY_HEALTH + vehicleId, h.encode()) }
    }

    fun clearHealth(context: Context, vehicleId: String) = prefs(context).edit { remove(KEY_HEALTH + vehicleId) }

    fun clearCompassCalibration(context: Context, vehicleId: String = Vehicles.selectedId(context)) = prefs(context).edit {
        remove(KEY_COMPASS_CALIBRATION); remove(KEY_COMPASS_CALIBRATION + "_" + vehicleId)
    }

    /** Calibração da bateria lida pelo ESP32 (multímetro ÷ leitura), do veículo selecionado; entra no backup. */
    fun batteryCalibration(context: Context): com.universal.obddashboard.telemetry.BatteryCalibration? =
        com.universal.obddashboard.telemetry.BatteryCalibration.decode(prefs(context).getString(KEY_BATTERY_CALIBRATION + vid(context), null))

    fun setBatteryCalibration(context: Context, c: com.universal.obddashboard.telemetry.BatteryCalibration?) = prefs(context).edit {
        if (c == null) remove(KEY_BATTERY_CALIBRATION + vid(context)) else putString(KEY_BATTERY_CALIBRATION + vid(context), c.encode())
    }

    /** Ajuste fino à mão dos sensores do ESP32; do módulo, como as calibrações acima, e também vai no backup. */
    fun sensorTrims(context: Context): com.universal.obddashboard.telemetry.SensorTrims =
        com.universal.obddashboard.telemetry.SensorTrims.decode(prefs(context).getString(KEY_SENSOR_TRIMS, null))

    fun setSensorTrims(context: Context, t: com.universal.obddashboard.telemetry.SensorTrims) =
        prefs(context).edit { putString(KEY_SENSOR_TRIMS, t.encode()) }

    fun atmosphericKpa(context: Context): Double? =
        prefs(context).getFloat(KEY_ATMOSPHERIC_KPA, Float.NaN).toDouble().takeUnless { it.isNaN() }

    fun setAtmosphericKpa(context: Context, kpa: Double) {
        if (atmosphericKpa(context) != kpa) prefs(context).edit { putFloat(KEY_ATMOSPHERIC_KPA, kpa.toFloat()) }
    }

    /** Melhor e último tempo por faixa, em JSON: {"0-100":{"best":14.2,"last":15.1,"at":0}}. */
    fun timedRuns(context: Context): Map<String, TimedRunRecord> =
        prefs(context).getString(KEY_TIMED_RUNS_PREFIX + vid(context), null)
            ?.let { runCatching { Json.decodeFromString<Map<String, TimedRunRecord>>(it) }.getOrNull() }.orEmpty()

    fun recordTimedRun(context: Context, run: TimedRun, now: Long) {
        val all = timedRuns(context).toMutableMap()
        all[run.band] = bestOf(all[run.band], run, now)
        prefs(context).edit { putString(KEY_TIMED_RUNS_PREFIX + vid(context), Json.encodeToString(all.toMap())) }
    }

    /** Melhor e última de uma faixa: na frenagem vale a menor distância; nas demais, o menor tempo. */
    fun bestOf(old: TimedRunRecord?, run: TimedRun, now: Long): TimedRunRecord {
        val better = old == null || if (run.distanceM != null && old.bestM != null) run.distanceM < old.bestM else run.seconds < old.best
        return if (better) {
            TimedRunRecord(run.seconds, run.seconds, now, run.distanceM, run.distanceM)
        } else {
            TimedRunRecord(old!!.best, run.seconds, now, old.bestM, run.distanceM)
        }
    }

    /** Jeito de dirigir aprendido (limiares dos eventos bruscos), por veículo; vai no backup. */
    fun drivingStyle(context: Context, vehicleId: String): com.universal.obddashboard.telemetry.DrivingStyle.State? =
        com.universal.obddashboard.telemetry.DrivingStyle.decode(prefs(context).getString(KEY_DRIVING_STYLE + vehicleId, null))

    fun setDrivingStyle(context: Context, vehicleId: String, st: com.universal.obddashboard.telemetry.DrivingStyle.State) {
        prefs(context).edit { putString(KEY_DRIVING_STYLE + vehicleId, com.universal.obddashboard.telemetry.DrivingStyle.encode(st)) }
    }

    fun clearTimedRuns(context: Context) =
        prefs(context).edit { remove(KEY_TIMED_RUNS_PREFIX + vid(context)) }

    /** Adaptador de escuta CAN (ESP32) do veículo: nome ou MAC. Vazio = sem escuta. */
    fun canAdapterNames(context: Context): List<String> = csv(prefs(context).getString(sk(context, KEY_CAN_ADAPTER), null))

    fun setCanAdapterNames(context: Context, csv: String) =
        prefs(context).edit { putString(sk(context, KEY_CAN_ADAPTER), csv.trim()) }

    /** O que o app lembra do firmware do ESP32 do veículo; vai no backup. */
    fun esp32Firmware(context: Context, vehicleId: String = vid(context)): com.universal.obddashboard.can.ota.OtaMemory =
        com.universal.obddashboard.can.ota.OtaMemory.decode(prefs(context).getString(Vehicles.scopedKey(KEY_ESP32_FIRMWARE, vehicleId), null))

    fun setEsp32Firmware(context: Context, vehicleId: String, m: com.universal.obddashboard.can.ota.OtaMemory) =
        prefs(context).edit { putString(Vehicles.scopedKey(KEY_ESP32_FIRMWARE, vehicleId), m.encode()) }

    /** Pressão dos pneus deste veículo (sensores pareados, unidade e calibragem); vai no backup. */
    fun tpmsConfig(context: Context, vehicleId: String = vid(context)): com.universal.obddashboard.tpms.TpmsConfig =
        com.universal.obddashboard.tpms.TpmsConfig.decode(prefs(context).getString(Vehicles.scopedKey(KEY_TPMS, vehicleId), null))

    fun setTpmsConfig(context: Context, c: com.universal.obddashboard.tpms.TpmsConfig, vehicleId: String = vid(context)) =
        prefs(context).edit { putString(Vehicles.scopedKey(KEY_TPMS, vehicleId), c.encode()) }

    /** Pressão a frio dos sensores ao longo dos dias (vazamento lento); vai no backup. */
    fun tpmsHistory(context: Context, vehicleId: String = vid(context)): com.universal.obddashboard.tpms.TpmsHistory =
        com.universal.obddashboard.tpms.TpmsHistory.decode(prefs(context).getString(Vehicles.scopedKey(KEY_TPMS_HISTORY, vehicleId), null))

    fun setTpmsHistory(context: Context, h: com.universal.obddashboard.tpms.TpmsHistory, vehicleId: String = vid(context)) =
        prefs(context).edit { putString(Vehicles.scopedKey(KEY_TPMS_HISTORY, vehicleId), h.encode()) }

    /** Senha que o app manda ao ESP32 da escuta do veículo; a de fábrica ([EscutaSenha.PADRAO]) se nunca foi trocada. */
    fun esp32Senha(context: Context, vehicleId: String = vid(context)): String =
        prefs(context).getString(Vehicles.scopedKey(KEY_ESP32_SENHA, vehicleId), null)
            ?.takeIf { com.universal.obddashboard.can.EscutaSenha.valida(it) } ?: com.universal.obddashboard.can.EscutaSenha.PADRAO

    /** Grava a senha do veículo (gravação síncrona: logo depois da troca no ESP32, o app pode cair). */
    fun setEsp32Senha(context: Context, vehicleId: String, senha: String) {
        require(com.universal.obddashboard.can.EscutaSenha.valida(senha)) { "Senha fora do formato" }
        prefs(context).edit(commit = true) { putString(Vehicles.scopedKey(KEY_ESP32_SENHA, vehicleId), senha) }
    }

    /** O ESP32 disse que a senha é a de fábrica (true), própria (false), ou ainda não disse (null). */
    fun esp32SenhaPadraoVista(context: Context, vehicleId: String = vid(context)): Boolean? =
        when (prefs(context).getString(Vehicles.scopedKey(KEY_ESP32_SENHA_VISTA, vehicleId), null)) {
            "padrao" -> true
            "propria" -> false
            else -> null
        }

    fun setEsp32SenhaPadraoVista(context: Context, vehicleId: String, padrao: Boolean) {
        val v = if (padrao) "padrao" else "propria"
        val key = Vehicles.scopedKey(KEY_ESP32_SENHA_VISTA, vehicleId)
        if (prefs(context).getString(key, null) != v) prefs(context).edit { putString(key, v) }
    }

    fun selectedProfileId(context: Context): String =
        prefs(context).getString(KEY_PROFILE, null) ?: ProfileParser.DEFAULT_PROFILE_ID

    /** % (em volume) de etanol hidratado no tanque — define a estequiometria do cálculo de consumo. */
    fun ethanolPercent(context: Context, default: Double): Double =
        prefs(context).getFloat(sk(context, KEY_ETHANOL_PCT), Float.NaN).toDouble().takeUnless { it.isNaN() } ?: default

    fun setEthanolPercent(context: Context, pct: Double) =
        prefs(context).edit { putFloat(sk(context, KEY_ETHANOL_PCT), pct.coerceIn(0.0, 100.0).toFloat()) }

    /** % de etanol anidro na gasolina C vendida hoje (o governo muda: E30, E32…); null = o do perfil. */
    fun gasolineEthanolPercent(context: Context): Double? =
        prefs(context).getFloat(sk(context, KEY_GASOLINE_ETHANOL_PCT), Float.NaN).toDouble().takeUnless { it.isNaN() }

    /** null volta ao do perfil. */
    fun setGasolineEthanolPercent(context: Context, pct: Double?) = prefs(context).edit {
        if (pct == null) remove(sk(context, KEY_GASOLINE_ETHANOL_PCT))
        else putFloat(sk(context, KEY_GASOLINE_ETHANOL_PCT), pct.coerceIn(GASOLINE_ETHANOL_MIN, GASOLINE_ETHANOL_MAX).toFloat())
    }

    /** Faixa da Lei 14.993/2024 com folga (22 a 35 % hoje). */
    const val GASOLINE_ETHANOL_MIN = 0.0
    const val GASOLINE_ETHANOL_MAX = 40.0

    /**
     * Nomes/MACs do adaptador OBD. Vazio = usa adapter.device_names do perfil.
     */
    fun adapterNames(context: Context, profileDefaults: List<String>): List<String> =
        csv(prefs(context).getString(sk(context, KEY_ADAPTER_NAMES), null)).ifEmpty { profileDefaults }

    fun setAdapterNames(context: Context, csv: String) =
        prefs(context).edit { putString(sk(context, KEY_ADAPTER_NAMES), csv) }

    /**
     * Dispositivos extras que, ao conectar, iniciam a captura (ex.: a central multimídia do carro).
     * Necessário porque o adaptador ELM327 é passivo: ele não "se conecta" sozinho ao telefone.
     */
    fun extraTriggerDevices(context: Context): List<String> =
        csv(prefs(context).getString(sk(context, KEY_EXTRA_TRIGGERS), null))

    fun setExtraTriggerDevices(context: Context, csv: String) =
        prefs(context).edit { putString(sk(context, KEY_EXTRA_TRIGGERS), csv) }

    /** Nível estimado de combustível (L), ou null se o usuário nunca informou um abastecimento. */
    fun fuelLevel(context: Context): Double? =
        prefs(context).getFloat(sk(context, KEY_FUEL_LEVEL), Float.NaN).toDouble().takeUnless { it.isNaN() }

    fun setFuelLevel(context: Context, liters: Double) =
        prefs(context).edit {
            putFloat(sk(context, KEY_FUEL_LEVEL), liters.coerceAtLeast(0.0).toFloat())
            putLong(sk(context, KEY_FUEL_LEVEL_AT), System.currentTimeMillis())
        }

    /** Quando a pessoa informou o nível (abastecimento ou ajuste): o ponteiro atrasado do painel não o desfaz. */
    fun fuelLevelManualAt(context: Context): Long? =
        prefs(context).getLong(sk(context, KEY_FUEL_LEVEL_MANUAL_AT), 0L).takeIf { it > 0 }

    fun markFuelLevelManual(context: Context, at: Long = System.currentTimeMillis()) =
        prefs(context).edit { putLong(sk(context, KEY_FUEL_LEVEL_MANUAL_AT), at) }

    /** Fator sobre o consumo calculado pelo perfil, calibrado com abastecimentos; [since] = quando mudou. */
    data class FuelCorrection(val factor: Double, val since: Long)

    fun fuelCorrection(context: Context): FuelCorrection {
        val p = prefs(context)
        return FuelCorrection(
            p.getFloat(KEY_FUEL_CORR_PREFIX + vid(context), 1f).toDouble(),
            p.getLong(KEY_FUEL_CORR_SINCE_PREFIX + vid(context), 0L),
        )
    }

    fun setFuelCorrection(context: Context, factor: Double, now: Long = System.currentTimeMillis()) =
        prefs(context).edit {
            putFloat(KEY_FUEL_CORR_PREFIX + vid(context), factor.toFloat())
            putLong(KEY_FUEL_CORR_SINCE_PREFIX + vid(context), now)
        }

    private const val KEY_ETHANOL_HINT = "ethanol_hint"

    /** Última pista do % de etanol medida depois de um abastecimento (por veículo). */
    fun ethanolHint(context: Context): com.universal.obddashboard.telemetry.EthanolHint.Result? = runCatching {
        val o = org.json.JSONObject(prefs(context).getString(sk(context, KEY_ETHANOL_HINT), null) ?: return null)
        com.universal.obddashboard.telemetry.EthanolHint.Result(
            o.getLong("refuelAt"), o.getDouble("shift"), o.getDouble("expected"), o.getDouble("informed"),
            o.getDouble("estimated"), o.getInt("samples"),
        )
    }.getOrNull()

    fun setEthanolHint(context: Context, r: com.universal.obddashboard.telemetry.EthanolHint.Result) = prefs(context).edit {
        putString(
            sk(context, KEY_ETHANOL_HINT),
            org.json.JSONObject().put("refuelAt", r.refuelAt).put("shift", r.shiftPct).put("expected", r.expectedPct)
                .put("informed", r.informedPct).put("estimated", r.estimatedPct).put("samples", r.samples).toString(),
        )
    }

    /** Correção própria do etanol; null = ainda não calibrada (vale a da gasolina, [fuelCorrection]). */
    fun fuelCorrectionEthanol(context: Context): FuelCorrection? {
        val p = prefs(context)
        val key = sk(context, KEY_FUEL_CORR_E)
        if (!p.contains(key)) return null
        return FuelCorrection(p.getFloat(key, 1f).toDouble(), p.getLong(sk(context, KEY_FUEL_CORR_E_SINCE), 0L))
    }

    /** [factor] null volta a seguir a correção da gasolina. */
    fun setFuelCorrectionEthanol(context: Context, factor: Double?, now: Long = System.currentTimeMillis()) =
        prefs(context).edit {
            if (factor == null) {
                remove(sk(context, KEY_FUEL_CORR_E))
                remove(sk(context, KEY_FUEL_CORR_E_SINCE))
            } else {
                putFloat(sk(context, KEY_FUEL_CORR_E), factor.toFloat())
                putLong(sk(context, KEY_FUEL_CORR_E_SINCE), now)
            }
        }

    /** Grava tráfego OBD bruto, varredura da ECU e eventos em arquivos JSON Lines (ver DiagnosticRecorder). */
    fun diagnosticRecording(context: Context): Boolean = prefs(context).getBoolean(KEY_DIAGNOSTICS, false)

    fun setDiagnosticRecording(context: Context, enabled: Boolean) =
        prefs(context).edit { putBoolean(KEY_DIAGNOSTICS, enabled) }

    /** Avisos falados ao dirigir: [AlertSpeech.OFF], [AlertSpeech.CRITICAL] ou [AlertSpeech.ALL] (padrão). */
    fun alertVoice(context: Context): String =
        com.universal.obddashboard.service.AlertSpeech.normalizeMode(prefs(context).getString(KEY_ALERT_VOICE, null))

    fun setAlertVoice(context: Context, mode: String) =
        prefs(context).edit { putString(KEY_ALERT_VOICE, com.universal.obddashboard.service.AlertSpeech.normalizeMode(mode)) }

    /** Motor de voz dos avisos (pacote); null = o padrão do Android. Vai no backup. */
    fun alertVoiceEngine(context: Context): String? = prefs(context).getString(KEY_ALERT_VOICE_ENGINE, null)?.takeIf { it.isNotBlank() }

    /** Voz dos avisos (nome da voz no motor); null = a melhor em português do Brasil instalada. Vai no backup. */
    fun alertVoiceName(context: Context): String? = prefs(context).getString(KEY_ALERT_VOICE_NAME, null)?.takeIf { it.isNotBlank() }

    /** Velocidade da fala (0,8 a 1,2; padrão 1,0). Vai no backup. */
    fun alertVoiceRate(context: Context): Double =
        com.universal.obddashboard.service.VoiceChoice.normalizeRate(prefs(context).getFloat(KEY_ALERT_VOICE_RATE, 1f).toDouble())

    /** Som antes do aviso: bipe (padrão), silencioso ou nenhum ([com.universal.obddashboard.service.VoiceChoice]). Vai no backup. */
    fun alertVoiceLead(context: Context): String =
        com.universal.obddashboard.service.VoiceChoice.normalizeLead(prefs(context).getString(KEY_ALERT_VOICE_LEAD, null))

    /** Saída da voz: automática (padrão) ou como chamada, pelo canal de chamada do Bluetooth. Vai no backup. */
    fun alertVoiceOutput(context: Context): String =
        com.universal.obddashboard.service.VoiceChoice.normalizeOutput(prefs(context).getString(KEY_ALERT_VOICE_OUTPUT, null))

    /** Grava motor, voz, velocidade, som antes do aviso e saída; motor ou voz vazios voltam ao automático. */
    fun setAlertVoiceOptions(context: Context, engine: String?, voice: String?, rate: Double, lead: String, output: String) = prefs(context).edit {
        putString(KEY_ALERT_VOICE_OUTPUT, com.universal.obddashboard.service.VoiceChoice.normalizeOutput(output))
        putString(KEY_ALERT_VOICE_ENGINE, engine?.trim().orEmpty())
        putString(KEY_ALERT_VOICE_NAME, voice?.trim().orEmpty())
        putFloat(KEY_ALERT_VOICE_RATE, com.universal.obddashboard.service.VoiceChoice.normalizeRate(rate).toFloat())
        putString(KEY_ALERT_VOICE_LEAD, com.universal.obddashboard.service.VoiceChoice.normalizeLead(lead))
    }

    /** Minutos parado até perguntar se encerra a captura; 0 = nunca. */
    fun idleTimeoutMin(context: Context): Int = prefs(context).getInt(KEY_IDLE_TIMEOUT_MIN, 15)

    fun setIdleTimeoutMin(context: Context, minutes: Int) =
        prefs(context).edit { putInt(KEY_IDLE_TIMEOUT_MIN, minutes.coerceIn(0, 24 * 60)) }

    /** Uma captura que começa até este tanto depois do fim da anterior continua a mesma viagem. */
    fun resumeWindowMin(context: Context): Int = prefs(context).getInt(KEY_RESUME_WINDOW_MIN, 60)

    fun setResumeWindowMin(context: Context, minutes: Int) =
        prefs(context).edit { putInt(KEY_RESUME_WINDOW_MIN, minutes.coerceIn(0, 24 * 60)) }

    /** Último aviso de manutenção mostrado para o veículo (no máximo um por dia). */
    fun maintenanceNotifiedAt(context: Context, vehicleId: String): Long? =
        prefs(context).getLong("maintenance_notified_$vehicleId", -1).takeIf { it >= 0 }

    fun setMaintenanceNotifiedAt(context: Context, vehicleId: String, at: Long) =
        prefs(context).edit { putLong("maintenance_notified_$vehicleId", at) }

    fun lastScanAt(context: Context, profileId: String): Long? =
        prefs(context).getLong(KEY_LAST_SCAN_PREFIX + profileId, -1).takeIf { it >= 0 }

    fun setLastScanAt(context: Context, profileId: String, at: Long) =
        prefs(context).edit { putLong(KEY_LAST_SCAN_PREFIX + profileId, at) }

    /** Arquivo de diagnóstico da última viagem, para continuar no mesmo arquivo ao retomá-la. */
    fun diagnosticFileForTrip(context: Context, tripId: Long): String? {
        val p = prefs(context)
        return if (p.getLong(KEY_DIAG_TRIP_ID, -1) == tripId) p.getString(KEY_DIAG_FILE, null) else null
    }

    fun setDiagnosticFileForTrip(context: Context, tripId: Long, fileName: String) =
        prefs(context).edit { putLong(KEY_DIAG_TRIP_ID, tripId).putString(KEY_DIAG_FILE, fileName) }

    /**
     * Hodômetro do carro informado pelo usuário: o "Total" do painel passa a ser [km] mais a distância
     * das viagens iniciadas a partir de [since]. null = Total é só a soma das viagens gravadas.
     */
    data class OdometerRef(val km: Double, val since: Long)

    fun odometerRef(context: Context): OdometerRef? {
        val p = prefs(context)
        val km = p.getFloat(sk(context, KEY_ODOMETER_KM), Float.NaN).toDouble()
        return if (km.isNaN()) null else OdometerRef(km, p.getLong(sk(context, KEY_ODOMETER_SINCE), 0))
    }

    fun setOdometerRef(context: Context, ref: OdometerRef?) = prefs(context).edit {
        if (ref == null) remove(sk(context, KEY_ODOMETER_KM)).remove(sk(context, KEY_ODOMETER_SINCE))
        else putFloat(sk(context, KEY_ODOMETER_KM), ref.km.toFloat()).putLong(sk(context, KEY_ODOMETER_SINCE), ref.since)
    }

    /**
     * Marcas do computador de bordo, por veículo: o instante em que o parcial A foi zerado ou em que houve
     * abastecimento, com os totais da viagem em andamento naquele momento (para contar só o resto dela).
     */
    fun tripMark(context: Context, kind: String): TripMark? =
        prefs(context).getString(sk(context, KEY_TRIP_MARK_PREFIX + kind), null)?.let { TripMark.decode(it) }

    fun setTripMark(context: Context, kind: String, mark: TripMark) =
        prefs(context).edit { putString(sk(context, KEY_TRIP_MARK_PREFIX + kind), mark.encode()) }

    private fun csv(value: String?): List<String> =
        value.orEmpty().split(',', ';').map { it.trim() }.filter { it.isNotEmpty() }
}
