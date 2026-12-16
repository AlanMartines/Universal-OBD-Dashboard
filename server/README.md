# Servidor de telemetria

Recebe do app Universal OBD os dados já tratados e mostra tudo em um painel web. O fluxo é só de ida: **o servidor nunca envia comandos ao aparelho nem ao carro**.

## Serviços

| Serviço | Função | Rede |
|---|---|---|
| `web` | Painel (Handlebars e Bootstrap locais) e única porta publicada | `edge`, `app` |
| `api` | Regras, autenticação e gravação | `app`, `backend` |
| `worker` | Limpeza periódica, resumo das viagens (guardadas depois da limpeza) e avisos do carro por e-mail; se parar, o resto continua | `backend` |
| `mailer` | Envio de e-mails por SMTP, a partir de uma fila no banco; se parar, só os envios ficam pendentes | `backend`, `mail` |
| `db` | PostgreSQL, sem porta publicada | `backend` |
| `mapas` | Baixa e prepara os mapas pedidos na página Mapas; sem acesso ao Docker | `mapas`, `download` |
| `osrm` | Encaixe do percurso nas ruas; sem mapa, fica parado e quase não gasta memória | `routing` |
| `backup` | Backup, envio ao cofre e restauração do banco, pela página Backup; sem acesso ao Docker | `backend`, `download` |

A `web` não alcança o banco. A `api`, o `worker`, o `db` e o `osrm` não têm saída para a internet; só o `mailer`, a `web`, o `mapas` e o `backup` têm (o `mapas` só baixa dos servidores da lista que fica no código dele; o `backup` só fala com o cofre configurado). O HTTPS fica no seu proxy reverso.

## Área pública

`/projeto`, `/sobre` e `/projeto/placa` abrem sem login: apresentação, propósito do projeto e a placa da escuta CAN em 3D, com link para o GitHub. Não mostram dado de ninguém. O visor 3D (`placa3d.mjs`) usa o Three.js do `node_modules`, servido em `/vendor/three/` como as outras bibliotecas. As posições das peças (`modelo3d-dados.js`) são uma cópia gerada por `veiculos/fiat-uno-vivace-2012/placa/gerar_3d.py`, e um teste confere se está igual.

## Organização do código

```
web/src/modules/<módulo>/   routes.js, views/ e public/ (JS e CSS só daquela tela)
web/src/shared/             layout, componentes, tema (tokens.css), paginação e avisos
api/src/routes/             uma rota por recurso, com pagination.js e session.js em comum
```

Cada página carrega apenas os arquivos do próprio módulo. Listagens são paginadas no servidor, com links que funcionam sem JavaScript.

## Instalação

```bash
cp .env.example .env   # troque todos os valores
docker compose up -d --build
```

Toda a configuração de inicialização fica no `.env`. Na primeira subida, o superadmin é criado com `ADMIN_USERNAME` e `ADMIN_PASSWORD`, e a troca de senha é exigida no primeiro login. Se já houver administrador, nada muda. O sistema não sobe com senha fraca ou com os valores de exemplo.

## Proxy reverso

Aponte o domínio de `APP_URL` para `http://IP_DO_SERVIDOR:HTTP_PORT` e configure o proxy para:

- atender só por HTTPS;
- substituir `X-Forwarded-For` pelo IP real do cliente, sem aceitar o valor enviado por ele;
- preservar o cabeçalho `Origin`;
- não reter respostas `text/event-stream`, usadas no tempo real;
- aceitar corpo de pelo menos 6 MB, por causa da foto de perfil (por exemplo, `client_max_body_size 10M`).

O padrão é `HTTP_BIND=127.0.0.1`: só a própria máquina alcança a porta, o que basta com o proxy no mesmo servidor. Com o proxy em outra máquina e `HTTP_BIND=0.0.0.0`, libere `HTTP_PORT` no firewall só para o proxy. O Docker publica portas passando por cima de regras comuns do `ufw`, então confira a cadeia `DOCKER-USER`. Se a porta ficar aberta, é possível falsificar o IP de origem e escapar dos limites por IP. Se o proxy estiver em um IP público, informe esse IP em `TRUST_PROXY`.

## Mapa do percurso

