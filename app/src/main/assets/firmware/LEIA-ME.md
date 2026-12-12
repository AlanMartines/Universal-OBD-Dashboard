# Firmware da escuta CAN dentro do APK

O CI coloca aqui, antes de montar o APK, a imagem assinada do firmware do ESP32 (`esp32-can-listen.bin`) e o manifesto
(`esp32-can-listen.json`, com `versao`, `tamanho`, `sha256` e `assinatura`). Os dois ficam fora do Git.

Sem eles (build de depuração ou de PR), o app não oferece a atualização do ESP32 pelo Bluetooth.
