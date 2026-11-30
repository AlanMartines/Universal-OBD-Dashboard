/*
 * diagnostico-placa: confere a placa da escuta CAN (versão TJA1050) em tempo real, pelo Monitor Serial.
 *
 * Grave no lugar do esp32-can-listen só para achar defeitos; depois volte ao firmware original.
 * Placa "ESP32 Dev Module", Monitor Serial a 115200 baud. Não usa Bluetooth nem dorme.
 *
 * A cada segundo, um bloco com:
 *   - bateria pelo divisor (D34);
 *   - o RX da rede CAN no D21: nível, % do tempo em nível baixo e mudanças de nível;
 *   - a rede CAN pelo TWAI em listen-only a 50 kbps (o mesmo do firmware original): quadros, erros e estado;
 *   - o barramento I2C (D25/D26): endereços que respondem, LSM6DS3, bússola (QMC5883L, QMC5883P ou HMC5883L) e BMP180;
 *   - um resumo com o que está OK e o que falhou.
 *
 * Só escuta: TWAI_MODE_LISTEN_ONLY e fila de envio zerada; nada é enviado à rede do carro.
 * Roteiro das medições com o multímetro: veiculos/fiat-uno-vivace-2012/placa/README.md, "Medições na bancada".
 */
#include <Wire.h>
#include "driver/gpio.h"
#include "driver/twai.h"

// Os mesmos pinos do esp32-can-listen
const gpio_num_t RX_PIN = GPIO_NUM_21;   // RX do TJA1050, pelo R1 e o divisor R2 + R3
const gpio_num_t TX_PIN = GPIO_NUM_22;   // exigido pelo driver; em listen-only fica parado
const int I2C_SDA = 25;
const int I2C_SCL = 26;
const int BAT_PIN = 34;
const float BAT_DIVISOR = (100.0f + 20.0f) / 20.0f;   // R5 100 kOhm e R6 20 kOhm
const int LED_PLACA = 2;

const uint8_t BMP_ADDR = 0x77;

bool canOk = false;
uint32_t quadrosTotal = 0;
uint32_t ultimoId = 0;
bool lsmPronto = false;
uint8_t magChip = 0;   // 0 nenhum, 1 QMC5883L, 2 QMC5883P, 3 HMC5883L (ja configurado)
uint8_t lsmAddr = 0;
uint32_t ciclo = 0;

// ---------- I2C ----------
bool i2cPresente(uint8_t addr) {
  Wire.beginTransmission(addr);
  return Wire.endTransmission() == 0;
}

bool i2cLe(uint8_t addr, uint8_t reg, uint8_t *buf, uint8_t n) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(addr, n) != n) return false;
  for (uint8_t i = 0; i < n; i++) buf[i] = Wire.read();
  return true;
}

bool i2cEscreve(uint8_t addr, uint8_t reg, uint8_t valor) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  Wire.write(valor);
  return Wire.endTransmission() == 0;
}

// ---------- Rede CAN ----------
void iniciaCan() {
  twai_general_config_t geral = TWAI_GENERAL_CONFIG_DEFAULT(TX_PIN, RX_PIN, TWAI_MODE_LISTEN_ONLY);
  geral.tx_queue_len = 0;   // sem fila: o driver recusa qualquer envio
  geral.rx_queue_len = 64;
  twai_timing_config_t tempo = TWAI_TIMING_CONFIG_50KBITS();
  twai_filter_config_t filtro = TWAI_FILTER_CONFIG_ACCEPT_ALL();
  canOk = twai_driver_install(&geral, &tempo, &filtro) == ESP_OK && twai_start() == ESP_OK;
  if (!canOk) {   // sem o TWAI, o D21 ainda é lido como entrada simples
    gpio_reset_pin(RX_PIN);
    gpio_set_direction(RX_PIN, GPIO_MODE_INPUT);
    gpio_set_pull_mode(RX_PIN, GPIO_FLOATING);
  }
}

const char *estadoCan(twai_state_t s) {
  switch (s) {
    case TWAI_STATE_STOPPED: return "parado";
    case TWAI_STATE_RUNNING: return "rodando";
    case TWAI_STATE_BUS_OFF: return "BUS-OFF";
    case TWAI_STATE_RECOVERING: return "recuperando";
    default: return "?";
  }
}