O percurso usa mapas do próprio servidor: as posições não saem para nenhum serviço externo. Os dois mapas são opcionais e o Super Admin cuida deles na página **Mapas** do painel:

- **Mapa base:** o fundo do mapa (ruas e nomes), recortado do Protomaps para a área escolhida. Fica só no disco.
- **Encaixe nas ruas:** o GPS do celular costuma ficar alguns metros fora da rua, e entre duas posições a linha corta as esquinas. Com o encaixe, o painel ajusta o traço às ruas (OSRM, perfil de carro). É só desenho: as posições gravadas, a distância e o consumo não mudam, e o botão **Ajustar às ruas** mostra o traço bruto do GPS. Ocupa memória enquanto estiver instalado.

A página lista as áreas do catálogo da Geofabrik, do mundo inteiro: continentes, países, regiões e o planeta. No Brasil, que a Geofabrik divide só em 5 regiões, dá para descer até o **estado**: o mapa base é recortado pelo contorno do estado, e o encaixe baixa a região e recorta o estado com o `osmium` antes de processar (contornos simplificados do IBGE, em `server/mapas/src/ufs.json`, gerados por `server/mapas/scripts/gerar-ufs.mjs`). A página mostra o tamanho aproximado de cada área antes de baixar: o mapa base pela simulação do `pmtiles` (só lê os índices) e o encaixe pelo tamanho do arquivo na Geofabrik; num estado, pela parte medida dele nos dados da região. Os tamanhos ficam guardados por 30 dias em `data/maps/tamanhos.json` e a parte de cada estado em `data/maps/ufs-fracoes.json`, medida de novo sozinha uma vez por mês (cerca de 2 GB de download, só com o serviço livre e com 3 GB livres na pasta do encaixe). Para cada área, mostra o tamanho e, no encaixe, uma estimativa de disco e de memória, com aviso nas áreas grandes. O ideal é baixar só onde os carros rodam: um estado ou uma região do Brasil ocupa pouco; o Brasil inteiro, cerca de 9 GB de memória no encaixe; o planeta, centenas de GB. Baixar de novo a mesma área atualiza o mapa; outra área substitui a atual. Baixar e excluir pedem a senha confirmada há pouco e ficam na auditoria.

O trabalho roda no contêiner `mapas`, que já fica no ar e só grava nas duas pastas dos mapas. Ele e o `osrm` rodam com o usuário 1000, então as pastas precisam ser dele (uma vez, dentro de `server/`):

```bash
mkdir -p data/maps data/osrm
chown -R 1000:1000 data/maps data/osrm
```

Limites de memória no `.env`: `OSRM_MEM` (padrão 12g, o encaixe no ar) e `MAPAS_MEM` (padrão 16g, o processamento). O `osrm` troca de mapa sozinho, sem reiniciar, e o anterior segue no ar até o novo ficar pronto. Trecho que não encaixa (estacionamento, rua nova, sinal ruim) aparece como o traço do GPS.

Pelo terminal, os scripts `scripts/baixar-mapa.sh` (mapa base do Brasil) e `scripts/preparar-rotas.sh` (encaixe; `OSRM_PBF_URL` escolhe a área) seguem valendo. Dados do mapa: © OpenStreetMap, por meio do Protomaps e da Geofabrik; contornos dos estados: IBGE, Malhas territoriais.

## Perfis

| Perfil | Vê | Altera |
|---|---|---|
| Super Admin | tudo; a localização de outras contas só no modo suporte | tudo, mais Mapas, cadastro e 2FA dos donos |
| Admin (dono de conta) | a própria conta | veículos, usuários e links da própria conta |
| Usuário (atendimento) | a conta inteira à qual está vinculado | nada |
| Mecânico (oficina) | só os veículos que o dono marcou, **sem a localização**; acesso com prazo opcional | nada |

**Mecânico com login:** o dono cria em **Usuários**, marca os veículos e escolhe o prazo (sem prazo, 7, 15, 30 ou 90 dias, ou 1 ano); depois troca os veículos e o prazo ali mesmo. Vencido o prazo, o login e as sessões deixam de valer.

