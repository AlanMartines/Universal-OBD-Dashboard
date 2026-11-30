# diagnostico-placa

Confere, em tempo real e pelo Monitor Serial, a placa da escuta CAN (versão TJA1050) montada. Serve para achar defeitos de montagem: grave no lugar do [`esp32-can-listen`](../esp32-can-listen/README.md) e, depois, volte ao firmware original.

Só escuta: o TWAI fica em listen-only, sem fila de envio, a 50 kbps (o mesmo do firmware original). Nada é enviado à rede do carro. Não usa Bluetooth nem entra em descanso.

**Como usar:** grave `diagnostico-placa.ino` com a placa **ESP32 Dev Module** e abra o Monitor Serial a **115200 baud**. A cada segundo sai um bloco como este:

```
---------------- 12 s ----------------
Bateria (D34)  pino 2.047 V -> 12.28 V   OK (compare com o TP1 no multimetro)
RX (D21)       agora ALTO | baixo 0.0% do tempo | 0 mudancas/s
               nivel ALTO parado: rede em repouso (OK na bancada com CANL -> TP2; ...)
Rede CAN       0 quadros/s (total 0, ultimo ID 0x000) | erros de barramento 0 | perdidos 0 | estado rodando
               sem quadros (normal na bancada; no carro com a chave ligada e falha)
I2C (D25/D26)  3 endereco(s): 0x2C 0x6A 0x77
LSM6DS3        0x6A | ax 0.01 ay -0.02 az 1.00 g | total 1.00 g  OK (parado, cerca de 1 g)
Bussola        QMC5883P 0x2C | x 21.3 y -8.1 z 40.2 uT | total 46.2 uT  OK
BMP180         0x77 | identificacao 0x55  OK
>> TUDO OK
```

O que cada linha confere:

| Linha | Confere | Falha típica |
|---|---|---|
| Bateria (D34) | o divisor R5/R6 e o 12 V depois do fusível; compare com o TP1. Só com a USB dá uns 4,7 V (o 5 V volta pelo RT8272): normal | D34 em 0 V: R5, R6 ou o fusível |
| RX (D21) | o nível do RX da rede, a % do tempo em nível baixo e as mudanças de nível por segundo | **preso em 0 V**: o RX do TJA1050 não chega ao D21, o TJA1050 está sem 5 V ou marca dominante fixo. É o que impede o descanso do firmware original |
| Rede CAN | quadros por segundo, erros e estado do TWAI | a linha mexe, mas sem quadros válidos: CANH/CANL trocados ou sinal fraco |
| I2C | todos os endereços que respondem no D25/D26 | nenhum: fios do I2C ou alimentação dos módulos |
| LSM6DS3, bússola, BMP180 | identificação de cada um e uma leitura (parado, o LSM6DS3 dá cerca de 1 g); a bússola pode ser QMC5883L (0x0D), QMC5883P (0x2C, a do projeto) ou HMC5883L (0x1E) | ausente: o cabo ou o conector da barra dele (linhas 15, 16 e 17) |

Como tudo se repete a cada segundo, dá para mexer nos cabos e no fio provisório e ver o efeito na hora.

**Na bancada,** com a fonte de 12 V e o fio provisório do roteiro [Medições na bancada](../../veiculos/fiat-uno-vivace-2012/placa/README.md#medições-na-bancada-sem-quadros-da-can-ou-sem-descanso):
- fio do **CANL ao TP2 (5 V)**: o D21 fica **ALTO**, a rede em repouso;
- fio do **CANL ao GND**: o D21 fica **BAIXO**, o dominante.

Se o D21 não acompanhar o fio, meça os pontos do roteiro com o multímetro.

**No carro:** com a chave ligada, a linha do D21 deve aparecer **MEXENDO** e a rede CAN com quadros a cada segundo.

**Para voltar:** grave de novo o `esp32-can-listen` com a partição **Huge APP**, como sempre.
