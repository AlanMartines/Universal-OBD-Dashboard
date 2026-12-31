package com.universal.obddashboard.service

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.hardware.SensorManager
import android.os.Build
import android.os.IBinder
import android.os.Looper
import android.location.Location
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import androidx.car.app.notification.CarAppExtender
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.universal.obddashboard.AppSettings
import com.universal.obddashboard.can.TankAnchor
import com.universal.obddashboard.can.CanListenLink
import com.universal.obddashboard.can.ota.FirmwareUpdate
import com.universal.obddashboard.diagnostics.FaultScan
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import com.universal.obddashboard.Vehicles
import com.universal.obddashboard.telemetry.TripComputerStore
import com.universal.obddashboard.fuel.FuelLog
import com.universal.obddashboard.BuildConfig
import com.universal.obddashboard.MainActivity
import com.universal.obddashboard.R
import com.universal.obddashboard.db.AppDatabase
import com.universal.obddashboard.db.HistoryKeeper
import com.universal.obddashboard.maintenance.Maintenance
import com.universal.obddashboard.maintenance.MaintenanceStore
import com.universal.obddashboard.remote.RemoteClient
import com.universal.obddashboard.remote.RemotePayload
import com.universal.obddashboard.remote.RemoteSettings
import com.universal.obddashboard.remote.RemoteSync
import com.universal.obddashboard.remote.RemoteUploader
import com.universal.obddashboard.db.DiagnosticTroubleCodeEntity
import com.universal.obddashboard.db.TelemetryLogEntity
import com.universal.obddashboard.db.TripEntity
import com.universal.obddashboard.diagnostics.ConsoleSession
import com.universal.obddashboard.diagnostics.DiagnosticRecorder
import com.universal.obddashboard.diagnostics.DiagnosticScan
import com.universal.obddashboard.diagnostics.LoggingTransport
import com.universal.obddashboard.obd.AlertLevel
import com.universal.obddashboard.obd.BleSerialManager
import com.universal.obddashboard.obd.BluetoothSerialManager
import com.universal.obddashboard.obd.ObdAdapters
import com.universal.obddashboard.obd.ObdLink
import com.universal.obddashboard.obd.CommandQueue
import com.universal.obddashboard.obd.ConnectRetryPolicy
import com.universal.obddashboard.obd.DtcKind
import com.universal.obddashboard.obd.EcuNotRespondingException
import com.universal.obddashboard.obd.EcuSilentException
import com.universal.obddashboard.obd.ElmTransport
import com.universal.obddashboard.obd.LoadedProfile
import com.universal.obddashboard.obd.ProfileParser
import com.universal.obddashboard.telemetry.ActiveAlert
import com.universal.obddashboard.telemetry.CapturePolicy
import com.universal.obddashboard.telemetry.ConnectionStatus
import com.universal.obddashboard.telemetry.DashboardState
import com.universal.obddashboard.telemetry.DeadReckoning
import com.universal.obddashboard.telemetry.DerivedMetrics
import com.universal.obddashboard.telemetry.EngineVote
import com.universal.obddashboard.telemetry.GpsFix
import com.universal.obddashboard.telemetry.HealthHistory
import com.universal.obddashboard.telemetry.PowerState
import com.universal.obddashboard.telemetry.TelemetryEngine
import com.universal.obddashboard.telemetry.TelemetryHub
import com.universal.obddashboard.telemetry.TripAccumulator
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import org.json.JSONObject
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Serviço de captura em primeiro plano ("caixa preta").
 *
 * Integra: Bluetooth SPP → [CommandQueue] → [TelemetryHub]; GPS (Fused Location); métricas
 * derivadas e alertas ([TelemetryEngine]); gravação Room; e a máquina de estados de energia:
 *
 * ```
 *   ACTIVE ──(CAN e GPS ≤ limiar)──► STATIONARY ──(idle_timeout_s)──► IDLE_CONFIRMATION
 *     ▲                                   │                               │       │
 *     └───────────(movimento)─────────────┴──────(movimento / "Continuar")┘       │
 *                                                       (idle_confirm_timeout_s) ▼
 *                                                                          SHUTTING_DOWN
 * ```
 * Também encerra (salvando a viagem) quando o Bluetooth cai sem reconexão ou a ECU silencia.
 */
class ObdForegroundService : Service(), CommandQueue.Listener {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var sessionJob: Job? = null
    private val finishing = AtomicBoolean(false)
    /** Encerramento em andamento (salvar a viagem, fechar links). */
    private var stopJob: Job? = null

    private lateinit var serial: BluetoothSerialManager
    /** Adaptador OBD BLE (quando o escolhido em Ajustes é "ble:<MAC>"). */
    private lateinit var ble: BleSerialManager
    @Volatile private var queue: CommandQueue? = null
    @Volatile private var engine: TelemetryEngine? = null
    @Volatile private var trip: TripAccumulator? = null

    private var wakeLock: PowerManager.WakeLock? = null
    private var location: LocationSource? = null
    /** Bússola do celular: liga junto com o GPS em alta precisão (captura ativa). */
    private var phoneCompass: PhoneCompassSensor? = null
    private var phoneMotion: PhoneMotionSensor? = null
    private var tpms: com.universal.obddashboard.tpms.TpmsScanner? = null
    private var tpmsConfig: com.universal.obddashboard.tpms.TpmsConfig? = null
    @Volatile private var tpmsSavedAt = 0L
    private var tpmsTickAt = 0L
    /** Pré-diagnóstico: última gravação (relógio monotônico) e o estado de cada subsistema, que vai ao painel. */
    private var lastHealthSaveMono = 0L
    @Volatile private var healthLevels: Map<String, Double?> = emptyMap()
    /** Observações da viagem para o painel (HealthHistory.panelMetrics): vão só na próxima amostra, depois somem. */
    private val healthForPanel = java.util.concurrent.atomic.AtomicReference<Map<String, Double>?>(null)
    private var locationAllowed = false

    /** Tempo parado até perguntar se encerra (null = nunca), do ajuste do usuário. */
    @Volatile private var idleTimeoutS: Long? = null
    @Volatile private var lastGpsFixMono = 0L
    @Volatile private var gpsLostSince: Long? = null
    private var snapshotCount = 0

    @Volatile private var stationarySince: Long? = null
    @Volatile private var idleConfirmDeadline: Long? = null

    /** Gravação de diagnóstico da sessão atual (null quando desligada em Ajustes). */
    @Volatile private var recorder: DiagnosticRecorder? = null
    private var scanDone = false

    private val recordedDtcs = HashSet<String>()
    private val lastAlertNotifiedAt = HashMap<String, Long>()

    private val dao by lazy { AppDatabase.get(this).tripDao() }