**Link para a oficina, sem cadastro:** na página do veículo, cartão **Acesso da oficina**, o dono gera um link de 1 a 30 dias. O link aparece uma única vez (o banco guarda só o hash), com botão para copiar e para enviar pelo WhatsApp. Quem abre entra numa sessão só de leitura daquele veículo (painel ao vivo, falhas, saúde, histórico e manutenção), sem a localização, sem "Meus Dados" e sem senha. Cancelar o link derruba quem estiver com ele aberto. Criar, cancelar e cada abertura ficam na auditoria. O link vale como senha: se vazar, cancele.

## Conta

O login aceita usuário ou e-mail. Em **Meus Dados**, a pessoa altera nome, foto, e-mail e senha.

- **E-mail:** o novo endereço só vale depois de abrir o link enviado a ele, válido por 1 hora. A troca pede a senha atual e avisa o endereço antigo.
- **Foto:** JPG, PNG ou WebP de até 5 MB. A imagem é regravada em 256 × 256, sem metadados como GPS, e fica no banco, visível só com login.

- **Verificação em duas etapas:** aplicativo autenticador (TOTP), com chave cifrada no banco e 10 códigos de recuperação de uso único.
  - **Obrigatória para o Super Admin.** Depois da troca da senha inicial, o painel só libera Meus Dados até o 2FA ser ativado, e ele não pode ser desativado pela tela.
  - **Para os donos de conta (Admin):** opcional por padrão. Em Configurações, o Super Admin pode exigi-la de todos; quem ainda não ativou passa pelo mesmo bloqueio no próximo acesso.
  - O perfil Usuário (atendimento) continua com o 2FA opcional, e o modo suporte nunca pede o 2FA da conta visitada.
  - **Celular novo:** em Meus Dados, "Trocar o aplicativo autenticador" pede a senha e um código do aplicativo atual (ou de recuperação) e mostra o QR novo. O aplicativo antigo vale até o código do novo ser confirmado; depois, os códigos de recuperação são trocados, as outras sessões caem e chega um aviso por e-mail. Serve também para gerar códigos de recuperação novos.
  - **Perdeu o celular e os códigos:** só pelo servidor, com o reset de senha e `--disable-2fa` (veja Reset de senha).
- **Sessões ativas:** a pessoa vê onde está conectada e encerra o que não reconhecer.
- **Esqueci minha senha:** link de 1 hora para o e-mail confirmado. A resposta não revela se o e-mail existe.
- **Modo suporte:** o Super Admin entra como outra conta por até 1 hora, com faixa visível e registro na auditoria. Senha, e-mail, 2FA e dados pessoais ficam bloqueados.

### Proteger a auditoria (uma vez por instalação)

Depois que a API aplicar a migração 012, rode como dono do banco:

```bash
sudo scripts/proteger-auditoria.sh
```

O script passa a tabela e a função de limpeza para o dono e cria a trava contra o `DROP`. Pode rodar de novo sem problema, e a proteção vai junto no backup. Uma migração futura que precise alterar o `audit_log` tem de rodar como dono.

## Reset de senha

Vale para qualquer usuário, desde que o nome esteja correto:

```bash
# Gera uma senha aleatória e mostra uma única vez
docker compose exec api node bin/user-reset-password.js --user NOME

# Pede a senha sem mostrar na tela (recomendado)
docker compose exec api node bin/user-reset-password.js --user NOME --prompt

# Define a senha informada (fica no histórico do terminal)
docker compose exec api node bin/user-reset-password.js --user NOME --password 'SENHA'
```

Se a pessoa perdeu o autenticador e os códigos, acrescente `--disable-2fa` ao comando. Quando o 2FA é obrigatório para o perfil dela, o painel pede um novo autenticador logo depois da troca de senha.

O reset encerra as sessões do usuário, libera o bloqueio e exige nova troca no próximo login.

## Pareamento de dispositivos

1. A pessoa dá um nome ao aparelho no painel e recebe um código válido por 10 minutos, de uso único.
2. O app envia o código e um UUID aleatório gerado na instalação.
3. O servidor devolve um token próprio do aparelho, revogável pelo painel.

O app não usa IMEI nem MAC. O UUID só identifica a instalação; quem autentica é o token. No banco fica apenas o hash do token.

