package com.universal.obddashboard.remote

import android.content.Context
import com.universal.obddashboard.AppSettings
import com.universal.obddashboard.Vehicles
import android.util.Log
import com.universal.obddashboard.db.AppDatabase
import com.universal.obddashboard.db.TelemetryLogEntity
import com.universal.obddashboard.telemetry.DeadReckoning
import com.universal.obddashboard.telemetry.TelemetryHub
import org.json.JSONArray
import org.json.JSONObject
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** Liga o envio às configurações e ao banco do aparelho. Serviço e tela usam o mesmo caminho. */
object RemoteSync {
    private const val TAG = "RemoteSync"
    private val lock = Mutex()

    /** Envia o que falta de todos os veículos pareados. Devolve o resultado do veículo selecionado. */
    suspend fun drain(context: Context): RemoteUploader.Result? = lock.withLock {
        val c = context.applicationContext
        val selected = Vehicles.selectedId(c)
        var mine: RemoteUploader.Result? = null
        for (v in Vehicles.all(c)) {
            val r = drainVehicle(c, v.id, current = v.id == selected)
            if (v.id == selected) mine = r
        }
        mine
    }

    /**
     * GPS voltou depois de um trecho estimado: acerta os pontos no banco do aparelho e guarda a correção para o painel.
     * Dentro da mesma trava do envio: nenhum lote está subindo enquanto isso. [max_seq] é o último ponto já enviado; o
     * painel só corrige até ele (os seguintes sobem já acertados, e não andam duas vezes).
     */
    suspend fun correctTrack(context: Context, vehicleId: String, tripId: Long, c: DeadReckoning.Correction) = lock.withLock {
        val ctx = context.applicationContext
        val dao = AppDatabase.get(ctx).tripDao()
        c.knots.zipWithNext().forEach { (a, b) ->
            if (b.t > a.t) dao.correctEstimatedSegment(tripId, a.t, b.t, (b.t - a.t).toDouble(), a.dLat, b.dLat - a.dLat, a.dLon, b.dLon - a.dLon)
        }
        if (!RemoteSettings.enabled(ctx, vehicleId) || !RemoteSettings.sendGps(ctx, vehicleId)) return@withLock
        val list = runCatching { JSONArray(RemoteSettings.trackCorrections(ctx, vehicleId)) }.getOrDefault(JSONArray())
        val item = JSONObject()
            .put("trip_local_id", tripId)
            .put("from_ms", c.fromMs)
            .put("to_ms", c.toMs)
            .put("max_seq", RemoteSettings.cursor(ctx, vehicleId))
            .put("knots", JSONArray().apply { c.knots.forEach { k -> put(JSONArray().put(k.t).put(k.dLat).put(k.dLon)) } })
        list.put(item)
        // Sem rede por muito tempo, guarda só as mais novas
        while (list.length() > MAX_PENDING_CORRECTIONS) list.remove(0)
        RemoteSettings.setTrackCorrections(ctx, list.toString(), vehicleId)
    }

    /** Sobe as correções pendentes depois da telemetria (as amostras que elas acertam já estão lá). */
    private fun syncTrackCorrections(c: Context, v: String, client: RemoteClient, token: String) {
        val pending = RemoteSettings.trackCorrections(c, v)
        if (pending == "[]" || pending.isBlank()) return
        try {
            val code = client.uploadTrackCorrections(token, JSONObject().put("corrections", JSONArray(pending)).toString())
            when {
                code in 200..299 -> RemoteSettings.setTrackCorrections(c, "[]", v)
                // Recusada (corpo inválido, servidor sem a rota): não adianta insistir
                code in 400..499 && code != 401 && code != 429 -> {
                    Log.w(TAG, "Correções do percurso recusadas: $code")
                    RemoteSettings.setTrackCorrections(c, "[]", v)
                }
                else -> Log.i(TAG, "Correções do percurso ficam para o próximo envio: $code")
            }
        } catch (e: java.io.IOException) {
            Log.i(TAG, "Correções do percurso ficam para o próximo envio: ${e.message}")
        } catch (e: org.json.JSONException) {
            Log.w(TAG, "Correções do percurso ilegíveis, descartadas", e)
            RemoteSettings.setTrackCorrections(c, "[]", v)
        }
    }

    private const val MAX_PENDING_CORRECTIONS = 50

    enum class FuelSync { UNCHANGED, SENT, OFFLINE, REFUSED }

    /** Lista de abastecimentos do veículo, enviada quando muda (ou sempre, com [force]). Falha aqui não atrapalha a telemetria. */
    private suspend fun syncFuelUps(c: Context, v: String, client: RemoteClient, token: String, force: Boolean = false): FuelSync {
        val body = RemotePayload.fuelUps(AppDatabase.get(c).fuelUpDao().all(v))
        val hash = sha256(body)
        if (!force && hash == RemoteSettings.fuelSentHash(c, v)) return FuelSync.UNCHANGED
        return try {
            val code = client.uploadFuelUps(token, body)
            if (code in 200..299) {
                RemoteSettings.setFuelSentHash(c, hash, v)
                FuelSync.SENT
            } else {
                Log.w(TAG, "Abastecimentos recusados: $code")
                FuelSync.REFUSED
            }
        } catch (e: java.io.IOException) {
            Log.i(TAG, "Abastecimentos ficam para o próximo envio: ${e.message}")
            FuelSync.OFFLINE
        }
    }

