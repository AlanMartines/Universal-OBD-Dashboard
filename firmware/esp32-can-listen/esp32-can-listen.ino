/*
 * Escuta passiva da rede CAN com ESP32 clássico + transceptor (TJA1050 ou SN65HVD230). Versão 3.3.
 *
 * O controlador TWAI do ESP32 fica em modo Listen-Only: não envia quadros, ACK nem quadros
 * de erro. A fila de transmissão é zero, e este programa nunca chama twai_transmit(). A trava
 * final é física: o TX do transceptor fica preso no nível recessivo, sem ligação com o ESP32.
 *
 * Saída pela USB a 500000 baud e pelo Bluetooth clássico (SPP), uma linha por quadro no
 * mesmo formato slcan do firmware/arduino-can-listen, para usar as mesmas ferramentas:
 *   t1238AABBCCDDEEFF0011   quadro padrão: t + ID (3 hex) + tamanho + dados
 *   T1234567820011          quadro estendido: T + ID (8 hex) + tamanho + dados
 *   r1230 / R123456780      pedido remoto (RTR) recebido
 * Linhas começadas por '#' são mensagens de estado. As linhas são as mesmas da 1.7 (o app lê todas
 * igual); a 2.0 só acrescenta "# saude ...", que o app ignora e as gravações de diagnóstico guardam.
 *
 * Pelo Bluetooth, o programa só aceita quatro comandos: a senha da conexão (2.7), a troca dela, a velocidade da escuta
 * (3.1) e a atualização do próprio firmware pelo app (2.6), esta só com uma imagem assinada pela chave do projeto. Pela
 * USB, só a volta da senha à de fábrica. O resto que chega é ignorado. Nenhum comando chega à rede CAN.
 *
 * O que muda da 1.7 (a 1.7 fica em firmware/esp32-can-listen-1_7, para voltar se precisar):
 * - Cada função na sua tarefa (FreeRTOS), e uma não atrasa a outra:
 *     CAN (prioridade mais alta): recebe os quadros do TWAI e monta as linhas;
 *     sensores: bateria a 100 Hz, LSM6DS3 a 50 Hz e bússola a 20 Hz em ritmo fixo, e o BMP180 sem
 *       travar (pede a medida e volta depois, em vez de esperar 31 ms parado);
 *     saída: a única que escreve na USB e no Bluetooth, em blocos de até 990 bytes (2.2). Se o Bluetooth
 *       engasgar, só ela espera; as outras seguem guardando num buffer de 16 KB;
 *     supervisor (o loop): LEDs, estatísticas e o descanso.
 *   Na 1.7 tudo rodava num laço só: um engasgo do Bluetooth ou a espera do BMP180 atrasavam a leitura
 *   da rede, e a fila do TWAI enchia (os "perdidos" das gravações).
 * - Linhas de estado e dos sensores têm prioridade no buffer: se ele encher, saem primeiro os quadros
 *   (contados em "perdidos"), e uma parte do buffer fica reservada para o estado.
 * - Cão de guarda (watchdog): se uma tarefa travar por WDT_MS, o ESP32 reinicia sozinho.
 * - I2C com tempo-limite e recuperação do barramento travado; um sensor que some (cabo, mau contato)
 *   é procurado de novo a cada 30 s e volta sozinho, com a linha "ok" de novo.
 * - A rede CAN é vigiada: se o TWAI sair do estado "rodando", ele é reiniciado (só escuta, sempre).
 * - Descanso mais econômico: um ruído isolado no RX não acorda mais o ESP32 de vez. Ao acordar, ele
 *   confere se há tráfego de verdade na rede (mudanças de nível no RX); se não houver, volta a dormir.
 * - CPU a 160 MHz (era 240) e potência do Bluetooth menor (o celular fica a 1 ou 2 m): menos consumo.
 *
 * O que muda da 2.0 (linha "# saude" com mais campos; o resto, igual):
 * - motivo: por que o ESP32 ligou desta vez (energia, descanso, queda_de_tensao, cao_de_guarda, travamento...).
 *   reinicios_anormais: quantos reinícios por queda de tensão, cão de guarda ou travamento desde que a placa
 *   recebeu energia (o 12 V do OBD). Assim uma queda na partida ou um travamento aparecem na gravação.
 * - bt_conexoes, bt_quedas e bt_engasgos: conexões e quedas do Bluetooth e quantas vezes o envio engasgou
 *   (o celular não deu conta), para explicar intervalos sem dados nas gravações.
 *
 * O que muda da 2.1 (envio pelo Bluetooth; as linhas são as mesmas):
 * - Blocos maiores e menos pacotes: a saída espera até 40 ms para juntar as linhas num bloco de até 990 bytes.
 *   A biblioteca BluetoothSerial manda um pacote (até 330 bytes) cada vez que a fila dela esvazia e espera a
 *   confirmação do celular antes do próximo; com um envio pequeno a cada ~10 ms, quase cada linha virava um
 *   pacote. Cada pacote gasta um "crédito" do Bluetooth: com menos pacotes, o celular fica sem crédito menos
 *   vezes (os engasgos). Atraso a mais: até 40 ms.
 * - Na linha "# saude", medidas dos últimos 10 s: bt_espera_max (o envio que mais esperou a fila do Bluetooth,
 *   em ms), bt_espera_total (soma das esperas), bt_envios, bt_bytes e bt_falhas (bytes que a fila recusou depois
 *   de 1 s cheia: perdidos no caminho para o celular). Engasgo curto não importa; espera longa ou falha, sim.
 *
 * O que muda da 2.2 (medidas mais limpas dos sensores; as linhas antigas têm o mesmo formato, e o app atual lê tudo):
 * - LSM6DS3 a 208 Hz pelo FIFO do próprio sensor: a média de 200 ms usa todas as amostras (cerca de 42), com o filtro
 *   anti-falseamento de 50 Hz. Na 2.2 eram 10 leituras soltas de um sensor a 104 Hz, e a vibração do motor entrava na
 *   média (falseamento). gx, gy e gz passam a ter 3 casas.
 * - Linha nova "# imu2", logo depois de cada "# lsm6ds3": amostras, temperatura do chip e mínimo, máximo e desvio
 *   padrão de cada eixo do acelerômetro no mesmo bloco. O app atual ignora a linha.
 * - Bússola QMC5883L a 50 Hz de verdade (a 2.2 configurava 200 Hz), lida quando há dado novo; leitura com estouro
 *   da faixa é descartada.
 * - BMP180: pressão a 4 Hz (temperatura a cada 1 s), média e uma linha por segundo com 2 casas (era a cada 5 s, 1 casa).
 * - Bateria: cada leitura é a mediana de 7 conversões (tira os picos do rádio do Bluetooth).
 * - "# inicio" diz a calibração do ADC gravada no ESP32 (adc_cal=efuse_tp, efuse_vref ou padrao).
 *
 * O que muda da 2.3 (duas medidas novas; as linhas antigas não mudam):
 * - Linha nova "# partida", uma por tentativa de partida (repetidas a cada 10 s até a próxima partida, para o app que
 *   conectar depois): a menor tensão sustentada (média de 100 ms), o pico de 10 ms, quanto
 *   tempo a tensão ficou baixa (o motor de partida girando), quanto tempo depois dela o alternador começou a carregar
 *   (recupera=-1 se não carregou em 10 s: o motor não pegou ou o alternador não carrega) e a tensão de antes. Os limites
 *   são relativos à tensão de antes (queda de 1,5 V, volta a 0,7 V dela, carga a 0,6 V acima), então valem com
 *   qualquer fator de calibração da bateria; só procura partida com o alternador parado.
 * - Na linha "# saude", os contadores do driver da rede (desde que a escuta começou ou reiniciou): rx_fila (quadros
 *   perdidos com a fila cheia ou descartados pela correção da errata do ESP32: o driver da Espressif já vem com as
 *   correções TWAI_ERRATA_FIX_* ligadas e reinicia o controlador quando um quadro chega corrompido depois de um erro),
 *   rx_estouro (estouro da FIFO do controlador) e rx_rec (contador de erros de recepção agora, 0 a 255).
 *
 * O que muda da 2.4 (diagnóstico de travamentos; as linhas antigas não mudam):
 * - "# inicio" ganha a identidade do build: elf (8 primeiros hex do SHA-256 do ELF), idf (versão do ESP-IDF) e core
 *   (versão do pacote Arduino). Com o elf, sabe-se qual .elf decodifica o backtrace de um travamento.
 * - Linha nova "# falha", logo depois da "# inicio", quando a flash guarda o core dump de um travamento (a partição
 *   Huge APP já tem a área coredump, e o pacote esp32 3.x grava nela em todo pânico): tarefa, PC, backtrace (até 16
 *   endereços) e o elf do programa que travou. Depois de sair, o core dump é apagado (senão repetiria a cada início).
 *   No início o Bluetooth ainda não tem o app ligado, então a linha também fica guardada na memória RTC (sobrevive ao
 *   descanso e aos reinícios, só não à falta de energia) e sai de novo nas 3 conexões seguintes do app.
 *
 * O que muda da 2.5 (atualização pelo app; as linhas antigas não mudam):
 * - Partição "Minimal SPIFFS (1.9MB APP with OTA)": duas áreas de programa, para gravar a versão nova sem apagar a que
 *   está rodando. Trocar de partição exige uma última gravação pelo cabo; a área de configurações (NVS) e a do core
 *   dump ficam no mesmo lugar.
 * - O app manda "OTA <tamanho> <sha256> <assinatura>" e a imagem em blocos de 4 KB; o ESP32 responde "# ota pronto",
 *   "# ota recebido=<bytes>" a cada bloco e, no fim, "# ota verificado" e "# ota reiniciando" (ou "# ota erro
 *   motivo=..."). Durante a gravação, quadros e sensores não saem. A imagem só vale se o SHA-256 conferir e a
 *   assinatura (ECDSA P-256) for da chave do projeto, cuja parte pública está em OTA_CHAVE_PUBLICA.
 * - Volta automática: a versão nova começa "pendente" e só é marcada como boa depois de OTA_VALIDA_MS rodando (linha
 *   "# ota confirmada"). Se ela reiniciar antes disso (travamento, cão de guarda, escuta que não inicia), o bootloader
 *   volta sozinho para a anterior, que passa a dizer ota_voltou=1 na "# saude".
 * - Na "# saude": ota=1 (aceita a atualização pelo app), particao (app0 ou app1), ota_estado (ok ou pendente) e
 *   ota_voltou. Se um dia o programa passar de 1,9 MB, volta-se ao Huge APP: sem ota=1, o app não oferece nada e a
 *   gravação volta a ser só pelo cabo.
 *
 * O que muda da 3.0 (velocidade automática da rede):
 * - Até a 3.0, a escuta ficava sempre em 50 kbps (a rede do painel do Uno). Agora ela procura a velocidade sozinha,
 *   sempre em listen-only (sem ACK, sem quadro de erro, sem transmitir): começa pela última que deu certo (gravada na
 *   NVS, área "escuta", chave "vel"; 50 kbps na primeira vez) e, se a rede tiver atividade com erros e sem quadros
 *   válidos, passa para a próxima de VELOCIDADES (500, 250, 125, 100, 95,2, 83,3, 50 e 33,3 kbps), uma janela de
 *   VEL_JANELA_MS em cada. Fica na que receber VEL_QUADROS_MIN quadros válidos (CRC conferido pelo próprio TWAI) sem
 *   mais erros que quadros. Rede quieta (carro dormindo) não ensina nada: a escuta fica onde está.
 * - Na escuta já achada, VEL_PERDIDA_MS só com erros e nenhum quadro (outra rede, outra velocidade) recomeça a procura.
 * - "VELOCIDADE <kbps>" (com a senha aceita) fixa uma velocidade da lista e não procura mais; "VELOCIDADE AUTO" volta à
 *   procura. Fica na NVS (chave "vel_fixa"). Respostas: "# velocidade fixa 50 kbps", "# velocidade automatica" ou
 *   "# velocidade erro motivo=valor". O comando só muda como o próprio ESP32 escuta: nada sai para a rede.
 * - Linhas: "# velocidade procurando" ao começar a procura; "# listen-only 50 kbps auto" (ou "fixa") ao escutar numa
 *   velocidade, no lugar do antigo "# listen-only 50 kbps"; na "# saude", kbps=50 vel=auto (fixa ou procurando).
 *
 * O que muda da 3.2 (erros da rede classificados; as linhas antigas não mudam):
 * - Cada alerta de erro de barramento lê o registrador de captura do erro (ECC, 0x3FF6B030 no ESP32 clássico, que o
 *   driver não lê depois de iniciar): tipo (bit, forma, enchimento ou outro), direção e segmento do quadro. Na
 *   "# saude": erro_bit, erro_forma, erro_stuff, erro_outro (desde o início da escuta) e erro_seg/erro_dir do último.
 *   O "alertas_erro" continua contando leituras de alerta (uma rajada conta uma); o total real de erros é o "erros="
 *   da "# stats". No modo só escuta os contadores TEC/REC ficam parados, então o rx_rec fica em 0.
 * - Linha nova "# erro_can tipo=stuff dir=rx seg=8 total=3", no máximo uma por segundo, para cruzar a hora dos erros com
 *   o que o carro fazia (ventoinha, compressor do ar). O app grava a linha no diagnóstico e não faz nada com ela.
 *
 * O que muda da 2.9 (LEDs da atualização pelo app; as linhas são as mesmas):
 * - Enquanto recebe e grava a versão nova, o tricolor alterna azul e verde a cada OTA_LED_MS (o azul da placa acende
 *   junto com o azul), em vez de ficar no estado de "sem app".
 * - Se a atualização falhar ("# ota erro"), o vermelho fica aceso por OTA_VERMELHO_MS (o azul da placa junto) e depois
 *   os LEDs voltam ao estado normal; a versão que estava rodando continua. O vermelho piscando rápido segue sendo o da
 *   escuta que não inicia.
 * - Se a versão gravada pelo app não subir e o bootloader voltar para a anterior, o mesmo vermelho acende por
 *   OTA_VERMELHO_MS logo ao ligar, uma vez só (fica marcado na NVS, área "escuta", chave "voltou_av").
 *
 * O que muda da 2.8 (atualização pelo app que parava no meio; as linhas são as mesmas):
 * - Até a 2.8, o que chegava pelo Bluetooth passava pela fila da BluetoothSerial, de 512 bytes, que descarta o que não
 *   cabe sem avisar. Na primeira atualização real (2.7 → 2.8, 13/12), parte de um bloco de 4 KB se perdia e o ESP32
 *   ficava esperando bytes que não vinham. Agora a biblioteca entrega os bytes direto (bt.onData) numa área própria de
 *   ENTRADA_TAM (8 KB, mais que um bloco inteiro), e a atualização e os comandos leem dela. O que não couber (não deve
 *   acontecer: o app manda um bloco e espera a resposta) conta em bt_rx_perdidos, na "# saude".
 * - Antes de "# ota pronto", espera esvaziar o que já estava na saída (até 2 s), e durante a atualização a resposta
 *   que o Bluetooth recusar (fila de envio cheia) é tentada de novo, em vez de se perder.
 * - Da 2.9 em diante, as atualizações pelo app usam esse caminho. Para sair da 2.7 ou da 2.8, grave a 2.9 pelo cabo.
 *
 * O que muda da 2.7 (correção do BMP180; as linhas são as mesmas):
 * - Da 2.3 à 2.7, o prazo da conversão do BMP180 contava do começo da volta da tarefa dos sensores, mas o pedido só saía
 *   depois de esvaziar o FIFO do LSM6DS3 e de ler a bússola. Na volta seguinte (sem o LSM6DS3), a leitura às vezes
 *   chegava antes do fim da conversão: a temperatura saía com o registro ainda cheio da pressão anterior (50 a 90 °C) e,
 *   compensada por ela, a pressão subia junto (980 a 1.080 hPa). Agora o prazo conta do instante do pedido, e a leitura
 *   só acontece com o bit Sco (0xF4, bit 5) em 0, que o próprio sensor zera ao terminar a conversão.
 * - Medida fora da faixa do sensor (-40 a 85 °C, 300 a 1.100 hPa) não entra na média.
 * - Na "# saude": bmp_descartes (medidas descartadas desde que o ESP32 ligou).
 *
 * O que muda da 2.6 (senha do Bluetooth; com a senha certa, as linhas são as mesmas):
 * - O pareamento do Android continua sem PIN (o pacote esp32 vem com o pareamento seguro, SSP, que já cifra o
 *   enlace). A senha é pedida na própria conexão: logo que ela abre, sai "# senha pedida v=2.7", e nada mais sai pelo
 *   Bluetooth (quadros, sensores, saúde, atualização) até chegar "SENHA <senha>" certa ("# senha ok senha=padrao" ou
 *   "senha=propria", para o app avisar da de fábrica sem esperar a "# saude").
 * - Senha errada: "# senha errada" e a conexão cai. Sem senha certa em SENHA_PRAZO_MS, a conexão cai (ninguém fica
 *   ocupando a vaga do app). A cada SENHA_TENTATIVAS erradas seguidas, recusa por um tempo que dobra (de 1 min até
 *   1 h): "# senha espera s=<segundos>".
 * - Com a senha aceita, "SENHA-NOVA <nova>" troca a senha (gravada na flash, área NVS): "# senha trocada senha=propria"
 *   (ou padrao, se a nova for a de fábrica) ou "# senha erro motivo=formato". A nova vale já para a próxima conexão. Senha: 4 a 16 letras ou números; a de fábrica é SENHA_PADRAO.
 * - Esqueceu a senha: pela USB, "SENHA-PADRAO" volta para a de fábrica ("# senha padrao", só na USB).
 * - Na "# saude": senha=padrao ou senha=propria (nunca a senha).
 * - A USB continua mandando tudo, sem senha (quem chega ao cabo já tem o ESP32 na mão).
 *
 * Modo descanso: o pino 16 do OBD tem 12 V o tempo todo. Sem quadros na rede por IDLE_MS (o carro
 * desligado faz a rede dormir), o programa desliga o Bluetooth e o TWAI e põe o ESP32 em sono leve.
 * Atividade na rede (chave, porta, alarme) acorda o ESP32, que reinicia do zero e volta a escutar em
 * cerca de 2 s. Nada é enviado à rede para acordá-la.
 *
 * Sensores (todos recomendados; ausentes não travam nada), no I2C (SDA em D25, SCL em D26):
 *   BMP180:  # bmp180 temp=24.31C pressao=1013.27hPa                   (a cada 1 s)
 *   LSM6DS3: # lsm6ds3 ax=0.012 ay=-0.034 az=0.998 gx=0.104 gy=-0.213 gz=0.000 pico=0.15   (a cada 200 ms)
 *            # imu2 n=42 temp=31.25 xmin=-0.123 xmax=0.456 ymin=-0.100 ymax=0.200 zmin=0.800 zmax=1.200
 *              xsd=0.012 ysd=0.010 zsd=0.030                            (uma linha só, logo depois da "# lsm6ds3")
 *   GY-273 (QMC5883L, QMC5883P ou HMC5883L): # mag x=12.3 y=-4.5 z=30.1           (a cada 200 ms)
 *   Bateria (divisor R5 100 kΩ / R6 20 kΩ no D34): # bateria v=12.63 min=12.41 repouso=12.58 menor=9.87  (a cada 1 s)
 *     Partida (2.4): # partida menor=9.87 pico=8.95 duracao=0.85s recupera=1.60s antes=12.48   (uma por partida)
 * Início: # inicio motivo=energia adc_cal=efuse_tp elf=1a2b3c4d idf=v5.1.4 core=3.0.7
 * Falha (2.5, só depois de um travamento): # falha tarefa=can pc=0x400d1234 bt=0x400d1234,0x400d5678 elf=1a2b3c4d
 * Saúde (a cada 10 s, junto do "# stats"):
 *   # saude v=2.5 ligado=123s heap_min=150000 buffer_max=3% descartados=0 bt=1 alertas_erro=0 passivo=0
 *     fila_cheia=0 reinicios_can=0 i2c_rec=0 falsos_despertares=0 motivo=energia reinicios_anormais=0
 *     bt_conexoes=1 bt_quedas=0 bt_engasgos=0 bt_espera_max=3ms bt_espera_total=40ms bt_envios=250 bt_bytes=27000
 *     bt_falhas=0 rx_fila=0 rx_estouro=0 rx_rec=0 ota=1 particao=app0 ota_estado=ok ota_voltou=0 senha=padrao
 *     bmp_descartes=0 (2.8) bt_rx_perdidos=0 (2.9) kbps=50 vel=auto (3.1)
 *     erro_bit=0 erro_forma=0 erro_stuff=0 erro_outro=0 erro_seg=0 erro_dir=rx (3.3)
 * Atualização pelo app (2.6): # ota pronto bloco=4096 / # ota recebido=4096 / # ota verificado / # ota reiniciando /
 *   # ota erro motivo=sha / # ota confirmada
 * Senha do Bluetooth (2.7): # senha pedida v=2.7 / # senha ok senha=padrao / # senha errada / # senha espera s=60 /
 *   # senha trocada senha=propria / # senha erro motivo=formato
 * Velocidade da rede (3.1): # velocidade procurando / # listen-only 50 kbps auto / # listen-only 33.3 kbps fixa /
 *   # velocidade fixa 33.3 kbps / # velocidade automatica / # velocidade erro motivo=valor
 *
 * LEDs de estado: os mesmos da 1.7 (azul da placa no D2 e o tricolor opcional: comum D18, R TX2, G RX2, B D4).
 * Atualização pelo app (3.0): azul e verde alternando enquanto grava; vermelho aceso por 5 s se ela falhar.
 * Placa: "ESP32 Dev Module", partição Minimal SPIFFS (1.9MB APP with OTA), no pacote esp32 3.x da Espressif. Guia: README.md.
 */
