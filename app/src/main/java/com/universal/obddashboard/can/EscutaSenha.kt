package com.universal.obddashboard.can

/**
 * Senha do Bluetooth da escuta CAN (firmware 2.7 ou mais novo). O pareamento do Android continua sem PIN: a senha é
 * pedida pelo próprio ESP32, na conexão (SPP), em texto com linhas terminadas em "\r\n".
 *
 * ESP32 → app: `# senha pedida v=<versão>` logo ao abrir a conexão (a única coisa antes da senha); `# senha ok`;
 * `# senha errada` (e derruba a conexão); `# senha espera s=<segundos>` (muitas tentativas erradas); `# senha trocada`;
 * `# senha erro motivo=formato|gravacao`. Na "# saude", `senha=padrao` ou `senha=propria`. Sem senha certa em 10 s, o
 * ESP32 derruba a conexão.
 *
 * App → ESP32: `SENHA <senha>` só depois de ver `# senha pedida` nesta conexão; `SENHA-NOVA <nova>` só depois de
 * `# senha ok` nesta conexão. O ELM327 nunca manda `# senha pedida`, então o app nunca escreve no adaptador OBD por
 * aqui. Firmware até 2.6 não pede senha: o app não manda nada.
 *
 * Só lógica pura (testada sem Android). A senha nunca vai ao painel, ao backup nem às gravações de diagnóstico.
 */
object EscutaSenha {
    /** Senha de fábrica do firmware. */
    const val PADRAO = "1234"
    const val MIN = 4
    const val MAX = 16
    private val FORMATO = Regex("^[A-Za-z0-9]{$MIN,$MAX}$")
    private val ESPERA = Regex("\\bs=(\\d{1,6})\\b")
    private val MOTIVO = Regex("\\bmotivo=(\\w{1,24})\\b")
    private val VERSAO = Regex("\\bv=(\\d{1,3}(?:\\.\\d{1,3}){0,3})\\b")

    /** 4 a 16 letras (sem acento) ou números. */
    fun valida(senha: String?): Boolean = senha != null && FORMATO.matches(senha)

    /** Problema da senha digitada, em texto para a tela; null se serve. */
    fun problema(senha: String?): String? = when {
        senha.isNullOrEmpty() -> "Digite a senha."
        senha.length < MIN -> "A senha precisa ter pelo menos $MIN caracteres."
        senha.length > MAX -> "A senha pode ter no máximo $MAX caracteres."
        !FORMATO.matches(senha) -> "Use só letras sem acento e números (sem espaço nem símbolo)."
        else -> null
    }

    /** Problema da troca (nova e repetida); null se pode mandar. */
    fun problemaTroca(nova: String?, repetida: String?): String? =
        problema(nova) ?: if (nova != repetida) "As duas senhas não são iguais." else null

    /** Linha que manda a senha ao ESP32. @throws IllegalArgumentException senha fora do formato */
    fun linhaSenha(senha: String): String {
        require(valida(senha)) { "Senha fora do formato" }
        return "SENHA $senha\r\n"
    }

    /** Linha que pede a troca da senha. @throws IllegalArgumentException senha fora do formato */
    fun linhaNova(nova: String): String {
        require(valida(nova)) { "Senha fora do formato" }
        return "SENHA-NOVA $nova\r\n"
    }

    /** Resposta do ESP32 sobre a senha. */
    sealed interface Resposta {
        data class Pedida(val versao: String?) : Resposta
        data object Ok : Resposta
        data object Errada : Resposta
        data class Espera(val segundos: Int?) : Resposta
        data object Trocada : Resposta
        data class Erro(val motivo: String?) : Resposta
    }

    /** Interpreta uma linha "# senha ..."; null se não é resposta da senha. */
    fun interpreta(linha: String): Resposta? {
        val l = linha.trim()
        if (l != "# senha" && !l.startsWith("# senha ")) return null
        val resto = l.removePrefix("# senha").trim()
        val palavra = resto.substringBefore(' ')
        return when (palavra) {
            "pedida" -> Resposta.Pedida(VERSAO.find(resto)?.groupValues?.get(1))
            "ok" -> Resposta.Ok
            "errada" -> Resposta.Errada
            "espera" -> Resposta.Espera(ESPERA.find(resto)?.groupValues?.get(1)?.toIntOrNull())
            "trocada" -> Resposta.Trocada
            "erro" -> Resposta.Erro(MOTIVO.find(resto)?.groupValues?.get(1))
            else -> null
        }
    }