    /** Manutenção do veículo (itens e registros), enviada quando muda. Falha aqui não atrapalha a telemetria. */
    private suspend fun syncMaintenance(c: Context, v: String, client: RemoteClient, token: String) {
        val dao = AppDatabase.get(c).maintenanceDao()
        val body = RemotePayload.maintenance(dao.items(v), dao.records(v))
        val hash = sha256(body)
        if (hash == RemoteSettings.maintSentHash(c, v)) return
        try {
            val code = client.uploadMaintenance(token, body)
            if (code in 200..299) RemoteSettings.setMaintSentHash(c, hash, v) else Log.w(TAG, "Manutenção recusada: $code")
        } catch (e: java.io.IOException) {
            Log.i(TAG, "Manutenção fica para o próximo envio: ${e.message}")
        }
    }

    /** Saúde do adaptador (ESP32) e do app: quando o estado firme muda, ou a cada 15 min. Falha aqui não atrapalha a telemetria. */
    private fun syncDeviceStatus(c: Context, v: String, client: RemoteClient, token: String) {
        val version = runCatching { c.packageManager.getPackageInfo(c.packageName, 0).versionName }.getOrNull().orEmpty()
        val body = DeviceStatus.payload(c, v, version) ?: return
        if (!DeviceStatus.shouldSend(c, v, body)) return
        try {
            val code = client.uploadDeviceStatus(token, body.toString())
            when {
                code in 200..299 -> DeviceStatus.markSent(c, v, body)
                // Servidor antigo (sem a rota) ou corpo recusado: não insiste até o estado mudar ou passar o intervalo
                code in 400..499 && code != 401 && code != 429 -> {
                    Log.w(TAG, "Saúde do adaptador recusada: $code")
                    DeviceStatus.markSent(c, v, body)
                }
                else -> Log.i(TAG, "Saúde do adaptador fica para o próximo envio: $code")
            }
        } catch (e: java.io.IOException) {
            Log.i(TAG, "Saúde do adaptador fica para o próximo envio: ${e.message}")
        }
    }

    /** Aba Abastecimentos → "Enviar ao painel": a lista do veículo selecionado, na hora. null = não pareado. */
    suspend fun sendFuelUpsNow(context: Context): FuelSync? = lock.withLock {
        val c = context.applicationContext
        val v = Vehicles.selectedId(c)
        if (!RemoteSettings.enabled(c, v)) return@withLock null
        val token = RemoteSettings.token(c, v) ?: return@withLock null
        syncFuelUps(c, v, RemoteClient(RemoteSettings.baseUrl(c, v)), token, force = true)
    }

    /** A lista atual já está no painel? */
    suspend fun fuelUpsInSync(context: Context): Boolean {
        val c = context.applicationContext
        val v = Vehicles.selectedId(c)
        return sha256(RemotePayload.fuelUps(AppDatabase.get(c).fuelUpDao().all(v))) == RemoteSettings.fuelSentHash(c, v)
    }

    private fun sha256(text: String): String =
        java.security.MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }

    /** Abastecimento ou manutenção mudou: tenta enviar já, sem esperar a próxima captura. */
    fun syncSoon(context: Context) {
        val c = context.applicationContext
        if (!RemoteSettings.enabled(c) || RemoteSettings.token(c) == null) return
        scope.launch { runCatching { drain(c) } }
    }

    private val scope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + kotlinx.coroutines.Dispatchers.IO)

    private suspend fun drainVehicle(c: Context, v: String, current: Boolean): RemoteUploader.Result? {
        if (!RemoteSettings.enabled(c, v)) return null
        val token = RemoteSettings.token(c, v) ?: return null
        val client = RemoteClient(RemoteSettings.baseUrl(c))
        val dao = AppDatabase.get(c).tripDao()
        val source = object : RemoteUploader.Source {
            override suspend fun samplesAfter(id: Long, limit: Int): List<TelemetryLogEntity> = dao.telemetryAfter(id, v, limit)
            override suspend fun maxId(): Long = dao.maxTelemetryId() ?: 0L
            override var cursor: Long
                get() = RemoteSettings.cursor(c, v)
                set(value) = RemoteSettings.setCursor(c, value, v)
            override val sendGps: Boolean get() = RemoteSettings.sendGps(c, v)
            override fun currentDtcs(): List<String> = if (current) TelemetryHub.state.value.confirmedDtcs else emptyList()
            override val privacyZones = AppSettings.privacyZones(c)
        }
        val result = RemoteUploader(source) { body -> client.upload(token, body) }.drain()
        if (result.outcome != RemoteUploader.Outcome.REVOKED) {
            syncFuelUps(c, v, client, token)
            syncMaintenance(c, v, client, token)
            syncDeviceStatus(c, v, client, token)
            if (result.outcome != RemoteUploader.Outcome.RETRY) syncTrackCorrections(c, v, client, token)
        }
        when (result.outcome) {
            RemoteUploader.Outcome.REVOKED -> {
                Log.w(TAG, "Dispositivo revogado no servidor")
                RemoteSettings.clearPairing(c, "Este veículo foi revogado no painel. Pareie de novo para voltar a enviar.", v)
            }
            RemoteUploader.Outcome.RETRY -> RemoteSettings.recordResult(c, result.sent > 0, "Sem conexão com o servidor. Os dados ficam guardados e sobem depois.", v)
            else -> RemoteSettings.recordResult(c, result.sent > 0, null, v)
        }
        return result
    }
}
