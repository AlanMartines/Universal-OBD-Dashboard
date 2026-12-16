package com.universal.obddashboard.service

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.PowerManager
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.universal.obddashboard.AppSettings
import com.universal.obddashboard.obd.BluetoothSerialManager
import com.universal.obddashboard.obd.CompanionLink
import com.universal.obddashboard.obd.ObdAdapters
import org.json.JSONArray
import org.json.JSONObject

/**
 * "Pronto para viajar": o que fez a captura falhar ou degradar nas viagens (permissões, GPS em segundo plano,
 * economia de bateria, vínculo com o Android). A mesma lista aparece em Ajustes e vai ao painel no status do
 * aparelho (só id e ok; os textos do painel são os mesmos daqui).
 */
object TravelReadiness {

    data class Item(val id: String, val label: String, val ok: Boolean, val hint: String)

    /** Itens que não contam como pendência (o resto da lista funciona sem eles). */
    val OPTIONAL = setOf("companion", "trigger")

    fun items(c: Context, profileAdapterNames: List<String>): List<Item> {
        fun granted(p: String) = ContextCompat.checkSelfPermission(c, p) == PackageManager.PERMISSION_GRANTED
        val pm = c.getSystemService(PowerManager::class.java)
        val names = AppSettings.adapterNames(c, profileAdapterNames)
        val bluetooth = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || granted(Manifest.permission.BLUETOOTH_CONNECT)
        // BLE ("ble:<MAC>", achado pela busca): não precisa de pareamento
        val adapterFound = ObdAdapters.bleAddress(names) != null || (bluetooth && BluetoothSerialManager(c).findBondedDevice(names) != null)
        val list = mutableListOf(
            Item("bluetooth", "Permissão de Bluetooth", bluetooth, "Necessária para falar com o adaptador OBD."),
            Item("adapter", "Adaptador OBD pareado e escolhido", adapterFound, "Pareie o adaptador no Android (ou, se for BLE, procure-o em Conexões) e escolha-o em Bluetooth, abaixo."),
            Item("notifications", "Notificações", notificationsEnabled(c), "Mostram que a captura está rodando e os alertas do motor."),
            Item("location", "Localização (GPS)", granted(Manifest.permission.ACCESS_FINE_LOCATION), "Trajeto, distância e velocidade pelo GPS."),
            Item(
                "bgLocation", "Localização \"o tempo todo\"",
                Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION),
                "Mantém o GPS quando a captura começa sozinha.",
            ),
            Item(
                "battery", "Sem restrição de bateria", pm.isIgnoringBatteryOptimizations(c.packageName),
                "Evita que o sistema corte a captura com a tela desligada. Na Xiaomi: Economia de bateria → Sem restrições e Início automático.",
            ),
        )
        if (CompanionLink.supported(c)) {
            list += Item(
                "companion", "Vínculo com o Android", CompanionLink.hasAny(c),
                "Opcional: deixa a captura começar sozinha em segundo plano quando o carro conecta. Vincule o adaptador ou a multimídia em Conexões.",
            )
        }
        list += Item("trigger", "Início automático pelo carro", AppSettings.extraTriggerDevices(c).isNotEmpty(), "Opcional: marque a multimídia do carro como gatilho em Bluetooth, abaixo.")
        return list
    }

    fun notificationsEnabled(c: Context): Boolean {
        val nm = NotificationManagerCompat.from(c)
        val channel = nm.getNotificationChannelCompat(ObdForegroundService.CHANNEL_STATUS)
        return nm.areNotificationsEnabled() && (channel == null || channel.importance != NotificationManagerCompat.IMPORTANCE_NONE)
    }

    /** Para a tela: {id, label, ok, hint}. */
    fun toJson(items: List<Item>): JSONArray = JSONArray().apply {
        items.forEach { put(JSONObject().put("id", it.id).put("label", it.label).put("ok", it.ok).put("hint", it.hint)) }
    }

    /** Para o painel: só {id, ok}. */
    fun toStatus(items: List<Item>): JSONArray = JSONArray().apply {
        items.forEach { put(JSONObject().put("id", it.id).put("ok", it.ok)) }
    }
}
