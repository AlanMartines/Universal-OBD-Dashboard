package com.universal.obddashboard.obd

import java.util.UUID

/**
 * Escolhe, entre os serviços GATT de um adaptador OBD BLE, o par de características que faz de porta serial: uma que
 * notifica o que o ELM327 responde e outra onde o app escreve os comandos. Sem Android: os serviços chegam como
 * [Service], para testar sem aparelho.
 *
 * Primeiro os serviços seriais conhecidos (na ordem de [KNOWN]); se nenhum aparecer, o primeiro serviço que não seja
 * padrão do Bluetooth e tenha uma característica que notifica e outra que aceita escrita. Assim, um adaptador com
 * serviço próprio também funciona; o par usado vai para a gravação de diagnóstico.
 */
object BleUartPicker {
    /** Propriedades de característica, os mesmos valores do Android (BluetoothGattCharacteristic.PROPERTY_*). */
    const val PROP_WRITE_NO_RESPONSE = 0x04
    const val PROP_WRITE = 0x08
    const val PROP_NOTIFY = 0x10
    const val PROP_INDICATE = 0x20

    data class Characteristic(val uuid: UUID, val properties: Int) {
        val canNotify get() = properties and (PROP_NOTIFY or PROP_INDICATE) != 0
        val canWrite get() = properties and (PROP_WRITE or PROP_WRITE_NO_RESPONSE) != 0
    }

    data class Service(val uuid: UUID, val characteristics: List<Characteristic>)

    /** O par escolhido. [label] vai para a gravação de diagnóstico ("FFF0", "vLinker", "genérico"...). */
    data class Pick(val service: UUID, val notify: Characteristic, val write: Characteristic, val label: String) {
        /** Sem resposta quando a característica aceita: mais rápido e é o que os adaptadores BLE esperam. */
        val writeWithoutResponse get() = write.properties and PROP_WRITE_NO_RESPONSE != 0
    }

    private data class Known(val label: String, val service: UUID, val notify: UUID, val write: UUID)

    private fun short(hex: String): UUID = UUID.fromString("0000$hex-0000-1000-8000-00805f9b34fb")

    /** Serviços seriais dos adaptadores OBD BLE mais comuns. */
    private val KNOWN = listOf(
        // vLinker (Vgate)
        Known("vLinker", UUID.fromString("e7810a71-73ae-499d-8c15-faa9aef0c3f2"),
            UUID.fromString("bef8d6c9-9c21-4c9e-b632-bd58c1009f9f"), UUID.fromString("bef8d6c9-9c21-4c9e-b632-bd58c1009f9f")),
        // a maioria dos adaptadores ELM327 BLE baratos (os vendidos como "para iOS")
        Known("FFF0", short("fff0"), short("fff1"), short("fff2")),
        // módulos HM-10 e parecidos: a mesma característica lê e escreve
        Known("FFE0", short("ffe0"), short("ffe1"), short("ffe1")),
        // Microchip (ISSC) "transparent UART"
        Known("Microchip", UUID.fromString("49535343-fe7d-4ae5-8fa9-9fafd205e455"),
            UUID.fromString("49535343-1e4d-4bd9-ba61-23c647249616"), UUID.fromString("49535343-8841-43f4-a8d4-ecbe34729bb3")),
        // Nordic UART (NUS): 0002 o app escreve, 0003 o adaptador notifica
        Known("Nordic UART", UUID.fromString("6e400001-b5a3-f393-e0a9-e50e24dcca9e"),
            UUID.fromString("6e400003-b5a3-f393-e0a9-e50e24dcca9e"), UUID.fromString("6e400002-b5a3-f393-e0a9-e50e24dcca9e")),
    )

    /** Serviços padrão do Bluetooth (acesso genérico, GATT, informações do aparelho, bateria): nunca são a serial. */
    private val STANDARD = setOf(short("1800"), short("1801"), short("180a"), short("180f"))

    fun pick(services: List<Service>): Pick? {
        for (k in KNOWN) {
            val s = services.firstOrNull { it.uuid == k.service } ?: continue
            val n = s.characteristics.firstOrNull { it.uuid == k.notify && it.canNotify }
            val w = s.characteristics.firstOrNull { it.uuid == k.write && it.canWrite }
            if (n != null && w != null) return Pick(s.uuid, n, w, k.label)
        }
        for (s in services) {
            if (s.uuid in STANDARD) continue
            val n = s.characteristics.firstOrNull { it.canNotify } ?: continue
            // de preferência outra característica para escrever; se só houver uma que faz as duas coisas, ela mesma
            val w = s.characteristics.firstOrNull { it.canWrite && it.uuid != n.uuid }
                ?: s.characteristics.firstOrNull { it.canWrite } ?: continue
            return Pick(s.uuid, n, w, "genérico")
        }
        return null
    }

    /** Endereço gravado para um adaptador BLE: "ble:AA:BB:CC:DD:EE:FF" (o clássico fica só com o nome ou o MAC). */
    const val PREFIX = "ble:"
    private val MAC = Regex("^[0-9A-Fa-f]{2}(:[0-9A-Fa-f]{2}){5}$")

    /** O MAC de uma entrada "ble:<MAC>", em maiúsculas; null se a entrada não for de adaptador BLE. */
    fun address(entry: String): String? {
        val e = entry.trim()
        if (!e.startsWith(PREFIX, ignoreCase = true)) return null
        return e.substring(PREFIX.length).trim().takeIf { MAC.matches(it) }?.uppercase()
    }
}
