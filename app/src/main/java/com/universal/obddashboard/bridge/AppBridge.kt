package com.universal.obddashboard.bridge

import android.Manifest
import android.content.Intent
import android.os.Build
import android.provider.Settings
import android.view.WindowManager
import android.webkit.JavascriptInterface
import androidx.lifecycle.lifecycleScope
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.universal.obddashboard.AppSettings
import com.universal.obddashboard.BuildConfig
import com.universal.obddashboard.MainActivity
import com.universal.obddashboard.Vehicles
import com.universal.obddashboard.obd.AlertLevel
import com.universal.obddashboard.obd.BluetoothSerialManager
import com.universal.obddashboard.obd.CompanionLink
import com.universal.obddashboard.service.TravelReadiness
import com.universal.obddashboard.obd.DashboardOverride
import com.universal.obddashboard.obd.BleScanner
import com.universal.obddashboard.obd.ProfileParser
import com.universal.obddashboard.obd.UserAlarm
import com.universal.obddashboard.telemetry.PerformanceTimers
import com.universal.obddashboard.telemetry.SensorTrims
import com.universal.obddashboard.telemetry.TelemetryHub
import com.universal.obddashboard.orNull
import com.universal.obddashboard.remote.DashPrefs
import com.universal.obddashboard.service.AlertSpeech
import com.universal.obddashboard.service.AlertVoice
import com.universal.obddashboard.service.ObdForegroundService
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * Ponte JavaScript "AndroidBridge": captura, perfis, ajustes gerais, Bluetooth, permissões e modo do painel.
 * Registrada pela [MainActivity]; na tela, `bridge.x()` encontra o método no objeto certo.
 */
class AppBridge(private val activity: MainActivity) {


    /** Tema, dia/noite e cor escolhidos nos mostradores ({ look, mode, tint }); o painel web pode seguir. */
    @JavascriptInterface
    fun setDashPrefs(json: String): Boolean {
        val p = DashPrefs.parse(json) ?: return false
        if (AppSettings.dashPrefs(activity) != p) AppSettings.setDashPrefs(activity, p)
        return true
    }

    /**
     * Cores de destaque do Material You (Android 12 em diante), para a opção "Cor do sistema" da Aparência:
     * { dark, light } em #rrggbb (tom claro para o tema escuro, tom escuro para o claro); "{}" nos anteriores.
     */
    @JavascriptInterface
    fun systemAccent(): String {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return "{}"
        fun hex(id: Int) = String.format(java.util.Locale.ROOT, "#%06x", activity.getColor(id) and 0xffffff)
        return JSONObject()
            .put("dark", hex(android.R.color.system_accent1_200))
            .put("light", hex(android.R.color.system_accent1_600))
            .toString()
    }

    @JavascriptInterface
    fun startCapture() = activity.runOnUiThread { activity.startCapture() }

    @JavascriptInterface
    fun stopCapture() = ObdForegroundService.stop(activity)

    /**
     * Aba Dinâmica: "level" (Zerar nível) ou "forward" (Calibrar frente). Só mexe na orientação guardada no app;
     * nada vai ao ESP32 nem ao carro. Sem captura em andamento não há sensor lendo: devolve false.
     */
    @JavascriptInterface
    fun imuCalibrate(kind: String): Boolean {
        val r = when (kind) {
            "level" -> TelemetryHub.ImuRequest.LEVEL
            "forward" -> TelemetryHub.ImuRequest.FORWARD
            else -> return false
        }
        if (!ObdForegroundService.isRunning) return false
        TelemetryHub.requestImu(r)
        return true
    }

