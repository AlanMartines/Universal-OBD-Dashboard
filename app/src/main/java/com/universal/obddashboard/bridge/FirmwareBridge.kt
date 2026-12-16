package com.universal.obddashboard.bridge

import android.webkit.JavascriptInterface
import com.universal.obddashboard.AppSettings
import com.universal.obddashboard.MainActivity
import com.universal.obddashboard.Vehicles
import com.universal.obddashboard.can.CanListenLink
import com.universal.obddashboard.can.EscutaSenha
import com.universal.obddashboard.can.ota.FirmwarePackage
import com.universal.obddashboard.can.ota.FirmwareUpdate
import com.universal.obddashboard.can.ota.OtaOffer
import com.universal.obddashboard.service.ObdForegroundService
import org.json.JSONObject

/**
 * Ponte JavaScript "AndroidFirmware": atualização do firmware do ESP32 da escuta CAN pelo Bluetooth (Ajustes →
 * Conexões → Escuta CAN). O firmware vai dentro do APK; a gravação é uma sessão avulsa ([FirmwareUpdate]).
 * Também a senha do Bluetooth da escuta (firmware 2.7, [EscutaSenha]): a tela nunca recebe a senha guardada.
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
     * Começa a gravação e responde no fim (window.onBridgeResult): {ok, mensagem, mesmaVersao}. [stopCapture]: a pessoa
     * confirmou que a captura em andamento pode ser encerrada. [overwrite]: confirmou gravar de novo a mesma versão;
     * sem isso, com o ESP32 já nela, nada é enviado e vem `mesmaVersao` (a versão) para a tela perguntar.
     */
    @JavascriptInterface
    fun startFirmwareUpdate(requestId: String, stopCapture: Boolean, overwrite: Boolean) = activity.answerAsync(requestId) {
        val r = FirmwareUpdate.run(activity, stopCapture, overwrite)
        JSONObject().put("ok", r.ok).put("mensagem", r.message).put("mesmaVersao", r.sameVersion ?: JSONObject.NULL).toString()
    }

    /**
     * Senha do Bluetooth da escuta do veículo selecionado, para o cartão (sem a senha):
     * {estado ("pedida", "aceita", "recusada", "espera" ou null), esperaS, padrao (true, false ou null = o ESP32 ainda
     * não disse), pedeSenha, conectada, podeTrocar, appPadrao (o app ainda usa a de fábrica), configurado}.
     */
    @JavascriptInterface
    fun getEscutaSenha(): String {
        val vid = Vehicles.selectedId(activity)
        val visto = CanListenLink.ultimaSenha?.takeIf { it.vehicleId == vid }
        val padrao = AppSettings.esp32SenhaPadraoVista(activity, vid)
        val ativa = CanListenLink.ativa?.takeIf { it.vehicleId == vid }
        val esperaS = visto?.esperaAte?.let { ((it - System.currentTimeMillis()) / 1000).coerceAtLeast(0) }
        fun s(v: Any?): Any = v ?: JSONObject.NULL
        return JSONObject()
            .put("estado", s(visto?.estado)).put("esperaS", s(esperaS)).put("padrao", s(padrao))
            .put("pedeSenha", visto != null || padrao != null)
            .put("conectada", ativa != null).put("podeTrocar", ativa?.podeTrocarSenha() == true)
            .put("appPadrao", AppSettings.esp32Senha(activity, vid) == EscutaSenha.PADRAO)
            .put("configurado", AppSettings.canAdapterNames(activity).isNotEmpty())
            .toString()
    }

    /** "Senha que o app usa": grava sem testar (a próxima conexão usa). {ok, mensagem}. */
    @JavascriptInterface
    fun setEscutaSenhaApp(senha: String): String {
        EscutaSenha.problema(senha)?.let { return JSONObject().put("ok", false).put("mensagem", it).toString() }
        val vid = Vehicles.selectedId(activity)
        AppSettings.setEsp32Senha(activity, vid, senha)
        CanListenLink.esquecerRecusa(vid)
        return JSONObject().put("ok", true).put("mensagem", "Senha salva. O app usa esta senha na próxima conexão com a escuta.").toString()
    }

    /**
     * Velocidade da escuta do veículo selecionado, para o cartão: {kbps (ou null), modo ("auto", "fixa", "procurando" ou
     * null), perfilKbps (a do perfil do carro, ou null), conectada, podeMudar, firmware}.
     */
    @JavascriptInterface
    fun getEscutaVelocidade(): String {
        val vid = Vehicles.selectedId(activity)
        val ativa = CanListenLink.ativa?.takeIf { it.vehicleId == vid }
        val i = ativa?.info
        val perfil = runCatching { activity.currentProfile().profile.canListen?.bitrateKbps }.getOrNull()
        fun s(v: Any?): Any = v ?: JSONObject.NULL
        return JSONObject()
            .put("kbps", s(i?.bitrateKbps)).put("modo", s(i?.bitrateMode)).put("perfilKbps", s(perfil))
            .put("conectada", ativa != null).put("podeMudar", ativa?.podeMudarVelocidade() == true)
            .put("firmware", s(i?.firmware))
            .toString()
    }

    /** Fixa a velocidade da escuta ("50", "33.3"...) ou volta à automática ("auto"); responde no fim: {ok, mensagem}. */
    @JavascriptInterface
    fun mudarEscutaVelocidade(requestId: String, valor: String) = activity.answerAsync(requestId) {
        val link = CanListenLink.ativa?.takeIf { it.vehicleId == Vehicles.selectedId(activity) }
        val (ok, mensagem) = link?.mudarVelocidade(valor)
            ?: (false to "Para mudar, a escuta precisa estar conectada com a senha aceita.")
        JSONObject().put("ok", ok).put("mensagem", mensagem).toString()
    }

    /** Troca a senha no ESP32 pela conexão da escuta em andamento e responde no fim (window.onBridgeResult): {ok, mensagem}. */
    @JavascriptInterface
    fun trocarEscutaSenha(requestId: String, nova: String, repetida: String) = activity.answerAsync(requestId) {
        val problema = EscutaSenha.problemaTroca(nova, repetida)
        val link = CanListenLink.ativa?.takeIf { it.vehicleId == Vehicles.selectedId(activity) }
        val (ok, mensagem) = when {
            problema != null -> false to problema
            link == null -> false to "Para trocar, a escuta precisa estar conectada com a senha aceita."
            else -> link.trocarSenha(nova)
        }
        JSONObject().put("ok", ok).put("mensagem", mensagem).toString()
    }
}
