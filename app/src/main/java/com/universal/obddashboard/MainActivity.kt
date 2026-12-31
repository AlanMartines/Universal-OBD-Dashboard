package com.universal.obddashboard

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.webkit.JsResult
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.net.toUri
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewClientCompat
import com.universal.obddashboard.backup.BackupArchive
import com.universal.obddashboard.backup.BackupManager
import com.universal.obddashboard.bridge.AiBridge
import com.universal.obddashboard.bridge.CaptureBridge
import com.universal.obddashboard.bridge.MaintenanceBridge
import com.universal.obddashboard.bridge.RemoteBridge
import com.universal.obddashboard.bridge.AppBridge
import com.universal.obddashboard.bridge.DiagnosticsBridge
import com.universal.obddashboard.bridge.FirmwareBridge
import com.universal.obddashboard.bridge.FuelBridge
import com.universal.obddashboard.bridge.HistoryBridge
import com.universal.obddashboard.db.AppDatabase
import com.universal.obddashboard.db.HistoryKeeper
import com.universal.obddashboard.fuel.FuelLog
import com.universal.obddashboard.obd.CompanionLink
import com.universal.obddashboard.obd.LoadedProfile
import com.universal.obddashboard.obd.ProfileParser
import com.universal.obddashboard.obd.Readiness
import com.universal.obddashboard.service.ObdForegroundService
import com.universal.obddashboard.telemetry.DashboardState
import com.universal.obddashboard.telemetry.TelemetryHub
import com.universal.obddashboard.telemetry.Leg
import com.universal.obddashboard.telemetry.TripComputerStore
import com.universal.obddashboard.telemetry.TripMark
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/** Hospeda o painel web local (assets/web) e faz a ponte JS ⇄ serviço de captura. */
class MainActivity : ComponentActivity() {

    internal lateinit var webView: WebView
    /** Luz do ambiente para o "Luz auto" dos mostradores (dia ou noite), só com a tela à vista. */
    private val ambientLight by lazy {
        com.universal.obddashboard.telemetry.AmbientLight(this) { scheme ->
            pushJs("window.onAmbientLight && window.onAmbientLight(${JSONObject.quote(scheme)})")
        }
    }
    internal var startAfterPermissions = false