    /**
     * Ajustes → Calibração: o que está guardado (posição do módulo, bússola do ESP32) e o ajuste fino. Os
     * valores medidos na captura (desvio do giroscópio, ângulo do celular) chegam pelo estado, em `derived`.
     */
    @JavascriptInterface
    fun getSensorCalibration(): String {
        val o = JSONObject().put("running", ObdForegroundService.isRunning)
        val t = AppSettings.sensorTrims(activity)
        o.put("trims", JSONObject().put("pitchDeg", t.pitchDeg).put("rollDeg", t.rollDeg).put("headingDeg", t.headingDeg))
        o.put("limits", JSONObject().put("tiltDeg", SensorTrims.MAX_TILT_DEG).put("headingDeg", SensorTrims.MAX_HEADING_DEG))
        o.put(
            "imu",
            AppSettings.imuCalibration(activity)?.mount()?.let { m ->
                JSONObject().put("upAxis", m.upAxis).put("upOffDeg", m.upOffDeg).put("upLocked", m.upLocked)
                    .put("forwardAxis", m.forwardAxis ?: JSONObject.NULL).put("forwardOffDeg", m.forwardOffDeg ?: JSONObject.NULL)
                    .put("forwardLocked", m.forwardLocked)
            } ?: JSONObject.NULL,
        )
        o.put(
            "compass",
            AppSettings.compassCalibration(activity)?.let { c -> JSONObject().put("pct", c.progressPct).put("ready", c.ready) } ?: JSONObject.NULL,
        )
        o.put(
            "phoneImu",
            AppSettings.phoneImuCalibration(activity)?.mount()?.let { m ->
                JSONObject().put("upAxis", m.upAxis).put("forwardAxis", m.forwardAxis ?: JSONObject.NULL)
            } ?: JSONObject.NULL,
        )
        o.put(
            "battery",
            AppSettings.batteryCalibration(activity)?.let { c ->
                JSONObject().put("factor", c.factor).put("multimeterV", c.multimeterV).put("espV", c.espV).put("at", c.at)
            } ?: JSONObject.NULL,
        )
        o.put(
            "speed",
            AppSettings.speedCalibration(activity, Vehicles.selectedId(activity))?.let { st ->
                val cal = com.universal.obddashboard.telemetry.SpeedCalibrator(st)
                // Mostra a fonte que mais aprendeu (rede CAN do painel ou OBD); cada uma tem o seu fator
                val useCan = st.canKm >= st.carKm
                JSONObject().put("km", if (useCan) st.canKm else st.carKm).put("factor", cal.factorFor(useCan) ?: JSONObject.NULL)
                    .put("source", if (useCan) "can" else "obd")
                    .put("readyKm", com.universal.obddashboard.telemetry.SpeedCalibrator.READY_KM)
            } ?: JSONObject.NULL,
        )
        return o.toString()
    }

    /**
     * Calibra a bateria do ESP32 com a tensão medida no multímetro agora. Usa a leitura mais recente do ESP32,
     * sem a calibração anterior; vale na hora. Nada vai ao ESP32.
     */
    @JavascriptInterface
    fun calibrateBattery(multimeterV: Double): String {
        if (!ObdForegroundService.isRunning) return "Comece a captura com o ESP32 ligado para calibrar."
        val now = System.currentTimeMillis()
        val shown = TelemetryHub.state.value.value(com.universal.obddashboard.can.Slcan.ESP_BATT_V, now)
            ?: return "O ESP32 ainda não mandou a tensão da bateria (precisa do divisor no D34 e do firmware 1.6 ou mais novo)."
        val raw = shown / (AppSettings.batteryCalibration(activity)?.factor ?: 1.0)
        com.universal.obddashboard.telemetry.BatteryCalibration.problem(multimeterV, raw)?.let { return it }
        val cal = com.universal.obddashboard.telemetry.BatteryCalibration.of(multimeterV, raw, now) ?: return "Não foi possível calibrar agora."
        AppSettings.setBatteryCalibration(activity, cal)
        return "ok"
    }