#include <BluetoothSerial.h>
#include <Preferences.h>
#include <Wire.h>
#include <atomic>
#include "driver/gpio.h"
#include "driver/twai.h"
#include "esp_bt.h"
#include "esp_sleep.h"
#include "esp_spp_api.h"
#include "esp_system.h"
#include "esp_task_wdt.h"
#include "freertos/FreeRTOS.h"
#include "freertos/event_groups.h"
#include "freertos/semphr.h"
#include "freertos/stream_buffer.h"
#include "freertos/task.h"

#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
#include "esp_adc/adc_cali_scheme.h"
#include "esp_app_desc.h"
#endif
#include "esp_core_dump.h"
#include "esp_idf_version.h"
#include "esp_ota_ops.h"
#include "mbedtls/pk.h"
#include "mbedtls/sha256.h"

#define VERSAO "3.3"

const gpio_num_t RX_PIN = GPIO_NUM_21;  // recebe do transceptor; TJA1050 passa por divisor de tensão
const gpio_num_t TX_PIN = GPIO_NUM_22;  // exigido pelo driver; deixar sem ligação
const char *const BT_NAME = "OBD-CAN-Escuta";

// Intervalo das estatísticas e da saúde.
const unsigned long STATS_MS = 10000;

// Modo descanso: tempo sem nenhum quadro até dormir. false deixa sempre acordado (bancada pela USB).
const bool REST_ENABLED = true;
const unsigned long IDLE_MS = 120000;
// Ao acordar: tráfego de verdade tem dezenas de mudanças de nível por quadro. Menos que isso em ACORDA_JANELA_MS
// é ruído, e o ESP32 volta a dormir sem reiniciar.
const unsigned long ACORDA_JANELA_MS = 500;
const uint32_t ACORDA_MUDANCAS = 20;
// Marca que sobrevive ao reinício: diz que o ESP32 acordou do descanso.
const uint32_t REST_MAGIC = 0x52455354;
RTC_NOINIT_ATTR uint32_t restMark;
RTC_NOINIT_ATTR uint32_t falsosDespertares;
// Reinícios anormais (queda de tensão, cão de guarda, travamento) desde que a placa recebeu energia.
const uint32_t CONTA_MAGIC = 0x52454E43;
RTC_NOINIT_ATTR uint32_t contaMark;
RTC_NOINIT_ATTR uint32_t reiniciosAnormais;

// Economia: CPU mais lenta (80, 160 ou 240 MHz; 80 economiza mais, teste antes de deixar) e Bluetooth com menos potência.
const uint32_t CPU_MHZ = 160;
const bool BT_POTENCIA_REDUZIDA = true;   // 0 a +3 dBm (o padrão vai a +9): o celular fica perto

// Cão de guarda: uma tarefa parada por mais que isso reinicia o ESP32.
const uint32_t WDT_MS = 20000;

// Buffer de saída: guarda as linhas enquanto a USB e o Bluetooth enviam. RESERVA fica só para o estado e os sensores.
const size_t SAIDA_TAM = 16384;
const size_t SAIDA_RESERVA = 1024;
const size_t SAIDA_BLOCO = 990;          // três pacotes cheios da BluetoothSerial (330 bytes cada)
const uint32_t SAIDA_JUNTA_MS = 40;      // espera até 40 ms para juntar linhas num bloco só

// I2C dos sensores (fora dos pinos do CAN).
const int I2C_SDA = 25;
const int I2C_SCL = 26;
const uint16_t I2C_TEMPO_LIMITE_MS = 20;
const uint8_t I2C_FALHAS_RECUPERA = 20;     // falhas seguidas até destravar o barramento
const uint32_t SENSOR_PROCURA_MS = 30000;   // sensor ausente: procura de novo a cada 30 s
const uint32_t SENSOR_PERDIDO_MS = 10000;   // sem resposta por 10 s: tratado como ausente e procurado de novo

const uint8_t BMP_ADDR = 0x77;
const uint32_t BMP_CICLO_MS = 250;    // uma pressão a cada 250 ms (4 Hz)
const uint32_t BMP_TEMP_MS = 1000;    // temperatura (para a compensação) a cada 1 s
const uint32_t BMP_ENVIA_MS = 1000;   // linha com a média a cada 1 s (o app descarta leituras com mais de 10 s)

// Tensão da bateria: divisor R5 100 kΩ / R6 20 kΩ no D34 (ADC1, que funciona com o Bluetooth ligado).
const int BAT_PIN = 34;
const float BAT_DIVISOR = (100.0f + 20.0f) / 20.0f;   // 12 V viram 2,00 V no pino (com 22 kΩ no R6: (100 + 22) / 22)
const float BAT_AJUSTE = 1.0f;                       // correção fina; prefira calibrar no app
const float BAT_MIN_V = 4.0f;                        // abaixo disso não há divisor (o ESP32 nem ligaria)
const uint8_t BAT_MEDIANA = 7;                       // conversões por leitura; vale a do meio (tira os picos do rádio)

const uint8_t LSM_ADDRS[] = {0x6A, 0x6B};  // SA0 no GND ou no 3V3

// Ritmo da tarefa dos sensores: um passo a cada 10 ms.
const uint32_t PASSO_MS = 10;
const uint32_t BAT_A_CADA = 1;     // 100 Hz
const uint32_t BAT_ENVIA = 100;    // 1 s
const uint32_t PART_REPETE = 1000; // linhas da partida repetidas a cada 10 s
const uint32_t IMU_A_CADA = 2;     // esvazia o FIFO do LSM6DS3 a cada 20 ms (cerca de 4 amostras de 208 Hz por vez)
const uint32_t IMU_ENVIA = 20;     // 200 ms
const uint32_t MAG_A_CADA = 1;     // QMC5883L: confere o dado novo (DRDY) a cada 10 ms; o chip mede a 50 Hz
const uint32_t MAG_A_CADA_OUTROS = 5;   // QMC5883P e HMC5883L: 20 Hz, como antes
const uint32_t MAG_ENVIA = 20;     // 200 ms

// LEDs de estado. O LED da placa acende com nível alto.
const int LED_PLACA = 2;
const bool LED_RGB = true;           // false se não houver LED tricolor (os pinos ficam livres)
const bool LED_ANODO_COMUM = true;   // true: anodo comum (D18 em 3,3 V), o do projeto; false: catodo comum (D18 em 0 V)
const int LED_COMUM = 18;
const int LED_R = 17, LED_G = 16, LED_B = 4;
const unsigned long CAPTURA_MS = 1000;  // quadro mais recente que isso conta como "capturando"
const unsigned long PISCA_MS = 80;      // tempo aceso de cada piscada
const unsigned long OTA_LED_MS = 500;   // atualização pelo app: tempo de cada cor (azul, depois verde)
const unsigned long OTA_VERMELHO_MS = 5000;   // atualização que falhou (ou que não subiu): vermelho aceso
uint32_t vermelhoAte = 0;               // 0 = nada; só o supervisor mexe

enum Estado { SEM_APP, SEM_REDE, CAPTURANDO, ERRO };
const bool COR[][3] = {{false, false, true}, {false, true, false}, {false, true, false}, {true, false, false}};  // R, G, B

// ---------------------------------------------------------------- Estado compartilhado entre as tarefas
BluetoothSerial bt;
StreamBufferHandle_t saidaBuf;
SemaphoreHandle_t saidaMutex;
EventGroupHandle_t pausa;   // cada tarefa marca o seu bit quando para, antes do descanso
const EventBits_t PARADA_CAN = 1, PARADA_SENSORES = 2, PARADA_SAIDA = 4;
TaskHandle_t tarefaCanH, tarefaSensoresH, tarefaSaidaH;
volatile bool pedidoDormir = false;

// Contadores lidos e escritos por tarefas diferentes (nos dois núcleos): atômicos
std::atomic<uint32_t> ultimoQuadro{0};
std::atomic<uint32_t> quadros{0};
std::atomic<uint32_t> descartados{0};        // quadros que não couberam no buffer de saída
std::atomic<uint32_t> estadoDescartado{0};   // linhas de estado que não couberam (só com o buffer todo cheio)
std::atomic<uint32_t> alertasErro{0}, alertasPassivo{0}, alertasFilaCheia{0}, reiniciosCan{0};
// Erros da rede pelo registrador de captura (3.3): tipo, e direção/segmento do último (ver errosLe)
std::atomic<uint32_t> errosBit{0}, errosForma{0}, errosStuff{0}, errosOutro{0};
std::atomic<uint32_t> erroSeg{0}, erroDir{0};
uint32_t erroLinhaMs = 0;
std::atomic<uint32_t> i2cRecuperacoes{0};
volatile size_t bufferMaximo = 0;
std::atomic<bool> otaAtiva{false};   // gravando a versão nova: só as linhas "# ota" saem
// Senha do Bluetooth (2.7): a conexão atual já mandou a senha certa. Sem ela, a tarefa de saída não escreve no
// Bluetooth (a USB segue igual) e só o supervisor fala com o app, direto, para pedir e responder a senha.
std::atomic<bool> btAutorizado{false};
std::atomic<bool> btAbriu{false};        // conexão nova: o supervisor pede a senha
std::atomic<uint32_t> btAbertoEm{0};

// ---------------------------------------------------------------- Saída: buffer único, uma tarefa escreve
// Põe linhas inteiras no buffer (nunca corta uma no meio). prioridade = estado e sensores (podem usar a reserva).
bool saida(const char *s, size_t n, bool prioridade, bool ota = false) {
  if (otaAtiva && !ota) return true;   // durante a atualização, quadros e sensores ficam de fora (de propósito)
  bool ok = false;
  xSemaphoreTake(saidaMutex, portMAX_DELAY);
  size_t livre = xStreamBufferSpacesAvailable(saidaBuf);
  if (livre >= n + (prioridade ? 0 : SAIDA_RESERVA)) ok = xStreamBufferSend(saidaBuf, s, n, 0) == n;
  size_t usado = SAIDA_TAM - xStreamBufferSpacesAvailable(saidaBuf);
  if (usado > bufferMaximo) bufferMaximo = usado;
  xSemaphoreGive(saidaMutex);
  return ok;
}

