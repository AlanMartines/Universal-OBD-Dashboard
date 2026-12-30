# Universal OBD Dashboard: manual de identidade visual

**Versão:** 1.0, aprovada pelo mantenedor em 03/12/2026
**Marca do projeto:** emblema `[EI]` da Eletro Info Tecnologia
**Crédito:** Desenvolvido por Alan Martines, mantido pela [Eletro Info Tecnologia](https://www.eletroinfotecnologia.com.br/).

Este manual descreve como o app Android e o painel web usam a marca, as cores, as fontes e os ícones. Quem mexe na interface deve seguir este manual. Para mudar a marca, a paleta ou os nomes, é preciso a aprovação expressa do mantenedor.

## 1. Conceito

O projeto tem duas camadas visuais:

- **Marca:** o emblema `[EI]` branco sobre um quadrado vermelho de cantos arredondados. Aparece no ícone do app, no favicon, no logo do painel e no README. Identifica quem mantém o projeto.
- **Interface:** um painel de carro, com fundo escuro, números grandes e um verde que lembra os mostradores. O verde é a cor de ação das telas. O vermelho fica reservado para a marca e para os alertas.

O emblema, o nome Eletro Info Tecnologia e a logo **não** fazem parte da licença MIT (ver README, "Licença"). Quem publicar uma versão modificada do app deve usar outro nome e outro ícone.

### Nomes

| Onde | Nome exibido |
|---|---|
| App Android (ícone, título) | Universal OBD |
| Painel web (título, barra lateral, PWA) | Telemetria OBD (`short_name`: Telemetria) |
| Repositório e documentação | Universal OBD Dashboard |

Use sempre a grafia da tabela, com iniciais maiúsculas e "OBD" em caixa alta. O que é comum ao app e ao painel (botões, rótulos, mensagens) usa as mesmas palavras nos dois.

## 2. Paleta

### Marca

| Token | HEX | Aplicação |
|---|---|---|
| brand-red | `#FA1C22` | Fundo do emblema, do ícone do app e do favicon; cor das notificações do Android |
| brand-white | `#FFFFFF` | Letras do emblema |

O vermelho da marca não é usado como cor de interface. Ele se confundiria com os alertas (`red`).

### Interface (app e painel)

Os valores são os de `app/src/main/assets/web/style.css` (app) e `server/web/src/shared/public/css/tokens.css` (painel). Os dois arquivos precisam ter as mesmas cores.

| Token (app / painel) | Escuro | Claro | Aplicação |
|---|---|---|---|
| `--bg` / `--bs-body-bg` | `#0B0F14` | `#EEF2F6` (app), `#F2F5F8` (painel) | Fundo das telas; `theme-color` e fundo da janela Android |
| `--card` / `--app-card-bg` | `#141B23` | `#FFFFFF` | Cartões |
| `--card-2` / `--bs-tertiary-bg` | `#1B2430` | `#EDF1F5` | Trilhos, campos, segunda camada |
| `--text` | `#E8EEF4` | `#111A23` | Texto principal |
| `--muted` | `#9AA8B6` | `#4B5B6B` | Rótulos e texto secundário (até 28/12: `#8A99A8` e `#5A6B7C`) |
| `--accent` / `--app-brand` | `#3DDC84` | `#0F7A40` | Ações, links, foco, seleção, "ok" |
| `--on-accent` / `--app-on-brand` | `#062B16` | `#FFFFFF` | Texto sobre o verde |
| `--blue` | `#4AA3FF` | `#1F6FD1` | Informação, segunda série dos gráficos |
| `--yellow` | `#FFC940` | `#9A6200` | Atenção |
| `--red` | `#FF4D4F` | `#D42A2D` | Erros, falhas (DTC), alertas críticos |

### Cores com significado fixo

| Uso | Cor | Observação |
|---|---|---|
| Gasolina | verde (`--accent` / `--app-brand`) | Resumo, gráficos de consumo |
| Etanol | amarelo (`--yellow` / `--bs-warning`) | Resumo, gráficos de consumo |
| Luzes do painel do carro | as cores reais da luz (injeção amarela, óleo e carga vermelhas) | Não trocar pela paleta: o motorista reconhece pela cor do carro |

A cor nunca é o único sinal: todo estado tem também um texto ou um ícone ("ok", "atenção", nome da falha).

### Contraste (WCAG 2.2 AA)

Contrastes medidos nas combinações que a interface usa:

| Combinação | Razão | Resultado |
|---|---|---|
| verde `#3DDC84` sobre `#0B0F14` | 10,8 | passa |
| `#062B16` sobre o verde `#3DDC84` (botão no escuro) | 8,6 | passa |
| texto `#E8EEF4` sobre cartão `#141B23` | 14,8 | passa |
| `--muted` `#9AA8B6` sobre `#141B23` | 7,1 | passa (AAA) |
| amarelo `#FFC940` sobre `#141B23` | 11,3 | passa |
| vermelho `#FF4D4F` sobre `#141B23` | 5,3 | passa |
| `--muted` `#4B5B6B` sobre branco | 7,0 | passa (AAA) |
| amarelo `#9A6200` sobre branco | 5,1 | passa |
| vermelho `#D42A2D` sobre branco | 5,0 | passa |
| azul `#1F6FD1` sobre branco | 4,9 | passa |
| branco sobre o verde `#0F7A40` (botão no claro) | 5,4 | passa |
| verde `#0F7A40` sobre `#F2F5F8` (link no fundo do painel) | 5,0 | passa |
| verde `#0F7A40` sobre `#EDF1F5` (segunda camada do app) | 4,8 | passa |
| branco sobre `#0C6A37` (hover) e `#0A5A2F` (clicado) | 6,7 e 8,4 | passa |
| emblema: branco sobre `#FA1C22` | 4,0 | passa como gráfico (3:1); não usar o vermelho da marca atrás de texto pequeno |

O verde vivo `#3DDC84` só serve sobre fundo escuro (1,8 sobre branco). Nunca use o verde vivo como texto no tema claro.

## 3. Arquivos

| Arquivo | Uso |
|---|---|
| `app/src/main/res/drawable/ic_launcher_foreground.xml` | Emblema `[EI]` (vetor) do ícone adaptativo |
| `app/src/main/res/values/colors.xml` (`ic_launcher_background`) | Fundo vermelho do ícone adaptativo |
| `app/src/main/res/mipmap-anydpi/ic_launcher.xml` | Ícone adaptativo: fundo, frente e camada monocromática (Android 13+) |
| `app/src/main/res/values/themes.xml` | Fundo da janela (`#0B0F14`) e acento (`#3DDC84`) antes de a WebView abrir |
| `app/src/main/assets/web/eletroinfo.svg` | Logo dentro do app e no README |
| `server/web/src/shared/public/assets/logos/eletroinfo.svg` | Logo do painel (barra lateral, telas de entrada) |
| `server/web/src/shared/public/assets/favicons/favicon.svg` | Favicon vetorial |
| `.../favicons/favicon-16x16.png`, `-32x32`, `-96x96` | Favicon em PNG |
| `.../favicons/apple-icon-180x180.png` | Ícone do iOS ao salvar na tela inicial |
| `.../favicons/icon-192.png`, `icon-512.png`, `icon-512-maskable.png` | Ícones do PWA (manifest) |
| `app/src/main/assets/web/img/bg01.png`, `bg02.png` | Texturas de fundo: listras (claro) e fibra de carbono (escuro) |

Os SVGs são polígonos, sem fonte nem recurso externo. Não redesenhe nem altere a geometria do emblema.

## 4. Aplicações e restrições

- **Fundo:** o quadrado vermelho funciona nos dois temas. Sobre foto ou textura, ele já traz o próprio fundo sólido.
- **Área de proteção:** em volta do quadrado, deixe livre pelo menos 1/4 da largura dele.
- **Tamanho mínimo:** 24 px (a barra do painel usa 28 px) e 16 px no favicon (conferir a legibilidade).
- Não estique, gire, recorte nem troque as cores do emblema. Não acrescente sombra forte, efeito 3D ou contorno.
- Não substitua o emblema por um ícone genérico de carro ou velocímetro.
- **Acessibilidade:** quando o logo está ao lado do nome escrito ("Telemetria OBD"), ele é decorativo e leva `alt=""`. Sozinho, leva `alt="Eletro Info Tecnologia"`.
- **E-mails do painel:** quando houver imagem, usar PNG servido pelo próprio painel. Sem imagem de terceiros nem CDN.

## 5. Tipografia

Todas as fontes têm licença OFL, ficam no próprio projeto e não vêm de CDN. O arquivo da licença acompanha cada fonte.

| Fonte | Onde | Uso |
|---|---|---|
| **Chakra Petch** 500/700 | mostradores do app; números do painel (`--f-num`, `--app-font-num`) | Números grandes (velocidade, rotação, km/l). Sempre com `font-variant-numeric: tabular-nums` |
| **Orbitron** (variável, 400 a 900) | títulos e rótulos do app e do painel (`--f-label`, `--app-font-label`) | Títulos curtos, títulos dos cards, rótulos em caixa alta. Arquivo TTF original, sem recorte: a licença reserva o nome "Orbitron" para a fonte sem modificação |
| **Barlow Semi Condensed** 400/600 | barra de abas do app (`--f-text`) e mostradores (`.cluster`) | Onde a Orbitron, larga, não caberia |
| **Inter** (variável) | texto corrido do painel (`--bs-font-sans-serif`) | Parágrafos, tabelas, formulários |
| `system-ui` | texto corrido do app | Mantém o app leve (o Android já tem Roboto) |
| `ui-monospace` | códigos de falha, MAC, console | Dados técnicos |

Rótulos em caixa alta levam pouco espaçamento entre letras (de `0` a `.04em`), porque a Orbitron já é larga; os tamanhos ficam menores que os da Barlow (título de card `.74rem`, rótulo de card de número `.66rem` no app e `.74rem` no painel). No celular, o rótulo do card de número quebra em até 2 linhas em vez de cortar. A Orbitron não tem `º` e `ª`: esses saem da fonte de reserva. Números que mudam ao vivo sempre usam algarismos de largura fixa, para não "pular" na tela.

**Número de telemetria (obrigatório, app e painel):** todo valor em destaque (cards, blocos de resumo, indicadores, computador de bordo, sensores) usa a Chakra Petch com algarismos de largura fixa, pela classe `.font-telemetry` (ou `.stat-value` nos cards do painel). A unidade pequena ao lado (km, km/l, L/h, V) fica na fonte do texto, menor e em cinza: no painel, um `<small>` dentro do número; no app, `setNum()` separa a unidade sozinha. Rótulos, frases ("sem tanque medido") e textos corridos continuam nas fontes normais.

**Todo valor numérico, não só os grandes:** dinheiro, litros, km, peso, porcentagem, contagens. Nas tabelas do painel, as colunas numéricas (alinhadas à direita, `td.text-end`) já saem na Chakra Petch, no peso normal. Nas linhas que misturam texto e números (listas do app; `[data-nums]` no painel), um marcador (`markNums` no app, `static/js/numeros.js` no painel) põe só os números num `<span class="num">`. Datas, horários, versões, códigos (P0300, 0x380) e números dentro de frases ficam na fonte do texto; rótulos e textos corridos dentro dessas listas levam `.no-num`.

## 6. Interface e integração técnica

- **Temas:** escuro (padrão), claro e automático, no app e no painel. O automático segue o sistema no navegador. Dentro do app, segue o horário (claro das 6 h às 18 h).
- **Temas dos mostradores:** Minimal, Cápsula, HUD, Pista, Clássico e Horizonte (`dash.js`). Cada um pode ter cores próprias, mas o verde, o amarelo e o vermelho mantêm o significado (ok, atenção, alerta).
- **Formas:** cantos de 10, 14 e 20 px no app (`--radius-*`) e de 6 a 16 px no painel (Bootstrap). Alvos de toque com pelo menos 44 px (`--touch`).
- **Movimento:** 160 ms com `cubic-bezier(.2, .8, .2, 1)`; caixas de diálogo do app com uma mola curta (`--spring`, 260 ms) e a troca de aba com 200 ms de entrada. Animação que chama atenção (alerta crítico, halo) pisca algumas vezes e para, nunca sem fim. Com `prefers-reduced-motion`, sem animação.
- **Cor de destaque:** verde da marca por padrão; no app (Android 12 em diante) pode seguir a cor do sistema (Material You). Só o destaque muda (botões, aba ativa, foco); verde, amarelo e vermelho de estado nunca mudam.
- **Estado também pela forma:** bom (certo), atenção (triângulo) e ruim (octógono com X), além da cor e do texto.
- **Mostradores:** modo foco (só velocidade e luzes acesas) e "Luz auto" pelo sensor de luz do celular, com histerese (10 e 60 lux, 30 s).
- **Ícones:** desenhos próprios em SVG para as luzes do painel; menu lateral do painel com o Tabler Icons (MIT, sprite local `shared/public/icons/tabler.svg`, traço 1,75); o resto do painel com o Font Awesome local.
- **Painel (CSP):** sem CDN, sem `innerHTML`, sem script nem estilo embutido. Tabelas com `table table-sm table-striped table-hover` e `thead.table-dark`.
- **Alinhamento (obrigatório):** onde a tela tem mais de uma coluna, os cards lado a lado terminam na mesma linha: o menor se estende até a altura do maior, sem vão embaixo. No painel, cards que formam par ficam na mesma linha da grade (`row` com `col` em `d-flex` e o card em `w-100`); a nota final desce ao pé do card (`stat-panel-fill` e `stat-panel-foot`). No app (`.split`, a partir de 840 px), o último card de cada coluna ocupa o que sobra, e os pares diretos têm a mesma altura (`.card-foot` no pé). Fica de fora só o que acompanha a rolagem (`.col-sticky`). No celular, com tudo empilhado, cada card fica do tamanho do conteúdo. Números de destaque usam o card numérico da Visão geral (`stat-card`, `stat-value`, `stat-unit`).
- **Gráficos do painel:** cores lidas das variáveis CSS (`chart-theme.js`), para acompanhar o tema. Série 1 em verde e série 2 em azul. Grade fraca (7 %) e sem linha do eixo; série única com área em degradê (`chartTheme.area`) e ponto no último valor (`ultimoPonto`); faixa normal ao fundo quando houver referência (`faixas`, tom ok/warn/bad a 10 %).
- **PWA:** `theme_color` e `background_color` `#0B0F14`; ícone `maskable` com o emblema dentro da área segura.
- **Android:** ícone adaptativo vetorial, com o emblema como camada monocromática (ícones temáticos). A janela abre em `#0B0F14`, a mesma cor da WebView, para não piscar branco.
- **Capturas de tela** da documentação e do Play: geradas por `server/web/test/telas.mjs`, nos dois temas.

## 7. Validação antes de publicar

- Tema claro e escuro, no celular e no computador.
- Contraste das combinações novas (tabela da seção 2).
- Favicon em 16 e 32 px; ícone do app com as máscaras redonda, quadrada e "gota" e no modo temático do Android 13+.
- Nenhum recurso externo: fontes, ícones e imagens servidos pelo app ou pelo painel.
- Mesmos nomes e cores no app e no painel.
- Cards lado a lado alinhados em todas as larguras (celular, 840 px, 1280 px e 1920 px), no app e no painel.

## 8. Pendências (decisão do mantenedor)

1. **Nome do painel:** o app se chama "Universal OBD" e o painel "Telemetria OBD". Pode ficar assim, com o painel como "a telemetria do Universal OBD", ou o painel pode passar a "Universal OBD · Telemetria".
2. **Arquivo único do emblema:** `eletroinfo.svg` está repetido no app e no painel, e os PNGs do favicon foram feitos à parte. Para não divergir, o ideal é manter uma origem só (por exemplo, `docs/img/marca/`) e gerar as cópias e os PNGs por script.

## Histórico

- 03/12/2026: versão 1.0 aprovada, adaptada do manual do projeto Vizinhos Unidos ao que o app e o painel já usam.
- 03/12/2026: alinhamento dos cards lado a lado passa a ser obrigatório (seção 6).
- 03/12/2026: número de telemetria padronizado (seção 5): `.font-telemetry` no painel e no app, unidade na fonte do texto.
- 03/12/2026: a fonte de telemetria vale para todo valor numérico (colunas numéricas das tabelas, números nas listas), não só os destaques.
- 03/12/2026: verde do tema claro de `#128A49` para `#0F7A40` (contraste 4,4 → 5,4 com texto branco); hover `#0C6A37`, clicado `#0A5A2F`.
- 28/12/2026: `--muted` com contraste 7:1 nos dois temas, cor de destaque do sistema (app), estado pela forma, modo foco e luz automática nos mostradores, Tabler Icons no menu do painel e faixas de referência nos gráficos (23ª busca).
