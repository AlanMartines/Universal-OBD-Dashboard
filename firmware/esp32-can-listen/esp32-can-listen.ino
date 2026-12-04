/*
 * Escuta passiva da rede CAN com ESP32 clássico + transceptor (TJA1050 ou SN65HVD230). Versão 2.2.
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
 * O que chega pela USB ou pelo Bluetooth é ignorado: o programa não recebe comandos.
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
 * Modo descanso: o pino 16 do OBD tem 12 V o tempo todo. Sem quadros na rede por IDLE_MS (o carro
 * desligado faz a rede dormir), o programa desliga o Bluetooth e o TWAI e põe o ESP32 em sono leve.
 * Atividade na rede (chave, porta, alarme) acorda o ESP32, que reinicia do zero e volta a escutar em
 * cerca de 2 s. Nada é enviado à rede para acordá-la.
 *
 * Sensores (todos recomendados; ausentes não travam nada), no I2C (SDA em D25, SCL em D26):
 *   BMP180:  # bmp180 temp=24.3C pressao=1013.2hPa                     (a cada 5 s)
 *   LSM6DS3: # lsm6ds3 ax=0.012 ay=-0.034 az=0.998 gx=0.1 gy=-0.2 gz=0.0 pico=0.15   (a cada 200 ms)
 *   GY-273 (QMC5883L, QMC5883P ou HMC5883L): # mag x=12.3 y=-4.5 z=30.1           (a cada 200 ms)
 *   Bateria (divisor R5 100 kΩ / R6 20 kΩ no D34): # bateria v=12.63 min=12.41 repouso=12.58 menor=9.87  (a cada 1 s)
 * Saúde (a cada 10 s, junto do "# stats"):
 *   # saude v=2.2 ligado=123s heap_min=150000 buffer_max=3% descartados=0 bt=1 alertas_erro=0 passivo=0
 *     fila_cheia=0 reinicios_can=0 i2c_rec=0 falsos_despertares=0 motivo=energia reinicios_anormais=0
 *     bt_conexoes=1 bt_quedas=0 bt_engasgos=0 bt_espera_max=3ms bt_espera_total=40ms bt_envios=250 bt_bytes=27000
 *     bt_falhas=0
 *
 * LEDs de estado: os mesmos da 1.7 (azul da placa no D2 e o tricolor opcional: comum D18, R TX2, G RX2, B D4).
 * Placa: "ESP32 Dev Module", partição Huge APP, no pacote esp32 da Espressif (2.x ou 3.x). Guia: README.md.
 */
#include <BluetoothSerial.h>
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

#define VERSAO "2.2"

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
const unsigned long AMB_MS = 5000;   // o app descarta leituras com mais de 10 s

// Tensão da bateria: divisor R5 100 kΩ / R6 20 kΩ no D34 (ADC1, que funciona com o Bluetooth ligado).
const int BAT_PIN = 34;
const float BAT_DIVISOR = (100.0f + 20.0f) / 20.0f;   // 12 V viram 2,00 V no pino (com 22 kΩ no R6: (100 + 22) / 22)
const float BAT_AJUSTE = 1.0f;                       // correção fina; prefira calibrar no app
const float BAT_MIN_V = 4.0f;                        // abaixo disso não há divisor (o ESP32 nem ligaria)

const uint8_t LSM_ADDRS[] = {0x6A, 0x6B};  // SA0 no GND ou no 3V3

// Ritmo da tarefa dos sensores: um passo a cada 10 ms.
const uint32_t PASSO_MS = 10;
const uint32_t BAT_A_CADA = 1;     // 100 Hz
const uint32_t BAT_ENVIA = 100;    // 1 s
const uint32_t IMU_A_CADA = 2;     // 50 Hz
const uint32_t IMU_ENVIA = 20;     // 200 ms
const uint32_t MAG_A_CADA = 5;     // 20 Hz
const uint32_t MAG_ENVIA = 20;     // 200 ms