// Uma linha de estado ("# ...") ou de sensor, com o fim de linha.
void sendLine(const char *line) {
  char buf[512];
  int n = snprintf(buf, sizeof(buf), "%s\r\n", line);
  if (n < 0) return;
  if (n >= (int)sizeof(buf)) {   // cortada: ainda termina com a quebra de linha
    n = sizeof(buf) - 1;
    buf[n - 2] = '\r';
    buf[n - 1] = '\n';
  }
  if (!saida(buf, n, true)) estadoDescartado++;
}

// Registrador de captura do erro do TWAI (ECC; manual técnico do ESP32, 25.5.8): bits 7:6 tipo (0 bit, 1 forma,
// 2 enchimento, 3 outro), bit 5 direção (1 = recebendo) e 4:0 segmento do quadro. Ele guarda só o primeiro erro até
// ser lido (ler libera a próxima captura); o driver legado só o lê ao iniciar. Ler um registrador não muda o modo só
// escuta. Só no ESP32 clássico; nos outros chips o endereço é outro e a classificação fica de fora.
void errosLe() {
#if CONFIG_IDF_TARGET_ESP32
  uint32_t ecc = *(volatile uint32_t *)0x3FF6B030;
  uint32_t tipo = (ecc >> 6) & 0x3;
  if (tipo == 0) errosBit++;
  else if (tipo == 1) errosForma++;
  else if (tipo == 2) errosStuff++;
  else errosOutro++;
  erroDir = (ecc >> 5) & 0x1;
  erroSeg = ecc & 0x1F;
  uint32_t agora = millis();
  if (agora - erroLinhaMs >= 1000) {
    erroLinhaMs = agora;
    static const char *const TIPOS[] = {"bit", "forma", "stuff", "outro"};
    char l[96];
    snprintf(l, sizeof(l), "# erro_can tipo=%s dir=%s seg=%lu total=%lu", TIPOS[tipo], erroDir ? "rx" : "tx",
             (unsigned long)erroSeg.load(), (unsigned long)(errosBit + errosForma + errosStuff + errosOutro));
    sendLine(l);
  }
#endif
}

// Resposta da atualização pelo app: sai mesmo com a saída silenciada.
void sendOta(const char *line) {
  char buf[96];
  int n = snprintf(buf, sizeof(buf), "%s\r\n", line);
  if (n > 0 && n < (int)sizeof(buf)) saida(buf, n, true, true);
}

// Envio pelo Bluetooth nos últimos 10 s (zerados a cada "# saude"): só a tarefa de saída soma.
std::atomic<uint32_t> btEsperaMaxMs{0}, btEsperaTotalMs{0}, btEnvios{0}, btBytes{0}, btFalhas{0};

void tarefaSaida(void *) {
  esp_task_wdt_add(NULL);
  static uint8_t bloco[SAIDA_BLOCO];
  for (;;) {
    esp_task_wdt_reset();
    size_t n = xStreamBufferReceive(saidaBuf, bloco, sizeof(bloco), pdMS_TO_TICKS(50));
    if (n) {
      // Junta as linhas que chegarem nos próximos SAIDA_JUNTA_MS: um bloco maior, menos pacotes pelo Bluetooth
      if (n < SAIDA_BLOCO) {
        vTaskDelay(pdMS_TO_TICKS(SAIDA_JUNTA_MS));
        n += xStreamBufferReceive(saidaBuf, bloco + n, sizeof(bloco) - n, 0);
      }
      Serial.write(bloco, n);
      if (bt.hasClient() && btAutorizado) {
        uint32_t t0 = millis();
        // Só espera com a fila da biblioteca cheia; cheia por 1 s, ela recusa o bloco (devolve 0)
        size_t foi = bt.write(bloco, n);
        // Durante a atualização, a resposta não pode se perder: tenta de novo o que a biblioteca recusou (2.9)
        for (int i = 0; foi < n && otaAtiva && i < 4 && bt.hasClient(); i++) foi += bt.write(bloco + foi, n - foi);
        if (foi != n) btFalhas += n - foi;
        uint32_t espera = millis() - t0;
        btEnvios++;
        btBytes += n;
        btEsperaTotalMs += espera;
        if (espera > btEsperaMaxMs.load()) btEsperaMaxMs = espera;
      }
    } else if (pedidoDormir) {
      Serial.flush();
      esp_task_wdt_delete(NULL);
      xEventGroupSetBits(pausa, PARADA_SAIDA);
      vTaskSuspend(NULL);
    }
  }
}

// Espera o buffer esvaziar (até ms), para a última linha sair antes de parar.
void esperaSaida(uint32_t ms) {
  for (uint32_t t0 = millis(); millis() - t0 < ms && xStreamBufferBytesAvailable(saidaBuf) > 0;) delay(10);
  delay(50);
}

// A tarefa que chama para aqui até o ESP32 dormir (e reiniciar ao acordar).
void paraParaDormir(EventBits_t bit) {
  esp_task_wdt_delete(NULL);
  xEventGroupSetBits(pausa, bit);
  vTaskSuspend(NULL);
}

// ---------------------------------------------------------------- LEDs
bool ledAceso(Estado e, unsigned long now) {
  if (e == ERRO) return now % 200 < 100;
  unsigned long f = now % 1000;
  return f < PISCA_MS || (e == CAPTURANDO && f >= 500 && f < 500 + PISCA_MS);
}

void ledRgb(bool r, bool g, bool b) {
  if (!LED_RGB) return;
  // No anodo comum a cor acende com o pino em nível baixo
  digitalWrite(LED_R, r != LED_ANODO_COMUM ? HIGH : LOW);
  digitalWrite(LED_G, g != LED_ANODO_COMUM ? HIGH : LOW);
  digitalWrite(LED_B, b != LED_ANODO_COMUM ? HIGH : LOW);
}

void ledsInit() {
  pinMode(LED_PLACA, OUTPUT);
  digitalWrite(LED_PLACA, LOW);
  if (LED_RGB) {
    pinMode(LED_COMUM, OUTPUT);
    gpio_set_drive_capability((gpio_num_t)LED_COMUM, GPIO_DRIVE_CAP_3);
    digitalWrite(LED_COMUM, LED_ANODO_COMUM ? HIGH : LOW);
    for (int pin : {LED_R, LED_G, LED_B}) {
      pinMode(pin, OUTPUT);
      gpio_set_drive_capability((gpio_num_t)pin, GPIO_DRIVE_CAP_0);   // cerca de 5 mA: protege se faltar o resistor
    }
  }
  ledRgb(false, false, false);
}

void leds(Estado e, unsigned long now) {
  bool on = ledAceso(e, now);
  digitalWrite(LED_PLACA, on ? HIGH : LOW);
  ledRgb(on && COR[e][0], on && COR[e][1], on && COR[e][2]);
}

// Durante a atualização: azul e verde alternando (o azul da placa acende junto com o azul).
void ledsOta(unsigned long now) {
  bool azul = (now / OTA_LED_MS) % 2 == 0;
  digitalWrite(LED_PLACA, azul ? HIGH : LOW);
  ledRgb(false, !azul, azul);
}

// Atualização que falhou: vermelho aceso por OTA_VERMELHO_MS a partir de agora.
void ledsVermelho() {
  vermelhoAte = millis() + OTA_VERMELHO_MS;
  if (!vermelhoAte) vermelhoAte = 1;
  digitalWrite(LED_PLACA, HIGH);
  ledRgb(true, false, false);
}

// true enquanto o vermelho da atualização que falhou ainda vale (os outros estados esperam).
bool ledsVermelhoAtivo(unsigned long now) {
  if (!vermelhoAte) return false;
  if ((int32_t)(now - vermelhoAte) < 0) {
    digitalWrite(LED_PLACA, HIGH);
    ledRgb(true, false, false);
    return true;
  }
  vermelhoAte = 0;
  return false;
}

void ledsOff() {
  digitalWrite(LED_PLACA, LOW);
  ledRgb(false, false, false);
}

// ---------------------------------------------------------------- Cão de guarda
void wdtConfigura() {
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  esp_task_wdt_config_t cfg = {};
  cfg.timeout_ms = WDT_MS;
  cfg.idle_core_mask = 0;
  cfg.trigger_panic = true;
  if (esp_task_wdt_reconfigure(&cfg) != ESP_OK) esp_task_wdt_init(&cfg);
#else
  esp_task_wdt_init(WDT_MS / 1000, true);
#endif
}

// ---------------------------------------------------------------- Rede CAN
// Velocidades da procura automática (3.1), todas com 20 quanta (tseg1 15, tseg2 4, sjw 3, ponto de amostragem em 80 %,
// como as macros do driver) e o divisor do relógio de 80 MHz (par, até 128). 95,2 kbps sai de 80 MHz / 42 / 20.
struct Velocidade {
  uint32_t bps;
  uint32_t brp;
};
const Velocidade VELOCIDADES[] = {{500000, 8},  {250000, 16}, {125000, 32}, {100000, 40},
                                  {95238, 42},  {83333, 48},  {50000, 80},  {33333, 120}};
const size_t VEL_N = sizeof(VELOCIDADES) / sizeof(VELOCIDADES[0]);
const uint32_t VEL_PADRAO = 50000;          // a primeira tentativa, antes de a NVS guardar alguma
const uint32_t VEL_JANELA_MS = 1500;        // tempo em cada velocidade durante a procura
const uint32_t VEL_QUADROS_MIN = 3;         // quadros válidos para ficar numa velocidade
const uint32_t VEL_PERDIDA_MS = 5000;       // na velocidade achada: tanto tempo só com erros recomeça a procura
const uint32_t VEL_PERDIDA_ERROS = 20;

std::atomic<uint32_t> velBps{VEL_PADRAO};
std::atomic<bool> velFixa{false};
std::atomic<bool> velProcurando{false};
std::atomic<uint32_t> velPedido{0};         // do supervisor para a tarefa CAN: 0 nada, 1 automática, outro = bps fixo
Preferences velNvs;

int velIndice(uint32_t bps) {
  for (size_t i = 0; i < VEL_N; i++)
    if (VELOCIDADES[i].bps == bps) return (int)i;
  return -1;
}

// "50", "33.3", "83.3", "95.2": o mesmo texto das linhas e do comando.
void velTexto(uint32_t bps, char *buf, size_t tam) {
  if (bps % 1000 == 0) snprintf(buf, tam, "%lu", (unsigned long)(bps / 1000));
  else snprintf(buf, tam, "%lu.%lu", (unsigned long)(bps / 1000), (unsigned long)(bps % 1000 / 100));
}

// Texto do comando ("33.3" ou "33,3") para bps; 0 se não está na lista.
uint32_t velDeTexto(const char *t) {
  char limpo[8];
  size_t n = 0;
  for (; n < sizeof(limpo) - 1 && t[n]; n++) limpo[n] = t[n] == ',' ? '.' : t[n];
  if (t[n]) return 0;
  limpo[n] = 0;
  char buf[8];
  for (size_t i = 0; i < VEL_N; i++) {
    velTexto(VELOCIDADES[i].bps, buf, sizeof(buf));
    if (strcmp(buf, limpo) == 0) return VELOCIDADES[i].bps;
  }
  return 0;
}

// Lê da NVS a velocidade fixa (se houver) e a última achada.
void velInicio() {
  if (!velNvs.begin("escuta", true)) return;   // primeira vez: a área ainda não existe
  uint32_t fixa = velNvs.getUInt("vel_fixa", 0);
  uint32_t ultima = velNvs.getUInt("vel", 0);
  velNvs.end();
  if (velIndice(fixa) >= 0) {
    velBps = fixa;
    velFixa = true;
  } else if (velIndice(ultima) >= 0) {
    velBps = ultima;
  }
}

void velGrava(const char *chave, uint32_t bps) {
  if (!velNvs.begin("escuta", false)) return;
  if (velNvs.getUInt(chave, 0xFFFFFFFF) != bps) velNvs.putUInt(chave, bps);   // só grava se mudou (poupa a flash)
  velNvs.end();
}

void velAnuncia() {
  char v[8], line[48];
  velTexto(velBps, v, sizeof(v));
  snprintf(line, sizeof(line), "# listen-only %s kbps %s", v, velFixa ? "fixa" : "auto");
  sendLine(line);
}

bool canInicia() {
  twai_general_config_t general = TWAI_GENERAL_CONFIG_DEFAULT(TX_PIN, RX_PIN, TWAI_MODE_LISTEN_ONLY);
  general.tx_queue_len = 0;   // sem fila, o driver recusa qualquer transmissão
  general.rx_queue_len = 128;
  general.alerts_enabled = TWAI_ALERT_BUS_ERROR | TWAI_ALERT_RX_QUEUE_FULL | TWAI_ALERT_ERR_PASS | TWAI_ALERT_BUS_OFF;
  twai_timing_config_t timing = TWAI_TIMING_CONFIG_50KBITS();   // 20 quanta; o divisor vem da velocidade escolhida
  int i = velIndice(velBps);
  timing.brp = VELOCIDADES[i < 0 ? velIndice(VEL_PADRAO) : i].brp;
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  timing.quanta_resolution_hz = 0;   // com resolução diferente de 0, o driver ignora o brp e calcula o divisor por ela
#endif
  twai_filter_config_t filter = TWAI_FILTER_CONFIG_ACCEPT_ALL();
  if (twai_driver_install(&general, &timing, &filter) != ESP_OK) return false;
  if (twai_start() != ESP_OK) {
    twai_driver_uninstall();
    return false;
  }
  return true;
}

void canPara() {
  twai_stop();
  twai_driver_uninstall();
}

void lsmSleep();
void magSleep();

void halt(const char *why) {
  char line[80];
  snprintf(line, sizeof(line), "# ERRO %s", why);
  sendLine(line);
  sendLine("# parado: nada foi enviado a rede");
  esperaSaida(500);
  if (!REST_ENABLED) for (;;) { leds(ERRO, millis()); delay(10); }
  for (unsigned long t0 = millis(); millis() - t0 < 10000;) { leds(ERRO, millis()); delay(10); }
  ledsOff();
  // Ligado no carro: em vez de ficar acordado gastando bateria, dorme 10 min e tenta de novo.
  sendLine("# nova tentativa em 10 min");
  esperaSaida(500);
  Serial.flush();
  esp_sleep_enable_timer_wakeup(600ULL * 1000000ULL);
  esp_deep_sleep_start();
}

// Formata um quadro no slcan, com o fim de linha. Devolve o tamanho.
int formataQuadro(const twai_message_t &m, char *line, size_t tam) {
  bool ext = m.flags & TWAI_MSG_FLAG_EXTD;
  bool rtr = m.flags & TWAI_MSG_FLAG_RTR;
  uint8_t len = m.data_length_code > 8 ? 8 : m.data_length_code;
  int n = ext ? snprintf(line, tam, "%c%08lX%X", rtr ? 'R' : 'T', (unsigned long)m.identifier, len)
              : snprintf(line, tam, "%c%03lX%X", rtr ? 'r' : 't', (unsigned long)m.identifier, len);
  if (!rtr) for (uint8_t i = 0; i < len; i++) n += snprintf(line + n, tam - n, "%02X", m.data[i]);
  line[n++] = '\r';
  line[n++] = '\n';
  return n;
}

// Erros de recepção contados pelo driver desde que a escuta (re)começou.
uint32_t canErros() {
  twai_status_info_t st = {};
  return twai_get_status_info(&st) == ESP_OK ? st.bus_error_count : 0;
}