    /**
     * Aplica o fator sugerido pela medição do roteiro (mediana dos pontos com o multímetro). [multimeterV] e
     * [espV] são o ponto mais perto da mediana, só para mostrar de onde veio.
     */
    @JavascriptInterface
    fun applyBatteryFactor(factor: Double, multimeterV: Double, espV: Double): String {
        val c = com.universal.obddashboard.telemetry.BatteryCalibration
        if (!factor.isFinite() || factor !in c.MIN_FACTOR..c.MAX_FACTOR) return "Fator fora de ×${c.MIN_FACTOR} a ×${c.MAX_FACTOR}: confira a fiação antes de calibrar."
        AppSettings.setBatteryCalibration(activity, com.universal.obddashboard.telemetry.BatteryCalibration(Math.round(factor * 1000) / 1000.0, multimeterV, espV, System.currentTimeMillis()))
        return "ok"
    }

    @JavascriptInterface
    fun clearBatteryCalibration(): String {
        AppSettings.setBatteryCalibration(activity, null)
        return "ok"
    }

    /** Ajuste fino em graus; vale na hora, inclusive com a captura em andamento. Nada vai ao ESP32. */
    @JavascriptInterface
    fun setSensorTrims(pitchDeg: Double, rollDeg: Double, headingDeg: Double): String {
        val t = SensorTrims(pitchDeg, rollDeg, headingDeg)
        t.problem()?.let { return it }
        AppSettings.setSensorTrims(activity, t)
        if (ObdForegroundService.isRunning) TelemetryHub.requestImu(TelemetryHub.ImuRequest.TRIMS)
        return "ok"
    }

    /**
     * Esquece uma calibração aprendida: "imu" (nível e frente do módulo), "compass" (bússola do ESP32) ou "phone"
     * (celular no suporte, que só existe durante a captura). Com a captura em andamento, o serviço apaga e recomeça.
     */
    @JavascriptInterface
    fun forgetSensorCalibration(kind: String): String {
        val r = when (kind) {
            "imu" -> TelemetryHub.ImuRequest.FORGET_IMU
            "compass" -> TelemetryHub.ImuRequest.FORGET_COMPASS
            "phone" -> TelemetryHub.ImuRequest.FORGET_PHONE
            "speed" -> TelemetryHub.ImuRequest.FORGET_SPEED
            else -> return "Opção inválida."
        }
        // Reaprender a velocidade recomeça também a sugestão do histórico (as leituras de antes eram de outro pneu)
        if (r == TelemetryHub.ImuRequest.FORGET_SPEED) AppSettings.setSpeedResetAt(activity, Vehicles.selectedId(activity), System.currentTimeMillis())
        if (ObdForegroundService.isRunning) {
            TelemetryHub.requestImu(r)
        } else when (r) {
            TelemetryHub.ImuRequest.FORGET_IMU -> AppSettings.clearImuCalibration(activity)
            TelemetryHub.ImuRequest.FORGET_COMPASS -> AppSettings.clearCompassCalibration(activity)
            TelemetryHub.ImuRequest.FORGET_SPEED -> AppSettings.clearSpeedCalibration(activity, Vehicles.selectedId(activity))
            else -> Unit   // o celular é aprendido de novo a cada captura
        }
        return "ok"
    }

    /**
     * Estado atual, pedido pela tela ao terminar de carregar: o envio automático só acontece quando o
     * estado muda, e o primeiro pode chegar antes de a página estar pronta (com a captura parada, nada
     * mais muda e o topo ficava só com "Parado").
     */
    @JavascriptInterface
    fun getState(): String = activity.stateJson(TelemetryHub.state.value).toString()

    @JavascriptInterface
    fun requestPermissions() = activity.runOnUiThread { activity.requestMissingPermissions() }

    @JavascriptInterface
    fun getPermissions(): String = activity.permissionsJson().toString()

    @JavascriptInterface
    fun getProfileMeta(): String = try {
        activity.profileMetaJson(activity.currentProfile()).toString()
    } catch (e: Exception) {
        JSONObject().put("error", e.message).toString()
    }

