# Como criar o perfil do seu carro

O app não tem nada de um carro específico no código. Tudo o que muda de um veículo para outro fica num **perfil JSON**: o que pedir à ECU, como converter as respostas, a capacidade do tanque, as faixas de temperatura e os alertas.

Os perfis que vêm com o app ficam em [`app/src/main/assets/profiles/`](../app/src/main/assets/profiles/), e a galeria do painel (página **Perfis**, em `/projeto/perfis`) mostra cada um: carro, ano, central, protocolo, PIDs, sinais da rede CAN e luzes, com o download do JSON. Para um perfil novo:
- importe-o em *Ajustes → Importar perfil JSON*;
- mande pelo formulário [Contribuir com um perfil](https://github.com/AlanMartines/Universal-OBD-Dashboard/issues/new?template=novo-perfil.yml);
- ou abra um pull request com o arquivo nessa pasta.

## Formato oficial

O formato do perfil é o JSON Schema [`perfil.schema.json`](perfil.schema.json) (draft 2020-12). Ele descreve cada campo, o tipo, a faixa e os valores aceitos, e segue o que o app aceita ao importar, um pouco mais estrito para pegar erros de digitação:
- **Chave desconhecida é erro**, menos as que começam com `_`, que são comentários (`"_comment": "..."`).
- **Ids** (`id` dos PIDs, das saídas, dos sinais e dos alertas) em minúsculas, números e `_`: eles viram variáveis nas condições dos alertas, e as maiúsculas `A`, `B`, `C`… são os bytes da resposta.
- **Comandos** só `AT` ou hexadecimal com número par de dígitos, nos modos de consulta `01`, `02`, `03`, `07`, `09` e `0A`. O modo `04` (apagar falhas) e qualquer outro serviço são recusados, como no app.
- **`schema_version`** é `1`: a versão do formato.

Comece o arquivo com a linha `"$schema"` apontando para o schema. Os editores que entendem JSON Schema (o VS Code, por exemplo) completam os campos e marcam os erros enquanto você escreve:

```json
{
  "$schema": "../../../../../docs/perfil.schema.json",
  "schema_version": 1,
  "profile_id": "marca_modelo_central",
  ...
}
```

### Validação

Todo perfil do repositório é conferido contra o schema no teste do painel, que roda no CI a cada pull request: um perfil fora do formato derruba o teste. A conferência também cobre o que um schema não expressa e o app recusa: PID numa esteira que não está em `lanes`, saída com id repetido (contando os sinais da rede CAN), sinal CAN que passa dos 8 bytes do quadro e o nome do arquivo diferente do `profile_id`. Para conferir antes de mandar, depois do `npm ci` em `server/web`:

```sh
node server/web/scripts/validar-perfis.mjs              # todos os perfis do repositório
node server/web/scripts/validar-perfis.mjs meu.json     # um arquivo
```

Ao incluir ou mudar um perfil no repositório, regrave a galeria do painel com `node server/web/scripts/galeria-perfis.mjs`: o teste falha se a cópia ficar desatualizada.

## 1. Comece pelo genérico

Copie o [`generic_obd2.json`](../app/src/main/assets/profiles/generic_obd2.json). Ele usa:
- só os PIDs da norma SAE J1979;
- busca automática de protocolo (`ATSP0`).

Na primeira conexão, o app consulta quais PIDs a ECU suporta (`0100`, `0120`, `0140`) e desativa os outros sozinho. Troque:
- `profile_id`: só letras minúsculas, números e `_`; o arquivo se chama `<profile_id>.json`;
- `vehicle_name`, `ecu_model` e `engine`.

## 2. Descubra o protocolo real

Ative *Ajustes → Diagnóstico → Gravação de diagnóstico* e faça uma captura curta. No arquivo `diag_*.jsonl`, procure a resposta do `ATDPN`, que é o protocolo que o adaptador encontrou. Depois:
- **Fixe o protocolo** no `init_commands`, trocando `ATSP0` por `ATSPx`, onde `x` é o número do protocolo. A conexão fica mais rápida. Prefira `ATSPx` a `ATSPAx`: o `A` faz o adaptador buscar outros protocolos quando a inicialização falha (ignição desligada, por exemplo), e nessa busca ele transmite em redes CAN que não são a do motor.
- **Ajuste as esteiras (`lanes`)** à velocidade do barramento. A linha K (ISO 9141/14230) faz cerca de 5 leituras por segundo; CAN faz bem mais. Deixe na esteira rápida só o que o painel precisa ver mudar (RPM, velocidade, MAP).

## 3. Confira as fórmulas com dados reais

Cada PID tem uma `formula` sobre os bytes da resposta: `A`, `B`, `C`… Exemplo: `((A*256)+B)/4` para a rotação. Há ECUs que fogem da norma.

Por exemplo, a IAW 7GF do Fiat Uno manda o avanço de ignição sem o deslocamento de −64°, e o ajuste de curto prazo do combustível como byte com sinal. As fórmulas corrigidas e o porquê de cada uma estão em [`veiculos/fiat-uno-vivace-2012`](../veiculos/fiat-uno-vivace-2012/README.md).

A ferramenta [`tools/trip-report`](../tools/trip-report/) recalcula uma gravação inteira com as fórmulas do perfil. Ela mostra faixas e médias, e assim fica fácil ver um valor absurdo antes de ir para o carro.

Recursos das fórmulas:
- Operadores: `+ - * / %`, comparações, `&& || !`, bit a bit `& | ^ << >>` e o ternário `cond ? a : b`.
- Funções: `signed8()`, `signed16()`, `min()`, `max()`, `clamp()`, `abs()`, `round()`, `floor()`, `ceil()`, `sqrt()`.
- Várias saídas da mesma resposta (`outputs`). É o caso do `0101`, que dá a luz de injeção, a contagem de falhas e os monitores de prontidão.
- `"hidden": true` numa saída esconde o valor da lista de sensores (ex.: bytes brutos).

## 4. Papéis (`roles`)

Os papéis dizem ao app qual saída é a rotação, a velocidade, o MAP, a temperatura, a tensão etc. Com eles, o painel, o consumo, a marcha e os alertas funcionam sem saber os ids do seu perfil. Use `null` para desligar um papel cuja leitura não é confiável nesse carro.

## 5. Consumo

O consumo vem do bloco `fuel`:
- `method`:
  - `speed_density` usa MAP, RPM e temperatura do ar, com `displacement_l` e `volumetric_efficiency`;
  - `maf` usa o sensor de fluxo de ar.
- `gasoline` e, em carro flex, `ethanol`: relação ar/combustível e densidade de cada combustível.
  - No Brasil, `gasoline` é a **gasolina C** da bomba, que já vem com etanol anidro (E27 a E32, conforme a época): use a relação ar/combustível dela, não a da gasolina pura (14,7). `ethanol` é o etanol hidratado da bomba de etanol. O % que o usuário escolhe em Ajustes é a parte do tanque que veio da bomba de etanol.
- `decel_fuel_cut_condition`: quando a injeção corta em desaceleração e o consumo é zero.
- `obd_speed_factor`, na raiz do perfil: corrige a velocidade da ECU para bater com o hodômetro.

Não precisa acertar `volumetric_efficiency` de primeira. Registre os abastecimentos de tanque cheio em *Abastecimentos*: depois de 3 intervalos, o card **Calibração do consumo** sugere a correção.

## 6. Painel, temperatura, marchas e alertas

- `dashboard`: rotação máxima e faixa vermelha.
- `thermal`: abertura do termostato, as duas velocidades da ventoinha e a temperatura crítica.
- `shift_indicator`:
  - velocidades de troca do manual do proprietário;
  - opcional: `gear_kmh_per_1000rpm`, os km/h a cada 1000 rpm em cada marcha, para o app deduzir a marcha engatada. Dá para medir com a ferramenta de recálculo.
- `alerts`: condições sobre os ids das saídas, com tempo mínimo (`sustain_ms`) e mensagem com valores (`{coolant_temp}`).
- `dtc_descriptions`: textos dos códigos de falha específicos do seu carro.

## 7. Escuta CAN (opcional)

Só para carros com a rede CAN mapeada, com um adaptador de escuta ESP32 (veja [`veiculos/`](../veiculos/README.md)). A seção `can_listen` diz de qual quadro sai cada sinal:

```json
"can_listen": {
  "bitrate_kbps": 50,
  "signals": [
    { "id": "fuel_level_pct", "name": "Nível do tanque", "frame": "380", "start": 5, "length": 1, "formula": "A", "unit": "%", "min": 0, "max": 100 }
  ]
}
```

- **`frame`:** ID do quadro em hexadecimal. **`start`** e **`length`:** os bytes usados, que viram `A`, `B`, `C`… na fórmula.
- **Forma por bits (como no DBC):** no lugar de `start`, `length` e `formula`, o sinal pode vir com `start_bit` e `bit_length` (bit 0 = o menos significativo do byte 0), `byte_order` (`intel`, o padrão, ou `motorola`, em que `start_bit` é o bit mais significativo), `signed`, `factor` e `offset` (valor = bruto × `factor` + `offset`). Em quadro multiplexado, `multiplex` diz o campo seletor e o valor em que o sinal vale. Uma forma ou a outra, nunca as duas:

  ```json
  { "id": "temp_agua", "name": "Temperatura da água", "frame": "1A0", "start_bit": 23, "bit_length": 8, "byte_order": "motorola", "offset": -40, "unit": "°C" }
  ```
- **`min` e `max`:** leituras fora da faixa são descartadas.
- **Papéis:** `fuel_level_pct` ancora o combustível restante, `odometer` vira o hodômetro do Total e `can_speed` diz se o carro está parado quando o ELM327 não informa.
- **Só sinais confirmados:** um sinal ainda provável não deve entrar, porque o app passa a mostrá-lo como real.
- **Velocidade da rede:** fica no firmware do adaptador, que também a acha sozinho (firmware 3.1). `bitrate_kbps` é só informativo e aceita fração (33.3, 83.3, 95.2).
- **Importar um DBC:** a página **Importar DBC** do painel (`/projeto/perfis/dbc`, aberta a todos) lê o arquivo no navegador, deixa escolher os sinais e entrega o perfil para colar no app; o mesmo conversor roda na linha de comando: `node server/web/scripts/dbc-para-perfil.mjs carro.dbc --lista` (mensagens e sinais) e `... --perfil base.json --saida novo.json --quadros 1A0 --sinais TempAgua` (junta os escolhidos num perfil e confere com o validador). Os sinais chegam como `provavel`. Exemplo fictício: [`docs/exemplos/carro-exemplo.dbc`](exemplos/carro-exemplo.dbc).

Para mapear a rede de um carro novo, use o **Roteiro de captura** do app ([can-escuta.md](can-escuta.md#com-o-app-e-o-esp32-roteiro-de-captura)). O roteiro genérico serve a qualquer perfil. Se o carro precisar de passos próprios, crie `app/src/main/assets/capture-scripts/<profile_id>.json` no mesmo formato do [`generic.json`](../app/src/main/assets/capture-scripts/generic.json): ele substitui o genérico para esse perfil. Cada passo tem um formato só:

- **`pattern`:** alterna `on` e `off` (`on_s`, `off_s`, `repeat`);
- **`phases`:** sequência de instruções com duração (`say`, `s`);
- **`events`:** de 1 a 8 botões para tocar quando algo acontece, até `max_s`.
- **`zones`:** botões em grupos coloridos (`color`: `red`, `green` ou `neutral`), sem contador: a pessoa toca a posição sempre que ela muda e encerra com "Finalizar teste". `max_s` é só o limite de tempo. Exemplo: o indicador de economia do roteiro genérico.

`choices` acrescenta botões opcionais durante o passo, e `engine` (`on`, `off`, `any`) só avisa se o motor está no estado esperado. `passenger: true` marca um passo feito pelo passageiro com o carro andando; ele só pode ficar num grupo com `place: "moving"`, e é o único tipo de passo que roda em movimento. Os textos são falados pelo app: escreva como uma instrução curta ("Abra a porta do motorista").

## 8. Só consulta

O app foi feito para **ler**. O perfil deve conter apenas pedidos de consulta:
- modo `01` (dados atuais), `03`/`07`/`0A` (códigos de falha), `09` (identificação);
- comandos `AT` do próprio adaptador.

Não coloque comandos que escrevam na ECU, acionem componentes ou apaguem códigos.

O schema e o app recusam qualquer outro modo, então um perfil com o `04` nem chega a ser carregado.

## 9. Contribuir

Com o perfil conferido no carro, mande pelo formulário [Contribuir com um perfil](https://github.com/AlanMartines/Universal-OBD-Dashboard/issues/new?template=novo-perfil.yml). Ele pede o carro, o ano, o motor, a central, o protocolo, o JSON e o que você conferiu em cada leitura. A issue é pública: **não cole VIN (chassi), placa, hodômetro nem localização**, nem no texto nem no JSON.
