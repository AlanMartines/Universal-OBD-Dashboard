package com.universal.obddashboard.bridge

import android.webkit.JavascriptInterface
import com.universal.obddashboard.MainActivity
import com.universal.obddashboard.Vehicles
import com.universal.obddashboard.db.AppDatabase
import com.universal.obddashboard.db.MaintenanceItemEntity
import com.universal.obddashboard.db.MaintenanceRecordEntity
import com.universal.obddashboard.maintenance.Maintenance
import com.universal.obddashboard.maintenance.MaintenanceStore
import com.universal.obddashboard.maintenance.OilLife
import com.universal.obddashboard.maintenance.OilStatus
import com.universal.obddashboard.orNull
import com.universal.obddashboard.remote.RemoteSync
import com.universal.obddashboard.AppSettings
import org.json.JSONArray
import org.json.JSONObject

/**
 * Ponte JavaScript "AndroidMaintenance": lembretes de manutenção do veículo selecionado (aba Manutenção).
 * Tudo responde de forma assíncrona ([MainActivity.answerAsync]); erros de validação voltam como {ok:false, error}.
 */
class MaintenanceBridge(private val activity: MainActivity) {

    private fun db() = AppDatabase.get(activity)
    private fun vehicle() = Vehicles.selectedId(activity)

    private fun JSONObject.optDoubleOrNull(k: String): Double? = if (isNull(k) || !has(k)) null else optDouble(k).takeIf { it.isFinite() }
    private fun JSONObject.optLongOrNull(k: String): Long? = if (isNull(k) || !has(k)) null else optLong(k)
    private fun JSONObject.optTextOrNull(k: String): String? = if (isNull(k) || !has(k)) null else optString(k).trim().take(300).ifEmpty { null }

    /** Plano do perfil do veículo (manual) ou a lista genérica. */
    private fun presets(): List<Maintenance.Preset> = Maintenance.presetsFor(
        runCatching { activity.currentProfile().profile.maintenancePlan }.getOrNull()
            ?.map { Maintenance.Preset(it.name, it.intervalKm, it.intervalMonths, it.notes, it.wear, it.oilViscosity, it.oilApiMin) },
    )

    /** Óleo do formulário, só com valores das listas (viscosidade, base e API); o que não estiver nelas vira null. */
    private data class Oil(val viscosity: String?, val base: String?, val api: String?)

    private fun oilOf(o: JSONObject) = Oil(
        o.optTextOrNull("oilViscosity")?.takeIf { it in OilLife.VISCOSITIES },
        o.optTextOrNull("oilBase")?.takeIf { OilLife.base(it) != null },
        o.optTextOrNull("oilApi")?.takeIf { it in OilLife.API_GRADES },
    )

    /** Óleo pedido pelo manual no item: viscosidades da lista (separadas por vírgula) e a API mínima. */
    private fun itemOil(o: JSONObject): Triple<String?, String?, String?> {
        if (o.optString("wear") != OilLife.WEAR_ENGINE_OIL) return Triple(null, null, null)
        val visc = o.optTextOrNull("itemOilViscosity")?.split(',')?.map { it.trim() }?.filter { it in OilLife.VISCOSITIES }
            ?.takeIf { it.isNotEmpty() }?.joinToString(", ")
        return Triple(OilLife.WEAR_ENGINE_OIL, visc, o.optTextOrNull("itemOilApiMin")?.takeIf { it in OilLife.API_GRADES })
    }

    private fun err(msg: String) = JSONObject().put("ok", false).put("error", msg).toString()
    private val ok = JSONObject().put("ok", true).toString()