// Só a tarefa CAN mexe no driver. Troca a velocidade da escuta (sempre listen-only); false se o TWAI não subiu.
bool velTroca(uint32_t bps) {
  canPara();
  velBps = bps;
  return canInicia();
}

void tarefaCan(void *) {
  esp_task_wdt_add(NULL);
  uint32_t ultimaConferencia = millis();
  bool canAtivo = true;   // o setup já iniciou a escuta
  // Janela da procura (ou da vigia da velocidade achada): quadros e erros no começo dela
  uint32_t janelaEm = millis(), janelaQuadros = quadros, janelaErros = canErros();
  uint8_t janelasComQuadros = 0;   // janelas seguidas na mesma velocidade com poucos quadros, sem decidir
  auto janelaNova = [&]() {
    janelaEm = millis();
    janelaQuadros = quadros;
    janelaErros = canErros();
  };
  auto mudaPara = [&](uint32_t bps) {
    canAtivo = velTroca(bps);
    janelasComQuadros = 0;
    janelaNova();
  };
  for (;;) {
    if (pedidoDormir) paraParaDormir(PARADA_CAN);
    esp_task_wdt_reset();

    // Pedido do app ("VELOCIDADE ...", já conferido e gravado pelo supervisor)
    uint32_t pedido = velPedido.exchange(0);
    if (pedido == 1) {
      velFixa = false;
      velProcurando = true;
      sendLine("# velocidade procurando");
      janelasComQuadros = 0;
      janelaNova();
    } else if (pedido) {
      velFixa = true;
      velProcurando = false;
      mudaPara(pedido);
      if (canAtivo) velAnuncia();
    }

    if (!canAtivo) {
      // O TWAI não subiu na última troca: tenta de novo a cada 1 s, sem girar à toa
      vTaskDelay(pdMS_TO_TICKS(100));
      if (millis() - ultimaConferencia >= 1000) {
        ultimaConferencia = millis();
        mudaPara(velBps);
      }
      continue;
    }

    uint32_t alertas = 0;
    if (twai_read_alerts(&alertas, 0) == ESP_OK) {
      if (alertas & TWAI_ALERT_BUS_ERROR) { alertasErro++; errosLe(); }
      if (alertas & TWAI_ALERT_ERR_PASS) alertasPassivo++;
      if (alertas & TWAI_ALERT_RX_QUEUE_FULL) alertasFilaCheia++;
    }
    twai_message_t m;
    if (twai_receive(&m, pdMS_TO_TICKS(100)) == ESP_OK) {
      do {
        quadros++;
        ultimoQuadro = millis();
        char line[40];
        int n = formataQuadro(m, line, sizeof(line) - 2);
        if (!saida(line, n, false)) descartados++;
      } while (twai_receive(&m, 0) == ESP_OK);
    }

    // Velocidade automática (3.1): só olha, nunca transmite. Quadro recebido já passou pelo CRC do próprio TWAI.
    uint32_t agora = millis();
    if (!velFixa && agora - janelaEm >= (velProcurando ? VEL_JANELA_MS : VEL_PERDIDA_MS)) {
      uint32_t q = quadros - janelaQuadros;
      uint32_t e = canErros() - janelaErros;
      if (velProcurando) {
        if (q >= VEL_QUADROS_MIN && e <= q) {
          velProcurando = false;   // achou: fica nesta e guarda para o próximo início
          velGrava("vel", velBps);
          velAnuncia();
          janelaNova();
        } else if (q > 0 && e <= q && ++janelasComQuadros < 3) {
          janelaNova();            // poucos quadros, sem erros demais: mais uma janela antes de decidir
        } else if (q == 0 && e == 0) {
          janelaNova();            // rede quieta: nada a aprender, fica onde está
        } else {
          int i = velIndice(velBps);
          mudaPara(VELOCIDADES[(i < 0 ? 0 : i + 1) % VEL_N].bps);
        }
      } else {
        if (q == 0 && e >= VEL_PERDIDA_ERROS) {
          velProcurando = true;    // só erros na velocidade achada: a rede mudou, procura de novo
          sendLine("# velocidade procurando");
          int i = velIndice(velBps);
          mudaPara(VELOCIDADES[(i < 0 ? 0 : i + 1) % VEL_N].bps);
        } else {
          janelaNova();
        }
      }
    }

    // A cada 1 s: o TWAI segue rodando? Se não (só por ruído forte), reinicia a escuta.
    if (millis() - ultimaConferencia >= 1000) {
      ultimaConferencia = millis();
      twai_status_info_t st = {};
      if (twai_get_status_info(&st) == ESP_OK && st.state != TWAI_STATE_RUNNING) {
        mudaPara(velBps);
        if (canAtivo) {
          reiniciosCan++;
          sendLine("# rede CAN reiniciada (listen-only)");
        }
      }
    }
  }
}

// ---------------------------------------------------------------- I2C com tempo-limite e recuperação
uint8_t i2cFalhasSeguidas = 0;

void i2cComeca() {
  Wire.begin(I2C_SDA, I2C_SCL, 100000);
  Wire.setTimeOut(I2C_TEMPO_LIMITE_MS);
}

// Barramento travado (um sensor segurando o SDA no meio de um byte): 9 pulsos no SCL soltam ele.
void i2cRecupera() {
  Wire.end();
  pinMode(I2C_SDA, INPUT_PULLUP);
  pinMode(I2C_SCL, OUTPUT_OPEN_DRAIN);
  for (int i = 0; i < 9; i++) {
    digitalWrite(I2C_SCL, LOW);
    delayMicroseconds(5);
    digitalWrite(I2C_SCL, HIGH);
    delayMicroseconds(5);
  }
  i2cComeca();
  i2cRecuperacoes++;
  i2cFalhasSeguidas = 0;
}

void i2cConta(bool ok) {
  if (ok) {
    i2cFalhasSeguidas = 0;
  } else if (++i2cFalhasSeguidas >= I2C_FALHAS_RECUPERA) {
    i2cRecupera();
  }
}

bool i2cRead(uint8_t addr, uint8_t reg, uint8_t *buf, uint8_t n) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  bool ok = Wire.endTransmission(false) == 0 && Wire.requestFrom(addr, n) == n;
  if (ok) for (uint8_t i = 0; i < n; i++) buf[i] = Wire.read();
  i2cConta(ok);
  return ok;
}

bool i2cWrite(uint8_t addr, uint8_t reg, uint8_t value) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  Wire.write(value);
  bool ok = Wire.endTransmission() == 0;
  i2cConta(ok);
  return ok;
}

// ---------------------------------------------------------------- BMP180: leitura direta, sem biblioteca e sem esperar parado
bool bmpOk = false;
bool bmpTemUt = false;   // já há temperatura (UT) para compensar a pressão
uint32_t bmpRespondeu = 0;
int16_t ac1, ac2, ac3, b1, b2, mc, md;
uint16_t ac4, ac5, ac6;
const uint8_t BMP_OSS = 3;

// silencioso: na procura periódica, não repete "ausente" a cada 30 s.
void bmpBegin(bool silencioso) {
  uint8_t id = 0, c[22];
  if (!i2cRead(BMP_ADDR, 0xD0, &id, 1) || id != 0x55 || !i2cRead(BMP_ADDR, 0xAA, c, 22)) {
    if (!silencioso) sendLine("# bmp180 ausente");
    return;
  }
  auto s16 = [&](int i) { return (int16_t)((c[i] << 8) | c[i + 1]); };
  auto u16 = [&](int i) { return (uint16_t)((c[i] << 8) | c[i + 1]); };
  ac1 = s16(0); ac2 = s16(2); ac3 = s16(4); ac4 = u16(6); ac5 = u16(8); ac6 = u16(10);
  b1 = s16(12); b2 = s16(14); mc = s16(18); md = s16(20);
  bmpTemUt = false;   // a primeira medida do ciclo começa pela temperatura
  bmpOk = true;
  bmpRespondeu = millis();
  sendLine("# bmp180 ok");
}

// Contas do datasheet: temperatura em °C (B5 / 160, sem arredondar para décimos) e pressão em Pa.
void bmpCalcula(int32_t ut, int32_t up, float &tempC, int32_t &pa) {
  int32_t x1 = ((ut - (int32_t)ac6) * (int32_t)ac5) >> 15;
  int32_t x2 = ((int32_t)mc << 11) / (x1 + md);
  int32_t b5 = x1 + x2;
  tempC = (b5 + 8) / 160.0f;   // a folha de dados faz (B5 + 8) >> 4 em décimos de °C; aqui sem cortar as casas
  int32_t b6 = b5 - 4000;
  x1 = (b2 * ((b6 * b6) >> 12)) >> 11;
  x2 = (ac2 * b6) >> 11;
  int32_t x3 = x1 + x2;
  int32_t b3 = ((((int32_t)ac1 * 4 + x3) << BMP_OSS) + 2) >> 2;
  x1 = (ac3 * b6) >> 13;
  x2 = (b1 * ((b6 * b6) >> 12)) >> 16;
  x3 = ((x1 + x2) + 2) >> 2;
  uint32_t b4 = ((uint32_t)ac4 * (uint32_t)(x3 + 32768)) >> 15;
  uint32_t b7 = ((uint32_t)up - b3) * (uint32_t)(50000 >> BMP_OSS);
  int32_t p = b7 < 0x80000000 ? (int32_t)((b7 * 2) / b4) : (int32_t)((b7 / b4) * 2);
  x1 = (p >> 8) * (p >> 8);
  x1 = (x1 * 3038) >> 16;
  x2 = (-7357 * p) >> 16;
  pa = p + ((x1 + x2 + 3791) >> 4);
}

// Máquina de estados, sem esperar parado: a cada BMP_CICLO_MS pede a pressão (OSS 3: até 25,5 ms de conversão; volta
// 30 ms depois). A cada BMP_TEMP_MS pede antes a temperatura (até 4,5 ms; volta 10 ms depois), que a compensação usa.
// A cada BMP_ENVIA_MS manda a média das pressões e das temperaturas do último segundo (4 e 1 medidas).
// O prazo conta de millis() no instante do pedido (o "agora" da volta é de antes do FIFO do LSM6DS3 e da bússola), e a
// leitura espera o bit Sco (0xF4, bit 5) voltar a 0: o sensor o zera ao terminar a conversão (2.8). Sem isso, da 2.3 à
// 2.7 a temperatura às vezes era lida no meio da conversão e saía com o resultado anterior (o da pressão).
enum BmpFase { BMP_PARADO, BMP_TEMP, BMP_PRESSAO };
BmpFase bmpFase = BMP_PARADO;
uint32_t bmpPronto = 0, bmpUltimo = 0, bmpTempUltima = 0, bmpEnviou = 0;
int32_t bmpUt = 0;
int32_t bmpSomaPa = 0;
float bmpSomaTemp = 0;
uint8_t bmpN = 0;
uint32_t bmpDescartes = 0;            // medidas fora da faixa do sensor (na "# saude")
const uint32_t BMP_DESISTE_MS = 100;  // Sco preso em 1 depois do prazo: desiste da medida e recomeça o ciclo

// Pronto para ler: o prazo passou e o sensor terminou a conversão (Sco em 0). Falha no I2C ou Sco preso por
// BMP_DESISTE_MS: volta a BMP_PARADO (o aviso de "sem resposta" continua com a tarefa dos sensores).
bool bmpConversaoPronta(uint32_t agora) {
  if ((int32_t)(agora - bmpPronto) < 0) return false;
  uint8_t ctrl = 0;
  if (!i2cRead(BMP_ADDR, 0xF4, &ctrl, 1) || ((ctrl & 0x20) && agora - bmpPronto > BMP_DESISTE_MS)) {
    bmpFase = BMP_PARADO;
    return false;
  }
  return !(ctrl & 0x20);
}

void bmpEnvia(uint32_t agora) {
  if (agora - bmpEnviou < BMP_ENVIA_MS) return;
  bmpEnviou = agora;
  if (!bmpN) return;   // sem medida no último segundo: o aviso de "sem resposta" fica com a tarefa dos sensores
  char line[64];
  snprintf(line, sizeof(line), "# bmp180 temp=%.2fC pressao=%.2fhPa", bmpSomaTemp / bmpN, bmpSomaPa / (100.0f * bmpN));
  sendLine(line);
  bmpSomaPa = 0;
  bmpSomaTemp = 0;
  bmpN = 0;
}

void bmpPasso(uint32_t agora) {
  uint8_t b[3];
  switch (bmpFase) {
    case BMP_PARADO:
      if (agora - bmpUltimo < BMP_CICLO_MS) break;
      bmpUltimo = agora;
      if (!bmpTemUt || agora - bmpTempUltima >= BMP_TEMP_MS) {
        if (i2cWrite(BMP_ADDR, 0xF4, 0x2E)) { bmpFase = BMP_TEMP; bmpPronto = millis() + 10; }
      } else if (i2cWrite(BMP_ADDR, 0xF4, 0x34 + (BMP_OSS << 6))) {
        bmpFase = BMP_PRESSAO;
        bmpPronto = millis() + 30;
      }
      break;
    case BMP_TEMP:
      if (!bmpConversaoPronta(agora)) break;
      if (i2cRead(BMP_ADDR, 0xF6, b, 2) && i2cWrite(BMP_ADDR, 0xF4, 0x34 + (BMP_OSS << 6))) {
        bmpUt = (b[0] << 8) | b[1];
        bmpTemUt = true;
        bmpTempUltima = agora;
        bmpFase = BMP_PRESSAO;
        bmpPronto = millis() + 30;
      } else {
        bmpFase = BMP_PARADO;
      }
      break;
    case BMP_PRESSAO: {
      if (!bmpConversaoPronta(agora)) break;
      bmpFase = BMP_PARADO;
      if (!i2cRead(BMP_ADDR, 0xF6, b, 3)) break;
      int32_t up = (((int32_t)b[0] << 16) | ((int32_t)b[1] << 8) | b[2]) >> (8 - BMP_OSS);
      float tempC;
      int32_t pa;
      bmpCalcula(bmpUt, up, tempC, pa);
      bmpRespondeu = agora;
      if (tempC < -40 || tempC > 85 || pa < 30000 || pa > 110000) {   // fora da faixa do sensor: não entra na média
        bmpDescartes++;
        break;
      }
      bmpSomaPa += pa;
      bmpSomaTemp += tempC;
      bmpN++;
      break;
    }
  }
  bmpEnvia(agora);
}