// LEDs de estado. O LED da placa acende com nível alto.
const int LED_PLACA = 2;
const bool LED_RGB = true;           // false se não houver LED tricolor (os pinos ficam livres)
const bool LED_ANODO_COMUM = true;   // true: anodo comum (D18 em 3,3 V), o do projeto; false: catodo comum (D18 em 0 V)
const int LED_COMUM = 18;
const int LED_R = 17, LED_G = 16, LED_B = 4;
const unsigned long CAPTURA_MS = 1000;  // quadro mais recente que isso conta como "capturando"
const unsigned long PISCA_MS = 80;      // tempo aceso de cada piscada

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
std::atomic<uint32_t> i2cRecuperacoes{0};
volatile size_t bufferMaximo = 0;

// ---------------------------------------------------------------- Saída: buffer único, uma tarefa escreve
// Põe linhas inteiras no buffer (nunca corta uma no meio). prioridade = estado e sensores (podem usar a reserva).
bool saida(const char *s, size_t n, bool prioridade) {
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
  char buf[400];
  int n = snprintf(buf, sizeof(buf), "%s\r\n", line);
  if (n < 0) return;
  if (n >= (int)sizeof(buf)) {   // cortada: ainda termina com a quebra de linha
    n = sizeof(buf) - 1;
    buf[n - 2] = '\r';
    buf[n - 1] = '\n';
  }
  if (!saida(buf, n, true)) estadoDescartado++;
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
      if (bt.hasClient()) {
        uint32_t t0 = millis();
        // Só espera com a fila da biblioteca cheia; cheia por 1 s, ela recusa o bloco (devolve 0)
        if (bt.write(bloco, n) != n) btFalhas += n;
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
bool canInicia() {
  twai_general_config_t general = TWAI_GENERAL_CONFIG_DEFAULT(TX_PIN, RX_PIN, TWAI_MODE_LISTEN_ONLY);
  general.tx_queue_len = 0;   // sem fila, o driver recusa qualquer transmissão
  general.rx_queue_len = 128;
  general.alerts_enabled = TWAI_ALERT_BUS_ERROR | TWAI_ALERT_RX_QUEUE_FULL | TWAI_ALERT_ERR_PASS | TWAI_ALERT_BUS_OFF;
  twai_timing_config_t timing = TWAI_TIMING_CONFIG_50KBITS();   // ajuste à rede do seu carro (veiculos/)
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

void tarefaCan(void *) {
  esp_task_wdt_add(NULL);
  uint32_t ultimaConferencia = millis();
  for (;;) {
    if (pedidoDormir) paraParaDormir(PARADA_CAN);
    esp_task_wdt_reset();
    uint32_t alertas = 0;
    if (twai_read_alerts(&alertas, 0) == ESP_OK) {
      if (alertas & TWAI_ALERT_BUS_ERROR) alertasErro++;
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
    // A cada 1 s: o TWAI segue rodando? Se não (só por ruído forte), reinicia a escuta.
    if (millis() - ultimaConferencia >= 1000) {
      ultimaConferencia = millis();
      twai_status_info_t st = {};
      if (twai_get_status_info(&st) == ESP_OK && st.state != TWAI_STATE_RUNNING) {
        canPara();
        if (canInicia()) {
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
  bmpOk = true;
  bmpRespondeu = millis();
  sendLine("# bmp180 ok");
}

// Contas do datasheet: temperatura em décimos de °C e pressão em Pa.
void bmpCalcula(int32_t ut, int32_t up, int32_t &temp10, int32_t &pa) {
  int32_t x1 = ((ut - (int32_t)ac6) * (int32_t)ac5) >> 15;
  int32_t x2 = ((int32_t)mc << 11) / (x1 + md);
  int32_t b5 = x1 + x2;
  temp10 = (b5 + 8) >> 4;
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

// Máquina de estados: pede a temperatura, volta 10 ms depois, pede a pressão, volta 30 ms depois.
enum BmpFase { BMP_PARADO, BMP_TEMP, BMP_PRESSAO };
BmpFase bmpFase = BMP_PARADO;
uint32_t bmpPronto = 0, bmpUltimo = 0;
int32_t bmpUt = 0;

void bmpPasso(uint32_t agora) {
  uint8_t b[3];
  switch (bmpFase) {
    case BMP_PARADO:
      if (agora - bmpUltimo < AMB_MS) return;
      bmpUltimo = agora;
      if (i2cWrite(BMP_ADDR, 0xF4, 0x2E)) { bmpFase = BMP_TEMP; bmpPronto = agora + 10; }
      break;
    case BMP_TEMP:
      if ((int32_t)(agora - bmpPronto) < 0) return;
      if (i2cRead(BMP_ADDR, 0xF6, b, 2) && i2cWrite(BMP_ADDR, 0xF4, 0x34 + (BMP_OSS << 6))) {
        bmpUt = (b[0] << 8) | b[1];
        bmpFase = BMP_PRESSAO;
        bmpPronto = agora + 30;
      } else {
        bmpFase = BMP_PARADO;
      }
      break;
    case BMP_PRESSAO: {
      if ((int32_t)(agora - bmpPronto) < 0) return;
      bmpFase = BMP_PARADO;
      if (!i2cRead(BMP_ADDR, 0xF6, b, 3)) break;
      int32_t up = (((int32_t)b[0] << 16) | ((int32_t)b[1] << 8) | b[2]) >> (8 - BMP_OSS);
      int32_t t10, pa;
      bmpCalcula(bmpUt, up, t10, pa);
      bmpRespondeu = agora;
      char line[64];
      long t = labs((long)t10);
      snprintf(line, sizeof(line), "# bmp180 temp=%s%ld.%ldC pressao=%ld.%ldhPa",
               t10 < 0 ? "-" : "", t / 10, t % 10, (long)(pa / 100), (long)((pa % 100) / 10));
      sendLine(line);
      break;
    }
  }
}

// ---------------------------------------------------------------- LSM6DS3: ±4 g e ±250 °/s a 104 Hz
uint8_t lsmAddr = 0;
const float LSM_G_PER_LSB = 0.000122f;
const float LSM_DPS_PER_LSB = 0.00875f;
float imuSum[6];
float imuPeak = 0;
int imuCount = 0;
uint32_t lsmRespondeu = 0;

void lsmBegin(bool silencioso) {
  for (uint8_t addr : LSM_ADDRS) {
    uint8_t id = 0;
    // WHO_AM_I: 0x69 no LSM6DS3, 0x6A no LSM6DS3TR-C (o mesmo mapa de registradores para o que usamos)
    if (!i2cRead(addr, 0x0F, &id, 1)) continue;
    if (id != 0x69 && id != 0x6A) {
      if (!silencioso) {
        char line[48];
        snprintf(line, sizeof(line), "# lsm6ds3 id desconhecido 0x%02X em 0x%02X", id, addr);
        sendLine(line);
      }
      continue;
    }
    // CTRL3_C: BDU e endereço automático; CTRL1_XL: 104 Hz, ±4 g; CTRL2_G: 104 Hz, ±250 °/s
    if (i2cWrite(addr, 0x12, 0x44) && i2cWrite(addr, 0x10, 0x48) && i2cWrite(addr, 0x11, 0x40)) {
      lsmAddr = addr;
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
  i2cWrite(lsmAddr, 0x10, 0x00);
  i2cWrite(lsmAddr, 0x11, 0x00);
}

void lsmSample(uint32_t agora) {
  uint8_t b[12];
  if (!i2cRead(lsmAddr, 0x22, b, 12)) return;   // giroscópio e acelerômetro, 12 bytes de uma vez
  lsmRespondeu = agora;
  float v[6];
  for (int i = 0; i < 6; i++) {
    int16_t raw = (int16_t)((b[2 * i + 1] << 8) | b[2 * i]);
    v[i] = raw * (i < 3 ? LSM_DPS_PER_LSB : LSM_G_PER_LSB);
  }
  for (int i = 0; i < 6; i++) imuSum[i] += v[i];
  float mag = sqrtf(v[3] * v[3] + v[4] * v[4] + v[5] * v[5]);
  float dev = fabsf(mag - 1.0f);
  if (dev > imuPeak) imuPeak = dev;
  imuCount++;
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
  float n = imuCount;
  char line[112];
  snprintf(line, sizeof(line), "# lsm6ds3 ax=%.3f ay=%.3f az=%.3f gx=%.1f gy=%.1f gz=%.1f pico=%.2f",
           imuSum[3] / n, imuSum[4] / n, imuSum[5] / n, imuSum[0] / n, imuSum[1] / n, imuSum[2] / n, imuPeak);
  sendLine(line);
  for (float &x : imuSum) x = 0;
  imuPeak = 0;
  imuCount = 0;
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
      i2cWrite(0x0D, 0x09, 0x1D)) {                // contínuo, 50 Hz, ±8 G, 512 amostras por média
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
    if (!i2cRead(magAddr, 0x00, b, 6)) return;      // X, Y, Z, byte baixo primeiro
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

float batRead() {
  return analogReadMilliVolts(BAT_PIN) / 1000.0f * BAT_DIVISOR * BAT_AJUSTE;
}

void batBegin() {
  analogSetPinAttenuation(BAT_PIN, ADC_11db);   // até ~3,1 V no pino (18,6 V na bateria)
  float sum = 0;
  for (int i = 0; i < 32; i++) sum += batRead();
  batRest = sum / 32;
  batOk = batRest >= BAT_MIN_V;
  batLowest = batRest;
}

void batSample() {
  float v = batRead();
  batSum += v;
  batN++;
  if (v < batMin) batMin = v;
  batBlockSum += v;
  if (++batBlockN >= BAT_BLOCK) {
    float avg = batBlockSum / batBlockN;
    if (avg < batLowest) batLowest = avg;
    batBlockSum = 0;
    batBlockN = 0;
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

    if (lsmAddr) {
      if (passo % IMU_A_CADA == 0) lsmSample(agora);
      if (passo % IMU_ENVIA == 0) sendImu(agora);
      if (agora - lsmRespondeu > SENSOR_PERDIDO_MS) lsmAddr = 0;   // sumiu: volta para a procura
    }
    if (magChip != MAG_NENHUM) {
      if (passo % MAG_A_CADA == 0) magSample(agora);
      if (passo % MAG_ENVIA == 0) sendMag(agora);
      if (agora - magRespondeu > SENSOR_PERDIDO_MS) magChip = MAG_NENHUM;
    }
    if (bmpOk) {
      bmpPasso(agora);
      if (bmpRespondeu && agora - bmpRespondeu > AMB_MS + SENSOR_PERDIDO_MS) {
        sendLine("# bmp180 sem resposta");
        bmpOk = false;
        bmpRespondeu = 0;
        bmpFase = BMP_PARADO;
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

// Eventos do Bluetooth (SPP): roda na tarefa do Bluetooth, só conta.
void btEvento(esp_spp_cb_event_t ev, esp_spp_cb_param_t *p) {
  if (ev == ESP_SPP_SRV_OPEN_EVT) btConexoes++;
  else if (ev == ESP_SPP_CLOSE_EVT) btQuedas++;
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

  bt.register_callback(btEvento);
  if (!bt.begin(BT_NAME)) sendLine("# ERRO Bluetooth nao iniciou; seguindo so pela USB");
  if (BT_POTENCIA_REDUZIDA) esp_bredr_tx_power_set(ESP_PWR_LVL_N0, ESP_PWR_LVL_P3);
  setCpuFrequencyMhz(CPU_MHZ);

  sendLine("# esp32-can-listen " VERSAO);
  if (woke) sendLine("# acordou: atividade na rede CAN");
  {
    char line[64];
    snprintf(line, sizeof(line), "# inicio motivo=%s", motivoInicio);
    sendLine(line);
  }
  if (!batOk) sendLine("# bateria ausente");

  i2cComeca();   // BMP180, LSM6DS3 e magnetômetro dividem o mesmo I2C
  bmpBegin(false);
  lsmBegin(false);
  magBegin(false);

  if (!canInicia()) halt("TWAI nao iniciou");
  sendLine("# listen-only 50 kbps");
  ultimoQuadro = millis();

  xTaskCreatePinnedToCore(tarefaCan, "can", 4096, nullptr, 6, &tarefaCanH, 1);
  xTaskCreatePinnedToCore(tarefaSensores, "sensores", 4096, nullptr, 4, &tarefaSensoresH, 1);
  esp_task_wdt_add(NULL);   // o próprio loop (supervisor)
}

void loop() {
  esp_task_wdt_reset();
  uint32_t now = millis();
  uint32_t ultimo = ultimoQuadro;
  leds(!bt.hasClient() ? SEM_APP : now - ultimo < CAPTURA_MS ? CAPTURANDO : SEM_REDE, now);
  // Só dorme com a linha em repouso; se o RX estiver preso em nível baixo, acordaria na hora.
  if (REST_ENABLED && now - ultimo >= IDLE_MS && gpio_get_level(RX_PIN) == 1) rest();

  if (now - lastStats >= STATS_MS) {
    lastStats = now;
    twai_status_info_t st = {};
    twai_get_status_info(&st);
    char line[400];
    // Mesma linha da 1.7 (o app lê exatamente assim): perdidos soma os do TWAI e os que não couberam no buffer
    snprintf(line, sizeof(line), "# stats quadros=%lu perdidos=%lu erros=%lu", (unsigned long)quadros,
             (unsigned long)(st.rx_missed_count + st.rx_overrun_count + descartados), (unsigned long)st.bus_error_count);
    sendLine(line);
    snprintf(line, sizeof(line),
             "# saude v=" VERSAO " ligado=%lus heap_min=%lu buffer_max=%u%% descartados=%lu bt=%d alertas_erro=%lu passivo=%lu "
             "fila_cheia=%lu reinicios_can=%lu i2c_rec=%lu falsos_despertares=%lu "
             "motivo=%s reinicios_anormais=%lu bt_conexoes=%lu bt_quedas=%lu bt_engasgos=%lu "
             "bt_espera_max=%lums bt_espera_total=%lums bt_envios=%lu bt_bytes=%lu bt_falhas=%lu",
             (unsigned long)(now / 1000), (unsigned long)ESP.getMinFreeHeap(), (unsigned)(bufferMaximo * 100 / SAIDA_TAM),
             (unsigned long)(descartados + estadoDescartado), bt.hasClient() ? 1 : 0, (unsigned long)alertasErro,
             (unsigned long)alertasPassivo, (unsigned long)alertasFilaCheia, (unsigned long)reiniciosCan,
             (unsigned long)i2cRecuperacoes, (unsigned long)falsosDespertares, motivoInicio,
             (unsigned long)reiniciosAnormais, (unsigned long)btConexoes.load(), (unsigned long)btQuedas.load(),
             (unsigned long)btEngasgos.load(), (unsigned long)btEsperaMaxMs.exchange(0),
             (unsigned long)btEsperaTotalMs.exchange(0), (unsigned long)btEnvios.exchange(0),
             (unsigned long)btBytes.exchange(0), (unsigned long)btFalhas.exchange(0));
    sendLine(line);
  }
  delay(10);
}
