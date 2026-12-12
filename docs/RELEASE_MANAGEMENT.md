# Gestão de releases

Como as versões do app são publicadas, o que o GitHub precisa ter configurado e como conferir. Criar ou enviar tags e publicar versões exige **autorização expressa do mantenedor** a cada vez.

## Visão geral

Cada tag `vX.Y.Z` enviada ao GitHub dispara o workflow [`release.yml`](../.github/workflows/release.yml). Ele confere tudo antes, gera o APK assinado com a chave de distribuição e publica em **Releases**:

- `universal-obd-dashboard-vX.Y.Z.apk`;
- `universal-obd-dashboard-vX.Y.Z.apk.sha256`;
- as notas da seção `## [X.Y.Z]` do [CHANGELOG](../CHANGELOG.md).

Tags `v0.*` (e as com `-`, como `-rc.1`) saem como *pre-release*. O servidor (painel web) não tem release: vai por commit no `master` e `docker compose up -d --build` (ver [server/README.md](../server/README.md)).

## O que o workflow confere

O workflow para com uma mensagem clara, sem publicar nada, se alguma destas falhar:

| Passo | Recusa quando |
|---|---|
| Tag aponta para um commit do master | a tag está num commit que não está no `master` (uma branch de feature, por exemplo) |
| versionCode maior que o de todas as versões publicadas | o `versionCode` de `app/build.gradle.kts` não é maior que o de todas as tags `v*` anteriores (anti-downgrade) |
| Tag confere com versionName | `vX.Y.Z` não bate com o `versionName` |
| Notas da versão | não há a seção `## [X.Y.Z]` no CHANGELOG |
| Chave de assinatura | o secret `RELEASE_KEYSTORE_BASE64` não chegou ao job |
| Testes, análise e APK de release | os testes, o lint ou a montagem falham |
| Confere o APK | o APK saiu com outro certificado (a chave de depuração, uma chave nova) ou com `debuggable=true` |

O keystore só existe durante o job, em `$RUNNER_TEMP` com permissão 600, e é apagado no fim, mesmo se algo falhar.

## Configuração no GitHub

### Environment `android-release`

O job roda no environment `android-release`. A configuração fica em **Settings → Environments → android-release**.

1. **Deployment branches and tags:** escolha **Selected branches and tags** → *Add deployment branch or tag rule* → tipo **Tag**, padrão `v*` → salvar. Assim, só as tags de versão chegam aos secrets da chave.
2. **Required reviewers:** deixe desligado. Ligado, toda versão fica parada até alguém aprovar no GitHub.
3. **Environment secrets:**

   | Nome | Conteúdo |
   |---|---|
   | `RELEASE_KEYSTORE_BASE64` | o keystore em Base64, numa linha (`base64 -w0 universal-obd-release.jks`) |
   | `RELEASE_STORE_PASSWORD` | senha do keystore |
   | `RELEASE_KEY_PASSWORD` | senha da chave (no PKCS12, a mesma do keystore) |
   | `RELEASE_KEY_ALIAS` | alias da chave: `universal-obd` |
   | `FIRMWARE_SIGNING_KEY` | chave privada ECDSA P-256 do firmware do ESP32, em PEM (o arquivo inteiro, de `-----BEGIN` a `-----END`). Assina o firmware que vai dentro do APK; a parte pública está no `.ino` (ver `firmware/esp32-can-listen/README.md`, "A chave de assinatura") |

4. **Environment variable (opcional):** `ANDROID_SIGNING_CERT_SHA256`, a impressão digital SHA-256 do certificado (pública), com ou sem `:`. Sem ela, vale a que está no próprio `release.yml`:

   `A8:9C:02:3D:C3:7B:4D:1D:D7:4F:5B:BB:9F:49:A1:15:03:82:0E:B8:BB:0C:EF:65:E1:19:1E:F2:02:4B:11:E7`

Depois de cadastrar os secrets no environment, apague os de mesmo nome em **Settings → Secrets and variables → Actions → Repository secrets**. Faça nessa ordem: sem os secrets em nenhum dos dois lugares, a próxima versão falha no passo "Chave de assinatura".

