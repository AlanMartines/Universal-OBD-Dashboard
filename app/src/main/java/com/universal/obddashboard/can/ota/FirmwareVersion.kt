package com.universal.obddashboard.can.ota

/**
 * Versões do firmware da escuta CAN ("2.5", "2.10", "3.0.1"): compara por componente numérico, então "2.10" é mais nova
 * que "2.9". Componente que falta conta como zero ("2.6" = "2.6.0").
 */
object FirmwareVersion {
    private val FORMAT = Regex("^\\d{1,3}(?:\\.\\d{1,3}){0,3}$")

    fun isValid(v: String?): Boolean = v != null && FORMAT.matches(v)

    /** Negativo se [a] é mais antiga que [b], zero se iguais, positivo se mais nova; null se alguma não é versão. */
    fun compare(a: String?, b: String?): Int? {
        if (!isValid(a) || !isValid(b)) return null
        val pa = a!!.split('.').map { it.toInt() }
        val pb = b!!.split('.').map { it.toInt() }
        for (i in 0 until maxOf(pa.size, pb.size)) {
            val d = pa.getOrElse(i) { 0 } - pb.getOrElse(i) { 0 }
            if (d != 0) return d
        }
        return 0
    }

    /** [a] é mais nova que [b] (false se alguma das duas não é versão). */
    fun isNewer(a: String?, b: String?): Boolean = (compare(a, b) ?: 0) > 0
}