    @JavascriptInterface
    fun listProfiles(): String = JSONArray().apply {
        val selected = AppSettings.selectedProfileId(activity)
        ProfileParser.listAvailable(activity).forEach {
            put(
                JSONObject().put("id", it.id).put("vehicleName", it.vehicleName).put("ecuModel", it.ecuModel)
                    .put("source", it.source).put("selected", it.id == selected),
            )
        }
    }.toString()

    /** Ajustes → Veículo: cadastrados e o selecionado. */
    @JavascriptInterface
    fun getVehicles(): String {
        val selected = Vehicles.selectedId(activity)
        val names = ProfileParser.listAvailable(activity).associate { it.id to it.vehicleName }
        return JSONObject().put("selected", selected).put("capturing", ObdForegroundService.isRunning).put(
            "list",
            JSONArray().apply {
                Vehicles.all(activity).forEach { v ->
                    put(
                        JSONObject().put("id", v.id).put("name", v.name).put("plate", v.plate ?: "")
                            .put("manufactureYear", v.manufactureYear ?: JSONObject.NULL).put("modelYear", v.modelYear ?: JSONObject.NULL)
                            .put("yearLabel", v.yearLabel ?: "")
                            .put("profileId", v.profileId).put("profileName", names[v.profileId] ?: v.profileId),
                    )
                }
            },
        ).toString()
    }

    /** A captura grava no veículo em que começou: trocar no meio misturaria os dados. */
    @JavascriptInterface
    fun selectVehicle(id: String): String = when {
        ObdForegroundService.isRunning -> "Encerre a captura antes de trocar de veículo."
        Vehicles.get(activity, id) == null -> "Veículo não encontrado."
        else -> {
            Vehicles.select(activity, id)
            // Hodômetro e consumo real mudam com o veículo: não espera a releitura de cada minuto
            activity.lifecycleScope.launch { activity.refreshTotalKm() }
            "ok"
        }
    }

    @JavascriptInterface
    fun addVehicle(name: String, profileId: String, plate: String): String = try {
        when {
            ObdForegroundService.isRunning -> throw IllegalStateException("Encerre a captura antes de trocar de veículo.")
            name.isBlank() -> throw IllegalArgumentException("Informe o nome do veículo.")
            Vehicles.all(activity).size >= MAX_VEHICLES -> throw IllegalStateException("Limite de $MAX_VEHICLES veículos atingido.")
        }
        ProfileParser.load(activity, profileId) // valida o perfil
        val v = Vehicles.add(activity, name, profileId, plate)
        Vehicles.select(activity, v.id)
        activity.lifecycleScope.launch { activity.refreshTotalKm() }
        "ok"
    } catch (e: Exception) {
        e.message ?: "erro"
    }

    @JavascriptInterface
    fun renameVehicle(name: String, plate: String): String {
        if (name.isBlank()) return "Informe o nome do veículo."
        Vehicles.update(activity, Vehicles.selected(activity).copy(name = name, plate = plate))
        return "ok"
    }

    /** Ano de fabricação e do modelo do veículo em uso ("" = não informado). */
    @JavascriptInterface
    fun setVehicleYears(manufacture: String, model: String): String =
        Vehicles.parseYears(manufacture, model).fold(
            onSuccess = { (fab, mod) ->
                Vehicles.update(activity, Vehicles.selected(activity).copy(manufactureYear = fab, modelYear = mod))
                "ok"
            },
            onFailure = { it.message ?: "erro" },
        )

    @JavascriptInterface
    fun selectProfile(id: String): String = try {
        ProfileParser.load(activity, id) // valida antes de selecionar
        Vehicles.update(activity, Vehicles.selected(activity).copy(profileId = id))
        "ok"
    } catch (e: Exception) {
        e.message ?: "erro"
    }

    @JavascriptInterface
    fun importProfile(json: String): String = try {
        val summary = ProfileParser.importProfile(activity, json)
        JSONObject().put("ok", true).put("id", summary.id).toString()
    } catch (e: Exception) {
        JSONObject().put("ok", false).put("error", e.message).toString()
    }

