# Segurança

Como reportar uma falha de segurança e como o Universal OBD Dashboard se protege: o app Android, o painel web (telemetria) e o firmware da escuta CAN.

## Como reportar uma vulnerabilidade

**Não abra uma issue pública.** Use o reporte privado do GitHub: aba **Security → Report a vulnerability** deste repositório.

Inclua, se puder:
- a parte afetada (app, painel, API, firmware, perfil de veículo) e a versão;
- os passos para reproduzir e o impacto que você vê;
- se a falha envolve o carro (comando enviado à central, escuta CAN), diga isso logo no começo.

O que esperar:
- confirmação de recebimento em até 7 dias;
- alvo de correção: **crítica em até 7 dias, alta em até 30 dias**, média e baixa na versão seguinte;
- crédito no CHANGELOG, se você quiser, depois da correção publicada.

Por favor, não teste em contas, aparelhos ou veículos de outras pessoas e não acesse dados que não sejam seus.

### Versões com correção

| Parte | Recebe correções |
|---|---|
| App Android | a última versão publicada em **Releases** |
| Painel web e API | o `master` |
| Firmware ESP32 | a última versão do `master` (`firmware/esp32-can-listen`) |

## Princípios

- **Seguro por padrão:** o que não foi liberado fica negado. Sem segredo configurado, o servidor não sobe.
- **Autorização sempre no servidor.** O que pertence a outra conta responde 404, como se não existisse.
- **Menor privilégio** para pessoas (papéis), serviços (contêineres) e banco (papel da aplicação separado do dono).
- **Nenhum segredo no cliente** nem no repositório: senhas, tokens e chaves ficam guardados só como hash ou cifrados.
- **O carro é só consulta** (ver "Veículo").

## Proteções por parte

### Veículo

- **OBD-II:** só consulta. O app tem uma lista de comandos permitidos: os modos 01, 02, 03, 07, 09 e 0A e os comandos AT do próprio adaptador. Um perfil com o modo 04 (apagar falhas) ou um serviço de escrita (2E, 2F, 3B...) não carrega, e o envio ao adaptador confere a lista antes de cada comando. Testes garantem as duas travas.
- **Escuta CAN pelo ESP32:** o controlador TWAI roda em `LISTEN_ONLY`, sem fila de transmissão. O firmware não tem nenhuma chamada de envio, então nem um erro de código consegue transmitir.
- **Escuta CAN pelo ELM327:** só começa se o modo silencioso (`ATCSM1`) for confirmado pelo adaptador. Sem a confirmação, a escuta é cancelada.
- **Firmware Arduino (MCP2515):** o firmware confere no registrador que o modo listen-only entrou. Se não entrou, ele para.

### App Android

- **Backup do sistema:** desligado (`allowBackup=false`, regras de extração vazias), para que dados de viagem não saiam do aparelho sem querer.
- **Componentes exportados:** só os necessários (a tela principal, o receptor de desconexão e o Android Auto), e cada um valida o que recebe. Um teste confere o manifesto.
- **WebView:**
  - a interface vem só dos arquivos do app (`WebViewAssetLoader`);
  - qualquer outro endereço abre fora do app;
  - acesso a arquivos e a content providers desligado;
  - CSP sem script nem estilo embutido.
- **Chaves:** o token do painel e a chave da IA são cifrados com AES-256-GCM, com chave guardada no Android Keystore. O backup do próprio app nunca leva essas chaves.
- **Envio ao painel:** só por HTTPS, sem seguir redirecionamentos.
- **Release:** só tags do `master`, `versionCode` sempre maior, APK conferido contra o certificado da chave de distribuição e sem depuração, com o `.sha256` ao lado. Detalhes em [RELEASE_MANAGEMENT.md](RELEASE_MANAGEMENT.md).

### Painel web e API

