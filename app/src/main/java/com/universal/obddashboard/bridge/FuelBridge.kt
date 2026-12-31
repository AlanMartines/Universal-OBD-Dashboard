package com.universal.obddashboard.bridge

import android.webkit.JavascriptInterface
import androidx.room.withTransaction
import com.universal.obddashboard.AppSettings
import com.universal.obddashboard.Vehicles
import com.universal.obddashboard.MainActivity
import com.universal.obddashboard.db.AppDatabase
import com.universal.obddashboard.db.FuelUpEntity
import com.universal.obddashboard.db.TripEntity
import com.universal.obddashboard.export.TripExportFiles
import com.universal.obddashboard.fuel.ConsumptionReport
import com.universal.obddashboard.fuel.FuelCalibration
import com.universal.obddashboard.fuel.FuelComparison
import com.universal.obddashboard.fuel.FuelLog
import com.universal.obddashboard.orNull
import com.universal.obddashboard.remote.RemoteSettings
import com.universal.obddashboard.remote.RemoteSync
import com.universal.obddashboard.telemetry.TelemetryHub
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject

/**
 * Ponte JavaScript "AndroidFuel": abastecimentos, calibração do consumo, nível do tanque e % de etanol.
 * Registrada pela [MainActivity]; na tela, `bridge.x()` encontra o método no objeto certo.
 * O que consulta o banco responde de forma assíncrona ([MainActivity.answerAsync]).
 */
class FuelBridge(private val activity: MainActivity) {

    private companion object {
        /** Viagens lidas para o Resumo (gravadas e apagadas, cada lista). */
        const val REPORT_TRIPS = 5000
        /** Viagens antigas completadas pelas amostras a cada abertura do Resumo (o resto, nas próximas). */
        const val BACKFILL_PER_CALL = 300
    }