    /** Mensagem da tela para `# senha erro motivo=...`. */
    fun mensagemErro(motivo: String?): String = when (motivo) {
        "formato" -> "O ESP32 não aceitou a senha nova: use de 4 a 16 letras sem acento ou números."
        "gravacao" -> "O ESP32 não conseguiu gravar a senha nova. A senha anterior continua valendo."
        else -> "O ESP32 não trocou a senha${motivo?.let { " ($it)" }.orEmpty()}. A senha anterior continua valendo."
    }

    /** Texto do estado da conexão para a tela e para a gravação de diagnóstico (nunca a senha). */
    fun statusTexto(r: Resposta): String? = when (r) {
        is Resposta.Pedida -> "Escuta CAN: conferindo a senha do Bluetooth…"
        Resposta.Ok -> "Escuta CAN conectada"
        Resposta.Errada -> "Senha do Bluetooth da escuta recusada"
        is Resposta.Espera -> "Escuta CAN: muitas senhas erradas; o ESP32 recusa novas tentativas${r.segundos?.let { " por $it s" }.orEmpty()}"
        else -> null
    }

    /**
     * Uma conexão com a escuta: decide o que mandar a cada resposta. Trava de segurança: [aoReceber] só devolve a linha
     * `SENHA` depois de `# senha pedida` (e uma vez por conexão); [pedirTroca] só devolve `SENHA-NOVA` depois de
     * `# senha ok`, com uma troca por vez. Criar uma nova a cada conexão.
     */
    class Sessao(private val senha: () -> String) {
        /** O ESP32 desta conexão pediu senha (firmware 2.7 ou mais novo). */
        @Volatile var pedida = false
            private set
        @Volatile var aceita = false
            private set
        @Volatile var enviada = false
            private set
        /** Senha mandada nesta conexão, para saber qual foi recusada (fica só na memória). */
        @Volatile var senhaEnviada: String? = null
            private set
        /** Troca mandada e sem resposta ainda: a nova senha, para gravar quando vier `# senha trocada`. */
        @Volatile var trocaPendente: String? = null
            private set

        /** Ao receber [linha]: a resposta interpretada e o que mandar ao ESP32 (null = nada). */
        fun aoReceber(linha: String): Pair<Resposta, String?>? {
            val r = interpreta(linha) ?: return null
            val enviar = when (r) {
                is Resposta.Pedida -> {
                    pedida = true
                    if (enviada) null else {
                        enviada = true
                        val s = senha().takeIf { valida(it) } ?: PADRAO
                        senhaEnviada = s
                        linhaSenha(s)
                    }
                }
                Resposta.Ok -> { if (pedida) aceita = true; null }
                Resposta.Errada, is Resposta.Espera -> { aceita = false; trocaPendente = null; null }
                Resposta.Trocada, is Resposta.Erro -> null
            }
            return r to enviar
        }

        /** Linha da troca, ou null se esta conexão ainda não tem a senha aceita (ou já há uma troca esperando resposta). */
        fun pedirTroca(nova: String): String? {
            if (!pedida || !aceita || trocaPendente != null || !valida(nova)) return null
            trocaPendente = nova
            return linhaNova(nova)
        }

        /** Resposta da troca chegou (ou desistiu): devolve a senha nova pendente e limpa. */
        fun encerrarTroca(): String? = trocaPendente.also { trocaPendente = null }
    }
}

/**
 * O que a última conexão com a escuta disse da senha (memória do processo, para a tela): [estado] "pedida", "aceita",
 * "recusada" ou "espera"; [esperaAte] quando acaba a espera dada pelo ESP32.
 */
data class EscutaSenhaVisto(val vehicleId: String, val estado: String, val esperaAte: Long?, val at: Long)
