#!/usr/bin/env bash
# Empacota o firmware compilado para a atualização pelo app: copia o .bin e escreve o .json com a versão, o tamanho,
# o SHA-256 e a assinatura (ECDSA P-256 sobre o SHA-256, em DER, em hex). Antes de terminar, confere a assinatura com a
# chave pública que está no próprio firmware (OTA_CHAVE_PUBLICA): uma chave trocada falha aqui, e não no ESP32.
#
# Uso: firmware/esp32-can-listen/empacotar.sh <firmware.bin> <chave-privada.pem> <pasta de saída>
#   No CI, a chave vem do segredo FIRMWARE_SIGNING_KEY; na bancada, de /etc/obd-firmware/assinatura-firmware.pem.
#   A saída usual é app/src/main/assets/firmware/ (fora do Git), que vai dentro do APK.
set -euo pipefail

bin="${1:?firmware .bin}"
chave="${2:?chave privada .pem}"
saida="${3:?pasta de saída}"
aqui="$(cd "$(dirname "$0")" && pwd)"
ino="$aqui/esp32-can-listen.ino"

versao="$(sed -n 's/^#define VERSAO "\(.*\)"$/\1/p' "$ino")"
[ -n "$versao" ] || { echo "VERSAO não encontrada em $ino" >&2; exit 1; }
tamanho="$(stat -c %s "$bin")"
maximo=$((0x1E0000))   # uma área de programa da partição Minimal SPIFFS
[ "$tamanho" -le "$maximo" ] || { echo "firmware com $tamanho bytes não cabe na área de $maximo (volte ao Huge APP e grave só pelo cabo)" >&2; exit 1; }

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
# Chave pública do firmware, tirada das linhas "..." de OTA_CHAVE_PUBLICA
sed -n '/^const char OTA_CHAVE_PUBLICA\[\] =/,/END PUBLIC KEY/p' "$ino" | sed -n 's/^ *"\(.*\)\\n";\{0,1\}$/\1/p' > "$tmp/publica.pem"
grep -q "BEGIN PUBLIC KEY" "$tmp/publica.pem" || { echo "OTA_CHAVE_PUBLICA não encontrada em $ino" >&2; exit 1; }

openssl dgst -sha256 -sign "$chave" -out "$tmp/assinatura.der" "$bin"
openssl dgst -sha256 -verify "$tmp/publica.pem" -signature "$tmp/assinatura.der" "$bin" >/dev/null \
  || { echo "a assinatura não confere com a chave pública do firmware" >&2; exit 1; }

sha="$(sha256sum "$bin" | cut -d' ' -f1)"
assinatura="$(od -An -v -tx1 "$tmp/assinatura.der" | tr -d ' \n')"
mkdir -p "$saida"
cp "$bin" "$saida/esp32-can-listen.bin"
printf '{"versao":"%s","tamanho":%s,"sha256":"%s","assinatura":"%s"}\n' "$versao" "$tamanho" "$sha" "$assinatura" \
  > "$saida/esp32-can-listen.json"
echo "ok: firmware $versao, $tamanho bytes, assinado (pasta $saida)"