// ---------------------------------------------------------------- LSM6DS3: ±4 g e ±245 °/s a 208 Hz, pelo FIFO do sensor
// Fontes: folha de dados do LSM6DS3 (DocID026899 Rev 4) e nota de aplicação AN4650 Rev 1; para o LSM6DS3TR-C, a folha
// de dados dele e a AN5130.
//
// Por que o FIFO: até a 2.2, o sensor media a 104 Hz e o programa lia uma amostra solta a cada 20 ms. A vibração do motor
// acima de 25 Hz "dobrava" para frequências baixas (falseamento) e entrava na média: na lenta, o ruído subia de 3 para
// 13 mg. Agora o sensor mede a 208 Hz e guarda cada amostra no FIFO dele (8 KB no LSM6DS3, cerca de 3 s); a cada 20 ms o
// programa esvazia o FIFO, e a média de 200 ms usa TODAS as amostras do bloco (cerca de 42). O que vibra acima de 104 Hz
// (metade de 208) é cortado antes da conversão:
//  - LSM6DS3 (WHO_AM_I 0x69): XL_BW_SCAL_ODR = 1 (CTRL4_C bit 7) libera a escolha do filtro anti-falseamento analógico,
//    e BW_XL = 11 (CTRL1_XL bits 1:0) o põe em 50 Hz (folha de dados §9.12, tabelas 46 e 48, e §9.15). Sem o bit, a
//    208 Hz o filtro seria de 100 Hz (tabela 48), perto demais de 104 Hz.
//  - LSM6DS3TR-C (0x6A): esses bits são outros nele (LPF1_BW_SEL e BW0_XL no CTRL1_XL; DEN_XL_EN no CTRL4_C). Ficam em
//    0: o filtro digital LPF1 fica em ODR/2 (folha de dados do TR-C, CTRL8_XL).
// O LPF2 digital (CTRL8_XL e TAP_CFG) não é usado: a média de 200 ms das 42 amostras já é um passa-baixa, e o pico do
// bloco precisa da vibração rápida (buracos e lombadas).
//
// Leitura do FIFO (AN4650 §8): com giroscópio e acelerômetro na mesma taxa e sem decimação, os dados se repetem em
// conjuntos de 6 palavras de 16 bits: Gx Gy Gz XLx XLy XLz (§8.5.1, tabela 71). FIFO_STATUS1/2 (3Ah/3Bh) dão as palavras
// não lidas (DIFF_FIFO, 12 bits; 11 no TR-C, com o bit 3 do 3Bh sempre 0) e FIFO_STATUS3/4 (3Ch/3Dh) a posição da
// próxima palavra no conjunto (FIFO_PATTERN). Uma leitura de vários bytes a partir do 3Eh volta sozinha ao 3Eh depois do
// 3Fh (AN4650 §3.6.1; AN5130 §4.7.1): um conjunto inteiro sai numa leitura só.
// BDU (CTRL3_C bit 6): a folha do LSM6DS3 pede BDU = 0 para ler o FIFO (§9.52 a §9.57); a do TR-C pede BDU = 1 (§9.54).
uint8_t lsmAddr = 0, lsmId = 0;
const float LSM_G_PER_LSB = 0.000122f;    // ±4 g: 0,122 mg por unidade
const float LSM_DPS_PER_LSB = 0.00875f;   // ±245 °/s: 8,75 m°/s por unidade
// Ao configurar, as primeiras amostras ainda têm o filtro assentando: a 208 Hz com o filtro de 50 Hz são 4 do acelerômetro
// (AN4650 §2.6.2, tabela 12) e 2 do giroscópio (§2.7.1, tabela 17). Descarta 4 conjuntos.
const uint8_t LSM_DESCARTA = 4;
const uint8_t LSM_LOTE = 8;               // conjuntos por leitura: 96 bytes (o buffer do Wire tem 128)
const uint8_t LSM_MAX_POR_VEZ = 32;       // limite por passo (154 ms de dados); se atrasar, o resto sai no passo seguinte
int32_t imuSomaG[3], imuSomaA[3];         // somas em unidades cruas: contas exatas, sem perder casas
int64_t imuQuadA[3];                      // soma dos quadrados (desvio padrão)
int16_t imuMinA[3], imuMaxA[3];
float imuPeak = 0;
int imuCount = 0;
uint8_t lsmDescartar = 0;
float lsmTemp = NAN;                      // temperatura do chip, a última lida
uint32_t lsmRespondeu = 0;

void imuZera() {
  for (int i = 0; i < 3; i++) {
    imuSomaG[i] = imuSomaA[i] = 0;
    imuQuadA[i] = 0;
    imuMinA[i] = INT16_MAX;
    imuMaxA[i] = INT16_MIN;
  }
  imuPeak = 0;
  imuCount = 0;
}

// Liga os dois sensores a 208 Hz e o FIFO em modo contínuo. Os valores de cada registrador estão comentados com a seção.
bool lsmConfigura(uint8_t addr, uint8_t id) {
  bool trc = id == 0x6A;
  return i2cWrite(addr, 0x0A, 0x00)                  // FIFO_CTRL5: bypass, esvazia o FIFO (AN4650 §8.2.1)
      && i2cWrite(addr, 0x12, trc ? 0x44 : 0x04)     // CTRL3_C: IF_INC (endereço automático); BDU só no TR-C (acima)
      && i2cWrite(addr, 0x13, trc ? 0x00 : 0x80)     // CTRL4_C: XL_BW_SCAL_ODR no LSM6DS3 (§9.15); 0 no TR-C
      && i2cWrite(addr, 0x10, trc ? 0x58 : 0x5B)     // CTRL1_XL: 0101 = 208 Hz, 10 = ±4 g, 11 = filtro de 50 Hz (§9.12)
      && i2cWrite(addr, 0x11, 0x50)                  // CTRL2_G: 0101 = 208 Hz, 00 = ±245 °/s (§9.13)
      && i2cWrite(addr, 0x06, 0x00)                  // FIFO_CTRL1 e 2: sem limite (FTH) nem passos/tempo no FIFO (§9.3, §9.4)
      && i2cWrite(addr, 0x07, 0x00)
      && i2cWrite(addr, 0x08, 0x09)                  // FIFO_CTRL3: giroscópio 001 e acelerômetro 001, sem decimação (§9.5)
      && i2cWrite(addr, 0x09, 0x00)                  // FIFO_CTRL4: sem o 3º e o 4º conjunto (§9.6)
      && i2cWrite(addr, 0x0A, 0x2E);                 // FIFO_CTRL5: ODR do FIFO 0101 = 208 Hz, modo 110 = contínuo (§9.7)
}

// Temperatura do chip (OUT_TEMP 20h/21h, §9.27): 0 = 25 °C; 16 unidades por °C no LSM6DS3 (tabela 5), 256 no TR-C.
// Com BDU = 0 (LSM6DS3), o byte alto pode mudar entre as duas metades: lê duas vezes e só aceita se baterem (1 °C).
void lsmLeTemp() {
  uint8_t t[4];
  if (!i2cRead(lsmAddr, 0x20, t, 2) || !i2cRead(lsmAddr, 0x20, t + 2, 2)) return;
  int16_t r1 = (int16_t)((t[1] << 8) | t[0]);
  int16_t r2 = (int16_t)((t[3] << 8) | t[2]);
  float lsb = lsmId == 0x6A ? 256.0f : 16.0f;
  if (abs(r1 - r2) > (int)lsb) return;
  lsmTemp = 25.0f + r2 / lsb;
}

void lsmBegin(bool silencioso) {
  for (uint8_t addr : LSM_ADDRS) {
    uint8_t id = 0;
    // WHO_AM_I: 0x69 no LSM6DS3, 0x6A no LSM6DS3TR-C (os registradores que mudam entre os dois estão em lsmConfigura)
    if (!i2cRead(addr, 0x0F, &id, 1)) continue;
    if (id != 0x69 && id != 0x6A) {
      if (!silencioso) {
        char line[48];
        snprintf(line, sizeof(line), "# lsm6ds3 id desconhecido 0x%02X em 0x%02X", id, addr);
        sendLine(line);
      }
      continue;
    }
    if (lsmConfigura(addr, id)) {
      lsmAddr = addr;
      lsmId = id;
      lsmDescartar = LSM_DESCARTA;
      lsmTemp = NAN;
      imuZera();
      lsmRespondeu = millis();
      char line[48];
      snprintf(line, sizeof(line), "# lsm6ds3 ok em 0x%02X (id 0x%02X)", addr, id);
      sendLine(line);
      return;
    }
  }
  lsmAddr = 0;
  if (!silencioso) sendLine("# lsm6ds3 ausente");
}

void lsmSleep() {
  if (!lsmAddr) return;
  i2cWrite(lsmAddr, 0x0A, 0x00);   // FIFO em bypass
  i2cWrite(lsmAddr, 0x10, 0x00);
  i2cWrite(lsmAddr, 0x11, 0x00);
}

// Um conjunto do FIFO (12 bytes: Gx Gy Gz XLx XLy XLz, byte baixo primeiro).
void lsmAmostra(const uint8_t *b) {
  if (lsmDescartar) {
    lsmDescartar--;
    return;
  }
  int16_t r[6];
  for (int i = 0; i < 6; i++) r[i] = (int16_t)((b[2 * i + 1] << 8) | b[2 * i]);
  for (int i = 0; i < 3; i++) {
    imuSomaG[i] += r[i];
    int16_t a = r[3 + i];
    imuSomaA[i] += a;
    imuQuadA[i] += (int32_t)a * a;
    if (a < imuMinA[i]) imuMinA[i] = a;
    if (a > imuMaxA[i]) imuMaxA[i] = a;
  }
  float ax = r[3] * LSM_G_PER_LSB, ay = r[4] * LSM_G_PER_LSB, az = r[5] * LSM_G_PER_LSB;
  float dev = fabsf(sqrtf(ax * ax + ay * ay + az * az) - 1.0f);
  if (dev > imuPeak) imuPeak = dev;
  imuCount++;
}

// Esvazia o FIFO: só conjuntos inteiros, a partir do Gx.
void lsmSample(uint32_t agora) {
  uint8_t st[4];
  if (!i2cRead(lsmAddr, 0x3A, st, 4)) return;                 // FIFO_STATUS1 a 4
  uint16_t palavras = ((st[1] & 0x0F) << 8) | st[0];
  uint16_t padrao = ((st[3] & 0x03) << 8) | st[2];
  if (padrao >= 6) return;                                    // fora do padrão de 6 palavras: espera a próxima
  uint8_t b[LSM_LOTE * 12];
  if (padrao) {                                               // no meio de um conjunto: joga fora até o próximo Gx
    uint8_t resto = 6 - padrao;
    if (palavras < resto) return;
    if (!i2cRead(lsmAddr, 0x3E, b, resto * 2)) return;
    palavras -= resto;
  }
  uint16_t conjuntos = palavras / 6;
  if (conjuntos > LSM_MAX_POR_VEZ) conjuntos = LSM_MAX_POR_VEZ;
  while (conjuntos) {
    uint8_t k = conjuntos < LSM_LOTE ? conjuntos : LSM_LOTE;
    if (!i2cRead(lsmAddr, 0x3E, b, k * 12)) return;
    lsmRespondeu = agora;
    for (uint8_t i = 0; i < k; i++) lsmAmostra(b + 12 * i);
    conjuntos -= k;
  }
}

void sendImu(uint32_t agora) {
  if (imuCount == 0) {   // nenhuma leitura no intervalo: avisa no máximo a cada 5 s
    static uint32_t lastWarn = 0;
    if (agora - lastWarn >= 5000) {
      lastWarn = agora;
      sendLine("# lsm6ds3 sem resposta");
    }
    return;
  }
  lsmLeTemp();
  double n = imuCount;
  float a[3], g[3], sd[3];
  for (int i = 0; i < 3; i++) {
    double media = imuSomaA[i] / n;
    double var = imuQuadA[i] / n - media * media;   // desvio padrão do bloco (população: divide por n)
    a[i] = media * LSM_G_PER_LSB;
    g[i] = imuSomaG[i] / n * LSM_DPS_PER_LSB;
    sd[i] = var > 0 ? sqrt(var) * LSM_G_PER_LSB : 0;
  }
  char line[160];
  // Mesmo formato da 2.2 (o app lê exatamente assim), só gx, gy e gz com 3 casas
  snprintf(line, sizeof(line), "# lsm6ds3 ax=%.3f ay=%.3f az=%.3f gx=%.3f gy=%.3f gz=%.3f pico=%.2f",
           a[0], a[1], a[2], g[0], g[1], g[2], imuPeak);
  sendLine(line);
  if (!isnan(lsmTemp)) {
    snprintf(line, sizeof(line),
             "# imu2 n=%d temp=%.2f xmin=%.3f xmax=%.3f ymin=%.3f ymax=%.3f zmin=%.3f zmax=%.3f xsd=%.3f ysd=%.3f zsd=%.3f",
             imuCount, lsmTemp, imuMinA[0] * LSM_G_PER_LSB, imuMaxA[0] * LSM_G_PER_LSB, imuMinA[1] * LSM_G_PER_LSB,
             imuMaxA[1] * LSM_G_PER_LSB, imuMinA[2] * LSM_G_PER_LSB, imuMaxA[2] * LSM_G_PER_LSB, sd[0], sd[1], sd[2]);
    sendLine(line);
  }
  imuZera();
}

// ---------------------------------------------------------------- Magnetômetro: QMC5883L, QMC5883P ou HMC5883L
enum MagChip { MAG_NENHUM, MAG_QMC5883L, MAG_QMC5883P, MAG_HMC5883L };
MagChip magChip = MAG_NENHUM;
uint8_t magAddr = 0;
float magUtPerLsb = 0;   // microtesla por unidade (1 gauss = 100 µT)
float magSum[3];
int magCount = 0;
uint32_t magRespondeu = 0;

void magBegin(bool silencioso) {
  uint8_t id[3] = {0, 0, 0};
  const char *name = nullptr;
  if (i2cRead(0x0D, 0x0D, id, 1) && id[0] == 0xFF &&
      i2cWrite(0x0D, 0x0B, 0x01) &&                // período de SET/RESET recomendado pela folha de dados
      // Control 1 (09h): OSR 512 (bits 7:6 = 00), ±8 G (5:4 = 01), 50 Hz (3:2 = 01), contínuo (1:0 = 01). A 2.2 usava
      // 0x1D, que é 200 Hz (ODR 11), e não os 50 Hz do comentário de então (folha de dados do QMC5883L, Control Register 1).
      i2cWrite(0x0D, 0x09, 0x15)) {
    magChip = MAG_QMC5883L; magAddr = 0x0D; magUtPerLsb = 100.0f / 3000.0f; name = "qmc5883l";
  } else if (i2cRead(0x2C, 0x00, id, 1) && id[0] == 0x80 &&
      i2cWrite(0x2C, 0x29, 0x06) &&                // sinal dos eixos, como no exemplo da folha de dados
      i2cWrite(0x2C, 0x0B, 0x08) &&                // SET/RESET ligado, ±8 G
      i2cWrite(0x2C, 0x0A, 0xCD)) {                // modo normal, 200 Hz
    magChip = MAG_QMC5883P; magAddr = 0x2C; magUtPerLsb = 100.0f / 3750.0f; name = "qmc5883p";
  } else if (i2cRead(0x1E, 0x0A, id, 3) && id[0] == 'H' && id[1] == '4' && id[2] == '3' &&
      i2cWrite(0x1E, 0x00, 0x70) &&                // média de 8, 15 Hz
      i2cWrite(0x1E, 0x01, 0x20) &&                // ±1,3 G: 1090 unidades por gauss
      i2cWrite(0x1E, 0x02, 0x00)) {                // contínuo
    magChip = MAG_HMC5883L; magAddr = 0x1E; magUtPerLsb = 100.0f / 1090.0f; name = "hmc5883l";
  }
  if (!name) {
    magChip = MAG_NENHUM;
    if (!silencioso) sendLine("# mag ausente");
    return;
  }
  magRespondeu = millis();
  char line[48];
  snprintf(line, sizeof(line), "# mag ok %s em 0x%02X", name, magAddr);
  sendLine(line);
}

void magSleep() {
  if (magChip == MAG_QMC5883L) i2cWrite(magAddr, 0x09, 0x00);
  else if (magChip == MAG_QMC5883P) i2cWrite(magAddr, 0x0A, 0x00);
  else if (magChip == MAG_HMC5883L) i2cWrite(magAddr, 0x02, 0x03);
}

