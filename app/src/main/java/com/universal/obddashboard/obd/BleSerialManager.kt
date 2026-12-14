package com.universal.obddashboard.obd

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import java.io.IOException
import java.util.UUID

/**
 * Transporte para adaptadores ELM327 de Bluetooth de baixo consumo (BLE): a "porta serial" é um par de
 * características GATT ([BleUartPicker]). O app escreve o comando numa e o adaptador responde por notificações na outra;
 * a conversa em si (um comando por vez, até o '>', a trava do [ObdReadOnly]) é a do [ElmStreamSession].
 *
 * Diferente do clássico, o adaptador BLE não precisa estar pareado no Android: conecta pelo MAC achado na busca
 * (Ajustes → Conexões → Procurar adaptador BLE). Cada passo do GATT espera o anterior terminar (o Android não enfileira).
 */
class BleSerialManager(private val context: Context) : ObdLink {

    private val session = ElmStreamSession(::writeBytes)
    private val gattMutex = Mutex()

    @Volatile private var gatt: BluetoothGatt? = null
    @Volatile private var writeChar: BluetoothGattCharacteristic? = null
    @Volatile private var notifyUuid: UUID? = null
    @Volatile private var writeType = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
    @Volatile private var payload = DEFAULT_PAYLOAD
    @Volatile private var connected: CompletableDeferred<Unit>? = null
    /** Passo do GATT em andamento (descoberta, MTU, descritor ou escrita): termina com o status do Android. */
    @Volatile private var op: CompletableDeferred<Int>? = null
    @Volatile private var ready = false
    @Volatile private var closing = false

    /** Serviço serial usado na última conexão ("FFF0", "vLinker", "genérico"...), para a gravação de diagnóstico. */
    @Volatile var serviceLabel: String? = null
        private set

    /** Bytes por escrita nesta conexão (MTU − 3). */
    val payloadBytes: Int get() = payload

    private val adapter get() = context.getSystemService(BluetoothManager::class.java)?.adapter

    fun hasConnectPermission(): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED

    override fun isConnected(): Boolean = ready

    /**
     * Conecta ao adaptador BLE de MAC [address] e prepara a porta serial. @throws IOException se não der (fora de
     * alcance, sem serviço serial, Bluetooth desligado).
     */
    @SuppressLint("MissingPermission")
    suspend fun connect(address: String) = withContext(Dispatchers.IO) {
        close()
        closing = false
        if (!hasConnectPermission()) throw IOException("Sem permissão de Bluetooth")
        val bt = adapter ?: throw IOException("Este celular não tem Bluetooth")
        if (!bt.isEnabled) throw IOException("Bluetooth do celular desligado")
        val device = try {
            bt.getRemoteDevice(address)
        } catch (e: IllegalArgumentException) {
            throw IOException("Endereço BLE inválido: $address")
        }
        val up = CompletableDeferred<Unit>()
        connected = up
        val g = device.connectGatt(context, false, callback, BluetoothDevice.TRANSPORT_LE)
            ?: throw IOException("O Android não abriu a conexão BLE")
        gatt = g
        try {
            withTimeout(CONNECT_TIMEOUT_MS) { up.await() }

            val found = gattOp(DISCOVER_TIMEOUT_MS) { g.discoverServices() }
            if (found != BluetoothGatt.GATT_SUCCESS) throw IOException("Falhou a leitura dos serviços do adaptador BLE ($found)")
            val services = g.services.orEmpty()
            val pick = BleUartPicker.pick(
                services.map { s -> BleUartPicker.Service(s.uuid, s.characteristics.map { BleUartPicker.Characteristic(it.uuid, it.properties) }) },
            ) ?: throw IOException("Este aparelho BLE não tem porta serial de adaptador OBD")
            val service = services.first { it.uuid == pick.service }
            val nc = service.getCharacteristic(pick.notify.uuid)
            val wc = service.getCharacteristic(pick.write.uuid)

            // MTU maior: respostas de várias linhas e o monitoramento chegam em menos notificações. Sem resposta, fica 23.
            gattOpOrNull(MTU_TIMEOUT_MS) { g.requestMtu(MTU_WANTED) }

            if (!g.setCharacteristicNotification(nc, true)) throw IOException("O adaptador BLE recusou as notificações")
            nc.getDescriptor(CCCD)?.let { d ->
                val value = if (pick.notify.properties and BleUartPicker.PROP_NOTIFY != 0) BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                else BluetoothGattDescriptor.ENABLE_INDICATION_VALUE
                val st = gattOp(OP_TIMEOUT_MS) { writeDescriptor(g, d, value) }
                if (st != BluetoothGatt.GATT_SUCCESS) throw IOException("O adaptador BLE recusou as notificações ($st)")
            }

            notifyUuid = nc.uuid
            writeChar = wc
            writeType = if (pick.writeWithoutResponse) BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE else BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
            serviceLabel = pick.label
            ready = true
            Log.i(TAG, "BLE pronto: serviço ${pick.label}, $payload bytes por escrita")
        } catch (e: TimeoutCancellationException) {
            close()
            throw IOException("O adaptador BLE $address não respondeu")
        } catch (e: IOException) {
            close()
            throw e
        } catch (e: SecurityException) {
            close()
            throw IOException("Sem permissão de Bluetooth")
        }
    }

    override suspend fun sendRaw(command: String, timeoutMs: Long): String {
        if (!ready) throw IOException("Bluetooth desconectado")
        return session.sendRaw(command, timeoutMs)
    }