## API do aparelho

Só estas três rotas são públicas:

`POST /api/v1/devices/register`

```json
{ "code": "ABCD-EFGH-JKLM", "installationId": "uuid", "appVersion": "1.0.0" }
```

Resposta: `{ "deviceId", "deviceName", "deviceToken" }`.

`POST /api/v1/telemetry`, com `Authorization: Bearer <deviceToken>`

```json
{
  "samples": [
    {
      "seq": 1,
      "ts": 1790000000000,
      "tripId": 7,
      "metrics": { "rpm": 900, "speed": 40 },
      "dtcs": ["P0301"],
      "gps": { "lat": 0.0, "lon": 0.0, "speedKmh": 40, "accuracyM": 5 }
    }
  ]
}
```

Resposta: `{ "received", "stored", "rejected" }`.

`POST /api/v1/live`, com o mesmo token: a última leitura para o **Painel do veículo** (`{ "ts", "metrics", "dtcs", "gps" }`). Não é gravada no banco. A resposta `{ "viewers", "accepted" }` só serve para o app reduzir o envio quando ninguém está olhando.

- Cada pacote aceita até 500 amostras.
- `seq` cresce por instalação; repetir um pacote não duplica dados.
- Campos fora do contrato são recusados com 400. VIN não faz parte do contrato.
- `gps` é opcional.
- Amostras com horário mais de 5 minutos no futuro ou mais de 30 dias no passado são descartadas e contadas em `rejected`.

## Segurança

- **Senhas:** Argon2id, mínimo de 15 caracteres e resposta igual para usuário inexistente, senha errada ou bloqueio.
- **Senhas vazadas:** no cadastro, na troca e na redefinição, a senha nova é conferida no Have I Been Pwned por k-anonimato: só os 5 primeiros caracteres do SHA-1 saem do servidor (pelo contêiner `web`, o único com saída). Se ela aparece em vazamentos, é recusada. Se o serviço não responde, a senha passa. `PWNED_CHECK=false` desliga.
- **Papéis testados rota a rota:** um teste confere que o Usuário (atendimento) e o Mecânico são recusados em todas as rotas de gestão e que o Admin é recusado nas rotas só do Super Admin.
- **Confirmar a senha em ações críticas:** criar, desativar ou excluir usuário, abrir o cadastro, mudar a exigência de 2FA dos donos de conta, entrar em modo suporte e gerar código de pareamento, revogar ou excluir dispositivo exigem que a senha (e o código do autenticador, se a conta usa 2FA) tenha sido confirmada nos últimos 10 minutos. O login conta como confirmação; o modo suporte e a volta dele não. Sem confirmação recente, o painel leva a "Confirme sua senha" e volta à página de onde a ação partiu (só para endereços do próprio painel). No modo suporte, quem confirma é o Super Admin, com a senha e o 2FA dele. Confirmações e recusas ficam na auditoria.
- **Bloqueio por tentativas, por rede:** as senhas erradas contam por conta e por rede de origem (/24 no IPv4, /48 no IPv6). Depois de 5 erros, só aquela rede fica bloqueada, de forma progressiva até 60 min. Assim, quem sabe o seu usuário não consegue te deixar do lado de fora. Se a conta somar 20 erros vindos de vários lugares (ataque espalhado), ela fecha só para redes que nunca usou; das redes de onde o dono já entrou no último ano, o login segue funcionando. Um login certo, a troca ou a redefinição de senha zeram a contagem.
- **Sessão:** cookie `__Host-`, `HttpOnly`, `Secure` e `SameSite=Lax`, guardada no banco só como hash.
- **Web:** token CSRF com conferência de `Sec-Fetch-Site` e `Origin`, CSP sem scripts ou estilos embutidos e escape automático do Handlebars. Nada vem de CDN.
- **Banco:** consultas sempre parametrizadas, feitas por um papel sem privilégios de superusuário.
- **Auditoria protegida:** a tabela `audit_log` pertence ao dono do banco. O papel da aplicação só consulta e registra: não apaga, não altera, não esvazia e não derruba a tabela (uma trava no banco barra o `DROP`). A limpeza do que passou de 1 ano é feita pela função `audit_purge()`. Quem invadir a API não apaga os próprios rastros.
- **Robôs:** limites por IP, campo invisível nos formulários, token de formulário assinado e tempo mínimo de preenchimento no cadastro, que vem fechado por padrão.
- **Alertas por e-mail:** a própria conta recebe um aviso quando:
  - uma rede fica bloqueada por senhas erradas, ou a conta fecha para redes novas (um aviso por sequência);
  - alguém acerta a senha, mas erra o código do autenticador até o fim;
  - um Super Admin ou Admin entra de uma rede nova (outra faixa /24 no IPv4 ou /48 no IPv6), comparada com os logins do último ano;
  - um aparelho é pareado;
  - a verificação em duas etapas é desligada, pela tela ou pela linha de comando.

  O Usuário (atendimento) sem e-mail avisa o dono da conta. Sem e-mail cadastrado, nada é enviado. Os avisos usam a fila do `mailer` e nunca levam senha, código ou token.