    /** {totalKm, items:[{id, name, intervalKm, intervalMonths, notes, status:{...}, records:[...]}], presets:[...]} */
    /**
     * Saúde do carro (pré-diagnóstico): estado de cada subsistema e de cada checagem nas últimas viagens, e a central.
     * Leve (preferências): resposta direta.
     */
    @JavascriptInterface
    fun getHealth(): String {
        val h = AppSettings.health(activity, vehicle())
        val o = JSONObject()
        o.put("subsystems", JSONArray().apply {
            h.subsystems().forEach { sub ->
                put(JSONObject().put("id", sub.id).put("level", sub.level.name).put("checks", JSONArray().apply {
                    sub.checks.forEach { c ->
                        put(JSONObject().put("id", c.id).put("level", c.level.name).put("flagged", c.flaggedRecent).put("recent", c.recent)
                            .put("value", c.last?.value ?: JSONObject.NULL).put("lastFlagged", c.last?.flagged ?: false)
                            .put("at", c.last?.at ?: JSONObject.NULL)
                            .put("median", c.median ?: JSONObject.NULL)
                            .put("drift", c.drift?.let { d -> JSONObject().put("dir", d.dir).put("from", d.from).put("to", d.to) } ?: JSONObject.NULL))
                    }
                }))
            }
        })
        o.put("central", h.central?.let { c ->
            JSONObject().put("at", c.at).put("mil", c.milOn).put("confirmed", JSONArray(c.confirmed)).put("pending", JSONArray(c.pending))
                .put("incomplete", c.incomplete?.let { JSONArray(it) } ?: JSONObject.NULL)
        } ?: JSONObject.NULL)
        // Conferência da bateria do ESP32 com a rede do carro (última viagem): fora, o repouso e a partida são descartados
        o.put("espBatt", h.check(com.universal.obddashboard.telemetry.HealthMonitor.ESP_BATT).last?.let { e ->
            JSONObject().put("diff", e.value).put("off", e.flagged).put("at", e.at)
        } ?: JSONObject.NULL)
        o.put("window", com.universal.obddashboard.telemetry.HealthHistory.REPEAT_WINDOW)
        o.put("repeat", com.universal.obddashboard.telemetry.HealthHistory.REPEAT_MIN)
        return o.toString()
    }

    /** Resumo da saúde do carro em texto, para mandar ao mecânico (WhatsApp, e-mail…). */
    @JavascriptInterface
    fun shareHealth(text: String) = activity.runOnUiThread {
        val send = android.content.Intent(android.content.Intent.ACTION_SEND).setType("text/plain")
            .putExtra(android.content.Intent.EXTRA_SUBJECT, "Saúde do carro")
            .putExtra(android.content.Intent.EXTRA_TEXT, text)
        activity.startActivity(android.content.Intent.createChooser(send, "Enviar resumo"))
    }

    /** Recomeça o pré-diagnóstico deste veículo (por exemplo, depois de um conserto). */
    @JavascriptInterface
    fun clearHealth(): String {
        // Histórico vazio com a hora do recomeço: o painel também deixa de contar as viagens de antes
        AppSettings.setHealth(activity, vehicle(), com.universal.obddashboard.telemetry.HealthHistory.restarted())
        return "ok"
    }

    /** Zera só uma parte do pré-diagnóstico (Elétrica, Arrefecimento…); as outras continuam aprendidas. */
    @JavascriptInterface
    fun clearHealthPart(subsystem: String): String {
        val h = AppSettings.health(activity, vehicle())
        if (!h.clearSubsystem(subsystem)) return "Essa parte não pode ser zerada."
        AppSettings.setHealth(activity, vehicle(), h)
        return "ok"
    }