| Tema | Como está |
|---|---|
| Senhas | Argon2id; de 15 a 256 caracteres; recusa senhas comuns, repetitivas ou com o nome de usuário; consulta senhas vazadas (Have I Been Pwned, por k-anonimato) |
| Login | Mesma resposta para conta inexistente, desativada ou bloqueada, com o mesmo tempo de verificação |
| Tentativas | Bloqueio crescente por rede depois de 5 erros (até 60 min) e por conta para redes desconhecidas; aviso por e-mail no bloqueio e em login de rede nova |
| 2FA | TOTP com segredo cifrado (AES-256-GCM), sem reuso de código e 10 códigos de recuperação de uso único, guardados como hash; usar um deles avisa a pessoa por e-mail, com quantos restam. Obrigatório para o Super Admin; opcionalmente para os administradores |
| Passkeys | Entrar e confirmar a senha com a digital, o rosto ou o PIN do aparelho (WebAuthn, com verificação do usuário obrigatória). Só valem no endereço do painel (resistem a página falsa); o servidor guarda só a chave pública; desafio de uso único por 5 minutos; assinatura repetida é recusada. Cadastrar exige a senha confirmada há pouco; cadastrar e remover avisam por e-mail |
| Ações críticas | Pedem a senha (e o 2FA), ou uma passkey, de novo se a última confirmação passou de 10 minutos |
| Sessões | Token aleatório guardado como hash; expira por inatividade e por idade; a pessoa vê e encerra as próprias sessões; trocar a senha encerra as outras |
| Cookie | `__Host-`, `HttpOnly`, `Secure`, `SameSite=Lax` |
| CSRF | Token por sessão, conferência de `Origin`/`Sec-Fetch-Site` em todo POST e honeypot nos formulários públicos |
| Papéis | Super Admin, administrador da conta, usuário e mecânico (só leitura, por link com prazo, sem ver localização) |
| Modo suporte | Só o Super Admin, com prazo e registrado na auditoria; senha, 2FA e dados pessoais ficam bloqueados nesse modo |
| Cabeçalhos | CSP `default-src 'none'` com tudo em `'self'` (sem CDN e sem código embutido), HSTS, `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `no-store` |
| Entrada | Schema em todas as rotas, sem campos extras; limite de tamanho do corpo; limite de requisições por IP e por rota |
| Dispositivos | Pareamento por código de uso único (10 min); o app recebe um token próprio, guardado como hash e revogável no painel; um novo pareamento revoga o anterior |
| Rotas internas | A web fala com a API por uma chave interna, comparada em tempo constante |
| Logs | Sem cookies, tokens nem chaves; a auditoria nunca grava senhas |

### Servidor

- **Contêineres:**
  - sem novos privilégios, sem capacidades do kernel e com o sistema de arquivos só de leitura;
  - aplicação rodando como usuário comum;
  - imagens presas por digest;
  - só a web publica porta, e por padrão só para a própria máquina (`HTTP_BIND=127.0.0.1`), onde o proxy reverso a alcança; banco, mapas e rotas ficam em redes internas.
- **Banco:** o papel da aplicação é separado do dono e não tem acesso público. A auditoria pode ficar só com leitura e inserção para a API.
- **Proxy:** os cabeçalhos `X-Forwarded-*` só valem vindos de endereços confiáveis (`TRUST_PROXY`).
- **Backup do banco:**
  - diário, cifrado com o age para uma chave pública antes de tocar o disco (a chave privada fica fora do servidor);
  - espelhado num cofre B2 com trava (Object Lock, modo Compliance);
  - todo mês, o dump mais novo é baixado do cofre e conferido pela soma SHA-256.
- **Monitor:** a cada 10 minutos confere disco, memória, contêineres e o atraso do backup, e avisa os Super Admins.

### Código e dependências

- CI com permissões mínimas e GitHub Actions presas por SHA.
- **CodeQL** (consultas `security-extended`) no Kotlin, no JavaScript e nos workflows, a cada push, PR e toda semana.
- **gitleaks** no histórico inteiro, para achar segredos (fica fora só o `graphify-out/graph.json`, gerado dos próprios arquivos do projeto).
- **trivy** no repositório (dependências e configuração) e nas imagens da api, web e mapas.
- **Dependabot** semanal (Gradle, npm, Actions, Dockerfiles e a imagem do banco no compose).
- Nada real em testes e documentação: VIN, MAC, coordenadas, hodômetro, e-mail ou domínio.

## Dados pessoais

O painel guarda dados pessoais: localização (GPS) das viagens, e-mail, nome e foto da conta, e IP e navegador nas sessões e na auditoria.

- **Telemetria:** apagada depois de `RETENTION_DAYS` (padrão: 90 dias).
- **Auditoria:** 365 dias.
- **Sessões, desafios de 2FA e links de redefinição:** apagados quando vencem.
- **No app:** os dados ficam no celular. Só vão ao painel depois do pareamento, e a pessoa pode parar o envio e remover o pareamento quando quiser.

## Gestão de vulnerabilidades

- O Dependabot e o trivy apontam as dependências com falha conhecida. Uma falha crítica ou alta que já tenha correção disponível reprova o CI.
- Prazos de correção: os da seção "Como reportar".
- Cada correção de segurança entra no CHANGELOG. No app, sai numa versão nova; no painel, vai por commit no `master` e atualização do servidor.

## Resposta a incidentes

1. **Conter:**
   - encerrar sessões;
   - revogar tokens de dispositivos e links de mecânico;
   - trocar os segredos do servidor (sessão, chave interna, chave do 2FA);
   - bloquear as contas afetadas.
2. **Preservar:** a auditoria e os logs, antes de qualquer limpeza.
3. **Avaliar:** o que foi exposto e se há dados pessoais envolvidos.
4. **Comunicar:** as pessoas afetadas e, quando a LGPD exigir, a ANPD.
5. **Corrigir e registrar:** a correção, o CHANGELOG e o que muda para não repetir.

Se a **chave de distribuição do app** vazar ou se perder, não se gera outra no lugar: o caminho está em [RELEASE_MANAGEMENT.md](RELEASE_MANAGEMENT.md#chave-de-distribuição).
