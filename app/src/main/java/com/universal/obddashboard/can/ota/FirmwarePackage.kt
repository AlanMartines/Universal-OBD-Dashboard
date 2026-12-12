package com.universal.obddashboard.can.ota

import android.content.Context
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.FileNotFoundException
import java.security.MessageDigest

/**
 * Pacote do firmware da escuta CAN que vai dentro do APK (assets/firmware, colocado pelo CI): a imagem (.bin) e o
 * manifesto (.json) com a versão, o tamanho, o SHA-256 e a assinatura. O app confere o tamanho e o SHA-256 antes de
 * oferecer ou enviar; a assinatura quem confere é o ESP32 (o app só a repassa).
 */
class FirmwarePackage private constructor(
    val version: String,
    val bytes: ByteArray,
    /** SHA-256 da imagem, em hex minúsculo (64). */
    val sha256: String,
    /** Assinatura DER em hex minúsculo. */
    val signature: String,
) {
    val size: Int get() = bytes.size

    /** Cabeçalho que o app manda ao ESP32 para começar: `OTA <tamanho> <sha256> <assinatura>\n`. */
    fun header(): String = "OTA $size $sha256 $signature\n"

    @Serializable
    private data class Manifest(val versao: String, val tamanho: Long, val sha256: String, val assinatura: String)

    class InvalidPackage(message: String) : Exception(message)

    companion object {
        const val ASSET_DIR = "firmware"
        const val BIN = "esp32-can-listen.bin"
        const val MANIFEST = "esp32-can-listen.json"
        /** Maior imagem aceita (partição "Huge APP" do ESP32 tem 3 MB). */
        const val MAX_SIZE = 3 * 1024 * 1024
        /** Assinatura DER: ECDSA tem uns 72 bytes; folga para RSA de até 4096 bits. */
        private const val MAX_SIGNATURE_HEX = 1100

        private val HEX64 = Regex("^[0-9a-f]{64}$")
        private val HEX = Regex("^(?:[0-9a-f]{2})+$")
        private val json = Json { ignoreUnknownKeys = true }

        /**
         * Monta o pacote do manifesto e da imagem, conferindo tudo.
         * @throws InvalidPackage se o manifesto é inválido ou a imagem não confere com ele (pacote corrompido)
         */
        fun parse(manifestJson: String, bin: ByteArray): FirmwarePackage {
            val m = try {
                json.decodeFromString<Manifest>(manifestJson)
            } catch (e: Exception) {
                throw InvalidPackage("Manifesto do firmware ilegível.")
            }
            if (!FirmwareVersion.isValid(m.versao)) throw InvalidPackage("Versão do firmware inválida no manifesto.")
            val sha = m.sha256.lowercase()
            val sig = m.assinatura.lowercase()
            if (!HEX64.matches(sha)) throw InvalidPackage("SHA-256 inválido no manifesto.")
            if (sig.length > MAX_SIGNATURE_HEX || !HEX.matches(sig)) throw InvalidPackage("Assinatura inválida no manifesto.")
            if (bin.isEmpty() || bin.size > MAX_SIZE) throw InvalidPackage("Imagem do firmware vazia ou grande demais.")
            if (m.tamanho != bin.size.toLong()) throw InvalidPackage("O tamanho da imagem não confere com o manifesto.")
            if (sha256Hex(bin) != sha) throw InvalidPackage("O SHA-256 da imagem não confere com o manifesto.")
            return FirmwarePackage(m.versao, bin, sha, sig)
        }

        fun sha256Hex(data: ByteArray): String =
            MessageDigest.getInstance("SHA-256").digest(data).joinToString("") { "%02x".format(it) }

        /** Resultado da leitura do APK: o pacote, ou o motivo (null nos dois = o APK não traz firmware). */
        data class Loaded(val pkg: FirmwarePackage?, val problem: String?)

        @Volatile private var cached: Loaded? = null

        /** Pacote do APK, lido e conferido uma vez por processo (a imagem tem ~1 MB). */
        fun fromAssets(context: Context): Loaded {
            cached?.let { return it }
            val loaded = try {
                val assets = context.applicationContext.assets
                val manifest = assets.open("$ASSET_DIR/$MANIFEST").use { it.readBytes().toString(Charsets.UTF_8) }
                val bin = assets.open("$ASSET_DIR/$BIN").use { it.readBytes() }
                Loaded(parse(manifest, bin), null)
            } catch (e: FileNotFoundException) {
                Loaded(null, null) // build sem o pacote (depuração, PR): não oferece atualização
            } catch (e: InvalidPackage) {
                Loaded(null, "Pacote do firmware corrompido no app: ${e.message}")
            } catch (e: Exception) {
                Loaded(null, "Pacote do firmware ilegível no app.")
            }
            cached = loaded
            return loaded
        }
    }
}