    @JavascriptInterface
    fun getMaintenance(requestId: String) = activity.answerAsync(requestId) {
        activity.refreshTotalKm()
        val km = activity.totalKm
        val views = MaintenanceStore.overview(db(), vehicle(), km)
        JSONObject()
            .put("totalKm", km.orNull())
            .put("items", JSONArray().apply {
                for (v in views) {
                    val s = v.status
                    put(
                        JSONObject()
                            .put("id", v.item.id)
                            .put("name", v.item.name)
                            .put("kind", v.item.kind)
                            .put("intervalKm", v.item.intervalKm.orNull())
                            .put("intervalMonths", v.item.intervalMonths ?: JSONObject.NULL)
                            .put("notes", v.item.notes ?: JSONObject.NULL)
                            .put("setNextKm", v.item.nextKm.orNull())
                            .put("setNextAt", v.item.nextAt ?: JSONObject.NULL)
                            .put("wear", v.item.wear ?: JSONObject.NULL)
                            .put("oilViscosity", v.item.oilViscosity ?: JSONObject.NULL)
                            .put("oilApiMin", v.item.oilApiMin ?: JSONObject.NULL)
                            .put("oil", v.oil?.let { oilJson(it) } ?: JSONObject.NULL)
                            .put("status", JSONObject()
                                .put("level", s.level.name)
                                .put("nextKm", s.nextKm.orNull())
                                .put("remainingKm", s.remainingKm.orNull())
                                .put("nextAt", s.nextAt ?: JSONObject.NULL)
                                .put("remainingDays", s.remainingDays ?: JSONObject.NULL))
                            .put("records", JSONArray().apply {
                                for (r in v.records) put(
                                    JSONObject().put("id", r.id).put("timestamp", r.timestamp)
                                        .put("odometerKm", r.odometerKm.orNull()).put("cost", r.cost.orNull())
                                        .put("notes", r.notes ?: JSONObject.NULL)
                                        .put("oilViscosity", r.oilViscosity ?: JSONObject.NULL)
                                        .put("oilBase", r.oilBase ?: JSONObject.NULL)
                                        .put("oilApi", r.oilApi ?: JSONObject.NULL),
                                )
                            }),
                    )
                }
            })
            .put("presets", JSONArray().apply {
                for (p in presets()) put(
                    JSONObject().put("name", p.name).put("intervalKm", p.intervalKm.orNull())
                        .put("intervalMonths", p.intervalMonths ?: JSONObject.NULL).put("notes", p.notes ?: JSONObject.NULL)
                        .put("wear", p.wear ?: JSONObject.NULL).put("oilViscosity", p.oilViscosity ?: JSONObject.NULL)
                        .put("oilApiMin", p.oilApiMin ?: JSONObject.NULL),
                )
            })
            .put("oilOptions", JSONObject()
                .put("bases", JSONArray().apply {
                    OilLife.BASES.forEach { put(JSONObject().put("id", it.id).put("label", it.label).put("km", it.km).put("months", it.months)) }
                })
                .put("viscosities", JSONArray(OilLife.VISCOSITIES))
                .put("apiGrades", JSONArray(OilLife.API_GRADES)))
            .put("docPresets", JSONArray().apply {
                for (p in Maintenance.DOC_PRESETS) put(
                    JSONObject().put("name", p.name).put("intervalMonths", p.intervalMonths ?: JSONObject.NULL)
                        .put("notes", p.notes ?: JSONObject.NULL),
                )
            })
            .put("presetsFromProfile", runCatching { activity.currentProfile().profile.maintenancePlan.isNotEmpty() }.getOrDefault(false))
            .toString()
    }

    /**
     * Próxima troca de um formulário: km e data do que o mecânico passou. A data pode já ter passado: o item é
     * cadastrado vencido e o app avisa. Precisa de pelo menos um dos dois. Devolve (km, data) ou a mensagem de erro.
     */
    /** Datas antes de 2000 são erro de digitação, não uma troca vencida. */
    private val MIN_DATE_MS = 946_684_800_000L

    private fun nextDue(o: JSONObject, lastKm: Double?): Pair<Pair<Double?, Long?>?, String?> {
        val km = o.optDoubleOrNull("nextKm")?.takeIf { it > 0 }
        val at = o.optLongOrNull("nextAt")?.takeIf { it > MIN_DATE_MS }
        if (km == null && at == null) return null to "Informe a próxima troca: o km (ou daqui a quantos km) ou uma data."
        if (km != null && km > 3_000_000) return null to "Km da próxima troca grande demais."
        if (km != null && lastKm != null && km <= lastKm) return null to "O km da próxima troca precisa ser maior que o da última vez."
        return (km to at) to null
    }

    /** Intervalo guardado por trás (para sugerir o próximo): diferença entre a última vez e a próxima troca. */
    private fun intervals(lastKm: Double?, lastAt: Long?, nextKm: Double?, nextAt: Long?): Pair<Double?, Int?> {
        val km = if (lastKm != null && nextKm != null) (nextKm - lastKm).takeIf { it > 0 } else null
        val months = if (lastAt != null && nextAt != null) Math.round((nextAt - lastAt) / (DAY_MS * 30.44)).toInt().takeIf { it in 1..240 } else null
        return km to months
    }

