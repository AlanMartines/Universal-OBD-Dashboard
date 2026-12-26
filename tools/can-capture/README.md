# Escuta CAN

Grava e analisa a saída do [firmware/arduino-can-listen](../../firmware/arduino-can-listen), um Arduino Uno com MCP2515 em modo Listen-Only. A ferramenta só lê a porta USB e nunca escreve no adaptador. Só usa a biblioteca padrão do Python 3.

```bash
# Grava; Enter (com texto opcional) marca um evento
python3 tools/can-capture/can_capture.py gravar /dev/ttyACM0 -o captura.log [--segundos 120]

# Resumo por ID, comparação antes/depois e o que muda em volta de cada marca
python3 tools/can-capture/can_capture.py resumo captura.log
python3 tools/can-capture/can_capture.py comparar antes.log depois.log
python3 tools/can-capture/can_capture.py marcas captura.log --janela 2
```

## Roteiro de captura do app

O app grava as marcas do Roteiro de captura no arquivo de diagnóstico, junto dos quadros do ESP32. Para ver o que mudou em cada passo:

```bash
python3 tools/can-capture/roteiro_app.py diag_….jsonl.gz [--passo door_driver]
```

## Inventário e mapa de conferência

O inventário conta, nas gravações de diagnóstico do app (.jsonl, .jsonl.gz, os .zip exportados ou pastas), o que muda em cada ID, byte e bit, sem guardar valores. O mapa junta isso ao que já se sabe (`veiculos/<carro>/mapa-conferencia.json`) e gera, para cada pasta de `veiculos/` com esse arquivo, o `mapa-can.md` do carro, as abas Mapa da rede e Medidas da página do carro no painel (`/projeto/veiculos/<carro>`; a pasta precisa do `veiculo.json`, e o inventário é opcional: sem gravações, ficam só as medidas):

```bash
python3 tools/can-capture/inventario.py GRAVAÇÕES... --json veiculos/fiat-uno-vivace-2012/inventario-can.json
python3 tools/can-capture/mapa_conferencia.py            # regrava os markdowns, as cópias e o índice do painel
python3 tools/can-capture/mapa_conferencia.py --conferir # só confere (o CI roda pelos testes)
```

Um bit que muda e não está no mapa aparece como "não verificado".

## Descoberta de sinais

Compara cada byte (e cada par de bytes, nas duas ordens) dos quadros com as leituras do OBD das mesmas gravações (rotação, velocidade, temperaturas, tensão, borboleta, MAP, carga), com atraso de -2 a +2 s, pela correlação de Spearman; descarta o que fica parado e os contadores e ajusta escala e deslocamento. Com `--dbc`, grava o melhor candidato de cada leitura num DBC para importar na página DBC do painel (`/projeto/perfis/dbc`). É uma pista, não prova: confira no Roteiro antes de pôr no perfil.

```bash
python3 tools/can-capture/descobrir_sinais.py GRAVAÇÕES... [--ref rpm --ref speed] [--top 5] [--min 0.9] [--dbc candidatos.dbc]
```

Nas gravações do Uno ela reencontra sozinha a velocidade (0x2A0, bytes 0–1, ÷16), a rotação (0x281 byte 6, ×32), a água (0x281 byte 3) e a tensão (0x3E0 byte 1).

## Sessão guiada no carro

```bash
python3 tools/can-capture/roteiro.py /dev/ttyACM0 --pasta ~/captura-can
```

Um menu leva por cada etapa, na ordem (opção **A**) ou uma de cada vez:
1. conferência do cabo;
2. tensões dos pinos 6/14, com o diagnóstico do tipo de rede;
3. montagem;
4. teste de recepção;
5. ações (setas, pisca-alerta, portas, faróis, freios, cinto, partida), em sequência ou uma de cada vez;
6. hodômetro antes e depois de uma volta;
7. desmontagem.

Cada ação vira uma marca de nome fixo no momento do Enter. Um Enter a menos de 3 s da marca anterior é recusado. `r` refaz a ação e `p` pula, e as duas coisas ficam registradas. Nenhuma gravação sobrescreve outra: `acoes.log`, `acoes_2.log`… As tensões, os valores do painel e o que foi pulado vão para `anotacoes.txt`.

Formato da gravação: uma linha por quadro slcan, com o horário do computador em milissegundos na frente (`1700000000123 t2808…`). Linhas `# …` são estados do adaptador, e `# MARCA …` são as marcas. Também aceita slcan puro, sem horário.

Roteiro de captura: [docs/can-escuta.md](../../docs/can-escuta.md). Ligação de cada carro: [veiculos/](../../veiculos/README.md). Testes: `python3 -m unittest discover -s tools/can-capture -p 'test_*.py'`.