void magSample(uint32_t agora) {
  uint8_t b[6];
  int16_t x, y, z;
  if (magChip == MAG_QMC5883L) {
    // Status (06h): bit 0 DRDY (dado novo; a leitura dos dados o apaga), bit 1 OVL (algum eixo passou da faixa).
    uint8_t st;
    if (!i2cRead(magAddr, 0x06, &st, 1) || !(st & 0x01)) return;   // sem dado novo desde a última leitura
    if (!i2cRead(magAddr, 0x00, b, 6)) return;      // X, Y, Z, byte baixo primeiro
    magRespondeu = agora;
    if (st & 0x02) return;                          // estouro da faixa: leitura descartada
    x = (int16_t)(b[1] << 8 | b[0]); y = (int16_t)(b[3] << 8 | b[2]); z = (int16_t)(b[5] << 8 | b[4]);
  } else if (magChip == MAG_QMC5883P) {
    if (!i2cRead(magAddr, 0x01, b, 6)) return;      // X, Y, Z, byte baixo primeiro
    x = (int16_t)(b[1] << 8 | b[0]); y = (int16_t)(b[3] << 8 | b[2]); z = (int16_t)(b[5] << 8 | b[4]);
  } else {
    if (!i2cRead(magAddr, 0x03, b, 6)) return;      // X, Z, Y, byte alto primeiro
    x = (int16_t)(b[0] << 8 | b[1]); z = (int16_t)(b[2] << 8 | b[3]); y = (int16_t)(b[4] << 8 | b[5]);
    if (x == -4096 || y == -4096 || z == -4096) return;   // estouro da faixa
  }
  magRespondeu = agora;
  magSum[0] += x * magUtPerLsb;
  magSum[1] += y * magUtPerLsb;
  magSum[2] += z * magUtPerLsb;
  magCount++;
}

void sendMag(uint32_t agora) {
  if (magCount == 0) {
    static uint32_t lastWarn = 0;
    if (agora - lastWarn >= 5000) {
      lastWarn = agora;
      sendLine("# mag sem resposta");
    }
    return;
  }
  char line[80];
  snprintf(line, sizeof(line), "# mag x=%.1f y=%.1f z=%.1f", magSum[0] / magCount, magSum[1] / magCount, magSum[2] / magCount);
  sendLine(line);
  magSum[0] = magSum[1] = magSum[2] = 0;
  magCount = 0;
}

// ---------------------------------------------------------------- Tensão da bateria
bool batOk = false;
float batRest = 0, batLowest = 99, batMin = 99, batSum = 0;
uint16_t batN = 0;
const uint8_t BAT_BLOCK = 10;   // média de 100 ms para o "menor": a tensão sustentada da partida
float batBlockSum = 0;
uint8_t batBlockN = 0;

// Uma leitura = a mediana de BAT_MEDIANA conversões seguidas (cerca de 0,3 ms): um pico do rádio do Bluetooth numa
// conversão não chega ao valor (na 2.2 ele ia direto para o "min"). A média de 1 s, o min, o repouso e o menor seguem iguais.
float batRead() {
  uint32_t mv[BAT_MEDIANA] = {};
  for (uint8_t i = 0; i < BAT_MEDIANA; i++) {   // ordena ao inserir (7 valores)
    uint32_t v = analogReadMilliVolts(BAT_PIN);
    uint8_t j = i;
    for (; j > 0 && mv[j - 1] > v; j--) mv[j] = mv[j - 1];
    mv[j] = v;
  }
  return mv[BAT_MEDIANA / 2] / 1000.0f * BAT_DIVISOR * BAT_AJUSTE;
}

// Calibração do ADC que o analogReadMilliVolts usa (o core 3.x escolhe sozinho pelo eFuse gravado na fábrica):
// efuse_tp (dois pontos, a melhor), efuse_vref (referência medida) ou padrao (supõe 1100 mV; sem eFuse, a referência
// real varia de 1000 a 1200 mV entre chips).
const char *adcCalibracao() {
#if defined(ADC_CALI_SCHEME_LINE_FITTING_SUPPORTED) && ADC_CALI_SCHEME_LINE_FITTING_SUPPORTED && CONFIG_IDF_TARGET_ESP32
  adc_cali_line_fitting_efuse_val_t v;
  if (adc_cali_scheme_line_fitting_check_efuse(&v) != ESP_OK) return "desconhecida";
  if (v == ADC_CALI_LINE_FITTING_EFUSE_VAL_EFUSE_TP) return "efuse_tp";
  if (v == ADC_CALI_LINE_FITTING_EFUSE_VAL_EFUSE_VREF) return "efuse_vref";
  return "padrao";
#else
  return "desconhecida";
#endif
}

void batBegin() {
  analogSetPinAttenuation(BAT_PIN, ADC_11db);   // até ~3,1 V no pino (18,6 V na bateria)
  float sum = 0;
  for (int i = 0; i < 32; i++) sum += batRead();
  batRest = sum / 32;
  batOk = batRest >= BAT_MIN_V;
  batLowest = batRest;
}

// Partida (2.4): acompanha cada partida pelas leituras de 10 ms e pelas médias de 100 ms. Limites relativos à tensão
// de antes, para valer com qualquer calibração (o app aplica o fator da bateria em cima).
const float PART_QUEDA_V = 1.5f;      // média de 100 ms tanto abaixo da tensão de antes: o motor de partida girando
const float PART_VOLTA_V = 0.7f;      // a média voltou a menos disso da tensão de antes: a partida acabou
const float PART_CARGA_V = 0.6f;      // tanto acima da tensão de antes: o alternador carregando (o motor pegou)
const float PART_CARREGANDO_V = 0.5f; // a tensão de antes já está tanto acima do repouso: alternador ligado, não procura
const uint32_t PART_MAX_MS = 15000;   // partida mais longa que isso termina aqui (fica registrada)
const uint32_t PART_RECUPERA_MS = 10000;
enum { PART_ESPERA, PART_GIRANDO, PART_RECUPERA } partEstado = PART_ESPERA;
float partAntes = 0, partPico = 99, partMenor = 99, blocoMin = 99;
uint32_t partIni = 0, partFim = 0;
// Linhas da partida atual (tentativas até pegar), repetidas a cada 10 s: o app pode ter conectado depois da partida.
// Só a tarefa dos sensores mexe nelas. Uma partida nova depois de uma que pegou começa a lista de novo.
const uint8_t PART_LINHAS = 4;
char partLinhas[PART_LINHAS][100];
uint8_t partN = 0;
bool partPegou = false;

void enviaPartida(float recuperaS) {
  if (partPegou) { partN = 0; partPegou = false; }
  char *line = partLinhas[partN < PART_LINHAS ? partN++ : PART_LINHAS - 1];
  snprintf(line, sizeof(partLinhas[0]), "# partida menor=%.2f pico=%.2f duracao=%.2fs recupera=%.2fs antes=%.2f",
           partMenor, partPico, (partFim - partIni) / 1000.0f, recuperaS, partAntes);
  if (recuperaS >= 0) partPegou = true;
  sendLine(line);
}

void repetePartida() {
  for (uint8_t i = 0; i < partN; i++) sendLine(partLinhas[i]);
}

// Uma média de 100 ms nova (avg), com a menor leitura de 10 ms dentro dela (min).
void partidaBloco(float avg, float min, uint32_t agora) {
  switch (partEstado) {
    case PART_ESPERA:
      if (partAntes > 0 && partAntes < batRest + PART_CARREGANDO_V && avg < partAntes - PART_QUEDA_V) {
        partEstado = PART_GIRANDO;
        partIni = agora - BAT_BLOCK * PASSO_MS;
        partPico = min;
        partMenor = avg;
      } else {
        // Tensão de antes: média lenta (cerca de 1 s) fora da partida
        partAntes = partAntes > 0 ? partAntes + (avg - partAntes) * 0.1f : avg;
      }
      break;
    case PART_GIRANDO:
      if (min < partPico) partPico = min;
      if (avg < partMenor) partMenor = avg;
      if (avg >= partAntes - PART_VOLTA_V || agora - partIni >= PART_MAX_MS) {
        partFim = agora;
        partEstado = PART_RECUPERA;
      }
      break;
    case PART_RECUPERA:
      if (avg >= partAntes + PART_CARGA_V || agora - partFim >= PART_RECUPERA_MS) {
        enviaPartida(avg >= partAntes + PART_CARGA_V ? (agora - partFim) / 1000.0f : -1.0f);
        partEstado = PART_ESPERA;
        partAntes = avg;   // carregando: fica acima do repouso e não procura outra partida até o motor parar
      } else if (avg < partAntes - PART_QUEDA_V) {
        // Nova tentativa antes de carregar (o motor não pegou): fecha esta sem carga e começa a outra
        enviaPartida(-1.0f);
        partEstado = PART_GIRANDO;
        partIni = agora - BAT_BLOCK * PASSO_MS;
        partPico = min;
        partMenor = avg;
      }
      break;
  }
}

void batSample() {
  float v = batRead();
  batSum += v;
  batN++;
  if (v < batMin) batMin = v;
  if (v < blocoMin) blocoMin = v;
  batBlockSum += v;
  if (++batBlockN >= BAT_BLOCK) {
    float avg = batBlockSum / batBlockN;
    if (avg < batLowest) batLowest = avg;
    partidaBloco(avg, blocoMin, millis());
    batBlockSum = 0;
    batBlockN = 0;
    blocoMin = 99;
  }
}

void sendBattery() {
  if (!batN) return;
  char line[80];
  snprintf(line, sizeof(line), "# bateria v=%.2f min=%.2f repouso=%.2f menor=%.2f", batSum / batN, batMin, batRest, batLowest);
  sendLine(line);
  batSum = 0;
  batN = 0;
  batMin = 99;
}

// ---------------------------------------------------------------- Tarefa dos sensores: ritmo fixo de 10 ms
void tarefaSensores(void *) {
  esp_task_wdt_add(NULL);
  TickType_t proximo = xTaskGetTickCount();
  uint32_t passo = 0, ultimaProcura = millis();
  for (;;) {
    if (pedidoDormir) paraParaDormir(PARADA_SENSORES);
    esp_task_wdt_reset();
    uint32_t agora = millis();

    if (batOk && passo % BAT_A_CADA == 0) batSample();
    if (batOk && passo % BAT_ENVIA == 0) sendBattery();
    if (batOk && passo % PART_REPETE == 0) repetePartida();

    if (lsmAddr) {
      if (passo % IMU_A_CADA == 0) lsmSample(agora);
      if (passo % IMU_ENVIA == 0) sendImu(agora);
      if (agora - lsmRespondeu > SENSOR_PERDIDO_MS) lsmAddr = 0;   // sumiu: volta para a procura
    }
    if (magChip != MAG_NENHUM) {
      if (passo % (magChip == MAG_QMC5883L ? MAG_A_CADA : MAG_A_CADA_OUTROS) == 0) magSample(agora);
      if (passo % MAG_ENVIA == 0) sendMag(agora);
      if (agora - magRespondeu > SENSOR_PERDIDO_MS) magChip = MAG_NENHUM;
    }
    if (bmpOk) {
      bmpPasso(agora);
      if (bmpRespondeu && agora - bmpRespondeu > BMP_ENVIA_MS + SENSOR_PERDIDO_MS) {
        sendLine("# bmp180 sem resposta");
        bmpOk = false;
        bmpRespondeu = 0;
        bmpFase = BMP_PARADO;
        bmpN = 0;
      }
    }

    // Sensor ausente ou perdido: procura de novo (cabo encaixado depois, mau contato que voltou)
    if (agora - ultimaProcura >= SENSOR_PROCURA_MS) {
      ultimaProcura = agora;
      if (!lsmAddr) lsmBegin(true);
      if (magChip == MAG_NENHUM) magBegin(true);
      if (!bmpOk) {
        bmpBegin(true);
        if (bmpOk) bmpRespondeu = agora;
      }
    }

    passo++;
    vTaskDelayUntil(&proximo, pdMS_TO_TICKS(PASSO_MS));
  }
}

// ---------------------------------------------------------------- Descanso
// Tráfego de verdade logo depois de acordar? (ou a linha presa em nível baixo: aí não adianta dormir)
bool atividadeReal() {
  uint32_t mudancas = 0;
  bool sempreBaixo = true;
  int ultimo = gpio_get_level(RX_PIN);
  for (uint32_t t0 = millis(); millis() - t0 < ACORDA_JANELA_MS;) {
    int nivel = gpio_get_level(RX_PIN);
    if (nivel) sempreBaixo = false;
    if (nivel != ultimo) {
      mudancas++;
      ultimo = nivel;
    }
  }
  return mudancas >= ACORDA_MUDANCAS || sempreBaixo;
}

// Dorme até a rede CAN acordar. Na volta, reinicia: Bluetooth e TWAI começam do zero.
void rest() {
  char line[64];
  snprintf(line, sizeof(line), "# descanso: rede parada ha %lu s", IDLE_MS / 1000);
  sendLine(line);
  esperaSaida(1000);
  pedidoDormir = true;
  xEventGroupWaitBits(pausa, PARADA_CAN | PARADA_SENSORES | PARADA_SAIDA, pdFALSE, pdTRUE, pdMS_TO_TICKS(3000));
  esp_task_wdt_delete(NULL);
  canPara();
  bt.end();
  lsmSleep();
  magSleep();
  ledsOff();   // no sono leve os pinos mantêm o nível: apagados
  // RX como entrada simples: repouso (recessivo) é nível alto; o primeiro bit dominante (baixo) acorda.
  gpio_reset_pin(RX_PIN);
  gpio_set_direction(RX_PIN, GPIO_MODE_INPUT);
  gpio_set_pull_mode(RX_PIN, GPIO_FLOATING);
  gpio_wakeup_enable(RX_PIN, GPIO_INTR_LOW_LEVEL);
  esp_sleep_enable_gpio_wakeup();
  for (;;) {
    restMark = REST_MAGIC;
    esp_light_sleep_start();
    if (atividadeReal()) break;
    falsosDespertares++;   // só ruído: volta a dormir sem reiniciar
  }
  ESP.restart();
}

// ---------------------------------------------------------------- Início e supervisor
uint32_t lastStats = 0;
const char *motivoInicio = "desconhecido";
std::atomic<uint32_t> btConexoes{0}, btQuedas{0}, btEngasgos{0};

// Entrada do Bluetooth (2.9): a BluetoothSerial entrega os bytes direto aqui (bt.onData), sem a fila dela de 512 bytes,
// que descarta o que não cabe. Um só escritor (a tarefa do Bluetooth) e um só leitor (o loop): o stream buffer do
// FreeRTOS dispensa trava nesse caso.
const size_t ENTRADA_TAM = 8192;
StreamBufferHandle_t entradaBuf = nullptr;
std::atomic<uint32_t> btEntradaPerdidos{0};
bool btEntradaNova = false;   // conexão nova: a linha pela metade da conexão anterior não vale (só o loop usa)

// Descarta o que sobrou na entrada (restos de uma atualização que falhou, por exemplo). Só o loop chama.
void btEntradaLimpa() {
  uint8_t lixo[64];
  while (entradaBuf && xStreamBufferReceive(entradaBuf, lixo, sizeof(lixo), 0) > 0) {
  }
  btEntradaNova = true;
}

void btRecebe(const uint8_t *dados, size_t n) {
  if (!entradaBuf || !n) return;
  size_t ok = xStreamBufferSend(entradaBuf, dados, n, 0);
  if (ok < n) btEntradaPerdidos += n - ok;
}

// Linha "# falha" do último travamento (2.5). Fica na memória RTC, e não só na RAM, porque o descanso termina num
// reinício (ESP.restart): se o app não conectou antes de o carro dormir, a linha ainda sai na próxima conexão. Só a
// falta de energia apaga (aí falhaMark não confere e tudo recomeça). O core dump da flash é apagado logo depois da
// primeira saída (pela USB, no início), para não repetir a cada início; quem guarda daí em diante é esta memória.
const uint32_t FALHA_MAGIC = 0x46414C48;
const uint8_t FALHA_REENVIOS = 3;          // conexões do app que ainda recebem a linha
const size_t FALHA_TAM = 256;              // "# falha" + tarefa + pc + 16 endereços + elf: cerca de 240 caracteres
RTC_NOINIT_ATTR uint32_t falhaMark;
RTC_NOINIT_ATTR uint32_t falhaRestantes;
RTC_NOINIT_ATTR char falhaLinha[FALHA_TAM];
std::atomic<bool> falhaPedida{false};      // o app entrou (senha certa): o supervisor manda a linha de novo

