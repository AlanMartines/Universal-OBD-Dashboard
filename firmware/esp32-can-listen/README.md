# esp32-can-listen

Escuta passiva da rede CAN com ESP32 clássico (DevKit de 30 pinos), na velocidade da rede do carro, achada sozinha (da 3.1 em diante; até a 3.0, sempre 50 kbit/s). Manda os quadros pela USB e pelo Bluetooth clássico, no mesmo formato do `arduino-can-listen`. Por isso, o `roteiro.py` e o `can_capture.py` funcionam com ele pela USB.

Só escuta: o TWAI fica em Listen-Only, sem fila de transmissão, e o TX do transceptor fica preso no nível recessivo.

## Versão 3.3: erros da rede classificados

Desde 23/12, cada viagem passou a mostrar de 0 a 3 erros de barramento, sem nenhum quadro perdido. Para saber se é ruído na recepção em um fio (ventoinha, compressor do ar, partida) ou outra coisa, a 3.3 diz de que tipo é cada erro:

- A cada alerta de erro, o firmware lê o registrador de captura do erro do controlador (ECC, só leitura; o driver não o lê depois de iniciar): tipo (bit, forma, enchimento ou outro), direção e segmento do quadro. O modo só escuta não muda.
- Na `# saude`: `erro_bit`, `erro_forma`, `erro_stuff` e `erro_outro` (desde o início da escuta), e `erro_seg` e `erro_dir` do último erro.
- Linha nova `# erro_can tipo=stuff dir=rx seg=8 total=3`, no máximo uma por segundo. Ela fica gravada no diagnóstico do app, com a hora, para cruzar com o que o carro fazia.
- O `alertas_erro` continua contando leituras de alerta (uma rajada de erros conta uma); o total real é o `erros=` da `# stats`. No modo só escuta o `rx_rec` fica sempre em 0 (os contadores de erro do controlador ficam parados).

As linhas antigas não mudam. Vai pelo app, como a 3.2.

## Versão 3.2: descanso só com a rede parada

Numa viagem com a 3.0, o ESP32 entrou em descanso duas vezes com o motor ligado e a rede cheia de quadros, e a escuta ficou cerca de 9 s sem ler em cada uma. O supervisor lia o relógio e, logo depois, o instante do último quadro; se a tarefa do CAN recebia um quadro entre as duas leituras, esse instante ficava 1 ms na frente, e a conta sem sinal dava cerca de 49 dias sem rede.

- A conta agora passa por `passouDesde()`: um instante na frente do relógio vale zero. O prazo da senha do Bluetooth, que tinha a mesma conta, também usa essa função.
- O teste `tools/can-capture/test_firmware_tempo.py` tira a função do `.ino` e a confere no computador.

As linhas são as mesmas da 3.1. Da 2.9 em diante, a 3.2 vai pelo app.

## Versão 3.1: velocidade automática da rede

Até a 3.0, a escuta ficava sempre em 50 kbit/s, a velocidade da rede do painel do Uno. A 3.1 acha a velocidade sozinha, sempre em listen-only: o TWAI não manda ACK nem quadro de erro, e nada é transmitido durante a procura.

- **Lista:** 500, 250, 125, 100, 95,2, 83,3, 50 e 33,3 kbit/s (tabela `VELOCIDADES`), todas com 20 quanta e o ponto de amostragem em 80 %, como as do driver.
- **Começo:** pela última que deu certo, gravada na NVS (área `escuta`, chave `vel`); na primeira vez, 50 kbit/s. Sai `# velocidade procurando`.
- **Decisão, a cada janela de 1,5 s (`VEL_JANELA_MS`):**
  - com pelo menos 3 quadros válidos e não mais erros que quadros, fica nela e grava (`# listen-only 50 kbps auto`);
  - rede quieta (sem quadro e sem erro, carro dormindo) não ensina nada: continua onde está;
  - atividade com erros e sem quadros: passa para a próxima da lista.
  O CRC de cada quadro é conferido pelo próprio TWAI: na velocidade errada não chegam quadros válidos.
- **Rede que muda:** já na velocidade achada, 5 s só com erros e nenhum quadro (`VEL_PERDIDA_MS`) recomeçam a procura.
- **Fixar pelo app:** `VELOCIDADE <kbps>` (com a senha aceita; por exemplo `VELOCIDADE 33.3`) fixa uma da lista e não procura mais; `VELOCIDADE AUTO` volta à procura. Fica na NVS (chave `vel_fixa`). Respostas: `# velocidade fixa 33.3 kbps`, `# velocidade automatica` ou `# velocidade erro motivo=valor`. O comando só muda como o ESP32 escuta: nada sai para a rede. No app, fica em *Ajustes → Conexões → Escuta CAN → Velocidade da rede*.
- **Na `# saude`:** `kbps=50 vel=auto` (`fixa` ou `procurando`).

No Uno, a primeira janela já acha os 50 kbit/s. Com a 3.0 no ESP32, a 3.1 vai pelo app.

## Versão 3.0: LEDs da atualização pelo app

- Enquanto recebe e grava a versão nova, o LED tricolor alterna azul e verde, meio segundo cada (o azul da placa acende junto com o azul).
- Se a atualização falhar (`# ota erro`), o vermelho fica aceso por 5 segundos e os LEDs voltam ao estado normal; a versão que estava rodando continua.
- Se a versão gravada pelo app não subir e o ESP32 voltar sozinho para a anterior, o mesmo vermelho acende por 5 segundos logo ao ligar, uma vez só.

As linhas são as mesmas da 2.9. Com a 2.9 no ESP32, a 3.0 vai pelo app. Com a mesma versão no ESP32 e no app, o app pergunta antes de gravar de novo.

## Versão 2.9: atualização pelo app sem perder bytes