    override suspend fun monitor(command: String, durationMs: Long, onLine: (String) -> Unit) {
        if (!ready) throw IOException("Bluetooth desconectado")
        session.monitor(command, durationMs, onLine)
    }

    /** Escreve em pedaços de [payload] bytes, cada um esperando o Android confirmar o anterior. */
    private suspend fun writeBytes(data: ByteArray) {
        val g = gatt ?: throw IOException("Bluetooth desconectado")
        val c = writeChar ?: throw IOException("Bluetooth desconectado")
        var off = 0
        while (off < data.size) {
            val end = minOf(data.size, off + payload)
            val chunk = data.copyOfRange(off, end)
            val st = try {
                gattOp(OP_TIMEOUT_MS) { writeCharacteristic(g, c, chunk, writeType) }
            } catch (e: TimeoutCancellationException) {
                throw IOException("O adaptador BLE não aceitou a escrita")
            }
            if (st != BluetoothGatt.GATT_SUCCESS) throw IOException("Falha de escrita BLE ($st)")
            off = end
        }
    }

    /** Começa um passo do GATT e espera o status dele. Um passo por vez; [start] false = o Android recusou. */
    private suspend fun gattOp(timeoutMs: Long, start: () -> Boolean): Int = gattMutex.withLock {
        val d = CompletableDeferred<Int>()
        op = d
        try {
            if (!start()) throw IOException("O Android recusou a operação BLE")
            withTimeout(timeoutMs) { d.await() }
        } finally {
            if (op === d) op = null
        }
    }

    private suspend fun gattOpOrNull(timeoutMs: Long, start: () -> Boolean): Int? = try {
        withTimeoutOrNull(timeoutMs + 100) { gattOp(timeoutMs, start) }
    } catch (e: TimeoutCancellationException) {
        null
    } catch (e: IOException) {
        null
    }

    @SuppressLint("MissingPermission")
    @Suppress("DEPRECATION")
    private fun writeCharacteristic(g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray, type: Int): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            g.writeCharacteristic(c, value, type) == BluetoothStatusCodes.SUCCESS
        } else {
            c.writeType = type
            c.value = value
            g.writeCharacteristic(c)
        }

    @SuppressLint("MissingPermission")
    @Suppress("DEPRECATION")
    private fun writeDescriptor(g: BluetoothGatt, d: BluetoothGattDescriptor, value: ByteArray): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            g.writeDescriptor(d, value) == BluetoothStatusCodes.SUCCESS
        } else {
            d.value = value
            g.writeDescriptor(d)
        }

    private val callback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
            if (newState == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
                connected?.complete(Unit)
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED || status != BluetoothGatt.GATT_SUCCESS) {
                onLinkLost(g, "Adaptador BLE desconectado (status $status)")
            }
        }

        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
            op?.complete(status)
        }

        override fun onMtuChanged(g: BluetoothGatt, mtu: Int, status: Int) {
            if (status == BluetoothGatt.GATT_SUCCESS) payload = (mtu - ATT_HEADER).coerceIn(DEFAULT_PAYLOAD, MAX_PAYLOAD)
            op?.complete(status)
        }

        override fun onDescriptorWrite(g: BluetoothGatt, d: BluetoothGattDescriptor, status: Int) {
            op?.complete(status)
        }

        override fun onCharacteristicWrite(g: BluetoothGatt, c: BluetoothGattCharacteristic, status: Int) {
            op?.complete(status)
        }

        // Android 13 ou mais novo: o valor vem no próprio aviso
        override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray) {
            if (c.uuid == notifyUuid) session.onBytes(value)
        }

        // Até o Android 12: o valor fica na característica
        @Deprecated("Até o Android 12")
        @Suppress("DEPRECATION")
        override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU && c.uuid == notifyUuid) c.value?.let { session.onBytes(it) }
        }
    }

    @SuppressLint("MissingPermission")
    private fun onLinkLost(g: BluetoothGatt, reason: String) {
        val e = IOException(reason)
        ready = false
        connected?.completeExceptionally(e)
        op?.completeExceptionally(e)
        session.fail(e)
        if (!closing) Log.w(TAG, reason)
        if (gatt === g) gatt = null
        try {
            g.close()
        } catch (_: SecurityException) {
        }
    }

    @SuppressLint("MissingPermission")
    override fun close() {
        closing = true
        ready = false
        val g = gatt
        gatt = null
        writeChar = null
        notifyUuid = null
        payload = DEFAULT_PAYLOAD
        val e = IOException("Conexão encerrada")
        connected?.completeExceptionally(e)
        connected = null
        op?.completeExceptionally(e)
        session.fail(e)
        if (g != null) {
            try {
                g.disconnect()
                g.close()
            } catch (_: SecurityException) {
            }
        }
    }

    companion object {
        private const val TAG = "BleSerial"
        private const val CONNECT_TIMEOUT_MS = 15_000L
        private const val DISCOVER_TIMEOUT_MS = 10_000L
        private const val MTU_TIMEOUT_MS = 3_000L
        private const val OP_TIMEOUT_MS = 3_000L
        private const val MTU_WANTED = 185
        private const val ATT_HEADER = 3
        private const val DEFAULT_PAYLOAD = 20
        private const val MAX_PAYLOAD = 182
        /** Descritor que liga as notificações (Client Characteristic Configuration). */
        val CCCD: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
    }
}