// ---------- Bateria ----------
float lePinoBateria() {
  uint32_t soma = 0;
  for (int i = 0; i < 64; i++) soma += analogReadMilliVolts(BAT_PIN);
  return soma / 64.0f / 1000.0f;
}

void setup() {
  Serial.begin(115200);
  delay(300);
  pinMode(LED_PLACA, OUTPUT);
  analogSetPinAttenuation(BAT_PIN, ADC_11db);
  Wire.begin(I2C_SDA, I2C_SCL);
  Wire.setClock(100000);
  iniciaCan();
  Serial.println();
  Serial.println("=====================================================================");
  Serial.println(" DIAGNOSTICO DA PLACA DA ESCUTA CAN (TJA1050) - so escuta, nada vai a rede");
  Serial.println("=====================================================================");
  Serial.println(" Na bancada (fonte de 12 V no pino 16 e GND no pino 4):");
  Serial.println("  - fio provisorio CANL -> TP2 (5 V): o D21 deve ficar ALTO (rede em repouso);");
  Serial.println("  - fio provisorio CANL -> GND: o D21 deve ficar BAIXO (dominante).");
  Serial.println(" No carro: com a chave ligada, devem chegar quadros a cada segundo.");
  Serial.printf(" TWAI listen-only 50 kbps: %s\n", canOk ? "iniciado" : "FALHOU (o D21 segue lido como entrada)");
  Serial.println();
}