- **Contas:** uma conta nunca acessa dispositivos de outra; só o superadmin vê todos. Ações sensíveis ficam na auditoria, sem senhas nem tokens.

### Limitações atuais

- Sem e-mail, o cadastro revela se um nome de usuário já existe. O limite de tentativas reduz esse risco, mas não o elimina.
- O limite por IP não segura uma rede grande de robôs. Antes de abrir o cadastro ao público, avalie proteção adicional no proxy.
- Os dados, incluindo GPS, não são cifrados campo a campo. Cifre o disco da VPS e os backups.
- O tempo real roda em um único processo da `api`.

## Backup do banco

O backup se configura e acompanha na página **Backup** do painel (só Super Admin), e quem faz o trabalho é o contêiner `backup`. Ele não tem acesso ao Docker nem porta publicada: a `api` fala com ele pela rede `backend`, com o `BACKUP_API_KEY`.

- **O que vai:** o dump do banco (`pg_dump -Fc`), os papéis (`pg_dumpall --globals-only`, sem as senhas) e uma cópia do `.env`.
- **Cifra:** tudo é cifrado com o [age](https://age-encryption.org) para a **chave pública** configurada, antes de tocar o disco. A chave privada fica só com o dono (num gerenciador de senhas): nem o servidor abre os backups. O botão "Gerar chaves" cria o par e mostra a privada uma única vez; dá também para colar a pública de um par próprio (`age-keygen`).
- **Conferência:** o mesmo fluxo do dump passa pelo `pg_restore --list`; sem tabelas com dados, nada é trocado.
- **Retenção:** diários, semanais (domingo) e mensais (dia 1º), por padrão 7, 4 e 6, em `/usr/local/obdBackup` (`BACKUP_DATA_DIR`). O `ULTIMO_OK` dessa pasta é o que o monitor do servidor confere.
- **Cofre:** a pasta é espelhada pelo `rclone` no Backblaze B2 ou em qualquer armazenamento compatível com S3. O `--max-delete 20` impede que uma pasta local vazia apague o remoto. Depois de cada envio, o `rclone check` confere que tudo chegou igual.
- **Trava (Object Lock):** no B2, o painel confere depois de cada envio se o bucket continua com a trava padrão em modo Compliance e com pelo menos os dias pedidos. Sem a trava, o backup segue, mas vai um e-mail aos Super Admins.
- **Teste mensal:** no primeiro backup a partir do dia 2, o dump mais novo é baixado do cofre e a soma (SHA-256) é comparada com a daqui. A restauração completa fica para o dono, de tempos em tempos, com a chave privada (pela própria página, na homologação).
- **Avisos:** falhas vão por e-mail aos Super Admins (fila do `mailer`). Com o aviso externo configurado na página (Healthchecks.io ou outro, de preferência em **outra** máquina), o serviço recebe `/start` no começo e `/0` ou `/1` no fim, e avisa se o backup não rodar. O endereço do aviso funciona como senha e nunca sai do contêiner.
- **Configuração:** guardada só no volume do contêiner (`BACKUP_CONF_DIR`, padrão `/var/lib/obd-backup`, fora da pasta do projeto: se ela for copiada para a nuvem, a chave do cofre não vai junto), fora do banco: a restauração não leva o destino nem as chaves. A chave do cofre entra pela página e nunca volta para ela.

### Instalação

```bash
# No .env: BACKUP_API_KEY (openssl rand -hex 32). As pastas são do uid 1000:
sudo install -d -m 700 -o 1000 -g 1000 /usr/local/obdBackup /var/lib/obd-backup
# O contêiner lê o .env para guardar uma cópia cifrada (o dono continua o root):
sudo chgrp 1000 .env && sudo chmod 640 .env
docker compose up -d --build backup api web
```

No cofre (exemplo do Backblaze B2):

1. Crie um bucket privado só para o backup, com **Object Lock** ligado e a trava padrão em **Compliance**, por exemplo de 30 dias. Em Compliance, nem o dono da conta encurta a trava nem apaga um arquivo antes do prazo.
2. Nas regras de ciclo de vida do bucket, guarde as versões antigas por um dia a mais que a trava (31 dias), para o espaço não crescer sem fim.
3. Crie uma chave de aplicação **só para esse bucket**, com leitura e gravação.
4. Na página Backup: armazenamento, bucket, pasta, ID da chave e chave; gere as chaves (ou cole a pública); ligue o backup automático e o horário.

### Restaurar

Na página Backup: escolha um backup da lista (deste servidor ou do cofre) ou envie um arquivo `.dump.age`, e informe a chave privada. Os backups antigos, feitos com frase (`.dump.gpg`), restauram com a frase.

1. A chave é conferida antes de mexer em qualquer coisa.
2. O estado atual vai para `antes-de-restaurar/` (guarda os 3 últimos).
3. O banco do backup é criado ao lado do atual (`<banco>_restauracao`) e, só depois de conferido, os dois trocam de nome. O atual fica guardado como `<banco>_antes`, e o botão **Desfazer** o traz de volta.
4. A API aplica as migrações da versão em uso, se o backup for de uma versão mais velha.
5. Usuários, sessões e configurações passam a ser os do backup: entre de novo com o usuário e a senha daquele dia.

A chave só passa pela memória e por um arquivo temporário do contêiner, apagado no fim. Nunca vai à auditoria, ao banco nem ao registro.

**Servidor novo** (recuperação de desastre): suba o painel com um `.env` novo e entre com o Super Admin inicial (`ADMIN_USERNAME` e `ADMIN_PASSWORD`). Na página Backup, configure o cofre, carregue a lista do cofre e restaure com a chave privada. Se a página avisar que a `TOTP_ENCRYPTION_KEY` do backup é outra, o 2FA das contas restauradas só abre com a antiga: decifre o `.env` do backup (`age -d -i chave.txt obd-AAAA-MM-DD.env.age`), copie o valor para o `.env` novo e rode `docker compose up -d`. Os mapas não entram no backup: baixe-os de novo pela página Mapas.

**Sem o painel** (o contêiner `backup` decifra; a chave entra pela entrada padrão):

```bash
docker compose stop api worker web mailer
F=diario/obd-AAAA-MM-DD.dump.age
docker compose exec -T db dropdb -U obd_owner obd
docker compose exec -T db createdb -U obd_owner obd
cat chave.txt | docker compose run --rm -T --no-deps --entrypoint sh backup -c 'cat > /tmp/k; age -d -i /tmp/k "/backups/$0"' "$F" \
  | docker compose exec -T db pg_restore -U obd_owner -d obd --exit-on-error
docker compose start api worker web mailer
```

## Monitor do servidor

`scripts/monitor-servidor.sh` roda pelo cron a cada 10 minutos e avisa os Super Admins por e-mail, pela mesma fila do painel (não precisa de SMTP no servidor), quando:

- o disco passa de 85 % de uso (`/`, diretório do Docker e pasta dos backups);
- a memória disponível fica abaixo de 10 %;
- algum contêiner do painel para, fica reiniciando ou com a saúde ruim;
- o último backup bem-sucedido tem mais de 26 h.

Cada problema avisa ao aparecer e repete no máximo a cada 6 h enquanto durar. Quando normaliza, sai um aviso de "normalizado". O estado fica em `/var/lib/obd-monitor`, e o aviso só é marcado como enviado depois que a fila aceita (com o banco fora do ar, ele tenta de novo na próxima rodada). Os limites mudam por variável (`DISCO_LIMITE`, `MEMORIA_MIN`, `BACKUP_MAX_HORAS`, `REPETIR_HORAS`), e `SEM_ENVIO=1` só mostra o resultado.

```cron
*/10 * * * * /bin/bash /caminho/server/scripts/monitor-servidor.sh >> /var/log/obd-monitor.log 2>&1
```

**Aviso de fora do servidor (opcional):** o mesmo esquema do backup (veja "Aviso de fora do servidor" na seção do backup). Crie no serviço de healthcheck um check com período de 10 min e tolerância de 15 min, e ponha a URL num arquivo de configuração do monitor:

```bash
sudo install -d -m 700 /etc/obd-monitor
sudo sh -c 'umask 077; echo "HC_URL_MONITOR=https://<serviço>/ping/<id-do-check>" > /etc/obd-monitor/monitor.conf'
```

O `monitor-servidor.sh` lê `/etc/obd-monitor/monitor.conf` se ele existir (outro caminho pela variável `CONF`) e manda `/start` e `/<código de saída>` a cada rodada. O código é 1 quando o aviso não entrou na fila do painel (banco fora do ar): o serviço externo avisa mesmo que o e-mail do painel não saia. Sem a variável, nada muda.

## Homologação

Um segundo painel no mesmo servidor, para testar uma versão (migrações, atualização de dependências, mudança grande) antes de ela chegar à produção. Quem cuida é o `scripts/homologacao.sh`:

- **Isolamento:** projeto do Compose `obd-homolog`, com contêineres, redes, imagens e banco próprios. A faixa da rede `routing` muda pelo `ROUTING_SUBNET`.
- **Cópia separada do código:** roda de um git worktree em `<repo>-homolog`. Trocar a versão da homologação nunca mexe na pasta da produção.
- **Acesso só pelo túnel SSH:** fica em `127.0.0.1:28480`, sem Nginx e sem HTTPS (por isso o `ALLOW_INSECURE_COOKIE=true`):

  ```bash
  ssh -L 28480:127.0.0.1:28480 <servidor>     # depois abra http://localhost:28480
  ```
- **Sem e-mail:** a homologação não tem SMTP. Alertas e redefinições ficam na fila e somem em um dia.
- **Configuração:** em `/etc/obd-homolog/homolog.env`, fora do Git, com segredos próprios. A chave do 2FA é a da produção, para o login com 2FA funcionar com os dados copiados.
- **Backup próprio:** pastas em `/var/lib/obd-homolog/backup` e `backup-conf`, criadas pelo `subir`; a página Backup da homologação serve para testar uma restauração completa.

```bash
sudo scripts/homologacao.sh preparar             # uma vez: cria a configuração
sudo scripts/homologacao.sh subir                # master; ou uma ref, ex.: origin/feat/x depois de um git fetch
sudo scripts/homologacao.sh copiar-producao      # banco da homologação = backup mais recente da produção (pede a chave privada)
sudo scripts/homologacao.sh estado
sudo scripts/homologacao.sh parar                # o banco da homologação fica
```

O `copiar-producao` usa o backup mais recente da produção (pasta `diario/`), nunca o banco da produção ao vivo: assim ele também prova que o backup restaura. Pede a chave privada (ou a frase, nos `.gpg` antigos) sem mostrar nem guardar, decifra dentro da imagem do backup da homologação, sem rede, e apaga da cópia as sessões, os desafios de 2FA, os links e os e-mails pendentes. Depois dele, o login é o mesmo da produção. O `subir` seguinte aplica nesse banco as migrações da versão em teste.

## Testes

Precisam de um PostgreSQL descartável, porque **o banco indicado é apagado a cada execução**:

```bash
docker run -d --rm --name obd-test-db -e POSTGRES_PASSWORD=teste -e POSTGRES_DB=obd_test \
  -p 127.0.0.1:55432:5432 postgres:17-alpine
export TEST_DATABASE_URL=postgres://postgres:teste@127.0.0.1:55432/obd_test
(cd api && npm ci && npm test)
(cd web && npm ci && npm test)
```