    /**
     * Cria ({id} ausente) ou altera um item: {name, notes, nextKm, nextAt} e, num item novo, {lastAt, lastKm, cost?} da
     * última vez (registro). Ao alterar, a última vez continua a dos registros.
     */
    @JavascriptInterface
    fun saveMaintenanceItem(requestId: String, json: String) = activity.answerAsync(requestId) {
        val o = JSONObject(json)
        if (o.optString("kind") == MaintenanceItemEntity.KIND_DOCUMENT) return@answerAsync saveDocument(o)
        val name = o.optTextOrNull("name") ?: return@answerAsync err("Escolha o item ou dê um nome.")
        val notes = o.optTextOrNull("notes")
        val dao = db().maintenanceDao()
        val id = o.optLongOrNull("id")
        if (id != null) {
            val cur = dao.item(id, vehicle())?.takeIf { !it.isDocument } ?: return@answerAsync err("Item não encontrado.")
            val last = dao.records(vehicle()).filter { it.itemId == id }
            val lastKm = last.firstOrNull { it.odometerKm != null }?.odometerKm
            val (due, e) = nextDue(o, lastKm)
            if (due == null) return@answerAsync err(e!!)
            val (ik, im) = intervals(lastKm, last.firstOrNull()?.timestamp, due.first, due.second)
            val (wear, visc, apiMin) = itemOil(o)
            dao.updateItem(cur.copy(name = name, notes = notes, nextKm = due.first, nextAt = due.second,
                intervalKm = ik ?: cur.intervalKm, intervalMonths = im ?: cur.intervalMonths,
                wear = wear, oilViscosity = visc, oilApiMin = apiMin))
        } else {
            val lastAt = o.optLongOrNull("lastAt") ?: System.currentTimeMillis()
            if (lastAt > System.currentTimeMillis() + 60_000) return@answerAsync err("A data da última vez não pode ser no futuro (só a da próxima troca pode).")
            val lastKm = o.optDoubleOrNull("lastKm")?.takeIf { it >= 0 }
            val (due, e) = nextDue(o, lastKm)
            if (due == null) return@answerAsync err(e!!)
            val (ik, im) = intervals(lastKm, lastAt, due.first, due.second)
            val (wear, visc, apiMin) = itemOil(o)
            val newId = dao.insertItem(MaintenanceItemEntity(vehicleId = vehicle(), name = name, intervalKm = ik, intervalMonths = im,
                notes = notes, createdAt = System.currentTimeMillis(), nextKm = due.first, nextAt = due.second,
                wear = wear, oilViscosity = visc, oilApiMin = apiMin))
            val oil = if (wear != null) oilOf(o) else Oil(null, null, null)
            dao.insertRecord(MaintenanceRecordEntity(itemId = newId, vehicleId = vehicle(), timestamp = lastAt, odometerKm = lastKm,
                cost = o.optDoubleOrNull("cost")?.takeIf { it >= 0 }, oilViscosity = oil.viscosity, oilBase = oil.base, oilApi = oil.api))
        }
        RemoteSync.syncSoon(activity)
        ok
    }

    /**
     * Documento do carro: {id?, name, notes, nextAt (vencimento), months? (renova a cada)}. Vence só pela data, sem
     * hodômetro; não cria registro (a primeira renovação anotada vira o histórico).
     */
    private suspend fun saveDocument(o: JSONObject): String {
        val name = o.optTextOrNull("name") ?: return err("Escolha o documento ou dê um nome.")
        val at = o.optLongOrNull("nextAt")?.takeIf { it > MIN_DATE_MS } ?: return err("Informe a data de vencimento.")
        val months = o.optLongOrNull("months")?.toInt()?.takeIf { it in 1..240 }
        val dao = db().maintenanceDao()
        val id = o.optLongOrNull("id")
        if (id != null) {
            val cur = dao.item(id, vehicle())?.takeIf { it.isDocument } ?: return err("Documento não encontrado.")
            dao.updateItem(cur.copy(name = name, notes = o.optTextOrNull("notes"), nextAt = at, intervalMonths = months))
        } else {
            dao.insertItem(MaintenanceItemEntity(vehicleId = vehicle(), name = name, intervalMonths = months, notes = o.optTextOrNull("notes"),
                createdAt = System.currentTimeMillis(), nextAt = at, kind = MaintenanceItemEntity.KIND_DOCUMENT))
        }
        RemoteSync.syncSoon(activity)
        return ok
    }

