# esp32-can-listen 1.7 (base)

A versão 1.7 do [`esp32-can-listen`](../esp32-can-listen/README.md), guardada como base para voltar se a 2.0 der algum problema. É o firmware que rodou no carro de 15/11 a 30/11/2026.

**Para voltar:** abra `esp32-can-listen-1_7.ino` na Arduino IDE, escolha a placa **ESP32 Dev Module** com a partição **Huge APP** e grave como sempre. No Monitor serial a 500000 baud aparece `# esp32-can-listen 1.7`. A ligação, os sensores, os LEDs e o descanso são os descritos no README da 2.0; só ficam de fora as mudanças da seção "Versão 2.0".

O nome da pasta usa `1_7` porque a Arduino IDE exige que a pasta e o arquivo `.ino` tenham o mesmo nome.
