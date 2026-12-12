package com.universal.obddashboard.bridge

import android.webkit.JavascriptInterface
import com.universal.obddashboard.AppSettings
import com.universal.obddashboard.MainActivity
import com.universal.obddashboard.can.ota.FirmwarePackage
import com.universal.obddashboard.can.ota.FirmwareUpdate
import com.universal.obddashboard.can.ota.OtaOffer
import com.universal.obddashboard.service.ObdForegroundService
import org.json.JSONObject

/**
 * Ponte JavaScript "AndroidFirmware": atualização do firmware do ESP32 da escuta CAN pelo Bluetooth (Ajustes →
 * Conexões → Escuta CAN). O firmware vai dentro do APK; a gravação é uma sessão avulsa ([FirmwareUpdate]).
 */
class FirmwareBridge(private val activity: MainActivity) {

    /**
     * {noApp, noEsp32, aceitaOta, conhecido, podeAtualizar, oferecer, invalida, voltouPara, voltou, emAndamento,
     * configurado, capturando, problema}. Versões em texto ou null.
     */
    @JavascriptInterface
    fun getFirmwareStatus(): String {
        val loaded = FirmwarePackage.fromAssets(activity)
        val mem = AppSettings.esp32Firmware(activity)
        val offer = OtaOffer.of(loaded.pkg?.version, mem)
        val configured = AppSettings.canAdapterNames(activity).isNotEmpty()
        val busy = FirmwareUpdate.isActive
        fun s(v: String?): Any = v ?: JSONObject.NULL
        return JSONObject()
            .put("noApp", s(offer.appVersion)).put("noEsp32", s(offer.espVersion))
            .put("aceitaOta", offer.acceptsOta).put("conhecido", mem.ota != null)
            .put("podeAtualizar", configured && offer.canUpdate && !busy)
            .put("oferecer", configured && offer.offer && !busy)
            .put("invalida", s(offer.invalid)).put("voltouPara", s(offer.rolledBackTo)).put("voltou", offer.rolledBack)
            .put("emAndamento", busy).put("configurado", configured)
            .put("capturando", ObdForegroundService.isRunning)
            .put("problema", s(loaded.problem))
            .toString()
    }

    /** Progresso da gravação para a tela: {fase, pct, enviados, total, mensagem, ativo, ok, em}. */
    @JavascriptInterface
    fun getFirmwareProgress(): String = FirmwareUpdate.progress.let { p ->
        JSONObject().put("fase", p.phase).put("pct", p.pct ?: JSONObject.NULL).put("enviados", p.sent).put("total", p.total)
            .put("mensagem", p.message).put("ativo", p.active).put("ok", p.ok ?: JSONObject.NULL).put("em", p.at)
            .toString()
    }

    /**
     * Começa a gravação e responde no fim (window.onBridgeResult): {ok, mensagem}. [stopCapture]: a pessoa confirmou
     * que a captura em andamento pode ser encerrada.
     */
    @JavascriptInterface
    fun startFirmwareUpdate(requestId: String, stopCapture: Boolean) = activity.answerAsync(requestId) {
        val r = FirmwareUpdate.run(activity, stopCapture)
        JSONObject().put("ok", r.ok).put("mensagem", r.message).toString()
    }
}