// Eventos do Bluetooth (SPP): roda na tarefa do Bluetooth, só conta (e pede a "# falha" ao supervisor).
void btEvento(esp_spp_cb_event_t ev, esp_spp_cb_param_t *p) {
  if (ev == ESP_SPP_SRV_OPEN_EVT) {
    btConexoes++;
    btAutorizado = false;
    btAbertoEm = millis();
    btAbriu = true;   // a "# falha" guardada sai depois da senha certa (senhaConfere)
  } else if (ev == ESP_SPP_CLOSE_EVT) {
    btQuedas++;
    btAutorizado = false;
  }
  else if (ev == ESP_SPP_CONG_EVT && p && p->cong.cong) btEngasgos++;
}

// Por que o ESP32 ligou; true em anormal (queda de tensão, cão de guarda, travamento).
bool motivoDoInicio(bool woke, const char **nome) {
  esp_reset_reason_t r = esp_reset_reason();
  if (woke) { *nome = "descanso"; return false; }
  switch (r) {
    case ESP_RST_POWERON: *nome = "energia"; return false;
    case ESP_RST_EXT: *nome = "pino_en"; return false;
    case ESP_RST_SW: *nome = "programa"; return false;
    case ESP_RST_DEEPSLEEP: *nome = "sono"; return false;
    case ESP_RST_BROWNOUT: *nome = "queda_de_tensao"; return true;
    case ESP_RST_PANIC: *nome = "travamento"; return true;
    case ESP_RST_INT_WDT:
    case ESP_RST_TASK_WDT:
    case ESP_RST_WDT: *nome = "cao_de_guarda"; return true;
    default: *nome = "desconhecido"; return false;
  }
}

// Valores da "# inicio" e da "# falha" vão sem espaço (o app separa os campos por espaço): troca o que não for
// letra, número, ponto, hífen ou sublinhado por "_".
void semEspaco(char *s) {
  for (; *s; s++) {
    char c = *s;
    bool ok = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '.' || c == '-' || c == '_';
    if (!ok) *s = '_';
  }
}

// 8 primeiros hex do SHA-256 do ELF deste programa ("" se o pacote não informar).
void elfSha8(char *dst, size_t tam) {
  dst[0] = 0;
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  if (tam >= 9) esp_app_get_elf_sha256(dst, 9);
#endif
}

// Lê o core dump da flash (gravado no último pânico) e monta a "# falha" em falhaLinha. true se havia um válido.
// Campo que o resumo não trouxer fica de fora.
bool falhaLeCoreDump() {
#if CONFIG_ESP_COREDUMP_ENABLE_TO_FLASH && CONFIG_ESP_COREDUMP_DATA_FORMAT_ELF
  if (esp_core_dump_image_check() != ESP_OK) return false;   // vazio ou corrompido (CRC)
  static esp_core_dump_summary_t r;   // cerca de 250 bytes: fora da pilha
  memset(&r, 0, sizeof(r));
  size_t n = (size_t)snprintf(falhaLinha, FALHA_TAM, "# falha");
  if (esp_core_dump_get_summary(&r) == ESP_OK) {
    char tarefa[sizeof(r.exc_task) + 1];
    memcpy(tarefa, r.exc_task, sizeof(r.exc_task));
    tarefa[sizeof(r.exc_task)] = 0;
    semEspaco(tarefa);
    if (tarefa[0] && n < FALHA_TAM) n += snprintf(falhaLinha + n, FALHA_TAM - n, " tarefa=%s", tarefa);
    if (r.exc_pc && n < FALHA_TAM) n += snprintf(falhaLinha + n, FALHA_TAM - n, " pc=0x%08lx", (unsigned long)r.exc_pc);
    uint32_t prof = r.exc_bt_info.depth;
    if (prof > 16) prof = 16;
    for (uint32_t i = 0; i < prof && n < FALHA_TAM; i++)
      n += snprintf(falhaLinha + n, FALHA_TAM - n, "%s0x%08lx", i ? "," : " bt=", (unsigned long)r.exc_bt_info.bt[i]);
    char elf[9];
    memcpy(elf, r.app_elf_sha256, 8);   // no resumo o SHA já vem em texto (hex)
    elf[8] = 0;
    semEspaco(elf);
    if (elf[0] && n < FALHA_TAM) snprintf(falhaLinha + n, FALHA_TAM - n, " elf=%s", elf);
  }
  falhaLinha[FALHA_TAM - 1] = 0;
  return true;
#else
  return false;   // pacote sem core dump na flash em ELF: não há o que ler
#endif
}

// No início: memória RTC de antes (se ainda valer) ou o core dump novo da flash, que tem preferência.
void falhaInicio() {
  if (esp_reset_reason() == ESP_RST_POWERON || falhaMark != FALHA_MAGIC || falhaRestantes > FALHA_REENVIOS ||
      strncmp(falhaLinha, "# falha", 7) != 0) {
    falhaMark = 0;   // memória RTC com lixo: nada guardado
    falhaRestantes = 0;
  }
  falhaLinha[FALHA_TAM - 1] = 0;
  if (falhaLeCoreDump()) {
    falhaMark = FALHA_MAGIC;
    falhaRestantes = FALHA_REENVIOS;
    uint32_t antes = estadoDescartado;
    sendLine(falhaLinha);
    // Só apaga se a linha entrou no buffer de saída (no início ele está vazio, então entra). O apagamento leva
    // cerca de 1 s e é feito antes de o TWAI começar: com a flash ocupada, a interrupção dele não perde quadros.
#if CONFIG_ESP_COREDUMP_ENABLE_TO_FLASH
    if (estadoDescartado == antes) esp_core_dump_image_erase();
#endif
  }
  // Sem core dump novo, a linha guardada (se houver) não sai pela USB a cada início: só nas conexões do app.
}

// Supervisor: o app conectou; manda a "# falha" guardada, até FALHA_REENVIOS conexões.
void falhaReenvia() {
  if (!falhaPedida.exchange(false)) return;
  if (falhaMark != FALHA_MAGIC || falhaRestantes == 0) return;
  delay(200);   // dá tempo de a conexão assentar (o hasClient da tarefa de saída)
  sendLine(falhaLinha);
  falhaRestantes = falhaRestantes - 1;
}

// ---------------------------------------------------------------- Atualização pelo app (2.6)
// Chave pública do projeto (ECDSA P-256). A privada fica fora do repositório; o release assina cada firmware com ela.
const char OTA_CHAVE_PUBLICA[] =
    "-----BEGIN PUBLIC KEY-----\n"
    "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAETbY12kz+DralvTbYs4kMYG9zDWO5\n"
    "OZOoDFgx9gfYphaHiJZt6MAEcftv/samQXM3mDpiwONt0TkHOPd58YVZsg==\n"
    "-----END PUBLIC KEY-----\n";
const size_t OTA_BLOCO = 4096;
const uint32_t OTA_ESPERA_MS = 15000;    // sem bytes por 15 s, desiste (a versão atual continua)
const uint32_t OTA_VALIDA_MS = 30000;    // versão nova rodando 30 s sem reiniciar: marcada como boa
const size_t OTA_LINHA_TAM = 320;        // "OTA" + tamanho + 64 do SHA + até 144 da assinatura
const size_t OTA_ASSINATURA_MAX = 80;    // DER de uma assinatura P-256: até 72 bytes

bool otaPendente = false;   // esta versão acabou de ser gravada pelo app e ainda não se confirmou
bool otaVoltou = false;     // a última gravada pelo app não subiu e o bootloader voltou para esta

// O Arduino marca a versão nova como boa logo no início; aqui quem marca é otaConfirma, depois de OTA_VALIDA_MS.
extern "C" bool verifyRollbackLater() { return true; }

void otaInicio() {
  esp_ota_img_states_t estado;
  const esp_partition_t *atual = esp_ota_get_running_partition();
  otaPendente = atual && esp_ota_get_state_partition(atual, &estado) == ESP_OK && estado == ESP_OTA_IMG_PENDING_VERIFY;
  otaVoltou = esp_ota_get_last_invalid_partition() != nullptr;
  // Vermelho uma vez só por volta: a marca fica na NVS e some quando uma atualização seguinte subir
  Preferences nvs;
  if (!nvs.begin("escuta", false)) return;
  bool avisado = nvs.getBool("voltou_av", false);
  if (otaVoltou && !avisado) {
    nvs.putBool("voltou_av", true);
    ledsVermelho();
  } else if (!otaVoltou && avisado) {
    nvs.remove("voltou_av");
  }
  nvs.end();
}

void otaConfirma() {
  if (!otaPendente || millis() < OTA_VALIDA_MS) return;
  if (esp_ota_mark_app_valid_cancel_rollback() == ESP_OK) {
    otaPendente = false;
    sendLine("# ota confirmada");
  }
}

const char *otaParticao() {
  const esp_partition_t *atual = esp_ota_get_running_partition();
  return atual ? atual->label : "?";
}

void otaErro(const char *motivo) {
  char line[64];
  snprintf(line, sizeof(line), "# ota erro motivo=%s", motivo);
  otaAtiva = false;
  ledsVermelho();
  sendOta(line);
}

// Hex → bytes; false se tiver caractere que não é hex ou não couber.
bool otaHex(const char *hex, size_t hexLen, uint8_t *out, size_t max, size_t *n) {
  if (hexLen % 2 || hexLen / 2 > max) return false;
  for (size_t i = 0; i < hexLen; i += 2) {
    char par[3] = {hex[i], hex[i + 1], 0};
    char *fim;
    long v = strtol(par, &fim, 16);
    if (*fim || !isxdigit((unsigned char)par[0]) || !isxdigit((unsigned char)par[1])) return false;
    out[i / 2] = (uint8_t)v;
  }
  *n = hexLen / 2;
  return true;
}

bool otaAssinaturaOk(const uint8_t *hash, const uint8_t *assinatura, size_t n) {
  mbedtls_pk_context pk;
  mbedtls_pk_init(&pk);
  bool ok = mbedtls_pk_parse_public_key(&pk, (const unsigned char *)OTA_CHAVE_PUBLICA, sizeof(OTA_CHAVE_PUBLICA)) == 0 &&
            mbedtls_pk_can_do(&pk, MBEDTLS_PK_ECKEY) &&
            mbedtls_pk_verify(&pk, MBEDTLS_MD_SHA256, hash, 32, assinatura, n) == 0;
  mbedtls_pk_free(&pk);
  return ok;
}

// Recebe a imagem e grava na outra área de programa. Roda no supervisor (o loop), que fica nela até acabar.
void otaExecuta(char *cab) {
  char *p = cab + 3;
  while (*p == ' ') p++;
  char *fim;
  unsigned long tam = strtoul(p, &fim, 10);
  char *sha = fim;
  while (*sha == ' ') sha++;
  char *ass = strchr(sha, ' ');
  uint8_t shaEsperado[32], assinatura[OTA_ASSINATURA_MAX];
  size_t nSha = 0, nAss = 0;
  if (fim == p || !ass || !otaHex(sha, ass - sha, shaEsperado, sizeof(shaEsperado), &nSha) || nSha != 32) {
    otaErro("cabecalho");
    return;
  }
  while (*ass == ' ') ass++;
  size_t assLen = strcspn(ass, " \r\n");
  if (!otaHex(ass, assLen, assinatura, sizeof(assinatura), &nAss) || nAss < 8) {
    otaErro("cabecalho");
    return;
  }
  const esp_partition_t *destino = esp_ota_get_next_update_partition(nullptr);
  if (!destino || destino == esp_ota_get_running_partition()) {
    otaErro("particao");
    return;
  }
  if (tam == 0 || tam > destino->size) {
    otaErro("tamanho");
    return;
  }
  otaAtiva = true;
  ledsOta(millis());
  esp_ota_handle_t h;
  // Apaga a área aos poucos, um setor por bloco (apagar tudo de uma vez pararia o loop por segundos)
  if (esp_ota_begin(destino, OTA_WITH_SEQUENTIAL_WRITES, &h) != ESP_OK) {
    otaErro("gravacao");
    return;
  }
  mbedtls_sha256_context ctx;
  mbedtls_sha256_init(&ctx);
  mbedtls_sha256_starts(&ctx, 0);
  static uint8_t bloco[OTA_BLOCO];
  esperaSaida(2000);   // o que já estava na fila de saída sai antes (2.9): as respostas da atualização não esperam atrás
  sendOta("# ota pronto bloco=4096");
  size_t recebido = 0;
  const char *falha = nullptr;
  while (recebido < tam && !falha) {
    size_t quer = tam - recebido < OTA_BLOCO ? tam - recebido : OTA_BLOCO;
    size_t n = 0;
    uint32_t t0 = millis();
    while (n < quer) {
      esp_task_wdt_reset();
      ledsOta(millis());
      size_t veio = xStreamBufferReceive(entradaBuf, bloco + n, quer - n, pdMS_TO_TICKS(20));
      if (veio > 0) {
        n += veio;
        t0 = millis();
      } else if (millis() - t0 > OTA_ESPERA_MS || !bt.hasClient()) {
        falha = "tempo";
        break;
      }
    }
    if (falha) break;
    if (esp_ota_write(h, bloco, n) != ESP_OK) {
      falha = "gravacao";
      break;
    }
    mbedtls_sha256_update(&ctx, bloco, n);
    recebido += n;
    char line[48];
    snprintf(line, sizeof(line), "# ota recebido=%lu", (unsigned long)recebido);
    sendOta(line);
  }
  uint8_t calculado[32];
  mbedtls_sha256_finish(&ctx, calculado);
  mbedtls_sha256_free(&ctx);
  if (!falha && memcmp(calculado, shaEsperado, 32) != 0) falha = "sha";
  if (!falha && !otaAssinaturaOk(calculado, assinatura, nAss)) falha = "assinatura";
  if (falha) {
    esp_ota_abort(h);
    otaErro(falha);
    return;
  }
  if (esp_ota_end(h) != ESP_OK) {   // confere o formato da imagem (cabeçalho e checksum do ESP-IDF)
    otaErro("imagem");
    return;
  }
  if (esp_ota_set_boot_partition(destino) != ESP_OK) {
    otaErro("particao");
    return;
  }
  sendOta("# ota verificado");
  sendOta("# ota reiniciando");
  esperaSaida(1000);
  delay(500);
  ESP.restart();
}

// ---------------------------------------------------------------- Senha do Bluetooth (2.7)
const char SENHA_PADRAO[] = "1234";
const size_t SENHA_MIN = 4, SENHA_MAX = 16;
const uint32_t SENHA_PRAZO_MS = 10000;      // conexão sem a senha certa nesse tempo cai
const uint32_t SENHA_DERRUBA_MS = 300;      // senha errada: tempo para a resposta sair antes de derrubar
const uint8_t SENHA_TENTATIVAS = 5;         // erradas seguidas antes de recusar por um tempo
const uint32_t SENHA_ESPERA_MS = 60000;     // primeira recusa; dobra a cada vez, até SENHA_ESPERA_MAX_MS
const uint32_t SENHA_ESPERA_MAX_MS = 3600000;

Preferences senhaNvs;
char senhaAtual[SENHA_MAX + 1];
bool senhaPropria = false;
uint8_t senhaErros = 0;                     // erradas seguidas (zera com a certa)
uint8_t senhaRecusas = 0;                   // quantas vezes já recusou por tempo (o tempo dobra)
uint32_t senhaRecusaAte = 0;
uint32_t senhaDerrubaEm = 0;                // 0 = nada marcado

bool senhaFormatoOk(const char *s) {
  size_t n = strlen(s);
  if (n < SENHA_MIN || n > SENHA_MAX) return false;
  for (size_t i = 0; i < n; i++)
    if (!isalnum((unsigned char)s[i])) return false;
  return true;
}

// Compara sem sair no primeiro caractere diferente (o tempo da resposta não entrega o começo da senha).
bool senhaIgual(const char *a, const char *b) {
  size_t na = strlen(a), nb = strlen(b);
  uint8_t dif = na != nb;
  for (size_t i = 0; i < SENHA_MAX; i++) dif |= (uint8_t)((i < na ? a[i] : 0) ^ (i < nb ? b[i] : 0));
  return dif == 0;
}