    /**
     * Tela Resumo: tanque atual, gasolina × etanol e uso ([ConsumptionReport]).
     * [odometerKm] = hodômetro de agora pela tela (painel do carro ou Total do app); negativo = sem.
     */
    @JavascriptInterface
    fun getConsumptionReport(requestId: String, odometerKm: Double) = activity.answerAsync(requestId) {
        val db = AppDatabase.get(activity)
        val vehicle = Vehicles.selectedId(activity)
        val list = db.fuelUpDao().all(vehicle)
        val capacity = runCatching { activity.currentProfile().profile.fuel?.tankCapacityL }.getOrNull() ?: 48.0
        val now = System.currentTimeMillis()
        // Viagens gravadas e as já apagadas (resumo guardado), sem repetir
        val liveTrips = withUse(db, db.tripDao().recentTrips(REPORT_TRIPS, vehicle))
        val live = liveTrips.map { ConsumptionReport.TripLite(it.id, it.startTime, it.endTime, it.distanceKm, it.fuelUsedL) }
        val ids = live.map { it.id }.toSet()
        val keptTrips = db.keptHistoryDao().recent(REPORT_TRIPS, vehicle).filter { it.id !in ids }
        val kept = keptTrips.map { ConsumptionReport.TripLite(it.id, it.startTime, it.endTime, it.distanceKm, it.fuelUsedL) }
        val comparison = FuelComparison.build(
            list,
            liveTrips.map { FuelComparison.TripUse(it.startTime, it.distanceKm, it.engineS, it.idleS, it.acS, it.fastKm) } +
                keptTrips.map { FuelComparison.TripUse(it.startTime, it.distanceKm, it.engineS, it.idleS, it.acS, it.fastKm) },
            capacity,
        )
        val since = list.maxOfOrNull { it.timestamp }
        val liters = since?.let {
            FuelCalibration.integrateLiters(db.tripDao().fuelSamples(it, now, vehicle)) + db.fuelTallyDao().litersBetween(it, now, vehicle)
        } ?: 0.0
        val r = ConsumptionReport.build(list, live + kept, odometerKm.takeIf { it >= 0 }, liters, capacity, now)
        fun fuelName(f: FuelCalibration.Fuel) = if (f == FuelCalibration.Fuel.ETHANOL) "ethanol" else "gasoline"
        fun stats(s: ConsumptionReport.FuelStats) = JSONObject().put("tanks", s.tanks).put("km", s.km).put("liters", s.liters)
            .put("kmPerL", s.kmPerL.orNull()).put("costPerKm", s.costPerKm.orNull())
            .put("lastPricePerL", s.lastPricePerL.orNull()).put("estimated", s.estimated)
        fun usage(u: ConsumptionReport.Usage) = JSONObject().put("km", u.km).put("trips", u.trips).put("drivingS", u.drivingS)
            .put("litersEst", u.litersEst).put("spent", u.spent)
        JSONObject()
            .put(
                "current",
                r.current?.let { c ->
                    JSONObject().put("since", c.since).put("fuel", fuelName(c.fuel)).put("fuelType", c.fuelType)
                        .put("pricePerL", c.pricePerL.orNull()).put("km", c.km).put("kmSource", c.kmSource)
                        .put("litersEst", c.litersEst).put("kmPerL", c.kmPerL.orNull()).put("costEst", c.costEst.orNull())
                        .put("fullTankKm", c.fullTankKm.orNull()).put("otherKmPerL", c.otherKmPerL.orNull())
                        .put("ratioToOther", c.ratioToOther.orNull()).put("uncoveredKm", c.uncoveredKm)
                } ?: JSONObject.NULL,
            )
            .put("gasoline", stats(r.gasoline))
            .put("ethanol", stats(r.ethanol))
            .put("ratio", r.ratio.orNull())
            .put("ratioEstimated", r.ratioEstimated)
            .put("ethanolMaxPrice", r.ethanolMaxPrice.orNull())
            .put("cheaper", r.cheaper ?: JSONObject.NULL)
            .put("savingPct", r.savingPct.orNull())
            .put("week", usage(r.week))
            .put("month", usage(r.month))
            .put("total", usage(r.total))
            .put("kmPerDay30", r.kmPerDay30.orNull())
            .put("capacityL", capacity)
            .put("comparison", comparisonJson(comparison))
            .put(
                "chart",
                JSONArray().apply {
                    r.chart.forEach { p -> put(JSONObject().put("from", p.from).put("to", p.to).put("kmPerL", p.kmPerL).put("fuel", fuelName(p.fuel))) }
                },
            )
            .toString()
    }

    /**
     * Viagens gravadas antes do banco v10 não têm o ar-condicionado nem os km de estrada: calcula pelas amostras
     * (uma vez por viagem; as sem amostra ficam sem) e guarda. A viagem em andamento fica de fora.
     */
    private suspend fun withUse(db: AppDatabase, trips: List<TripEntity>): List<TripEntity> {
        var budget = BACKFILL_PER_CALL
        return trips.map { t ->
            if (t.endTime == null || (t.acS != null && t.fastKm != null) || budget <= 0) return@map t
            budget--
            val (ac, fast) = FuelComparison.useFromSamples(db.tripDao().useSamples(t.id))
            if (ac == null && fast == null) return@map t
            val acS = t.acS ?: ac
            val fastKm = t.fastKm ?: fast
            db.tripDao().setUse(t.id, acS, fastKm)
            t.copy(acS = acS, fastKm = fastKm)
        }
    }