### Conferir de fora

A API pública mostra o environment, mas não os secrets:

```bash
curl -s https://api.github.com/repos/AlanMartines/Universal-OBD-Dashboard/environments/android-release \
  | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['deployment_branch_policy'], d['updated_at'])"
```

- `{'protected_branches': False, 'custom_branch_policies': True}`: a regra de tag está ativa.
- `None`: o environment está **sem restrição** (a regra não foi salva).

Os secrets só se confirmam na próxima versão: o passo "Chave de assinatura" passa e o "Confere o APK" acha o certificado esperado.

## Chave de distribuição

- Keystore PKCS12, alias `universal-obd`, criado em 23/10/2026 por [`scripts/criar-chave-release.sh`](../scripts/criar-chave-release.sh), válido até 2056. Fica fora do repositório (`~/.android-keys/universal-obd-release.jks`).
- **Sem a chave, o app não recebe mais atualizações:** o Android só instala uma versão nova assinada pelo mesmo certificado. Com outra chave, quem já tem o app precisa desinstalar e perde viagens, abastecimentos e ajustes.
- Guarde o keystore, o Base64 e as senhas num cofre **fora deste servidor**, e confira de tempos em tempos que a cópia abre:

  ```bash
  keytool -list -v -keystore universal-obd-release.jks   # pede a senha; o SHA256 tem que ser o de cima
  ```

- Nunca gere uma chave nova para "consertar" um release. Se a chave se perder ou vazar, o caminho é publicar o app com outro `applicationId`, como um app novo.
- Para assinar fora do CI, defina `RELEASE_STORE_FILE`, `RELEASE_STORE_PASSWORD`, `RELEASE_KEY_ALIAS` e `RELEASE_KEY_PASSWORD` (no ambiente ou em `~/.gradle/gradle.properties`) e rode `./gradlew :app:assembleRelease`. Sem elas, sai `app-release-unsigned.apk`.

## Publicar uma versão

1. Em `app/build.gradle.kts`: `versionName = "X.Y.Z"` e `versionCode` maior que o anterior.
2. No CHANGELOG: o conteúdo de `[Não lançado]` vai para `## [X.Y.Z] - AAAA-MM-DD`.
3. `node server/web/scripts/notas-linha-do-tempo.mjs` (linha do tempo das Notas do projeto).
4. Commit `chore: versão X.Y.Z` no `master`.
5. `git tag -a vX.Y.Z -m vX.Y.Z <commit>` e `git push origin master vX.Y.Z`.
6. Conferir em **Releases** o APK e o `.sha256`. Antes de instalar:

   ```bash
   sha256sum -c universal-obd-dashboard-vX.Y.Z.apk.sha256
   ```

Tags publicadas não são reescritas nem movidas. Se uma versão saiu com problema, a correção é uma versão nova, com `versionCode` maior. Se o workflow falhou antes de publicar, dá para apagar a tag, corrigir e criar de novo, sempre com autorização.

## Quando algo falha

| Mensagem | O que fazer |
|---|---|
| "não está no master" | fazer o merge no `master` e criar a tag no commit de lá |
| "versionCode … precisa ser maior" | subir o `versionCode` numa versão nova |
| "não confere com versionName" | ajustar o `versionName` ou a tag |
| "Seção '## [X.Y.Z]' não encontrada" | mover as notas no CHANGELOG |
| "Secret RELEASE_KEYSTORE_BASE64 não configurado" | conferir os secrets do environment (e se a regra de tag deixa a `vX.Y.Z` passar) |
| "Secret FIRMWARE_SIGNING_KEY não configurado" | cadastrar o secret no environment `android-release` |
| "a assinatura não confere com a chave pública do firmware" | o secret tem outra chave: voltar a do firmware, ou trocar a `OTA_CHAVE_PUBLICA` (e gravar essa versão no ESP32 pelo cabo) |
| "assinado com outro certificado" | os secrets apontam para outra chave: voltar os da chave de distribuição |
| "APK de release com debuggable=true" | conferir o `buildTypes.release` em `app/build.gradle.kts` |