    private val permissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
            if (startAfterPermissions) {
                startAfterPermissions = false
                if (hasBluetoothPermission()) startCapture()
            }
            pushJs("window.onPermissions && window.onPermissions(${permissionsJson()})")
        }

    /** Importar abastecimentos de um arquivo: o texto vai para a caixa de importação, para conferir antes. */
    internal val fuelCsvPicker =
        registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            if (uri == null) return@registerForActivityResult
            val result = try {
                val text = contentResolver.openInputStream(uri)?.use { input ->
                    val bytes = input.readNBytesCompat(MAX_CSV_BYTES + 1)
                    if (bytes.size > MAX_CSV_BYTES) throw IllegalArgumentException("Arquivo grande demais para um CSV de abastecimentos")
                    String(bytes, Charsets.UTF_8).removePrefix("\uFEFF")
                } ?: throw IllegalArgumentException("Não foi possível abrir o arquivo")
                JSONObject().put("ok", true).put("text", text)
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("error", e.message ?: "erro")
            }
            pushJs("window.onFuelCsvPicked && window.onFuelCsvPicked($result)")
        }

    private fun java.io.InputStream.readNBytesCompat(max: Int): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        val buf = ByteArray(8192)
        while (out.size() < max) {
            val n = read(buf, 0, minOf(buf.size, max - out.size()))
            if (n < 0) break
            out.write(buf, 0, n)
        }
        return out.toByteArray()
    }

    /** Restaurar backup: o arquivo escolhido substitui banco, ajustes e perfis importados. */
    internal val backupPicker =
        registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            if (uri == null) return@registerForActivityResult
            lifecycleScope.launch(Dispatchers.IO) {
                val result = try {
                    val restored = BackupManager.restore(this@MainActivity, uri)
                    JSONObject().put("ok", true).put("message", restored.message)
                        .put("webSettings", restored.webSettings?.let { JSONObject(it) } ?: JSONObject.NULL)
                } catch (e: BackupArchive.BackupException) {
                    JSONObject().put("ok", false).put("error", e.message)
                } catch (e: Exception) {
                    JSONObject().put("ok", false).put("error", "Falha ao restaurar: ${e.message}")
                }
                refreshTotalKm()
                pushJs("window.onBackupRestored && window.onBackupRestored($result)")
            }
        }

    /** Vínculo com o Android: a janela do sistema responde aqui; quem pediu espera em [linkCompanion]. */
    private var companionWaiter: CompletableDeferred<String?>? = null
    private val companionLauncher =
        registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { r ->
            companionWaiter?.complete(if (r.resultCode == RESULT_OK) CompanionLink.fromResult(r.data) else null)
            companionWaiter = null
        }

    /**
     * Pede ao Android o vínculo do aparelho (já pareado) e espera a confirmação.
     * @return o endereço vinculado, ou null se a pessoa cancelou. @throws java.io.IOException se o Android recusou
     */
    internal suspend fun linkCompanion(address: String): String? {
        val waiter = CompletableDeferred<String?>()
        withContext(Dispatchers.Main) {
            companionWaiter?.complete(null)
            companionWaiter = waiter
            CompanionLink.request(
                this@MainActivity, address, ContextCompat.getMainExecutor(this@MainActivity),
                launch = { companionLauncher.launch(IntentSenderRequest.Builder(it).build()) },
                failed = { waiter.completeExceptionally(java.io.IOException(it)) },
            )
        }
        return waiter.await()
    }

    /** "Permitir o tempo todo": no Android 11+ o sistema abre a tela de ajustes da permissão. */
    internal val backgroundLocationLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) {
            pushJs("window.onPermissions && window.onPermissions(${permissionsJson()})")
        }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        ObdForegroundService.createChannels(this)

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            // Só as páginas do próprio app ficam no WebView: a ponte AndroidBridge é visível para qualquer
            // página carregada nele, então links externos (ex.: mapa de uma falha) vão para outro app.
            webViewClient = object : WebViewClientCompat() {
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                    assetLoader.shouldInterceptRequest(request.url)

                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    if (isAppPage(request.url)) return false
                    openExternally(request.url)
                    return true
                }

                override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                    if (url != null && !isAppPage(url.toUri())) {
                        view.stopLoading()
                        view.loadUrl(APP_URL)
                    }
                }

                /**
                 * O processo que desenha a WebView travou ou foi encerrado pelo Android por falta de
                 * memória (painel aberto por horas). Sem isto o app inteiro fecharia; a captura segue no
                 * serviço, então basta descartar esta WebView e recriar a tela.
                 */
                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                    Log.w(TAG, "WebView encerrada (travou: ${detail.didCrash()}); recriando a tela")
                    (view.parent as? android.view.ViewGroup)?.removeView(view)
                    view.destroy()
                    recreate()
                    return true
                }
            }
            // Sem WebChromeClient o WebView ignora alert()/confirm() (confirm devolve false na hora).
            webChromeClient = object : WebChromeClient() {
                override fun onJsAlert(view: WebView, url: String?, message: String?, result: JsResult): Boolean {
                    AlertDialog.Builder(this@MainActivity)
                        .setMessage(message)
                        .setPositiveButton("OK") { _, _ -> result.confirm() }
                        .setOnCancelListener { result.confirm() }
                        .show()
                    return true
                }

                override fun onJsConfirm(view: WebView, url: String?, message: String?, result: JsResult): Boolean {
                    AlertDialog.Builder(this@MainActivity)
                        .setMessage(message)
                        .setPositiveButton("Confirmar") { _, _ -> result.confirm() }
                        .setNegativeButton("Cancelar") { _, _ -> result.cancel() }
                        .setOnCancelListener { result.cancel() }
                        .show()
                    return true
                }
            }
            // Uma ponte por assunto (pacote bridge); a tela junta todas em `bridge` (app.js)
            addJavascriptInterface(AppBridge(this@MainActivity), "AndroidBridge")
            addJavascriptInterface(HistoryBridge(this@MainActivity), "AndroidHistory")
            addJavascriptInterface(FuelBridge(this@MainActivity), "AndroidFuel")
            addJavascriptInterface(DiagnosticsBridge(this@MainActivity), "AndroidDiag")
            addJavascriptInterface(AiBridge(this@MainActivity), "AndroidAi")
            addJavascriptInterface(RemoteBridge(this@MainActivity), "AndroidRemote")
            addJavascriptInterface(CaptureBridge(this@MainActivity), "AndroidCapture")
            addJavascriptInterface(MaintenanceBridge(this@MainActivity), "AndroidMaintenance")
            addJavascriptInterface(FirmwareBridge(this@MainActivity), "AndroidFirmware")
            addJavascriptInterface(com.universal.obddashboard.bridge.TpmsBridge(this@MainActivity), "AndroidTpms")
            loadUrl(APP_URL)
        }

        val root = FrameLayout(this).apply { addView(webView) }
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        setContentView(root)
        // Voltar do Android: a tela web fecha primeiro o que estiver aberto (janela, menu Mais, subtela dos
        // Ajustes); sem nada aberto, segue o padrão do sistema (sai do app).
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript("(window.appBack && window.appBack()) ? 1 : 0") { result ->
                    if (result != "1") {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                        isEnabled = true
                    }
                }
            }
        })

        requestMissingPermissions()
        handleIntent(intent)

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                TelemetryHub.state.collect { state ->
                    pushJs("window.onTelemetry && window.onTelemetry(${stateJson(state)})")
                    delay(UI_REFRESH_MS)
                }
            }
        }
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                while (true) {
                    refreshTotalKm()
                    delay(TOTAL_KM_REFRESH_MS)
                }
            }
        }
    }

    /** "Total" do painel: hodômetro informado + viagens desde então, ou a soma das viagens. Relido a cada minuto. */
    @Volatile internal var totalKm: Double? = null

    internal suspend fun refreshTotalKm() {
        val db = AppDatabase.get(this)
        val dao = db.tripDao()
        totalKm = runCatching {
            val ref = AppSettings.odometerRef(this)
            val vehicleId = Vehicles.selectedId(this)
            if (ref != null) ref.km + HistoryKeeper.distanceSinceKm(db, ref.since, vehicleId) else HistoryKeeper.totalDistanceKm(db, vehicleId)
        }.getOrNull()
        // Média real do combustível que está no tanque (o do último abastecimento), para a autonomia
        realKmPerL = runCatching {
            val ups = db.fuelUpDao().all(Vehicles.selectedId(this))
            FuelLog.summary(ups).kmPerLFor(ups.maxByOrNull { it.timestamp }?.fuelType)
        }.getOrNull()
        computerBase = runCatching {
            val current = TelemetryHub.state.value.tripId?.takeIf { ObdForegroundService.isRunning }
            TripComputerStore.load(this, db, Vehicles.selectedId(this), current, currentProfile().profile.fuel, currentProfile().profile.roles.odometer)
        }.getOrNull()
    }

    @Volatile private var computerBase: TripComputerStore.Base? = null

    /** Marca o início de um período do computador de bordo agora, com os totais da viagem em andamento. */
    internal fun markTripPeriod(kind: String, at: Long = System.currentTimeMillis()) {
        val s = TelemetryHub.state.value
        val running = ObdForegroundService.isRunning && s.tripId != null
        AppSettings.setTripMark(
            this, kind,
            TripMark(at, s.tripId.takeIf { running }, if (running) s.tripDistanceKm else 0.0, if (running) s.derived.tripFuelUsedL else 0.0),
        )
        lifecycleScope.launch { refreshTotalKm() }
    }

    /** Computador de bordo para a tela: base do banco + viagem em andamento + leituras do momento. */
    private fun computerJson(s: DashboardState): JSONObject {
        val fuelL = s.derived.fuelRemainingL ?: AppSettings.fuelLevel(this).takeIf { !ObdForegroundService.isRunning }
        val c = TripComputerStore.snapshot(computerBase, s, ObdForegroundService.isRunning, realKmPerL, fuelL)
        fun leg(l: Leg?, since: Long? = null, cost: Double? = null): Any = l?.let {
            JSONObject().put("km", it.km).put("liters", it.liters).put("kmPerL", it.kmPerL.orNull())
                .put("cost", (cost ?: c.pricePerL?.times(it.liters)).orNull()).put("since", since ?: JSONObject.NULL)
        } ?: JSONObject.NULL
        return JSONObject()
            .put("instantLph", c.instantLph.orNull())
            .put("instantKmPerL", c.instantKmPerL.orNull())
            .put("ecoBand", c.ecoBand ?: JSONObject.NULL)
            .put("costPerKmNow", c.costPerKmNow.orNull())
            .put("pricePerL", c.pricePerL.orNull())
            .put("trip", leg(c.trip, cost = c.tripCost))
            .put("sinceFuelUp", leg(c.sinceFuelUp, c.fuelUpSince))
            .put("fuelUpUncoveredKm", c.fuelUpUncoveredKm.orNull())
            .put("tripA", leg(c.tripA, c.tripASince))
            .put("recent", leg(c.recent))
            .put("rangeKmPerL", c.rangeKmPerL.orNull())
            .put("rangeToReserveKm", c.rangeToReserveKm.orNull())
            .put("rangeToEmptyKm", c.rangeToEmptyKm.orNull())
            .put("movingS", c.movingS)
            .put("idleS", c.idleS)
            .put("idleFuelL", c.idleFuelL)
            .put("idleCost", c.idleCost.orNull())
            .put("fuelCutKm", c.fuelCutKm)
            .put("avgMovingKmh", c.avgMovingKmh.orNull())
            .put("ecoPct", c.ecoPct?.let { JSONArray(it) } ?: JSONObject.NULL)
    }

    /** Consumo real médio dos abastecimentos (para a autonomia do painel), relido a cada minuto. */
    @Volatile private var realKmPerL: Double? = null

    override fun onResume() {
        super.onResume()
        ambientLight.start()
    }

    override fun onPause() {
        ambientLight.stop()
        super.onPause()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(intent: Intent?) {
        if (intent?.action != ACTION_START_CAPTURE) return
        // A tela é exportada (ícone): o pedido só vale com o código desta instalação (notificação do próprio app).
        if (IntentGuard.isTrusted(this, intent)) startCapture() else Log.w(TAG, "Pedido de captura sem o código do app: ignorado")
    }

    // ---------------- Permissões e controle do serviço ----------------

    private fun requiredPermissions(): List<String> = buildList {
        add(Manifest.permission.ACCESS_FINE_LOCATION)
        add(Manifest.permission.ACCESS_COARSE_LOCATION)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) add(Manifest.permission.BLUETOOTH_CONNECT)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) add(Manifest.permission.POST_NOTIFICATIONS)
    }

    internal fun granted(p: String) = ContextCompat.checkSelfPermission(this, p) == PackageManager.PERMISSION_GRANTED

    internal fun hasBluetoothPermission() =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.S || granted(Manifest.permission.BLUETOOTH_CONNECT)

    /** Uma permissão avulsa (a busca BLE pede "Aparelhos por perto" só quando a pessoa usa). */
    internal fun requestPermission(p: String) = permissionLauncher.launch(arrayOf(p))

    internal fun requestMissingPermissions(): Boolean {
        val missing = requiredPermissions().filterNot(::granted)
        if (missing.isNotEmpty()) permissionLauncher.launch(missing.toTypedArray())
        return missing.isEmpty()
    }

    internal fun startCapture() {
        if (!hasBluetoothPermission()) {
            startAfterPermissions = true
            requestMissingPermissions()
            return
        }
        ObdForegroundService.start(this, "user_button")
    }

    internal fun permissionsJson() = JSONObject().apply {
        requiredPermissions().forEach { put(it.substringAfterLast('.'), granted(it)) }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) put("ACCESS_BACKGROUND_LOCATION", hasBackgroundLocation())
    }

    /** Sem ela, uma captura iniciada em segundo plano perde o GPS (viagem de teste: 2,6 h sem posição). */
    internal fun hasBackgroundLocation() =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION)

    internal fun pushJs(script: String) {
        if (!::webView.isInitialized) return
        webView.post { webView.evaluateJavascript(script, null) }
    }

    /**
     * Resposta assíncrona da ponte: [work] roda em IO e o texto chega em window.onBridgeResult({id, ok, value | error}).
     * Uma chamada síncrona prenderia o JavaScript da tela até o banco responder.
     */
    internal fun answerAsync(requestId: String, work: suspend () -> String) {
        lifecycleScope.launch(Dispatchers.IO) {
            val o = JSONObject().put("id", requestId)
            try {
                o.put("ok", true).put("value", work())
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                o.put("ok", false).put("error", e.message ?: "erro")
            }
            pushJs("window.onBridgeResult && window.onBridgeResult($o)")
        }
    }

    // ---------------- Serialização para o painel web ----------------

    /** state.tires da tela Pneus; null (a aba some) sem sensor pareado neste veículo. */
    private fun tiresJson(now: Long): Any {
        val vid = Vehicles.selectedId(this)
        val m = com.universal.obddashboard.tpms.TpmsMonitor
        val trend = m.trend(vid) { AppSettings.tpmsHistory(this, vid) }
        val today = com.universal.obddashboard.tpms.TpmsTrend.dayStart(now, java.util.TimeZone.getDefault().getOffset(now))
        val t = m.snapshot(AppSettings.tpmsConfig(this), trend, now, today) ?: return JSONObject.NULL
        val wheels = JSONArray()
        t.wheels.forEach { w ->
            wheels.put(
                JSONObject().put("pos", w.pos).put("kpa", w.kpa.orNull()).put("tempC", w.tempC.orNull())
                    .put("battV", w.battV.orNull()).put("battPct", w.battPct ?: JSONObject.NULL)
                    .put("ageMs", w.ageMs ?: JSONObject.NULL).put("alarm", w.alarm)
                    .put("leak", w.leak).put("lossKpaDay", w.lossKpaDay.orNull())
                    .put("spark", JSONArray().apply { w.spark.forEach { put(it.orNull()) } })
                    .put("lost", w.lost).put("lowDays", w.lowDays).put("battLow", w.battLow),
            )
        }
        return JSONObject().put("unit", t.unit)
            .put("targetKpa", JSONObject().put("front", t.targetFrontKpa).put("rear", t.targetRearKpa))
            .put("wheels", wheels)
            .put("fuel", t.fuelMonth?.let { JSONObject().put("litersMonth", it.liters).put("pricePerL", it.pricePerL) } ?: JSONObject.NULL)
    }

    internal fun stateJson(s: DashboardState): JSONObject {
        val now = System.currentTimeMillis()
        val readings = JSONObject()
        for ((id, r) in s.readings) {
            if (now - r.timestamp <= DashboardState.STALE_AFTER_MS) readings.put(id, r.value)
        }
        val d = s.derived
        return JSONObject()
            .put("running", ObdForegroundService.isRunning)
            .put("diagRecording", ObdForegroundService.activeDiagnosticFile != null)
            .put("notificationsEnabled", notificationsEnabled())
            .put("totalKm", totalKm.orNull())
            .put("backgroundLocation", !granted(Manifest.permission.ACCESS_FINE_LOCATION) || hasBackgroundLocation())
            .put("profileId", s.profileId ?: JSONObject.NULL)
            .put("vehicleName", s.vehicleName)
            .put("connection", s.connection.name)
            .put("statusMessage", s.statusMessage)
            .put("power", s.power.name)
            .put("readings", readings)
            .put("tires", tiresJson(now))
            .put("readiness", readinessJson(Readiness.fromReadings(s.readings.mapValues { it.value.value })))
            .put(
                "derived",
                JSONObject()
                    .put("fuelLph", d.fuelLph.orNull())
                    .put("instantKmPerL", d.instantKmPerL.orNull())
                    .put("tripKmPerL", d.tripKmPerL.orNull())
                    .put("tripFuelUsedL", d.tripFuelUsedL)
                    // Sem captura não há estimativa ao vivo: mostra o último nível salvo (abastecimento ou Ajustes)
                    .put("fuelRemainingL", (d.fuelRemainingL ?: AppSettings.fuelLevel(this).takeIf { !ObdForegroundService.isRunning }).orNull())
                    .put("realKmPerL", realKmPerL.orNull())
                    .put("estimatedLoadPct", d.estimatedLoadPct.orNull())
                    .put("vacuumKpa", d.vacuumKpa.orNull())
                    .put("imuStage", d.imuStage ?: JSONObject.NULL)
                    .put("accelG", d.accelG.orNull())
                    .put("lateralG", d.lateralG.orNull())
                    .put("slopePct", d.slopePct.orNull())
                    .put("impactG", d.impactG.orNull())
                    .put("bumps", d.bumps)
                    .put("maxBrakeG", d.maxBrakeG.orNull())
                    .put("maxAccelG", d.maxAccelG.orNull())
                    .put("maxLateralG", d.maxLateralG.orNull())
                    .put("pitchDeg", d.pitchDeg.orNull())
                    .put("rollDeg", d.rollDeg.orNull())
                    .put("yawDps", d.yawDps.orNull())
                    .put("maxPitchDeg", d.maxPitchDeg.orNull())
                    .put("maxRollDeg", d.maxRollDeg.orNull())
                    .put("driveState", d.driveState ?: JSONObject.NULL)
                    .put("imuAction", d.imuAction ?: JSONObject.NULL)
                    .put("headingDeg", d.headingDeg.orNull())
                    .put("headingSource", d.headingSource ?: JSONObject.NULL)
                    .put("compassPct", d.compassPct ?: JSONObject.NULL)
                    .put("gyroBiasX", d.gyroBiasX.orNull())
                    .put("gyroBiasY", d.gyroBiasY.orNull())
                    .put("gyroBiasZ", d.gyroBiasZ.orNull())
                    .put("phoneMountDeg", d.phoneMountDeg.orNull())
                    .put("compassReady", d.compassReady)
                    .put("altitudeM", d.altitudeM.orNull())
                    .put("altitudeTrend", d.altitudeTrend ?: JSONObject.NULL)
                    .put("altitudeGps", d.altitudeGps)
                    .put("tripCost", d.tripCost.orNull())
                    .put("recommendedGear", d.recommendedGear ?: JSONObject.NULL)
                    .put("estimatedGear", d.estimatedGear ?: JSONObject.NULL)
                    .put("shiftUp", d.shiftUp)
                    .put("imuSource", d.imuSource ?: JSONObject.NULL)
                    .put("pressureSource", d.pressureSource ?: JSONObject.NULL)
                    .put("positionEstimated", d.positionEstimated)
                    .put("estDistanceM", d.estDistanceM.orNull())
                    .put("estAccuracyM", d.estAccuracyM.orNull())
                    .put("speedFactor", d.speedFactor.orNull())
                    .put("speedFactorKm", d.speedFactorKm)
                    .put("engineOn", d.engineOn ?: JSONObject.NULL)
                    .put("engineSource", d.engineSource ?: JSONObject.NULL)
                    .put("slopeBaroPct", d.slopeBaroPct.orNull())
                    .put("slopeDiffDeg", d.slopeDiffDeg.orNull())
                    .put("slopeSuspicious", d.slopeSuspicious)
                    .put("ambientC", d.ambientC.orNull())
                    .put("ambientSource", d.ambientSource ?: JSONObject.NULL)
                    .put("battRestV", d.battRestV.orNull())
                    .put("battCrankV", d.battCrankV.orNull())
                    .put("battDiffV", d.battDiffV.orNull())
                    .put("battRestSocPct", d.battRestSocPct.orNull())
                    .put("battCrankS", d.battCrankS.orNull())
                    .put("battCrankAttempts", d.battCrankAttempts ?: JSONObject.NULL)
                    .put("battCrankRecoverS", d.battCrankRecoverS.orNull())
                    .put("battCrankPeakV", d.battCrankPeakV.orNull())
                    .put("fuelRelearnPct", d.fuelRelearnPct.orNull()),
            )
            .put(
                "gps",
                s.gps?.let { g ->
                    JSONObject()
                        .put("lat", g.latitude)
                        .put("lon", g.longitude)
                        .put("speedKmh", g.speedKmh.orNull())
                        .put("accuracyM", g.accuracyM.toDouble())
                        .put("bearing", g.bearing?.toDouble().orNull())
                        .put("altitudeM", g.altitudeM.orNull())
                        .put("ageMs", now - g.timestamp)
                } ?: JSONObject.NULL,
            )
            .put(
                "alerts",
                JSONArray().apply {
                    s.alerts.forEach { a ->
                        put(JSONObject().put("id", a.id).put("level", a.level.name).put("message", a.message).put("since", a.since))
                    }
                },
            )
            .put("userAlarmsLoaded", s.userAlarmsLoaded ?: JSONObject.NULL)
            .put("canStatus", s.canStatus ?: JSONObject.NULL)
            .put("canLink", s.canLink ?: JSONObject.NULL)
            .put("canInfo", s.canInfo?.let { i ->
                JSONObject().put("firmware", i.firmware ?: JSONObject.NULL).put("bitrateKbps", i.bitrateKbps ?: JSONObject.NULL)
                    .put("bitrateMode", i.bitrateMode ?: JSONObject.NULL)
                    .put("bmp", i.bmp ?: JSONObject.NULL).put("lsm", i.lsm ?: JSONObject.NULL)
                    .put("mag", i.mag ?: JSONObject.NULL).put("magChip", i.magChip ?: JSONObject.NULL)
                    .put("batt", i.batt ?: JSONObject.NULL)
                    .put("frames", i.frames ?: JSONObject.NULL).put("lost", i.lost ?: JSONObject.NULL)
                    .put("busErrors", i.busErrors ?: JSONObject.NULL).put("framesPerSec", i.framesPerSec.orNull())
                    .put("statsAt", i.statsAt ?: JSONObject.NULL).put("appFrames", i.appFrames)
                    .put("resting", i.resting).put("error", i.error ?: JSONObject.NULL).put("restarts", i.restarts)
                    .put("btCongPerSec", i.btCongPerSec.orNull()).put("btWaitMaxMs", i.btWaitMaxMs ?: JSONObject.NULL)
                    .put("btFailBytes", i.btFailBytes).put("linkLinesPerSec", i.linkLinesPerSec.orNull())
                    .put("linkGapMaxMs", i.linkGapMaxMs ?: JSONObject.NULL).put("linkDropped", i.linkDropped)
                    .put("rxMissed", i.rxMissed ?: JSONObject.NULL).put("rxOverrun", i.rxOverrun ?: JSONObject.NULL)
                    .put("rxErrorCounter", i.rxErrorCounter ?: JSONObject.NULL)
                    .put("bootReason", i.bootReason ?: JSONObject.NULL).put("elf", i.elf ?: JSONObject.NULL)
                    .put("idf", i.idf ?: JSONObject.NULL).put("core", i.core ?: JSONObject.NULL)
                    .put("uptimeS", i.uptimeS ?: JSONObject.NULL).put("abnormalRestarts", i.abnormalRestarts ?: JSONObject.NULL)
                    .put("ota", i.ota ?: JSONObject.NULL).put("particao", i.particao ?: JSONObject.NULL)
                    .put("otaEstado", i.otaEstado ?: JSONObject.NULL).put("otaVoltou", i.otaVoltou ?: JSONObject.NULL)
                    .put("senhaPadrao", i.senhaPadrao ?: JSONObject.NULL).put("senhaEstado", i.senhaEstado ?: JSONObject.NULL)
            } ?: JSONObject.NULL)
            // Última falha gravada pelo ESP32 (guardada no aparelho) e por que o Android fechou o app: aba Sensores
            .put("espFault", com.universal.obddashboard.remote.DeviceStatus.lastFault(this, Vehicles.selectedId(this)) ?: JSONObject.NULL)
            .put("appExits", com.universal.obddashboard.remote.DeviceStatus.appExits(this))
            .put("canConfigured", canConfigured())
            .put("confirmedDtcs", JSONArray(s.confirmedDtcs))
            .put("pendingDtcs", JSONArray(s.pendingDtcs))
            .put("tripId", s.tripId ?: JSONObject.NULL)
            .put("tripStartedAt", s.tripStartedAt ?: JSONObject.NULL)
            .put("tripDistanceKm", s.tripDistanceKm)
            .put("adapterVersion", s.adapterVersion)
            .put("disabledPids", JSONArray(s.disabledPids))
            .put("computer", computerJson(s))
    }

    internal var notifCheckedAt = 0L
    internal var notifEnabled = true

    /** Permissão de notificação concedida e canal de status não silenciado (consultado no máx. a cada 3 s). */
    internal fun notificationsEnabled(): Boolean {
        val now = System.currentTimeMillis()
        if (now - notifCheckedAt < 3000) return notifEnabled
        notifCheckedAt = now
        val nm = NotificationManagerCompat.from(this)
        val channel = nm.getNotificationChannelCompat(ObdForegroundService.CHANNEL_STATUS)
        notifEnabled = nm.areNotificationsEnabled() && (channel == null || channel.importance != NotificationManagerCompat.IMPORTANCE_NONE)
        return notifEnabled
    }

    /** Nível estimado agora: o da captura em andamento, senão o último salvo. */
    internal fun currentFuelLevel(): Double? =
        TelemetryHub.state.value.derived.fuelRemainingL?.takeIf { ObdForegroundService.isRunning && it.isFinite() }
            ?: AppSettings.fuelLevel(this)

    /**
     * Hodômetro do carro agora (km). Com captura em andamento, a viagem atual passa a contar a partir
     * do seu início (referência = km − distância já percorrida nela). km <= 0 remove a referência.
     */
    internal fun applyOdometer(km: Double) {
        if (km <= 0) {
            AppSettings.setOdometerRef(this, null)
        } else {
            val s = TelemetryHub.state.value
            val active = activeTripId() != null && s.tripStartedAt != null
            val ref = if (active) AppSettings.OdometerRef(km - s.tripDistanceKm, s.tripStartedAt!!)
            else AppSettings.OdometerRef(km, System.currentTimeMillis())
            AppSettings.setOdometerRef(this, ref)
        }
        lifecycleScope.launch { refreshTotalKm() }
    }

    /** Monitores de prontidão (lidos no 0101 do ciclo de diagnóstico; mudam devagar, então sem prazo de validade). */
    private fun readinessJson(r: Readiness.Status?): Any = r?.let {
        JSONObject().put("diesel", it.compressionIgnition).put("allComplete", it.allComplete).put(
            "monitors",
            JSONArray().apply { it.monitors.forEach { m -> put(JSONObject().put("id", m.id).put("name", m.name).put("complete", m.complete)) } },
        )
    } ?: JSONObject.NULL

    private fun isAppPage(url: android.net.Uri) =
        url.scheme == "https" && url.host == WebViewAssetLoader.DEFAULT_DOMAIN && url.path.orEmpty().startsWith("/assets/")

    /** Links externos abrem no app adequado (navegador, mapas); nunca dentro do WebView com a ponte. */
    private fun openExternally(url: android.net.Uri) {
        if (url.scheme !in setOf("https", "http", "geo", "mailto")) return
        try {
            startActivity(Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: android.content.ActivityNotFoundException) {
            Log.w(TAG, "Nenhum app para abrir $url")
        }
    }

    internal fun isOnline(): Boolean {
        val cm = getSystemService(android.net.ConnectivityManager::class.java) ?: return false
        val caps = cm.getNetworkCapabilities(cm.activeNetwork) ?: return false
        return caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    internal fun activeTripId(): Long? = if (ObdForegroundService.isRunning) TelemetryHub.state.value.tripId else null

    internal fun profileMetaJson(p: LoadedProfile): JSONObject {
        val v = p.profile
        val outputs = JSONArray()
        p.outputs.values.filterNot { it.hidden }.forEach { o ->
            outputs.put(
                JSONObject().put("id", o.id).put("name", o.name).put("unit", o.unit).put("decimals", o.decimals)
                    .put("min", o.min.orNull()).put("max", o.max.orNull()).put("lane", o.lane),
            )
        }
        val r = v.roles
        return JSONObject()
            .put("id", v.profileId)
            .put("vehicleName", v.vehicleName)
            .put("ecuModel", v.ecuModel)
            .put("engine", v.engine)
            .put("protocol", v.protocol)
            .put(
                "roles",
                // JSONObject.NULL mantém a chave: papel ausente no perfil (ex.: LTFT do Uno) ≠ papel padrão
                JSONObject().apply {
                    listOf(
                        "rpm" to r.rpm, "speed" to r.speed, "coolant" to r.coolantTemp, "voltage" to r.batteryVolts,
                        "throttle" to r.throttle, "map" to r.map, "intake" to r.intakeTemp, "engineLoad" to r.engineLoad,
                        "timing" to r.timingAdvance, "stft" to r.stft, "ltft" to r.ltft, "lambda" to r.lambdaVoltage,
                        "milOn" to r.milOn, "dtcCount" to r.dtcCount,
                    ).forEach { (k, v) -> put(k, v ?: JSONObject.NULL) }
                },
            )
            .put(
                "dashboard",
                AppSettings.dashboard(this, p).let { d ->
                    JSONObject().put("rpmMax", d.rpmMax).put("rpmRedline", d.rpmRedline)
                        .put("speedMax", d.speedMax).put("speedCorrectionPct", d.speedCorrectionPct)
                        .put("voltageMin", d.voltageMin).put("voltageMax", d.voltageMax)
                },
            )
            .put(
                "thermal",
                v.thermal?.let {
                    JSONObject().put("thermostatOpenC", it.thermostatOpenC).put("fanStage1C", it.fanStage1C)
                        .put("fanStage2C", it.fanStage2C).put("criticalC", it.criticalC)
                } ?: JSONObject.NULL,
            )
            .put(
                "fuel",
                v.fuel?.let {
                    JSONObject().put("tankCapacityL", it.tankCapacityL).put("reserveMinL", it.reserveMinL)
                        .put("reserveMaxL", it.reserveMaxL).put("flex", it.ethanol != null)
                        .put("defaultEthanolPct", it.defaultEthanolPct)
                        .put("gasolineEthanolPct", it.gasolineEthanolPct.takeIf { _ -> it.gasolineA != null && it.anhydrousEthanol != null }.orNull())
                        .put("reference", it.referenceFor(AppSettings.gasolineEthanolPercent(this))?.let { r ->
                            // Gasolina já corrigida da E22 do ensaio para o teor de hoje (energia por litro)
                            val pct = AppSettings.gasolineEthanolPercent(this) ?: it.gasolineEthanolPct
                            val factor = it.gasolineEnergyFactor(pct)
                            JSONObject().put("source", r.source)
                                .put("gasolineTestEthanolPct", r.gasolineTestEthanolPct.orNull())
                                .put("gasolineEthanolPct", pct.takeIf { factor != null }.orNull())
                                .put("gasolineAdjustPct", factor?.let { f -> (f - 1) * 100 }.orNull())
                                .put("gasolineCity", r.gasolineCity.orNull()).put("gasolineHighway", r.gasolineHighway.orNull())
                                .put("ethanolCity", r.ethanolCity.orNull()).put("ethanolHighway", r.ethanolHighway.orNull())
                                .put("gasolineCombined", r.combined(r.gasolineCity, r.gasolineHighway).orNull())
                                .put("ethanolCombined", r.combined(r.ethanolCity, r.ethanolHighway).orNull())
                        } ?: JSONObject.NULL)
                } ?: JSONObject.NULL,
            )
            .put("upshiftSpeedsKmh", JSONArray(v.shiftIndicator?.upshiftSpeedsKmh.orEmpty()))
            .put("dtcDescriptions", JSONObject(v.dtcDescriptions.mapKeys { it.key.uppercase() }))
            .put("outputs", outputs)
    }

    /** Escuta CAN em uso: o perfil tem sinais mapeados e há um ESP32 escolhido em Ajustes. */
    private fun canConfigured(): Boolean =
        currentProfile().canSignals.isNotEmpty() && AppSettings.canAdapterNames(this).isNotEmpty()

    internal fun currentProfile(): LoadedProfile = TelemetryHub.profile ?: ProfileParser.loadSelected(this)

    // ---------------- Ponte JavaScript (executa em thread de binder) ----------------


    companion object {
        const val ACTION_START_CAPTURE = "com.universal.obddashboard.action.START_CAPTURE"
        private const val TAG = "MainActivity"
        private const val APP_URL = "https://appassets.androidplatform.net/assets/web/index.html"
        private const val UI_REFRESH_MS = 200L   // 5 por segundo, o ritmo do sensor de movimento do ESP32
        internal const val CONSOLE_REVIEW_LINES = 3000
        internal const val MAX_CSV_BYTES = 1_000_000
        internal const val MAX_TRIPS_FOR_TOTALS = 500
        private const val TOTAL_KM_REFRESH_MS = 60_000L
        /** Abastecimento registrado até 30 min depois de acontecer atualiza o tanque e o hodômetro do app. */
        internal const val RECENT_FUEL_UP_MS = 30 * 60_000L
    }
}