    private fun comparisonJson(c: FuelComparison.Comparison): JSONObject {
        fun stats(s: FuelComparison.FuelStats) = JSONObject().put("tanks", s.tanks).put("km", s.km).put("liters", s.liters)
            .put("kmPerL", s.kmPerL.orNull()).put("costPerKm", s.costPerKm.orNull()).put("acPct", s.acPct.orNull())
            .put("idlePct", s.idlePct.orNull()).put("avgKmh", s.avgKmh.orNull()).put("lastPricePerL", s.lastPricePerL.orNull())
            .put("estimatedFrom", s.estimatedFrom ?: JSONObject.NULL)
        return JSONObject()
            .put("basis", c.basis ?: JSONObject.NULL)
            .put("fuels", JSONObject().apply { c.fuels.forEach { (k, v) -> put(k, stats(v)) } })
            .put("ethanolRatio", JSONObject().apply { c.ethanolRatio.forEach { (k, v) -> put(k, v) } })
            .put("acNote", c.acNote?.let { JSONObject().put("fuel", it.fuel).put("other", it.other).put("points", it.points) } ?: JSONObject.NULL)
            .put("excludedMix", c.excludedMix)
            .put("excludedUse", c.excludedUse)
            .put(
                "tanks",
                JSONArray().apply {
                    c.tanks.forEach { t ->
                        put(
                            JSONObject().put("from", t.from).put("to", t.to).put("km", t.km).put("liters", t.liters)
                                .put("cost", t.cost.orNull()).put("kmPerL", t.kmPerL).put("type", t.type).put("ethanolPct", t.ethanolPct)
                                .put("use", t.use ?: JSONObject.NULL).put("useSource", t.useSource ?: JSONObject.NULL)
                                .put("coverage", t.coverage).put("idlePct", t.idlePct.orNull()).put("acPct", t.acPct.orNull())
                                .put("fastPct", t.fastPct.orNull()).put("avgKmh", t.avgKmh.orNull()),
                        )
                    }
                },
            )
    }