    @JavascriptInterface
    fun getSettings(): String {
        val ctx = activity
        val p = runCatching { activity.currentProfile() }.getOrNull()
        return JSONObject()
            .put("ethanolPct", AppSettings.ethanolPercent(ctx, p?.profile?.fuel?.defaultEthanolPct ?: 0.0))
            .put("gasolineEthanolPct", AppSettings.gasolineEthanolPercent(ctx).orNull())
            .put("fuelLevelL", AppSettings.fuelLevel(ctx).orNull())
            .put("adapterNames", AppSettings.adapterNames(ctx, p?.profile?.adapter?.deviceNames.orEmpty()).joinToString(", "))
            .put("adapterAuto", AppSettings.adapterNames(ctx, emptyList()).isEmpty())
            .put("profileAdapterNames", p?.profile?.adapter?.deviceNames.orEmpty().joinToString(", "))
            .put("extraTriggers", AppSettings.extraTriggerDevices(ctx).joinToString(", "))
            .put("idleTimeoutMin", AppSettings.idleTimeoutMin(ctx))
            .put("alertVoice", AppSettings.alertVoice(ctx))
            .put("alertVoiceRate", AppSettings.alertVoiceRate(ctx))
            .put("alertVoiceLead", AppSettings.alertVoiceLead(ctx))
            .put("alertVoiceOutput", AppSettings.alertVoiceOutput(ctx))
            .put("resumeWindowMin", AppSettings.resumeWindowMin(ctx))
            .put("odometerKm", activity.totalKm.takeIf { AppSettings.odometerRef(ctx) != null }.orNull())
            .put("canAdapterNames", AppSettings.canAdapterNames(ctx).joinToString(", "))
            .put("canSignals", p?.canSignals?.size ?: 0)
            .toString()
    }

    /** Ajustes → Mostradores: valores em uso no perfil ativo. */
    @JavascriptInterface
    fun getDashboardSettings(): String {
        val p = activity.currentProfile()
        val d = AppSettings.dashboard(activity, p)
        return JSONObject()
            .put("rpmMax", d.rpmMax).put("rpmRedline", d.rpmRedline)
            .put("speedMax", d.speedMax).put("speedCorrectionPct", d.speedCorrectionPct)
            .put("customized", AppSettings.hasDashboardOverride(activity))
            .toString()
    }

    @JavascriptInterface
    fun setDashboardSettings(rpmMax: Double, rpmRedline: Double, speedMax: Double, speedCorrectionPct: Double): String {
        val override = DashboardOverride(rpmMax, rpmRedline, speedMax, speedCorrectionPct)
        override.problem()?.let { return it }
        AppSettings.setDashboardOverride(activity, override)
        return "ok"
    }

    @JavascriptInterface
    fun resetDashboardSettings(): String {
        AppSettings.clearDashboardOverride(activity)
        return "ok"
    }

    /** Ajustes → Alarmes: lista do perfil ativo, com nome e unidade do sinal. */
    @JavascriptInterface
    fun getUserAlarms(): String {
        val p = activity.currentProfile()
        return JSONArray().apply {
            AppSettings.userAlarms(activity).forEach { a ->
                val o = p.outputs[a.output]
                put(
                    JSONObject().put("id", a.id).put("name", o?.name ?: a.output).put("unit", o?.unit.orEmpty())
                        .put("above", a.above).put("value", a.value).put("critical", a.critical),
                )
            }
        }.toString()
    }

    @JavascriptInterface
    fun addUserAlarm(output: String, above: Boolean, value: Double, critical: Boolean): String {
        val p = activity.currentProfile()
        val list = AppSettings.userAlarms(activity)
        return when {
            output !in p.outputs -> "Sinal inválido."
            !value.isFinite() -> "Informe o valor do alarme."
            list.size >= UserAlarm.MAX_ALARMS -> "Limite de ${UserAlarm.MAX_ALARMS} alarmes atingido."
            else -> {
                AppSettings.setUserAlarms(activity, list + UserAlarm(UUID.randomUUID().toString().take(8), output, above, value, critical))
                "ok"
            }
        }
    }