    /** Veículo da captura em andamento. */
    @Volatile private var vehicleId: String = Vehicles.FIRST_ID
    @Volatile private var expectedFieldSet = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        current = this
        super.onCreate()
        isRunning = true
        serial = BluetoothSerialManager(this)
        ble = BleSerialManager(this)
        createChannels(this)
        installCrashHandler(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> requestStop(intent.getStringExtra(EXTRA_REASON) ?: REASON_USER_STOP)
            ACTION_KEEP_ALIVE, ACTION_LINK_LOST -> {
                // Aviso que chega sem captura em andamento (por exemplo, o ACL_DISCONNECTED do próprio encerramento,
                // ao fechar o Bluetooth do ELM327): não pode manter o serviço de pé.
                if (sessionJob?.isActive != true || finishing.get()) {
                    Log.i(TAG, "${intent.action} sem captura em andamento: ignorado")
                    if (stopJob?.isActive != true) finishService()
                    return START_NOT_STICKY
                }
                if (intent.action == ACTION_KEEP_ALIVE) keepAlive()
                else {
                    Log.i(TAG, "ACL_DISCONNECTED do adaptador recebido")
                    closeObdLinks() // a CommandQueue recebe IOException e o laço de conexão decide
                }
            }
            else -> startSession(intent?.getStringExtra(EXTRA_REASON) ?: "sticky_restart")
        }
        return START_STICKY
    }

    override fun onDestroy() {
        if (current === this) current = null
        isRunning = false
        isStopping = false
        closeRecorder()
        scope.cancel()
        stopLocationUpdates()
        stopTpms()
        closeObdLinks()
        releaseWakeLock()
        AlertVoice.release()
        super.onDestroy()
    }

    // =================================================================================
    //  Sessão de captura
    // =================================================================================

    private fun startSession(trigger: String) {
        if (sessionJob?.isActive == true) return
        if (!promoteToForeground()) {
            stopSelf()
            return
        }
        finishing.set(false)
        isStopping = false
        Log.i(TAG, "Iniciando captura (gatilho: $trigger)")
        acquireWakeLock()
        sessionJob = scope.launch { runSession(trigger) }
    }

    private suspend fun runSession(trigger: String) {
        val loaded = try {
            ProfileParser.loadSelected(this)
        } catch (e: Exception) {
            Log.e(TAG, "Perfil inválido", e)
            TelemetryHub.update { it.copy(connection = ConnectionStatus.ERROR, statusMessage = e.message ?: "Perfil inválido") }
            requestStop(REASON_PROFILE_ERROR)
            return
        }
        TelemetryHub.reset(loaded)
        startTpms()
        idleTimeoutS = CapturePolicy.idleTimeoutS(AppSettings.idleTimeoutMin(this), loaded.profile.powerManagement.idleTimeoutS)
        lastGpsFixMono = SystemClock.elapsedRealtime()
        gpsLostSince = null
        expectedFieldSet = false

        // Retomada: uma captura que começa logo depois da anterior continua a mesma viagem.
        val now = System.currentTimeMillis()
        // O veículo não muda durante a captura (Ajustes bloqueia a troca): tudo o que ela grava é dele.
        val vehicleId = Vehicles.selectedId(this)
        this.vehicleId = vehicleId
        val last = dao.lastTrip(vehicleId)
        val lastSampleAt = last?.let { dao.lastTelemetryAt(it.id) }
        val resumeId = CapturePolicy.tripToResume(last, lastSampleAt, loaded.id, now, AppSettings.resumeWindowMin(this) * 60_000L)
        dao.closeDanglingTrips(now)
        val acc = if (resumeId != null && last != null) {
            dao.reopenTrip(resumeId)
            TripAccumulator(resumeId, last.startTime, loaded.id, loaded.profile.obdSpeedFactor, vehicleId).apply { restore(last) }
        } else {
            TripAccumulator(dao.insertTrip(TripEntity(profileId = loaded.id, startTime = now, vehicleId = vehicleId)), now, loaded.id, loaded.profile.obdSpeedFactor, vehicleId)
        }
        trip = acc
        val tripId = acc.tripId
        // Mesma referência da retomada (CapturePolicy): sem fim nem amostra, conta do início da viagem
        val gapS = if (resumeId != null && last != null) {
            (now - (maxOf(last.endTime ?: 0L, lastSampleAt ?: 0L).takeIf { it > 0 } ?: last.startTime)) / 1000
        } else {
            null
        }
        Log.i(TAG, if (gapS != null) "Retomando a viagem $tripId (pausa de ${gapS}s)" else "Nova viagem $tripId")
        openRecorder(loaded, trigger, tripId, gapS)
        synchronized(recordedDtcs) { recordedDtcs.clear() }
        val userAlerts = ProfileParser.compileUserAlarms(loaded, AppSettings.userAlarms(this))
        Log.i(TAG, "Alarmes do usuário nesta captura: ${userAlerts.size}")
        engine = TelemetryEngine(
            profile = loaded,
            ethanolPercent = AppSettings.ethanolPercent(this, loaded.profile.fuel?.defaultEthanolPct ?: 0.0),
            fuelLevelL = AppSettings.fuelLevel(this),
            fuelCorrection = AppSettings.fuelCorrection(this).factor,
            fuelCorrectionEthanol = AppSettings.fuelCorrectionEthanol(this)?.factor,
            userAlerts = userAlerts,
            atmosphericKpa = AppSettings.atmosphericKpa(this),
            fuelPricePerL = AppDatabase.get(this).fuelUpDao().all(vehicleId).lastOrNull()?.let { f ->
                f.pricePerLiter ?: f.totalPrice?.takeIf { f.liters > 0 }?.div(f.liters)
            },
            lastFuelUpAt = AppDatabase.get(this).fuelUpDao().all(vehicleId).maxOfOrNull { it.timestamp },
            ethanolHint = ethanolHintFor(loaded),
            speedCorrectionPct = AppSettings.dashboard(this, loaded).speedCorrectionPct,
            imuCalibration = AppSettings.imuCalibration(this, vehicleId),
            compassCalibration = AppSettings.compassCalibration(this, vehicleId),
            trims = AppSettings.sensorTrims(this),
            phoneImuCalibration = AppSettings.phoneImuCalibration(this),
            speedCalibration = AppSettings.speedCalibration(this, vehicleId),
            profileSpeedFactor = loaded.profile.obdSpeedFactor,
            veTable = AppSettings.veTable(this, vehicleId),
            gasolineEthanolPct = AppSettings.gasolineEthanolPercent(this),
            relearn = refuelRelearnFor(loaded),
            drivingStyle = AppSettings.drivingStyle(this, vehicleId),
            medianKmPerL = runCatching {
                com.universal.obddashboard.telemetry.DriveScore.medianKmPerL(
                    dao.recentTrips(MEDIAN_TRIPS, vehicleId).filter { it.id != tripId }.map { it.distanceKm to it.fuelUsedL },
                )
            }.getOrNull(),
        ).also { e ->
            // Autonomia dos avisos pelo km/l do combustível que está no tanque (o do último abastecimento)
            e.rangeKmPerL = runCatching {
                val ups = AppDatabase.get(this).fuelUpDao().all(vehicleId)
                FuelLog.summary(ups).kmPerLFor(ups.maxByOrNull { it.timestamp }?.fuelType)
            }.getOrNull()
        }
        sampleMarks = com.universal.obddashboard.telemetry.SampleMarks()
        // Viagem retomada: o computador de bordo continua de onde parou, refeito pelas amostras gravadas.
        if (resumeId != null) runCatching { engine?.restoreStats(dao.telemetryForTrip(tripId)) }
        TelemetryHub.update { it.copy(tripId = tripId, tripStartedAt = acc.startTime, tripDistanceKm = acc.distanceKm, userAlarmsLoaded = userAlerts.size) }
        startLocationUpdates(highAccuracy = true)
        // Voz dos avisos aberta já no início, para o primeiro aviso não chegar atrasado
        if (AppSettings.alertVoice(this) != AlertSpeech.OFF) AlertVoice.prewarm(this)

        scope.launch(Dispatchers.IO) { maintenanceReminder() }
        val reason = coroutineScope {
            val workers = listOfNotNull(
                launch { derivedLoop(loaded) },
                launch { telemetryLogLoop(loaded) },
                launch { statusNotificationLoop() },
                launch { remoteUploadLoop() },
                launch { remoteLiveLoop(loaded) },
                launch { canListenLoop(loaded) },
                recorder?.let { launch { diagnosticSnapshotLoop() } },
            )
            val r = connectionLoop(loaded)
            workers.forEach { it.cancel() }
            r
        }
        requestStop(reason)
    }

    /** Fecha o adaptador OBD, clássico ou BLE (só um está aberto; fechar o outro não faz nada). */
    private fun closeObdLinks() {
        serial.close()
        ble.close()
    }

    /** Última leitura decodificada da escuta CAN (relógio de [SystemClock.elapsedRealtime]). */
    @Volatile private var lastCanValuesAt = 0L
    private fun canBusAlive() = lastCanValuesAt > 0 && SystemClock.elapsedRealtime() - lastCanValuesAt < CAN_ALIVE_MS

    /** Conecta, inicializa e executa a fila; reconecta em quedas. Retorna o motivo de encerramento. */
    private suspend fun connectionLoop(loaded: LoadedProfile): String {
        val policy = ConnectRetryPolicy(loaded.profile.powerManagement) { SystemClock.elapsedRealtime() }
        // O adaptador é lido uma vez por captura: trocar em Ajustes vale na próxima, e as reconexões
        // continuam no mesmo aparelho (em 31/12 uma troca no meio da viagem levou a reconexão para a multimídia).
        val names = AppSettings.adapterNames(this, loaded.profile.adapter.deviceNames)
        obdMissing = false

        while (true) {
            var decision: ConnectRetryPolicy.Decision? = null
            if (!serial.hasConnectPermission()) return REASON_BT_PERMISSION
            val choice = ObdAdapters.choose(serial, names)
            if (choice is ObdAdapters.Choice.NotPaired) {
                continueWithoutObd(loaded, REASON_NOT_PAIRED)?.let { return it }
                continue
            }

            try {
                // Só com a escuta, a nova tentativa do ELM327 não tira a captura do ar
                if (!obdMissing) setStatus(if (policy.everStreamed) ConnectionStatus.RECONNECTING else ConnectionStatus.CONNECTING, "Conectando a ${ObdAdapters.displayName(names)}…")
                val link: ObdLink
                val address: String
                when (choice) {
                    is ObdAdapters.Choice.Ble -> { ble.connect(choice.address); link = ble; address = choice.address }
                    is ObdAdapters.Choice.Classic -> { serial.connect(choice.device); link = serial; address = choice.device.address }
                    ObdAdapters.Choice.NotPaired -> return REASON_NOT_PAIRED
                }
                if (!obdMissing) setStatus(ConnectionStatus.INITIALIZING, "Inicializando ELM327 (${loaded.profile.protocol})…")

                val rec = recorder
                val transport: ElmTransport = rec?.let { LoggingTransport(link, it) } ?: link
                val q = CommandQueue(transport, loaded, this)
                queue = q
                val info = q.initialize()
                TelemetryHub.update {
                    it.copy(adapterVersion = info.version, disabledPids = info.disabledPids)
                }
                rec?.event("adapter") {
                    put("device", address)
                    put("transport", if (link === ble) "ble" else "classic")
                    if (link === ble) {
                        put("ble_service", ble.serviceLabel ?: "")
                        put("ble_payload", ble.payloadBytes)
                    }
                    put("version", info.version)
                    putJsonArray("supported_pids") { info.supportedPids?.sorted()?.forEach { add(JsonPrimitive("%02X".format(it))) } }
                    putJsonArray("disabled_pids") { info.disabledPids.forEach { add(JsonPrimitive(it)) } }
                }
                if (rec != null && !scanDone) {
                    scanDone = true
                    if (!obdMissing) setStatus(ConnectionStatus.INITIALIZING, "Varredura de diagnóstico da ECU…")
                    DiagnosticScan.run(transport, info.supportedPids, loaded.profile.adapter, rec)
                    AppSettings.setLastScanAt(this, loaded.id, System.currentTimeMillis())
                }
                if (obdMissing) {
                    obdMissing = false
                    obdMissingSince = null
                    recorder?.event("obd_back") { put("device", address) }
                }
                setStatus(ConnectionStatus.STREAMING, "Capturando • ${loaded.profile.ecuModel}")
                policy.onStreaming()
                q.idleMode = idleConfirmDeadline != null
                q.run()
            } catch (e: CancellationException) {
                throw e
            } catch (e: EcuSilentException) {
                Log.i(TAG, e.message ?: "ECU em silêncio")
                recorder?.error("connection", e)
                // Rede CAN ativa = ignição ligada: a central só parou de responder ao ELM327 (por exemplo,
                // depois de desligar e religar a chave no posto). Reinicia a conexão em vez de encerrar.
                // Sem a rede CAN, a votação do motor (tensão do ESP32, vibração) ainda pode dizer que ele está ligado
                val engineOn = TelemetryHub.state.value.derived.engineOn == true
                if (!canBusAlive() && !engineOn) return REASON_IGNITION_OFF
                recorder?.event("ecu_silent_can_alive") { put("engine_vote", TelemetryHub.state.value.derived.engineSource ?: "") }
                setStatus(ConnectionStatus.RECONNECTING, "Ignição ligada; reconectando à central…")
                delay(ECU_RETRY_MS)
                continue
            } catch (e: EcuNotRespondingException) {
                Log.w(TAG, e.message ?: "ECU não respondeu")
                recorder?.error("connection", e)
                decision = policy.onEcuNotResponding()
            } catch (e: Exception) {
                Log.w(TAG, "Falha no link OBD", e)
                recorder?.error("connection", e)
                decision = policy.onLinkFailure()
            } finally {
                queue = null
                closeObdLinks()
            }

            // Já só com a escuta: o ELM327 segue sendo tentado de tempos em tempos, sem contar tentativas
            if (obdMissing) {
                continueWithoutObd(loaded, REASON_ADAPTER_UNREACHABLE)?.let { return it }
                continue
            }
            when (val d = decision ?: policy.onLinkFailure()) { // run() só termina por exceção
                is ConnectRetryPolicy.Decision.GiveUp -> {
                    val reason = when (d.reason) {
                        ConnectRetryPolicy.GiveUpReason.ADAPTER_UNREACHABLE -> REASON_ADAPTER_UNREACHABLE
                        ConnectRetryPolicy.GiveUpReason.LINK_LOST -> REASON_BT_DISCONNECTED
                        ConnectRetryPolicy.GiveUpReason.IGNITION_NOT_DETECTED -> REASON_IGNITION_NOT_DETECTED
                    }
                    // Sem o ELM327, a captura segue com a escuta CAN (se ela estiver recebendo a rede do carro)
                    continueWithoutObd(loaded, reason)?.let { return it }
                }
                is ConnectRetryPolicy.Decision.Retry -> {
                    setStatus(
                        ConnectionStatus.RECONNECTING,
                        if (d.waitedS != null) "Aguardando ignição… (${d.waitedS} s)" else "Tentando reconectar (${d.attempt}/${d.max})…",
                    )
                    delay(d.delayMs)
                }
            }
        }
    }


    /** ELM327 fora e a captura seguindo só com a escuta CAN (e o GPS). */
    @Volatile private var obdMissing = false
    @Volatile private var obdMissingSince: Long? = null

    /**
     * O ELM327 não conectou ou caiu de vez ([obdReason]). Se a escuta CAN estiver recebendo a rede do carro, a captura
     * segue só com ela: avisa uma vez que parte da telemetria fica de fora, espera [OBD_RETRY_MS] e devolve null para o
     * laço tentar o ELM327 de novo. Devolve o motivo de encerramento quando não há escuta, quando ela não recebe nada
     * (ou para de receber: ignição desligada) ou sem a permissão do Bluetooth.
     */
    private suspend fun continueWithoutObd(loaded: LoadedProfile, obdReason: String): String? {
        if (loaded.canSignals.isEmpty() || AppSettings.canAdapterNames(this).isEmpty()) return obdReason
        while (true) {
            // A escuta pode ainda estar conectando (ela começa junto com o ELM327)
            val waitUntil = SystemClock.elapsedRealtime() + if (obdMissing) CAN_SILENT_STOP_MS else CAN_START_GRACE_MS
            while (!canBusAlive()) {
                if (SystemClock.elapsedRealtime() >= waitUntil) return if (obdMissing) REASON_CAN_SILENT else obdReason
                delay(CAN_POLL_MS)
            }
            if (!obdMissing) {
                obdMissing = true
                obdMissingSince = System.currentTimeMillis()
                recorder?.event("obd_missing") { put("reason", obdReason) }
                setStatus(ConnectionStatus.STREAMING, OBD_MISSING_STATUS)
                obdMissingAlert()?.let { notifyAlert(it) }
            }
            // Espera a próxima tentativa do ELM327; se a rede do carro silenciar nesse tempo, volta à espera acima
            val retryAt = SystemClock.elapsedRealtime() + OBD_RETRY_MS
            var silent = false
            while (SystemClock.elapsedRealtime() < retryAt) {
                if (!serial.hasConnectPermission()) return REASON_BT_PERMISSION
                if (!canBusAlive()) { silent = true; break }
                delay(CAN_POLL_MS)
            }
            if (!silent) return null
        }
    }

    /** Aviso fixo enquanto a captura segue sem o ELM327. */
    private fun obdMissingAlert(): ActiveAlert? = obdMissingSince?.takeIf { obdMissing }?.let { since ->
        ActiveAlert(ALERT_OBD_MISSING, AlertLevel.WARNING, OBD_MISSING_ALERT, since, notify = true)
    }

    // ---------------- CommandQueue.Listener ----------------

    override fun onValues(values: Map<String, Double>, timestamp: Long) =
        TelemetryHub.mergeValues(values, timestamp)

    override fun onDtcs(kind: DtcKind, codes: List<String>, timestamp: Long) {
        recorder?.event("dtcs") {
            put("kind", kind.name)
            putJsonArray("codes") { codes.forEach { add(JsonPrimitive(it)) } }
        }
        TelemetryHub.update {
            when (kind) {
                DtcKind.CONFIRMED -> it.copy(confirmedDtcs = codes)
                DtcKind.PENDING -> it.copy(pendingDtcs = codes)
                DtcKind.PERMANENT -> it
            }
        }
        val t = trip ?: return
        val newCodes = synchronized(recordedDtcs) { codes.filter { recordedDtcs.add("${kind.name}:$it") } }
        if (newCodes.isEmpty()) return

        val snapshot = TelemetryHub.state.value
        val profile = TelemetryHub.profile ?: return
        scope.launch(Dispatchers.IO) {
            for (code in newCodes) {
                try {
                    if (dao.countDtc(t.tripId, code, kind.name) == 0) {
                        dao.insertDtc(freezeFrame(code, kind, t.tripId, timestamp, snapshot, profile))
                    }
                } catch (e: Exception) {
                    Log.e(TAG, "Falha ao gravar DTC $code", e)
                }
            }
            // Congelamento de quadro da própria ECU (modo 02), lido uma vez por falha nova; só consulta.
            queue?.requestEcuFreezeFrame { ff -> ff?.let { saveEcuFreezeFrame(t.tripId, it) } }
        }
        if (kind == DtcKind.CONFIRMED) {
            val described = newCodes.joinToString { code -> profile.profile.describeDtc(code)?.let { "$code ($it)" } ?: code }
            notifyAlert(
                ActiveAlert("dtc_${newCodes.joinToString("_")}", AlertLevel.CRITICAL,
                    "Nova falha registrada: $described", timestamp, notify = true),
            )
        }
    }

    override fun onCommandStatus(pidId: String, message: String, disabled: Boolean) {
        Log.i(TAG, "PID $pidId: $message")
        recorder?.event("pid_status") {
            put("pid", pidId)
            put("message", message)
            put("disabled", disabled)
        }
        if (disabled) TelemetryHub.update { it.copy(disabledPids = (it.disabledPids + pidId).distinct()) }
    }

    private fun saveEcuFreezeFrame(tripId: Long, ff: CommandQueue.EcuFreezeFrame) {
        val json = buildJsonObject {
            put("code", ff.code)
            putJsonObject("values") { ff.values.forEach { (k, v) -> put(k, v) } }
        }.toString()
        recorder?.event("ecu_freeze_frame") { put("code", ff.code); put("values", json) }
        scope.launch(Dispatchers.IO) {
            try {
                dao.setEcuFreeze(tripId, ff.code, json)
            } catch (e: Exception) {
                Log.e(TAG, "Falha ao gravar o congelamento de quadro da ECU", e)
            }
        }
    }

    private fun freezeFrame(
        code: String,
        kind: DtcKind,
        tripId: Long,
        timestamp: Long,
        s: DashboardState,
        profile: LoadedProfile,
    ): DiagnosticTroubleCodeEntity {
        val r = profile.profile.roles
        val gps = s.gps?.takeIf { timestamp - it.timestamp < 30_000 }
        return DiagnosticTroubleCodeEntity(
            vehicleId = vehicleId,
            tripId = tripId,
            code = code,
            kind = kind.name,
            detectedAt = timestamp,
            milOn = s.value(r.milOn, timestamp, 30_000)?.let { it >= 1.0 },
            rpm = s.value(r.rpm, timestamp),
            speedKmh = s.value(r.speed, timestamp) ?: gps?.speedKmh,
            engineLoadPct = s.value(r.engineLoad, timestamp),
            coolantC = s.value(r.coolantTemp, timestamp),
            throttlePct = s.value(r.throttle, timestamp),
            voltage = s.value(r.batteryVolts, timestamp),
            latitude = gps?.latitude,
            longitude = gps?.longitude,
            gpsAccuracyM = gps?.accuracyM,
        )
    }

    // =================================================================================
    //  Laços periódicos
    // =================================================================================

    private suspend fun derivedLoop(loaded: LoadedProfile) {
        var last = SystemClock.elapsedRealtime()
        while (true) {
            delay(DERIVED_TICK_MS)
            val mono = SystemClock.elapsedRealtime()
            val dtS = (mono - last) / 1000.0
            last = mono
            val now = System.currentTimeMillis()
            val state = TelemetryHub.state.value
            val eng = engine ?: continue
            TelemetryHub.takeFuelOverride()?.let { o ->
                o.ethanolPercent?.let { eng.ethanolPercent = it }
                o.fuelLevelL?.let { eng.fuelLevelL = it }
                o.fuelCorrection?.let { eng.fuelCorrection = it }
                o.fuelCorrectionEthanol?.let { eng.fuelCorrectionEthanol = it.takeIf { f -> f > 0 } }
                recorder?.event("fuel_settings") {
                    o.ethanolPercent?.let { put("ethanol_pct", it) }
                    o.fuelLevelL?.let { put("fuel_level_l", it) }
                    o.fuelCorrection?.let { put("fuel_correction", it) }
                    o.fuelCorrectionEthanol?.let { put("fuel_correction_ethanol", it) }
                }
            }

            while (true) {
                val r = TelemetryHub.takeImuRequest() ?: break
                eng.imuRequest(r, now)
                when (r) {
                    TelemetryHub.ImuRequest.TRIMS -> eng.setTrims(AppSettings.sensorTrims(this))
                    TelemetryHub.ImuRequest.FORGET_IMU -> AppSettings.clearImuCalibration(this, vehicleId)
                    TelemetryHub.ImuRequest.FORGET_COMPASS -> AppSettings.clearCompassCalibration(this, vehicleId)
                    TelemetryHub.ImuRequest.FORGET_SPEED -> AppSettings.clearSpeedCalibration(this, vehicleId)
                    else -> Unit
                }
                recorder?.event("imu_request") {
                    put("kind", r.name)
                    if (r == TelemetryHub.ImuRequest.TRIMS) AppSettings.sensorTrims(this@ObdForegroundService).let { t ->
                        put("pitch_deg", t.pitchDeg)
                        put("roll_deg", t.rollDeg)
                        put("heading_deg", t.headingDeg)
                    }
                }
            }

            val result = eng.compute(state, trip, now, dtS)
            result.timedRuns.forEach { AppSettings.recordTimedRun(this, it, now) }
            result.drivingStyle?.let { AppSettings.setDrivingStyle(this, vehicleId, it) }
            sampleMarks.onResult(result.driveEvents, result.timedRuns, result.driveMetrics)
            result.driveEvents.forEach { e ->
                recorder?.event("drive_event") { put("kind", e.type.code); put("g", e.g); put("kmh", e.speedKmh) }
            }
            result.atmosphericKpa?.let { AppSettings.setAtmosphericKpa(this, it) }
            result.imuCalibration?.let { AppSettings.setImuCalibration(this, it, vehicleId) }
            result.compassCalibration?.let { AppSettings.setCompassCalibration(this, it, vehicleId) }
            result.phoneImuCalibration?.let { AppSettings.setPhoneImuCalibration(this, it) }
            result.speedCalibration?.let { AppSettings.setSpeedCalibration(this, vehicleId, it) }
            result.veTable?.let { AppSettings.setVeTable(this, vehicleId, it) }
            result.positionCorrection?.let { c -> trip?.tripId?.let { id -> correctEstimatedTrack(id, c) } }
            if (mono - lastHealthSaveMono >= HEALTH_SAVE_MS) {
                lastHealthSaveMono = mono
                saveHealth(loaded, TelemetryHub.state.value)
            }
            val gpsAlert = gpsLostAlert(loaded, state, now, mono)
            val (tireAlerts, tireRaised) = tpmsAlerts(now, state.value(loaded.profile.roles.speed, now, maxAgeMs = 5000) ?: state.gps?.speedKmh)
            TelemetryHub.update {
                it.copy(derived = result.derived, alerts = result.alerts + listOfNotNull(gpsAlert, obdMissingAlert()) + tireAlerts, tripDistanceKm = trip?.distanceKm ?: 0.0)
            }
            (result.newlyRaised + tireRaised).forEach { a ->
                recorder?.event("alert") {
                    put("id", a.id)
                    put("level", a.level.name)
                    put("message", a.message)
                }
            }
            (result.newlyRaised + tireRaised).filter { it.notify && it.level != AlertLevel.INFO }.forEach { notifyAlert(it) }
            powerTick(loaded, state, now)
        }
    }

    private suspend fun telemetryLogLoop(loaded: LoadedProfile) {
        var iteration = 0
        while (true) {
            delay(loaded.profile.telemetryLogIntervalMs)
            val t = trip ?: continue
            val s = TelemetryHub.state.value
            if (s.connection != ConnectionStatus.STREAMING && s.gps == null) continue
            try {
                dao.insertTelemetry(withMarks(buildSample(loaded, t.tripId, s)))
                if (++iteration % TRIP_FLUSH_EVERY == 0) {
                    dao.updateTrip(t.toEntity())
                    engine?.fuelLevelL?.let { AppSettings.setFuelLevel(this, it) }
                }
            } catch (e: Exception) {
                Log.e(TAG, "Falha ao gravar telemetria", e)
            }
        }
    }

    /** Envio ao servidor, só se a pessoa pareou. Falha de rede nunca atrapalha a captura. */
    private suspend fun remoteUploadLoop() {
        var failures = 0
        while (true) {
            delay(RemoteUploader.backoffMs(failures))
            try {
                val result = RemoteSync.drain(this)
                failures = if (result?.outcome == RemoteUploader.Outcome.RETRY) failures + 1 else 0
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                failures += 1
                Log.w(TAG, "Falha no envio remoto: ${e.javaClass.simpleName}")
            }
        }
    }

    /** Última leitura para o Painel do veículo. Não guarda nada: se falhar, a próxima já é mais nova. */
    /**
     * Escuta CAN (ESP32), em paralelo ao ELM327: só lê. As leituras entram como as demais saídas do
     * perfil; o nível do tanque ancora a estimativa de combustível e o hodômetro do painel vira a
     * referência do Total. Sem sinais no perfil ou sem adaptador escolhido, não faz nada.
     */
    private suspend fun canListenLoop(loaded: LoadedProfile) {
        val names = AppSettings.canAdapterNames(this)
        if (loaded.canSignals.isEmpty() || names.isEmpty()) return
        val roles = loaded.profile.roles
        val tank = loaded.profile.fuel?.tankCapacityL?.let { TankAnchor(it) }
        var odometerSyncedKm: Double? = null
        val link = CanListenLink(
            this, loaded.canSignals,
            onValues = { raw, ts ->
                lastCanValuesAt = SystemClock.elapsedRealtime()
                // Bateria do ESP32 com a calibração feita no app (Ajustes → Calibração)
                val values = AppSettings.batteryCalibration(this)?.apply(raw) ?: raw
                TelemetryHub.mergeValues(values, ts)
                val s = TelemetryHub.state.value
                val speed = s.value(roles.speed, ts) ?: s.value(roles.canSpeed, ts)
                roles.fuelLevelPct?.let { values[it] }?.let { pct ->
                    tank?.onReading(pct, speed, ts, engine?.fuelLevelL, AppSettings.fuelLevelManualAt(this))?.let { liters ->
                        TelemetryHub.requestFuelOverride(TelemetryHub.FuelOverride(fuelLevelL = liters))
                    }
                }
                roles.odometer?.let { values[it] }?.let { km ->
                    val started = s.tripStartedAt
                    // O Total acompanha o hodômetro do painel a cada km novo, não só no começo da captura:
                    // a distância calculada pelo app entre um km e outro só preenche o intervalo.
                    if (started != null && km != odometerSyncedKm) {
                        odometerSyncedKm = km
                        AppSettings.setOdometerRef(this, AppSettings.OdometerRef(km - s.tripDistanceKm, started))
                        recorder?.event("odometer_sync") { put("km", km); put("trip_km", s.tripDistanceKm) }
                    }
                }
            },
            onLink = { link -> TelemetryHub.update { it.copy(canLink = link) } },
            onInfo = { info ->
                TelemetryHub.update { it.copy(canInfo = info) }
                runCatching { com.universal.obddashboard.remote.DeviceStatus.onAdapterInfo(this@ObdForegroundService, vehicleId, info) }
                    .onFailure { Log.w(TAG, "Falha ao guardar o estado do ESP32", it) }
                // Versão do firmware e se ele aceita atualização pelo app: a tela oferece a versão nova sem conexão
                runCatching { FirmwareUpdate.remember(this@ObdForegroundService, vehicleId, info) }
                    .onFailure { Log.w(TAG, "Falha ao guardar a versão do ESP32", it) }
            },
            onStatus = { text ->
                TelemetryHub.update { it.copy(canStatus = text) }
                recorder?.event("esp32_status") { put("text", text) }
            },
            // Com a gravação de diagnóstico ligada, os quadros brutos do ESP32 vão ao mesmo arquivo do ELM327,
            // no mesmo relógio: dá para comparar as duas fontes depois.
            // Só as linhas recebidas: o que o app manda ao ESP32 (a senha do Bluetooth) nunca vai à gravação.
            onRaw = recorder?.let { rec -> { line -> rec.event("esp32") { put("l", line) } } },
            vehicleId = vehicleId,
        )
        canListen = link
        try {
            link.run(names)
        } finally {
            if (canListen === link) canListen = null
        }
    }

    /** Escuta CAN em uso, para fechar a conexão com o ESP32 na hora do encerramento. */
    @Volatile private var canListen: CanListenLink? = null

    /**
     * Total do app: hodômetro informado em Ajustes + distância das viagens desde então (a viagem em
     * andamento conta até a última gravação). null se o hodômetro nunca foi informado.
     */
    private suspend fun appOdometerKm(): Double? {
        val ref = AppSettings.odometerRef(this) ?: return null
        return runCatching { ref.km + HistoryKeeper.distanceSinceKm(AppDatabase.get(this), ref.since, vehicleId) }.getOrNull()
    }

    private suspend fun remoteLiveLoop(loaded: LoadedProfile) {
        val c = applicationContext
        var wait = RemoteUploader.LIVE_IDLE_MS
        // Computador de bordo para o painel web: a parte do banco é relida a cada minuto
        var pcBase: TripComputerStore.Base? = null
        var pcRealKmPerL: Double? = null
        var pcLoadedAt = 0L
        while (true) {
            delay(wait)
            wait = RemoteUploader.LIVE_IDLE_MS
            val t = trip ?: continue
            if (!RemoteSettings.enabled(c)) continue
            val token = RemoteSettings.token(c) ?: continue
            val s = TelemetryHub.state.value
            if (s.connection != ConnectionStatus.STREAMING) continue
            wait = try {
                val odometerNow = appOdometerKm()
                if (System.currentTimeMillis() - pcLoadedAt > PC_REFRESH_MS) {
                    pcLoadedAt = System.currentTimeMillis()
                    val db = AppDatabase.get(c)
                    pcBase = runCatching { TripComputerStore.load(c, db, vehicleId, t.tripId, loaded.profile.fuel, loaded.profile.roles.odometer) }.getOrNull()
                    pcRealKmPerL = runCatching { FuelLog.summary(db.fuelUpDao().all(vehicleId)).avgKmPerL }.getOrNull()
                }
                val pc = TripComputerStore.snapshot(pcBase, s, true, pcRealKmPerL, s.derived.fuelRemainingL)
                val body = withContext(Dispatchers.Default) {
                    val v = loaded.profile
                    val dash = AppSettings.dashboard(c, loaded)
                    val d = s.derived
                    val refPct = AppSettings.gasolineEthanolPercent(c) ?: v.fuel?.gasolineEthanolPct
                    val refFactor = v.fuel?.gasolineEnergyFactor(refPct)
                    val refNow = v.fuel?.referenceFor(refPct)
                    RemotePayload.live(
                        buildSample(loaded, t.tripId, s),
                        RemoteSettings.sendGps(c),
                        s.confirmedDtcs,
                        mapOf(
                            "derived.instantKmPerL" to d.instantKmPerL,
                            "derived.tripKmPerL" to d.tripKmPerL,
                            "derived.tripFuelUsedL" to d.tripFuelUsedL,
                            "derived.fuelRemainingL" to d.fuelRemainingL,
                            "derived.recommendedGear" to d.recommendedGear?.toDouble(),
                            "derived.estimatedLoadPct" to d.estimatedLoadPct,
                            "derived.vacuumKpa" to d.vacuumKpa,
                            "derived.mapOffsetKpa" to d.mapOffsetKpa,
                            "derived.imuStage" to d.imuStage?.toDouble(),
                            "derived.accelG" to d.accelG,
                            "derived.lateralG" to d.lateralG,
                            "derived.slopePct" to d.slopePct,
                            "derived.impactG" to d.impactG,
                            "derived.bumps" to d.bumps.toDouble().takeIf { d.imuStage != null || d.bumps > 0 },
                            "derived.maxBrakeG" to d.maxBrakeG,
                            "derived.maxAccelG" to d.maxAccelG,
                            "derived.maxLateralG" to d.maxLateralG,
                            "derived.tripCost" to d.tripCost,
                            "derived.estimatedGear" to d.estimatedGear?.toDouble(),
                            "derived.shiftUp" to if (d.shiftUp) 1.0 else 0.0,
                            "trip_distance_km" to s.tripDistanceKm,
                            "trip.startedAt" to s.tripStartedAt?.toDouble(),
                            "dash.rpmMax" to dash.rpmMax,
                            "dash.rpmRedline" to dash.rpmRedline,
                            "dash.speedMax" to dash.speedMax,
                            "dash.speedCorrectionPct" to dash.speedCorrectionPct,
                            "dash.voltageMin" to dash.voltageMin,
                            "dash.voltageMax" to dash.voltageMax,
                            "dash.thermostatC" to v.thermal?.thermostatOpenC?.toDouble(),
                            "dash.fan1C" to v.thermal?.fanStage1C?.toDouble(),
                            "dash.fan2C" to v.thermal?.fanStage2C?.toDouble(),
                            "dash.criticalC" to v.thermal?.criticalC?.toDouble(),
                            "dash.tankL" to v.fuel?.tankCapacityL,
                            "dash.reserveL" to v.fuel?.reserveMaxL,
                            // Consumo oficial do modelo (perfil, km/l), para o painel comparar com o medido; a gasolina já
                            // vem corrigida da E22 do ensaio para o teor de etanol de hoje (energia por litro)
                            "dash.refGasCityKmL" to refNow?.gasolineCity,
                            "dash.refGasHwyKmL" to refNow?.gasolineHighway,
                            "dash.refEthCityKmL" to refNow?.ethanolCity,
                            "dash.refEthHwyKmL" to refNow?.ethanolHighway,
                            "dash.refGasAdjustPct" to refFactor?.let { (it - 1) * 100 },
                            "dash.refGasEthanolPct" to refPct.takeIf { refFactor != null },
                            "dash.refGasTestEthanolPct" to refNow?.gasolineTestEthanolPct.takeIf { refFactor != null },
                            // Total do app (hodômetro informado + viagens desde então), para o painel web
                            "app.odometer_km" to odometerNow,
                        ) + dynamicsForRemote(d) + pc.metrics(),
                        s.alerts.map { RemotePayload.LiveAlert(it.level.name, it.message) },
                        BuildConfig.VERSION_NAME,
                        AppSettings.dashPrefs(c),
                        AppSettings.privacyZones(c),
                        tpmsSnapshot(),
                    )
                }
                val viewers = withContext(Dispatchers.IO) { RemoteClient(RemoteSettings.baseUrl(c)).live(token, body) }
                RemoteUploader.liveDelayMs(viewers)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                RemoteUploader.LIVE_ERROR_MS
            }
        }
    }

    private fun buildSample(loaded: LoadedProfile, tripId: Long, s: DashboardState): TelemetryLogEntity {
        val now = System.currentTimeMillis()
        val r = loaded.profile.roles
        val roleIds = setOf(
            r.rpm, r.speed, r.throttle, r.map, r.coolantTemp, r.intakeTemp, r.batteryVolts,
            r.timingAdvance, r.engineLoad, r.stft, r.ltft, r.lambdaVoltage,
        )
        val extras = JSONObject()
        // Pré-diagnóstico da viagem (de vez em quando, logo depois de gravar o histórico): primeiro, para caber no limite
        healthForPanel.getAndSet(null)?.forEach { (id, value) -> extras.put(id, value) }
        for ((id, reading) in s.readings) {
            if (id !in roleIds && now - reading.timestamp <= DashboardState.STALE_AFTER_MS) extras.put(id, reading.value)
        }
        // Cálculos do app junto com as leituras: o painel web reproduz a viagem como ela apareceu aqui.
        for ((id, value) in derivedForHistory(s.derived)) {
            if (value != null && value.isFinite()) extras.put(id, value)
        }
        val gps = s.gps?.takeIf { now - it.timestamp < 5000 }
        // Sem GPS: a posição estimada (marcada em derived.positionEstimated; acertada quando o GPS voltar)
        val d = s.derived
        val est = gps == null && d.positionEstimated && d.estLatitude != null && d.estLongitude != null
        return TelemetryLogEntity(
            tripId = tripId,
            timestamp = now,
            rpm = s.value(r.rpm, now),
            speedObdKmh = s.value(r.speed, now),
            speedGpsKmh = gps?.speedKmh,
            throttlePct = s.value(r.throttle, now),
            mapKpa = s.value(r.map, now),
            coolantC = s.value(r.coolantTemp, now),
            intakeC = s.value(r.intakeTemp, now),
            voltage = s.value(r.batteryVolts, now),
            timingAdvance = s.value(r.timingAdvance, now),
            engineLoadPct = s.value(r.engineLoad, now),
            stftPct = s.value(r.stft, now),
            ltftPct = s.value(r.ltft, now),
            lambdaV = s.value(r.lambdaVoltage, now),
            fuelLph = s.derived.fuelLph,
            latitude = gps?.latitude ?: d.estLatitude.takeIf { est },
            longitude = gps?.longitude ?: d.estLongitude.takeIf { est },
            gpsAccuracyM = gps?.accuracyM ?: d.estAccuracyM?.toFloat().takeIf { est },
            extraJson = if (extras.length() > 0) extras.toString() else null,
        )
    }

    /** Eventos de direção, corridas medidas e a nota (ver SampleMarks): só nas amostras gravadas, não na leitura ao vivo. */
    @Volatile private var sampleMarks = com.universal.obddashboard.telemetry.SampleMarks()

    private fun withMarks(sample: TelemetryLogEntity): TelemetryLogEntity {
        val marks = sampleMarks.take(sample.timestamp)
        if (marks.isEmpty()) return sample
        // As marcas vão na frente: o envio ao painel corta a amostra em 200 valores (RemotePayload.MAX_METRICS)
        val extras = JSONObject()
        for ((k, v) in marks) extras.put(k, v)
        sample.extraJson?.let { runCatching { JSONObject(it) }.getOrNull() }?.let { old ->
            for (k in old.keys()) if (!extras.has(k)) extras.put(k, old.get(k))
        }
        return sample.copy(extraJson = extras.toString())
    }

    /** Valores calculados que vão no histórico da viagem (mesmos nomes da leitura ao vivo). */
    private fun derivedForHistory(d: DerivedMetrics): Map<String, Double?> = mapOf(
        "derived.instantKmPerL" to d.instantKmPerL,
        "derived.tripKmPerL" to d.tripKmPerL,
        "derived.tripFuelUsedL" to d.tripFuelUsedL,
        "derived.fuelRemainingL" to d.fuelRemainingL,
        "derived.recommendedGear" to d.recommendedGear?.toDouble(),
        "derived.estimatedGear" to d.estimatedGear?.toDouble(),
        "derived.shiftUp" to if (d.shiftUp) 1.0 else 0.0,
        "derived.estimatedLoadPct" to d.estimatedLoadPct,
        "derived.vacuumKpa" to d.vacuumKpa,
        "derived.mapOffsetKpa" to d.mapOffsetKpa,
        "derived.imuStage" to d.imuStage?.toDouble(),
        "derived.accelG" to d.accelG,
        "derived.lateralG" to d.lateralG,
        "derived.slopePct" to d.slopePct,
        "derived.impactG" to d.impactG,
        "derived.bumps" to d.bumps.toDouble().takeIf { d.imuStage != null || d.bumps > 0 },
        "derived.maxBrakeG" to d.maxBrakeG,
        "derived.maxAccelG" to d.maxAccelG,
        "derived.maxLateralG" to d.maxLateralG,
        "derived.tripCost" to d.tripCost,
        "pc.ecoBand" to d.ecoBand?.toDouble(),
    ) + dynamicsForRemote(d) + crossForRemote(d) + healthLevels

    /** Fontes cruzadas: o painel web mostra de onde veio cada valor e as conferências. */
    private fun crossForRemote(d: DerivedMetrics): Map<String, Double?> = mapOf(
        // 1 = ESP32, 2 = celular
        "derived.imuSource" to when (d.imuSource) { TelemetryEngine.SOURCE_ESP32 -> 1.0; TelemetryEngine.SOURCE_PHONE -> 2.0; else -> null },
        "derived.pressureSource" to when (d.pressureSource) { TelemetryEngine.SOURCE_ESP32 -> 1.0; TelemetryEngine.SOURCE_PHONE -> 2.0; else -> null },
        "derived.positionEstimated" to if (d.positionEstimated) 1.0 else null,
        "derived.estDistanceM" to d.estDistanceM,
        "derived.speedFactor" to d.speedFactor,
        "derived.speedFactorKm" to d.speedFactorKm.takeIf { it > 0 },
        "derived.engineOn" to d.engineOn?.let { if (it) 1.0 else 0.0 },
        // 1 = RPM, 2 = tensão, 3 = vibração
        "derived.engineSource" to when (d.engineSource) { EngineVote.SOURCE_RPM -> 1.0; EngineVote.SOURCE_VOLTS -> 2.0; EngineVote.SOURCE_VIBRATION -> 3.0; else -> null },
        "derived.slopeBaroPct" to d.slopeBaroPct,
        "derived.slopeDiffDeg" to d.slopeDiffDeg,
        "derived.ambientC" to d.ambientC,
        "derived.battRestV" to d.battRestV,
        "derived.battCrankV" to d.battCrankV,
        "derived.battDiffV" to d.battDiffV,
        "derived.battRestSocPct" to d.battRestSocPct,
        "derived.battCrankS" to d.battCrankS,
        "derived.battCrankAttempts" to d.battCrankAttempts?.toDouble(),
        "derived.battCrankRecoverS" to d.battCrankRecoverS,
        "derived.battCrankPeakV" to d.battCrankPeakV,
        "derived.fuelRelearnPct" to d.fuelRelearnPct,
        "derived.battGainAuto" to d.battGainAuto,
        "derived.estAccuracyM" to d.estAccuracyM,
        // 1 = OBD (010D), 2 = rede CAN do painel
        "derived.speedSource" to d.speedSource?.toDouble(),
        // 1 = injeção (rede CAN), 2 = cálculo pelo MAP
        "derived.fuelSource" to d.fuelSource?.toDouble(),
        "derived.veCellsPct" to d.veCellsPct,
    )

    /** GPS voltou: espalha o erro da posição estimada pelos pontos gravados no trecho. */
    private fun correctEstimatedTrack(tripId: Long, c: DeadReckoning.Correction) {
        recorder?.event("position_corrected") {
            put("from", c.fromMs)
            put("to", c.toMs)
            put("distance_m", c.distanceM)
            val lat = TelemetryHub.state.value.gps?.latitude ?: 0.0
            put("error_m", Math.hypot(c.dLat * 111_320.0, c.dLon * 111_320.0 * Math.cos(Math.toRadians(lat))))
            c.gyroBiasDps?.let { put("gyro_bias_dps", it) }
            c.scale?.let { put("scale", it) }
            put("knots", c.knots.size)
        }
        scope.launch(Dispatchers.IO) {
            // Trecho a trecho entre os nós, no aparelho e (depois) no painel
            runCatching { RemoteSync.correctTrack(this@ObdForegroundService, vehicleId, tripId, c) }.onFailure { Log.w(TAG, "Falha ao acertar o percurso estimado", it) }
        }
    }

    /** Aba Dinâmica: o painel web mostra a mesma tela, ao vivo e no histórico. */
    private fun dynamicsForRemote(d: DerivedMetrics): Map<String, Double?> = mapOf(
        "derived.pitchDeg" to d.pitchDeg,
        "derived.rollDeg" to d.rollDeg,
        "derived.yawDps" to d.yawDps,
        "derived.maxPitchDeg" to d.maxPitchDeg,
        "derived.maxRollDeg" to d.maxRollDeg,
        "derived.driveState" to d.driveState?.toDouble(),
        "derived.headingDeg" to d.headingDeg,
        // 1 = GPS, 2 = magnetômetro
        "derived.headingSource" to when (d.headingSource) { "gps" -> 1.0; "mag" -> 2.0; "phone" -> 3.0; "both" -> 4.0; else -> null },
        "derived.compassPct" to d.compassPct?.toDouble(),
        "derived.compassReady" to (if (d.compassPct != null) (if (d.compassReady) 1.0 else 0.0) else null),
        "derived.gyroBiasX" to d.gyroBiasX,
        "derived.gyroBiasY" to d.gyroBiasY,
        "derived.gyroBiasZ" to d.gyroBiasZ,
        "derived.imuTempC" to d.imuTempC,
        "derived.roughnessG" to d.roughnessG,
        // 0 aprendendo, 1 pronta, 2 recalibrando (módulo mexido)
        "derived.imuCalState" to d.imuCalState?.toDouble(),
        "derived.phoneMountDeg" to d.phoneMountDeg,
        "derived.trimPitchDeg" to d.trimPitchDeg,
        "derived.trimRollDeg" to d.trimRollDeg,
        "derived.trimHeadingDeg" to d.trimHeadingDeg,
        "derived.altitudeM" to d.altitudeM,
        "derived.altitudeTrend" to d.altitudeTrend?.toDouble(),
        "derived.altitudeGps" to (if (d.altitudeM != null) (if (d.altitudeGps) 1.0 else 0.0) else null),
    )

    /**
     * Alerta quando o carro anda sem posição de GPS (na viagem de teste o GPS parou em 24 s e
     * ninguém percebeu por 2,6 h). A distância continua pela velocidade da ECU.
     */
    private fun gpsLostAlert(loaded: LoadedProfile, state: DashboardState, now: Long, mono: Long): ActiveAlert? {
        if (!hasPermission(Manifest.permission.ACCESS_FINE_LOCATION)) return null
        val speed = state.value(loaded.profile.roles.speed, now, maxAgeMs = 5000)
        val lost = CapturePolicy.gpsLost(speed, mono - lastGpsFixMono)
        val since = gpsLostSince
        if (!lost) return null
        if (since == null) {
            gpsLostSince = now
            recorder?.event("gps_lost") { put("last_fix_age_s", (mono - lastGpsFixMono) / 1000) }
        }
        val minutes = (mono - lastGpsFixMono) / 60_000
        val alert = ActiveAlert(
            "gps_lost", AlertLevel.WARNING,
            "GPS sem sinal há $minutes min: a distância segue pela velocidade da ECU. Verifique a localização \"o tempo todo\" e a economia de bateria.",
            since ?: now, notify = true,
        )
        if (since == null) notifyAlert(alert)
        return alert
    }

    /** 1×/s: estado completo (leituras frescas, métricas derivadas, GPS) para a gravação de diagnóstico. */
    private suspend fun diagnosticSnapshotLoop() {
        while (true) {
            delay(DIAG_SNAPSHOT_MS)
            val rec = recorder ?: return
            val s = TelemetryHub.state.value
            val now = System.currentTimeMillis()
            rec.event("snapshot") {
                put("connection", s.connection.name)
                put("power", s.power.name)
                putJsonObject("readings") {
                    for ((id, r) in s.readings) if (now - r.timestamp <= DashboardState.STALE_AFTER_MS) num(id, r.value)
                }
                putJsonObject("derived") {
                    val d = s.derived
                    num("fuel_lph", d.fuelLph)
                    num("km_per_l", d.instantKmPerL)
                    num("trip_km_per_l", d.tripKmPerL)
                    num("trip_fuel_l", d.tripFuelUsedL)
                    num("fuel_remaining_l", d.fuelRemainingL)
                    d.recommendedGear?.let { put("recommended_gear", it) }
                    d.estimatedGear?.let { put("estimated_gear", it) }
                    put("shift_up", d.shiftUp)
                    num("trip_km", s.tripDistanceKm)
                    d.gyroBiasX?.let { num("gyro_bias_x", it) }
                    d.gyroBiasY?.let { num("gyro_bias_y", it) }
                    d.gyroBiasZ?.let { num("gyro_bias_z", it) }
                    d.phoneMountDeg?.let { num("phone_mount_deg", it) }
                }
                if (snapshotCount++ % PHONE_STATS_EVERY == 0) putJsonObject("phone") { phoneStats(this) }
                s.gps?.takeIf { now - it.timestamp < 5000 }?.let { g ->
                    putJsonObject("gps") {
                        num("lat", g.latitude)
                        num("lon", g.longitude)
                        num("speed_kmh", g.speedKmh)
                        num("accuracy_m", g.accuracyM.toDouble())
                        g.bearing?.let { num("bearing", it.toDouble()) }
                    }
                }
            }
            rec.flush()
        }
    }

    /** Bateria, carregamento, temperatura e restrições de energia: mostram se o sistema está cortando o app. */
    private fun phoneStats(b: JsonObjectBuilder) {
        val bat = ContextCompat.registerReceiver(this, null, IntentFilter(Intent.ACTION_BATTERY_CHANGED), ContextCompat.RECEIVER_NOT_EXPORTED)
        if (bat != null) {
            val level = bat.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
            val scale = bat.getIntExtra(BatteryManager.EXTRA_SCALE, 100)
            if (level >= 0 && scale > 0) b.put("battery_pct", level * 100 / scale)
            b.put("charging", bat.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0)
            bat.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, Int.MIN_VALUE).takeIf { it != Int.MIN_VALUE }?.let { b.put("battery_temp_c", it / 10.0) }
        }
        val pm = getSystemService(PowerManager::class.java)
        b.put("screen_on", pm.isInteractive)
        b.put("power_save", pm.isPowerSaveMode)
        b.put("battery_unrestricted", pm.isIgnoringBatteryOptimizations(packageName))
    }

    private fun JsonObjectBuilder.num(key: String, v: Double?) {
        if (v != null && v.isFinite()) put(key, v)
    }

    /** [resumeGapS] != null: viagem retomada; continua no mesmo arquivo se ele ainda existir. */
    private fun openRecorder(loaded: LoadedProfile, trigger: String, tripId: Long, resumeGapS: Long?) {
        scanDone = !CapturePolicy.scanDue(AppSettings.lastScanAt(this, loaded.id), System.currentTimeMillis())
        if (!AppSettings.diagnosticRecording(this)) return
        try {
            val dir = diagnosticsDir(this)
            val previous = if (resumeGapS != null) AppSettings.diagnosticFileForTrip(this, tripId)?.let { File(dir, it) }?.takeIf { it.isFile } else null
            val file = previous ?: DiagnosticRecorder.newFile(dir, loaded.id)
            DiagnosticRecorder.cleanup(dir, DIAG_MAX_AGE_MS, keep = file)
            val rec = DiagnosticRecorder(file)
            AppSettings.setDiagnosticFileForTrip(this, tripId, file.name)
            if (previous != null) rec.event("resume") { put("trip_id", tripId); put("gap_s", resumeGapS) }
            rec.event("session") {
                put("trip_id", tripId)
                put("resumed", resumeGapS != null)
                put("scan_due", !scanDone)
                put("app_version", BuildConfig.VERSION_NAME)
                put("app_build", BuildConfig.VERSION_CODE)
                put("build_type", BuildConfig.BUILD_TYPE)
                put("trigger", trigger)
                put("profile", loaded.id)
                put("vehicle", loaded.profile.vehicleName)
                put("ecu", loaded.profile.ecuModel)
                put("device", "${Build.MANUFACTURER} ${Build.MODEL}")
                put("android_sdk", Build.VERSION.SDK_INT)
                put("gps_allowed", locationAllowed)
                // Ajustes que mudam o consumo calculado: sem eles, a gravação não explica o km/l da viagem
                put("ethanol_pct", AppSettings.ethanolPercent(this@ObdForegroundService, loaded.profile.fuel?.defaultEthanolPct ?: 0.0))
                AppSettings.gasolineEthanolPercent(this@ObdForegroundService)?.let { put("gasoline_ethanol_pct", it) }
                put("fuel_correction", AppSettings.fuelCorrection(this@ObdForegroundService).factor)
                AppSettings.fuelCorrectionEthanol(this@ObdForegroundService)?.let { put("fuel_correction_ethanol", it.factor) }
                put("fuel_level_l", AppSettings.fuelLevel(this@ObdForegroundService))
                putJsonArray("adapter_names") {
                    AppSettings.adapterNames(this@ObdForegroundService, loaded.profile.adapter.deviceNames)
                        .forEach { add(JsonPrimitive(it)) }
                }
            }
            rec.flush()
            recorder = rec
            activeDiagnosticFile = file.name
        } catch (e: Exception) {
            Log.e(TAG, "Não foi possível iniciar a gravação de diagnóstico", e)
        }
    }

    private fun closeRecorder() {
        recorder?.close()
        recorder = null
        activeDiagnosticFile = null
    }

    private suspend fun statusNotificationLoop() {
        while (true) {
            delay(STATUS_NOTIFICATION_MS)
            safeNotify(NOTIF_STATUS, buildStatusNotification(statusLine(TelemetryHub.state.value)))
        }
    }

    // =================================================================================
    //  Máquina de estados de energia (estilo Radarbot)
    // =================================================================================

    private fun powerTick(loaded: LoadedProfile, state: DashboardState, now: Long) {
        val pm = loaded.profile.powerManagement
        // Sem o ELM327, a velocidade da escuta CAN também diz se o carro anda
        val obdSpeed = state.value(loaded.profile.roles.speed, now, maxAgeMs = 3000)
            ?: state.value(loaded.profile.roles.canSpeed, now, maxAgeMs = 3000)
        val gpsSpeed = state.gps?.takeIf { now - it.timestamp < 5000 }?.speedKmh
        val moving = (obdSpeed ?: 0.0) > pm.obdIdleSpeedKmh || (gpsSpeed ?: 0.0) > pm.gpsIdleSpeedKmh

        if (moving) {
            if (stationarySince != null || idleConfirmDeadline != null) leaveIdle()
            return
        }

        val since = stationarySince ?: now.also { stationarySince = it }
        val deadline = idleConfirmDeadline
        when {
            deadline != null && now >= deadline -> requestStop(REASON_IDLE_TIMEOUT)
            deadline == null && idleTimeoutS?.let { now - since >= it * 1000 } == true -> enterIdleConfirmation(loaded, now)
            deadline == null && state.power != PowerState.STATIONARY ->
                TelemetryHub.update { it.copy(power = PowerState.STATIONARY) }
        }
    }

    private fun enterIdleConfirmation(loaded: LoadedProfile, now: Long) {
        val pm = loaded.profile.powerManagement
        idleConfirmDeadline = now + pm.idleConfirmTimeoutS * 1000
        recorder?.event("power") { put("state", PowerState.IDLE_CONFIRMATION.name) }
        queue?.idleMode = true                       // reduz a taxa de polling enquanto aguarda
        startLocationUpdates(highAccuracy = false)   // GPS em baixa potência
        TelemetryHub.update { it.copy(power = PowerState.IDLE_CONFIRMATION) }

        val minutes = (idleTimeoutS ?: pm.idleTimeoutS) / 60
        val text = "Veículo parado há $minutes min. A captura será encerrada em ${pm.idleConfirmTimeoutS}s para poupar bateria."
        val notification = NotificationCompat.Builder(this, CHANNEL_ALERTS)
            .setSmallIcon(R.drawable.ic_stat_obd)
            .setColor(getColor(R.color.ic_launcher_background))
            .setContentTitle("Encerrar captura?")
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setTimeoutAfter(pm.idleConfirmTimeoutS * 1000)
            .addAction(0, "Continuar gravando", servicePendingIntent(ACTION_KEEP_ALIVE, 1))
            .addAction(0, "Encerrar agora", servicePendingIntent(ACTION_STOP, 2, REASON_IDLE_CONFIRMED))
            .extend(
                CarAppExtender.Builder()
                    .setContentTitle("Encerrar captura?")
                    .setContentText("Veículo parado há $minutes min")
                    .setSmallIcon(R.drawable.ic_stat_obd)
                    .setImportance(NotificationManagerCompat.IMPORTANCE_HIGH)
                    .addAction(R.drawable.ic_stat_obd, "Continuar", servicePendingIntent(ACTION_KEEP_ALIVE, 3))
                    .addAction(R.drawable.ic_stat_obd, "Encerrar", servicePendingIntent(ACTION_STOP, 4, REASON_IDLE_CONFIRMED))
                    .build(),
            )
            .build()
        safeNotify(NOTIF_IDLE, notification)
    }

    private fun leaveIdle() {
        val wasConfirming = idleConfirmDeadline != null
        if (wasConfirming) recorder?.event("power") { put("state", PowerState.ACTIVE.name) }
        stationarySince = null
        idleConfirmDeadline = null
        queue?.idleMode = false
        if (wasConfirming) {
            startLocationUpdates(highAccuracy = true)
            NotificationManagerCompat.from(this).cancel(NOTIF_IDLE)
        }
        TelemetryHub.update { it.copy(power = PowerState.ACTIVE) }
    }

    /** "Continuar gravando": reinicia a contagem de inatividade. */
    private fun keepAlive() {
        if (sessionJob?.isActive != true) return
        leaveIdle()
        stationarySince = System.currentTimeMillis()
    }

    // =================================================================================
    //  Encerramento
    // =================================================================================

    private fun requestStop(reason: String) {
        if (!finishing.compareAndSet(false, true)) {
            // Já encerrado, mas o serviço ficou de pé (um aviso atrasado o segurou): termina agora.
            if (stopJob?.isActive != true) finishService()
            return
        }
        isStopping = true
        Log.i(TAG, "Encerrando captura: $reason")
        stopJob = scope.launch {
            // A tela já mostra OBD e CAN parados: o encerramento não depende de cada tarefa terminar.
            TelemetryHub.update {
                it.copy(
                    power = PowerState.SHUTTING_DOWN, statusMessage = reasonLabel(reason),
                    connection = ConnectionStatus.STOPPED, canLink = null, canStatus = null, canInfo = null,
                )
            }
            val job = sessionJob
            if (job != null && job !== coroutineContext[Job]) {
                job.cancel()
                // Fecha os dois links já: destrava leituras e conexões Bluetooth que não respondem ao cancelamento.
                withContext(Dispatchers.IO) {
                    closeObdLinks()
                    canListen?.close()
                }
                // Uma tarefa presa (por exemplo, um envio pela internet do celular) não segura o encerramento.
                if (withTimeoutOrNull(STOP_WAIT_MS) { job.join() } == null) {
                    Log.w(TAG, "Sessão não terminou em $STOP_WAIT_MS ms; encerrando assim mesmo")
                    recorder?.event("stop_timeout") { put("ms", STOP_WAIT_MS) }
                }
            }
            recorder?.event("stop") { put("reason", reason) }
            withContext(NonCancellable + Dispatchers.IO) {
                persistTripEnd(reason)
                closeRecorder()
            }
            withContext(Dispatchers.Main) {
                stopLocationUpdates()
                closeObdLinks()
                releaseWakeLock()
                NotificationManagerCompat.from(this@ObdForegroundService).cancel(NOTIF_IDLE)
                TelemetryHub.update {
                    it.copy(
                        connection = ConnectionStatus.STOPPED, power = PowerState.ACTIVE, statusMessage = reasonLabel(reason),
                        canLink = null, canStatus = null, canInfo = null,
                    )
                }
                finishService()
            }
        }
    }

    /** Sai do primeiro plano e termina o serviço; a tela volta a "Iniciar" já, sem esperar o onDestroy. */
    private fun finishService() {
        stopTpms()
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        isRunning = false
        isStopping = false
        stopSelf()
    }

    /** Reaprendizado da mistura depois do último abastecimento, se ainda não acabou (ver RefuelRelearn). */
    private suspend fun refuelRelearnFor(loaded: LoadedProfile): com.universal.obddashboard.telemetry.RefuelRelearn? = runCatching {
        val fuel = loaded.profile.fuel ?: return null
        val last = AppDatabase.get(this).fuelUpDao().all(vehicleId).maxByOrNull { it.timestamp } ?: return null
        com.universal.obddashboard.telemetry.RefuelRelearn.of(
            last, fuel.tankCapacityL,
            dao.distanceSinceKm(last.timestamp, vehicleId),
            dao.fuelUsedBetween(last.timestamp, Long.MAX_VALUE, vehicleId),
        )
    }.getOrElse { Log.w(TAG, "Reaprendizado da mistura indisponível", it); null }

    /**
     * Pista do % de etanol (ver [com.universal.obddashboard.telemetry.EthanolHint]): só na primeira viagem até 3 h depois
     * de um abastecimento ainda não medido, e com o normal da correção rodando conhecido de pelo menos 3 viagens antes dele.
     */
    private suspend fun ethanolHintFor(loaded: LoadedProfile): com.universal.obddashboard.telemetry.EthanolHint? = runCatching {
        val fuel = loaded.profile.fuel ?: return null
        val ups = AppDatabase.get(this).fuelUpDao().all(vehicleId).sortedBy { it.timestamp }
        val last = ups.lastOrNull() ?: return null
        if (System.currentTimeMillis() - last.timestamp !in 0..com.universal.obddashboard.telemetry.EthanolHint.RECENT_MS) return null
        if (AppSettings.ethanolHint(this)?.refuelAt == last.timestamp) return null   // esse abastecimento já foi medido
        val chain = FuelLog.tankEthanolAfterEach(ups, fuel.tankCapacityL)
        val before = ups.getOrNull(ups.size - 2)?.let { chain[it.id] } ?: 0.0
        val after = chain[last.id] ?: return null
        val base = AppSettings.health(this, vehicleId).entries(com.universal.obddashboard.telemetry.HealthMonitor.STFT_CRUISE)
            .filter { it.at < last.timestamp }.takeLast(5).map { it.value }
        if (base.size < 3) return null
        val calc = com.universal.obddashboard.telemetry.FuelCalculator(fuel, AppSettings.gasolineEthanolPercent(this))
        com.universal.obddashboard.telemetry.EthanolHint(last.timestamp, before, after, com.universal.obddashboard.telemetry.HealthMonitor.median(base)) { calc.blend(it).first }
    }.getOrElse { Log.w(TAG, "Pista do etanol indisponível", it); null }

    /**
     * Junta as observações da viagem ao histórico de saúde do veículo e guarda o estado da central (luz de injeção,
     * códigos, monitores). A viagem é regravada a cada vez (substitui a anterior), então nada se perde se o app fechar.
     */
    private fun saveHealth(loaded: LoadedProfile, s: DashboardState) {
        val eng = engine ?: return
        val t = trip ?: return
        runCatching {
            val h = AppSettings.health(this, vehicleId)
            val at = System.currentTimeMillis()
            val obs = eng.health.observations()
            h.record(t.tripId, at, obs)
            val mil = s.value(loaded.profile.roles.milOn, System.currentTimeMillis(), 120_000)
            if (mil != null) {
                val ready = com.universal.obddashboard.obd.Readiness.fromReadings(s.readings.mapValues { it.value.value })
                h.central = HealthHistory.Central(System.currentTimeMillis(), mil >= 1.0, s.confirmedDtcs, s.pendingDtcs, ready?.incomplete?.map { it.name })
            }
            AppSettings.setHealth(this, vehicleId, h)
            // O painel decide o mesmo estado com as mesmas regras: leva as observações desta viagem na próxima amostra
            // (a do fim da viagem segue na primeira amostra da próxima, com o número desta, e não é trocada antes de sair)
            val forPanel = HealthHistory.panelMetrics(t.tripId, at, obs, h.resets()).ifEmpty { null }
            healthForPanel.updateAndGet { cur -> if (cur != null && (forPanel == null || cur["ht.trip"] != forPanel["ht.trip"])) cur else forPanel }
            // Pista do etanol: guardada assim que a janela depois do abastecimento fecha com leituras suficientes
            val hint = eng.ethanolHint?.result()?.also { AppSettings.setEthanolHint(this, it) }
            // 0 normal, 1 atenção, 2 verificar; sem dados fica de fora
            healthLevels = listOfNotNull(hint?.let { "ethanol_hint_pct" to it.estimatedPct }).toMap() + h.subsystems().associate { sub ->
                "health.${sub.id}" to when (sub.level) {
                    HealthHistory.Level.NO_DATA, HealthHistory.Level.LEARNING -> null
                    HealthHistory.Level.OK -> 0.0
                    HealthHistory.Level.WATCH -> 1.0
                    HealthHistory.Level.ALERT -> 2.0
                }
            }
        }.onFailure { Log.w(TAG, "Falha ao guardar o pré-diagnóstico", it) }
    }

    private suspend fun persistTripEnd(reason: String) {
        TelemetryHub.profile?.let { saveHealth(it, TelemetryHub.state.value) }
        val t = trip ?: return
        trip = null
        try {
            if (dao.telemetryCount(t.tripId) == 0) {
                dao.deleteTrip(t.tripId) // nenhuma amostra: não polui o histórico
            } else {
                dao.updateTrip(t.toEntity(endTime = System.currentTimeMillis(), endReason = reason))
            }
            engine?.fuelLevelL?.let { AppSettings.setFuelLevel(this, it) }
        } catch (e: Exception) {
            Log.e(TAG, "Falha ao salvar viagem", e)
        }
    }

    // =================================================================================
    //  Foreground, WakeLock, GPS, notificações
    // =================================================================================

    // Tipos de FGS são do Android 10 (API 29); abaixo disso o ServiceCompat ignora o tipo.
    @SuppressLint("InlinedApi")
    private fun promoteToForeground(): Boolean {
        val notification = buildStatusNotification("Conectando ao adaptador OBD…")
        locationAllowed = hasPermission(Manifest.permission.ACCESS_FINE_LOCATION)
        val withLocation = ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
        return try {
            ServiceCompat.startForeground(
                this, NOTIF_STATUS, notification,
                if (locationAllowed) withLocation else ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE,
            )
            true
        } catch (e: SecurityException) {
            // Iniciado a partir de segundo plano sem localização "sempre": segue só com Bluetooth.
            Log.w(TAG, "Sem FGS de localização; GPS desativado nesta sessão", e)
            locationAllowed = false
            try {
                ServiceCompat.startForeground(this, NOTIF_STATUS, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
                true
            } catch (e2: Exception) {
                Log.e(TAG, "Não foi possível entrar em primeiro plano", e2)
                false
            }
        } catch (e: Exception) {
            Log.e(TAG, "Não foi possível entrar em primeiro plano", e)
            false
        }
    }

    @SuppressLint("WakelockTimeout")
    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val pm = getSystemService(PowerManager::class.java)
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "UniversalObd:capture").apply {
            setReferenceCounted(false)
            acquire(WAKELOCK_MAX_MS)
        }
    }

    private fun releaseWakeLock() {
        wakeLock?.takeIf { it.isHeld }?.release()
        wakeLock = null
    }

    private fun startLocationUpdates(highAccuracy: Boolean) {
        if (!locationAllowed || !hasPermission(Manifest.permission.ACCESS_FINE_LOCATION)) return
        val source = location ?: LocationSource(
            this,
            onLocation = ::onLocation,
            onSourceChange = { src, reason ->
                recorder?.event("gps_source") {
                    put("source", src)
                    put("reason", reason)
                }
            },
        ).also { location = it }
        source.start(highAccuracy)
        if (highAccuracy) startPhoneCompass() else stopPhoneCompass()
    }

    /** Relógio de parede do instante da medida: a idade do fix pelo relógio monotônico, descontada de agora. */
    private fun fixTimeMs(loc: Location): Long {
        val now = System.currentTimeMillis()
        val ageMs = (SystemClock.elapsedRealtimeNanos() - loc.elapsedRealtimeNanos) / 1_000_000
        return if (loc.elapsedRealtimeNanos > 0 && ageMs in 0..MAX_FIX_AGE_MS) now - ageMs else now
    }

    private fun onLocation(loc: Location) {
        val fix = GpsFix(
            latitude = loc.latitude,
            longitude = loc.longitude,
            speedKmh = if (loc.hasSpeed()) loc.speed * 3.6 else null,
            accuracyM = loc.accuracy,
            bearing = if (loc.hasBearing()) loc.bearing else null,
            // Instante em que o fix foi medido, não o da chegada: o fix chega 0,3 a 0,8 s depois (gravações de 12/2026)
            timestamp = fixTimeMs(loc),
            bearingAccuracyDeg = if (loc.hasBearingAccuracy()) loc.bearingAccuracyDegrees else null,
            speedAccuracyMps = if (loc.hasSpeedAccuracy()) loc.speedAccuracyMetersPerSecond else null,
            altitudeM = when {
                Build.VERSION.SDK_INT >= 34 && loc.hasMslAltitude() -> loc.mslAltitudeMeters
                // Antes do Android 14 só há a altura sobre o elipsoide: no Brasil, uns 5 a 20 m acima do mar
                loc.hasAltitude() -> loc.altitude
                else -> null
            },
            verticalAccuracyM = if (loc.hasVerticalAccuracy()) loc.verticalAccuracyMeters else null,
        )
        lastGpsFixMono = SystemClock.elapsedRealtime()
        if (gpsLostSince != null) {
            gpsLostSince = null
            recorder?.event("gps_ok") {}
        }
        trip?.onGpsFix(fix)
        // Campo magnético esperado aqui (modelo do Android), uma vez por captura: a bússola confere o próprio ajuste
        if (!expectedFieldSet && fix.accuracyM < 100 && engine != null) {
            expectedFieldSet = true
            runCatching {
                val f = android.hardware.GeomagneticField(fix.latitude.toFloat(), fix.longitude.toFloat(), (fix.altitudeM ?: 0.0).toFloat(), fix.timestamp)
                engine?.setExpectedField(f.horizontalStrength / 1000.0)
            }
        }
        TelemetryHub.update { it.copy(gps = fix) }
    }

    private fun stopLocationUpdates() {
        location?.stop()
        location = null
        stopPhoneCompass()
    }

    /**
     * Sensores TPMS de bico pareados neste veículo: escuta os anúncios durante a captura e guarda só os deles. Os
     * sensores dos outros carros por perto são descartados aqui, sem gravar nada.
     */
    private fun startTpms() {
        val vid = Vehicles.selectedId(this)
        val config = AppSettings.tpmsConfig(this, vid)
        tpmsConfig = config
        val ids = config.sensors.map { it.id }
        val m = com.universal.obddashboard.tpms.TpmsMonitor
        com.universal.obddashboard.tpms.TpmsReadings.retain(ids)
        val trend = m.trend(vid) { AppSettings.tpmsHistory(this, vid) }
        trend.retain(ids)
        val startedAt = System.currentTimeMillis()
        if (trend.startCapture()) AppSettings.setTpmsHistory(this, trend.history(), vid)
        m.startCapture(ids, startedAt)
        if (config.sensors.isEmpty() || tpms != null) return
        // Lembrete mensal de conferir com o manômetro (30 dias sem calibrar): uma vez, no começo da captura
        if (trend.dueReminder(startedAt)) {
            AppSettings.setTpmsHistory(this, trend.history(), vid)
            notifyAlert(ActiveAlert("tpms_reminder", AlertLevel.WARNING, "Faz um mês sem calibrar os pneus. Confira com o manômetro no próximo posto.", startedAt, notify = true))
        }
        // Combustível do último mês para a tela estimar o custo da pressão baixa
        scope.launch(Dispatchers.IO) {
            val fuel = runCatching { AppDatabase.get(this@ObdForegroundService).fuelUpDao().all(vid) }.getOrNull().orEmpty()
            val month = fuel.filter { startedAt - it.timestamp <= 30 * 86_400_000L }.sumOf { it.liters }
            val price = fuel.lastOrNull()?.let { f -> f.pricePerLiter ?: f.totalPrice?.takeIf { f.liters > 0 }?.div(f.liters) }
            m.fuelMonth = if (month > 0 && price != null && price > 0) com.universal.obddashboard.tpms.FuelMonth(month, price) else null
        }
        val scanner = com.universal.obddashboard.tpms.TpmsScanner(this) { id, reading, rssi ->
            if (config.posOf(id) != null) {
                val now = System.currentTimeMillis()
                com.universal.obddashboard.tpms.TpmsReadings.put(id, com.universal.obddashboard.tpms.TpmsSample(reading, now, rssi))
                m.onSensorReading(id)
                val cold = com.universal.obddashboard.tpms.TireRules.coldKpa(reading.kpa, reading.tempC)
                val day = com.universal.obddashboard.tpms.TpmsTrend.dayStart(now, java.util.TimeZone.getDefault().getOffset(now))
                val newDay = trend.onDaily(id, cold, day)
                val st = TelemetryHub.state.value
                // Pressão do ar (kPa) do ESP32 ou do celular, guardada junto do ponto frio
                val baro = (st.value(com.universal.obddashboard.can.Slcan.CABIN_PRESSURE, now) ?: st.value(com.universal.obddashboard.telemetry.PhoneSensors.PRESSURE, now))?.div(10.0)
                val changed = trend.onReading(id, cold, now, startedAt, reading.tempC, st.derived.ambientC, baro)
                // Grava ao mudar o histórico frio, ao abrir um dia e, no mesmo dia, no máximo a cada 10 min
                if (changed || newDay || now - tpmsSavedAt > TPMS_SAVE_MS) {
                    tpmsSavedAt = now
                    AppSettings.setTpmsHistory(this, trend.history(), vid)
                }
            }
        }
        if (scanner.start()) tpms = scanner else Log.w(TAG, "Busca dos sensores TPMS não iniciou (permissão ou Bluetooth)")
    }

    private fun tpmsSnapshot(): com.universal.obddashboard.tpms.TiresSnapshot? {
        val config = tpmsConfig ?: return null
        val now = System.currentTimeMillis()
        val m = com.universal.obddashboard.tpms.TpmsMonitor
        val today = com.universal.obddashboard.tpms.TpmsTrend.dayStart(now, java.util.TimeZone.getDefault().getOffset(now))
        return m.snapshot(config, m.trend(vehicleId) { AppSettings.tpmsHistory(this, vehicleId) }, now, today)
    }

    /** Avisos dos pneus (1×/s, com os demais): um por roda, com voz e notificação como os do perfil. */
    private fun tpmsAlerts(now: Long, speedKmh: Double?): Pair<List<ActiveAlert>, List<ActiveAlert>> {
        val config = tpmsConfig ?: return emptyList<ActiveAlert>() to emptyList()
        if (config.sensors.isEmpty()) return emptyList<ActiveAlert>() to emptyList()
        val m = com.universal.obddashboard.tpms.TpmsMonitor
        m.onTick(if (tpmsTickAt > 0) now - tpmsTickAt else 0, speedKmh)
        tpmsTickAt = now
        val trend = m.trend(vehicleId) { AppSettings.tpmsHistory(this, vehicleId) }
        val verdicts = com.universal.obddashboard.tpms.TpmsState.wheels(config, com.universal.obddashboard.tpms.TpmsReadings::get, now).associate { w ->
            val id = config.sensorAt(w.pos)!!.id
            val target = if (w.pos[0] == 'F') config.targetFrontKpa else config.targetRearKpa
            val slow = trend.lossKpaPerDay(id, now)?.takeIf { trend.slowLeak(id, now) }
            w.pos to m.alerts.verdict(w.pos, w, target, trend.fastDrop(id), slow, m.drivenNoSignalMs(id))
        }
        return m.alerts.evaluate(verdicts, now)
    }

    private fun stopTpms() {
        // Guarda o dia em andamento (menor e maior pressão) antes de sair
        tpmsConfig?.takeIf { tpms != null }?.let {
            val vid = Vehicles.selectedId(this)
            val t = com.universal.obddashboard.tpms.TpmsMonitor.trend(vid) { AppSettings.tpmsHistory(this, vid) }
            t.flush() // fecha o ponto frio que ficou com 1 ou 2 leituras
            AppSettings.setTpmsHistory(this, t.history(), vid)
        }
        tpmsTickAt = 0L
        tpms?.stop()
        tpms = null
    }

    private fun startPhoneMotion() {
        if (phoneMotion != null) return
        val sm = getSystemService(SensorManager::class.java) ?: return
        val sensor = PhoneMotionSensor(sm) { values, t -> TelemetryHub.mergeValues(values, t) }
        if (sensor.start()) phoneMotion = sensor
    }

    private fun stopPhoneMotion() {
        phoneMotion?.stop()
        phoneMotion = null
    }

    private fun startPhoneCompass() {
        startPhoneMotion()
        if (phoneCompass != null) return
        val sm = getSystemService(SensorManager::class.java) ?: return
        val sensor = PhoneCompassSensor(sm) { h -> TelemetryHub.update { it.copy(phoneHeading = h) } }
        if (sensor.start()) phoneCompass = sensor
    }

    private fun stopPhoneCompass() {
        stopPhoneMotion()
        phoneCompass?.stop()
        phoneCompass = null
        TelemetryHub.update { it.copy(phoneHeading = null) }
    }

    private fun setStatus(status: ConnectionStatus, message: String) {
        recorder?.event("status") {
            put("connection", status.name)
            put("message", message)
        }
        TelemetryHub.update { it.copy(connection = status, statusMessage = message) }
        safeNotify(NOTIF_STATUS, buildStatusNotification(statusLine(TelemetryHub.state.value)))
    }

    private fun statusLine(s: DashboardState): String {
        val r = TelemetryHub.profile?.profile?.roles ?: return s.statusMessage
        if (s.connection != ConnectionStatus.STREAMING) return s.statusMessage
        val parts = listOfNotNull(
            s.value(r.rpm)?.let { "%.0f RPM".format(it) },
            (s.value(r.speed) ?: s.value(r.canSpeed))?.let { "%.0f km/h".format(it) },
            s.value(r.coolantTemp)?.let { "%.0f °C".format(it) },
            s.value(r.batteryVolts)?.let { "%.1f V".format(it) },
            "%.1f km".format(s.tripDistanceKm),
            "CAN sem conexão".takeIf { s.canLink == CanListenLink.LINK_LOST },
            "sem o ELM327".takeIf { obdMissing },
        )
        return parts.joinToString(" • ")
    }

    /** Notificação fixa da captura (estilo Radarbot): ícone na barra de status, cronômetro da viagem e ações. */
    private fun buildStatusNotification(text: String): Notification {
        val s = TelemetryHub.state.value
        val vehicle = s.vehicleName.ifEmpty { getString(R.string.app_name) }
        return NotificationCompat.Builder(this, CHANNEL_STATUS)
            .setSmallIcon(R.drawable.ic_stat_obd)
            .setColor(getColor(R.color.ic_launcher_background))
            .setContentTitle("Universal OBD em execução")
            .setSubText(vehicle)
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentIntent(activityPendingIntent())
            .addAction(0, "Abrir", activityPendingIntent())
            .addAction(0, "Encerrar viagem", servicePendingIntent(ACTION_STOP, 10, REASON_USER_STOP))
            .apply {
                s.tripStartedAt?.let {
                    setWhen(it)
                    setShowWhen(true)
                    setUsesChronometer(true)
                }
            }
            .build()
    }

    /** Itens de manutenção vencidos ou perto de vencer: um aviso por dia por veículo, ao começar a captura. */
    private suspend fun maintenanceReminder() {
        val now = System.currentTimeMillis()
        val last = AppSettings.maintenanceNotifiedAt(this, vehicleId)
        if (last != null && now - last < MAINTENANCE_REPEAT_MS) return
        val views = runCatching { MaintenanceStore.overview(AppDatabase.get(this), vehicleId, appOdometerKm(), now) }.getOrNull() ?: return
        val due = views.filter { it.status.level == Maintenance.Level.DUE }
        val soon = views.filter { it.status.level == Maintenance.Level.SOON }
        if (due.isEmpty() && soon.isEmpty()) return
        val first = (due + soon).first()
        val doc = first.item.isDocument
        val title = when {
            due.isNotEmpty() -> if (doc) "Documento vencido" else "Manutenção vencida"
            else -> if (doc) "Documento perto de vencer" else "Manutenção perto de vencer"
        }
        val extra = due.size + soon.size - 1
        val text = first.item.name + Maintenance.describe(first.status) + (if (extra > 0) " (e mais $extra)" else "")
        val notification = NotificationCompat.Builder(this, CHANNEL_ALERTS)
            .setSmallIcon(R.drawable.ic_stat_obd)
            .setColor(getColor(R.color.ic_launcher_background))
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text + ". Veja na aba Manutenção."))
            .setAutoCancel(true)
            .setContentIntent(activityPendingIntent())
            .build()
        safeNotify(NOTIF_MAINTENANCE, notification)
        AppSettings.setMaintenanceNotifiedAt(this, vehicleId, now)
    }

    private fun notifyAlert(alert: ActiveAlert) {
        val now = System.currentTimeMillis()
        synchronized(lastAlertNotifiedAt) {
            val last = lastAlertNotifiedAt[alert.id]
            if (last != null && now - last < ALERT_REPEAT_MS) return
            lastAlertNotifiedAt[alert.id] = now
        }
        // Ao dirigir, o aviso também é falado (Ajustes → Painel e alertas → Ao dirigir), no mesmo ritmo da notificação
        if (AlertSpeech.shouldSpeak(AppSettings.alertVoice(this), alert.level)) AlertVoice.speak(this, AlertSpeech.text(alert.level, alert.message), critical = alert.level == AlertLevel.CRITICAL)
        val title = if (alert.level == AlertLevel.CRITICAL) "⚠ Alerta crítico" else "Atenção"
        val notification = NotificationCompat.Builder(this, CHANNEL_ALERTS)
            .setSmallIcon(R.drawable.ic_stat_obd)
            .setColor(getColor(R.color.ic_launcher_background))
            .setContentTitle(title)
            .setContentText(alert.message)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setAutoCancel(true)
            .setContentIntent(activityPendingIntent())
            .extend(
                CarAppExtender.Builder()
                    .setContentTitle(title)
                    .setContentText(alert.message)
                    .setSmallIcon(R.drawable.ic_stat_obd)
                    .setImportance(NotificationManagerCompat.IMPORTANCE_HIGH)
                    .build(),
            )
            .build()
        safeNotify(NOTIF_ALERT_BASE + (alert.id.hashCode() and 0x3FF), notification)
    }

    @SuppressLint("MissingPermission")
    private fun safeNotify(id: Int, notification: Notification) {
        if (Build.VERSION.SDK_INT >= 33 && !hasPermission(Manifest.permission.POST_NOTIFICATIONS)) return
        try {
            NotificationManagerCompat.from(this).notify(id, notification)
        } catch (e: SecurityException) {
            Log.w(TAG, "Sem permissão de notificação", e)
        }
    }

    private fun activityPendingIntent(): PendingIntent = PendingIntent.getActivity(
        this, 0,
        Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    private fun servicePendingIntent(action: String, requestCode: Int, reason: String? = null): PendingIntent =
        PendingIntent.getService(
            this, requestCode,
            Intent(this, ObdForegroundService::class.java).setAction(action).apply {
                reason?.let { putExtra(EXTRA_REASON, it) }
            },
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

    private fun hasPermission(p: String) =
        ContextCompat.checkSelfPermission(this, p) == PackageManager.PERMISSION_GRANTED

    companion object {
        @Volatile private var current: ObdForegroundService? = null
        private const val TPMS_SAVE_MS = 10 * 60_000L

        /**
         * Pede à captura em andamento a leitura completa das falhas. null se não há captura conectada
         * ou se ela não respondeu em [timeoutMs].
         */
        suspend fun scanFaultsLive(timeoutMs: Long = 25_000): CommandQueue.DtcScan? {
            val q = current?.queue ?: return null
            return withTimeoutOrNull(timeoutMs) {
                suspendCancellableCoroutine { cont -> q.requestDtcScan { r -> if (cont.isActive) cont.resume(r) } }
            }
        }

        private const val TAG = "ObdService"

        /** Releitura do computador de bordo (médias desde o abastecimento, parcial A…) para o painel web. */
        private const val PC_REFRESH_MS = 60_000L

        const val ACTION_START = "com.universal.obddashboard.action.START"
        const val ACTION_STOP = "com.universal.obddashboard.action.STOP"
        /** Espera máxima pelas tarefas da sessão ao encerrar; depois disso encerra assim mesmo. */
        const val STOP_WAIT_MS = 3_000L
        const val ACTION_KEEP_ALIVE = "com.universal.obddashboard.action.KEEP_ALIVE"
        const val ACTION_LINK_LOST = "com.universal.obddashboard.action.LINK_LOST"
        const val EXTRA_REASON = "reason"

        /** v2: canal antigo era IMPORTANCE_LOW (sem ícone na barra em vários aparelhos) e não pode ser alterado. */
        const val CHANNEL_STATUS = "obd_status_v2"
        private const val CHANNEL_STATUS_OLD = "obd_status"
        const val CHANNEL_ALERTS = "obd_alerts"
        private const val NOTIF_STATUS = 1001
        private const val NOTIF_IDLE = 1002
        private const val NOTIF_ALERT_BASE = 2000
        private const val NOTIF_MAINTENANCE = 1003
        private const val MAINTENANCE_REPEAT_MS = 20 * 60 * 60 * 1000L

        const val REASON_USER_STOP = "user_stop"
        const val REASON_BT_DISCONNECTED = "bluetooth_disconnected"
        const val REASON_IGNITION_OFF = "ignition_off"
        /** Rede CAN conta como ativa se mandou leitura há menos que isso. */
        private const val CAN_ALIVE_MS = 3_000L
        private const val ECU_RETRY_MS = 3_000L
        const val REASON_IDLE_TIMEOUT = "idle_timeout"
        const val REASON_IDLE_CONFIRMED = "idle_confirmed"
        const val REASON_ADAPTER_UNREACHABLE = "adapter_unreachable"
        const val REASON_NOT_PAIRED = "adapter_not_paired"
        const val REASON_BT_PERMISSION = "bluetooth_permission_missing"
        const val REASON_PROFILE_ERROR = "profile_error"
        const val REASON_IGNITION_NOT_DETECTED = "ignition_not_detected"
        /** Captura só com a escuta CAN e a rede do carro silenciou (ignição desligada). */
        const val REASON_CAN_SILENT = "can_silent"
        private const val ALERT_OBD_MISSING = "obd_missing"
        private const val OBD_MISSING_STATUS = "Capturando só pela escuta CAN • sem o ELM327"
        private const val OBD_MISSING_ALERT =
            "Sem o adaptador OBD (ELM327): a captura segue só com a escuta CAN e o GPS. Ficam de fora as leituras da central (sonda, ajustes de combustível, códigos de falha). O app tenta o ELM327 de novo a cada 30 s."
        /** Sem o ELM327: espera a escuta começar a receber antes de desistir da captura. */
        private const val CAN_START_GRACE_MS = 20_000L
        /** Só com a escuta: rede do carro em silêncio por esse tempo encerra a captura. */
        private const val CAN_SILENT_STOP_MS = 60_000L
        private const val OBD_RETRY_MS = 30_000L
        private const val CAN_POLL_MS = 1_000L

        private const val DERIVED_TICK_MS = 200L
        /** Viagens recentes para a mediana do km/l (nota de direção econômica). */
        private const val MEDIAN_TRIPS = 30
        /** Fix mais velho que isto (ou do futuro): fica com o instante da chegada. */
        private const val MAX_FIX_AGE_MS = 5000L   // o ritmo do sensor de movimento do ESP32 (uma linha a cada 200 ms)
        /** Pré-diagnóstico regravado a cada minuto (a viagem em andamento substitui a anterior). */
        private const val HEALTH_SAVE_MS = 60_000L
        private const val STATUS_NOTIFICATION_MS = 5000L
        private const val ALERT_REPEAT_MS = 60_000L
        private const val TRIP_FLUSH_EVERY = 15                 // × 2 s = 30 s
        private const val WAKELOCK_MAX_MS = 12 * 60 * 60 * 1000L
        private const val DIAG_SNAPSHOT_MS = 1000L
        private const val PHONE_STATS_EVERY = 10
        private const val DIAG_MAX_AGE_MS = 30L * 24 * 60 * 60 * 1000

        /** Nome do arquivo de diagnóstico sendo gravado agora, ou null. */
        @Volatile var activeDiagnosticFile: String? = null
            private set

        fun diagnosticsDir(context: Context) = File(context.filesDir, "diagnostics")

        private var crashHandlerInstalled = false

        /** Falhas fatais viram crash_<data>.txt na pasta de diagnóstico (exportável em Ajustes). */
        @Synchronized
        fun installCrashHandler(context: Context) {
            if (crashHandlerInstalled) return
            crashHandlerInstalled = true
            val dir = diagnosticsDir(context.applicationContext)
            val previous = Thread.getDefaultUncaughtExceptionHandler()
            Thread.setDefaultUncaughtExceptionHandler { thread, e ->
                DiagnosticRecorder.writeCrash(dir, thread, e)
                previous?.uncaughtException(thread, e)
            }
        }

        @Volatile var isRunning = false
        /** Encerrando: avisos de Bluetooth e pedidos de manter viva não devem mais chegar ao serviço. */
        @Volatile var isStopping = false
            private set

        /** Captura em andamento com gravação de diagnóstico: as marcas do roteiro têm onde ir. */
        val isRecording: Boolean get() = current?.recorder?.isActive == true

        /**
         * Grava uma marca do roteiro de captura no arquivo de diagnóstico, no mesmo relógio dos quadros.
         * false se não há captura gravando.
         */
        fun mark(fields: Map<String, Any>): Boolean {
            val rec = current?.recorder?.takeIf { it.isActive } ?: return false
            rec.event("mark") {
                fields.forEach { (k, v) -> if (v is Int) put(k, v) else put(k, v.toString()) }
            }
            return true
        }

        /**
         * @return false se o sistema bloqueou o início em segundo plano (Android 12+). Com o console
         * de diagnóstico em uso não inicia: o adaptador atende uma conexão por vez.
         */
        fun start(context: Context, reason: String): Boolean = if (ConsoleSession.isActive || FaultScan.isActive || FirmwareUpdate.isActive) {
            Log.i(TAG, "Captura não iniciada ($reason): adaptador em uso pelo console, pela leitura de falhas ou pela atualização do ESP32")
            true
        } else try {
            ContextCompat.startForegroundService(
                context,
                Intent(context, ObdForegroundService::class.java).setAction(ACTION_START).putExtra(EXTRA_REASON, reason),
            )
            true
        } catch (e: IllegalStateException) { // inclui ForegroundServiceStartNotAllowedException
            Log.w(TAG, "Início do serviço bloqueado: ${e.message}")
            false
        }

        fun stop(context: Context, reason: String = REASON_USER_STOP) {
            if (!isRunning) return
            send(context, ACTION_STOP, reason)
        }

        fun send(context: Context, action: String, reason: String? = null) {
            try {
                context.startService(
                    Intent(context, ObdForegroundService::class.java).setAction(action).apply {
                        reason?.let { putExtra(EXTRA_REASON, it) }
                    },
                )
            } catch (e: IllegalStateException) {
                Log.w(TAG, "Não foi possível enviar $action: ${e.message}")
            }
        }

        fun reasonLabel(reason: String): String = when (reason) {
            REASON_USER_STOP -> "Viagem encerrada pelo usuário"
            REASON_BT_DISCONNECTED -> "Bluetooth desconectado (carro desligado)"
            REASON_IGNITION_OFF -> "ECU sem resposta (ignição desligada)"
            REASON_IDLE_TIMEOUT -> "Encerrada por inatividade"
            REASON_IDLE_CONFIRMED -> "Encerrada após confirmação de inatividade"
            REASON_ADAPTER_UNREACHABLE -> "Adaptador OBD inacessível"
            REASON_NOT_PAIRED -> "Adaptador OBD não pareado (ex.: \"OBDII\")"
            REASON_BT_PERMISSION -> "Permissão de Bluetooth não concedida"
            REASON_PROFILE_ERROR -> "Erro no perfil do veículo"
            REASON_IGNITION_NOT_DETECTED -> "Ignição não detectada (ECU sem resposta)"
            REASON_CAN_SILENT -> "Rede do carro em silêncio (ignição desligada)"
            else -> reason
        }

        fun createChannels(context: Context) {
            val nm = context.getSystemService(NotificationManager::class.java)
            nm.deleteNotificationChannel(CHANNEL_STATUS_OLD)
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_STATUS, "Captura em andamento", NotificationManager.IMPORTANCE_DEFAULT).apply {
                    description = "Indica que a telemetria OBD está sendo capturada em segundo plano"
                    setSound(null, null)
                    enableVibration(false)
                    setShowBadge(false)
                    lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                },
            )
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_ALERTS, "Alertas do veículo", NotificationManager.IMPORTANCE_HIGH)
                    .apply { description = "Superaquecimento, falhas (DTC) e inatividade" },
            )
        }
    }
}