    /** {items, summary, intervals (com litros estimados pelo app no período), ve} */
    @JavascriptInterface
    fun getFuelUps(requestId: String) = activity.answerAsync(requestId) {
        val db = AppDatabase.get(activity)
        val list = db.fuelUpDao().all(Vehicles.selectedId(activity))
        val s = FuelLog.summary(list)
        val ve = runCatching { activity.currentProfile().profile.fuel?.volumetricEfficiency }.getOrNull()
        // Estimativa do app em cada intervalo: integral do consumo gravado entre os dois abastecimentos, mais o
        // contador das viagens que já foram apagadas (o consumo delas foi guardado antes de apagar), mais os km do
        // hodômetro rodados sem captura com os litros da média gravada
        val vehicle = Vehicles.selectedId(activity)
        val checks = s.intervals.map { iv ->
            val from = iv.from.timestamp
            val to = iv.to.timestamp
            val tally = db.fuelTallyDao().litersBetween(from, to, vehicle)
            val sampled = FuelCalibration.integrateLiters(db.tripDao().fuelSamples(from, to, vehicle))
            val est = FuelCalibration.withUncovered(sampled, iv.distanceKm, db.tripDao().distanceBetweenKm(from, to, vehicle), tally > 0)
            FuelCalibration.Check(from, to, iv.liters, est + tally)
        }
        val profileId = runCatching { activity.currentProfile().id }.getOrDefault(AppSettings.selectedProfileId(activity))
        // Cada intervalo é do combustível que estava no tanque logo depois do abastecimento que o abriu
        val capacity = runCatching { activity.currentProfile().profile.fuel?.tankCapacityL }.getOrNull() ?: 48.0
        val tankPct = FuelLog.tankEthanolAfterEach(list, capacity)
        val fuelOfInterval = s.intervals.map { FuelCalibration.fuelOf(tankPct[it.from.id] ?: 0.0) }
        val corr = AppSettings.fuelCorrection(activity)
        val corrE = AppSettings.fuelCorrectionEthanol(activity)
        fun checksOf(fuel: FuelCalibration.Fuel) = checks.filterIndexed { i, _ -> fuelOfInterval[i] == fuel }
        val cal = FuelCalibration.evaluate(checksOf(FuelCalibration.Fuel.GASOLINE), corr.factor, corr.since)
        // Etanol sem correção própria: os litros estimados usaram a da gasolina
        val effE = corrE ?: corr
        val ethChecks = checksOf(FuelCalibration.Fuel.ETHANOL)
        val calE = if (ethChecks.isNotEmpty() || corrE != null) FuelCalibration.evaluate(ethChecks, effE.factor, effE.since) else null
        // Estimativa combinada (todos os intervalos, peso pelos litros, com a incerteza) sobre os litros brutos
        val comb = FuelCalibration.combine(checksOf(FuelCalibration.Fuel.GASOLINE), corr.factor, corr.since)
        val combE = if (calE != null) FuelCalibration.combine(ethChecks, effE.factor, effE.since) else null
        fun combinedJson(c: FuelCalibration.Combined) = JSONObject().put("factor", c.factor)
            .put("uncertaintyPct", c.uncertaintyPct).put("uncertainty95Pct", c.uncertainty95Pct)
            .put("used", c.used.size).put("ignored", c.ignored.size).put("unknownFactor", c.unknownFactor.size)
            .put("suggested", c.suggestedFactor.orNull())
        JSONObject()
            .put("items", JSONArray().apply { list.asReversed().forEach { put(fuelUpJson(it)) } })
            .put(
                "summary",
                JSONObject().put("count", s.count).put("totalLiters", s.totalLiters).put("totalCost", s.totalCost)
                    .put("avgKmPerL", s.avgKmPerL.orNull()).put("costPerKm", s.costPerKm.orNull())
                    .put("ethanolBreakEven", s.ethanolBreakEven.orNull())
                    .put("costByMonth", JSONObject(s.costByMonth as Map<*, *>)),
            )
            .put(
                "intervals",
                JSONArray().apply {
                    s.intervals.zip(checks).withIndex().reversed().forEach { (i, pair) ->
                        val (iv, check) = pair
                        val est = check.estimatedL
                        put(
                            JSONObject().put("from", iv.from.timestamp).put("to", iv.to.timestamp).put("km", iv.distanceKm)
                                .put("liters", iv.liters).put("kmPerL", iv.kmPerL).put("cost", iv.cost.orNull())
                                .put("costPerKm", iv.costPerKm.orNull()).put("fuelType", iv.fuelType)
                                .put("estimatedLiters", est.takeIf { it > 0.5 }.orNull())
                                .put("tankEthanolPct", tankPct[iv.from.id].orNull())
                                .put("fuelClass", if (fuelOfInterval[i] == FuelCalibration.Fuel.ETHANOL) "ethanol" else "gasoline"),
                        )
                    }
                },
            )
            .put("ve", ve.orNull())
            .put(
                "calibration",
                JSONObject().put("factor", cal.currentFactor).put("since", corr.since)
                    .put("used", cal.used.size).put("ignored", cal.ignored.size).put("missing", cal.missing)
                    .put("deviation", cal.deviation.orNull()).put("suggested", cal.suggestedFactor.orNull())
                    .put("combined", combinedJson(comb)),
            )
            .put(
                "calibrationEthanol",
                calE?.let { c ->
                    JSONObject().put("factor", c.currentFactor).put("since", effE.since).put("own", corrE != null)
                        .put("used", c.used.size).put("ignored", c.ignored.size).put("missing", c.missing)
                        .put("deviation", c.deviation.orNull()).put("suggested", c.suggestedFactor.orNull())
                        .put("combined", combE?.let { combinedJson(it) } ?: JSONObject.NULL)
                } ?: JSONObject.NULL,
            )
            .put(
                "ethanolHint",
                // Só a do último abastecimento: as antigas já não dizem nada sobre o tanque de agora
                AppSettings.ethanolHint(activity)?.takeIf { h -> h.refuelAt == list.maxOfOrNull { it.timestamp } }?.let { h ->
                    JSONObject().put("refuelAt", h.refuelAt).put("shift", h.shiftPct).put("expected", h.expectedPct)
                        .put("informed", h.informedPct).put("estimated", h.estimatedPct).put("samples", h.samples).put("mismatch", h.mismatch)
                } ?: JSONObject.NULL,
            )
            .toString()
    }