    @JavascriptInterface
    fun deleteUserAlarm(id: String): String {
        val p = activity.currentProfile()
        AppSettings.setUserAlarms(activity, AppSettings.userAlarms(activity).filterNot { it.id == id })
        return "ok"
    }

    /** Ajustes → Desempenho: melhor e último tempo de cada faixa. */
    @JavascriptInterface
    fun getTimedRuns(): String {
        val runs = AppSettings.timedRuns(activity)
        return JSONArray().apply {
            PerformanceTimers.ALL_BANDS.forEach { band ->
                val r = runs[band]
                put(
                    JSONObject().put("band", band).put("best", r?.best.orNull()).put("last", r?.last.orNull())
                        .put("bestM", r?.bestM.orNull()).put("lastM", r?.lastM.orNull()).put("at", r?.at ?: JSONObject.NULL),
                )
            }
        }.toString()
    }

    @JavascriptInterface
    fun clearTimedRuns(): String {
        AppSettings.clearTimedRuns(activity)
        return "ok"
    }

    /** Ajustes → Sobre: versão instalada, para relatar problemas. */
    @JavascriptInterface
    fun getAppInfo(): String = JSONObject()
        .put("versionName", BuildConfig.VERSION_NAME).put("versionCode", BuildConfig.VERSION_CODE).put("buildType", BuildConfig.BUILD_TYPE)
        .toString()

    /** Avisos falados ao dirigir: "off", "critical" ou "all". Vale na hora, também com a captura rodando. */
    @JavascriptInterface
    fun setAlertVoice(mode: String) = AppSettings.setAlertVoice(activity, mode)

    /** Ajustes → Painel e alertas → Ao dirigir → Ouvir um exemplo: fala um aviso de atenção do jeito que sai no carro. */
    @JavascriptInterface
    fun testAlertVoice() {
        AlertVoice.speak(activity, AlertSpeech.text(AlertLevel.WARNING, "Exemplo de aviso falado: temperatura alta (104 °C)."))
    }

    /** Ajustes → Painel e alertas → Ao dirigir: motores de voz, vozes em português do Brasil e o que está valendo (ver [AlertVoice.options]). */
    @JavascriptInterface
    fun alertVoiceOptions(): String = AlertVoice.options(activity)

    /**
     * Grava motor, voz (vazio = automático), velocidade, som antes do aviso e saída (automática ou como chamada).
     * Trocar o motor ou a voz fecha o motor aberto; o próximo aviso já sai com a escolha nova.
     */
    @JavascriptInterface
    fun setAlertVoiceOptions(engine: String, voice: String, rate: Double, lead: String, output: String) {
        val changed = engine.trim() != (AppSettings.alertVoiceEngine(activity) ?: "") ||
            voice.trim() != (AppSettings.alertVoiceName(activity) ?: "")
        AppSettings.setAlertVoiceOptions(activity, engine, voice, rate, lead, output)
        if (changed) AlertVoice.release()
    }

    /** Abre o motor de voz para baixar a voz em português do Brasil. false se não houver tela para isso. */
    @JavascriptInterface
    fun installAlertVoices(): Boolean = runCatching { activity.startActivity(AlertVoice.installVoicesIntent(activity)); true }.getOrDefault(false)

    /** Vale a partir da próxima captura. 0 = nunca encerrar por inatividade. */
    @JavascriptInterface
    fun setIdleTimeoutMin(minutes: Int) = AppSettings.setIdleTimeoutMin(activity, minutes)

    @JavascriptInterface
    fun setResumeWindowMin(minutes: Int) = AppSettings.setResumeWindowMin(activity, minutes)