void loop() {
  // 1 s amostrando o D21 sem parar e recebendo os quadros que chegarem
  uint32_t amostras = 0, baixos = 0, mudancas = 0, quadros = 0;
  int ultimo = gpio_get_level(RX_PIN);
  uint32_t t0 = millis();
  while (millis() - t0 < 1000) {
    uint32_t t1 = millis();
    while (millis() - t1 < 5) {
      int nivel = gpio_get_level(RX_PIN);
      amostras++;
      if (!nivel) baixos++;
      if (nivel != ultimo) {
        mudancas++;
        ultimo = nivel;
      }
    }
    twai_message_t m;
    while (canOk && twai_receive(&m, 0) == ESP_OK) {
      quadros++;
      ultimoId = m.identifier;
    }
    delay(1);   // deixa o sistema respirar (algumas mudancas de nivel nesse 1 ms ficam de fora)
  }
  quadrosTotal += quadros;
  ciclo++;
  digitalWrite(LED_PLACA, ciclo & 1);   // LED azul da placa pisca: o programa esta rodando

  int falhas = 0;
  String resumo = "";
  auto falha = [&](const char *o) { falhas++; resumo += o; resumo += "; "; };

  Serial.printf("---------------- %lu s ----------------\n", (unsigned long)ciclo);

  // Bateria
  float pino = lePinoBateria();
  float bat = pino * BAT_DIVISOR;
  const char *vBat;
  if (pino < 0.05f) { vBat = "FALHA: D34 em 0 V (R5, R6 ou o 12 V depois do fusivel)"; falha("bateria"); }
  else if (bat > 3.5f && bat < 5.5f) vBat = "so com a USB: o 5 V volta pelo RT8272 ate o divisor (normal; ignore)";
  else if (bat < 9.0f || bat > 16.0f) { vBat = "FORA da faixa de 9 a 16 V (compare com o TP1)"; falha("bateria"); }
  else vBat = "OK (compare com o TP1 no multimetro)";
  Serial.printf("Bateria (D34)  pino %.3f V -> %.2f V   %s\n", pino, bat, vBat);

  // RX no D21
  float pctBaixo = amostras ? 100.0f * baixos / amostras : 0;
  const char *vRx;
  if (pctBaixo > 99.5f && mudancas == 0) {
    vRx = "FALHA: PRESO EM 0 V. O RX nao chega ao D21, o TJA1050 esta sem 5 V ou marca dominante fixo "
          "(meca os pontos 4, 9, 10, 5, 7, 8 e 6)";
    falha("RX preso em 0 V");
  } else if (pctBaixo < 0.5f && mudancas == 0) {
    vRx = "nivel ALTO parado: rede em repouso (OK na bancada com CANL -> TP2; no carro com a chave ligada, deveria mexer)";
  } else {
    vRx = "MEXENDO: a linha tem atividade (rede falando)";
  }
  Serial.printf("RX (D21)       agora %s | baixo %.1f%% do tempo | %lu mudancas/s\n", gpio_get_level(RX_PIN) ? "ALTO" : "BAIXO",
                pctBaixo, (unsigned long)mudancas);
  Serial.printf("               %s\n", vRx);

  // Rede CAN
  if (canOk) {
    twai_status_info_t st = {};
    twai_get_status_info(&st);
    Serial.printf("Rede CAN       %lu quadros/s (total %lu, ultimo ID 0x%03lX) | erros de barramento %lu | perdidos %lu | estado %s\n",
                  (unsigned long)quadros, (unsigned long)quadrosTotal, (unsigned long)ultimoId, (unsigned long)st.bus_error_count,
                  (unsigned long)(st.rx_missed_count + st.rx_overrun_count), estadoCan(st.state));
    if (quadros > 0) Serial.println("               OK: quadros chegando");
    else if (mudancas > 50) {
      Serial.println("               FALHA: a linha mexe, mas nenhum quadro valido (CANH/CANL trocados, sinal fraco ou velocidade)");
      falha("CAN sem quadros validos");
    } else Serial.println("               sem quadros (normal na bancada; no carro com a chave ligada e falha)");
  } else {
    Serial.println("Rede CAN       FALHA: o TWAI nao iniciou");
    falha("TWAI");
  }

  // I2C: varredura
  String achados = "";
  int nAchados = 0;
  for (uint8_t a = 0x08; a < 0x78; a++) {
    if (i2cPresente(a)) {
      char b[8];
      snprintf(b, sizeof(b), " 0x%02X", a);
      achados += b;
      nAchados++;
    }
  }
  Serial.printf("I2C (D25/D26)  %d endereco(s):%s\n", nAchados, nAchados ? achados.c_str() : " nenhum (fios do I2C ou 3V3/5V dos modulos)");
  if (!nAchados) falha("I2C sem nenhum modulo");

  // LSM6DS3 (aceleracao)
  uint8_t id = 0;
  uint8_t achouLsm = 0;
  for (uint8_t a : {0x6A, 0x6B}) {
    if (i2cLe(a, 0x0F, &id, 1) && (id == 0x69 || id == 0x6A)) { achouLsm = a; break; }
  }
  if (achouLsm) {
    if (!lsmPronto || lsmAddr != achouLsm) {
      lsmPronto = i2cEscreve(achouLsm, 0x10, 0x40);   // CTRL1_XL: 104 Hz, +-2 g
      lsmAddr = achouLsm;
      delay(20);
    }
    uint8_t b[6];
    if (i2cLe(lsmAddr, 0x28, b, 6)) {
      float ax = (int16_t)(b[1] << 8 | b[0]) * 0.061f / 1000.0f;
      float ay = (int16_t)(b[3] << 8 | b[2]) * 0.061f / 1000.0f;
      float az = (int16_t)(b[5] << 8 | b[4]) * 0.061f / 1000.0f;
      float g = sqrtf(ax * ax + ay * ay + az * az);
      bool ok = g > 0.85f && g < 1.15f;
      Serial.printf("LSM6DS3        0x%02X | ax %.2f ay %.2f az %.2f g | total %.2f g  %s\n", lsmAddr, ax, ay, az, g,
                    ok ? "OK (parado, cerca de 1 g)" : "ESTRANHO (parado deveria dar cerca de 1 g)");
      if (!ok) falha("LSM6DS3 com leitura estranha");
    } else {
      Serial.println("LSM6DS3        responde, mas a leitura falhou");
      falha("LSM6DS3 leitura");
    }
  } else {
    lsmPronto = false;
    Serial.println("LSM6DS3        AUSENTE (0x6A/0x6B): cabo da barra da linha 16 ou alimentacao");
    falha("LSM6DS3 ausente");
  }

  // Bussola: QMC5883L (0x0D), QMC5883P (0x2C) ou HMC5883L (0x1E), como no esp32-can-listen
  uint8_t idm[3] = {0, 0, 0};
  const char *magNome = nullptr;
  uint8_t magAddr = 0, magReg = 0;
  float magK = 0;
  bool magAltoPrimeiro = false;
  if (i2cLe(0x0D, 0x0D, idm, 1) && idm[0] == 0xFF) {
    if (magChip != 1) { i2cEscreve(0x0D, 0x0B, 0x01); i2cEscreve(0x0D, 0x09, 0x1D); magChip = 1; delay(30); }
    magNome = "QMC5883L"; magAddr = 0x0D; magReg = 0x00; magK = 100.0f / 3000.0f;
  } else if (i2cLe(0x2C, 0x00, idm, 1) && idm[0] == 0x80) {
    if (magChip != 2) { i2cEscreve(0x2C, 0x29, 0x06); i2cEscreve(0x2C, 0x0B, 0x08); i2cEscreve(0x2C, 0x0A, 0xCD); magChip = 2; delay(30); }
    magNome = "QMC5883P"; magAddr = 0x2C; magReg = 0x01; magK = 100.0f / 3750.0f;
  } else if (i2cLe(0x1E, 0x0A, idm, 3) && idm[0] == 'H' && idm[1] == '4' && idm[2] == '3') {
    if (magChip != 3) { i2cEscreve(0x1E, 0x00, 0x70); i2cEscreve(0x1E, 0x01, 0x20); i2cEscreve(0x1E, 0x02, 0x00); magChip = 3; delay(80); }
    magNome = "HMC5883L"; magAddr = 0x1E; magReg = 0x03; magK = 100.0f / 1090.0f; magAltoPrimeiro = true;
  } else {
    magChip = 0;
  }
  uint8_t b[6];
  if (magNome && i2cLe(magAddr, magReg, b, 6)) {
    float x, y, z;
    if (magAltoPrimeiro) {   // HMC5883L: X, Z, Y, byte alto primeiro
      x = (int16_t)(b[0] << 8 | b[1]) * magK; z = (int16_t)(b[2] << 8 | b[3]) * magK; y = (int16_t)(b[4] << 8 | b[5]) * magK;
    } else {                 // QMC: X, Y, Z, byte baixo primeiro
      x = (int16_t)(b[1] << 8 | b[0]) * magK; y = (int16_t)(b[3] << 8 | b[2]) * magK; z = (int16_t)(b[5] << 8 | b[4]) * magK;
    }
    float t = sqrtf(x * x + y * y + z * z);
    bool ok = t > 15 && t < 150;
    Serial.printf("Bussola        %s 0x%02X | x %.1f y %.1f z %.1f uT | total %.1f uT  %s\n", magNome, magAddr, x, y, z, t,
                  ok ? "OK" : "ESTRANHO (campo da Terra fica entre 25 e 65 uT, mais perto de ferro e ima)");
    if (!ok) falha("bussola com leitura estranha");
  } else if (magNome) {
    Serial.printf("Bussola        %s 0x%02X responde, mas a leitura falhou\n", magNome, magAddr);
    falha("bussola leitura");
  } else {
    Serial.println("Bussola        AUSENTE (0x0D, 0x2C ou 0x1E): cabo da barra da linha 15 ou alimentacao");
    falha("bussola ausente");
  }

  // BMP180
  if (i2cLe(BMP_ADDR, 0xD0, &id, 1) && id == 0x55) {
    Serial.println("BMP180         0x77 | identificacao 0x55  OK");
  } else if (i2cPresente(0x76) || i2cPresente(BMP_ADDR)) {
    Serial.printf("BMP180         responde em 0x%02X, mas a identificacao nao e 0x55 (outro sensor? BMP280/BME280)\n",
                  i2cPresente(0x76) ? 0x76 : BMP_ADDR);
    falha("BMP180 com outra identificacao");
  } else {
    Serial.println("BMP180         AUSENTE (0x77): cabo da barra da linha 17, VCC do modulo (ponto 13) ou SDA/SCL dele");
    falha("BMP180 ausente");
  }

  if (falhas) Serial.printf(">> %d FALHA(S): %s\n\n", falhas, resumo.c_str());
  else Serial.println(">> TUDO OK\n");
}