    /** Aplica o fator de correção do consumo (Abastecimentos → Calibração); 1 volta ao perfil. */
    @JavascriptInterface
    fun setFuelCorrection(factor: Double): String = try {
        require(factor in FuelCalibration.MIN_FACTOR..FuelCalibration.MAX_FACTOR) { "Fator fora da faixa" }
        val profileId = activity.currentProfile().id
        AppSettings.setFuelCorrection(activity, factor)
        TelemetryHub.requestFuelOverride(TelemetryHub.FuelOverride(fuelCorrection = factor))
        "ok"
    } catch (e: Exception) {
        e.message ?: "erro"
    }

    /** Correção própria do etanol (Abastecimentos → Calibração do etanol); 0 volta a seguir a da gasolina. */
    @JavascriptInterface
    fun setFuelCorrectionEthanol(factor: Double): String = try {
        require(factor == 0.0 || factor in FuelCalibration.MIN_FACTOR..FuelCalibration.MAX_FACTOR) { "Fator fora da faixa" }
        AppSettings.setFuelCorrectionEthanol(activity, factor.takeIf { it > 0 })
        TelemetryHub.requestFuelOverride(TelemetryHub.FuelOverride(fuelCorrectionEthanol = factor))
        "ok"
    } catch (e: Exception) {
        e.message ?: "erro"
    }

    /** Salva um abastecimento (JSON do formulário). Tanque cheio recente → tanque e hodômetro do app atualizados. */
    @JavascriptInterface
    fun addFuelUp(requestId: String, json: String) = activity.answerAsync(requestId) { addFuelUp(json) }

    /** Lê o formulário. @throws IllegalArgumentException sem litros. */
    private fun fuelUpFrom(json: String, id: Long = 0): FuelUpEntity {
        val o = JSONObject(json)
        fun d(k: String) = o.optDouble(k, Double.NaN).takeIf { it.isFinite() }
        val liters = d("liters")?.takeIf { it > 0 } ?: throw IllegalArgumentException("Informe os litros")
        val total = d("totalPrice")
        val ppl = d("pricePerLiter") ?: total?.div(liters)
        val type = o.optString("fuelType", FuelLog.GASOLINE).takeIf { it in FuelLog.FUEL_TYPES } ?: FuelLog.GASOLINE
        return FuelUpEntity(
            id = id,
            vehicleId = Vehicles.selectedId(activity),
            timestamp = o.optLong("timestamp", System.currentTimeMillis()),
            profileId = runCatching { activity.currentProfile().id }.getOrDefault(AppSettings.selectedProfileId(activity)),
            odometerKm = d("odometerKm"), liters = liters, totalPrice = total ?: ppl?.times(liters), pricePerLiter = ppl,
            fuelType = type, ethanolPct = d("ethanolPct"), fullTank = o.optBoolean("fullTank", true),
            station = o.optString("station").ifBlank { null }, notes = o.optString("notes").ifBlank { null },
        )
    }

    /** Corrige um registro (Editar). Nível e etanol do tanque não mudam: o abastecimento não conta duas vezes. */
    @JavascriptInterface
    fun updateFuelUp(requestId: String, id: Long, json: String) = activity.answerAsync(requestId) {
        try {
            val dao = AppDatabase.get(activity).fuelUpDao()
            val vehicleId = Vehicles.selectedId(activity)
            if (dao.get(id, vehicleId) == null) throw IllegalArgumentException("Abastecimento não encontrado neste veículo.")
            dao.update(fuelUpFrom(json, id))
            RemoteSync.syncSoon(activity)
            "ok"
        } catch (e: Exception) {
            e.message ?: "erro"
        }
    }

