package com.universal.obddashboard.obd

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import java.io.IOException

/**
 * Conversa com um ELM327 sobre um canal de bytes qualquer: um comando em voo por vez, resposta lida até o prompt '>'.
 * Usada pelo transporte BLE ([BleSerialManager]); as mesmas regras do [BluetoothSerialManager] (Bluetooth clássico):
 * nunca escreve antes do '>' anterior, descarta restos de resposta atrasada e passa cada comando pelo [ObdReadOnly].
 *
 * Quem a usa entrega os bytes recebidos em [onBytes] (de qualquer thread) e avisa a queda do link em [fail].
 * [write] manda os bytes do comando e só volta quando o canal os aceitou (ou lança [IOException]).
 */
class ElmStreamSession(private val write: suspend (ByteArray) -> Unit) : ElmMonitorTransport {
    private val ioMutex = Mutex()
    private val lock = Any()
    private val rxBuffer = StringBuilder()
    private var pending: CompletableDeferred<String>? = null
    private var lineSink: ((String) -> Unit)? = null

    override suspend fun sendRaw(command: String, timeoutMs: Long): String = ioMutex.withLock {
        ObdReadOnly.require(command)   // carro só consulta: última barreira antes do Bluetooth
        val deferred = CompletableDeferred<String>()
        synchronized(lock) {
            rxBuffer.setLength(0)      // descarta restos de uma resposta anterior que expirou
            pending = deferred
        }
        try {
            write((command + "\r").toByteArray(Charsets.US_ASCII))
            withTimeout(timeoutMs) { deferred.await() }
        } catch (e: TimeoutCancellationException) {
            throw ElmTimeoutException(command)
        } finally {
            synchronized(lock) { if (pending === deferred) pending = null }
        }
    }

    override suspend fun monitor(command: String, durationMs: Long, onLine: (String) -> Unit) = ioMutex.withLock {
        ObdReadOnly.require(command)
        val deferred = CompletableDeferred<String>()
        synchronized(lock) {
            rxBuffer.setLength(0)
            pending = deferred
            lineSink = onLine
        }
        try {
            write((command + "\r").toByteArray(Charsets.US_ASCII))
            if (withTimeoutOrNull(durationMs) { deferred.await() } == null) {
                write(byteArrayOf('\r'.code.toByte())) // qualquer caractere interrompe o monitoramento
                try {
                    withTimeout(MONITOR_STOP_TIMEOUT_MS) { deferred.await() }
                } catch (e: TimeoutCancellationException) {
                    throw ElmTimeoutException(command)
                }
            }
        } finally {
            synchronized(lock) {
                lineSink = null
                if (pending === deferred) pending = null
            }
        }
    }

    /** Bytes recebidos do adaptador, na ordem. Rápido: roda na thread de quem recebe. */
    fun onBytes(data: ByteArray, length: Int = data.size) = synchronized(lock) {
        for (i in 0 until length) {
            val c = (data[i].toInt() and 0xFF).toChar()
            val sink = lineSink
            if (sink != null && (c == '\r' || c == '\n')) {
                if (rxBuffer.isNotBlank()) sink(rxBuffer.toString().trim())
                rxBuffer.setLength(0)
            } else if (c == '>') {
                if (sink != null && rxBuffer.isNotBlank()) sink(rxBuffer.toString().trim())
                val response = rxBuffer.toString()
                rxBuffer.setLength(0)
                pending?.complete(response)   // resposta sem dono (atrasada) é descartada
                pending = null
            } else if (c != '\u0000') {       // alguns adaptadores BLE completam a notificação com zeros
                rxBuffer.append(c)
            }
        }
    }

    /** O link caiu: o comando em voo termina com [e]. */
    fun fail(e: IOException) = synchronized(lock) {
        pending?.completeExceptionally(e)
        pending = null
        lineSink = null
        rxBuffer.setLength(0)
    }

    companion object {
        const val MONITOR_STOP_TIMEOUT_MS = 3000L
    }
}
