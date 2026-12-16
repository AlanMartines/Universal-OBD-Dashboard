package com.universal.obddashboard.obd

import android.bluetooth.BluetoothDevice
import android.companion.AssociationInfo
import android.companion.AssociationRequest
import android.companion.BluetoothDeviceFilter
import android.companion.CompanionDeviceManager
import android.content.Context
import android.content.Intent
import android.content.IntentSender
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import androidx.core.content.IntentCompat
import java.util.concurrent.Executor

/**
 * Vínculo com o Android (CompanionDeviceManager): o usuário confirma uma vez, numa janela do sistema, que o app
 * cuida de um aparelho Bluetooth já pareado (o adaptador OBD, a escuta CAN ou a multimídia do carro). Com um
 * vínculo, o Android deixa o app iniciar a captura em segundo plano quando o carro conecta (sem o "Toque para
 * iniciar") e o tira da economia de bateria. Não troca a conexão: o app continua abrindo o Bluetooth como antes.
 */
object CompanionLink {

    private const val TAG = "CompanionLink"

    /** Endereço no formato do Android (maiúsculas, com dois-pontos), ou null se não for um MAC. */
    fun normalize(address: String?): String? {
        val a = address?.trim()?.uppercase() ?: return null
        return a.takeIf { MAC.matches(it) }
    }

    /**
     * Quais aparelhos escolhidos nos ajustes podem ser vinculados: os endereços (MAC) do adaptador, da escuta e dos
     * gatilhos, sem repetir. Nomes ("OBDII") ficam de fora: o vínculo é por endereço; "ble:<MAC>" vale pelo MAC.
     */
    fun candidates(vararg lists: List<String>): List<String> =
        lists.asSequence().flatten()
            .map { BleUartPicker.address(it) ?: it }
            .mapNotNull(::normalize)
            .distinct()
            .toList()

    fun supported(context: Context): Boolean =
        context.packageManager.hasSystemFeature(PackageManager.FEATURE_COMPANION_DEVICE_SETUP)

    private fun manager(context: Context): CompanionDeviceManager? =
        if (supported(context)) context.getSystemService(CompanionDeviceManager::class.java) else null

    /** Endereços vinculados a este app. */
    fun linked(context: Context): List<String> {
        val cdm = manager(context) ?: return emptyList()
        return try {
            if (Build.VERSION.SDK_INT >= 33) {
                cdm.myAssociations.mapNotNull { normalize(it.deviceMacAddress?.toString()) }
            } else {
                @Suppress("DEPRECATION")
                cdm.associations.mapNotNull(::normalize)
            }
        } catch (e: RuntimeException) {
            Log.w(TAG, "Vínculos ilegíveis: ${e.message}")
            emptyList()
        }
    }

    fun hasAny(context: Context): Boolean = linked(context).isNotEmpty()

    /** Desfaz o vínculo do endereço (o pareamento Bluetooth continua). */
    fun unlink(context: Context, address: String): Boolean {
        val cdm = manager(context) ?: return false
        val mac = normalize(address) ?: return false
        return try {
            if (Build.VERSION.SDK_INT >= 33) {
                val ids = cdm.myAssociations.filter { normalize(it.deviceMacAddress?.toString()) == mac }.map { it.id }
                ids.forEach(cdm::disassociate)
                ids.isNotEmpty()
            } else {
                @Suppress("DEPRECATION")
                cdm.disassociate(mac)
                true
            }
        } catch (e: RuntimeException) {
            Log.w(TAG, "Não desvinculou: ${e.message}")
            false
        }
    }

    /**
     * Pede o vínculo de um aparelho já pareado: o Android procura só esse endereço (entre os pareados também) e
     * mostra a confirmação. [launch] abre a janela do sistema; a resposta chega por [fromResult].
     */
    fun request(context: Context, address: String, executor: Executor, launch: (IntentSender) -> Unit, failed: (String) -> Unit) {
        val cdm = manager(context) ?: return failed("Este Android não oferece o vínculo de aparelhos.")
        val mac = normalize(address) ?: return failed("Escolha um aparelho da lista de pareados (o vínculo é pelo endereço).")
        val request = AssociationRequest.Builder()
            .addDeviceFilter(BluetoothDeviceFilter.Builder().setAddress(mac).build())
            .setSingleDevice(true)
            .build()
        try {
            if (Build.VERSION.SDK_INT >= 33) {
                cdm.associate(request, executor, object : CompanionDeviceManager.Callback() {
                    override fun onAssociationPending(intentSender: IntentSender) = launch(intentSender)
                    override fun onAssociationCreated(associationInfo: AssociationInfo) = Unit // a resposta da janela confirma
                    override fun onFailure(error: CharSequence?) = failed(failureText(error))
                })
            } else {
                @Suppress("DEPRECATION")
                cdm.associate(request, object : CompanionDeviceManager.Callback() {
                    @Deprecated("Android 12L ou mais antigo")
                    override fun onDeviceFound(chooserLauncher: IntentSender) = launch(chooserLauncher)
                    override fun onFailure(error: CharSequence?) = failed(failureText(error))
                }, null)
            }
        } catch (e: RuntimeException) {
            failed(failureText(e.message))
        }
    }

    /** Endereço vinculado que voltou da janela do sistema, ou null (cancelado). */
    fun fromResult(data: Intent?): String? {
        data ?: return null
        if (Build.VERSION.SDK_INT >= 33) {
            IntentCompat.getParcelableExtra(data, CompanionDeviceManager.EXTRA_ASSOCIATION, AssociationInfo::class.java)
                ?.deviceMacAddress?.toString()?.let { return normalize(it) }
        }
        @Suppress("DEPRECATION")
        val device = IntentCompat.getParcelableExtra(data, CompanionDeviceManager.EXTRA_DEVICE, BluetoothDevice::class.java)
        return normalize(device?.address)
    }

    private fun failureText(error: CharSequence?): String =
        if (error.isNullOrBlank()) "O Android não achou o aparelho. Ligue-o (a chave do carro) e tente de novo."
        else "O Android não vinculou: $error. Ligue o aparelho e tente de novo."

    private val MAC = Regex("^[0-9A-F]{2}(:[0-9A-F]{2}){5}$")
}