void senhaInicio() {
  strcpy(senhaAtual, SENHA_PADRAO);
  senhaPropria = false;
  if (!senhaNvs.begin("escuta", true)) return;   // primeira vez: a área ainda não existe; vale a de fábrica
  char lida[SENHA_MAX + 2] = {0};
  if (senhaNvs.getString("senha", lida, sizeof(lida)) > 0 && senhaFormatoOk(lida)) {
    strcpy(senhaAtual, lida);
    senhaPropria = strcmp(lida, SENHA_PADRAO) != 0;
  }
  senhaNvs.end();
}

bool senhaGrava(const char *nova) {
  if (!senhaNvs.begin("escuta", false)) return false;
  bool ok = senhaNvs.putString("senha", nova) == strlen(nova);
  senhaNvs.end();
  if (ok) {
    strcpy(senhaAtual, nova);
    senhaPropria = strcmp(nova, SENHA_PADRAO) != 0;
  }
  return ok;
}

// Resposta direto ao app, antes da senha certa (a tarefa de saída não escreve no Bluetooth nesse tempo).
void senhaDireta(const char *line) {
  char buf[64];
  int n = snprintf(buf, sizeof(buf), "%s\r\n", line);
  if (n > 0 && n < (int)sizeof(buf) && bt.hasClient()) bt.write((const uint8_t *)buf, n);
}

void senhaConfere(const char *dada) {
  uint32_t now = millis();
  if (senhaRecusaAte && (int32_t)(senhaRecusaAte - now) > 0) {
    char line[40];
    snprintf(line, sizeof(line), "# senha espera s=%lu", (unsigned long)((senhaRecusaAte - now + 999) / 1000));
    senhaDireta(line);
    senhaDerrubaEm = now + SENHA_DERRUBA_MS;
    return;
  }
  if (senhaIgual(dada, senhaAtual)) {
    senhaErros = 0;
    senhaRecusas = 0;
    senhaRecusaAte = 0;
    senhaDireta(senhaPropria ? "# senha ok senha=propria" : "# senha ok senha=padrao");
    btAutorizado = true;
    falhaPedida = true;   // a "# falha" guardada sai agora, como saía ao conectar
    return;
  }
  senhaDireta("# senha errada");
  senhaDerrubaEm = now + SENHA_DERRUBA_MS;
  if (++senhaErros >= SENHA_TENTATIVAS) {
    senhaErros = 0;
    uint32_t espera = SENHA_ESPERA_MS;
    for (uint8_t i = 0; i < senhaRecusas && espera < SENHA_ESPERA_MAX_MS; i++) espera *= 2;
    if (espera > SENHA_ESPERA_MAX_MS) espera = SENHA_ESPERA_MAX_MS;
    if (senhaRecusas < 255) senhaRecusas++;
    senhaRecusaAte = (now + espera) | 1;   // nunca 0 (0 = sem recusa)
  }
}

void senhaTroca(const char *nova) {
  if (!senhaFormatoOk(nova)) {
    sendLine("# senha erro motivo=formato");
    return;
  }
  if (!senhaGrava(nova)) {
    sendLine("# senha erro motivo=gravacao");
    return;
  }
  sendLine(senhaPropria ? "# senha trocada senha=propria" : "# senha trocada senha=padrao");
}

// Tempo desde um instante que outra tarefa grava (3.2). Ela pode gravar depois de o `agora` ser lido: o instante fica na
// frente, e a conta sem sinal daria ~49 dias (foi o que fez o ESP32 descansar com o motor ligado). Aí passou zero.
uint32_t passouDesde(uint32_t agora, uint32_t instante) {
  int32_t dif = (int32_t)(agora - instante);
  return dif > 0 ? (uint32_t)dif : 0;
}

// Supervisor: pede a senha a cada conexão nova e derruba quem não entrou a tempo ou errou.
void senhaVigia() {
  if (btAbriu.exchange(false)) {
    senhaDerrubaEm = 0;
    delay(200);   // dá tempo de a conexão assentar
    btEntradaLimpa();   // 2.9: nada da conexão anterior se mistura com a senha desta
    senhaDireta("# senha pedida v=" VERSAO);
  }
  if (!bt.hasClient() || btAutorizado) {
    senhaDerrubaEm = 0;
    return;
  }
  uint32_t now = millis();
  if ((senhaDerrubaEm && (int32_t)(now - senhaDerrubaEm) >= 0) || passouDesde(now, btAbertoEm.load()) > SENHA_PRAZO_MS) {
    senhaDerrubaEm = 0;
    bt.disconnect();
  }
}

// Pela USB (quem tem o cabo tem o ESP32 na mão): "SENHA-PADRAO" volta para a senha de fábrica.
void usbEntrada() {
  static char linha[24];
  static size_t n = 0;
  static bool descarta = false;
  while (Serial.available() > 0) {
    int c = Serial.read();
    if (c < 0) break;
    if (c == '\n' || c == '\r') {
      linha[n] = 0;
      if (!descarta && strcmp(linha, "SENHA-PADRAO") == 0)
        sendLine(senhaGrava(SENHA_PADRAO) ? "# senha padrao" : "# senha erro motivo=gravacao");
      n = 0;
      descarta = false;
    } else if (n < sizeof(linha) - 1) {
      linha[n++] = (char)c;
    } else {
      descarta = true;
    }
  }
}

// "VELOCIDADE AUTO" ou "VELOCIDADE <kbps>" (3.1): grava a escolha e pede a troca à tarefa CAN. Só muda como o ESP32
// escuta; nada sai para a rede.
void velComando(const char *v) {
  char line[48], t[8];
  if (strcmp(v, "AUTO") == 0) {
    velGrava("vel_fixa", 0);
    sendLine("# velocidade automatica");
    velPedido = 1;
    return;
  }
  uint32_t bps = velDeTexto(v);
  if (!bps) {
    sendLine("# velocidade erro motivo=valor");
    return;
  }
  velGrava("vel_fixa", bps);
  velTexto(bps, t, sizeof(t));
  snprintf(line, sizeof(line), "# velocidade fixa %s kbps", t);
  sendLine(line);
  velPedido = bps;
}

// Supervisor: junta o que chega pelo Bluetooth numa linha. Antes da senha certa, só "SENHA <senha>" vale; depois,
// "SENHA-NOVA <nova>" e "OTA ...". Uma linha longa demais é descartada inteira.
void btEntrada() {
  static char linha[OTA_LINHA_TAM];
  static size_t n = 0;
  static bool descarta = false;
  if (btEntradaNova) {
    btEntradaNova = false;
    n = 0;
    descarta = false;
  }
  uint8_t b;
  // Um byte por vez: depois da linha "OTA ...", o resto fica na entrada para a própria atualização ler
  while (entradaBuf && xStreamBufferReceive(entradaBuf, &b, 1, 0) == 1) {
    char c = (char)b;
    if (c == '\n' || c == '\r') {
      if (!descarta && n >= 4) {
        linha[n] = 0;
        n = 0;
        if (!btAutorizado) {
          if (strncmp(linha, "SENHA ", 6) == 0) senhaConfere(linha + 6);
        } else if (strncmp(linha, "SENHA-NOVA ", 11) == 0) {
          senhaTroca(linha + 11);
        } else if (strncmp(linha, "VELOCIDADE ", 11) == 0) {
          velComando(linha + 11);
        } else if (strncmp(linha, "OTA ", 4) == 0) {
          otaExecuta(linha);
          return;
        }
        memset(linha, 0, sizeof(linha));   // a senha não fica na memória
      }
      n = 0;
      descarta = false;
    } else if (n < OTA_LINHA_TAM - 1) {
      linha[n++] = (char)c;
    } else {
      descarta = true;
    }
  }
}

void setup() {
  bool woke = restMark == REST_MAGIC;
  restMark = 0;
  if (!woke) falsosDespertares = 0;   // ligou do zero: a memória RTC vem com lixo
  // Ligou na energia (ou a memória RTC se perdeu, como numa queda forte): o contador recomeça
  if (esp_reset_reason() == ESP_RST_POWERON || contaMark != CONTA_MAGIC) {
    contaMark = CONTA_MAGIC;
    reiniciosAnormais = 0;
  }
  if (motivoDoInicio(woke, &motivoInicio)) reiniciosAnormais++;
  Serial.setTxBufferSize(4096);
  Serial.begin(500000);
  batBegin();   // primeiro de tudo: a tensão em repouso, antes de a partida puxar a bateria
  ledsInit();

  saidaBuf = xStreamBufferCreate(SAIDA_TAM, 1);
  saidaMutex = xSemaphoreCreateMutex();
  pausa = xEventGroupCreate();
  wdtConfigura();
  xTaskCreatePinnedToCore(tarefaSaida, "saida", 4096, nullptr, 3, &tarefaSaidaH, 0);

  entradaBuf = xStreamBufferCreate(ENTRADA_TAM, 1);
  bt.onData(btRecebe);   // 2.9: os bytes vêm direto para a entradaBuf, sem a fila de 512 bytes da biblioteca
  bt.register_callback(btEvento);
  if (!bt.begin(BT_NAME)) sendLine("# ERRO Bluetooth nao iniciou; seguindo so pela USB");
  if (BT_POTENCIA_REDUZIDA) esp_bredr_tx_power_set(ESP_PWR_LVL_N0, ESP_PWR_LVL_P3);
  setCpuFrequencyMhz(CPU_MHZ);

  sendLine("# esp32-can-listen " VERSAO);
  if (woke) sendLine("# acordou: atividade na rede CAN");
  {
    // motivo e adc_cal ficam como antes (o app lê por chave=valor); a 2.5 acrescenta a identidade do build.
    char elf[9], idf[32], line[160];
    elfSha8(elf, sizeof(elf));
    semEspaco(elf);
    snprintf(idf, sizeof(idf), "%s", esp_get_idf_version());
    semEspaco(idf);
    size_t n = (size_t)snprintf(line, sizeof(line), "# inicio motivo=%s adc_cal=%s", motivoInicio, adcCalibracao());
    if (elf[0] && n < sizeof(line)) n += snprintf(line + n, sizeof(line) - n, " elf=%s", elf);
    if (idf[0] && n < sizeof(line)) n += snprintf(line + n, sizeof(line) - n, " idf=%s", idf);
#if defined(ESP_ARDUINO_VERSION_MAJOR)
    if (n < sizeof(line))
      snprintf(line + n, sizeof(line) - n, " core=%d.%d.%d", ESP_ARDUINO_VERSION_MAJOR, ESP_ARDUINO_VERSION_MINOR,
               ESP_ARDUINO_VERSION_PATCH);
#endif
    sendLine(line);
  }
  falhaInicio();   // "# falha", logo depois da "# inicio", se a flash guardar um travamento
  otaInicio();
  senhaInicio();
  if (!batOk) sendLine("# bateria ausente");

  i2cComeca();   // BMP180, LSM6DS3 e magnetômetro dividem o mesmo I2C
  bmpBegin(false);
  lsmBegin(false);
  magBegin(false);

  velInicio();   // 3.1: a velocidade fixa ou a última achada (50 kbps na primeira vez)
  if (!canInicia()) halt("TWAI nao iniciou");
  if (velFixa) {
    velAnuncia();
  } else {
    velProcurando = true;   // confirma a última achada (ou procura outra) antes de dizer a velocidade
    sendLine("# velocidade procurando");
  }
  ultimoQuadro = millis();

  xTaskCreatePinnedToCore(tarefaCan, "can", 4096, nullptr, 6, &tarefaCanH, 1);
  xTaskCreatePinnedToCore(tarefaSensores, "sensores", 4096, nullptr, 4, &tarefaSensoresH, 1);
  esp_task_wdt_add(NULL);   // o próprio loop (supervisor)
}

void loop() {
  esp_task_wdt_reset();
  senhaVigia();
  falhaReenvia();
  btEntrada();
  usbEntrada();
  otaConfirma();
  uint32_t now = millis();
  uint32_t semQuadro = passouDesde(now, ultimoQuadro.load());
  if (!ledsVermelhoAtivo(now)) leds(!(bt.hasClient() && btAutorizado) ? SEM_APP : semQuadro < CAPTURA_MS ? CAPTURANDO : SEM_REDE, now);
  // Só dorme com a linha em repouso; se o RX estiver preso em nível baixo, acordaria na hora.
  if (REST_ENABLED && semQuadro >= IDLE_MS && gpio_get_level(RX_PIN) == 1) rest();

  if (now - lastStats >= STATS_MS) {
    lastStats = now;
    twai_status_info_t st = {};
    twai_get_status_info(&st);
    char velAgora[8];
    velTexto(velBps, velAgora, sizeof(velAgora));
    char line[560];
    // Mesma linha da 1.7 (o app lê exatamente assim): perdidos soma os do TWAI e os que não couberam no buffer
    snprintf(line, sizeof(line), "# stats quadros=%lu perdidos=%lu erros=%lu", (unsigned long)quadros,
             (unsigned long)(st.rx_missed_count + st.rx_overrun_count + descartados), (unsigned long)st.bus_error_count);
    sendLine(line);
    snprintf(line, sizeof(line),
             "# saude v=" VERSAO " ligado=%lus heap_min=%lu buffer_max=%u%% descartados=%lu bt=%d alertas_erro=%lu passivo=%lu "
             "fila_cheia=%lu reinicios_can=%lu i2c_rec=%lu falsos_despertares=%lu "
             "motivo=%s reinicios_anormais=%lu bt_conexoes=%lu bt_quedas=%lu bt_engasgos=%lu "
             "bt_espera_max=%lums bt_espera_total=%lums bt_envios=%lu bt_bytes=%lu bt_falhas=%lu "
             "rx_fila=%lu rx_estouro=%lu rx_rec=%lu ota=1 particao=%s ota_estado=%s ota_voltou=%d senha=%s bmp_descartes=%lu bt_rx_perdidos=%lu kbps=%s vel=%s "
             "erro_bit=%lu erro_forma=%lu erro_stuff=%lu erro_outro=%lu erro_seg=%lu erro_dir=%s",
             (unsigned long)(now / 1000), (unsigned long)ESP.getMinFreeHeap(), (unsigned)(bufferMaximo * 100 / SAIDA_TAM),
             (unsigned long)(descartados + estadoDescartado), bt.hasClient() ? 1 : 0, (unsigned long)alertasErro,
             (unsigned long)alertasPassivo, (unsigned long)alertasFilaCheia, (unsigned long)reiniciosCan,
             (unsigned long)i2cRecuperacoes, (unsigned long)falsosDespertares, motivoInicio,
             (unsigned long)reiniciosAnormais, (unsigned long)btConexoes.load(), (unsigned long)btQuedas.load(),
             (unsigned long)btEngasgos.load(), (unsigned long)btEsperaMaxMs.exchange(0),
             (unsigned long)btEsperaTotalMs.exchange(0), (unsigned long)btEnvios.exchange(0),
             (unsigned long)btBytes.exchange(0), (unsigned long)btFalhas.exchange(0), (unsigned long)st.rx_missed_count,
             (unsigned long)st.rx_overrun_count, (unsigned long)st.rx_error_counter, otaParticao(),
             otaPendente ? "pendente" : "ok", otaVoltou ? 1 : 0, senhaPropria ? "propria" : "padrao",
             (unsigned long)bmpDescartes, (unsigned long)btEntradaPerdidos.load(), velAgora,
             velProcurando ? "procurando" : velFixa ? "fixa" : "auto", (unsigned long)errosBit.load(),
             (unsigned long)errosForma.load(), (unsigned long)errosStuff.load(), (unsigned long)errosOutro.load(),
             (unsigned long)erroSeg.load(), erroDir ? "rx" : "tx");
    sendLine(line);
  }
  delay(10);
}