    private suspend fun addFuelUp(json: String): String = try {
        val f = fuelUpFrom(json)
        AppDatabase.get(activity).fuelUpDao().insert(f)
        RemoteSync.syncSoon(activity)
        if (System.currentTimeMillis() - f.timestamp < MainActivity.RECENT_FUEL_UP_MS) {
            f.odometerKm?.let { activity.applyOdometer(it) }
            // Computador de bordo: "desde o abastecimento" conta a partir daqui, inclusive o resto da viagem em andamento
            activity.markTripPeriod(AppSettings.MARK_FUEL_UP, f.timestamp)
            applyFillUp(f)?.let { "ok|$it" } ?: "ok"
        } else {
            "ok|Registro antigo: nível e etanol do tanque não foram alterados"
        }
    } catch (e: Exception) {
        e.message ?: "erro"
    }

    /** {paired, inSync, sentAt}: estado do envio dos abastecimentos deste veículo ao painel. */
    @JavascriptInterface
    fun getFuelSyncStatus(requestId: String) = activity.answerAsync(requestId) {
        val paired = RemoteSettings.enabled(activity) && RemoteSettings.token(activity) != null
        JSONObject().put("paired", paired)
            .put("inSync", paired && RemoteSync.fuelUpsInSync(activity))
            .put("sentAt", RemoteSettings.fuelSentAt(activity).takeIf { it > 0 } ?: JSONObject.NULL)
            .toString()
    }

    @JavascriptInterface
    fun sendFuelUpsNow(requestId: String) = activity.answerAsync(requestId) {
        when (RemoteSync.sendFuelUpsNow(activity)) {
            null -> "Pareie este veículo em Ajustes → Conexões → Telemetria remota e ligue o envio."
            RemoteSync.FuelSync.OFFLINE -> "Sem conexão com o servidor. A lista sobe no próximo envio."
            RemoteSync.FuelSync.REFUSED -> "O servidor recusou a lista. Confira se o painel está atualizado."
            else -> "ok"
        }
    }

    @JavascriptInterface
    fun deleteFuelUp(requestId: String, id: Long) = activity.answerAsync(requestId) {
        try {
            AppDatabase.get(activity).fuelUpDao().delete(id)
            RemoteSync.syncSoon(activity)
            "ok"
        } catch (e: Exception) {
            "Falha ao apagar: ${e.message}"
        }
    }

    /** CSV com todos os abastecimentos, pelo menu de compartilhar. */
    @JavascriptInterface
    fun exportFuelUps(requestId: String) = activity.answerAsync(requestId) {
        try {
            val list = AppDatabase.get(activity).fuelUpDao().all(Vehicles.selectedId(activity))
            if (list.isEmpty()) throw IllegalStateException("Nenhum abastecimento registrado")
            val dir = java.io.File(activity.cacheDir, "exports").apply { mkdirs() }
            val stamp = java.text.SimpleDateFormat("yyyyMMdd-HHmm", java.util.Locale.US).format(java.util.Date())
            val file = java.io.File(dir, "abastecimentos_$stamp.csv").apply { writeText(FuelLog.toCsv(list)) }
            activity.runOnUiThread { activity.startActivity(TripExportFiles.shareIntent(activity, file, "text/csv")) }
            "ok"
        } catch (e: Exception) {
            e.message ?: "erro"
        }
    }

    /** Importa CSV no formato exportado; ignora linhas já registradas (mesma data e litros). */
    @JavascriptInterface
    fun pickFuelCsv() = activity.runOnUiThread {
        activity.fuelCsvPicker.launch(arrayOf("text/csv", "text/comma-separated-values", "text/plain", "application/csv", "application/vnd.ms-excel", "application/octet-stream"))
    }

    /** [replace]: apaga todos os abastecimentos antes (só depois de o CSV inteiro ser validado). */
    @JavascriptInterface
    fun importFuelUps(requestId: String, csv: String, replace: Boolean) = activity.answerAsync(requestId) { importFuelUps(csv, replace) }