    /** Documento renovado: {itemId, timestamp, cost?, notes?, nextAt (novo vencimento)}. Vira um registro, sem km. */
    private suspend fun renewDocument(item: MaintenanceItemEntity, o: JSONObject): String {
        val at = o.optLongOrNull("timestamp") ?: System.currentTimeMillis()
        if (at > System.currentTimeMillis() + 60_000) return err("A data da renovação não pode ser no futuro (só a do novo vencimento pode).")
        val next = o.optLongOrNull("nextAt")?.takeIf { it > MIN_DATE_MS } ?: return err("Informe o novo vencimento.")
        if (next <= at) return err("O novo vencimento precisa ser depois da renovação.")
        val dao = db().maintenanceDao()
        dao.insertRecord(MaintenanceRecordEntity(itemId = item.id, vehicleId = vehicle(), timestamp = at,
            cost = o.optDoubleOrNull("cost")?.takeIf { it >= 0 }, notes = o.optTextOrNull("notes")))
        dao.updateItem(item.copy(nextAt = next))
        RemoteSync.syncSoon(activity)
        return ok
    }

    @JavascriptInterface
    fun deleteMaintenanceItem(requestId: String, id: Long) = activity.answerAsync(requestId) {
        val dao = db().maintenanceDao()
        dao.deleteRecordsOf(id, vehicle())
        dao.deleteItem(id, vehicle())
        RemoteSync.syncSoon(activity)
        ok
    }

    /**
     * Registra uma vez feita: {itemId, timestamp, odometerKm?, cost?, notes?, nextKm?, nextAt?}. A próxima troca
     * que o mecânico passou vira a do item; o intervalo por trás é atualizado para sugerir a seguinte.
     */
    @JavascriptInterface
    fun addMaintenanceRecord(requestId: String, json: String) = activity.answerAsync(requestId) {
        val o = JSONObject(json)
        val itemId = o.optLongOrNull("itemId") ?: return@answerAsync err("Item não informado.")
        val dao = db().maintenanceDao()
        val item = dao.item(itemId, vehicle()) ?: return@answerAsync err("Item não encontrado.")
        if (item.isDocument) return@answerAsync renewDocument(item, o)
        val at = o.optLongOrNull("timestamp") ?: System.currentTimeMillis()
        if (at > System.currentTimeMillis() + 60_000) return@answerAsync err("A data do serviço não pode ser no futuro (só a da próxima troca pode).")
        val km = o.optDoubleOrNull("odometerKm")?.takeIf { it >= 0 }
        val (due, e) = nextDue(o, km)
        if (due == null) return@answerAsync err(e!!)
        val cost = o.optDoubleOrNull("cost")?.takeIf { it >= 0 }
        val oil = if (item.isEngineOil) oilOf(o) else Oil(null, null, null)
        dao.insertRecord(MaintenanceRecordEntity(itemId = itemId, vehicleId = vehicle(), timestamp = at, odometerKm = km, cost = cost,
            notes = o.optTextOrNull("notes"), oilViscosity = oil.viscosity, oilBase = oil.base, oilApi = oil.api))
        val (ik, im) = intervals(km, at, due.first, due.second)
        dao.updateItem(item.copy(nextKm = due.first, nextAt = due.second, intervalKm = ik ?: item.intervalKm, intervalMonths = im ?: item.intervalMonths))
        RemoteSync.syncSoon(activity)
        ok
    }

    @JavascriptInterface
    fun deleteMaintenanceRecord(requestId: String, id: Long) = activity.answerAsync(requestId) {
        db().maintenanceDao().deleteRecord(id, vehicle())
        RemoteSync.syncSoon(activity)
        ok
    }

    /** Vida do óleo para a tela: null nos números quando não há viagens com o motor desde a troca. */
    private fun oilJson(o: OilStatus): JSONObject {
        val l = o.life
        return JSONObject()
            .put("lifePct", l?.lifePct.orNull()).put("usedKm", l?.usedKm.orNull()).put("realKm", l?.realKm.orNull())
            .put("factor", l?.factor.orNull())
            .put("intervalKm", o.intervalKm.orNull()).put("intervalMonths", o.intervalMonths ?: JSONObject.NULL)
            .put("base", o.base ?: JSONObject.NULL).put("viscosity", o.viscosity ?: JSONObject.NULL).put("api", o.api ?: JSONObject.NULL)
            .put("specOk", o.specOk)
    }

    private companion object {
        const val DAY_MS = 24 * 60 * 60 * 1000L
    }
}
