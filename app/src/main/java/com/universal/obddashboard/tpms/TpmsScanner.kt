package com.universal.obddashboard.tpms

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothManager
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.ParcelUuid
import android.util.Log
import androidx.core.content.ContextCompat

/**
 * Escuta os anúncios Bluetooth (BLE) dos sensores TPMS de bico. Só escuta: não conecta nem manda nada aos sensores.
 * A busca usa filtros (serviço do SYTPMS, nome "BR" e os fabricantes do TPMSII e do ITPMS): sem filtro, o Android para
 * a busca com a tela apagada. Uma busca longa, refeita a cada [RESTART_MS] (o Android rebaixa a busca que passa de
 * uns 30 min e entrega menos leituras; e limita a 5 inícios em 30 s, longe daqui).
 *
 * [onReading] recebe o endereço do sensor, a leitura e a força do sinal, de qualquer sensor TPMS por perto: quem chama
 * decide o que guardar (a captura guarda só os pareados; o pareamento procura um novo).
 */
class TpmsScanner(
    private val context: Context,
    private val lowPower: Boolean = false,
    private val onReading: (id: String, reading: TpmsDecoder.Reading, rssi: Int) -> Unit,
) {
    private var callback: ScanCallback? = null
    private val handler = android.os.Handler(android.os.Looper.getMainLooper())
    private val restart = object : Runnable {
        override fun run() {
            synchronized(this@TpmsScanner) {
                if (callback == null) return
                stopScan()
                startScan()
            }
            handler.postDelayed(this, RESTART_MS)
        }
    }

    @Volatile var failedCode: Int? = null
        private set

    fun missingPermission(): String? {
        val p = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) Manifest.permission.BLUETOOTH_SCAN else Manifest.permission.ACCESS_FINE_LOCATION
        return p.takeIf { ContextCompat.checkSelfPermission(context, it) != PackageManager.PERMISSION_GRANTED }
    }

    /** @return false sem permissão, sem Bluetooth ligado ou se o Android recusou a busca */
    @Synchronized
    fun start(): Boolean {
        if (callback != null) return true
        if (!startScan()) return false
        handler.postDelayed(restart, RESTART_MS)
        return true
    }

    @Synchronized
    fun stop() {
        handler.removeCallbacks(restart)
        stopScan()
    }

    @SuppressLint("MissingPermission")
    private fun startScan(): Boolean {
        if (missingPermission() != null) return false
        val bt = context.getSystemService(BluetoothManager::class.java)?.adapter ?: return false
        if (!bt.isEnabled) return false
        val scanner = bt.bluetoothLeScanner ?: return false
        val cb = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) = handle(result)
            override fun onBatchScanResults(results: MutableList<ScanResult>) = results.forEach(::handle)
            override fun onScanFailed(errorCode: Int) {
                failedCode = errorCode
                Log.w(TAG, "Busca TPMS recusada pelo Android (código $errorCode)")
            }
        }
        val settings = ScanSettings.Builder()
            .setScanMode(if (lowPower) ScanSettings.SCAN_MODE_LOW_POWER else ScanSettings.SCAN_MODE_BALANCED)
            .build()
        return try {
            failedCode = null
            scanner.startScan(filters(), settings, cb)
            callback = cb
            true
        } catch (e: SecurityException) {
            false
        } catch (e: IllegalStateException) {
            false // Bluetooth desligou no meio
        }
    }

    @SuppressLint("MissingPermission")
    private fun stopScan() {
        val cb = callback ?: return
        callback = null
        try {
            context.getSystemService(BluetoothManager::class.java)?.adapter?.bluetoothLeScanner?.stopScan(cb)
        } catch (_: Exception) {
        }
    }

    private fun handle(r: ScanResult) {
        val rec = r.scanRecord ?: return
        val manufacturer = HashMap<Int, ByteArray>()
        val sparse = rec.manufacturerSpecificData
        if (sparse != null) for (i in 0 until sparse.size()) manufacturer[sparse.keyAt(i)] = sparse.valueAt(i)
        val services = rec.serviceUuids.orEmpty().mapNotNull { short16(it) }
        val reading = TpmsDecoder.decode(manufacturer, services, rec.deviceName)
        if (reading == null) {
            // Passou num filtro e não deu leitura: formato novo ou valor impossível. Guarda só o tipo e o tamanho.
            TpmsDecoder.describeUnknown(manufacturer, services, rec.deviceName)?.let(TpmsMonitor::onUnknown)
            return
        }
        onReading(r.device.address, reading, r.rssi)
    }

    companion object {
        private const val TAG = "TpmsScanner"
        const val RESTART_MS = 15 * 60_000L
        private const val BASE_UUID_SUFFIX = "-0000-1000-8000-00805f9b34fb"

        private fun uuid16(v: Int) = ParcelUuid.fromString("0000%04x%s".format(v, BASE_UUID_SUFFIX))

        private fun short16(u: ParcelUuid): Int? {
            val s = u.uuid.toString()
            return if (s.endsWith(BASE_UUID_SUFFIX) && s.startsWith("0000")) s.substring(4, 8).toIntOrNull(16) else null
        }

        fun filters(): List<ScanFilter> = listOf(
            ScanFilter.Builder().setServiceUuid(uuid16(TpmsDecoder.SERVICE_SYTPMS)).build(),
            ScanFilter.Builder().setDeviceName("BR").build(),
            ScanFilter.Builder().setManufacturerData(TpmsDecoder.COMPANY_TPMSII, ByteArray(0)).build(),
            ScanFilter.Builder().setManufacturerData(TpmsDecoder.COMPANY_ITPMS, ByteArray(0)).build(),
        )
    }
}