    private suspend fun importFuelUps(csv: String, replace: Boolean): String = try {
        val profileId = runCatching { activity.currentProfile().id }.getOrDefault(AppSettings.selectedProfileId(activity))
        val parsed = FuelLog.fromCsv(csv, profileId)
        if (parsed.isEmpty()) throw IllegalArgumentException("Nenhum abastecimento no CSV")
        val db = AppDatabase.get(activity)
        val dao = db.fuelUpDao()
        val vehicleId = Vehicles.selectedId(activity)
        val (added, removed) = db.withTransaction {
            val removed = if (replace) dao.all(vehicleId).size.also { dao.deleteAll(vehicleId) } else 0
            val fresh = parsed.map { it.copy(vehicleId = vehicleId) }.filter { dao.countSame(it.timestamp, it.liters, vehicleId) == 0 }
            dao.insertAll(fresh)
            fresh.size to removed
        }
        RemoteSync.syncSoon(activity)
        JSONObject().put("ok", true).put("added", added).put("skipped", parsed.size - added).put("removed", removed).toString()
    } catch (e: Exception) {
        JSONObject().put("ok", false).put("error", e.message).toString()
    }

    /** % de etanol anidro na gasolina C de hoje; fora de 0 a 40 (ou NaN) volta ao do perfil. Vale da próxima captura. */
    @JavascriptInterface
    fun setGasolineEthanolPercent(pct: Double) {
        AppSettings.setGasolineEthanolPercent(activity, pct.takeIf { it.isFinite() && it in AppSettings.GASOLINE_ETHANOL_MIN..AppSettings.GASOLINE_ETHANOL_MAX })
    }

    @JavascriptInterface
    fun setEthanolPercent(pct: Double) {
        AppSettings.setEthanolPercent(activity, pct)
        TelemetryHub.requestFuelOverride(TelemetryHub.FuelOverride(ethanolPercent = pct.coerceIn(0.0, 100.0)))
    }

    @JavascriptInterface
    fun setFuelLevel(liters: Double) {
        AppSettings.setFuelLevel(activity, liters)
        AppSettings.markFuelLevelManual(activity)
        TelemetryHub.requestFuelOverride(TelemetryHub.FuelOverride(fuelLevelL = liters.coerceAtLeast(0.0)))
    }

    @JavascriptInterface
    fun markTankFull(): Double {
        val capacity = runCatching { activity.currentProfile().profile.fuel?.tankCapacityL }.getOrNull() ?: return -1.0
        setFuelLevel(capacity)
        return capacity
    }

    private fun fuelUpJson(f: FuelUpEntity) = JSONObject()
        .put("id", f.id).put("timestamp", f.timestamp).put("odometerKm", f.odometerKm.orNull()).put("liters", f.liters)
        .put("totalPrice", f.totalPrice.orNull()).put("pricePerLiter", f.pricePerLiter.orNull()).put("fuelType", f.fuelType)
        .put("ethanolPct", f.ethanolPct.orNull()).put("fullTank", f.fullTank)
        .put("station", f.station ?: JSONObject.NULL).put("notes", f.notes ?: JSONObject.NULL)

    /**
     * Abastecimento feito agora: ajusta o nível estimado e, em carro flex, o % de etanol do tanque
     * (também durante a captura). Retorna o resumo para a tela, ou null sem dados de tanque no perfil.
     */
    private fun applyFillUp(f: FuelUpEntity): String? {
        val fuel = runCatching { activity.currentProfile().profile.fuel }.getOrNull() ?: return null
        val flex = fuel.ethanol != null
        val before = AppSettings.ethanolPercent(activity, fuel.defaultEthanolPct)
        val t = FuelLog.tankAfter(f, fuel.tankCapacityL, activity.currentFuelLevel(), before)
        AppSettings.setFuelLevel(activity, t.levelL)
        AppSettings.markFuelLevelManual(activity)
        if (flex) AppSettings.setEthanolPercent(activity, t.ethanolPct)
        TelemetryHub.requestFuelOverride(TelemetryHub.FuelOverride(fuelLevelL = t.levelL, ethanolPercent = t.ethanolPct.takeIf { flex }))
        return "Tanque: %.1f L".format(Locale("pt", "BR"), t.levelL) +
            (if (flex) " · etanol %.0f%%".format(t.ethanolPct) else "")
    }
}