    /** Computador de bordo → Zerar parcial A: as médias do parcial A passam a contar a partir de agora. */
    @JavascriptInterface
    fun resetTripA(): String {
        activity.markTripPeriod(AppSettings.MARK_TRIP_A)
        return "ok"
    }

    /** Ajustes → Hodômetro do carro (ver activity.applyOdometer). */
    @JavascriptInterface
    fun setOdometerKm(km: Double): String {
        activity.applyOdometer(km)
        return "ok"
    }

    /**
     * Checklist "Pronto para viajar": cada item {id, label, ok, hint}. Cobre o que fez a captura
     * falhar ou degradar na viagem de teste (GPS em segundo plano, economia de bateria).
     */
    @JavascriptInterface
    fun getReadiness(): String {
        val p = runCatching { activity.currentProfile() }.getOrNull()
        return TravelReadiness.toJson(TravelReadiness.items(activity, p?.profile?.adapter?.deviceNames.orEmpty())).toString()
    }

    /** {"permission": bool, "devices": [{name, address}]} — dispositivos já pareados no celular. */
    @JavascriptInterface
    fun getBondedDevices(): String {
        val devices = BluetoothSerialManager(activity).bondedDevices()
        return JSONObject()
            .put("permission", devices != null)
            .put(
                "devices",
                JSONArray().apply {
                    devices.orEmpty().forEach { put(JSONObject().put("name", it.name ?: JSONObject.NULL).put("address", it.address).put("audio", it.audio)) }
                },
            )
            .toString()
    }

    @JavascriptInterface
    fun setAdapterNames(csv: String) = AppSettings.setAdapterNames(activity, csv)

    /**
     * Ajustes → Conexões → Vínculo com o Android: {supported, devices: [{address, name, role, linked}]} com os
     * aparelhos escolhidos (adaptador, mesmo o achado pelo nome do perfil; escuta CAN; gatilhos).
     */
    @JavascriptInterface
    fun getCompanion(): String {
        val ctx = activity
        val supported = CompanionLink.supported(ctx)
        val out = JSONObject().put("supported", supported)
        if (!supported) return out.put("devices", JSONArray()).toString()
        val p = runCatching { activity.currentProfile() }.getOrNull()
        val serial = BluetoothSerialManager(ctx)
        val names = AppSettings.adapterNames(ctx, p?.profile?.adapter?.deviceNames.orEmpty())
        val adapter = CompanionLink.candidates(names).ifEmpty { listOfNotNull(serial.findBondedDevice(names)?.address) }
        val roles = linkedMapOf<String, String>()
        CompanionLink.candidates(adapter).forEach { roles.putIfAbsent(it, "adaptador OBD") }
        CompanionLink.candidates(AppSettings.canAdapterNames(ctx)).forEach { roles.putIfAbsent(it, "escuta CAN") }
        CompanionLink.candidates(AppSettings.extraTriggerDevices(ctx)).forEach { roles.putIfAbsent(it, "gatilho") }
        val bondedNames = serial.bondedDevices().orEmpty().associate { (CompanionLink.normalize(it.address) ?: it.address) to it.name }
        val linked = CompanionLink.linked(ctx).toSet()
        val list = JSONArray()
        roles.forEach { (mac, role) ->
            list.put(JSONObject().put("address", mac).put("name", bondedNames[mac] ?: JSONObject.NULL).put("role", role).put("linked", mac in linked))
        }
        return out.put("devices", list).toString()
    }

    /** Abre a janela do Android para vincular o aparelho; responde {address} ou o erro (cancelado, não achou). */
    @JavascriptInterface
    fun linkCompanion(requestId: String, address: String) = activity.answerAsync(requestId) {
        val mac = activity.linkCompanion(address) ?: throw java.io.IOException("Vínculo cancelado.")
        JSONObject().put("address", mac).toString()
    }

