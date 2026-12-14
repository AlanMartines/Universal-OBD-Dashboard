package com.universal.obddashboard.obd

import android.bluetooth.BluetoothDevice

/**
 * Qual adaptador OBD abrir, pela lista salva em Ajustes → Conexões (ou a do perfil): uma entrada "ble:<MAC>" é um
 * adaptador BLE ([BleSerialManager]), achado pela busca e sem pareamento; as outras são nomes ou MACs de um adaptador
 * clássico pareado no Android ([BluetoothSerialManager]).
 */
object ObdAdapters {
    sealed interface Choice {
        data class Ble(val address: String) : Choice
        data class Classic(val device: BluetoothDevice) : Choice
        data object NotPaired : Choice
    }

    fun choose(classic: BluetoothSerialManager, names: List<String>): Choice {
        bleAddress(names)?.let { return Choice.Ble(it) }
        return classic.findBondedDevice(names)?.let { Choice.Classic(it) } ?: Choice.NotPaired
    }

    fun bleAddress(names: List<String>): String? = names.firstNotNullOfOrNull { BleUartPicker.address(it) }

    /** Nome para a tela: "adaptador BLE AA:BB:..." ou o nome/MAC salvo. */
    fun displayName(names: List<String>): String =
        bleAddress(names)?.let { "adaptador BLE $it" } ?: names.firstOrNull() ?: "adaptador"
}