Na primeira atualização pelo app num ESP32 de verdade (2.7 → 2.8), o envio parava no meio ("O ESP32 parou de responder durante a gravação"). A biblioteca BluetoothSerial do pacote esp32 guarda o que chega numa fila de 512 bytes e descarta o que não cabe, sem avisar; com blocos de 4 KB, às vezes parte de um bloco se perdia, e o ESP32 ficava esperando bytes que não vinham.

- A 2.9 recebe os bytes direto da biblioteca (`bt.onData`) numa área própria de 8 KB, maior que um bloco inteiro. A atualização e os comandos (`SENHA`, `SENHA-NOVA`, `OTA`) leem dela.
- Antes de `# ota pronto`, o ESP32 espera esvaziar o que já estava na saída (até 2 s), e, durante a atualização, a resposta que o Bluetooth recusar é tentada de novo.
- A cada conexão nova, o que sobrou da anterior é descartado antes de pedir a senha.
- A `# saude` ganha `bt_rx_perdidos=` (bytes que não couberam na área nova; o normal é 0).

**Para sair da 2.7 ou da 2.8, grave a 2.9 pelo cabo** (passos em [Gravar](#gravar)): a recepção delas tem o defeito, e a atualização pelo app pode parar no meio. Da 2.9 em diante, as atualizações vão pelo app.

## Versão 2.8: correção do BMP180

Da 2.3 à 2.7, o BMP180 às vezes mandava picos de temperatura (50 a 90 °C) e de pressão (980 a 1.080 hPa) no meio das leituras normais, e o app mostrava a altitude errada (até centenas de metros abaixo do nível do mar). A causa estava no prazo da conversão: ele contava do começo da volta da tarefa dos sensores, mas o pedido ao BMP180 só saía depois de esvaziar o FIFO do LSM6DS3 e de ler a bússola. Na volta seguinte, a leitura às vezes chegava antes do fim da conversão, e a temperatura saía com o registro ainda cheio da pressão anterior; compensada por essa temperatura, a pressão subia junto.

- O prazo agora conta do instante do pedido, e a leitura só acontece depois que o próprio sensor zera o bit Sco (registro `0xF4`, bit 5), o sinal de conversão terminada.
- Medida fora da faixa do sensor (−40 a 85 °C, 300 a 1.100 hPa) não entra na média.
- A `# saude` ganha `bmp_descartes=` (medidas descartadas desde que o ESP32 ligou; o normal é 0).

As linhas são as mesmas da 2.7.

## Versão 2.7: senha do Bluetooth

O pareamento do Android continua sem PIN: o pacote esp32 vem com o pareamento seguro (SSP), que já cifra o enlace, e
não deixa pedir um PIN fixo. A senha é pedida na própria conexão. Logo que ela abre, o ESP32 manda só
`# senha pedida v=2.7`; quadros, sensores, saúde e a atualização pelo app só saem depois da senha certa.

```text
# senha pedida v=2.7        (ESP32, ao conectar)
SENHA 1234                  (app)
# senha ok senha=padrao     (daí em diante, as linhas de sempre)
SENHA-NOVA minhaSenha9      (app, só com a senha aceita)
# senha trocada senha=propria
# saude v=2.7 ... ota_voltou=0 senha=propria
```

- **Senha:** de 4 a 16 letras ou números. A de fábrica é `1234`; o app avisa enquanto ela não for trocada (em Ajustes,
  no cartão da escuta CAN) e o painel mostra se é a de fábrica ou uma própria (nunca a senha).
- **Senha errada:** `# senha errada` e a conexão cai. Sem a senha certa em 10 s, a conexão também cai, para ninguém
  ocupar a vaga do app. A cada 5 erradas seguidas, o ESP32 recusa por um tempo que dobra (1 min, 2 min... até 1 h):
  `# senha espera s=<segundos>`.
- **Esqueceu a senha:** pelo cabo USB, num monitor serial a 500000 baud, mande `SENHA-PADRAO` (com Enter). O ESP32
  responde `# senha padrao` e volta a aceitar `1234`. A USB não pede senha: quem chega ao cabo já tem o ESP32 na mão.
- **Terminal no celular** (Serial Bluetooth Terminal e parecidos): mande `SENHA <senha>` logo depois de conectar.
- O app só manda a senha depois de ver `# senha pedida` na mesma conexão; o ELM327 nunca manda essa linha, então nada
  vai a ele. Com firmware até a 2.6, a linha não vem e o app não manda nada.
- A senha fica na flash do ESP32 (área NVS): a atualização pelo app e a gravação pelo cabo não a apagam (só a opção "Erase All Flash Before Sketch Upload" do IDE, que volta tudo para a de fábrica).

## Versão 2.6: atualização pelo app

A 2.6 pode ser gravada pelo app, pelo Bluetooth, sem tirar a placa do carro. As linhas que já existiam não mudam; a `# saude` ganha campos no fim.

- **Partição nova:** *Minimal SPIFFS (1.9MB APP with OTA/190KB SPIFFS)*, com duas áreas de programa de 1,875 MB. A versão nova é gravada na área livre, sem apagar a que está rodando. **A troca de partição exige uma última gravação pelo cabo** (ver [Gravar](#gravar)); depois, as próximas podem ir pelo app. A área de configurações (NVS) e a do core dump ficam no mesmo lugar.
- **Só firmware assinado:** o app manda `OTA <tamanho> <sha256> <assinatura>` e a imagem em blocos de 4 KB. O ESP32 confere o SHA-256 e a assinatura ECDSA P-256 com a chave pública do projeto (`OTA_CHAVE_PUBLICA`, no `.ino`) antes de trocar de versão. Uma imagem de outra origem é recusada (`# ota erro motivo=assinatura`) e a versão atual continua.
- **Volta automática:** a versão nova começa "pendente" e só é marcada como boa depois de 30 s rodando (linha `# ota confirmada`). Se ela travar, cair no cão de guarda ou a escuta não iniciar antes disso, o bootloader volta sozinho para a anterior, que passa a dizer `ota_voltou=1`. O cabo continua valendo como último recurso.
- **Desempenho:** no uso normal nada muda; o supervisor só junta o que chega pelo Bluetooth e procura a linha `OTA`. Durante a gravação (cerca de 1 a 2 minutos), quadros e sensores não saem.
- **Nada vai à rede CAN:** o comando só grava a flash do próprio ESP32; o TX do transceptor continua preso no nível recessivo.

```
# saude v=2.6 ... rx_rec=0 ota=1 particao=app0 ota_estado=ok ota_voltou=0
# ota pronto bloco=4096
# ota recebido=4096
# ota verificado
# ota reiniciando
# ota erro motivo=sha
# ota confirmada
```

Motivos de erro: `cabecalho`, `particao`, `tamanho`, `gravacao`, `tempo` (15 s sem bytes ou o app desconectou), `sha`, `assinatura` e `imagem`.

### A chave de assinatura

- A chave privada (ECDSA P-256, PEM) fica fora do repositório. No servidor do projeto, em `/etc/obd-firmware/assinatura-firmware.pem` (só o root lê). No GitHub, no segredo **`FIRMWARE_SIGNING_KEY`** do ambiente `android-release`, com o conteúdo do `.pem` inteiro (das linhas `-----BEGIN` a `-----END`).
- O fluxo de release compila o firmware, roda `empacotar.sh` (assina e confere com a chave pública do `.ino`) e põe o `.bin` e o `.json` em `app/src/main/assets/firmware/`, dentro do APK. O release também publica os dois arquivos (`esp32-can-listen-vX.Y.Z.bin` e `.json`).
- Sem o segredo, o release para com um erro. Uma chave trocada falha no `empacotar.sh`, antes de chegar ao ESP32.
- Para trocar a chave: gere outra, troque `OTA_CHAVE_PUBLICA`, grave essa versão (pelo app, ainda assinada com a chave antiga, ou pelo cabo) e só então troque o segredo.

Na bancada, para testar sem o release:

```
arduino-cli compile --profile esp32 --output-dir /tmp/fw firmware/esp32-can-listen
firmware/esp32-can-listen/empacotar.sh /tmp/fw/esp32-can-listen.ino.bin /etc/obd-firmware/assinatura-firmware.pem app/src/main/assets/firmware
```

### Tamanho

A 2.6 tem cerca de 1,27 MB (64 % da área). Se um dia o programa passar de 1,875 MB, o `empacotar.sh` e a compilação param com um erro. Aí a saída é voltar ao Huge APP: o firmware deixa de dizer `ota=1`, o app deixa de oferecer a atualização e a gravação volta a ser só pelo cabo.

## Versão 2.5

A 2.5 ajuda a investigar travamentos. As linhas que já existiam não mudam (a `# inicio` só ganha campos no fim); a linha nova, `# falha`, só sai depois de um travamento.

- **Identidade do build na linha `# inicio`:** `elf` (os 8 primeiros hex do SHA-256 do ELF compilado), `idf` (versão do ESP-IDF) e `core` (versão do pacote Arduino). `motivo` e `adc_cal` ficam como estavam; o app lê os campos por `chave=valor`:

```
# inicio motivo=travamento adc_cal=efuse_tp elf=1a2b3c4d idf=v5.1.4-972-g632e0c2a9f-dirty core=3.0.7
```

- **Linha `# falha`**, logo depois da `# inicio`, quando a flash guarda o core dump de um travamento (pânico, exceção, `abort()`). O pacote esp32 3.x grava o core dump na área `coredump` da partição Huge APP a cada pânico; a 2.5 lê o resumo dele no início:

```
# falha tarefa=can pc=0x400d1234 bt=0x400d1234,0x400d5678,0x40089abc elf=1a2b3c4d
```

  - **tarefa:** a tarefa do FreeRTOS que travou (`can`, `sensores`, `saida`, `loopTask`, `IDLE0`...); um caractere fora de letras, números, `.`, `-` e `_` vira `_`.
  - **pc:** o endereço da instrução que travou.
  - **bt:** o backtrace (até 16 endereços, separados por vírgula, sem espaço).
  - **elf:** os 8 primeiros hex do SHA-256 do ELF do programa que travou. Confira com o `elf=` da `# inicio`: se forem iguais, o travamento foi neste mesmo build.
  - Campo que o resumo não trouxer fica de fora.

  Depois de sair, o core dump é apagado da flash (cerca de 1 s, antes de a escuta da rede começar), para não repetir a cada início. No início o app ainda não está conectado, então a linha só sai pela USB; por isso ela fica guardada na memória RTC (que sobrevive ao descanso e aos reinícios, mas não à falta de energia) e sai de novo nas **3 conexões seguintes** do app pelo Bluetooth.

### Decodificar o backtrace

O backtrace só faz sentido com o **mesmo** `.elf` que foi gravado (o `elf=` da `# falha` tem que bater com o SHA do arquivo). Guarde o `.elf` de cada build gravado no carro: na Arduino IDE, *Sketch → Exportar binário compilado*; no arduino-cli, `--build-path` ou `--export-binaries` (o arquivo é `esp32-can-listen.ino.elf`). Para conferir o SHA: `sha256sum esp32-can-listen.ino.elf | cut -c1-8`.

```
xtensa-esp32-elf-addr2line -pfiaC -e esp32-can-listen.ino.elf 0x400d1234 0x400d5678 0x40089abc
```

O `xtensa-esp32-elf-addr2line` vem com o pacote esp32, em `packages/esp32/tools/esp-x32/<versão>/bin/` (na pasta `~/.arduino15` ou na do arduino-cli). Cada endereço vira função, arquivo e linha.

Para testar na bancada: um `abort()` provisório no `loop()` trava o ESP32; no reinício seguinte saem `# inicio motivo=travamento ...` e a `# falha`.

## Versão 2.4

A 2.4 acrescenta duas medidas. As linhas que já existiam não mudam; a linha nova, `# partida`, é lida pelo app desde a 0.9.117 (as versões antigas a ignoram).

- **Linha `# partida`**, uma por tentativa de partida. As linhas da última partida se repetem a cada 10 s (o app pode ter conectado depois dela); o app ignora as repetidas:

```
# partida menor=9.87 pico=8.95 duracao=0.85s recupera=1.60s antes=12.48
```

  - **menor:** a menor média de 100 ms durante a partida (a tensão sustentada, a que diz da bateria).
  - **pico:** a menor leitura de 10 ms (o tranco do motor de partida engatando; numa bateria boa, 7 a 9 V).
  - **duracao:** quanto tempo a tensão ficou baixa, com o motor de partida girando.
  - **recupera:** quanto tempo depois da partida o alternador começou a carregar; `-1` se não carregou em 10 s (o motor não pegou ou o alternador não carrega). Uma nova tentativa antes de carregar sai como outra linha.
  - **antes:** a tensão logo antes da partida.

  Os limites são relativos à tensão de antes (começa com a média de 100 ms 1,5 V abaixo dela, acaba quando volta a 0,7 V dela, carga a 0,6 V acima), então valem com qualquer fator de calibração (o app aplica o fator da bateria em cima). Só procura partida com o alternador parado.
- **Contadores do driver da rede na linha `# saude`:** `rx_fila` (quadros perdidos com a fila cheia ou descartados pela correção da errata do ESP32), `rx_estouro` (estouro da FIFO do controlador) e `rx_rec` (contador de erros de recepção agora, de 0 a 255). Os dois primeiros contam desde que a escuta começou (ou reiniciou). O `perdidos` do `# stats` continua a soma de tudo.

Sobre a errata do controlador CAN (TWAI) do ESP32: depois de um erro de bit ou de enchimento, o quadro seguinte pode chegar corrompido (errata 3.13 da Espressif). O driver que vem no pacote esp32 3.0.x já é compilado com as correções ligadas (`CONFIG_TWAI_ERRATA_FIX_RX_FRAME_INVALID`, `..._RX_FIFO_CORRUPT`, `..._BUS_OFF_REC` e `..._LISTEN_ONLY_DOM`): ao detectar o caso, ele reinicia o controlador e descarta o quadro. O firmware não precisa descartar de novo; o `rx_fila` mostra quantas vezes isso aconteceu.

## Versão 2.3

A 2.3 deixa as medidas dos sensores mais limpas. As linhas que já existiam saem no mesmo formato (o app atual lê tudo igual), e há uma linha nova, `# imu2`, que o app atual ignora.

- **LSM6DS3 a 208 Hz, pelo FIFO do sensor:** a média de 200 ms usa todas as amostras do bloco (cerca de 42), com o filtro anti-falseamento do chip em 50 Hz. Na 2.2 eram 10 leituras soltas de um sensor a 104 Hz, e a vibração do motor "dobrava" para dentro da média (falseamento: na lenta, o ruído subia de 3 para 13 mg). As fontes de cada registrador (folha de dados do LSM6DS3 e nota AN4650) estão comentadas no código.
- **gx, gy e gz com 3 casas** na linha `# lsm6ds3` (o resto da linha é igual).
- **Linha `# imu2`**, logo depois de cada `# lsm6ds3`, do mesmo bloco de 200 ms:

```
# imu2 n=42 temp=31.25 xmin=-0.123 xmax=0.456 ymin=-0.100 ymax=0.200 zmin=0.800 zmax=1.200 xsd=0.012 ysd=0.010 zsd=0.030
```

  - **n:** amostras do bloco.
  - **temp:** temperatura do próprio chip, em °C (serve para corrigir o desvio do giroscópio com o calor).
  - **xmin a zmax e xsd a zsd:** menor, maior e desvio padrão da aceleração em cada eixo do bloco, em g, nos mesmos eixos de ax, ay e az.
- **Bússola QMC5883L a 50 Hz de verdade:** a 2.2 configurava 200 Hz. Agora o firmware lê quando o chip avisa que há dado novo e descarta a leitura com estouro da faixa.
- **BMP180:** a pressão é medida 4 vezes por segundo (a temperatura, uma vez por segundo), e sai a média a cada 1 s, com 2 casas: `# bmp180 temp=24.31C pressao=1013.27hPa`. Na 2.2 saía uma medida a cada 5 s, com 1 casa (0,1 hPa equivale a cerca de 0,85 m de altitude).
- **Bateria:** cada leitura é a mediana de 7 conversões, o que tira os picos do rádio do Bluetooth. Média, mínimo, repouso e menor seguem iguais.
- **Calibração do ADC na linha de início:** `# inicio motivo=energia adc_cal=efuse_tp`. `efuse_tp` (dois pontos gravados na fábrica) é a melhor; `efuse_vref` usa a referência medida; `padrao` quer dizer chip sem calibração gravada (a referência real varia de 1000 a 1200 mV entre chips; aí, calibre no app).

O barramento I2C fica mais ocupado: cerca de 35 % do tempo a 100 kHz (era perto de 10 %), quase tudo do FIFO do LSM6DS3.

## Versão 2.2

A 2.2 muda só o envio pelo Bluetooth e acrescenta medidas na linha `# saude`. As linhas são as mesmas, e o app lê tudo igual.

- **Menos pacotes pelo Bluetooth:** a saída espera até 40 ms para juntar as linhas num bloco de até 990 bytes. A biblioteca BluetoothSerial manda um pacote (até 330 bytes) cada vez que a fila dela esvazia e espera a confirmação do celular antes do próximo. Com um envio pequeno a cada ~10 ms (2.1), quase cada linha virava um pacote, e cada pacote gasta um "crédito" do Bluetooth: os `bt_engasgos` das gravações (mais de mil por viagem, sem perder dados). O atraso a mais é de até 40 ms.
- **Medidas do envio** (dos últimos 10 s, zeradas a cada linha):

```
# saude v=2.2 ... bt_engasgos=12 bt_espera_max=3ms bt_espera_total=40ms bt_envios=250 bt_bytes=27000 bt_falhas=0
```

- **bt_espera_max e bt_espera_total:** quanto o envio esperou a fila do Bluetooth (a maior espera e a soma). Engasgo curto não importa; espera longa, sim.
- **bt_envios e bt_bytes:** blocos e bytes enviados ao celular.
- **bt_falhas:** bytes que a fila do Bluetooth recusou depois de 1 s cheia, perdidos no caminho para o celular. Deve ficar em 0.

O limite da linha passou de 320 para 400 caracteres.

## Versão 2.1

A 2.1 é a 2.0 com mais informação na linha `# saude`, para as gravações explicarem reinícios e falhas do Bluetooth. O resto não muda, e o app lê tudo igual.

```
# saude v=2.1 ligado=600s ... falsos_despertares=0 motivo=energia reinicios_anormais=0 bt_conexoes=1 bt_quedas=0 bt_engasgos=0
```

- **motivo:** por que o ESP32 ligou desta vez: `energia` (recebeu o 12 V), `descanso` (acordou com a rede), `queda_de_tensao`, `cao_de_guarda`, `travamento`, `programa` ou `pino_en` (botão EN ou gravação pela USB). Também sai uma vez no início, como `# inicio motivo=...`.
- **reinicios_anormais:** reinícios por queda de tensão, cão de guarda ou travamento desde que a placa recebeu energia. Uma queda na partida do motor aparece aqui.
- **bt_conexoes e bt_quedas:** quantas vezes o celular conectou e caiu desde que o ESP32 ligou.
- **bt_engasgos:** quantas vezes o envio pelo Bluetooth congestionou (o celular não deu conta). Explica intervalos sem dados nas gravações.

A linha cortada no limite de 320 caracteres agora termina com a quebra de linha (na 2.0, o limite era 200 e a linha cortada perdia a quebra).

## Versão 2.0

A 2.0 manda as mesmas linhas da 1.7 (o app lê tudo igual) e muda o funcionamento por dentro. A 1.7 fica guardada em [`../esp32-can-listen-1_7/`](../esp32-can-listen-1_7/README.md), para voltar se precisar.

| O que mudou | Por quê |
|---|---|
| **Uma tarefa para cada função** (FreeRTOS): rede CAN (a de prioridade mais alta), sensores, saída (a única que escreve na USB e no Bluetooth) e supervisor (LEDs, estatísticas e descanso) | Na 1.7 tudo rodava num laço só: um engasgo do Bluetooth ou a espera de 31 ms do BMP180 atrasavam a leitura da rede, e a fila do TWAI enchia. Eram os 93 a 239 "perdidos" por viagem das gravações de 28/11/2026 |
| **Buffer de saída de 16 KB**, com uma parte reservada para o estado e os sensores | Se o Bluetooth engasgar (é conhecido no SPP do ESP32), só a tarefa de saída espera, e as linhas ficam guardadas. Se o buffer encher, saem primeiro os quadros, contados em "perdidos"; o estado e os sensores não são atropelados |
| **Saída em blocos de até 512 bytes** | Menos envios pequenos pelo Bluetooth, que é o que mais engasga o SPP |
| **BMP180 sem esperar parado:** pede a medida e volta depois | A leitura não segura mais as outras |
| **Sensores em ritmo fixo** (bateria a 100 Hz, LSM6DS3 a 50 Hz, bússola a 20 Hz) | Amostras igualmente espaçadas, sem atraso do resto |
| **Cão de guarda (watchdog):** uma tarefa parada por 20 s reinicia o ESP32 | Nada fica travado para sempre no carro |
| **I2C com tempo-limite e destrave do barramento;** sensor que some é procurado de novo a cada 30 s e volta sozinho (aparece a linha "ok" de novo) | Mau contato num cabo de sensor não derruba os outros nem exige desligar a placa |
| **A rede CAN é vigiada:** se o TWAI sair do estado "rodando", ele é reiniciado, sempre em listen-only | Recuperação sem reiniciar o ESP32 |
| **Descanso mais econômico:** ao acordar, o ESP32 confere se há tráfego de verdade no RX; um ruído isolado não o tira do sono | Na 1.7, qualquer ruído acordava o ESP32 por 2 min, com o Bluetooth ligado |
| **CPU a 160 MHz** (era 240) e **Bluetooth com menos potência** (0 a +3 dBm; o celular fica a 1 ou 2 m) | Menos consumo acordado. Com `CPU_MHZ = 80` economiza mais; teste antes de deixar |

A cada 10 s, junto do `# stats`, sai uma linha de saúde. O app ignora essa linha, mas ela fica nas gravações de diagnóstico:

```
# saude v=2.0 ligado=600s heap_min=150000 buffer_max=3% descartados=0 bt=1 alertas_erro=0 passivo=0 fila_cheia=0 reinicios_can=0 i2c_rec=0 falsos_despertares=0
```

- **buffer_max:** o quanto o buffer de saída chegou a encher. Perto de 100 %, o Bluetooth não está dando conta.
- **descartados:** linhas que não couberam no buffer.
- **alertas_erro, passivo e fila_cheia:** alertas do TWAI (erros na linha, modo de erro passivo, fila de recepção cheia).
- **reinicios_can e i2c_rec:** recuperações da rede CAN e do I2C.
- **falsos_despertares:** quantas vezes um ruído acordou o ESP32 e ele voltou a dormir.

Ajustes no começo do programa: `CPU_MHZ`, `BT_POTENCIA_REDUZIDA`, `WDT_MS`, `SAIDA_TAM` e, como antes, `REST_ENABLED` e `IDLE_MS`.

## Peças: essencial, recomendado e opcional

O app funciona só com o ELM327. Cada peça recomendada acrescenta informação ou deixa os cálculos mais precisos, porque o app cruza as fontes (Sensores → Fontes cruzadas). Sem uma delas, tudo continua funcionando: o firmware avisa "ausente" e o app usa o que houver.

| Nível | Peça | Sem ela |
|---|---|---|
| Essencial | ELM327 | O app não lê o carro. |
| Recomendado | ESP32 com a escuta CAN | Fica só o ELM327, mais lento (linha K), e saem os sensores abaixo. |
| Recomendado | LSM6DS3 (acelerômetro e giroscópio) | O movimento vem dos sensores do celular, menos precisos (o celular mexe no suporte); o percurso sem GPS perde as curvas entre uma leitura e outra. |
| Recomendado | BMP180 (pressão e temperatura) | A altitude vem do barômetro do celular, se ele tiver; sem ele, somem a altitude, a conferência do MAP e a conferência da inclinação. |
| Recomendado | GY-273 (bússola) | Parado ou sem GPS, o rumo vem só da bússola do celular; o percurso sem GPS fica menos certo. |
| Recomendado | Divisor da bateria (R5, R6 e C1) | Sem a tensão em repouso e sem a queda na partida. |
| Opcional | LED tricolor | Sem o aviso visual na tampa; o LED azul do ESP32 continua. |

## Gravar

Faça isto com a placa desligada do carro.

1. Na Arduino IDE, instale o pacote **esp32**, da Espressif (*Ferramentas → Placa → Gerenciador de placas*).
2. Abra `esp32-can-listen.ino` e escolha a placa **ESP32 Dev Module**.
3. Em *Ferramentas → Partition Scheme*, escolha **Minimal SPIFFS (1.9MB APP with OTA/190KB SPIFFS)** (veja abaixo).
4. Grave na placa. Se a IDE ficar parada em `Connecting...`, segure o botão BOOT até a gravação começar.
5. No *Monitor serial* a 500000 baud deve aparecer `# esp32-can-listen 3.3` e, com o carro ligado, `# listen-only 50 kbps auto` (sem rede, fica em `# velocidade procurando`). O pacote testado é o esp32 3.0.7; no 2.x a linha `# inicio` sai sem o `elf=`.

Pelo arduino-cli, o `sketch.yaml` desta pasta fixa o pacote (esp32 3.0.7), a placa e a partição, iguais aos do CI (`.github/workflows/firmware.yml`, que compila os firmwares e passa o cppcheck a cada mudança em `firmware/`):

```
arduino-cli compile --profile esp32 --warnings all --export-binaries firmware/esp32-can-listen
arduino-cli upload --profile esp32 -p /dev/ttyUSB0 firmware/esp32-can-listen
```

### Partição: Minimal SPIFFS

Desde a 2.6, a partição tem duas áreas de programa de 1,875 MB, para a atualização pelo app (ver [Versão 2.6](#versão-26-atualização-pelo-app)). A 2.5 e as anteriores usavam o Huge APP (uma área só, de 3 MB, sem atualização pelo app); passar de uma para a outra só pelo cabo.

- A área de configurações (NVS) e a do core dump ficam no mesmo lugar nos dois esquemas.
- A área de arquivos (SPIFFS) cai para 190 KB; hoje ela não é usada.
- O firmware de diagnóstico da placa (`firmware/diagnostico-placa`) continua no Huge APP. Depois de usá-lo, grave a escuta de novo pelo cabo, com a partição Minimal SPIFFS.
- As opções *8M* e *16M* só valem para placas com essa memória; a ESP32 Dev Module (WROOM-32) tem 4 MB.

A velocidade da rede não é mais fixa no código: desde a 3.1, o firmware procura sozinho entre as velocidades conhecidas (`vel=auto` na linha `# saude`) ou usa a escolhida no app.

## Sensor BMP180 (recomendado)

Temperatura e pressão do lugar onde o módulo fica, no I2C. Serve o módulo GY-68 (com VCC e 3.3V) ou o HW-596 (VIN):

| BMP180 | ESP32 |
|---|---|
| VCC (ou VIN) | 3V3 |
| GND | GND |
| SDA | D25 |
| SCL | D26 |
| 3.3V (só no GY-68) | sem ligação |

Na placa ilhada, o conector do cabo leva o VCC no 5 V: aí use o GY-68, que tem regulador, ligando no pino VCC dele ([placa](../../veiculos/fiat-uno-vivace-2012/placa/README.md)). O D21 e o D22, que são as portas de I2C de costume, ficam com o CAN. A cada 1 s aparece `# bmp180 temp=24.31C pressao=1013.27hPa`, a média de 4 medidas de pressão (firmware 2.3; antes, uma medida a cada 5 s). Sem o sensor, aparece uma vez `# bmp180 ausente` e o resto funciona igual. A leitura é direta, pelas fórmulas do datasheet, então não precisa de biblioteca.

Embaixo do painel, perto do OBD, a temperatura medida é a daquele canto, e o calor do ESP32 e do conversor também chega até o sensor. Para medir a temperatura da cabine, leve o sensor com um cabo de quatro fios para um lugar ventilado e longe do sol direto. A pressão serve como está: o interior do carro não é vedado, então ela acompanha a pressão do lado de fora e a altitude.

## Sensor LSM6DS3 (recomendado)

Acelerômetro e giroscópio de 6 eixos, no mesmo I2C do BMP180 (SDA no D25, SCL no D26). Serve o módulo de 13 × 18 mm que aceita LSM6DS3 ou BMI160 (o firmware lê o LSM6DS3 e o LSM6DS3TR-C). Ele tem regulador:

| Módulo | Liga em |
|---|---|
| VIN | 5 V (na placa ilhada, o pino VCC do conector do LSM6DS3) |
| GND | GND |
| SDA | D25 |
| SCL | D26 |
| CS | 3V3 do próprio módulo (modo I2C) |
| SA0 | GND do próprio módulo (endereço 0x6A) |
| 3V3, OCS, INT1, INT2, SCX, SDX | sem ligação |

O firmware procura o sensor em 0x6A e em 0x6B, guarda as amostras no FIFO do sensor (208 Hz) e, a cada 200 ms, manda a média de todas as amostras do intervalo e o maior desvio da gravidade, seguidos da linha `# imu2` (veja a versão 2.3):

```
# lsm6ds3 ax=0.012 ay=-0.034 az=0.998 gx=0.104 gy=-0.213 gz=0.000 pico=0.15
```

- **ax, ay, az:** aceleração em g (1 g = gravidade), nos eixos impressos no módulo. Parado e deitado, um deles fica perto de 1.
- **gx, gy, gz:** rotação em graus por segundo.
- **pico:** o maior desvio de 1 g no intervalo, em g. Sobe em buracos, lombadas e impactos.

Fica em ±4 g e ±245 °/s, a 208 Hz, com o filtro anti-falseamento em 50 Hz. Ao iniciar aparece `# lsm6ds3 ok em 0x6A (id 0x69)`; sem o sensor, uma vez `# lsm6ds3 ausente`. Um id diferente aparece em `# lsm6ds3 id desconhecido` (por exemplo, um BMI160 está em outro endereço e não é lido). No descanso, o sensor também desliga.

Prenda o módulo firme no carro: solto, ele mede a vibração dele mesmo. Ele pode ficar em qualquer posição: o app aprende sozinho onde é "cima" (com o carro parado) e onde é a frente (nas arrancadas e frenagens, comparando com a velocidade do OBD). Se o módulo mudar de posição, o app percebe com o carro parado e aprende de novo. Com isso, mostra na tela Dinâmica, no histórico e no painel web: a aceleração e a frenagem, a força nas curvas, a inclinação frontal e lateral (horizonte artificial), o giro nas curvas, os buracos e o câmbio P/D/R (a ré sai do sentido da aceleração na arrancada).

Na tela Dinâmica há dois ajustes à mão, que passam a valer no lugar do aprendizado automático (ficam no app; nada vai ao ESP32):

- **Zerar nível:** com o carro parado num piso plano, a gravidade dos próximos 3 s vira o "cima". A frente fica como estava.
- **Calibrar frente:** arma a calibração; na próxima arrancada em linha reta, de 5 a 20 km/h, a direção da aceleração vira a frente. Uma curva ou freada no meio descarta a tentativa e espera a próxima. Tocar de novo cancela.

## Magnetômetro (recomendado, bússola)

Placa GY-273, no mesmo I2C (SDA no D25, SCL no D26). Ela sai de fábrica com um de três chips, e o firmware acha sozinho qual é: QMC5883L (0x0D), QMC5883P (0x2C) ou HMC5883L (0x1E). A placa tem regulador:

| GY-273 | Liga em |
|---|---|
| VCC | 3V3 (ou 5 V) |
| GND | GND |
| SDA | D25 |
| SCL | D26 |
| DRDY | sem ligação |

O QMC5883L mede a 50 Hz; o firmware lê cada medida nova e descarta as que estouram a faixa. A cada 200 ms sai a média do campo magnético, em microtesla, nos eixos impressos no módulo:

```
# mag x=12.3 y=-4.5 z=30.1
```

Ao iniciar aparece `# mag ok qmc5883l em 0x0D` (ou o chip achado); sem o módulo, uma vez `# mag ausente`. No descanso, ele também desliga.

O app calibra a bússola sozinho, pelo rumo do GPS: andando em linha reta, guarda a leitura em cada faixa de 10° do rumo, acha o "ferro" do carro e monta uma tabela de desvio (que já inclui a declinação magnética). Não precisa alinhar o módulo com o carro. Ela fica pronta depois de rodar nas quatro direções (o card de estado mostra o progresso); andando, o rumo vem do GPS, e a bússola vale parado, devagar ou sem sinal. Prenda o módulo firme, longe de fios de força, do alto-falante e de ímãs. Se ele mudar de posição, a bússola percebe (as leituras deixam de bater com as guardadas) e recomeça.

## Tensão da bateria (recomendado, divisor na placa)

Mede a bateria pelo próprio ESP32, sem depender da rede do carro (firmware 1.6; a tensão da partida certa vem do 1.7): a tensão em repouso (antes da partida), a queda na partida e a carga do alternador andando. São três peças na placa, embaixo do RT8272 ([montagem](../../veiculos/fiat-uno-vivace-2012/placa/README.md#divisor-da-bateria)):

| Peça | Liga entre |
|---|---|
| R5 100 kΩ (marrom, preto, amarelo, ouro) | 12 V depois do fusível (IN+ do RT8272) e o D34 |
| R6 20 kΩ (vermelho, preto, laranja, ouro) | D34 e GND |
| C1 100 nF (cerâmico, "104") | D34 e GND |

O D34 só lê (não tem saída) e é do ADC1, o único conversor que funciona com o Bluetooth ligado. 12 V viram 2,00 V no pino; o limite de leitura, cerca de 3,1 V, corresponde a 18,6 V na bateria. Com um R6 de 22 kΩ também funciona: troque o `BAT_DIVISOR` para `(100.0f + 22.0f) / 22.0f`. O divisor consome cerca de 0,1 mA, desprezível mesmo com o carro parado.

O firmware lê a 100 Hz (cada leitura é a mediana de 7 conversões, desde a 2.3) e, a cada segundo, manda:

```
# bateria v=12.63 min=12.41 repouso=12.58 menor=9.87
```

- **v:** média do último segundo.
- **min:** menor valor do último segundo.
- **repouso:** a tensão lida assim que o ESP32 liga (a rede acordou: porta, chave), antes da partida.
- **menor:** a menor média de 100 ms desde que o ESP32 ligou; depois de dar a partida, é a tensão da partida (firmware 1.7; no 1.6 era uma leitura de 10 ms, que pega o pico do motor de partida engatando, de 7 a 9 V mesmo numa bateria boa).

Desde a 2.4, cada partida também sai numa linha `# partida` (menor, pico, duração e recuperação do alternador; ver [Versão 2.4](#versão-24)).

Sem o divisor, aparece uma vez `# bateria ausente`. Se o multímetro discordar, calibre no app (Ajustes → Calibração dos sensores → Tensão da bateria): digita-se o valor do multímetro e o app guarda o fator, sem gravar firmware. O `BAT_AJUSTE` do código fica em 1,0. O app também compara com a tensão da rede do carro e avisa se a diferença passar de 0,5 V.

## LEDs de estado

O LED azul da própria placa do ESP32 (D2) pisca conforme o estado. Um LED tricolor (RGB) externo, opcional, mostra o mesmo com cores:

| Situação | LED azul do ESP32 | LED tricolor |
|---|---|---|
| App não conectado | 1 piscada por segundo | azul, 1 por segundo |
| App conectado, mas a rede CAN sem quadros (carro desligado, fio solto) | 1 piscada por segundo | verde, 1 por segundo |
| Capturando: app conectado e quadro chegando no último segundo | 2 piscadas por segundo | verde, 2 por segundo |
| Erro: o transceptor não iniciou (por 10 s, antes de dormir) | rápido | vermelho, rápido |
| Atualizando pelo app (3.0) | meio segundo aceso, meio apagado | azul e verde alternando, meio segundo cada |
| Atualização que falhou, ou versão nova que não subiu (3.0) | aceso por 5 s | vermelho aceso por 5 s |
| Descanso | apagado | apagado |

As piscadas são curtas (80 ms acesas), para o LED passar a maior parte do tempo apagado. O tricolor usa só as cores puras: azul é "sem app", verde é "com app" (devagar sem dados, dobrado capturando) e vermelho é erro. Num LED transparente, misturas como o amarelo aparecem como dois pontos de cor separados.

**Ligação do LED tricolor.** Um resistor de 220 a 330 Ω em cada cor (vermelho, verde e azul), soldado na perna do LED e coberto com termorretrátil. O comum vai direto, sem resistor.

| Perna do LED | Pino do ESP32 |
|---|---|
| Comum (a perna mais comprida) | D18 |
| Vermelho | TX2 (GPIO17) |
| Verde | RX2 (GPIO16) |
| Azul | D4 |

O D18 faz as vezes de 3,3 V ou de GND. Por isso a ligação é a mesma para os dois tipos de LED, e só muda uma linha no começo do programa:

- **Anodo comum** (o comum é o positivo): `LED_ANODO_COMUM = true`, o padrão (o LED do projeto, conferido com o [`teste-led`](../teste-led/README.md) em 10/11/2026).
- **Catodo comum** (o comum é o negativo): `LED_ANODO_COMUM = false`.

Para descobrir o tipo, use o multímetro na escala de diodo. Com a ponta **preta** no comum e a **vermelha** numa das outras pernas, se a cor acender (fraquinho), é catodo comum. Se só acender com as pontas trocadas, é anodo comum.

Na [placa ilhada](../../veiculos/fiat-uno-vivace-2012/placa/README.md), o LED liga num conector da linha 1, logo acima desses pinos. Para testar antes, dá para ligar com jumpers fêmea direto nos pinos do ESP32, sem esquecer os resistores. Sem LED tricolor, deixe `LED_RGB = true`: os pinos ficam sem efeito. Use `false` para deixá-los livres para outro uso.

Os pinos das cores ficam com a menor corrente de saída do ESP32 (cerca de 5 mA), uma proteção a mais se faltar algum resistor. O D2, o D5, o D12 e o D15 foram evitados, porque mexem na partida do ESP32.

## Modo descanso

O pino 16 do OBD tem 12 V o tempo todo, então o ESP32 pode ficar ligado no carro direto:

- **Para dormir:** passados **2 min sem nenhum quadro** na rede (carro desligado, rede dormindo), aparece `# descanso: rede parada ha 120 s`. O ESP32 então desliga o Bluetooth e o TWAI e entra em sono leve.
- **Para acordar:** o primeiro sinal da rede no RX (chave, porta, alarme) acorda o ESP32. Na 2.0, ele confere por meio segundo se há tráfego de verdade (pelo menos 20 mudanças de nível no RX); se for só um ruído, volta a dormir e conta em `falsos_despertares`. Com tráfego, reinicia do zero e volta a escutar em cerca de 2 s, com `# acordou: atividade na rede CAN`. O app, que tenta reconectar sozinho, volta a receber os quadros.
- **Só escuta:** a rede é que acorda o ESP32. Ele não envia nada para acordá-la.
- **Se a linha do RX estiver presa em nível baixo:** ele não dorme, porque acordaria na hora.
- **Se o TWAI não iniciar:** ele dorme 10 min e tenta de novo, em vez de ficar acordado.

Consumo estimado em 12 V, sem medição:

| Situação | Consumo | Em 48 h |
|---|---|---|
| Acordado, com o Bluetooth | 50 a 70 mA | cerca de 3 Ah |
| Em descanso | 8 a 15 mA, quase tudo do TJA1050, do LED e do regulador da placa | cerca de 0,6 Ah, perto de 1% de uma bateria de 50 Ah |

Para usar na bancada pela USB sem dormir, grave com `REST_ENABLED = false`. O tempo até dormir fica em `IDLE_MS`.

Uso geral: [docs/can-escuta.md](../../docs/can-escuta.md). Ligação de cada carro: [veiculos/](../../veiculos/README.md).