    @JavascriptInterface
    fun unlinkCompanion(address: String): Boolean = CompanionLink.unlink(activity, address)

    /**
     * Ajustes → Conexões → Procurar adaptador BLE: responde no fim (window.onBridgeResult) com
     * {devices: [{name, address, rssi}]}, os mais fortes primeiro. Sem a permissão, pede e responde com o erro.
     */
    @JavascriptInterface
    fun scanBleAdapters(requestId: String) = activity.answerAsync(requestId) {
        val scanner = BleScanner(activity)
        scanner.missingPermission()?.let { p ->
            activity.runOnUiThread { activity.requestPermission(p) }
            throw java.io.IOException("Permita \"Aparelhos por perto\" e toque em Procurar de novo.")
        }
        val list = scanner.scan()
        JSONObject().put(
            "devices",
            JSONArray().apply { list.forEach { put(JSONObject().put("name", it.name).put("address", it.address).put("rssi", it.rssi)) } },
        ).toString()
    }

    /** Ajustes → Conexões → Escuta CAN: adaptador ESP32 deste veículo. Vale a partir da próxima captura. */
    @JavascriptInterface
    fun setCanAdapter(csv: String): String {
        AppSettings.setCanAdapterNames(activity, csv)
        return "ok"
    }

    @JavascriptInterface
    fun setExtraTriggers(csv: String) = AppSettings.setExtraTriggerDevices(activity, csv)

    /** Pede "Permitir o tempo todo" (exige a localização comum já concedida). */
    @JavascriptInterface
    fun requestBackgroundLocation() = activity.runOnUiThread {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || activity.hasBackgroundLocation()) return@runOnUiThread
        if (!activity.granted(Manifest.permission.ACCESS_FINE_LOCATION)) {
            activity.requestMissingPermissions()
        } else {
            activity.backgroundLocationLauncher.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
        }
    }

    /** Tela de informações do app (bateria/economia de energia, início automático em aparelhos Xiaomi). */
    @JavascriptInterface
    fun openAppSettings() = activity.runOnUiThread {
        activity.startActivity(
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.fromParts("package", activity.packageName, null))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }

    /**
     * Painel no suporte do carro: [fullscreen] esconde as barras do Android (paisagem com o Painel
     * aberto); [keepScreenOn] mantém a tela ligada (Painel aberto durante a captura).
     */
    @JavascriptInterface
    fun setDashMode(fullscreen: Boolean, keepScreenOn: Boolean) = activity.runOnUiThread {
        val controller = WindowCompat.getInsetsController(activity.window, activity.window.decorView)
        if (fullscreen) {
            controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            controller.hide(WindowInsetsCompat.Type.systemBars())
        } else {
            controller.show(WindowInsetsCompat.Type.systemBars())
        }
        if (keepScreenOn) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    /**
     * Brilho da tela à noite com o Painel aberto (Ajustes → Painel e alertas → Aparência): [level] de 0,01 a 1 fixa o brilho só
     * desta janela; qualquer outro valor (o app manda -1) devolve o brilho do sistema. Não mexe no ajuste do
     * Android: ao sair do app, vale o de sempre.
     */
    @JavascriptInterface
    fun setScreenBrightness(level: Double) = activity.runOnUiThread {
        val lp = activity.window.attributes
        lp.screenBrightness = windowBrightness(level)
        activity.window.attributes = lp
    }

    /** Abre a tela do Android para liberar as notificações deste app. */
    @JavascriptInterface
    fun openNotificationSettings() = activity.runOnUiThread {
        activity.notifCheckedAt = 0
        activity.startActivity(
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }

    companion object {
        private const val MAX_VEHICLES = 10

        /** Valor do brilho da janela: 0,01 a 1 vale como está; o resto volta ao brilho do sistema. */
        fun windowBrightness(level: Double): Float =
            if (level.isFinite() && level >= 0.01 && level <= 1.0) level.toFloat()
            else WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
    }
}
