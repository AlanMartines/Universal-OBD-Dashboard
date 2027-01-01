# Changelog

Todas as mudanças relevantes deste projeto são documentadas neste arquivo.

O formato segue o [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o projeto adota o [Versionamento Semântico](https://semver.org/lang/pt-BR/).

## [Não lançado]

## [0.9.152] - 2027-01-01

### Adicionado
- **Saída da voz como chamada:** em Ajustes → Painel e alertas → Ao dirigir → Avançado, a opção "Saída da voz" ganhou "Como chamada (canal de chamada do Bluetooth)", para as centrais que só tocam o que vem pelo canal de chamada (como a opção "Reproduzir voz por Bluetooth" do Google Maps). Antes de falar, o app abre esse canal, espera conectar, fala (avisos, roteiro e teste da voz) e fecha pouco depois; sem aparelho de chamada ligado, numa ligação ou se o canal não abrir, fala pelo caminho comum. A escolha vai no backup.

## [0.9.151] - 2026-12-31

### Corrigido
- **Distância depois de um buraco no GPS:** num túnel ou garagem, o trecho contado pela velocidade do carro entrava de novo pela reta do GPS quando o sinal voltava, e a média da viagem subia. Agora entra uma vez só.
- **Calibração do consumo com km sem captura:** os km do hodômetro rodados sem gravar ganham os litros da média gravada, como no "desde o abastecimento"; antes, o estimado ficava baixo e o fator sugerido subia.
- **Fator de velocidade em todas as contas:** a viagem retomada, o resumo da viagem no histórico e a análise pela IA usam a velocidade corrigida pelo fator aprendido com o GPS, como ao vivo (antes, os km em movimento e no corte saíam ~4 % baixos).
- **Média dos tanques no gráfico do Resumo do painel:** pelos km somados ÷ litros somados, como no quadro; antes, a média simples dos km/l dava o mesmo peso a um tanque curto e a um longo.

## [0.9.150] - 2026-12-31

### Corrigido
- **Consumo instantâneo:** passa a ser a distância somada dividida pelos litros somados nos últimos ~400 m, com a velocidade real (a do carro corrigida pelo fator aprendido com o GPS); antes, a velocidade crua do carro, ~4,5 % abaixo da real, deixava o número pessimista. Abaixo de 10 km/h e no corte de combustível não mostra km/l.
- **Distância das viagens no painel:** pela velocidade corrigida pelo fator aprendido com o GPS, como no app (antes, a crua, ~4 % menor, o que baixava o km/l das viagens no painel).
- **Desde o abastecimento sem captura:** os km do hodômetro rodados sem gravar ganham os litros da média do que foi gravado e a tela avisa quantos foram; antes, esses km entravam sem combustível e a média subia.
- **Autonomia pelo combustível do tanque:** os avisos da reserva e o computador de bordo usam o km/l medido com o mesmo combustível do último abastecimento; antes, a média de todos os tanques misturava etanol e gasolina.
- **Corte de combustível:** com o consumo da rede CAN chegando, o corte vem dela; a condição pelo MAP do perfil do Uno ficou mais justa (abaixo de 22 kPa), porque zerava trechos em que a injeção seguia injetando.

## [0.9.149] - 2026-12-31

### Alterado
- **Conexões mais claras:** o gatilho (a multimídia, que só avisa que o carro ligou) fica em cima, num cartão próprio, e os adaptadores de onde vêm os dados (ELM327 e escuta CAN do ESP32) ficam juntos embaixo. Cada aparelho tem uma função só: o que é gatilho não aparece nas listas de adaptador, e o adaptador não aparece entre os gatilhos. Os aparelhos que o Android identifica como áudio (multimídia, rádio, fone) ficam num grupo à parte, e escolher um deles como adaptador pede confirmação.

### Corrigido
- **Captura só com a escuta CAN:** sem o ELM327 (não pareado, fora de alcance ou caído de vez), a captura não encerra mais se a escuta CAN estiver recebendo a rede do carro: segue com ela e o GPS, avisa que ficam de fora as leituras da central (sonda, ajustes de combustível, códigos de falha) e tenta o ELM327 de novo a cada 30 s. Com a rede do carro em silêncio por 1 minuto (ignição desligada), encerra.
- **Adaptador fixo durante a captura:** trocar o adaptador em Ajustes vale a partir da próxima captura, como a tela diz; as reconexões no meio da viagem continuam no mesmo aparelho.

## [0.9.148] - 2026-12-30

### Adicionado
- **Roteiro "Na estrada (passageiro)":** grupo novo no roteiro de captura, para viagens, feito pelo passageiro com o carro andando: velocímetro (ponteiro em 60, 80, 100 e 110), hodômetro (cada km que vira), velocidade constante, ar-condicionado ligado e desligado em cruzeiro, carga elétrica (ventilação e desembaçador), subida longa e descida engrenada. Cada toque marca a hora na gravação, para comparar o painel com o GPS e a rede do carro e medir o ar, a carga e o corte de combustível na estrada.

### Alterado
- **Cores dos combustíveis:** gasolina comum em azul, gasolina aditivada em verde fechado e etanol em âmbar, as mesmas no app e no painel, nas barras do custo por km e no gráfico do consumo de cada tanque (cada tanque na cor do seu tipo, com legenda das três). O mais barato por km ganha um ✓ no lugar do texto verde.

## [0.9.147] - 2026-12-30

### Alterado
- **Visual mais enxuto no app e no painel (25ª busca):** componentes únicos com os mesmos nomes nos dois: escolha múltipla compacta com chips removíveis, escolha segmentada, seções recolhíveis com resumo ("Saiba mais", "Como é calculado", "Avançado"), menu de ações ⋯ numa folha inferior (app) ou por linha (painel), barra de período única e "Ir para…" também no app.
- **App:** foco visível em todos os controles e toque de 44 px nos botões pequenos; o Voltar fora do Painel leva ao Painel; Histórico com viagens recolhíveis e exportar, IA e apagar no ⋯; Abastecer com Cheio | Parcial e o combustível em botões, nomes únicos (Gasolina comum, Gasolina aditivada, Etanol, Mistura) e calibração do consumo num card só; Resumo com um seletor de período e o comparativo mais curto ("Editar preços"); Saúde do carro recolhida (abrem só Atenção e Verificar); Manutenção com filtro Vencidos/Perto/Todos, lista mais curta e formulários que abrem sob demanda; Ajustes com "Avançado" recolhido, Conexões dividida em "Conexões" e "Painel web e privacidade" e os dispositivos-gatilho numa escolha múltipla; botão "Visual" nos mostradores (temas, Dia/Auto/Noite, cor, telas automáticas e foco, também no celular em pé); avisos numa faixa de uma linha; Detalhes, Sensores e Falhas juntos na aba "Diagnóstico".
- **Painel:** a página do veículo passa de 11 para 6 abas com sub-abas (os endereços antigos continuam valendo); a aba Relatórios entrou no Resumo; períodos dos gráficos e do percurso no mesmo controle; viagens com detalhes por linha e menu de ações; usuários, dispositivos e perfis com menu ⋯; mecânicos com escolha múltipla e "Editar acesso"; Conta em abas (Perfil, Avisos, Privacidade e dados, Segurança com as sessões); Backup com "Fazer backup agora" no cabeçalho e configuração recolhida; Notas com filtro e busca nas pendências; Ctrl+K com ações das páginas, tema e sair.

## [0.9.146] - 2026-12-30

### Adicionado
- **Comparativo de combustíveis, preços do posto:** botão "Salvar preços" e barras do custo por km nesses preços, no app e no painel. Os campos vêm com o preço do último abastecimento de cada combustível; o preço salvo vale até um abastecimento novo daquele combustível, que passa a valer no lugar. No app os preços salvos entram no backup; no painel ficam no navegador.

## [0.9.145] - 2026-12-30

### Alterado
- **Manutenção, escolha dos itens:** as caixas de marcar viraram um select de várias opções (no Android abre a lista de escolha do sistema), no novo item e em "Também feito nesta vez", com uma linha que lista os escolhidos. O select também aparece em Editar: o próprio item vem escolhido, e os outros itens do manual escolhidos ali viram itens novos com a mesma última vez dele.

## [0.9.144] - 2026-12-30

### Alterado
- **Fonte dos títulos e rótulos:** a Orbitron (licença OFL) substitui a Barlow Semi Condensed nos títulos das telas e dos cards e nos rótulos em caixa alta, no app e no painel. Os números continuam na Chakra Petch; a barra de abas do app e os mostradores seguem na Barlow, onde a Orbitron, larga, não caberia. Os tamanhos e o espaçamento dos rótulos foram ajustados para caber em 390 px, e no celular o rótulo do card de número quebra em duas linhas em vez de cortar.

## [0.9.143] - 2026-12-30

### Adicionado
- **Manutenção com vários itens de uma vez:** no "Novo item de manutenção", os itens do manual viraram caixas de marcar, então dá para criar de uma vez a troca de óleo com os filtros, por exemplo, todos com a mesma última vez e a próxima troca de cada um pelo intervalo do manual. Os itens que já estão na lista ficam apagados, com "(já na lista)". O item novo também aceita o custo da última vez (com vários, ele fica no primeiro). No "Feito", a seção "Também feito nesta vez" registra os outros itens trocados no mesmo serviço, com a mesma data, o mesmo km e a mesma observação; o custo fica no item principal.
- **Pastilhas do freio dianteiro e alinhamento e balanceamento** no plano de manutenção do Uno (30.000 km; 10.000 km ou 12 meses). As pastilhas também entram na lista genérica.

## [0.9.142] - 2026-12-29

### Adicionado
- **Voz dos avisos escolhida (Ajustes → Painel e alertas → Ao dirigir):** o app passa a escolher a melhor voz em português do Brasil já instalada que fala sem internet (antes, ficava a que o motor quisesse, até uma que depende de internet). Dá para escolher o motor de voz (outro instalado, por exemplo um com voz neural), a voz, a velocidade da fala e o som antes do aviso, e "Baixar vozes" abre o motor para instalar a voz de qualidade alta. Tudo vai no backup.
- **Som antes do aviso:** um bipe (dois no crítico) ou um som quase mudo antes da fala, para o Bluetooth do carro não cortar o começo do aviso; só toca depois de uns segundos de silêncio.

### Alterado
- **Texto falado mais natural:** "A/C" vira "ar-condicionado" (antes, "A ou C"), "ECU" vira "central do motor", minutos, segundos e horas por extenso, singular com 1 ("1 litro") e feminino nos números de libras e horas ("uma libra", "duas horas", "vinte e uma libras").
- **Roteiro de captura com a mesma voz:** os passos falados usam a voz dos avisos, abaixando a música; a voz abre já no início da captura, para o primeiro aviso não atrasar.

## [0.9.141] - 2026-12-29

### Alterado
- **Avisos da reserva mais claros (perfil do Uno):** pela estimativa do app, "Pela estimativa, o carro está perto da reserva: cerca de X L, uns Y km. Programe o abastecimento."; quando o painel do carro acusa, sem citar o "FUEL", "O carro entrou na reserva: dá para rodar uns Y km. Vá a um posto já." (sem o nível do tanque, sai sem os km). A autonomia vem do nível estimado vezes a média dos abastecimentos, senão a das viagens recentes, senão o consumo do Inmetro do perfil; a voz lê "km" por extenso.

## [0.9.140] - 2026-12-28

### Adicionado
- **Modo foco nos mostradores (app e painel):** o botão "Foco" no rodapé dos mostradores deixa só a velocidade, bem grande, e as luzes de aviso acesas; um toque (ou Esc) volta. A escolha fica guardada e vai no backup.
- **Dia e noite pela luz do ambiente (app):** no "Luz auto", os mostradores passam a seguir o sensor de luz do celular, com folga entre os limites (escurece abaixo de 10 lux e clareia acima de 60) e 30 segundos seguidos do outro lado antes de trocar, para um túnel ou um viaduto não mudarem o tema. Sem sensor, segue o sistema e o relógio, como antes.
- **Cor do sistema (Material You, app):** em Ajustes → Painel e alertas → Aparência, no Android 12 em diante, a cor de destaque (botões e aba ativa) pode seguir a do sistema; as cores dos avisos continuam as mesmas. Vai no backup.
- **Miniatura do percurso na lista de viagens (painel):** cada viagem mostra o desenho do trajeto ao lado da data, já sem as zonas de privacidade, sem mapa e sem coordenadas (só pontos numa caixa de 100 × 100); não aparece para quem não pode ver a localização, como o link da oficina.
- **Imagem para compartilhar a viagem (painel):** o botão na página da viagem gera uma imagem (PNG, 1080 × 1350) com a data, o desenho do percurso, distância, duração, consumo, velocidades e a nota de direção econômica, sem nome do veículo, endereço nem coordenadas. No celular abre o compartilhar do sistema; no computador, baixa o arquivo.
- **Ir para… (Ctrl+K, painel):** caixa de busca para ir a qualquer página do menu, aba da página aberta ou ação do cabeçalho, pelo teclado (setas e Enter) ou pelo botão "Ir para…" no alto do menu.
- **Faixas de referência nos gráficos de saúde (painel):** os gráficos mostram ao fundo a faixa normal (ajuste de mistura de −15 a +15 %, bateria carregada e carga normal, temperatura do motor de 80 a 103 °C), com área em degradê e um ponto no último valor.

### Alterado
- **Visual mais limpo e com mais contraste (app e painel):** o texto secundário ficou mais legível (7:1 sobre o fundo, nos dois temas), os cartões do tema escuro ganharam um brilho fino na borda de cima, as caixas de diálogo do app entram com uma mola curta, os números dos blocos se ajustam à largura da tela, e o símbolo de "ruim" virou um octógono com X (forma diferente de atenção e de bom, além da cor). Os gráficos do painel ficaram com a grade mais fraca e sem a linha do eixo.
- **Menos animação contínua (app e painel):** o alerta crítico pisca algumas vezes e para (antes, sem fim); à noite, só as luzes de atenção e de falha ganham halo. A troca de aba do app entra com um movimento curto (nada no painel do carro, nem com o sistema pedindo menos movimento).
- **Ícones do menu do painel:** desenhos de traço fino do Tabler Icons (licença MIT, sprite local com só os ícones usados).

## [0.9.139] - 2026-12-27

### Adicionado
- **Pareamento dos sensores dos pneus por lista (app):** ao parear uma roda, os Ajustes mostram ao vivo todos os sensores novos por perto, com a pressão, quanto ela mudou desde que apareceu e o sinal; o de sinal bem mais forte vem sugerido e quem pareia escolhe (pelo manômetro, ou tirando um pouco de ar da roda: a pressão do sensor certo cai). A busca vai até 3 minutos.
- **Calibrar agora, dias abaixo e custo da pressão baixa (app e painel):** cada pneu mostra a pressão certa para calibrar na temperatura em que ele está, em quantos dias do último mês ficou baixo e, embaixo, quanto a pressão abaixo da recomendada gasta a mais de combustível por mês (estimativa de 0,2 % por psi, sobre os abastecimentos dos últimos 30 dias). Lembrete mensal de conferir os pneus com o manômetro.
- **Sensor sem sinal rodando (app e painel):** depois de 10 minutos rodando acima de 40 km/h sem leitura, o pneu fica "Sem sinal", o app avisa e a luz do TPMS pisca por 75 segundos e depois fica âmbar fixa, como pede a Resolução Contran 913/2022. Parado, sem leitura não é falha.

### Alterado
- **Vazamento lento mais seguro (app):** a leitura fria de cada dia é a mediana das 3 primeiras leituras e só vale com o carro parado 3 horas ou mais e o pneu perto da temperatura de fora; o aviso pede 6 leituras em 7 dias ou mais. O vazamento rápido pede 3 leituras seguidas abaixo e virou aviso crítico.
- **Avisos dos pneus mais curtos (app):** sem números (ficam na tela), "pare em local seguro" só quando é para parar, e dois pneus ou mais com o mesmo problema viram um aviso só.
- **Pilha fraca pelo próprio sensor (app):** o aviso de pilha fraca dos sensores SYTPMS também conta. A busca dos sensores recomeça a cada 15 minutos (o Android corta buscas longas) e os pacotes de sensor não reconhecidos aparecem contados nos Ajustes, só com o tipo e o tamanho.

## [0.9.138] - 2026-12-27

### Adicionado
- **Tela Pneus (pressão dos pneus pelos sensores TPMS, app e painel):** nova tela cheia, como a Dinâmica, com o carro visto de cima e um cartão por pneu: pressão a frio (corrigida a 20 °C pela temperatura do sensor), estado escrito (normal, baixa, muito baixa, alta, quente, perdendo ar, sem sinal), temperatura, pilha e idade da leitura, além da diferença entre os lados do mesmo eixo. Os limites seguem a Resolução Contran 913/2022 (20 % abaixo da recomendada ou 150 kPa). A aba só aparece com sensores pareados, e a luz de pressão dos pneus acende nos mostradores. Cada estado tem símbolo próprio (certo, pneu com "!", triângulo e círculo tracejado), além da cor e do texto; o cartão mostra a recomendada e a diferença; sem leitura ainda aparece "Aguardando", e a leitura velha fica apagada com a idade, nunca como atual; o resumo no topo diz qual pneu; só a roda em aviso ganha brilho e halo (o halo pulsa 3 vezes no crítico, sem animação quando o sistema pede menos movimento).
- **Leitura dos sensores TPMS de bico pelo Bluetooth (app):** o app escuta, durante a captura, os anúncios dos sensores SYTPMS (como o B6T), TPMSII e ITPMS, com filtros (funciona com a tela apagada), e guarda só os sensores pareados deste carro; os dos carros por perto são descartados sem gravar. Em Ajustes → Conexões → Pressão dos pneus: unidade (psi, bar ou kPa), calibragem a frio dianteira e traseira, pareamento por roda (um sensor por vez, até 2 minutos, fica o de sinal mais forte e só grava depois de confirmar), remover e rodízio. Tudo vai no backup.
- **Avisos dos pneus e vazamento lento (app):** durante a captura, cada pneu com problema gera um aviso falado e uma notificação, com os mesmos limites da tela: muito baixo e quente (críticos), perdendo ar, baixa, alta e sensor sem sinal há 15 min (atenção); pilha fraca só aparece na tela. O aviso precisa durar 30 s, e piorar (de baixa para muito baixa) avisa de novo. Vazamento rápido: a pressão a frio cair 2 psi ou mais em 30 min. Vazamento lento: pela pressão a frio do começo de cada captura ao longo dos dias (4 pontos em 3 dias ou mais), perder 0,2 psi por dia ou mais; calibrar recomeça a conta. A tela mostra a perda por dia. A voz lê psi como "libras".
- **Minigráfico de 7 dias e pneus no painel:** cada cartão da tela Pneus mostra a menor pressão a frio de cada um dos últimos 7 dias, com a faixa boa da calibragem ao fundo (some com menos de 2 dias). O app guarda a menor e a maior pressão a frio de cada dia por 30 dias, no backup. O painel recebe o retrato dos pneus no envio ao vivo (sem os endereços dos sensores): a tela Pneus do Painel do veículo funciona ao vivo, e a página do veículo ganhou a aba Pneus (só com sensores pareados) com o último estado de cada roda, nos mesmos nomes e limites do app, e o gráfico e a tabela da menor pressão a frio por dia nos últimos 30 dias. Os pneus entram na exportação dos dados.
- **Termômetros DS18B20 na placa (opcional):** conector de 3 pinos na linha 1, à direita do conector do LED (dados no D15, GND e 3V3), e o R8 de 4,7 kΩ embaixo do ESP32, para duas pontas inox à prova d'água (dentro e fora do carro) no mesmo barramento 1-Wire. Estão nos desenhos, no esquema, no modelo 3D (com as pontas e os cabos), na placa ilhada no KiCad e nas duas PCBs de fábrica, com ERC e DRC zerados. A caixa ganhou dois furos de 5,5 mm na parede direita para os cabos. O firmware, o app e o painel passam a ler os sensores quando eles chegarem.

### Corrigido
- **Luz do desembaçador traseiro em laranja (app e painel):** acendia na cor de destaque do tema, que é branca em alguns temas; agora usa um laranja de aquecimento próprio (#ffaa00, mais escuro de dia), em todos os temas. O ícone foi redesenhado como o do painel do carro: o vidro traseiro retangular com três setas onduladas atravessando a borda de baixo.
- **Luzes da ventoinha e do ar-condicionado com cor fixa (app e painel):** também usavam a cor de destaque, branca em alguns temas. A ventoinha agora acende em verde (#33cc33), com o ícone redesenhado como a hélice dentro do círculo, e o ar-condicionado em azul, nos dois casos em todos os temas (mais escuros de dia).

## [0.9.137] - 2026-12-26

### Adicionado
- **Pré-diagnóstico da mistura pelo padrão das duas faixas (app e painel):** a Mistura compara a correção parada e rodando (medianas das últimas viagens) e diz a causa provável: rica só na marcha lenta aponta cânister, bico pingando ou pressão alta (o teor de etanol errado mexeria nas duas faixas); pobre só na lenta, ar falso; nas duas faixas, pressão, sonda ou etanol; só rodando, bicos, bomba ou sensores. As checagens da mistura mostram a mediana das últimas viagens, que é o que decide.
- **Bateria: falta de carga ou bateria fraca (app e painel):** a queda na partida é julgada com a carga da mesma viagem (pela tensão em repouso). Abaixo de 75 % de carga, a queda é esperada e não prova bateria fraca; com 90 % ou mais e abaixo de 9,6 V, é a bateria. Novo aviso quando a bateria vive com pouca carga e o alternador carrega bem (trajetos curtos).
- **Perguntar à IA sobre o pré-diagnóstico:** o histórico mandado ao assistente leva o estado de cada parte e as medianas das últimas viagens (só números, sem lugares), e o cartão Saúde do carro ganhou o botão Perguntar à IA. As regras continuam decidindo; a IA só explica.
- **Firmware 3.3: erros da rede classificados:** cada erro de barramento diz o tipo (bit, forma, enchimento ou outro), a direção e o segmento do quadro, na linha de saúde e numa linha nova com a hora (no máximo uma por segundo), para cruzar com o que o carro fazia. O modo só escuta não muda.
- **Descoberta de sinais da rede CAN (`tools/can-capture/descobrir_sinais.py`):** compara cada byte dos quadros com as leituras do OBD (correlação por postos com busca de atraso, contadores fora), ajusta escala e deslocamento e grava um DBC para importar na página DBC do painel. Nas gravações do Uno, reencontra sozinha a velocidade, a rotação, a água e a tensão.

### Alterado
- **Dependências (Dependabot #98, #99, #105, #106, #107 e #109):** nodemailer 10.6.4 e sharp 0.35.6 na API, `@fastify/static` 11 no painel, imagem do Node 24.23.0, KSP 2.3.15 no app e `setup-node` 7.2.0 no CI. A análise do CodeQL passa à 4.39.7, que corrige uma falha de exposição de tokens. O Kotlin 2.5.0 (#108) espera o CodeQL aceitar essa versão.
- **Dependências (Dependabot #129):** nodemailer 10.6.7, argon2 0.45.3 e @simplewebauthn/server 14.2.0 na API.
- **Dependências (Dependabot, 23/12):** `@fastify/helmet` 13.2.1, `@fastify/multipart` 10.1.10, fonte Inter 5.3.2, Chart.js 4.6.3 e MapLibre GL 6.22.0 no painel; `setup-gradle` 6.5.0 no CI.

### Removido
- **Limpeza:** código sem uso no app (oito funções, constantes e campos sem chamador), uma função do gerador da placa e o footprint de 2 pinos que a placa SN65 não usa.

### Corrigido
- **Texto da mistura em marcha lenta:** com a correção negativa (mistura rica), o texto sugeria ar falso, que deixa a mistura pobre.
- **Painel: resumos parados depois de reiniciar o servidor.** Ao subir, o `worker` refazia o resumo de saúde de todo o período guardado numa consulta só, que passou do limite de 15 segundos com o banco maior; sem ela, o resumo das viagens, o pré-diagnóstico e a limpeza também não rodavam. Agora a saúde vai em blocos de 3 dias e as viagens em blocos de 25, com o mesmo resultado, e a falha de um resumo não para os outros. A limpeza só apaga amostras quando todos os resumos deram certo.

### Segurança
- **Endereço Bluetooth real** trocado por um fictício no simulador da interface e nos testes do app.
- **Fastify 5.12.9 na API e no painel:** corrige duas falhas altas (ação protegida executada quando o cliente desconecta depois do login recusado; memória esgotada por envio em pedaços minúsculos) e duas médias. No painel, `glob` 14.0.9 e `semver` 7.8.6 corrigem falhas médias.

## [0.9.136] - 2026-12-21

### Adicionado
- **Comparativo de combustíveis (tela Resumo do app e do painel).** O quadro "Gasolina × etanol" virou o *Comparativo de combustíveis*: etanol, gasolina comum e gasolina aditivada lado a lado, com km/l, custo por km pago, tanques medidos e quanto do tempo o ar-condicionado ficou ligado. Cada tanque é cruzado com as viagens gravadas no período: cidade ou estrada (estrada quando 40% ou mais dos km foram a 60 km/h ou mais; sem viagens, pelos km por dia), tempo parado e ar ligado. A comparação vale entre tanques de uso parecido (cidade com cidade; senão estrada com estrada), e os de troca de combustível ficam de fora. Com os preços do posto digitados, mostra o mais barato por km, quanto os outros custam a mais a cada 1.000 km, até que preço o etanol compensa e quantos tanques de um rendem os de outro. A lista "Tanques usados" mostra o que entrou e por quê.
- **App: ar-condicionado e km de estrada em cada viagem** (banco do app na versão 10). As viagens antigas são completadas pelas amostras gravadas na primeira vez que o Resumo abre.

### Corrigido
- **Custo do tanque que fecha com outro combustível.** Quando o tanque cheio seguinte era de outro combustível (gasolina → etanol, comum → aditivada), os litros que repõem o que foi queimado entravam pelo preço do combustível novo, e o custo por km da gasolina saía baixo demais (no app e no painel). Agora valem pelo preço do combustível que estava no tanque.

## [0.9.135] - 2026-12-19

### Corrigido
- **Firmware 3.2 da escuta CAN: descanso indevido com o motor ligado.** Um quadro que chegava no instante exato da conferência fazia o tempo sem rede parecer enorme, e o ESP32 descansava no meio da viagem (cerca de 9 s sem leitura até voltar). A mesma conta no prazo da senha do Bluetooth também foi corrigida.
- **Painel: saúde do ESP32 e do app e correções do percurso.** O painel recusava os dois envios do app (`/api/v1/device-status` e `/api/v1/track-corrections`), que não estavam na lista de rotas do aparelho; nada disso aparecia na página do veículo.
- **App, pré-diagnóstico: tensão em repouso e da partida.** Quando o ESP32 acorda no meio da partida ou com o motor já ligado, a leitura não é mais tomada como repouso, e a menor tensão de uma partida incompleta não vale como a da partida. Uma bateria fraca continua aparecendo: a linha da partida completa confirma o repouso baixo.
- **App, pré-diagnóstico: desvio do sensor MAP.** A medida com o motor parado espera 3 segundos depois de desligar e não conta durante a partida, porque o coletor ainda tem vácuo; antes, viagens saíam marcadas com até −30 kPa de desvio.
- **CI: verificação de segurança dentro do tempo.** A busca de segredos pula o `graph.json` do Graphify, gerado dos próprios arquivos do projeto, que a levava a mais de 15 minutos, e as imagens do painel são verificadas num job próprio, em paralelo.

## [0.9.134] - 2026-12-18

### Adicionado
- **Importação de DBC.** Uma página nova do painel, *Importar DBC* (`/projeto/perfis/dbc`, aberta a todos, com o atalho na galeria de perfis), lê um arquivo DBC no navegador, sem enviar nada ao servidor: mostra as mensagens e os sinais, deixa escolher os que interessam e entrega o perfil pronto (ou só o bloco `can_listen`) para colar no app em *Ajustes → Veículo → Importar perfil JSON*. Sem perfil escolhido, os sinais entram num perfil novo feito do genérico. O mesmo conversor roda na linha de comando (`server/web/scripts/dbc-para-perfil.mjs`, com `--lista`, `--quadros`, `--sinais`, `--kbps` e `--perfil`/`--saida`, conferindo o resultado com o validador). Os sinais chegam como prováveis; ficam de fora os de ponto flutuante, os que saem dos 8 bytes e os de multiplex estendido. Exemplo fictício em `docs/exemplos/carro-exemplo.dbc`.
- **Perfil: sinal da rede CAN por bits, como no DBC.** Além da forma por bytes com fórmula (`start`, `length`, `formula`), o sinal pode vir com `start_bit`, `bit_length`, `byte_order` (`intel` ou `motorola`), `signed`, `factor` e `offset`, e com `multiplex` nos quadros multiplexados. O app decodifica as duas formas, e o DBC exportado pelo app leva a forma por bits sem perder nada. Conferido contra o cantools: 10.710 valores de sinais em 890 quadros aleatórios de DBCs abertos, sem diferença.

### Alterado
- **Perfil:** `bitrate_kbps` aceita fração (33.3, 83.3, 95.2), como a velocidade automática do firmware 3.1.

## [0.9.133] - 2026-12-16

### Adicionado
- **Firmware 3.1 da escuta CAN: velocidade automática da rede.** O ESP32 acha sozinho a velocidade da rede do carro (33,3, 50, 83,3, 95,2, 100, 125, 250 ou 500 kbps), sempre em listen-only (sem ACK, sem quadro de erro, sem transmitir): começa pela última que deu certo e, se a rede tiver atividade só com erros, passa para a próxima até receber quadros válidos. A escolhida fica na memória do ESP32 para o próximo início; rede parada não muda nada. Linhas novas: `# velocidade procurando` e `# listen-only 50 kbps auto` (ou `fixa`); na `# saude`, `kbps=` e `vel=`. Um comando novo, `VELOCIDADE AUTO` ou `VELOCIDADE <kbps>` (só com a senha aceita), fixa uma velocidade; ele muda só como o ESP32 escuta, e nada sai para a rede.
- **App: velocidade da rede da escuta.** Em *Ajustes → Conexões → Escuta CAN*, o quadro "Velocidade da rede" mostra a velocidade e como ela foi escolhida (achada sozinha, fixa ou procurando) e avisa quando ela não bate com a do perfil do carro; durante uma captura, com a senha aceita, dá para fixar uma velocidade ou voltar à automática. O cartão do ESP32 e a página do veículo no painel mostram o mesmo texto ("50 kbps (automática)").

## [0.9.132] - 2026-12-16

### Adicionado
- **App: vínculo com o Android (CompanionDeviceManager).** Em *Ajustes → Conexões → Vínculo com o Android*, o adaptador OBD, a escuta CAN ou a multimídia do carro (já pareados) são vinculados ao app numa janela do próprio Android. Com um vínculo, a captura começa sozinha em segundo plano quando o carro conecta, sem a notificação "Toque para iniciar" do Android 12 ou mais novo, e o app sai da economia de bateria. O pareamento e a conexão continuam como estão; dá para desvincular na mesma tela. O "Pronto para viajar" ganha o item (opcional) e passa a ir ao painel, na página do veículo, com os mesmos textos.
- **Painel: backup e restauração pela página Backup (Super Admin).** Um contêiner novo, `backup`, faz o backup diário do banco no horário escolhido, cifra com a chave pública do dono (age: nem o servidor abre os backups; o botão "Gerar chaves" mostra a chave privada uma única vez), guarda os diários, semanais e mensais, envia ao cofre (Backblaze B2 ou qualquer armazenamento S3), confere o envio e, no B2, a trava contra apagar (Object Lock em Compliance). Uma vez por mês, baixa do cofre o backup mais novo e confere a soma. Falhas e cofre sem a trava avisam os Super Admins por e-mail e, se configurado, um serviço de healthcheck externo. A restauração escolhe um backup da lista (do servidor ou do cofre) ou um arquivo enviado e pede a chave privada (ou a frase, nos backups antigos): guarda o estado atual, cria o banco do backup ao lado e só então troca, com botão Desfazer. Num servidor novo, basta subir o painel, entrar com o Super Admin inicial, configurar o cofre e restaurar. A configuração e a chave do cofre ficam no volume do contêiner, fora do banco; a chave de decriptação nunca é gravada.

### Removido
- **Servidor: `backup-banco.sh` e `testar-restauracao.sh`.** O backup e o teste mensal passam para o contêiner `backup`, configurado pelo painel; o `homologacao.sh copiar-producao` pede a chave privada para usar o backup mais recente.

### Alterado
- **Painel, página Backup: andamento do trabalho.** O cartão do backup, do teste do cofre ou da restauração mostra a lista das etapas (feitas, a atual e as que faltam, com o tempo de cada uma), o tempo total, quanto já foi copiado ou baixado (com a porcentagem, estimada pelo tamanho do último backup), um aviso quando nada muda há alguns minutos (pode estar travado) e o botão **Cancelar**, que encerra o trabalho em qualquer etapa menos a troca do banco. O cancelado aparece no histórico e na auditoria, sem e-mail de falha.
- **Painel: área Veículos.** `/projeto/veiculos` mostra um card por carro mapeado (carro, ano, central, rede, sinais confirmados e pendentes, bits não verificados, medidas certas e a data da última conferência) e cada carro tem a sua página em `/projeto/veiculos/<carro>`, com as abas Resumo, Perfil, Mapa da rede, Medidas, Ligação (pinos do conector OBD, velocidade, transceptor e a placa 3D) e Notas do carro (o README da pasta, com as imagens). Tudo sai da pasta do carro: ficha nova em `veiculo.json`, copiada com as notas e a ligação por `server/web/scripts/veiculos.mjs`, e o mapa por `tools/can-capture/mapa_conferencia.py`, agora para todas as pastas (o inventário é opcional). O Mapa de conferência virou as abas Mapa da rede e Medidas, e `/projeto/conferencia` leva para lá; o menu troca "Conferência" por "Veículos"; a galeria de perfis abre a página do carro. Modelos em `veiculos/_modelo/` (`veiculo.json` e `mapa-conferencia.json`).

### Corrigido

- Painel, backup: o teste mensal do cofre e a estimativa do andamento escolhiam o backup pelo nome, e um `.gpg` antigo do mesmo dia passava na frente do `.age` novo; agora vale o gravado por último.
- Painel, página Backup: depois de "Gerar chaves" ou "Conferir a trava", salvar a configuração pedia a senha e voltava para uma página inexistente (404), perdendo o que tinha sido preenchido. A página agora pede a senha antes de preencher (configuração, chaves e restauração ficam travadas até lá), e os endereços das ações levam de volta à página.
- Painel, backup: com o banco de verdade, o backup parava em "copiando o banco" e não saía mais (a conferência das tabelas lê só o começo do dump e fechava o cano cheio, deixando o dump parado). A conferência agora recebe só o começo, sem segurar o resto; pastas de trabalho de um backup interrompido são limpas quando o serviço sobe.


## [0.9.131] - 2026-12-15

### Adicionado
- **App e painel: vida do óleo pelo uso.** A troca de óleo do motor passa a vencer também pelo jeito que o carro é usado: cada viagem vira "km de uso", somando a marcha lenta (1 hora parado ≈ 53 km) e pesando o tempo de motor frio e de rotação alta, até o dobro dos km rodados (o "uso severo" dos manuais). A aba Manutenção do app e a do painel mostram a vida do óleo em %, os km de uso contra os km rodados e o fator (Uso normal, moderado ou severo). Vale o que vencer primeiro: o km, a data, a próxima troca anotada ou a vida pelo uso.
- **App e painel: óleo colocado em cada troca.** Ao registrar a troca de óleo, o app pergunta a viscosidade (lista da SAE, de 0W-8 a 25W-60 e os de grau único), a base (mineral, semissintético ou sintético) e a classificação API (SG a SP). O intervalo vale o menor entre o do manual e o da base do óleo (referência do mercado: mineral 5.000 km ou 6 meses, semissintético 10.000 km ou 12 meses, sintético 15.000 km ou 12 meses), e o app e o painel avisam quando o óleo colocado é diferente do pedido pelo manual. O perfil do Uno já traz o óleo do manual (5W-30 API SL).

## [0.9.130] - 2026-12-15

### Adicionado
- **App e painel: aviso de impacto.** Uma pancada de 2,5 g ou mais (pelo LSM6DS3) com o carro a 20 km/h ou mais, seguida de parada em até 10 segundos, vira o evento Impacto: aparece no Resumo do app, no mapa e na legenda da viagem no painel, e manda um e-mail em "Avisos do carro por e-mail" com a força e a velocidade, sem a localização. Porta ou porta-malas batendo com o carro parado e buracos com o carro seguindo não contam. O impacto não entra na nota de direção nem no estilo aprendido.
- **Painel: avisos por local e horário.** Em Meus Dados, o dono da conta cadastra até 5 áreas (centro e raio de 200 m a 50 km) e uma faixa de horário (hora de Brasília, pode passar da meia-noite). Quando um veículo da conta sai de uma área, ou anda dentro da faixa, chega um e-mail, uma vez por viagem e sem a localização. Valem só as viagens depois de salvar; as áreas e o horário entram na exportação dos dados.

### Alterado
- **Painel: e-mails com formatação.** Todos os e-mails (avisos do carro e de segurança, confirmação e troca de e-mail, redefinição de senha) saem com um modelo próprio: logo e nome do projeto no topo, cartão com o assunto em destaque, links como botão (com o endereço logo abaixo, para copiar), endereço de origem em destaque e o rodapé automático em cinza. Acompanha o tema escuro do leitor de e-mail e se ajusta ao celular; a versão em texto continua indo junto.

## [0.9.129] - 2026-12-15

### Adicionado
- **App e painel: mudança pequena e constante no pré-diagnóstico (CUSUM).** Na bateria em repouso, na queda e no tempo da partida, na carga do alternador, no vácuo e no nível da marcha lenta, os desvios pequenos, mas sempre para o mesmo lado, vão se somando viagem a viagem. Passou do limite, a checagem fica em Atenção e diz o normal deste carro e onde as últimas viagens estão ("Mudando aos poucos"), mesmo sem nenhuma viagem fora da margem. A regra é a mesma no app e no painel (`health-rules.json`, conferida por teste); a mudança de estação, em meses, não soma.
- **Painel: monitores de prontidão.** A aba Falhas e a ficha para a oficina mostram os autodiagnósticos da central (0101) da leitura mais recente, com os mesmos nomes e a mesma etiqueta do app ("Todos completos" ou "N em teste").

## [0.9.128] - 2026-12-14

### Adicionado
- **App: adaptadores OBD BLE.** Além dos adaptadores ELM327 de Bluetooth clássico, o app passa a usar os de Bluetooth de baixo consumo (BLE), os vendidos como "para iOS". Eles não aparecem entre os pareados: em Ajustes → Conexões, com a chave ligada, toque em Procurar adaptador BLE, escolha-o na lista e salve. O app reconhece os serviços seriais mais comuns (FFF0, FFE0, vLinker, Microchip e Nordic UART) e, se não achar nenhum, usa o primeiro par de características que notifica e aceita escrita. A captura, o console e a identificação do adaptador funcionam igual, com a mesma trava de só consultar o carro; a gravação de diagnóstico registra o transporte e o serviço usados.
- **App: a atualização do firmware do ESP32 vai para a gravação de diagnóstico.** Cada tentativa vira uma gravação própria (`firmware-ota`), mesmo com a gravação da captura desligada: as fases da tela, as conexões, o pacote, cada linha do ESP32, o pedido enviado e o resultado. A senha do Bluetooth nunca é gravada, só o aviso de que foi enviada.

### Alterado
- **Painel: menu lateral rola inteiro.** Numa tela baixa, o menu todo rola junto, separado nos grupos Monitoramento, Administração, Projeto e Conta; só o Sair fica fixo e sempre visível embaixo. Antes, só os primeiros grupos rolavam, numa faixa curta.

## [0.9.127] - 2026-12-13

### Adicionado
- **Firmware 3.0: LEDs da atualização pelo app.** Enquanto recebe e grava a versão nova, o LED tricolor alterna azul e verde, meio segundo cada. Se a atualização falhar, o vermelho fica aceso por 5 segundos e os LEDs voltam ao estado normal, com a versão anterior; o mesmo vermelho acende ao ligar, uma vez, se a versão nova não subir e o ESP32 voltar sozinho para a anterior. Com a 2.9 no ESP32, a 3.0 vai pelo app.
- **App: pergunta antes de gravar de novo a mesma versão.** Se o ESP32 já estiver com o firmware que o app traz, o app pergunta "Gravar de novo mesmo assim?" antes de enviar. Quando o app ainda não conhece a versão do ESP32, ele conecta, confere e faz a mesma pergunta sem enviar nada.

## [0.9.126] - 2026-12-13

### Corrigido
- **Firmware 2.9: atualização pelo app sem perder bytes.** A biblioteca de Bluetooth do ESP32 guardava o que chega numa fila de 512 bytes e descartava o que não cabia, e a atualização pelo app parava no meio mesmo com o envio em pedaços. A 2.9 recebe os bytes direto numa área própria de 8 KB, maior que um bloco inteiro; antes de começar, espera esvaziar a saída, e a resposta que o Bluetooth recusar é tentada de novo. A saúde do ESP32 conta os bytes que não couberam (`bt_rx_perdidos`). Para sair da 2.7 ou da 2.8, a 2.9 precisa ser gravada uma vez pelo cabo; da 2.9 em diante, as atualizações vão pelo app.

## [0.9.125] - 2026-12-13

### Corrigido
- **App: atualização do firmware pelo app parava no começo.** A biblioteca de Bluetooth do ESP32 guarda o que chega numa fila de 512 bytes e descarta o que não cabe, sem avisar; o app mandava cada bloco de 4 KB de uma vez, e na primeira atualização real (2.7 → 2.8) o ESP32 ficou esperando bytes perdidos no terceiro bloco ("O ESP32 parou de responder durante a gravação"). Agora cada bloco sai em pedaços de 256 bytes, com 10 ms entre eles: a atualização leva cerca de 1 minuto e funciona com o firmware que já está no ESP32.

## [0.9.124] - 2026-12-12

### Corrigido
- **Firmware 2.8: picos do BMP180.** Da 2.3 à 2.7, a temperatura às vezes era lida antes do fim da conversão e saía com 50 a 90 °C; compensada por ela, a pressão subia junto (980 a 1.080 hPa), e a altitude chegava a centenas de metros abaixo do nível do mar. O prazo da conversão agora conta do instante do pedido, e a leitura espera o próprio sensor avisar que terminou; medida fora da faixa do sensor não entra na média, e a saúde do ESP32 conta as descartadas (`bmp_descartes`). Com a 2.7 no carro, a 2.8 vai pelo app.
- **App: saltos impossíveis da pressão e da temperatura do ESP32 ficam de fora.** Uma leitura só vale se ficar perto da anterior (um degrau verdadeiro passa a valer depois de três leituras que concordam), o que protege a altitude e a carga do motor com qualquer firmware. A linha crua continua na gravação de diagnóstico.
- **Gravação de diagnóstico: eventos de direção com o tipo certo.** Frenagem, aceleração e curva bruscas saíam com o tipo do registro trocado pelo código do evento (1, 2 ou 3); agora o registro é `drive_event`, e o código vai em `kind`.

## [0.9.123] - 2026-12-12

### Adicionado
- **Firmware 2.7 e app: senha do Bluetooth da escuta CAN.** Logo que o celular conecta, o ESP32 pede a senha e não manda nada (rede CAN, sensores, saúde, atualização) até recebê-la; senha errada, ou nenhuma em 10 s, derruba a conexão, e 5 erradas seguidas fazem o ESP32 recusar por um tempo que dobra (de 1 minuto até 1 hora). O app manda a senha sozinho, só depois de o ESP32 pedir (nada vai ao ELM327). A de fábrica é 1234: o app avisa até ela ser trocada, em Ajustes, no cartão da escuta CAN ("Trocar a senha"), e tem o campo "Senha que o app usa" para outro celular ou depois de restaurar. A senha fica no ESP32 e no celular, fora do backup; esquecida, volta à de fábrica pelo cabo USB (`SENHA-PADRAO`). O pareamento do Android continua sem PIN.
- **Painel: senha do Bluetooth.** Na aba Saúde, "Adaptador (ESP32) e app" mostra se a senha ainda é a de fábrica (com o aviso para trocar no app) ou uma própria; a senha nunca sai do celular.

## [0.9.122] - 2026-12-12

### Adicionado
- **App: firmware do ESP32 atualizado pelo próprio app, por Bluetooth.** O APK traz o firmware mais novo da escuta CAN, assinado. Quando o ESP32 do veículo está numa versão mais antiga, o app pergunta uma vez por abertura, com o carro parado e sem captura: "Atualizar agora" ou "Depois" (volta a perguntar em 24 horas). O cartão da escuta CAN em Ajustes mostra a versão do ESP32 e a do app, e o botão "Atualizar o firmware" (segurar 3 segundos). A gravação leva de 1 a 2 minutos; o app só grava depois de ver na linha de saúde que o outro lado é o ESP32 com a atualização (nada vai ao ELM327).
- **Firmware 2.6: atualização segura.** Aceita só imagem assinada pela chave do projeto (ECDSA P-256, conferida junto com o SHA-256 antes de trocar). A versão nova só é aceita depois de 30 segundos rodando; se ela não subir, o ESP32 volta sozinho para a anterior e avisa na linha de saúde (`ota_voltou=1`). Partição "Minimal SPIFFS" (duas áreas de 1,9 MB); a primeira gravação da 2.6 é pelo cabo. Se um dia o firmware não couber em duas áreas, volta a ser só pelo cabo.
- **Painel: estado da atualização do ESP32.** Na aba Saúde, "Adaptador (ESP32) e app" ganha a linha "Atualização pelo app", com os mesmos textos do app (aceita, esperando se confirmar, voltou para a versão anterior ou só pelo cabo).
- **Release com o firmware assinado.** O CI compila o firmware, assina com o segredo `FIRMWARE_SIGNING_KEY`, põe o pacote dentro do APK e anexa o `.bin` e o `.json` ao release.

## [0.9.121] - 2026-12-12

### Adicionado
- **App: avisos falados ao dirigir.** Com a captura rodando, os avisos que viram notificação (temperatura, óleo, carga, reserva, falha nova…) também são falados em português, com as unidades por extenso e o código de falha soletrado. O crítico fala a mensagem inteira; o de atenção, só a primeira frase. A voz abaixa a música enquanto fala e sai pelo som do carro quando o celular está ligado a ele; o mesmo aviso fala no máximo uma vez por minuto. Em Ajustes → Painel e alertas → Ao dirigir: críticos e de atenção (padrão), só os críticos ou desligados, e "Ouvir um exemplo".
- **App: telas travadas com o carro andando.** A partir de 10 km/h (velocidade do carro ou, sem ela, a do GPS), só o Painel e os Detalhes ficam abertos; as outras abas dão lugar a um cartão com botões grandes, "Ir para o Painel" e "Sou passageiro" (libera até o fim da viagem). Voltam quando o carro fica 10 s parado. O roteiro de captura aberto não trava. Pode ser desligado em Ajustes → Painel e alertas → Ao dirigir.

## [0.9.120] - 2026-12-12

### Alterado
- **Perfil do Uno: aviso de reserva confirmado.** O sinal `can_fuel_reserve` (`0x380` byte 4 bit 1) passa de provável a confirmado: na reserva de 06/12/2026 acendeu no mesmo minuto que a luz da reserva e o "FUEL" do carro, com o tanque em 14 %. Mapa da rede CAN, mapa de conferência e galeria de perfis atualizados.
- **App e painel: pré-diagnóstico com a mesma regra.** As regras (repetição em 3 das últimas 5 viagens, normal do carro, mediana da mistura, grupos e limites) ficam num arquivo só, `health-rules.json`, usado pelos dois. O app manda ao painel, de vez em quando, o valor e a marca de cada checagem da viagem; o painel guarda isso para sempre e decide o estado de cada parte com a mesma conta e os textos do app. O normal do carro passa a acompanhar as viagens: é a mediana das viagens anteriores às 5 mais recentes, e não mais só as 5 primeiras. No painel, o achado novo "Desgaste lento" compara os últimos 30 dias com os de 60 a 180 dias atrás (bateria em repouso, partida, carga do alternador, vácuo e marcha lenta), e os achados diários passam a usar os limites do app e a temperatura crítica do perfil, para nunca contradizer o estado.
- **App: medidor de desempenho com a velocidade real.** Os tempos passam a usar a velocidade da rede CAN quando ela chega e o fator aprendido pelo GPS (antes, a correção de Mostradores, que agora só vale enquanto o fator do GPS não fica pronto).
- **Servidor: contêineres com nome fixo.** Cada serviço do Docker Compose ganha `container_name` (`<projeto>-<serviço>`, como `obd-telemetry-api`, sem o `-1`) e `hostname` com o mesmo nome; os serviços continuam se achando pelo nome curto (`db`, `api`...). O nome vem do projeto, então a homologação (`obd-homolog`) usa o mesmo arquivo sem colidir.

### Adicionado
- **App e painel: ano de fabricação e ano do modelo do veículo.** O cadastro de cada veículo no app ganha os dois anos, como no documento do carro (ex.: 2012/2013). Vão ao painel, que mostra "Ano 2012/2013" na página do veículo, e à IA no lugar do ano do perfil. A placa continua só no celular. O perfil do Uno passa a dizer fabricação 2012, modelo 2013.
- **App e painel: eventos de direção e nota de direção econômica.** O app marca frenagens, acelerações e curvas bruscas pelo sensor de movimento (ESP32 ou celular), com o limite aprendido no jeito de dirigir de cada carro e por faixa de velocidade, sem contar a rampa. Cada viagem ganha uma nota de 0 a 100 com os motivos: acelerações fortes (RPA, como no ensaio RDE), tempo parado com o motor ligado, rotação alta, eventos bruscos e consumo contra a mediana das viagens recentes. A nota e os motivos aparecem no Resumo da viagem no app e na página da viagem no painel, que mostra também os eventos no mapa, com legenda e lista, e um seletor para colorir o percurso por velocidade, consumo, rotação ou temperatura do motor.
- **App e painel: medidor de desempenho mais completo.** Passa a medir 60 a 100 km/h e a frenagem de 100 a 0 km/h (tempo e distância), além das faixas que já existiam, com o sensor de movimento acertando a saída e a parada; só vale corrida limpa (sem falha de leitura, sem troca de fonte e em lugar quase plano). O melhor e o último de cada faixa ficam por veículo, no backup, e vão ao painel: na página da viagem e no quadro "Desempenho" da página do veículo.
- **Formato oficial dos perfis de carro.** O JSON Schema `docs/perfil.schema.json` (draft 2020-12) descreve cada campo do perfil, com tipos, faixas e valores aceitos, a rede CAN e os sinais, e recusa comandos fora dos modos de consulta (o modo 04 inclusive), como o app. Os perfis declaram o `$schema`; o teste do painel confere todos os perfis do repositório a cada mudança (`server/web/scripts/validar-perfis.mjs`, também para conferir um arquivo antes de mandar), e um teste do app garante que o schema acompanha o modelo do perfil.
- **Painel: galeria de perfis.** Página pública Perfis de carro: carro, ano, central, protocolo, PIDs, sinais da rede CAN (confirmados e prováveis), luzes e o download do JSON e do schema. Formulário "Contribuir com um perfil" no GitHub, com o aviso para não colar VIN, placa nem localização.
- **Exportação em formatos abertos.** Cada viagem também sai em VBO (Racelogic VBOX, para vídeos com telemetria no RaceRender, Telemetry Overlay, Dashware e Circuit Tools) e em KML (Google Earth, com o percurso e os marcadores de início e fim), no app (Histórico) e no painel (página da viagem), com os mesmos botões "Exportar (.vbo)" e "Exportar (.kml)". Em Ajustes → Gravação de diagnóstico, "Exportar rede CAN (.log)" tira os quadros CAN de uma gravação no formato do candump (SavvyCAN, can-utils), e "Exportar sinais da rede CAN (.dbc)" gera um DBC com os sinais do perfil (bit inicial, tamanho, ordem dos bytes, fator, deslocamento, unidade e, no comentário, a fórmula e se o sinal está confirmado ou é provável). Só leitura: nada é enviado ao carro.
- **Painel: baixar meus dados.** Em Meus Dados, um arquivo `.json.gz` com tudo o que o painel guarda da pessoa (cadastro, veículos, leituras, viagens, abastecimentos, manutenção, saúde do carro, estado do adaptador, avisos enviados, sessões e acessos), sem senha, 2FA, códigos de recuperação nem chaves. Até 3 vezes por dia, registrado nos acessos, e nunca no modo suporte.
- **App e painel: zona de privacidade.** Até 3 lugares (centro e raio de 100 a 2000 m) em que o percurso não aparece. No painel (Meus Dados, ou "Usar o início desta viagem" na página da viagem) vale para o mapa, os eventos de direção, a posição ao vivo, as exportações e para quem vê os veículos. No app (Ajustes, junto da telemetria remota) vale para o que vai ao painel e para os arquivos exportados e compartilhados. A viagem parece começar e terminar na borda; distância, combustível e o histórico do app não mudam.
- **Painel: viagens guardadas para sempre.** As leituras continuam sendo apagadas depois de 90 dias, mas cada viagem fica com um resumo (início, fim, km, litros, velocidade e temperatura máximas, códigos de falha) e o percurso simplificado (até 300 pontos, sem perder as paradas). A lista de viagens do veículo passa a ter páginas e mostra todas; as antigas levam a etiqueta "Resumo" e abrem com o mapa e a comparação, sem a simulação e a exportação, que precisam das leituras completas.
- **Painel: avisos do carro por e-mail.** O painel avisa o dono do veículo de falha nova lida da injeção, motor acima da temperatura crítica numa viagem, bateria fraca com o carro parado, manutenção vencida e celular sem mandar nada há 7 dias. Cada aviso sai uma vez por acontecimento (a mesma falha só volta depois de 30 dias; bateria fraca, no máximo a cada 3 dias), nunca leva a localização e pode ser desligado tipo a tipo em Meus Dados → "Avisos do carro por e-mail". Ao entrar no ar, o que já existia só é marcado, sem avisos antigos.

## [0.9.119] - 2026-12-10

### Corrigido
- **Painel: "Resumo por mês" com todos os km.** O km de cada mês vinha só das 50 viagens mais recentes; agora vem do resumo diário, que guarda todos os dias, e as viagens dos dias ainda não resumidos completam. Nos meses que a lista de viagens não cobre inteiros, a contagem de viagens fica com travessão em vez de um número menor que o real.
- **Painel: banco reiniciando não derruba mais a API, o worker e o envio de e-mails.** A conexão parada que cai é descartada e registrada no log; a próxima consulta abre outra.
- **Painel: percurso nas ruas mais fiel.** O raio mandado ao OSRM passa a ser a própria precisão do GPS (5 a 25 m): o OSRM trata o valor como desvio-padrão e procura até 3 vezes ele, e o dobro da precisão levava a busca a até 120 m e puxava o percurso para a rua paralela.

### Adicionado
- **Firmware 2.5: última falha do adaptador.** Depois de um travamento, o ESP32 manda no início a linha `# falha` com a tarefa, o PC, o backtrace e o build que gerou o registro (core dump na flash), e repete nas 3 conexões seguintes do app; a linha `# inicio` ganha a identidade do build (`elf`, `idf`, `core`). O README do firmware explica como decodificar os endereços com o addr2line.
- **App e painel: "Adaptador (ESP32) e app".** O app guarda o estado do ESP32 (firmware, build, motivo do último início, tempo ligado, reinícios anormais, quadros perdidos e sensores), a última falha do adaptador e os motivos com que o Android fechou o app (Android 11 ou mais novo: erro do app, falta de memória, economia de bateria do fabricante...). Mostra tudo na aba Sensores e manda ao painel (aba Saúde), quando muda ou a cada 15 min.
- **CI: firmware compilado a cada mudança.** O workflow `firmware.yml` compila os dois sketches com o core 3.0.7 e a partição Huge APP (perfil `sketch.yaml`), sem avisos, e roda o cppcheck.
- **Release: atestado de origem do APK e SBOM.** O APK sai com o atestado SLSA (`gh attestation verify universal-obd-dashboard-vX.Y.Z.apk --repo AlanMartines/Universal-OBD-Dashboard`) e com a lista de componentes CycloneDX (`.cdx.json`), também atestada. O release roda sem o cache do Gradle.
- **Servidor: aviso de fora da máquina.** O backup e o monitor podem avisar um serviço externo de verificação (Healthchecks.io ou parecido) no começo e no fim de cada execução, com o código de saída: se o servidor inteiro cair, o aviso chega mesmo assim. Opcional, pela URL no arquivo de configuração (`server/README.md`).
- **Dependências: 7 dias de espera.** O Dependabot espera 7 dias (14 para versão maior) antes de propor uma atualização, e o npm não instala versão publicada há menos de 7 dias, contra pacotes maliciosos.

## [0.9.118] - 2026-12-08

### Alterado
- **App e painel: consumo oficial com a gasolina de hoje.** O Inmetro mede o consumo com a gasolina de referência E22; a de hoje (E32) tem menos energia por litro. A referência da gasolina passa a ser corrigida pela energia por litro (poder calorífico inferior da ANP, fatores de conversão 2025) para o teor de etanol configurado: com E32, 3,3 % a menos. A comparação de cada tanque com o Inmetro fica justa, e o texto diz a correção usada. O etanol hidratado não muda (é o mesmo do ensaio).

### Adicionado
- **Placa: proteção do D34.** R7 (10 kΩ) em série entre o divisor da bateria e o D34 e D2 (1N4007) do D34 para o 3V3, na placa ilhada, nas duas versões (TJA1050 e SN65HVD230), nas PCBs de fábrica e no modelo 3D. Num pico com o TVS grampeando, o pino não passa mais da tensão do ESP32 por muito tempo. O README da placa traz o passo a passo para a placa já soldada. ERC e DRC zerados nas três PCBs.
- **Placa da escuta CAN em 3D no GitHub Pages.** O visualizador do painel (`/projeto/placa`) também como site estático, com as cinco variantes (ilhada TJA1050 e SN65HVD230, PCB de fábrica das duas e a ilhada no KiCad). O script `server/web/scripts/pages-placa.mjs` monta o site com os mesmos arquivos do painel e as bibliotecas do `node_modules` (sem CDN), e o workflow `pages.yml` publica a cada mudança. Link no topo do README.

## [0.9.117] - 2026-12-07

### Adicionado
- **Firmware 2.4 do ESP32: partida.** Linha nova `# partida menor= pico= duracao= recupera= antes=`, medida pela bateria a 100 Hz: a menor tensão, o pico da queda, quanto tempo o motor girou e quanto o alternador levou para carregar (−1 quando não pegou). Os limites são relativos à tensão de antes (queda de 1,5 V). A linha se repete a cada 10 s, para o app que conectar depois da partida.
- **Firmware 2.4: contadores do controlador CAN.** A linha `# saude` ganha `rx_fila` (quadros descartados pelo driver), `rx_estouro` (estouros da FIFO) e `rx_rec` (erros de recepção). As correções das erratas do ESP32 já vêm ligadas no driver; o firmware só mostra os contadores.
- **App: partida e bateria.** Duração da partida, tentativas até pegar, recuperação do alternador e a carga da bateria em repouso (%, pela tabela de tensão de repouso), no painel do app e no painel web.
- **App: pré-diagnóstico.** Duração da partida (atenção acima de 3 s, grave acima de 8 s, ou 1 s acima do normal do carro), tensão na partida comparada também com o normal do carro, e o nível da marcha lenta contra o do manual (perfil `idle_rpm`; 800 ± 50 rpm no Uno).
- **App: reaprendizado depois de abastecer.** Depois de um abastecimento de pelo menos 3 % do tanque, a injeção reaprende a mistura em 3,8 km ou 1,2 L (manual da injeção). O app mostra o progresso, espera esse fim para checar a mistura (antes, 10 minutos) e não aprende a eficiência volumétrica nesse trecho.
- **App: teor de etanol da gasolina.** Ajuste em Abastecimentos (0 a 40 %; E32 desde 01/08/2026). A gasolina do perfil é recalculada pela diferença do modelo de mistura; no teor do perfil, nada muda. Vai no backup.
- **App e painel: consumo oficial.** O consumo do Inmetro (PBE, cidade e estrada; combinado de 55 % e 45 %) aparece em Abastecimentos, e cada tanque mostra a diferença contra ele, no app e no painel.

## [0.9.116] - 2026-12-06

### Alterado
- **App: velocidade da rede CAN nas contas.** Com a escuta CAN, o fator da velocidade, o percurso sem GPS, a inclinação, a distância sem GPS e o sensor de movimento usam a velocidade do painel (1/16 km/h, dez vezes por segundo) em vez da do OBD (inteira, truncada: 0,48 km/h abaixo). Cada fonte aprende o próprio fator, e a velocidade do carro é comparada com a do GPS no instante do fix. O sensor de movimento recebe a velocidade já com o fator.
- **App: GPS a cada 1 s, no instante em que foi medido.** O fix e as leituras do celular levam o instante da medida, não o da chegada (o fix chegava 0,3 a 0,8 s atrasado). A precisão do rumo e da velocidade do Android entram na bússola e no fator da velocidade.
- **App: percurso sem GPS.** A conta anda desde o último GPS bom (antes só depois de 5 s), a bússola que discorda do giro fica de fora, e a volta do GPS espera dois fixes coerentes. O fechamento acha o desvio do giroscópio e o fator da distância que levam o ponto estimado ao do GPS e refaz o trecho com eles; a correção sobe ao painel.
- **App: sensor de movimento.** A frente é aprendida também nas curvas (o carro não anda de lado), a escala do acelerômetro sai da norma parado, cada parada pesa no máximo 20 s no "cima", o desvio do giroscópio segue a temperatura do chip (firmware 2.3), um módulo girado com o carro parado leva a orientação junto, e blocos da frente que discordam do aprendido refazem a frente (módulo mexido andando). A calibração mostra aprendendo, pronta ou recalibrando.
- **App: bússola.** Modelo linear que fica pronto com uma ida e volta, rumo do GPS pesado pela precisão e alinhado no tempo, leituras perturbadas ignoradas sem GPS, ajuste conferido com o campo esperado do modelo do Android, e a calibração anterior continua valendo até a nova ficar pronta.
- **App: consumo.** O consumo que a injeção manda pela rede CAN passa a ser a fonte; o cálculo pelo MAP dá a resolução dentro do degrau de 0,66 L/h e fica de reserva, com a eficiência volumétrica aprendida por rotação e pressão contra a injeção. O corte é o da injeção. A calibração pelos tanques cheios junta todos os intervalos, pesando os litros, com a incerteza. A gasolina do perfil passa a E32 (AFR 12,73, 756 g/L), com a eficiência volumétrica 0,984 compensando: o consumo calculado não muda.
- **App: altitude e inclinação.** O GPS acerta a altitude pela média dos primeiros fixes e depois devagar, pesado pela precisão vertical. A conferência da inclinação usa a reta de 400 m da altitude só pela pressão.
- **App: calibrações por veículo.** A orientação do sensor de movimento e a bússola são guardadas por veículo (a antiga, sem veículo, ainda é lida).
- **Firmware 2.3 do ESP32.** LSM6DS3 a 208 Hz lido pelo FIFO, com a média de todas as amostras do bloco (a vibração do motor não dobra mais para dentro da média), giro com 3 casas, linha nova `# imu2` com a temperatura do chip e o menor, o maior e o desvio padrão por eixo; pressão a cada 250 ms, enviada a cada 1 s com 0,01 hPa; bússola a 50 Hz de verdade, sem leituras estouradas; bateria pela mediana de 7 conversões. O app atual ignora a linha nova, mas grave o firmware depois de instalar o app novo.

### Adicionado
- **App e painel: fontes e calibrações à vista.** Fonte da velocidade, fonte do consumo, tabela de eficiência, calibração do sensor, temperatura do sensor, aspereza da rua e fator aprendido da bateria, com os mesmos nomes no app e no painel.
- **Painel: correção do percurso estimado.** Rota `POST /api/v1/track-corrections`: os pontos estimados sem GPS são acertados também no painel quando o GPS volta, sem andar duas vezes. O encaixe nas ruas não descarta mais os pontos estimados pela precisão.

## [0.9.115] - 2026-12-05

### Corrigido
- **App: data de hoje no registro da manutenção.** Ao marcar uma troca feita hoje de manhã, o app recusava a data com "A data não pode ser no futuro", porque o dia escolhido era gravado como meio-dia. Agora a data de hoje vale o instante do registro. A data em que o serviço foi feito continua só hoje ou antes; a da próxima troca pode ser futura. As mensagens dizem qual das duas datas está errada.

## [0.9.114] - 2026-12-05

### Alterado
- **App e painel: luzes de aviso apagadas em cinza.** As luzes do painel (injeção, óleo, bateria, temperatura, faróis, A/C e as outras) ficam sempre à vista quando apagadas, num cinza discreto, em todos os temas; antes sumiam ou ficavam quase da cor do fundo. No tema HUD, as luzes ficam um pouco menores e afastadas dos números da escala; com a tela em pé, vão para uma linha logo abaixo da aba de cima.
- **App e painel: luz do óleo no painel e luzes da carga na bateria.** O painel ganha a luz do óleo, vermelha quando acesa e piscando com o sensor do óleo desligado, como no painel do carro (escuta CAN). A luz da bateria acende também pelas luzes da carga A e B que o painel do carro manda, além da tensão baixa. Sem a escuta CAN, a luz do óleo some.

## [0.9.113] - 2026-12-05

### Alterado
- **App e painel: luzes do óleo e da carga separadas no Uno (escuta CAN).** O teste do conector do sensor do óleo, na troca de óleo, mostrou que a luz do óleo vem da injeção (0x281 b1 bit 7) e que, com o sensor desligado, ela pisca (bit 6); as luzes A e B não mudam, e passam a se chamar Luz da carga A e Luz da carga B. O perfil ganha a Luz do óleo e a Luz do óleo piscando, sensor desligado, que aparecem também no painel ao vivo.
- **App: alertas separados.** O alerta único "luz do óleo ou da carga acesa com o motor ligado" virou três: luz do óleo com o motor ligado (crítico: pare e desligue o motor), sensor do óleo desligado (luz piscando) e luz da carga com o motor ligado (alternador sem carregar).
- **App: roteiro das luzes de aviso.** O passo do sensor do óleo solto diz agora que a luz do óleo pisca ou apaga, conforme o carro, e que a da carga fica acesa.

## [0.9.112] - 2026-12-04

### Adicionado
- **Painel: Mapa de conferência** (`/projeto/conferencia`, público). Na aba Rede CAN, cada ID mostra uma grade com os 8 bits de cada byte, marcados como confirmado, pendente de validação, não verificado (muda nas gravações e ainda não se sabe o que é) ou constante, com letra e cor; embaixo, a tabela dos sinais com fórmula, exemplo, data, prova e o nome usado no app. Também lista as ações que não mudam nada na rede e o que falta testar. Na aba Medidas, cada medida do app aparece como certo, ajuste fino, corrigir ou em andamento, com o resultado e o próximo passo. A mesma informação sai em markdown, no `mapa-can.md` da pasta do carro. O mapa foi cruzado com fontes da web (Ducato X250, Punto 188, fóruns da Fiat), sempre conferidas nas gravações deste carro: o 0x2A0 b3 é um contador de distância (~10 m por passo), o 0x281 b1 bit 7 é a partida concluída e o 0x700/0x701 é o gerenciamento da rede; as fontes aparecem no fim da aba.
- **Ferramenta: inventário da rede CAN** (`tools/can-capture/inventario.py`). Lê as gravações de diagnóstico do app (inclusive os .zip exportados) e conta, por ID, byte e bit, o que muda e em quantas gravações. Só guarda contagens, nunca valores. Descarta linhas emendadas no caminho, que viravam um quadro falso. O `mapa_conferencia.py` junta o inventário com o mapa conhecido e gera o markdown e a página; o CI confere se os dois estão em dia.

### Corrigido
- **App: rotação do painel (escuta CAN) no Uno.** O perfil lia a rotação nos bytes 5 e 6 do 0x281 ((b6 × 256 + b5) ÷ 8); o b5 é outro sinal, que zera no corte de combustível. Agora lê só o byte 6 × 32, com +16 para o centro do degrau, e 0 com o motor desligado. Conferido contra o ELM327 em 9 mil leituras com rotação estável: o erro médio cai de 12,0 para 9,8 rpm, e some a oscilação de até 32 rpm que o b5 causava.

## [0.9.111] - 2026-12-04

### Alterado
- **App: Ajustes em sete seções, cada uma na sua tela.** A tela de Ajustes, que juntava 19 cartões numa rolagem só, virou um menu: Veículo, Conexões, Painel e alertas, Calibração, Diagnóstico, Dados e backup e Sobre, cada uma com uma linha de resumo (veículo em uso, adaptador, tema e alarmes, gravação de diagnóstico ligada ou não, versão). O Pronto para viajar continua no alto. Os campos e o backup não mudam: os cartões só mudaram de lugar. No tablet e no celular deitado, cada seção fica em duas colunas alinhadas.
- **App: botão Voltar do Android.** Fecha primeiro o que estiver aberto (janela, menu Mais, Sobre, Assistente IA, roteiro, seção dos Ajustes); sem nada aberto, sai do app como antes.
- **Caminhos dos ajustes nos textos do app, do painel e da documentação** passam a citar a seção (por exemplo, Ajustes → Conexões → Telemetria remota).

### Corrigido
- **Painel: "Ajustar às ruas" não dá mais volta na quadra com o carro parado.** Parado ou manobrando (na garagem, no estacionamento), o GPS oscila alguns metros e o encaixe nas ruas desenhava a volta inteira no quarteirão para "voltar" esses metros. Agora um trecho pelas ruas muito mais longo do que o carro poderia ter andado (pela distância e pela velocidade) fica em linha reta, como sem o ajuste. Nas viagens de 01 a 04/12, isso corrige de 1 a 3 trechos por viagem.
- **Painel: "Ajustar às ruas" só encaixa o que está na rua.** Posição a mais de 12 m da rua (garagem, dentro do lote, estacionamento, rua de condomínio que não está no mapa) fica com o desenho do GPS, como sem o ajuste, e o traço segue emendado no trecho da rua, sem vão entre um e outro.

## [0.9.110] - 2026-12-04

### Alterado
- **App: leitura mais rápida do Bluetooth da escuta CAN.** O app lê o ESP32 em blocos de 4 KB (antes 256 bytes) e separa a leitura do processamento: uma tarefa só esvazia o Bluetooth e outra decifra e grava. Assim o celular não segura o envio do ESP32 enquanto processa (os "engasgos").
- **Firmware da escuta CAN 2.2: menos pacotes e maiores.** O ESP32 espera até 40 ms para juntar as linhas em blocos de até 990 bytes (três pacotes cheios), em vez de mandar quase cada linha num pacote. Atraso a mais: até 40 ms. Gravar pelo cabo USB.

### Adicionado
- **Saúde do Bluetooth da escuta CAN, no app e no painel.** O card do ESP32 mostra as linhas por segundo e a maior pausa medidas pelo celular, os engasgos por segundo e a espera máxima medidos pelo ESP32 (firmware 2.2), os bytes não enviados e as linhas descartadas no app. No painel, o grupo "Escuta CAN (ESP32)" das leituras ao vivo e do histórico.
- **Firmware 2.2: linha `# saude` com a espera do Bluetooth:** `bt_espera_max`, `bt_espera_total`, `bt_envios`, `bt_bytes` e `bt_falhas` (bytes perdidos com a fila cheia por 1 s), dos últimos 10 s.

## [0.9.109] - 2026-12-03

### Alterado
- **App: o resumo do fim da viagem fecha sozinho em 15 s,** com a contagem e a barra de tempo, como o aviso da escuta CAN. Tocar no resumo para a contagem, para ler com calma; aí ele fecha pelo botão. Os números do resumo também passam a usar a fonte de telemetria.

## [0.9.108] - 2026-12-03

### Alterado
- **Fonte de telemetria em todo valor numérico.** Além dos destaques, agora os números das tabelas do painel (litros, valores, R$/L, hodômetro, km/l), os das listas do app (abastecimentos, consumo medido, viagens, uso, histórico da manutenção, leituras) e a linha Uso do Resumo usam a mesma fonte quadrada, com algarismos de largura fixa. Também entram o computador de bordo e os indicadores da página de uma viagem no painel, os números do Admin e a contagem de cada versão nas Notas. Só o número muda: palavras, datas, horários, códigos de falha e textos corridos continuam na fonte do texto.

## [0.9.107] - 2026-12-03

### Alterado
- **Números no mesmo estilo em todo o app e o painel.** Os valores em destaque usam a mesma fonte quadrada dos cards da Visão geral (Chakra Petch), com algarismos de largura fixa, e a unidade (km, km/l, L/h) fica ao lado, menor, na fonte do texto. No painel: Resumo (Tanque atual e Gasolina × etanol), Abastecimentos (Consumo real, Custo por km, Gasto no mês), Manutenção (Vencidos, Perto de vencer, Itens, Gasto registrado) e o card de cada veículo em Dispositivos. No app: computador de bordo, Resumo, Abastecer, Painel e sensores.

### Corrigido
- **App: o card Tanque atual do Resumo** começava um pouco abaixo do Gasolina × etanol em tablet e celular deitado; agora os dois começam e terminam na mesma linha.

## [0.9.106] - 2026-12-03

### Adicionado
- **Painel: passkeys.** Em Meus Dados, um card Passkeys cadastra o celular ou o computador para entrar com a digital, o rosto ou o PIN do aparelho, sem digitar a senha nem o código. Elas também confirmam a senha nas ações sensíveis. A passkey só funciona no endereço do painel, então uma página falsa não consegue usá-la, e o servidor guarda só a parte pública dela. Cadastrar pede a senha confirmada há pouco; cadastrar ou remover uma passkey avisa por e-mail e fica na auditoria. O mecânico do link não usa passkey, e conta desativada não entra por ela. A senha e a verificação em duas etapas continuam valendo para entrar de outro aparelho.

### Alterado
- **Cards alinhados no app e no painel.** Onde a tela tem duas colunas, os cards lado a lado terminam na mesma linha, sem vão embaixo do menor. No Resumo, os cards ficam em pares (Tanque atual com Gasolina × etanol, Uso com Consumo de cada tanque), com a nota final no pé do card. No app, em tablet e celular deitado, isso vale para o Resumo, o Painel, a Manutenção e as Falhas. No celular em pé, nada muda.
- **Painel: os números do topo do Resumo** (7 dias, No mês, Por dia) passam a ser cards com fundo, no mesmo estilo numérico da Visão geral.

### Corrigido
- **Painel: tabela Uso do Resumo no celular.** O resumo de cada período aparecia cortado (só km, viagens e tempo); agora mostra tudo, quebrando a linha.

## [0.9.105] - 2026-12-03

### Adicionado
- **Documentos do carro com vencimento.** Em Manutenção, uma seção Documentos guarda o licenciamento (CRLV), o IPVA, o seguro e a CNH (ou outro qualquer) com a data de vencimento e, se quiser, de quantos em quantos meses renova. O app avisa 30 dias antes e no vencimento, pela mesma faixa e notificação da manutenção ("Documento perto de vencer"). O botão Renovado anota a data, o custo e o novo vencimento, já sugerido. Vai no backup e ao painel, numa tabela própria na aba Manutenção; o mecânico (conta da oficina ou link) não vê os documentos, e eles não entram na ficha da oficina.
- **Painel: aviso quando um código de recuperação é usado.** Ao entrar, confirmar a senha, trocar o aplicativo autenticador ou desligar a verificação com um código de recuperação, a pessoa recebe um e-mail dizendo onde ele foi usado e quantos restam, e a auditoria registra "Código de recuperação usado". Quem entra com um deles cai em Meus Dados, com o caminho para gerar códigos novos. Se alguém roubou os códigos, é por aqui que a pessoa percebe.

### Alterado
- **Painel: código da verificação em duas etapas em 6 caixas,** um número por caixa. Digitar avança, apagar volta e colar (ou o preenchimento automático do celular) espalha os 6 números. Onde também vale o código de recuperação (entrar, confirmar ação, trocar ou desativar a verificação), um link troca para o campo comum. Sem JavaScript, o campo continua como antes.

## [0.9.104] - 2026-12-03

### Segurança
- Painel: sem `HTTP_BIND` no `.env`, a porta fica só para a própria máquina (127.0.0.1), não mais em todas as interfaces; imagem do PostgreSQL presa por digest, com o Dependabot acompanhando; análise do CodeQL no CI (Kotlin, JavaScript e workflows).
- Achados do CodeQL: o serviço de mapas usa pastas temporárias com nome imprevisível; as gravações de diagnóstico conferem que o arquivo está mesmo na pasta delas; o console do app não quebra com um número de linha fora da faixa.

## [0.9.103] - 2026-12-03

### Segurança
- O app recusa qualquer comando fora dos modos de consulta (01, 02, 03, 07, 09 e 0A): um perfil com o modo 04 (apagar falhas) ou um serviço de escrita não carrega, a inicialização do perfil só aceita comandos AT e o envio ao adaptador confere a mesma lista antes de cada comando.
- Política de segurança em docs/SECURITY.md: como reportar uma falha em particular e como o app, o painel e o servidor se protegem.

### Alterado
- Botões de zerar e calibrar só agem depois de segurados por 3 segundos: uma faixa cinza enche o botão e, ao completar, a ação acontece (o celular vibra). Um toque rápido só mostra a dica. Vale para Zerar nível e Calibrar frente (Dinâmica; "Cancelar" continua com um toque), Zerar do parcial A, Zerar tempos, ajuste fino, calibração da bateria, esquecer ou reaprender sensores e as correções de consumo. Esses botões deixam de abrir a janela de confirmação; os que apagam histórico sem volta continuam pedindo confirmação.
- Tema claro: verde um pouco mais escuro (#0F7A40 no lugar de #128A49), no app e no painel, para o texto branco nos botões e os links passarem do contraste mínimo (WCAG AA). Segue o manual de identidade visual (docs/BRAND_GUIDELINES.md).

## [0.9.102] - 2026-12-03

### Alterado
- Resumo: o consumo de cada tanque mostra a unidade ("13,0 km/l") ao lado de cada barra no app e nos números do gráfico no painel.

## [0.9.101] - 2026-12-03

### Segurança
- **Publicação das versões mais conferida** (ideias do processo de releases de outro projeto). Antes de publicar, o workflow agora recusa: tag fora do `master`; `versionCode` que não seja maior que o de todas as versões já publicadas; APK assinado com outro certificado que não o da chave de distribuição (a impressão digital fica no `release.yml`); APK com `debuggable=true`. Também roda a análise (lint) junto com os testes, guarda a chave no runner só com permissão 600 e publica o `.sha256` junto do APK. O job usa o environment `android-release`, para os secrets ficarem liberados só às tags `v*`. README → Releases explica a configuração, a guarda da chave e como conferir o APK.

## [0.9.100] - 2026-12-03

### Corrigido
- **Computador de bordo: "Desde o abastecimento" contava menos km do que o carro rodou** (achado em 03/12: 79 km contra 163 km pelo hodômetro). A conta somava o resumo das viagens; com as viagens guardadas zeradas no Histórico (ou viagens apagadas uma a uma), as de antes sumiam e a média, a autonomia e o painel web passavam a contar só dali para a frente. Agora, com o hodômetro do painel do carro (escuta CAN) e o anotado no abastecimento, os km saem da diferença entre os dois e os litros do consumo minuto a minuto (o mesmo da calibração), que não dependem do resumo das viagens. Sem os dois hodômetros, segue a soma das viagens. O Parcial A continua pelas viagens.

## [0.9.99] - 2026-12-03

### Adicionado
- **Tela Resumo, no app e no painel web**. Junta num lugar só o que estava espalhado entre Abastecer, o computador de bordo e os Relatórios, com os mesmos nomes nos dois:
  - **Tanque atual:** km rodados desde o último abastecimento (pelo hodômetro), litros estimados, km/l até agora, gasto até agora, quantos km o tanque inteiro daria nessa média e quanto ele rende em relação ao outro combustível.
  - **Gasolina × etanol:** km/l e R$/km de cada um nos tanques fechados, quanto o etanol rende em relação à gasolina neste carro, até que preço ele compensa e qual saiu mais barato por km com os últimos preços pagos. Sem tanque fechado de um deles, o tanque atual entra como estimativa (a partir de 50 km). Dois campos para digitar os preços do posto e saber na hora qual compensa.
  - **Uso:** km, viagens, tempo dirigindo, litros estimados e gasto nos últimos 7 dias, no mês e no total, e a média de km por dia.
  - **Consumo de cada tanque:** km/l de cada tanque cheio, em verde a gasolina e em amarelo o etanol.
  No app fica em Mais → Resumo (e num link na aba Abastecer); no painel, na aba Resumo do veículo.

## [0.9.98] - 2026-12-02

### Alterado
- **Luz da injeção confirmada (Uno).** Na partida, a luz amarela da injeção apaga primeiro no painel do carro, depois a da bateria e a do óleo. Na rede, o `0x281` byte 2 bit 4 apaga uns 0,4 s depois de o motor pegar e de 0,7 a 1,2 s antes das luzes do óleo e da carga, em todas as partidas gravadas. O nome passa de "Luz da injeção, provável" para "Luz da injeção", no app e no painel web. As luzes do óleo e da carga continuam como A e B: na rede elas apagam juntas, e a diferença que se vê é do próprio painel do carro.

## [0.9.97] - 2026-12-01

### Adicionado
- **Roteiro de captura: separar a luz do óleo da luz da carga**. No grupo "Luzes de aviso do painel", entre a chave ligada e a partida, dois passos opcionais com o motor parado: "Sensor do óleo solto: só a luz da carga acesa" (o mecânico solta o conector do interruptor de pressão do óleo, perto do filtro) e "Sensor do óleo ligado de novo: as duas acesas". No Uno, as duas luzes mudam juntas na rede (0x380 b2 bit 3 e 0x3C0 b0 bit 6); com esses passos dá para saber qual é qual. Bom para fazer na troca de óleo. Nunca dar a partida com o conector solto.

## [0.9.96] - 2026-12-01

### Adicionado
- **Luzes do óleo e da carga pela escuta CAN (Uno).** Achadas na gravação de 01/12 com o grupo "Luzes de aviso do painel" do Roteiro de captura e conferidas em 18 partidas: `0x380` byte 2 bit 3 e `0x3C0` byte 0 bit 6. Ficam acesas com a chave ligada, apagam logo depois da partida e voltam uns 3 s depois de o motor parar. Como as duas mudam juntas, ainda não se sabe qual é qual; por isso os nomes são "Luz de aviso A" e "Luz de aviso B". Com o motor girando, se uma delas acender por 5 s, sai o alerta crítico "Luz do óleo ou da carga acesa com o motor ligado". Também entrou a provável luz da injeção (`0x281` byte 2 bit 4). O painel web mostra as três (acesa ou apagada) em Motor.

## [0.9.95] - 2026-12-01

### Adicionado
- **Roteiro de captura: grupo "Luzes de aviso do painel"**, logo depois da ignição: chave ligada com o motor parado por 30 s (as luzes do óleo, da bateria e da injeção acesas) e depois a partida (elas apagam), para achar na rede os bits delas. Vale para qualquer carro.
- **Placa: proteção contra picos (D1, TVS P6KE18A)**. Fica entre o 12 V com fusível e o GND, em pé entre o RT8272 e o transceptor (catodo em J06, anodo em J05; 12 V pelo fio isolado F5, por baixo). Com o carro ligado ele não conduz; num pico, segura a tensão abaixo dos 26 V máximos do RT8272 e, num pico grande, queima o fusível. Entrou junto na placa ilhada (desenhos, esquema, modelo 3D e README), no modelo da KiCad e nas PCBs de fábrica TJA1050 e SN65HVD230 (ERC e DRC zerados).

### Corrigido
- **Painel: a linha do percurso sumia depois de uma atualização** (achado em 01/12). Os scripts e as bibliotecas ficavam até 7 dias no cache do navegador, sem a versão no endereço, e depois de um deploy ele misturava arquivos velhos e novos até recarregar sem cache. Agora o navegador confere cada um a cada página (sem mudança, só uma resposta curta "igual") e pega a versão nova na hora. As imagens e o mapa de ruas continuam no cache.
- **Placa, versão SN65HVD230:** o gerador parava desde 30/11 (o roteiro de medição na bancada usava os pinos do TJA1050), e os desenhos, o 3D e a PCB dessa versão não eram refeitos. Agora o roteiro só existe na versão TJA1050.
- **Firmware da escuta CAN 2.1** (`firmware/esp32-can-listen`). A linha `# saude` ganhou o motivo de o ESP32 ter ligado (energia, descanso, queda de tensão, cão de guarda, travamento), quantos reinícios anormais houve desde que a placa recebeu energia, e as conexões, quedas e engasgos do Bluetooth. Assim uma queda de tensão na partida ou um intervalo sem dados aparecem nas gravações. As outras linhas não mudam, e o app lê tudo igual.

### Alterado
- **Dependências do app:** Android Gradle Plugin 9.5.3, Robolectric 4.18.1 e Gradle 9.9.3 (Dependabot). Do servidor: rate-limit 11.3.0, nodemailer 10.6.1, chart.js 4.6.2, maplibre-gl 6.20.0 e minimatch 11.0.10.

## [0.9.94] - 2026-12-01

### Melhorado
- **Tela Dinâmica: números mais calmos**. Força G (frente e lado), inclinação, rolagem, giro e a rampa da rua seguiam cada leitura do sensor (5 por segundo) e trocavam a casa decimal sem parar. Agora o texto mostra uma média de cerca de 1 s e só troca quando ela muda pelo menos 0,015 g, 0,15° ou 0,3 °/s (cerca de 5 vezes menos trocas; uma arrancada ou curva de verdade aparece em menos de 1 s). A bolinha da força G, o horizonte e a rosa dos ventos continuam seguindo o valor na hora. Vale também para os cartões Aceleração, Curva e Inclinação e para o painel web.

### Corrigido
- **Tela Dinâmica: as curvas aparecem desde a saída.** O giro só aparecia depois de o app medir o desvio do giroscópio numa parada quieta; numa viagem que começa sem parar (o ELM327 ainda conectando), as curvas demoravam. Na volta do almoço de 01/12, levaram 8 minutos, e até lá a aceleração também saiu cerca de 15 % menor. Agora o último desvio medido fica salvo com a calibração do sensor (vai no backup) e vale desde a saída; a primeira parada quieta o corrige.

## [0.9.93] - 2026-11-30

### Adicionado
- **Saúde do carro: "Zerar" em cada parte**. Ao lado do selo de cada parte (Arrefecimento, Elétrica, Admissão, Marcha lenta, Mistura, Escape, Sensores de temperatura, Embreagem), um botão do mesmo desenho zera só o histórico daquela parte; as outras continuam aprendidas. A Elétrica leva junto a conferência da bateria do ESP32 com a rede. O botão geral virou "Recomeçar tudo (depois de um conserto)".
- **Histórico: totais guardados por parte.** As viagens (hodômetro do app e computador de bordo), o consumo (entre tanques cheios) e a velocidade (sugestão da correção ECU × GPS) aparecem separados, com o que está guardado e um "Zerar" em cada um; o botão geral virou "Zerar tudo". Assim, trocar pneu zera só a velocidade, e um conserto que muda o consumo zera só o consumo.

### Corrigido
- **"Reaprender o fator da velocidade" recomeça também a sugestão da correção.** Antes, a sugestão do Histórico seguia usando as leituras de antes (até 20 mil), misturando o pneu antigo com o novo; agora conta só as leituras de depois do reaprender.

## [0.9.92] - 2026-11-30

### Alterado
- **Nomes dos botões padronizados**: exportar sempre como "Exportar … (.extensão)". Viagens: "Exportar tudo (.zip)" (era "Exportar todos"); cada viagem: "Exportar (.csv)" e "Exportar (.gpx)" (eram "CSV" e "GPX"); abastecimentos: "Exportar (.csv)"; gravações de diagnóstico e de escuta: "Exportar (.gz)"; importar: "Escolher arquivo (.csv)"; backup: "Gerar backup (.zip)" e "Restaurar backup (.zip)…". O veículo passou de "Excluir" para "Apagar veículo", como o resto do app. No painel web, o mesmo padrão: a viagem tem "Exportar (.csv)" e "Exportar (.gpx)" (eram "CSV" e "GPX") e "Excluir" virou "Apagar" (usuários, dispositivos, mapas e a própria conta), nos botões, nas confirmações e nos avisos.

## [0.9.91] - 2026-11-30

### Melhorado
- **Registrar abastecimento: litros, valor pago e preço por litro se completam.** Preenchendo dois, o terceiro é calculado, em qualquer combinação (antes, só valor ⇄ preço, e só com os litros já preenchidos; valor + preço não davam os litros). Os dois últimos campos digitados mandam.
- **Ajustes → Calibração dos sensores → Tensão da bateria:** a tela mostra o fator em uso (e se veio do multímetro ou foi digitado), aceita digitar o fator direto (de 0,80 a 1,50) e o antigo "Zerar" virou "Voltar para ×1,00", com o aviso de recalibrar ao trocar a placa, o divisor ou o ESP32. Motivo: com a placa nova, a leitura crua ficou certa e o fator 1,209 da placa antiga passou a aumentar a tensão (17,3 V na tela com 14,1 V na rede).

### Adicionado
- **Firmware da escuta CAN 2.0** (`firmware/esp32-can-listen`, 30/11/2026). As mesmas linhas da 1.7 (o app lê tudo igual), com o funcionamento refeito: uma tarefa para cada função (rede CAN com a prioridade mais alta, sensores em ritmo fixo, uma única tarefa de saída e o supervisor), buffer de saída de 16 KB com reserva para o estado e os sensores, saída em blocos, BMP180 sem esperar parado, cão de guarda, I2C com tempo-limite e destrave, sensor que some é procurado de novo e volta sozinho, a rede CAN é vigiada e reiniciada se parar, descanso que não acorda por ruído, CPU a 160 MHz e Bluetooth com menos potência. Linha nova `# saude` a cada 10 s, para as gravações. A 1.7 fica em `firmware/esp32-can-listen-1_7`, para voltar se precisar.
- **Roteiro de medição na bancada da placa ilhada** (`placa/medir-bancada.svg` e a seção "Medições na bancada" do README, 30/11/2026). Para quando a escuta não recebe quadros da CAN ou não entra em descanso: a placa montada, vista de cima, com 13 pontos numerados, o fio provisório do CANL ao TP2 que imita a rede em repouso, os valores esperados e os testes do dominante e do descanso, com uma fonte de 12 V no lugar do carro. Sai do `gerar_placa.py` junto com os outros desenhos (só na versão TJA1050).
- **Firmware de diagnóstico da placa (`firmware/diagnostico-placa`).** Gravado no lugar do `esp32-can-listen` só para achar defeitos de montagem: a cada segundo, pelo Monitor Serial (115200 baud), mostra a bateria pelo D34, o nível do RX no D21 (preso em 0 V, em repouso ou mexendo), os quadros e erros da rede CAN (listen-only a 50 kbps, nada é enviado), os endereços do I2C e a leitura do LSM6DS3, da bússola e do BMP180, com OK ou FALHA em cada um.

### Alterado
- **Caixa da placa 10 mm mais alta e sem os apoios dos sensores** (depois da primeira impressão, 29/11/2026). Agora mede 75 × 86,5 × 39,5 mm por fora (35,5 mm de altura por dentro); os batentes da tampa que seguram a placa e a tampa do fusível cresceram os mesmos 10 mm, e o suporte do LED tricolor subiu junto. Os apoios do LSM6DS3, do GY-273 e do BMP180 no fundo saíram: atrapalhavam, e o espaço livre é mais útil (os módulos vão com fita dupla-face onde couberem). O furo do cabo OBD continua no meio da altura (19,75 mm do fundo). STL, OpenSCAD, desenho com as cotas e o modelo 3D do painel atualizados.
- **Placa ilhada: J1 e J2 por baixo** (29/11/2026). Os dois fios isolados que passavam por cima, apertados embaixo do ESP32, viraram trilhas de fio estanhado: o RX sai do R1 (K22), corre pela linha 21 e desce pela coluna Q até Q08; o CANH desce pela última coluna, de 18 a 08. Do R4 (P18) até a última coluna, um fio isolado de uns 5 mm por baixo (F3), por cima da trilha da coluna Q. Conferido no KiCad (ERC e DRC zerados). Na versão SN65HVD230, o J2 vira o mesmo F3 + a trilha da coluna 18; o J1 (D21 → CRX) não tem caminho só de fio estanhado (o CRX fica cercado pelo 3V3, pelo CTX e pelo CANH) e vira o fio isolado F4, por baixo, entre as ilhas.

### Corrigido
- **Curto do 12 V no GND no desenho da placa ilhada.** O fio estanhado do GND do C1 ia pela linha 06 (G06 → I06) e cruzava o 12 V com fusível da coluna H no furo H06. Agora ele sobe pela coluna G e vira para o IN− do RT8272, que já é GND: G06 → G10 → H10. Vale para as duas versões (TJA1050 e SN65HVD230); desenhos, modelo 3D e README atualizados.

### Adicionado
- **Placa ilhada no KiCad (`placa-pcb/gerar_kicad_ilhada.py`).** O modelo fiel para soldar: uma ilha em cada furo da grade 18 × 24, só embaixo; cada peça no furo exato, com os modelos 3D da KiCad; as trilhas de fio estanhado e os fios encapados J1 a J3 e F1/F2 nas cores do desenho; a numeração impressa da placa comprada. O ERC, o DRC e a paridade com o esquemático ficam zerados: a conferência prova que as ligações formam o circuito (foi ela que achou o curto acima). Saem renders, as duas faces em tamanho real (SVG), STEP e GLB.
- **Painel, Placa 3D → "Ilhada no KiCad (fiel)"** (`/projeto/placa?placa=kicad`): o modelo exportado pelo projeto KiCad, com as cores (GLB gerado do VRML da KiCad pelo `vrml_glb.py`; 0,9 MB comprimido), vistas de cima, de baixo (lado da solda) e de lado, e os avisos de soldagem.

## [0.9.90] - 2026-11-28

### Melhorado
- **Apagar o histórico não mexe mais nas contas.** Antes de apagar o histórico inteiro, o app guarda o que as contas usam das viagens: o consumo minuto a minuto (o "app estimou" de cada intervalo entre tanques cheios e a calibração do consumo), o resumo de cada viagem (hodômetro do app, parciais do computador de bordo e os últimos ~50 km) e as últimas 20 mil leituras de velocidade ECU × GPS (sugestão da correção da velocidade). Pode limpar as viagens toda semana. Apagar uma viagem sozinha continua a descartar ela de todas as contas (é como se tira uma viagem com dado ruim).
- **Histórico → Zerar totais guardados**, com o texto de quando usar: este cadastro passou a ser de outro carro, conserto que muda o consumo, ou uma viagem com dado errado apagada junto com o histórico.

### Interno
- Banco na versão 7: tabelas `fuel_tally`, `trip_archive` e `speed_kept` (migração testada contra o esquema exportado e no SQLite do Robolectric). O backup leva as três (é o arquivo do banco).

## [0.9.89] - 2026-11-28

### Adicionado
- **Aviso de reserva do painel pela escuta CAN (Uno).** O símbolo de combustível piscando e o "FUEL" no display do carro vêm do `0x380` byte 4 bit 1 (`can_fuel_reserve`, achado na gravação de 28/11/2026). Com a escuta, a luz de combustível, o "reserva" do Tanque e a Autonomia em amarelo seguem o aviso do próprio carro, e sai o alerta "Reserva no painel do carro". Sem a escuta, vale a estimativa como antes. O painel web mostra o sinal (aceso ou apagado) em Combustível.

## [0.9.88] - 2026-11-28

### Corrigido
- **"R" que não saía depois da ré.** A ré só era esquecida quando o OBD (uma leitura por segundo) mostrava 0 km/h; numa parada curta entre a ré e a primeira, o "R" podia ficar até a próxima parada. Agora a ré também sai acima de 15 km/h e quando o app calcula a segunda marcha em diante (a relação da ré é parecida com a da primeira).
- **A frente afundava ao frear.** A velocidade do OBD chega atrasada e a frenagem parecia descida (uns 7° a 8°). Agora o próprio acelerômetro percebe a mudança rápida de força (arrancada, frenagem, curva) e, nesses segundos, o giroscópio segura a inclinação sozinho; sobra o mergulho real da frente, de 2° a 4°.

## [0.9.87] - 2026-11-27

### Corrigido
- **Inclinação falsa nas curvas (v0.9.86).** O giro entrava eixo por eixo e, com o carro inclinado (pista com caimento), parte da curva virava inclinação: 10° a 25° falsos em curvas fechadas, e a frente presa em 11° a 14° por até um minuto. Agora a vertical é girada em 3D pelo giroscópio, e uma curva em torno da vertical não mexe na inclinação.
- **Leituras do sensor de movimento perdidas.** O Bluetooth entrega os blocos de 200 ms em rajadas e o app aproveitava só o último de cada volta (13 % a 20 % perdidos). Agora cada bloco, do ESP32 ou do celular, entra numa fila e é processado.

## [0.9.86] - 2026-11-26

### Melhorado
- **Rosa dos ventos em tempo real.** O rumo gira na hora pelo giroscópio (LSM6DS3 do ESP32; sem ele, o do celular), sem esperar o GPS, que dá um rumo a cada 1 ou 2 s e já atrasado. O GPS e as bússolas só corrigem devagar o desvio do giroscópio, e o rumo do GPS é adiantado pelo giro desde a leitura dele.
- **Inclinação de frente e de lado em tempo real.** Filtro complementar: o giroscópio responde na hora e o acelerômetro corrige devagar (2,5 s; 8 s arrancando, freando ou em curva forte, quando a conta dele erra). Antes, só o acelerômetro, com 2,5 s de atraso, e a frente ficava torta por alguns segundos depois de uma frenagem.
- **Tela mais ágil.** Os dados chegam 5 vezes por segundo (antes 4), no ritmo do sensor do ESP32, e as animações dos marcadores ficaram mais curtas (0,2 s).

### Alterado
- **Painel, Placa em 3D → PCB de fábrica:** mostra a PCB desenhada no KiCad, com as trilhas, as ilhas, as vias de costura e as peças que mudam de furo. O botão segue a versão escolhida: TJA1050 (`veiculos/fiat-uno-vivace-2012/placa-pcb/`) ou SN65HVD230 (`placa-pcb/sn65/`, com o R4 na coluna 18, o CRX direto no D21 e o CTX preso no 3V3).

## [0.9.85] - 2026-11-24

### Adicionado
- **Manutenção: cadastrar item já vencido.** A data da próxima troca pode já ter passado (antes ela era descartada): o item entra vencido, aparece em vermelho e o app avisa ao salvar.
- **Aviso de manutenção dentro do app.** Ao abrir o app (no máximo a cada 12 h), uma faixa no alto mostra o item vencido ou perto de vencer, com "Ver na Manutenção" e o ✕; fecha sozinha em 10 s. Durante a captura, quando o km lido faz um item vencer, a faixa aparece de novo só para ele. A notificação diária do Android, ao começar a captura, continua.

## [0.9.84] - 2026-11-24

### Corrigido
- **Espaçamento nos Ajustes e em outras telas do app.** "Rever o roteiro de primeiro uso" colado na lista do Pronto para viajar; texto e botões das Permissões sem respiro; subtítulos dentro de um cartão (Ajuste fino, Tensão da bateria, Recomeçar o aprendizado, Dispositivos-gatilho) grudados no bloco de cima; botão "Escolher arquivo .csv" colado no campo de baixo. Os cartões que não tinham título ganharam um (Combustível; Bluetooth: adaptador e gatilhos; Perfis de veículo) e passam a aparecer no índice do topo dos Ajustes. A aba Sensores, sem sensores para mostrar, deixava a tela em branco: agora explica.

## [0.9.83] - 2026-11-24

### Corrigido
- **Roteiro de captura (mapeamento da rede do carro): espaçamento.** Dentro de cada passo, botões e campos ficavam colados uns nos outros. Agora há respiro entre o topo, o texto, os campos e os botões; os valores ao vivo e as leituras do fim do passo ficam num quadro, uma linha por valor; os botões de evento dividem a linha por igual; e as leituras da escuta CAN aparecem com nome legível ("Tensão (painel)") em vez do id interno.

## [0.9.82] - 2026-11-24

### Adicionado
- **Roteiro de captura: medição da bateria com o multímetro.** Novo grupo "Bateria (multímetro)" com 5 pontos: carro desligado, chave ligada, partida, marcha lenta e farol com ar. Em cada um, o app mostra ao vivo o ESP32 (com e sem o ajuste), a rede do carro, o OBD e a rotação; a pessoa digita o multímetro e toca em **Registrar ponto**, e tudo vai junto para o arquivo de diagnóstico. Na partida, o app guarda a menor tensão que o ESP32 viu. No fim, o resumo mostra o fator de cada ponto, sugere a mediana (sem a partida), avisa quando os pontos variam demais (fiação) e oferece **Aplicar como calibração**.

## [0.9.81] - 2026-11-24

### Adicionado
- **Calibrar a bateria do ESP32 no app, sem gravar firmware.** Em Ajustes → Calibração dos sensores → Tensão da bateria: mede-se a bateria com o multímetro, digita-se o valor e o app guarda o fator (multímetro ÷ leitura do ESP32), por veículo. Vale na hora para a tensão, o repouso, a queda na partida, a saúde do carro e o painel web; recusa fatores fora de ×0,8 a ×1,5 (aí é fiação, não calibração). Entra no backup. O `BAT_AJUSTE` do firmware fica em 1,0.

## [0.9.80] - 2026-11-24

### Alterado
- **Roteiro de primeiro uso:** o último passo passa a se chamar "Pronto para começar a captura" (antes "primeira viagem", que sugeria só viagem), e a abertura diz "fica pronto para começar".

### Adicionado
- **Página Mapas: tamanho aproximado de cada área, sem baixar o mapa.** Ao escolher Continente, País, Região ou Estado, o texto mostra o tamanho do mapa base (simulado pelo pmtiles, que só lê os índices) e, no encaixe, o download, o disco e a memória. Num estado, o encaixe usa a parte medida do estado nos dados da região (mostra a data da medição).
- **Tamanhos guardados por 30 dias** num arquivo da pasta dos mapas: a página responde na hora com o valor guardado; velho, mostra o antigo e atualiza em segundo plano; nunca consultado, calcula na hora (país ou continente: "Calculando…" e a página pergunta de novo) e guarda. Em segundo plano, com calma (uma área por minuto e só com o serviço livre), o Brasil, as regiões e os estados ficam sempre calculados.
- **Medição mensal dos estados** no próprio serviço de mapas (a parte de cada estado nos dados da sua região), sem esperar o mês se faltar algum estado.

## [0.9.79] - 2026-11-24

### Adicionado
- **Página Mapas: escolher o estado.** Depois de Continente, País e Região, o campo **Estado / UF** ("Todos" fica com a região inteira). No Brasil, que a Geofabrik divide só em regiões, o mapa base é recortado pelo contorno do estado e o encaixe baixa a região e recorta o estado antes de processar: bem menos memória no encaixe. Contornos simplificados do IBGE, guardados no projeto; o contêiner `mapas` ganha o `osmium` (compilado da fonte, versão presa).

### Alterado
- **Página Mapas: campos com rótulo**, um embaixo do outro: Tipo de mapa, Continente, País, Região e Estado / UF. "Brazil" aparece como "Brasil".

### Corrigido
- **Página do veículo:** o botão "Ver localização" ficava colado no cartão "Acesso da oficina"; agora há espaço entre os dois.

## [0.9.78] - 2026-11-23

### Adicionado
- **Roteiro de primeiro uso no app.** Ao instalar, um passo a passo curto: boas-vindas, escolher o veículo e o perfil, parear o ELM327 e liberar as permissões, e os opcionais (escuta CAN pelo ESP32 e painel web). Cada passo tem um botão que leva direto ao ajuste certo; dá para pular, voltar e rever depois em Ajustes → Pronto para viajar. Só aparece sozinho na primeira vez e se ainda não houver viagem gravada: quem atualiza o app não vê.

## [0.9.77] - 2026-11-23

### Adicionado
- **Modo noturno de verdade no app.** Em Ajustes → Aparência, dois ajustes novos para quando os mostradores estão no modo noite (no automático, das 18 h às 6 h):
  - **Brilho dos mostradores à noite:** Normal, 80 %, 60 % ou 40 %. Escurece os mostradores sem mudar as cores; a faixa de alerta continua no brilho normal, para não perder o destaque.
  - **Tela do celular à noite, com a aba Painel aberta:** brilho do sistema, 30 %, 15 % ou 5 %. Vale só para a janela do app; fora da aba Painel, de dia ou ao sair do app, volta o brilho do sistema.
  - Os dois entram no backup.

## [0.9.76] - 2026-11-23

### Alterado
- **Abas da página do veículo no celular.** Em vez de rolar de lado (com as últimas escondidas), ficam visíveis as abas que cabem e as outras vão para o botão **Mais**, como no app. Vale em qualquer largura (no computador, "Saúde" saía cortada). Se a aba aberta estiver no Mais, o botão mostra o nome dela; se uma aba escondida tiver aviso (falha ativa ou manutenção vencida), o Mais ganha um ponto vermelho. Os endereços com # e o voltar do navegador seguem iguais.

## [0.9.75] - 2026-11-23

### Adicionado
- **Ficha para a oficina.** Na página do veículo, o botão "Ficha para a oficina" abre uma folha só com o que interessa ao mecânico: códigos de falha com a descrição, saúde do carro, últimas leituras válidas, manutenção, últimas viagens e um quadro para anotações. "Imprimir ou salvar PDF" usa o próprio navegador; no papel saem só a folha e as cores claras, mesmo com o painel no tema escuro. Sem a localização, e vale também para o mecânico e para o link da oficina.

## [0.9.74] - 2026-11-23

### Adicionado
- **Página de cada viagem no painel.** Resumo (duração, distância, combustível, consumo, custo, velocidades e temperatura máxima), o percurso com o gráfico ligado ao mapa, as falhas lidas durante a viagem e o botão "Simular no painel", num endereço próprio. Abre pela lista de Viagens (data ou botão) e vale também para viagens antigas, fora das 50 últimas.
- **Exportar a viagem pelo painel:** CSV com a telemetria e GPX com o trajeto, no mesmo formato do app. O GPX e as posições no CSV só saem para quem pode ver a localização (nunca para o mecânico).

### Corrigido
- **Página Mapas: barra de andamento também no mapa base.** O recorte do mapa base mostrava a barra em texto do `pmtiles`, repetida linha a linha no registro; agora o percentual vai para a mesma barra do encaixe, e o texto da fase mostra o tamanho, a velocidade e quanto falta. O registro fica só com as outras mensagens.

## [0.9.73] - 2026-11-23

### Adicionado
- **Perfil Mecânico (oficina).** O dono da conta cria em Usuários, marca os veículos que ele pode ver e escolhe um prazo (ou nenhum). O mecânico só lê: painel ao vivo, falhas, saúde, histórico, viagens e manutenção, **sem a localização** e só dos veículos marcados. Vencido o prazo, o login e as sessões deixam de valer.
- **Link para a oficina, sem cadastro.** Na página do veículo, o dono gera um link de 1 a 30 dias, que aparece uma única vez, com botões para copiar e enviar pelo WhatsApp. Quem abre vê o veículo como o mecânico, sem senha e sem "Meus Dados"; cancelar o link derruba quem estiver com ele aberto. Tudo fica na auditoria.

## [0.9.72] - 2026-11-23

### Adicionado
- **Percurso: gráfico do trajeto ligado ao mapa.** Embaixo do mapa, a velocidade e a rotação ao longo das posições. Passar o mouse (ou tocar) no gráfico marca no mapa onde o carro estava naquele instante; no mapa, o ponto mais perto aparece no gráfico, com hora, velocidade, rotação e consumo. Segue também ao vivo.
- **Teste de tela no CI:** abre no Chrome do GitHub as páginas públicas, as do dono e as do Super Admin, o modelo 3D nas três variações e a tela do app em todos os temas, de dia e de noite, e falha com erro de JavaScript ou tela em branco. As capturas ficam no artefato `telas`.

### Corrigido
- **Gráficos do painel:** o rodapé do balão (como o consumo) ficava branco no fundo branco; agora segue a cor do texto.

## [0.9.71] - 2026-11-22

### Adicionado
- **Painel do veículo segue o tema do app.** O tema dos mostradores, o dia/noite e a cor da Cápsula escolhidos no app vão com a leitura ao vivo e ficam guardados no veículo; o painel web abre e troca junto, também na simulação de viagem. A opção **Seguir o app** (ligada por padrão) fica ao lado do estado; trocar o tema pelos botões do painel web desliga a opção só naquele navegador.
- **App com fundo de textura:** fibra de carbono no tema escuro e listras no claro, as mesmas do painel web.
- **Página Mapas no painel (Super Admin):** baixar, atualizar e excluir o mapa base e o encaixe do percurso nas ruas, de qualquer área do mundo (catálogo da Geofabrik: continentes, países, regiões e o planeta). Mostra o tamanho da área e, no encaixe, a estimativa de disco e de memória, com aviso nas áreas grandes; acompanha o trabalho ao vivo. Baixar e excluir pedem a senha confirmada há pouco e ficam na auditoria. O trabalho roda no novo contêiner `mapas`, já no ar, sem acesso ao Docker, sem root e com saída para a internet só para fontes públicas de uma lista fixa. O `osrm` fica sempre ligado e troca de mapa sozinho; sem mapa, fica parado. Na instalação: `chown -R 1000:1000 data/maps data/osrm` (README do servidor).

### Segurança
- **OSRM atualizado para a v26.4.0** (a v5.27.1 usava um Debian sem suporte) e **pmtiles compilado com as dependências corrigidas**; a imagem do `mapas`, usada também pelo `osrm`, entra na verificação do Trivy no CI.

### Alterado
- **Painel: fundo com textura de novo.** No tema claro volta a textura listrada de antes (`bg01.png`); no escuro, em teste, a textura escura do menu lateral (`bg02.png`), ambas em ladrilho, no lugar do degradê liso.

### Documentação
- **Encaixe do percurso nas ruas (OSRM) segue opcional e o README do servidor mostra o custo real:** com o mapa do Brasil, cerca de 9 GB de memória e 13 GB de disco, e como reduzir (recorte regional ou `--mmap`). É só desenho: sem ele, o painel mostra o traço do GPS e nada mais muda.

## [0.9.70] - 2026-11-22

### Corrigido
- **Tema Minimal: luzes de aviso no alto.** Farol, ar-condicionado, injeção, temperatura, bateria, reserva, eletroventilador e alerta ficavam no rodapé, depois da temperatura e da pressão; agora ficam centralizados logo abaixo do conta-giros, como no painel do carro (os outros temas já os mostravam no alto). A faixa de alerta desce um pouco para não cobrir os ícones.

## [0.9.69] - 2026-11-22

### Corrigido
- **Dinâmica, celular em pé:** a bola da Força G saía cortada embaixo do cartão; agora fica ao lado dos valores, do tamanho da altura que sobra. O rumo ("L 87°") voltou a ficar centralizado acima da bússola, que uma regra antiga do retrato deslocava para a direita.

### Documentação
- **Placa do Uno: numeração impressa na placa comprada.** A placa perfurada que chegou (5 × 7 cm, 18 × 24) tem letras de B a Q nas colunas e linhas de 24 a 01, invertidas em relação aos desenhos. Os desenhos de montagem passam a mostrar as duas numerações (a impressa em azul), e o README da placa ganhou a regra de conversão (linha do desenho = 25 − número impresso) e uma tabela com os pontos principais, como (16,24) = O01.

## [0.9.68] - 2026-11-22

### Alterado
- **Cor de destaque de volta ao verde** no app e no painel (botões principais, abas, links e gráficos), a pedido. O resto do visual da v0.9.67 continua: fontes, navegação, fundo, ícones e telas vazias. Os mostradores mantêm o azul próprio deles.

### Corrigido
- **Painel, placa 3D:** a página da versão principal (TJA1050) mostrava "o navegador precisa de WebGL" desde a v0.9.67. O modo PCB novo usava um nome que já existia no visor e entrava sem os dados da PCB. As três páginas (TJA1050, SN65HVD230 e PCB) voltaram a abrir.

## [0.9.67] - 2026-11-21

### Adicionado
- **Mostradores: luzes do painel pela escuta CAN e alerta ativo.** Quatro ícones novos, nos seis temas, no app e no painel web: farol ou lanterna acesos (verde, como no painel do carro), ar-condicionado ligado e desembaçador traseiro, todos lidos da rede CAN (somem sem a escuta), e um triângulo que acende com qualquer alerta ativo do app (amarelo para atenção, vermelho para crítico).
- **Placa 3D: botão Ilhada ou PCB de fábrica.** Na página /projeto/placa, a placa perfurada pode ser trocada pela PCB de duas faces: máscara verde, ilhas douradas, trilhas nas duas faces e plano de GND embaixo, sem fios estanhados nem jumpers, com R4 e TP3 nos lugares da PCB. Os dados vêm do `gerar_pcb.py`, exportados pelo `gerar_3d.py`.

### Alterado
- **Visual do app e do painel com a mesma cara.** A cor de destaque passa a ser o azul dos mostradores (antes, o verde do app e do painel); o verde fica para "deu certo". Títulos, rótulos e números usam as fontes dos mostradores (Barlow Semi Condensed e Chakra Petch); o texto corrido continua igual.
- **App: navegação embaixo, ao alcance do polegar.** Painel, Abastecer, Histórico e Ajustes com ícone, e "Mais" com Detalhes, Sensores, Manutenção e Falhas (antes, oito abas numa faixa que cortava nas pontas).
- **App: listas vazias explicam o que vai aparecer e como começar;** os cartões de Abastecimentos mostram o que falta em vez de "--"; marcas de estado desenhadas no lugar de emoji; botões de apagar só com contorno vermelho; índice de seções no topo dos Ajustes.
- **Mostradores:** na tela Viagem, custo e velocidade média no lugar de distância e tempo, que já aparecem fixos em todos os temas; no Minimal, os campos ocupam a altura toda.
- **Painel web:** fundo liso no tema claro (sai a textura listrada) e gráficos em azul e laranja, o par que se distingue também com daltonismo.

### Corrigido
- **Tema Cápsula:** a linha de baixo (Viagem, Tempo, Total) encostava na moldura e cortava letras.
- **Notas do projeto:** o tempo por pedido do ELM327 é cerca de 330 ms (310 a 350 ms nas gravações), não 200 ms.

### Documentação
- **Placa do Uno: exemplo de PCB de duas faces (versão 2, para fábrica).** Desenho das faces de cima e de baixo de uma placa com trilhas fixas, para encomendar numa fábrica como a JLCPCB ou a PCBWay depois de a placa ilhada ser validada no carro: mesmas peças, posições e tamanho (versão SN65HVD230, cabe na mesma caixa), plano de GND embaixo e trilhas largas na alimentação. O `gerar_pcb.py` lê as posições do `gerar_placa.py` (que também o chama), para as duas acompanharem o projeto, e para com erro se uma trilha ficar solta ou encostar em outra rede.

## [0.9.66] - 2026-11-21

### Alterado
- **Dinâmica: bússola mais legível.** Letras e números do anel ficam sempre de pé enquanto ele gira (antes acompanhavam a curva e ficavam de lado ou de cabeça para baixo). N, L, S e O maiores e em negrito, com o N e o triângulo do norte em vermelho; NE, SE, SO e NO menores; números a cada 30° maiores, sem o "°". O rumo ("L 86°") fica grande e centralizado acima da seta fixa. Vale no app e no painel web.

## [0.9.65] - 2026-11-21

### Corrigido
- **Perfil do Uno: alerta "Correção de mistura elevada" sem disparo falso.** A central do Uno tira de 20 a 40 % de combustível na marcha lenta enquanto o motor esquenta, e às vezes logo depois de ligar com o motor quente (vapor do cânister), e o alerta disparava nessas partidas. Agora só vale com o motor quente (70 °C ou mais) e com o desvio por 2 min seguidos. Nas viagens reais de 16 a 21/11 deixou de disparar nas 4 partidas em que aparecia, sem perder uma falha de verdade, que não some em 2 min com o motor quente.

## [0.9.64] - 2026-11-21

### Adicionado
- **Abastecimentos: pista do % de etanol no tanque.** A central do Uno não informa a mistura, mas a revela nos primeiros minutos depois de abastecer: até aprender o combustível novo, a correção de curto prazo salta (sobe com mais etanol que antes, desce com menos). Na primeira viagem até 3 h depois de um abastecimento, o app mede esse salto em rodagem leve com o motor quente, compara com o normal do carro antes do abastecimento e estima a % de etanol no tanque. A estimativa aparece em Abastecimentos e no painel (ao vivo, grupo Combustível); quando foge muito do que foi informado, um aviso oferece aplicar a % estimada. É uma pista, não uma medida: só avisa num desvio grande.

## [0.9.63] - 2026-11-21

### Adicionado
- **Abastecimentos: calibração do consumo por combustível.** A correção calibrada com os abastecimentos passa a ser separada entre gasolina e etanol (tanque com metade ou mais vindo da bomba de etanol), para um tanque de etanol não estragar a calibração da gasolina e vice-versa. Cada intervalo entre tanques cheios é classificado pela mistura do tanque, acompanhada a cada abastecimento. A correção da gasolina é a que já existia; a do etanol segue a da gasolina até ter três intervalos próprios. O consumo ao vivo usa a do combustível que está no tanque.

## [0.9.62] - 2026-11-21

### Adicionado
- **Saúde do carro: pré-diagnóstico, fase 2.** Quatro subsistemas novos no app e no painel:
  - **Mistura:** correção de curto prazo em marcha lenta e rodando, fora do corte de combustível e dos minutos depois de abastecer. Alta só na marcha lenta aponta ar falso; nas duas, combustível ou injeção. O estado vem da mediana das últimas 5 viagens (±15 %), porque sem a correção de longo prazo a de curto prazo varia muito de uma viagem para outra.
  - **Escape:** sonda depois do catalisador baixa (abaixo de 0,40 V) com o motor quente, 60 s depois do último corte de combustível.
  - **Sensores de temperatura:** ar admitido e água a até 10 °C um do outro logo depois de uma partida a frio.
  - **Embreagem:** rotação acima do que a marcha pede sob carga (patinação), comparada também com o normal do carro.

  Os limites foram conferidos com as viagens reais do Uno de 01 a 21/11. O perfil ganhou o papel `lambda_post_voltage` (sonda depois do catalisador).

## [0.9.61] - 2026-11-21

### Segurança
- **Painel: senhas vazadas recusadas.** No cadastro, na troca e na redefinição, a senha nova é conferida no Have I Been Pwned por k-anonimato (só 5 caracteres do hash saem do servidor). Se o serviço não responder, a senha passa.
- **Painel: papéis testados rota a rota.** Um teste garante que o Usuário (atendimento) é recusado em todas as rotas de gestão e o Admin nas rotas só do Super Admin.
- **App: componentes expostos validados.** O receptor do Bluetooth só aceita as duas ações do sistema, e o pedido de iniciar a captura só vale com um código aleatório desta instalação (o da notificação do próprio app). Um teste trava a lista de componentes expostos.
- **Build: checksum do Gradle.** O wrapper confere o SHA-256 oficial do Gradle 9.9.1 antes de usar o arquivo baixado.

### Segurança
- **Painel: confirmar a senha em ações críticas.** Criar, desativar e excluir usuário, abrir o cadastro, mudar a exigência de 2FA, entrar em modo suporte e gerar código de pareamento, revogar ou excluir dispositivo passam a exigir a senha (e o código do autenticador, quando a conta usa 2FA) confirmada nos últimos 10 minutos. O login conta como confirmação. Sem ela, o painel pede a senha e volta à página de origem. No modo suporte, quem confirma é o Super Admin.

### Adicionado
- **Servidor: monitor com aviso por e-mail.** `server/scripts/monitor-servidor.sh`, a cada 10 min, avisa os Super Admins quando o disco passa de 85 %, a memória disponível cai abaixo de 10 %, um contêiner do painel para ou fica com a saúde ruim, ou o último backup tem mais de 26 h. Repete no máximo a cada 6 h e avisa quando normaliza.
- **Servidor: logs fora da máquina.** O backup diário guarda os logs dos contêineres das últimas 24 h, cifrados, por 30 dias, e eles sobem junto para o armazenamento externo.

### Segurança
- **Painel: bloqueio por tentativas conta por rede.** Antes, 5 senhas erradas bloqueavam a conta inteira, e quem soubesse o usuário podia deixar o dono do lado de fora. Agora o bloqueio vale só para a rede de onde vieram os erros (/24 no IPv4, /48 no IPv6). Um ataque espalhado, com 20 erros somados, fecha a conta só para redes que ela nunca usou, e das redes conhecidas o dono continua entrando. Os dois casos mandam aviso por e-mail.

## [0.9.60] - 2026-11-20

### Segurança
- **Painel: auditoria protegida.** O papel da aplicação passa a só consultar e registrar no `audit_log`; apagar, alterar, esvaziar e derrubar a tabela são recusados, e a limpeza de 1 ano é feita pela função `audit_purge()`. Quem invadir a API não apaga os rastros. A proteção é aplicada uma vez, como dono do banco, por `server/scripts/proteger-auditoria.sh`.

### Adicionado
- **App: exportar tudo de uma vez.**
  - **Histórico → Exportar todos:** um .zip com o CSV de cada viagem do veículo e o GPX das que têm GPS. São os mesmos arquivos dos botões de cada viagem.
  - **Ajustes → Gravação de diagnóstico → Exportar tudo (.zip):** todas as gravações num arquivo só, inclusive a que está gravando.

### Alterado
- **App: botão "Apagar histórico"** no lugar de "Apagar todo o histórico deste veículo", que não cabia ao lado dos outros botões.

## [0.9.59] - 2026-11-20

### Adicionado
- **Painel: trocar o aplicativo autenticador.** Em Meus Dados, com a senha e um código do aplicativo atual ou de recuperação, a conta passa para um celular novo sem desligar a verificação em duas etapas (inclusive o Super Admin, para quem ela é obrigatória). O aplicativo antigo vale até o novo ser confirmado; os códigos de recuperação são trocados, as outras sessões caem, a troca fica na auditoria e chega um aviso por e-mail.

### Alterado
- **Dependências (Dependabot #55 a #58, #62 e #63):**
  - app: Android Gradle Plugin 9.5.2, Gradle 9.9.1, KSP 2.3.14, kotlinx-serialization 1.13 e Robolectric 4.18;
  - painel: fastify 5.12.8, argon2 0.45.2, nodemailer 10.6, Bootstrap 5.3.9, jQuery 4.1, MapLibre 6.19 e Three.js 0.187.

  Testadas juntas antes do merge: testes, lint e APK do app, testes do servidor e o visor 3D da placa.

## [0.9.58] - 2026-11-20

### Adicionado
- **Servidor: homologação.** `server/scripts/homologacao.sh` sobe um segundo painel no mesmo servidor (projeto `obd-homolog`, cópia separada do código, só em `127.0.0.1:28480` pelo túnel SSH, sem e-mail) e copia para ele o backup mais recente da produção, para testar migrações e atualizações antes de publicar.
- **Painel: alertas de segurança por e-mail.** A conta recebe um aviso quando é bloqueada por senhas erradas, quando alguém acerta a senha mas erra o código do autenticador, quando um administrador entra de uma rede nova, quando um aparelho é pareado e quando a verificação em duas etapas é desligada. O Usuário (atendimento) sem e-mail avisa o dono da conta.
- **Servidor: backup diário cifrado do banco.** `server/scripts/backup-banco.sh` guarda o dump do PostgreSQL, os papéis e o `.env`, cifrados com GPG (AES-256), confere cada arquivo antes de guardar, mantém 7 diários, 4 semanais e 6 mensais e espelha a pasta num armazenamento externo com rclone. `server/scripts/testar-restauracao.sh` restaura todo mês o backup mais recente num Postgres descartável e confere as tabelas, as migrações e os usuários. Instalação e restauração no README do servidor.

### Alterado
- **Caixa da placa (Uno): furo redondo de 5 mm para o cabo OBD** na parede direita, no meio da altura e na mesma direção do cabo, no lugar do rasgo fechado pela lingueta da tampa. STL, OpenSCAD, desenho com cotas e visor 3D do painel atualizados; o cabo passa pelo furo antes da solda.

### Segurança
- **App: tela protegida contra dados que viram código.** Nomes de dispositivo Bluetooth, perfis importados, backups restaurados, códigos de falha e respostas da IA entram na tela só como texto:
  - todo HTML com dados passa pela função `html` (um template marcado), que escapa cada valor;
  - a página tem uma política de segurança (CSP) que só aceita os scripts do próprio app, sem código embutido;
  - um teste quebra se alguém montar HTML com dado fora disso.
- **App: backup do Android desligado.** O banco (com o percurso pelo GPS) e as preferências (com o token do painel e a chave da IA) não vão mais para a nuvem nem para o celular novo pela transferência do sistema. Para trocar de celular, use Ajustes → Backup completo, que deixa as chaves de fora.
- **CI endurecido.** O fluxo tem só permissão de leitura, e o de release dá escrita apenas ao job que publica. As Actions são presas pelo hash do commit, e o checkout não guarda o token. Novos jobs:
  - **servidor:** testes da API e do web contra um PostgreSQL descartável;
  - **seguranca:** gitleaks no histórico inteiro e Trivy nas dependências, nos Dockerfiles e nas imagens do painel (altas e críticas com correção).
- **Dependabot também para o npm do painel e para a imagem base do Node.**
- **Imagens do painel sem o npm.** O npm embutido na imagem do Node trazia 6 falhas altas conhecidas (brace-expansion e undici), sem uso em execução: agora ele sai depois da instalação, e a base fica presa por digest. O reset de senha passa a ser `docker compose exec api node bin/user-reset-password.js --user NOME`.
- **Painel: verificação em duas etapas obrigatória para o Super Admin.** Sem 2FA ativo, depois da troca da senha inicial, o painel só abre Meus Dados até o aplicativo autenticador ser configurado; a desativação pela tela é recusada (perda do celular: código de recuperação ou `--disable-2fa` no servidor, que volta a pedir o 2FA). Em Configurações, um ajuste novo, desligado por padrão, estende a exigência a todos os donos de conta (Admin). As mudanças do ajuste ficam na auditoria.

## [0.9.57] - 2026-11-18

### Corrigido
- **Alerta "bateria fraca" com o motor desligado (Uno):** não dispara mais com a lanterna ou o farol acesos. Em 18/11, ao ligar a chave de manhã com as luzes acesas, a rede marcou 11,7 V e o alerta saiu; ao apagar, voltou a 12,1 V. O sinal da lanterna vem da escuta CAN (`can_lights`); sem o ESP32 o alerta vale como antes.
## [0.9.56] - 2026-11-16

### Corrigido
- **Saúde do carro: bateria do ESP32 conferida com a rede do carro.** Em 16/11 o divisor do ESP32 leu 1,6 a 1,9 V abaixo da rede com o motor ligado (mau contato na alimentação da placa, em investigação) e marcou 7,57 V numa partida em que a rede mostrava 12,2 V e repouso de 11,78 V com a rede em 12,48 V: o pré-diagnóstico acusaria bateria fraca sem motivo. Agora, a cada viagem, o app compara as duas leituras (uma por segundo, rede entre 11 e 15,5 V); se a diferença mediana passar de 0,5 V, ou se não houver tensão da rede para conferir, o repouso e a partida daquela viagem são descartados, e a Saúde do carro mostra em Elétrica o aviso para conferir a alimentação da placa (fusível, emendas e terra). Esse aviso é da instalação, não do carro: não muda o estado dos subsistemas.
## [0.9.55] - 2026-11-16

### Corrigido
- **Saúde do carro: limites revistos com as viagens de 15 e 16/11.** Sem isso, um carro saudável ganharia avisos:
  - **marcha lenta não era reconhecida:** a borboleta eletrônica do Uno fica em 4 a 5 % parada, e a regra pedia menos de 3 %; agora até 8 %;
  - **vácuo comparado com o normal do próprio carro:** o Uno sem A/C fica em 42 a 44% da pressão do ar, e o limite fixo era 42%. Agora o app aprende o normal nas 5 primeiras viagens ("Aprendendo") e só avisa se subir mais de 7 pontos, ou passar de 55%;
  - **oscilação da rotação dentro de cada parada:** juntar paradas diferentes inflava o número (29 a 79 rpm); dentro de cada uma o Uno fica em 2 a 10 rpm. Limite de 30 rpm;
  - **bateria em repouso a 12,0 V:** o ESP32 mede ao acordar, com a porta aberta (12,08 a 12,49 V nesses dias);
  - **queda na partida só com o firmware 1.7:** o 1.6 registrava uma leitura de 10 ms, o pico do motor de partida engatando (7,3 a 8,6 V numa bateria boa; a média do segundo ficou em 10,4 a 10,9 V).
- **Tempo de pausa ao retomar a viagem:** saía absurdo (cerca de 56 anos) no registro de diagnóstico quando a viagem anterior ainda não tinha amostra.

### Alterado
- **Firmware do ESP32 1.7:** o "menor" da linha `# bateria` passa a ser a menor média de 100 ms desde que o ESP32 ligou, a tensão sustentada da partida, como num teste de bateria. Gravar pelo cabo USB.

## [0.9.54] - 2026-11-16

### Corrigido
- **Bolinha da força G (Dinâmica, app e painel web):** passa a mostrar a força sentida pelo motorista, como no padrão dos carros: acelerando ela desce, freando sobe, curva à direita vai para a esquerda e curva à esquerda vai para a direita. Antes mostrava o sentido da aceleração do carro (tudo ao contrário). O limite agora é pelo raio do alvo (≈ 0,55 g): numa frenagem forte em curva ela não sai mais do círculo.

## [0.9.53] - 2026-11-15

### Corrigido
- **App fechando ao iniciar a captura em Android abaixo do 14:** a conversão da altitude do GPS (só existe a partir do Android 14) era carregada em qualquer versão, e o app caía na primeira posição do GPS. Vinha desde a v0.9.49; agora essa parte só é carregada no Android 14 ou mais novo.
- **Esquema do divisor da bateria:** o fio de baixo do R6 e do C1 agora termina num símbolo de terra, com "GND (pinos 4 e 5 do OBD)"; antes o GND aparecia solto, sem mostrar a ligação.

## [0.9.52] - 2026-11-15

### Adicionado
- **Saúde do carro (pré-diagnóstico, fase 1):** em Manutenção, um card por subsistema (central, arrefecimento, elétrica, admissão e marcha lenta), só com o que o app já lê. Cada checagem junta medidas no regime certo (aquecimento depois da partida a frio, temperatura na estrada, ventoinha, carga acima de 1.500 rpm, bateria em repouso e na partida pelo divisor, vácuo e oscilação da rotação em marcha lenta quente, desvio do MAP com o motor parado). Um sinal só vira aviso depois de 3 das últimas 5 viagens; superaquecimento e queda forte na partida valem na primeira vez. "Enviar resumo ao mecânico" manda o texto por qualquer app; "Recomeçar" zera depois de um conserto. Vai ao painel: aba Saúde ("Pré-diagnóstico do app") e o grupo "Saúde do carro (app)" ao vivo.
- **A/C, luzes e desembaçador pela escuta CAN (Uno Vivace):** bits já recebidos e mapeados (0x281 b2 bit 6, 0x380 b0 bit 3, 0x180 b2 bit 4) passam a ser lidos; o pré-diagnóstico usa para não confundir carga elétrica e A/C com defeito.
- **Notas do projeto com a linha do tempo:** todas as versões, com data e cada mudança, tiradas do CHANGELOG (`scripts/notas-linha-do-tempo.mjs`; o teste avisa se ficar desatualizada), a situação atual no carro e o pré-diagnóstico com cada regra.

### Alterado
- **Notas do projeto públicas:** saíram da Administração e foram para a área do projeto (`/projeto/notas`, aba "Notas"), como "O projeto" e "Sobre"; o endereço antigo redireciona.
- **Peças em três níveis:** essencial (ELM327), recomendado (ESP32 com a escuta CAN, LSM6DS3, BMP180, GY-273 e o divisor da bateria) e opcional (LED tricolor), no firmware, na placa, na lista de compras e nas Notas do projeto. Sem uma peça recomendada tudo continua funcionando, com menos informação ou menos precisão.
- **Fontes cruzadas mostra o que falta:** o card da aba Sensores lista as peças recomendadas ausentes e o que fica menos preciso sem cada uma (etiqueta "Menos preciso").

## [0.9.51] - 2026-11-15

### Adicionado
- **Notas do projeto no painel (só Super Admin):** Administração → Notas do projeto (`/admin/notas`) reúne como tudo funciona (fluxograma do carro ao painel), o que está pendente, o que está feito, a avaliação do pré-diagnóstico preventivo e as decisões do projeto. Admin e Usuário não veem o menu e recebem acesso negado.

### Alterado
- **Divisor da bateria com R6 de 20 kΩ:** o projeto passa a usar 100 kΩ + 20 kΩ (o par mais fácil de achar). 12 V viram 2,00 V no D34 e o limite de leitura sobe para 18,6 V. O firmware 1.6 já usa o fator novo; com 22 kΩ, basta trocar o `BAT_DIVISOR`.

## [0.9.50] - 2026-11-15

### Adicionado
- **Fontes cruzadas (Sensores → Fontes cruzadas):** o app cruza o carro, o ESP32 e o celular para perder menos dados:
  - **Percurso sem buracos:** sem GPS (túnel, garagem), a posição continua pela velocidade do carro e pelo rumo (bússola e giro). Quando o GPS volta, o trecho estimado é acertado de uma vez. Os pontos ficam marcados (`derived.positionEstimated`).
  - **Fator da velocidade pelo GPS:** em retas firmes acima de 30 km/h, o app compara a velocidade do carro com a do GPS e aprende o fator (pronto depois de 5 km; vale na distância sem GPS e no percurso estimado). Pega calibragem e troca de pneus. Ajustes → Calibração dos sensores mostra o valor e tem o botão para reaprender.
  - **Motor ligado por votação:** rotação, tensão (rede do carro, ELM327 ou ESP32) e vibração parado (limites tirados das gravações de 14/11: desligado 0,02 a 0,03 g, marcha lenta 0,04 a 0,09 g). Com a central sem responder e a rede CAN dormindo, a votação ainda evita encerrar a viagem com o motor ligado.
  - **Celular como reserva do ESP32:** acelerômetro, giroscópio e barômetro do celular aprendem em paralelo (calibração própria) e assumem o movimento, a inclinação, a força G e a altitude se o ESP32 cair. A tela Dinâmica avisa "Movimento pelo celular".
  - **Inclinação conferida pela altitude:** a cada 200 m, a subida medida na pressão é comparada com a inclinação do sensor; diferença média acima de 1,5° pede para refazer Zerar nível e Calibrar frente.
  - **Temperatura de fora estimada:** pela admissão, na partida a frio ou andando acima de 60 km/h por 3 min.
  - Tudo vai ao painel web, ao vivo e no histórico (grupo "Fontes cruzadas").
- **Tensão da bateria pelo ESP32 (firmware 1.6):** divisor na placa (R5 100 kΩ, R6 22 kΩ e C1 100 nF no D34, embaixo do RT8272), com desenho, esquema, modelo 3D e montagem. A linha `# bateria v= min= repouso= menor=` dá a tensão em repouso (antes da partida), a queda na partida e a carga do alternador, mesmo com a rede do carro dormindo; o app compara com a tensão da rede.

### Corrigido
- **Manutenção:** o card "Novo item de manutenção" ficava colado nos cartões de resumo de cima.

## [0.9.49] - 2026-11-15

### Adicionado
- **GPS sem os serviços do Google:** em celulares sem o Google Play Services (como LineageOS sem GApps), o app usa o GPS do próprio Android. Com o Google, continua usando o dele; se o pedido ao Google falhar, passa para o nativo, e se o Google ficar 30 s sem mandar posição andando, o nativo liga junto até ele voltar. No Android 14+, a altitude acima do nível do mar é calculada pelo próprio Android quando a posição não a traz. A gravação de diagnóstico registra a fonte usada (`gps_source`).

### Alterado
- **Aviso do ESP32 sem conexão com contagem:** uma barra vai diminuindo embaixo do aviso e o texto mostra "Continua só com o OBD em N s". Sem resposta em 15 s, o aviso fecha sozinho e a captura segue só com o OBD (o app continua tentando o ESP32). Se o ESP32 conectar antes, o aviso fecha na hora, como já fazia.

## [0.9.48] - 2026-11-15

### Corrigido
- **Pinagem OBD2 aberta em tamanho cheio:** ao clicar nos desenhos da página /projeto, os cards ficavam pretos e o texto sem fonte, porque a política de segurança do painel bloqueia o estilo embutido no SVG aberto direto na aba. O estilo agora vai em atributos de cada elemento; também saiu a vírgula sobrando no título.
- **Aviso do ESP32 sem conexão mais tarde:** o Bluetooth do ESP32 demora mais que o ELM327 para conectar (até ~14 s numa viagem). A pergunta agora espera 30 s, e não 10 s, e continua fechando sozinha se ele conectar.

## [0.9.47] - 2026-11-14

### Alterado
- **Bússola da Dinâmica:** a seta do rumo fica fixa em cima (a frente do carro) e o anel com N, S, L, O e os graus é que gira, com as letras sempre de pé. Vale no app e no painel web; cores e configurações não mudam.

### Corrigido
- **Dinâmica com a velocidade do ELM:** a aceleração pela velocidade do OBD só era calculada com leituras a cada 0,75 s ou menos, mas o ELM manda mais ou menos 1 por segundo. Com isso, a frente do sensor demorava muitos minutos para ser aprendida (inclinômetro em "calibrando o sensor"), o Calibrar frente não terminava e, andando, a inclinação frontal ficava parada no último valor. A janela agora aceita esse ritmo.
- **Ré marcada andando para a frente:** o sentido só é decidido no começo da arrancada (até 10 km/h, nos primeiros 6 s), com duas leituras seguidas concordando e comparando o sensor com a velocidade no mesmo intervalo. Antes, uma saída suave depois de uma ré podia ficar marcada como ré até a próxima parada.

## [0.9.46] - 2026-11-14

### Adicionado
- **Apagar todas as gravações de diagnóstico:** botão abaixo da lista, em Ajustes → Gravação de diagnóstico, que apaga todos os arquivos de uma vez (antes era um por um). Pergunta antes, mostrando quantos arquivos e quantos MB, e mantém o que estiver gravando.

### Alterado
- **Histórico:** o botão passa a se chamar "Apagar todo o histórico deste veículo", deixando claro que apaga tudo, mas só do veículo em uso.

## [0.9.45] - 2026-11-14

### Adicionado
- **Ajuda do ajuste fino:** botão ⓘ ao lado de Salvar ajuste e Zerar ajuste, em Ajustes → Calibração dos sensores. Ele abre uma janela que ensina a nivelar no estacionamento (zerar numa vaga, parar de ré na mesma vaga e usar a metade do valor lido, com o sinal trocado), com uma tabela de exemplos e quando mexer, ou não, no rumo das bússolas.

## [0.9.44] - 2026-11-13

### Adicionado
- **Calibração dos sensores (Ajustes):** card novo que mostra o que o app mediu e aprendeu dos sensores: desvio do giroscópio nesta partida, posição do módulo (qual eixo aponta para cima e para a frente, e se foi zerado à mão), quanto da volta a bússola do ESP32 já calibrou e o ângulo do celular no suporte. Tem um ajuste fino em graus (inclinação frontal, lateral e rumo das bússolas), somado por cima do aprendizado e válido na hora, sem mexer no código quando um módulo vem diferente do outro. Também tem botões para recomeçar cada aprendizado (nível e frente, bússola do ESP32, celular) ao trocar o módulo de lugar. O rumo do GPS não recebe o ajuste. O desvio do giroscópio não tem campo à mão, porque muda a cada vez que o ESP32 liga. Os valores vão ao painel web, num bloco abaixo dos mostradores, ao vivo e na simulação de viagem, e o ajuste fino vai no backup. Nada é enviado ao ESP32 nem ao carro.

## [0.9.43] - 2026-11-13

### Corrigido
- **Desvio do giroscópio do LSM6DS3:** parado, cada chip marca alguns °/s de giro (a folha de dados aceita até ±10 °/s; o módulo testado na bancada marcou cerca de 1,8, −3,0 e −2,3 °/s). Com mais de 3 °/s no total, o app nunca via o carro "parado e quieto", ficava preso em "Calibrando" e o Zerar nível não terminava; em reta, ainda mostraria curva falsa. Agora o desvio de cada eixo é medido em toda parada quieta (velocidade zero e aceleração estável), acompanha a temperatura e é descontado de todas as leituras. O giro só aparece depois da primeira medição.

## [0.9.42] - 2026-11-13

### Adicionado
- **Bússola do celular:** o sensor de rotação do próprio celular vira bússola de reserva para o rumo com o carro parado. O celular fica no suporte em qualquer ângulo: o app aprende a diferença para a frente do carro andando em reta com o GPS e reaprende se o celular for girado (parado ou andando). Com o magnetômetro do ESP32 também lendo e os dois concordando (até 20°), o rumo é a média das duas, com mais peso para a do ESP32; discordando, vale a do ESP32; se uma falha, a outra assume. A origem aparece embaixo do rumo (GPS, bússola, celular ou bússola + celular), também no painel web e no Android Auto.

### Corrigido
- **Dinâmica sem valor falso:** o câmbio mostra "--" (era "–") sem leitura, e a bolinha da força G some junto com o rastro quando o sensor para de ler, em vez de deixar o desenho da última leitura.

## [0.9.41] - 2026-11-13

### Adicionado
- **Tela Dinâmica (app, painel web e Android Auto):** a antiga tela Movimento vira Dinâmica e ocupa a tela toda (as abas continuam embaixo), sempre visível, com as cores do tema escolhido. Traz o horizonte artificial (inclinação frontal e lateral) dentro de uma bússola, o câmbio, o inclinômetro com os picos, a força G com rastro, o ambiente (altitude e pressão) e a curva (lado e giro em °/s). No painel web aparece ao vivo e na reprodução das viagens; no Android Auto, como uma segunda tela de números (o modelo do Android Auto não permite desenho livre).
- **Câmbio P/D/R no lugar da marcha estimada:** P parado, D andando e R de ré, em todos os temas e no Android Auto. A ré sai do sentido da aceleração na arrancada (precisa do LSM6DS3 calibrado). Saem a marcha estimada (1ª a 5ª) e o aviso de troca de marcha (▲ 4ª) da tela, também na aba Detalhes; as luzes de troca do tema Pista seguem só pelo RPM.
- **Inclinação lateral e giro:** o app separa a inclinação lateral da força da curva (velocidade × giro), como já fazia com a frontal e a aceleração.
- **Zerar nível e Calibrar frente:** ajustes à mão do sensor de movimento, que passam a valer no lugar do aprendizado automático. Ficam no app; nada vai ao ESP32 nem ao carro.
- **Bússola:** suporte ao magnetômetro GY-273 (QMC5883L, QMC5883P ou HMC5883L) no firmware 1.5. O app calibra a bússola sozinho pelo rumo do GPS (tabela de desvio por faixa de 10°, que já inclui a declinação). Andando, o rumo vem do GPS; parado, devagar ou sem sinal, da bússola. Se o módulo for mexido, ela percebe e recomeça.
- **Altitude:** pela pressão do BMP180, acertada pela altitude do GPS, com a seta de subida ou descida.

### Alterado
- **Envio ao painel:** até 200 métricas por amostra (eram 120), e o lote é cortado pelo tamanho para nunca passar do limite do servidor (antes um lote grande demais era recusado e pulado). O servidor precisa ser atualizado antes do app.

## [0.9.40] - 2026-11-12

### Adicionado
- **Manutenção no painel web:** o app envia a lista de manutenção ao painel (itens e registros, como os abastecimentos; a observação de cada registro fica no celular). Nova aba Manutenção na página do veículo, com a situação de cada item pelo hodômetro mais recente, o histórico e o gasto registrado, e um aviso no cartão do veículo na página inicial quando algo vence. Edição só no app.

### Alterado
- **Manutenção pela próxima troca que o mecânico passa:** o formulário tem um select com os itens do manual (mais "Outro…"), a última vez (data e km, com o hodômetro atual já preenchido) e a próxima troca em "daqui a X km" ou "no km" e, opcional, "daqui a X meses" ou "na data" (data de hoje ou passada não conta). O "Feito" também pede a próxima troca, sugerindo o intervalo anterior. Sai o card do plano com caixas de seleção. Banco do app na versão 6 (próxima troca no item), sem perder os itens já cadastrados.

## [0.9.39] - 2026-11-11

### Adicionado
- **Resumo ao encerrar a viagem (app):** quando a captura termina, um aviso mostra distância, litros, km/l, custo, duração, tempo andando e parado, velocidade média e máxima, injeção cortada, faixas do econômetro, temperatura máxima do motor e, com o LSM6DS3, a freada, a arrancada e a curva mais fortes e os buracos. Dá para desligar no próprio aviso. O resumo do Histórico ganhou as mesmas informações.

## [0.9.38] - 2026-11-11

### Adicionado
- **Pinagem da tomada OBD2 desenhada pelo projeto:** a da norma SAE J1962, com os pinos de cada protocolo (`docs/img/pinagem-obd2.svg`), e a do Uno Vivace, com o que tem em cada pino e o que o ELM327 e a placa do ESP32 usam. Nos docs e na página /projeto do painel.
- **ELM327 mini detalhado no modelo 3D:** 47 × 24 × 30 mm, com as duas placas por dentro (Bluetooth, PIC18F25K80, cristal, J1/J2 e LEDs que piscam na animação).
- **Saúde do carro ao longo do tempo (painel web, aba Saúde):** leitura dos últimos 14 dias (mistura, bateria, alternador, arrefecimento, catalisador e luz de injeção) comparada com as faixas usuais, e gráficos diários da correção de combustível, tensão, temperatura do motor e oscilação da sonda pós-catalisador, com tabela. O worker monta um resumo diário a cada hora (tabela `health_daily`), que fica guardado mesmo depois que as amostras são apagadas pela retenção.
- **Estado da escuta CAN no app (aba Sensores):** card com o que o ESP32 informa durante a captura: versão do firmware, velocidade da rede, quadros por segundo, quadros contados no ESP32 e recebidos pelo app, perdidos e erros de rede, se o BMP180 e o LSM6DS3 foram encontrados, descanso, erro e reinícios. Antes essas linhas eram descartadas.
- **Lembretes de manutenção (aba Manutenção do app):** itens com intervalo em km e/ou meses, vencendo pelo que chegar primeiro; registro de cada serviço feito (data, hodômetro, custo, oficina) com histórico; situação de cada item (em dia, perto de vencer, vencido) calculada pelo Total do app; e uma notificação por dia ao começar a captura quando algo vence. A lista sugerida vem do plano do manual no perfil do veículo (novo campo `maintenance_plan`; o perfil do Uno Vivace traz o plano do manual do proprietário) ou, sem ele, de uma lista genérica. Banco do app na versão 5 (duas tabelas novas, migração sem perda); o backup já inclui os dados.
- **Placa 3D animada no painel web:** os LEDs (tricolor e o azul do ESP32) piscam no ritmo do firmware 1.4, com botões para cada estado; a caixa abre e fecha devagar ao trocar de modo; o modelo gira sozinho até um toque; e pulsos de luz correm pelos fios e trilhas (rápidos nos de dados, lentos na alimentação, nada no GND). Com a opção de reduzir movimento do sistema, o giro e os pulsos começam desligados.

## [0.9.37] - 2026-11-10

### Adicionado
- **Firmware do ESP32 (esp32-can-listen 1.4): LEDs de estado.** O LED azul da placa do ESP32 pisca 1 vez por segundo sem o app ou sem quadros da rede, 2 vezes capturando, rápido no erro, e apaga no descanso. Um LED tricolor externo, opcional, mostra o mesmo só com as cores puras (azul sem o app, verde com o app, vermelho no erro), com o comum no D18: o firmware o põe em 3,3 V ou 0 V, então a mesma ligação serve para anodo e catodo comum (`LED_ANODO_COMUM`).
- **Placa e caixa:** conector do LED tricolor na linha 1 e dois furos na tampa, um para ver o LED azul do ESP32 e outro para o LED tricolor.
- **Caixa de proteção da placa da escuta CAN, para impressora 3D.** Base e tampa em STL (prontas para fatiar), o mesmo modelo no OpenSCAD e um desenho com as cotas ao lado do esquema. Mede 75 × 86,5 × 29,5 mm por fora e serve para as duas versões da placa. Tem tampa com 4 parafusos M3, abas para prender no carro (furo para parafuso M4 e fenda para abraçadeira de nylon de até 5 mm), abertura para o USB do ESP32 e passagem para o cabo OBD. O LSM6DS3 e o BMP180 ficam dentro, cada um preso num apoio do fundo; dentro da caixa, a temperatura do BMP180 tende a ficar alguns graus acima da do carro.
- **Placa 3D no painel:** botões Sem caixa, Dentro da caixa (tampa transparente) e Fora da caixa (vista explodida).
- **Placa 3D no painel: o kit completo.** O adaptador ELM327 mini e o cabo Y OBD2 (um macho e duas fêmeas, de cabo chato) aparecem soltos atrás da placa, numa camada própria. A legenda dos fios começa recolhida.

### Alterado
- **Placa, versão com o SN65HVD230:** a medida entre CANH e CANL deu 120 Ω, então o R2 ("121", terminação) do módulo sai. Desenho, modelo 3D e instruções sem ele.
- **Placa da escuta CAN: módulos encaixados.** O transceptor (TJA1050 ou SN65HVD230) e o RT8272 vão em barras fêmea, como o ESP32, e saem sem solda para trocar. No TJA1050, o CANH e o CANL vão por dois fios curtos até um conector de 2 vias na linha 24, com as ligações de baixo refeitas.
- **Placa 3D:** o LSM6DS3 e o BMP180 passaram para a direita da placa, nas posições que ocupam dentro da caixa, com os cabos correndo perto do fundo.

### Corrigido
- **Aviso "Escuta CAN (ESP32) não conectou" no meio da viagem.** Ele aparecia também quando o ESP32 já tinha conectado e caía depois, por exemplo ao desligar o carro com o ESP32 na USB da multimídia. Agora só pergunta no começo da captura (até 1 min), se o ESP32 ainda não conectou nenhuma vez; depois, a queda só aparece na etiqueta "CAN · sem conexão".
- **Encerrar a captura deixava o CAN "conectado" e o botão preso em "Encerrar".** O encerramento terminava, mas, ao fechar o Bluetooth do ELM327, o aviso de desconexão do Android chegava ao serviço que estava parando e o mantinha de pé, sem captura; novos toques em Encerrar eram ignorados. Agora esse aviso é ignorado durante o encerramento, um aviso que chega sem captura não segura o serviço, e tocar em Encerrar de novo termina o serviço se ele tiver ficado de pé. Além disso, o OBD e o CAN aparecem parados na hora, as duas conexões Bluetooth (ELM327 e ESP32) fecham já, o botão mostra "Encerrando…" e a espera pelas tarefas da sessão tem limite de 3 s.

## [0.9.36] - 2026-11-10

### Adicionado
- **Firmware do ESP32 (esp32-can-listen 1.3): sensor LSM6DS3 opcional.** Lê o acelerômetro e o giroscópio no mesmo I2C do BMP180 (D25/D26), a 50 Hz, e manda a cada 200 ms a média do intervalo e o maior desvio da gravidade: `# lsm6ds3 ax=… ay=… az=… gx=… gy=… gz=… pico=…`. Serve o LSM6DS3 e o LSM6DS3TR-C, em 0x6A ou 0x6B. Sem o sensor, segue igual; no descanso, ele também desliga.
- **Tela Movimento** (APK e painel web), com o LSM6DS3 do ESP32: aceleração e frenagem, força nas curvas, inclinação da rua, impacto, buracos da viagem e as máximas (frenagem, arrancada e curva). O módulo pode ficar em qualquer posição: o app aprende sozinho o "cima" com o carro parado e a frente nas arrancadas e frenagens, comparando com a velocidade do OBD, e salva essa orientação (vai no backup). Enquanto aprende, os campos dizem o que falta fazer. A aba só aparece depois da primeira leitura do sensor.
- **Painel web, grupo Movimento:** os mesmos valores, mais a leitura bruta dos eixos do módulo. Os valores calculados também vão para o histórico das viagens.

### Alterado
- **Rodapé dos mostradores:** a temperatura interna e a pressão do ar do BMP180 aparecem juntas e discretas ao lado do relógio (`09:54  27°C · 1.010 hPa`), em todos os temas, no APK e no painel web. Sem o sensor, o campo some.

### Corrigido
- **Marcha com várias casas decimais ao rever a viagem no painel web** (por exemplo "2.7931…ª" e, no aviso de troca, "▲ 4.48…ª"). A reprodução preenche os intervalos entre os pontos gravados para os ponteiros andarem suaves e fazia isso também com a marcha. Agora os valores em degraus (marcha, marcha sugerida, aviso de troca, etapa do sensor de movimento, buracos e faixa de economia) ficam no último valor gravado, e os mostradores arredondam a marcha em todos os temas.

## [0.9.35] - 2026-11-09

### Adicionado
- **Vácuo do coletor e desvio do sensor MAP**, com o BMP180 do ESP32. O vácuo é a pressão atmosférica menos o MAP, com o motor ligado. O desvio do MAP é a diferença para o sensor ambiente, medida com a chave ligada e o motor parado. Os dois vão para o histórico e para o painel web (grupo Motor). O desvio é só diagnóstico: o consumo não é corrigido por ele, porque a calibração pelos abastecimentos já absorve o erro médio.
- **Placa 3D:** o sensor BMP180 (GY-68) aparece na ponta do cabo, com os conectores e os fios de cada sinal, e ganhou caixa própria para esconder ou mostrar.

### Alterado
- **Carga estimada pelo coletor:** com o BMP180, usa a pressão atmosférica ao vivo. Funciona mesmo se a captura começar com o motor ligado e acompanha a altitude numa subida de serra. Sem o sensor, continua com a pressão lida com o motor parado.
- **Mostrador do coletor:** as faixas "vácuo alto", "carga parcial" e "carga plena" passam a ser relativas à pressão atmosférica, e a nota mostra o vácuo.

### Corrigido
- **Temas Clássico e Horizonte:** "Trip" mostrava a distância calculada nesta captura. Agora mostra o parcial do painel do carro, lido pela escuta CAN (`trip_km`). Sem a escuta, o rótulo vira "Viagem" e continua mostrando a distância da captura. Vale para o APK e para o painel web.

## [0.9.34] - 2026-11-08

### Adicionado
- **Painel web: área pública do projeto.** `/projeto` (apresentação), `/sobre` (propósito: dar uma central de informações moderna a carros sem painel de verdade, só com o que a rede do carro oferece) e `/projeto/placa` (placa da escuta CAN em 3D, com Three.js local, peças detalhadas e o nome de cada uma ao passar o mouse). Abrem sem login e levam ao GitHub.
- **Placa da escuta CAN:** modelo 3D (navegador e OpenSCAD) gerado com as mesmas posições do desenho, fusível mini de 1 A em suporte na placa, e CANH/CANL do TJA1050 por pernas curtas com as ligações por baixo.
- **Firmware do ESP32 (esp32-can-listen 1.2): sensor BMP180 opcional.** Lê a temperatura e a pressão no I2C (SDA no D25, SCL no D26) a cada 5 s, numa linha de estado `# bmp180 temp=… pressao=…`. Sem o sensor, segue igual. A leitura é direta, sem biblioteca.
- **Temperatura interna no painel:** com o BMP180 no ESP32, o app mostra a temperatura ao lado do relógio, no rodapé de todos os temas, e grava temperatura e pressão no histórico (`cabin_temp`, `cabin_pressure`). O painel web mostra o mesmo e lista as duas em Ambiente.
- **Firmware do ESP32 (esp32-can-listen 1.1): modo descanso.** Depois de 2 min sem quadros na rede, desliga o Bluetooth e o TWAI e entra em sono leve. Acorda com o primeiro sinal da rede no RX e volta a escutar em cerca de 2 s. Assim o ESP32 pode ficar ligado no OBD o tempo todo, com consumo estimado em torno de 10 mA em descanso. Nada é enviado à rede para acordá-la.

## [0.9.33] - 2026-11-07

### Adicionado
- **Painel: três temas novos.** Pista (conta-giros em setores, marcha no miolo e luzes de troca), Clássico (dois mostradores redondos com aro metálico e ponteiro curto) e Horizonte (arco largo de RPM em ciano, com a velocidade no centro). Cada um tem modo dia e noite.
- **Cápsula: botão de cor** no rodapé, que alterna entre verde e vermelho. A escolha fica gravada e vai no backup.
- **Histórico da viagem com os cálculos do app:** km/l, média, combustível usado, litros no tanque, marcha, sugestão de troca e folha de economia. Assim o painel web reproduz a viagem como ela apareceu no app.
- **Painel web: simulação de viagem.** Na aba Viagens, o botão ▶ reproduz a viagem nos mostradores em 1×, 5× ou 16×, com linha do tempo. Nas viagens antigas, km/l, média, combustível e tanque são refeitos a partir das leituras gravadas.

### Alterado
- **Cápsula:** o preenchimento ganhou cor única, fraca no início da escala e forte no topo, com um traço claro no valor atual. Os números perderam o contorno grosso.
- **Minimal e Pista:** Viagem e Tempo saíram do rodapé e foram para dentro do tema.
- **Painel web:** o Total (km) aparece nos mostradores.

## [0.9.32] - 2026-11-06

### Corrigido
- **Topo do app:** ao abrir com a captura parada, as etiquetas às vezes não apareciam (ficava só "Parado", sem a do CAN). A tela agora pede o estado atual ao carregar.
- **Etiqueta do OBD:** sempre identificada ("OBD · Parado", "OBD · Capturando"…), com ou sem a Escuta CAN; a do CAN aparece só com a escuta em uso.

## [0.9.31] - 2026-11-06

### Corrigido
- **Backup completo:** agora leva toda a configuração, menos as chaves:
  - a configuração da IA (ligada ou não, provedor, endereço, modelo e permissões de envio);
  - o endereço do painel, o envio ligado e a opção de GPS de cada veículo;
  - as preferências da tela: tema do app, visual e modo dia/noite dos mostradores.
- Continuam de fora, por segurança, a chave de API da IA e o pareamento com o painel. Depois de restaurar, o resumo diz o que falta: colar a chave e parear de novo (no painel, Dispositivos → novo código).

## [0.9.30] - 2026-11-06

### Alterado
- **Identificador do app:** passa a ser `br.com.eletroinfotecnologia.universalobd` (domínio da Eletro Info invertido), já pensando na publicação na Play Store.

### Atenção: migração
Com o identificador novo, o Android trata o app como **outro app**: o APK da v0.9.30 instala ao lado do atual, sem atualizar, e os dados não passam sozinhos. Para migrar:
1. No app atual, **Ajustes → Backup completo → Gerar backup**.
2. Instale a v0.9.30 e, nela, **Ajustes → Backup completo → Restaurar backup…** com o arquivo gerado.
3. Se usa o painel web, pareie o app novo de novo.
4. Confira as viagens e os ajustes e desinstale o app antigo.

### Painel web (já no ar)
- Menu lateral com foto maior, "Online" e rodapé com Meus Dados, Sessões, Tema e Sair; sessões em cartões com nome do aparelho e expiração.
- Meus Dados em `/meus-dados` (o endereço antigo redireciona) e verificação em duas etapas mais clara.

## [0.9.29] - 2026-11-06

### Adicionado
- **Topo do app com duas etiquetas:** OBD (ELM327) e CAN (ESP32: conectado, conectando, sem conexão ou desligado). Sem escuta CAN configurada, fica só a etiqueta de sempre.
- **Aviso quando o ESP32 não conecta:** 10 s depois de iniciar, pergunta se encerra ou continua só com o OBD; fecha sozinho se ele conectar. A notificação da captura mostra "CAN sem conexão".
- **Painel web:** percurso encaixado nas ruas (OSRM no próprio servidor, opcional) e percurso ao vivo.

### Alterado
- **Ajustes:** o card Escuta CAN (ESP32) vem logo depois do Adaptador OBD.

## [0.9.28] - 2026-11-05

### Corrigido
- **Tanque depois do abastecimento:** com a escuta CAN, o ponteiro do painel (amortecido, só sobe com o motor ligado e leva ~40 min para alcançar o tanque cheio) desfazia o tanque cheio registrado e a autonomia ficava errada. Agora o nível informado vale até o ponteiro alcançá-lo, e um ponteiro subindo só aumenta a estimativa.
- **Captura parando no posto:** depois de desligar e religar a chave, a central parava de responder ao ELM327 e a captura era encerrada como "ignição desligada". Com a rede CAN ativa, o app agora reconecta.

## [0.9.27] - 2026-11-05

### Alterado
- **App: avisos** empilhados (até 3, o mais novo embaixo), com ícone pelo tipo e barra do tempo restante; tocar fecha, arrastar para o lado dispensa e segurar pausa.
- **Painel web: avisos** no mesmo desenho do app (sucesso, erro, aviso e informação), embaixo no celular e no canto inferior direito a partir do tablet, com pausa ao passar o mouse.
- **Painel web: confirmações** com ícone e cor pela gravidade: vermelho para excluir, amarelo para revogar, desativar, encerrar e remover, verde para entrar no modo suporte.

### Corrigido
- **Painel web:** o contorno verde dos campos em foco e o brilho verde do fundo não apareciam (cor escrita em formato inválido no CSS).

## [0.9.26] - 2026-11-05

### Adicionado
- **App: tema claro e automático** em Ajustes → Aparência (escuro continua o padrão; o automático fica claro das 6 h às 18 h). Os mostradores da aba Painel mantêm o dia e a noite próprios.

### Alterado
- **App: acabamento visual:** abas em pílula, cards com borda e sombra leve, título dos cards em versalete, botões e campos com 44 px de toque, foco visível e retorno ao toque; animações desligadas com a opção de reduzir movimento do Android.
- **Painel web:** verde do app no lugar do azul do Bootstrap (botões, links, abas, menu, foco, paginação) e, no tema escuro, fundo e cartões com as cores do app.

### Corrigido
- **App:** link "Ver na aba Falhas" com o azul-padrão do navegador, espaço duplo abaixo do RPM, botão "Zerar" do Parcial A quase invisível, campo "Data e hora" do abastecimento sem estilo e botão "Salvar" do hodômetro desalinhado.

## [0.9.25] - 2026-11-05

### Corrigido
- **App, aba Detalhes:** o cartão "Computador de bordo" ficava colado nos cartõezinhos de cima no celular em pé; agora tem o mesmo espaço dos outros cards.

### Alterado
- **Build:** Android Gradle Plugin 9.5.0 e KSP 2.3.13 (Dependabot).

## [0.9.24] - 2026-11-05

### Adicionado
- **Painel web: cartão "Computador de bordo" ao vivo** na visão geral do dispositivo: km/l agora (ou L/h parado), R$/km, folha de eficiência, médias da viagem, desde o abastecimento, parcial A e últimas viagens, autonomia até a reserva e até vazio, e tempo andando, marcha lenta, injeção cortada e % no verde, meio e vermelho. Sem transmissão, o "agora" e a folha ficam em "—"/"sem leitura"; médias e autonomia mantêm o último valor.
- **App:** a leitura ao vivo envia o computador de bordo (métricas `pc.*`), calculado pela mesma rotina da tela do app (`TripComputerStore`).

### Corrigido
- **Painel do veículo (site):** a cópia dos mostradores do app (`dash.js`/`dash.css`) não tinha a folha de economia da v0.9.23; agora tem, e a folha acende com o dado do app.

## [0.9.23] - 2026-11-05

### Adicionado
- **Computador de bordo (aba Detalhes):**
  - **agora:** km/l andando, ou L/h parado com o motor ligado, com R$/km;
  - **eficiência:** selo "Econômico", "Na média" ou "Gastando", com o mesmo critério do indicador de economia (meio do perfil, `eco_mid_l_per_100km`);
  - **médias:** da viagem, desde o abastecimento, do parcial A (zerado pelo botão) e das últimas viagens (~50 km). O abastecimento ou o parcial A no meio de uma viagem contam só o resto dela;
  - **autonomia:** até a reserva e até vazio, pela média e pelo nível do tanque, dizendo qual média usou;
  - **viagem:** tempo andando e velocidade média, marcha lenta (tempo, litros e R$), km com a injeção cortada e % do tempo no verde, meio e vermelho. Numa viagem retomada, as contas continuam pelas amostras gravadas.
- **Indicador de economia (folha aberta, desenho do projeto) no Painel:** verde quando econômico, na cor do texto na média e vermelha com consumo alto; apagada parado ou sem leitura. Fica entre a marcha e a velocidade no Minimal, antes do combustível na Cápsula e depois do combustível no HUD. O selo do computador de bordo usa a mesma folha.
- **Histórico → Resumo** de cada viagem, refeito pelas amostras gravadas: km/l, litros, R$ e R$/km, tempo andando, velocidade média, marcha lenta, injeção cortada e % no verde, meio e vermelho.

### Alterado
- **km/l instantâneo suavizado** (cerca de 3 s), para o número não pular a cada leitura.

## [0.9.22] - 2026-11-05

### Adicionado
- **Roteiro de captura: grupo "Abastecimento"**, com os passos "Antes de abastecer" e "Depois de abastecer" (60 s parado com a ignição ligada e o motor desligado). As marcas mostram, no arquivo de diagnóstico, o nível do tanque antes e depois, e o passo final lembra de registrar o abastecimento.

### Alterado
- **Painel web, sem transmissão:** os valores que só valem com o motor rodando (velocidade, rotação, consumo, carga, MAP, borboleta, avanço, ajuste de mistura e sonda) aparecem como "—", e os cartões grandes como "sem leitura", em vez dos zeros do último instante. Tanque, hodômetro, parcial, temperaturas e tensões continuam com o último valor.
- **Ajustes → Captura: opção de 45 min** em "Encerrar depois de parado por" e em "Continuar a mesma viagem se recomeçar em até", entre 30 min e 1 hora.
- **Roteiro de captura: estrela (★) só nos dados que quase todo carro informa** (referências, rotações, eletroventilador, lanterna, farol baixo, ar-condicionado e abastecimento). Porta, cinto, pedal de freio, freio de mão, ré e farol alto passam a opcionais.

## [0.9.21] - 2026-11-04

### Corrigido
- **Hodômetro sempre atualizado pela escuta CAN.** O Total do app só pegava o hodômetro do painel do carro no começo da captura; agora acompanha cada km novo. Em Ajustes, o campo Hodômetro se atualiza sozinho durante a captura, com o aviso "Atualizado sozinho pelo painel do carro", e continua editável. Cada acerto fica no arquivo de diagnóstico (evento `odometer_sync`).

### Adicionado
- **Novo abastecimento com o hodômetro já preenchido:** o do painel do carro durante a captura, ou o Total do app. Dá para corrigir à mão antes de salvar.

## [0.9.20] - 2026-11-04

### Alterado
- **Roteiro de captura: indicador de economia em cards.** Um card vermelho (alto, médio, baixo), o meio e um card verde (baixo, médio, alto), como as posições do ponteiro. O passageiro toca a posição sempre que ela muda, e o passo termina em "Finalizar teste", sem contador. Novo formato de passo `zones` (grupos de botões coloridos) para qualquer roteiro.
- **Roteiro de captura:** os passos com botões (eventos e grupos) terminam em "Finalizar teste".

## [0.9.19] - 2026-11-04

### Adicionado
- **Escuta CAN do Uno Vivace: consumo da injeção** (`can_fuel_lph`, do `0x281` b4 × 0,66 L/h). Ainda provável: bateu com o consumo calculado em quatro viagens; aparece em Sensores, nas exportações e no painel web, sem substituir o cálculo atual.
- **Roteiro de captura: passos do passageiro, com o carro andando.** O primeiro é o "Indicador de economia": o passageiro toca a posição do ponteiro e o app grava junto a velocidade e a temperatura. Os demais passos continuam só com o carro parado.

### Alterado
- **Roteiro de captura:** o passo "Rotações fixas" não pergunta mais o indicador de economia, que não se move com o carro parado.

## [0.9.18] - 2026-11-04

### Adicionado
- **Roteiro de captura: botão "Testar voz e vibração"**, que fala "liga" com vibração forte e "desliga" com vibração curta, para conferir antes de começar. A lista explica a estrela (★ = passo prioritário).

### Corrigido
- **Roteiro de captura: passos de liga e desliga sem tempo.** Os tempos e repetições iguais ao padrão (10 s, 3 vezes) não chegavam à tela: aparecia "undefined s" e o passo não terminava sozinho.

## [0.9.17] - 2026-11-04

### Adicionado
- **Roteiro de captura (Ajustes → Gravação de diagnóstico):** passos guiados por voz e vibração para mapear a rede de qualquer carro, com o ESP32: portas, cintos, pedais, freio de mão, ré, luzes, limpadores, ventilação, ar-condicionado, rotações fixas, indicador de economia e eletroventilador. Início manual, fim automático, e cada "liga" e "desliga" vira uma marca no arquivo de diagnóstico, no mesmo relógio dos quadros. Só roda com o carro parado e a captura gravando, mantém a captura e a tela ligadas, e não envia nada ao carro. Roteiro genérico em `capture-scripts/generic.json`; um perfil pode trazer o próprio.
- **`tools/can-capture/roteiro_app.py`:** lê o .gz exportado e mostra, para cada passo, os bits que acompanharam a ação.

## [0.9.16] - 2026-11-04

### Adicionado
- **Painel web: aviso de leitura antiga na visão geral.** Quando o veículo não está enviando, os cartões ficam esmaecidos e um aviso informa a data e a hora da última leitura, para não parecer tempo real.
- **Painel web: nomes dos sinais da escuta CAN** (Velocidade, Rotação, Temperatura do motor e Tensão da bateria "do painel", e Nível do tanque), cada um no seu grupo. A tensão ganhou o grupo Elétrica.

### Alterado
- **Painel web:** os itens de cada grupo da visão geral seguem uma ordem fixa, e não mais a ordem de chegada dos sinais.

### Corrigido
- **Nível do tanque zerado no fim da viagem (Uno Vivace):** nos últimos segundos antes de a ignição desligar, o painel do carro envia o nível em 0%. O perfil passa a descartar 0%, e a última leitura deixa de mostrar o tanque vazio.
- **Painel web: títulos das colunas de ação** em Usuários, Sessões ativas, Dispositivos e Viagens. Na aba Viagens, o título da coluna não aparecia.

## [0.9.15] - 2026-11-04

### Adicionado
- **Escuta CAN do Uno Vivace: rotação, temperatura do motor e tensão da bateria** (`can_rpm`, `can_coolant_temp` e `can_voltage`, dos quadros `0x281` e `0x3E0`). Confirmados contra o ELM327 em duas viagens com os dois adaptadores ligados juntos. Aparecem no "Testar (15 s)", em Sensores e nas exportações, sem substituir as leituras do ELM327.

### Documentação
- **Notas do Uno:** comparação entre o ESP32 e o ELM327 (diferenças, atraso de 400–500 ms da linha K) e a ligação por pinos que deixa os dois adaptadores juntos sem cabo Y.

## [0.9.14] - 2026-11-04

### Adicionado
- **Painel web: modo escuro.** Claro, escuro ou automático (segue o sistema), escolhido pelo botão no menu ou na barra superior e lembrado no navegador. O gráfico do histórico e o mapa do percurso acompanham o tema.
- **Painel web: página inicial com um cartão por veículo,** com a situação (ao vivo ou há quanto tempo chegou a última leitura), as falhas ativas, o consumo real, o gasto do mês, o hodômetro e atalhos para os detalhes, o Painel do veículo e as falhas.
- **Painel web: tela do dispositivo em abas,** Visão geral, Histórico, Percurso, Viagens, Abastecimentos e Falhas, com o endereço de cada aba (ex.: `#falhas`).
- **Painel web: aba Viagens,** montada das leituras enviadas: duração, distância, combustível, consumo, velocidade e temperatura máximas, com atalho para ver a viagem no mapa.
- **Painel web: aba Falhas,** com cada código enviado pelo app, a descrição genérica da norma SAE (a mesma tabela do app), se ainda está ativo e quando apareceu.

### Alterado
- **Painel web no celular:** uma barra superior com o menu, o título da página e o tema substitui o botão flutuante, que cobria o conteúdo ao rolar.
- **Painel web: acabamento,** com escala de espaçamento e sombras nos tokens, cantos mais arredondados, transições curtas (desligadas com movimento reduzido), estados vazios com ícone e as telas de entrar, cadastro e senha num cartão centralizado.

### Corrigido
- **Versão do app no painel web:** o app envia a versão instalada na leitura ao vivo, e o cabeçalho do dispositivo deixa de mostrar a versão do dia do pareamento.
- **Hodômetro no cartão do veículo (painel web):** o app passa a enviar o Total (hodômetro informado em Ajustes mais as viagens desde então) na leitura ao vivo, e o servidor guarda o último valor. O hodômetro do painel do carro, pela escuta CAN, tem prioridade. Sem nenhum dos dois, o cartão mostra o do último abastecimento, marcado como tal. Migração 008.
- **Painel web depois de uma atualização:** os endereços dos CSS e JS do painel ganham a versão da publicação. O navegador busca os arquivos novos sozinho, sem precisar de Ctrl+F5, e a página não aparece mais com o estilo antigo.

## [0.9.13] - 2026-11-04

### Adicionado
- **Enviar ao painel (Abastecimentos):** botão que envia na hora a lista de abastecimentos do veículo, com uma linha que diz se o painel está atualizado ou se há alterações aguardando envio.

### Alterado
- **Abastecimento apagado no app:** o painel web guarda o registro por 30 dias, marcado como "Removido no app" e fora das contas de consumo e gasto, e depois o apaga de vez. Se o registro voltar à lista, deixa de estar removido. Migração 007.

## [0.9.12] - 2026-11-04

### Adicionado
- **Quadros brutos do ESP32 na gravação de diagnóstico:** com a gravação ligada, cada linha recebida da escuta CAN vai para o mesmo arquivo do tráfego do ELM327, no mesmo relógio, junto com o estado da conexão. Uma única captura permite comparar as duas fontes.

## [0.9.11] - 2026-11-04

### Adicionado
- **Escuta CAN no app (ESP32):** em Ajustes → Escuta CAN, cada veículo pode ter um adaptador de escuta, que roda ao lado do ELM327 durante a captura. Os sinais vêm da nova seção `can_listen` do perfil e aparecem como as outras leituras, em Sensores, na gravação e nos alarmes. O nível do tanque, medido com o carro parado, corrige a estimativa de combustível restante, e o hodômetro do painel vira a referência do Total. O botão "Testar (15 s)" mostra o que chega, sem captura. Só leitura: o app não envia nada ao adaptador.
- **Perfil do Uno Vivace:** velocidade, nível do tanque, hodômetro e parcial pela rede CAN.

## [0.9.10] - 2026-11-03

### Alterado
- **Ler falhas agora:** o botão só fica ativo quando a leitura pode acontecer. Durante a captura, com o adaptador conectado à injeção. Sem captura, com o Bluetooth ligado e o adaptador do veículo pareado. Ao lado, um texto diz o que falta.

## [0.9.9] - 2026-11-03

### Adicionado
- **Abastecimentos no painel web:** o app envia a lista de abastecimentos do veículo ao servidor quando ela muda, com edições e exclusões. O dispositivo mostra o consumo real, o custo por km, o gasto do mês, os últimos registros e o consumo medido. O nome do posto e as observações ficam só no celular.

### Corrigido
- **Abastecimento cheio ou parcial:** a caixa "Tanque cheio" vinha marcada e um toque a mais a deixava marcada de novo. Agora a escolha entre "tanque cheio" e "parcial" é obrigatória, sem opção pronta, e o aviso confirma como ficou gravado.

### Adicionado
- **Editar abastecimento:** o botão Editar preenche o formulário com o registro, que é atualizado ao salvar. O nível estimado do tanque não muda, para o abastecimento não contar duas vezes.

## [0.9.8] - 2026-11-03

### Adicionado
- **Ler falhas agora (aba Falhas):** consulta na hora as falhas confirmadas, pendentes e permanentes, a luz da injeção e o freeze frame, com ou sem captura. Sem captura, conecta ao adaptador só para isso. Só leitura: nenhum comando apaga falhas.
- **Aviso ao salvar:** toda ação de salvar mostra um aviso rápido na tela.
- **Alertas no painel web:** a leitura ao vivo leva os alertas ativos do app, que aparecem no Painel do veículo. Eles não são guardados no servidor.
- **Meus alarmes:** mostra quantos alarmes a captura em andamento carregou e quantos estão disparados.

## [0.9.7] - 2026-11-02

### Adicionado
- **Meus veículos (Ajustes → Veículo):** vários carros no mesmo celular, cada um com nome, placa opcional e perfil do modelo. Hodômetro, nível do tanque, etanol, adaptador, gatilhos Bluetooth, mostradores, alarmes, tempos, calibração do consumo, viagens, abastecimentos, falhas e telemetria remota ficam separados por veículo. Conectar o adaptador cadastrado em outro veículo troca o veículo antes da captura.
- **Aba Falhas:** falhas ativas e pendentes com descrição e botão "Analisar com IA", monitores de prontidão e o histórico com freeze frame. Só leitura: o app não apaga falhas.
- **Descrição de códigos genéricos:** tabela própria em português com cerca de 190 códigos da norma SAE e o grupo de qualquer outro código. A descrição do perfil do veículo continua com prioridade.

### Alterado
- **Banco v4:** viagens, falhas e abastecimentos ganham o veículo. O que já existe passa para o primeiro veículo, criado com os ajustes atuais.
- **Telemetria remota por veículo:** cada carro tem o próprio pareamento com o servidor. O pareamento atual continua com o primeiro veículo.

### Alterado
- **Pasta `veiculos/`:** dados e ligações de cada carro ficam separados, com modelo para novos veículos. A ligação do Uno Vivace deixa de aparecer como padrão no guia de escuta CAN.

## [0.9.6] - 2026-11-01

### Adicionado
- **Carga estimada:** calculada pela pressão do coletor sobre a atmosférica, para ECUs cuja carga informada não acompanha o motor.
- **Sugestão da correção da velocidade:** compara GPS e ECU em trechos estáveis do histórico e propõe o valor em Ajustes → Mostradores.
- **Meus alarmes:** alarmes por sinal e limite, por perfil.
- **Desempenho:** melhor e último tempo de 0–60, 0–100, 40–60, 60–80 e 80–120 km/h, medidos durante a captura.
- **Custo da viagem:** estimado pelo combustível usado e o preço do último abastecimento.

## [0.9.5] - 2026-11-01

### Adicionado
- **Ajustes → Mostradores:** velocidade máxima, RPM máximo, início da faixa vermelha e correção da velocidade exibida, salvos por perfil.
- **Painel web:** guarda as escalas do dispositivo e abre com elas mesmo com o app fechado.

### Corrigido
- **Avanço de ignição (Uno Vivace):** a leitura de 63,5° enviada pela ECU em baixa carga deixa de ser registrada.

## [0.9.4] - 2026-11-01

### Adicionado
- **Painel do veículo no servidor:** os mostradores Minimal, Cápsula e HUD do app, em tempo real no painel web.
- **Leitura ao vivo no app:** durante a captura, envia uma leitura por segundo com alguém olhando e uma a cada 10 s sem ninguém. Ela não é gravada no servidor.
- **Dispositivos:** adicionar em modal, que espera o app se conectar, e botão de visualizar nas ações.

### Corrigido
- **Selo do dispositivo:** agora mostra "Ao vivo" ou "Sem dados há X" pela idade da última leitura. Antes, "Conectado" indicava só a ligação do navegador com o servidor.

## [0.9.3] - 2026-11-01

### Adicionado
- **Telemetria remota no app** (*Ajustes → Telemetria remota*): envia as leituras a um servidor próprio, com pareamento por código de uso único. Fica desligada até parear. VIN não é enviado, e o GPS tem opção própria, desligada por padrão. Sem sinal, os dados ficam guardados e sobem depois.
- **Servidor de telemetria** (`server/`): painel web, API, PostgreSQL, envio de e-mail e tarefas periódicas em serviços separados, com Docker Compose.
  - Três perfis: Super Admin, Admin (dono da conta) e Usuário de atendimento, que só visualiza.
  - Login por usuário ou e-mail, verificação em duas etapas, sessões ativas, redefinição de senha e modo suporte.
  - Dispositivos com dados ao vivo, histórico em gráfico e paginação.

### Adicionado
- **Sessão guiada de escuta CAN** (`tools/can-capture/roteiro.py`): um menu leva por cada etapa no carro, na ordem ou uma de cada vez. As etapas são a conferência do cabo, as tensões dos pinos 6/14 (com o diagnóstico do tipo de rede), a montagem, o teste de recepção, as ações, o hodômetro antes e depois de uma volta e a desmontagem.
  - Cada teste de ação mostra o início e o fim, e cada etapa pede uma coisa só: você faz a ação, tecla Enter e o roteiro lê sozinho por 5 s.
  - O comando `leituras` do `can_capture.py` mostra o que mudou de uma leitura para a seguinte em cada teste.
  - Refazer e pular ficam registrados, e nenhuma gravação sobrescreve outra.
  - As anotações vão para `anotacoes.txt`.
- **Firmware de escuta CAN para ESP32** (`firmware/esp32-can-listen`): TWAI em listen-only a 50 kbit/s, sem fila de transmissão, com saída por USB e Bluetooth clássico no mesmo formato do Arduino. Ainda não testado no carro.
- **Diagramas de ligação** em `docs/can-escuta.md`: o de teste, com Arduino e MCP2515, e o previsto para o projeto final, com ELM327 e ESP32 no cabo Y.

- **Mapa da rede CAN do Uno** em `docs/veiculos/uno-vivace-7gf.md`: hodômetro total, parcial e luzes confirmados; RPM, temperatura, tensão e combustível ainda como candidatos.

### Corrigido
- **Ligação da escuta CAN no Uno:** só o CAN-L (pino 14), com o CANH polarizado em 3,3 V por 1 kΩ. Com a ligação direta nos pinos 6 e 14, nenhum quadro chegava. Diagrama, guia e lista de montagem do roteiro foram atualizados.
- **Roteiro da escuta CAN:** o CAN-L (pino 14) na tensão da bateria com a ignição desligada passa a ser lido como a rede tolerante a falhas dormindo, e não mais como "fora do esperado". Essa é a assinatura medida no Uno. CAN-H e CAN-L invertidos agora ganham um aviso próprio.
- **Teste de recepção da escuta CAN:** só quadros válidos contam. Antes, uma linha corrompida virava "1 quadro" e o teste dizia "Recepção ok" sem ter recebido nada. O que ficou acumulado na porta também é descartado ao abrir.

### Problemas conhecidos
- **Android Auto por APK:** o README e o `docs/android-auto.md` agora explicam que, a partir do Android Auto 17.7, *Fontes desconhecidas* não libera mais apps da Car App Library instalados por APK. Por isso, o APK das Releases não aparece na central do carro, só no simulador DHU.

## [0.9.2] - 2026-10-27

### Corrigido
- **Perfil do Uno com protocolo fixo (`ATSP5`)** em vez de `ATSPA5`. Com o `A`, uma falha de inicialização da linha K (por exemplo, ao conectar com a ignição desligada) fazia o ELM327 procurar sozinho os protocolos CAN, transmitindo a 500 kbps na rede da carroceria (pinos 6/14, de 50 kbps). Agora ele só fala na linha K, e a escuta pelo ESP32 nos pinos 6/14 pode conviver com ele pelo cabo Y.

## [0.9.1] - 2026-10-27

### Corrigido
- **% de etanol confundido com o da lei:** o campo passou a se chamar **Etanol da bomba no tanque**, com a explicação de que a gasolina já vem com etanol (32% na comum e aditivada desde 1º/08/2026; 25% na premium) e que isso não deve ser somado ali. Quem escolhia 32% ou 35% pensando na lei fazia o app calcular cerca de 10% a mais de consumo. As opções da lista agora dizem "só gasolina" e "só etanol", e o perfil do Uno descreve a gasolina como "Gasolina C (E27–E32)".

### Adicionado
- A gravação de diagnóstico registra o % de etanol, o fator de calibração e o nível do tanque no início de cada viagem e a cada mudança durante a captura. O `tools/trip-report` passa a usar o % gravado em cada viagem quando `--ethanol-pct` não é informado.

## [0.9.0] - 2026-10-26

### Adicionado
- **Escuta passiva da rede CAN** com Arduino Uno + MCP2515, para mapear o que os módulos da carroceria transmitem (tanque, hodômetro, setas, portas):
  - firmware em `firmware/arduino-can-listen`: modo **Listen-Only** do MCP2515, em que o chip não transmite nada à rede; para se o modo não for confirmado; 50 kbit/s com busca das outras velocidades;
  - ferramenta `tools/can-capture`: grava pela USB com marcas de evento (Enter) e mostra o resumo por ID, o antes/depois e o que muda em volta de cada marca;
  - guia de ligação e roteiro em `docs/can-escuta.md`.
- **Layout para tablet e celular deitado** (a partir de 840 px de largura): Detalhes, Abastecimentos e Histórico em duas colunas; Ajustes com os cartões em duas colunas; formulário de abastecimento sempre à vista em telas altas. No celular em pé nada muda.
- `CONTRIBUTING.md` e modelos de issue: problema, perfil de veículo novo e sugestão.
- **Identidade Eletro Info Tecnologia:**
  - ícone novo do app com o emblema `[EI]` da Eletro Info em branco sobre o vermelho da marca, no formato adaptativo (redondo, quadrado ou o da Xiaomi, conforme o celular) e com versão monocromática para os ícones temáticos do Android 13+; vale também para o Android Auto;
  - ícone da notificação com o mesmo emblema, e as notificações com o vermelho da marca.
- **Ajustes → Sobre:** versão e build instalados, quem desenvolve, links para o site, o código-fonte e os relatos de problema, privacidade, licença e componentes de código aberto.
- **Atualizar modelos** no Assistente IA: com a chave colada, o app busca na conta do provedor os modelos de texto disponíveis (OpenAI, Claude, Gemini ou endereço próprio) e mostra uma lista para escolher. Modelos de imagem, voz, vídeo e embeddings ficam de fora. A chave é a única coisa enviada.

### Alterado
- **Consultas ao banco sem travar a tela:** histórico, abastecimentos, exportações, importação do CSV, respostas guardadas e pré-visualizações da IA agora respondem de forma assíncrona. Antes, a tela ficava parada até o banco responder, o que pesava com muitas viagens ou ao analisar uma viagem longa. Também evita salvar o mesmo abastecimento duas vezes com toques repetidos.
- **Ferramentas de build atualizadas:**
  - Android Gradle Plugin 9.4.1, com o Kotlin embutido no AGP;
  - Gradle 9.8.2, Kotlin 2.4.21 e KSP 2.3.12;
  - compila com o **SDK 37**; o `targetSdk` continua 36, então o comportamento do app no celular não muda.
- **Build em Kotlin DSL** (`*.gradle.kts`), com as versões centralizadas em `gradle/libs.versions.toml`. Some a sintaxe Groovy que deixaria de funcionar no Gradle 10.
- **Bibliotecas:** core 1.19.1, activity 1.13, fragment 1.9.1, lifecycle 2.11, webkit 1.18, Room 2.8.5, play-services-location 21.4, coroutines 1.11, kotlinx-serialization 1.12, Robolectric 4.17 e androidx.test 1.7/1.3. Cobre os PRs #1–#4 do Dependabot.
- Gravação das preferências no formato `edit { }` do androidx (avisos `UseKtx` do lint novo).

### Corrigido
- **Assistente IA travado em "Testando…"/"Consultando a IA…":** a resposta do provedor nunca chegava à tela, por um erro no nome da função JavaScript que recebe o resultado (introduzido na v0.8.0, na divisão da ponte). Valia para o teste de conexão, Explicar com IA, Analisar viagem e Perguntar à IA. Um teste novo confere que toda resposta enviada à tela chama uma função que existe.
- Se o processo que desenha a tela (WebView) travasse ou fosse encerrado pelo Android por falta de memória, por exemplo com o painel aberto por horas, o app inteiro fechava. Agora a tela é recriada e a captura em segundo plano continua.

## [0.8.1] - 2026-10-26

Primeira versão pública do repositório.

### Alterado
- Dados pessoais retirados dos testes e da documentação. Coordenadas, postos, datas e horários de viagem e leituras do hodômetro viraram valores genéricos ou fictícios. Litros, distâncias e consumos reais continuam os mesmos, então todas as contas e testes valem igual.
- CI: `actions/checkout` 7, `actions/setup-java` 6, `actions/upload-artifact` 7 e `gradle/actions` 6.

## [0.8.0] - 2026-10-26

### Adicionado
- **Monitores de prontidão** em Detalhes: quais autodiagnósticos a ECU suporta e se já completaram (catalisador, sonda, sistema de combustível…), dos bytes B–D do `0101`, que o app já lia.
- **Congelamento de quadro da ECU** (modo 02): ao surgir uma falha nova, o app lê uma vez o quadro gravado pela própria ECU. O quadro aparece no histórico de falhas e entra no "Explicar com IA". É só consulta.
- **Calibração do consumo** em Abastecimentos:
  - compara litros reais com o estimado pelo app em cada intervalo entre tanques cheios (integral do consumo gravado no período);
  - sugere um fator de correção, aplicado por veículo com um toque;
  - ignora intervalos com diferença acima de 25%.
- **Respostas da IA guardadas:** a análise de uma viagem e a explicação de uma falha ficam salvas e reabrem sem consultar de novo; há um botão "Consultar de novo".
- **Backup completo** em Ajustes:
  - gera um .zip com banco, ajustes e perfis importados; a chave de IA não entra;
  - restaurar migra backups de versões anteriores e recusa os de versões mais novas.
- Documentação: [guia de perfil de veículo](docs/criar-perfil.md), [teste do Android Auto](docs/android-auto.md), [resumo em inglês](README.en.md) e imagens dos temas no README.

### Alterado
- **Autonomia no painel:**
  - usa o consumo real medido nos abastecimentos;
  - com a captura parada, mostra o último nível salvo do tanque;
  - sem nível conhecido, sugere registrar um abastecimento.
- A estimativa do app em cada intervalo de Abastecimentos vem da telemetria do período, e não mais da viagem inteira, que distorcia quando uma viagem cruzava vários abastecimentos.
- **Banco de dados v3:** coluna do congelamento de quadro da ECU e tabela de respostas da IA. A migração preserva tudo.
- **Código:**
  - a ponte JavaScript foi dividida em cinco objetos por assunto (pacote `bridge`);
  - a tela foi dividida em `app-*.js`, carregados em ordem;
  - `MainActivity` caiu de 1.158 para ~500 linhas.
- **APK de release otimizado pelo R8** (de ~5,4 MB para ~1 MB). O código do app é mantido inteiro e só as bibliotecas são enxugadas.
- Dependências atualizadas até o limite do SDK de compilação 35: core 1.16, activity 1.10, fragment 1.8.9, webkit 1.14, Car App 1.7, Room 2.7. O salto para o SDK 36 fica para depois.
- Android Auto: a lista de hosts aceitos no release passou a ser do próprio app (antes usava um recurso privado da biblioteca).

### Testes
- Migração do banco v1 → v3 com SQLite real (Robolectric), backup de ponta a ponta, tela do Android Auto (biblioteca oficial de testes), contrato entre a tela e as pontes nativas, checagens estáticas da tela (ids e nomes repetidos) e paridade do cálculo de consumo entre o app e `tools/trip-report`.
- CI: testes Python da ferramenta e job **smoke**, que abre num emulador o APK otimizado.

### Corrigido
- Os monitores de prontidão não apareciam: o id e o nome da função coincidiam com os do cartão "Pronto para viajar". O defeito foi achado pelos novos testes da tela.

## [0.7.1] - 2026-10-26

### Segurança
- Links externos (como o mapa no histórico de falhas) abriam **dentro** da WebView do app, onde a ponte nativa fica visível para qualquer página carregada. Agora só as páginas do próprio app ficam na WebView: links externos abrem no navegador ou no app de mapas, e uma navegação inesperada volta para o painel.

## [0.7.0] - 2026-10-26

### Adicionado
- **Assistente IA → Analisar viagem** (botão **Analisar com IA** em cada viagem do histórico):
  - o celular resume a viagem: tempos em movimento e parado, faixas de velocidade e de rotação, tempo em cada marcha estimada, consumo em até 8 trechos, temperaturas, tensão e falhas;
  - a IA comenta o consumo, a condução, a saúde do motor e dá dicas;
  - não envia coordenadas, horário nem VIN.
- **Assistente IA → Perguntar à IA** (Histórico): conversa livre sobre o carro, com sugestões de perguntas.
  - A IA recebe um resumo do histórico: viagens (data sem horário), abastecimentos sem nome do posto nem observações, consumo real, gastos por mês e falhas.
  - A conversa guarda as últimas 6 mensagens.
- **Confirmação por tipo de envio:** antes do primeiro envio de cada tipo (falha, viagem, pergunta), o app mostra o texto exato e espera o **Enviar**. O lado nativo recusa o envio sem essa confirmação.

## [0.6.1] - 2026-10-26

### Adicionado
- **Console → Identificar adaptador:** roda só comandos internos do adaptador (`ATI`, `AT@1`, `AT@2`, `ATPPS`, `ATCSM1`, `STI`, `ATRV`), nada para o carro. Diz se o ELM327 é clone, comparando a versão que ele declara com os comandos que ele conhece (a v1.5 nunca existiu, e o `ATCSM` existe desde a v1.4), ou se é um chip STN (OBDLink). O resultado fica no histórico do console.

## [0.6.0] - 2026-10-26

### Adicionado
- **Assistente IA (opcional)**, em *Ajustes → Assistente IA*: explica códigos de falha com a IA escolhida (OpenAI, Claude, Gemini ou qualquer serviço compatível com o formato OpenAI). Aparece como **Explicar com IA** nas falhas ativas e no histórico.
  - A chave de API fica cifrada com o Android Keystore e aparece mascarada.
  - Só saem do celular o veículo, o motor, o código e as leituras do momento da falha, nunca GPS, trajeto, horário ou VIN.
  - Antes do primeiro envio, o app mostra o texto exato que vai sair.
  - Só funciona com internet. Sem chave ou sem conexão, o resto do app não muda.

### Alterado
- O app passa a declarar as permissões `INTERNET` e `ACCESS_NETWORK_STATE`, usadas só pelo assistente IA.

## [0.5.2] - 2026-10-26

### Adicionado
- **Abastecimentos → Importar:** botão **Escolher arquivo .csv**, que carrega o arquivo do celular na caixa de importação para conferir antes de importar. Também há a opção **Substituir todos os abastecimentos pelos do CSV**: apaga os registros só depois de validar o arquivo inteiro, numa única transação.

## [0.5.1] - 2026-10-26

### Corrigido
- **Abastecimentos:** o campo de data e hora ficava parado no horário do registro anterior. Um abastecimento registrado horas depois saía com o horário velho e não acertava o tanque. Agora o campo acompanha o relógio até ser editado.
- **Etanol no tanque:** o controle deslizante de Ajustes trocou de lugar com uma lista. Arrastar a página podia mudar o % sem querer: na volta da viagem de teste, o app calculou 100% de etanol e estimou 42% a mais de combustível.

### Adicionado
- Abastecimento registrado na hora acerta o nível do tanque (cheio = capacidade; parcial = soma os litros) e, em carro flex, o **% de etanol da mistura**, ponderado pelo volume. A tela informa o resultado ("Tanque: 48,0 L · etanol 0%").
- Ajustes → Nível atual acompanha a estimativa do tanque com a captura rodando.

## [0.5.0] - 2026-10-24

### Adicionado
- **Console da rede** (*Ajustes → Console da rede*): tela tipo terminal que **escuta por 60 s** a rede CAN dos pinos 6/14, em **modo silencioso** (ATCSM1): nada é enviado ao carro, e a escuta é cancelada se o adaptador não aceitar esse modo. Acha a velocidade da rede sozinho (500 a 33,3 kbps) ou usa a escolhida e termina com um resumo por ID dos bytes que variaram. Cada escuta fica no **histórico** (ver, exportar .gz, apagar) como `diag_<data>_console-escuta.jsonl`. Objetivo: comparar uma gravação antes e outra depois de abastecer para achar o nível do tanque.
- Com o console em uso, a captura não inicia (o adaptador atende uma conexão por vez).

## [0.4.0] - 2026-10-24

### Adicionado
- **Aba Abastecimentos:** registro de cada abastecimento (data, hodômetro, litros, valor, preço por litro, combustível, tanque cheio, posto) com **consumo real** entre tanques cheios, **custo por km**, gasto do mês, comparação com o consumo estimado pelo app e ponto de equilíbrio **etanol × gasolina** medido no carro.
- Tanque cheio registrado na hora acerta o nível estimado do tanque e o hodômetro do app.
- **Exportar/Importar CSV** de abastecimentos.
- `tools/trip-report --fuel-csv`: calibração do consumo intervalo a intervalo a partir do CSV exportado.

### Alterado
- Banco de dados na versão 2 (tabela de abastecimentos); a migração preserva viagens, telemetria e falhas.

## [0.3.2] - 2026-10-24

### Corrigido
- Consumo do Fiat Uno calibrado com três abastecimentos reais de tanque cheio (901 km, 69,57 L): o app subestimava o consumo em ~19% (mostrava ~16 km/l; real 12,5–13,2 km/l). `volumetric_efficiency` 0,80 → 0,99.
- Distância sem GPS: novo `obd_speed_factor` no perfil (Uno = 1,026), para bater com o hodômetro do carro.
- `tools/trip-report`: o período de calibração agora recorta a gravação segundo a segundo.

### Adicionado
- *Ajustes → Hodômetro do carro*: com o km do painel informado, o "Total" dos temas acompanha o hodômetro real.

## [0.3.1] - 2026-10-24

### Corrigido
- Painel: números grandes sem dado apareciam como retângulos; agora um traço fino e esmaecido.
- Painel: o tempo da viagem continuava contando depois de encerrar a captura.
- Painel: os dois botões "AUTO" do rodapé agora se chamam **Telas auto** (troca automática de tela) e **Luz auto/dia/noite**.
- Tema Minimal em retrato: campos maiores e distribuídos na altura da tela.

## [0.3.0] - 2026-10-24

### Adicionado
- **Painel de instrumentos** na aba *Painel*, com três temas trocáveis (Minimal, Cápsula e HUD neon), modo dia/noite e três telas de seis campos (Estrada, Motor, Viagem) com troca por toque, deslize ou automática. O painel anterior passa para a aba *Detalhes*.
- **Modo suporte do carro:** celular na horizontal com o Painel aberto → tela cheia; Painel aberto durante a captura → tela sempre ligada.
- Hodômetro do app ("Total" nos temas): soma das distâncias das viagens gravadas.
- `tools/trip-report`: recálculo das viagens a partir das gravações de diagnóstico (relatório, calibração do consumo por abastecimento e trecho para o protótipo).
- `tools/painel-preview`: protótipo dos temas com simulador ou trecho de viagem real.

### Problemas conhecidos
- Consumo, média e autonomia ainda são estimativas: a calibração (`volumetric_efficiency`) depende dos dados de abastecimento.
- No Fiat Uno a sonda pré-catalisador não é confiável (campo "Sonda" mostra "--").
- Painel ainda não testado em celular; o Android Auto continua com a grade simples.

## [0.2.7] - 2026-10-24

### Corrigido
- Retomada da viagem só depois de **desconexões automáticas** (ignição desligada, Bluetooth caiu, inatividade sem resposta, app reiniciado pelo sistema). Encerrar à mão (*Encerrar viagem* no app, na notificação ou no Android Auto, ou *Encerrar agora* da inatividade) faz a próxima captura começar uma viagem nova.

## [0.2.6] - 2026-10-24

Captura mais robusta e contínua, a partir da viagem de ida (9 sessões separadas por pausas de 0,3 a 18 min).

### Adicionado
- **Retomada da viagem:** uma captura que começa até 1 hora depois do fim da anterior continua a mesma viagem (totais, histórico, CSV/GPX) e o mesmo arquivo de diagnóstico, inclusive quando o sistema reinicia o app. Intervalo ajustável (30 min a 12 h, ou nunca).
- Tempo de inatividade ajustável em *Ajustes → Captura*: 5, 15 ou 30 min, ou nunca (padrão 15 min; antes, 5 min fixos).
- Checklist **Pronto para viajar** em *Ajustes*: Bluetooth, adaptador, notificações, localização, localização "o tempo todo", bateria sem restrições e gatilho do carro, com botão de correção.
- Alerta **"GPS sem sinal"** quando o carro anda sem posição por mais de 2 min.
- Gravação de diagnóstico: bateria, carregamento, temperatura, tela e restrições de energia do celular a cada 10 s; eventos `resume`, `gps_lost` e `gps_ok`.

### Alterado
- Varredura de diagnóstico da ECU uma vez por dia por veículo (cada início ficava ~8 s mais lento).
- GPS a cada 2 s em vez de 1 s (a velocidade instantânea vem da ECU), para poupar bateria.

## [0.2.5] - 2026-10-24

Ajustes a partir da primeira viagem gravada (Fiat Uno Vivace, ~900 km, ISO 14230-4 KWP FAST).

### Corrigido
- Perfil do Uno: avanço de ignição (sem o deslocamento SAE de −64° nesta ECU) e STFT (byte com sinal centrado em zero) decodificados corretamente; LTFT (0107) e sonda pré-catalisador (0114) deixaram de ser lidos por não serem confiáveis nesta ECU.
- Consumo negativo e 106 alertas falsos de mistura causados pelos trims mal decodificados; o cálculo de consumo agora limita a correção a ±30%.
- Borboleta normalizada para 0–100% (a ECU informa 11–87%), o que faz o alerta de marcha lenta funcionar.
- Captura iniciada antes da ignição desistia em ~1 min com o motivo "adaptador inacessível": agora espera a ignição por até 5 min ("ignição não detectada").
- Reconexão após queda no meio da viagem: 6 tentativas em vez de 3 (o adaptador reinicia na partida do motor).

### Alterado
- Leituras do Uno redistribuídas para a linha K (~5 leituras/s): RPM, velocidade e MAP na faixa rápida (~0,85 s em vez de ~1,8 s), demais a cada 5 s, diagnóstico a cada 30 s.
- `ATSPA5`: tenta KWP FAST primeiro (conexão em ~1 s em vez de ~5 s).
- Relações de marcha medidas no perfil do Uno, ativando a indicação da marcha engatada.

### Adicionado
- Pedido de localização "o tempo todo", com aviso no painel: uma captura iniciada em segundo plano perdeu o GPS após 24 s.
- Botão para os ajustes do app, com orientação para desativar a economia de bateria em aparelhos Xiaomi.
- Dados reais da ECU em `docs/veiculos/uno-vivace-7gf.md`.

## [0.2.4] - 2026-10-23

### Corrigido
- **Perfil do Fiat Uno Vivace não conectava à ECU**: forçava CAN (`ATSP6`), mas pelo manual a IAW 7GF fala pela linha K (pino 7 do conector OBD). Agora usa busca automática (`ATSP0`) e o protocolo real é lido com `ATDPN`; tempo de busca de 12 s.

### Adicionado
- Descrições dos códigos de falha no perfil (`dtc_descriptions`), exibidas no painel, no histórico de falhas e na notificação de nova falha. O perfil do Uno traz os 26 códigos do manual.
- Alerta de marcha lenta fora do normal no perfil do Uno (especificado 815 ± 50 rpm).
- `docs/veiculos/uno-vivace-7gf.md` com as especificações técnicas do veículo.

## [0.2.3] - 2026-10-23

### Adicionado
- *Histórico*: botão **Apagar** em cada viagem e **Apagar todo o histórico** (viagens, telemetria e falhas registradas), com confirmação. A viagem em andamento é preservada.
- Aviso no painel quando as notificações do app estão desativadas, com botão que abre a configuração do Android.

### Alterado
- Notificação fixa da captura no estilo Radarbot: "Universal OBD em execução", cronômetro da viagem, dados ou estado da conexão, ações **Abrir** e **Encerrar viagem**, visível na tela de bloqueio e com ícone na barra de status (novo canal de prioridade normal, sem som).

## [0.2.2] - 2026-10-23

### Corrigido
- O botão **Apagar** das gravações de diagnóstico não fazia nada, e mensagens do painel (erros de exportação CSV/GPX/diagnóstico, troca de perfil) não apareciam: sem `WebChromeClient` o WebView ignorava `alert()`/`confirm()`. Agora aparecem como diálogos nativos.

## [0.2.1] - 2026-10-23

### Adicionado
- *Ajustes → Bluetooth*: seletor com os dispositivos já pareados no celular (nome e MAC) para escolher o adaptador OBD, e caixas de seleção para marcar os dispositivos-gatilho (ex.: multimídia do carro). Os campos de texto continuam disponíveis para nomes/MACs digitados; "Automático" usa os nomes do perfil (`OBDII`, `OBD2`...).

## [0.2.0] - 2026-10-23

Primeira versão compilada e testada em JVM: simulador de ELM327, correções de protocolo e de queda de ignição, exportação CSV/GPX, gravação de diagnóstico para testes em veículo, CI e releases assinados.

### Adicionado
- **Gravação de diagnóstico** (*Ajustes → Gravação de diagnóstico*): um arquivo JSON Lines por captura em `<filesDir>/diagnostics`, exportável em `.gz` pelo menu de compartilhar. Registra:
  - cada comando ao ELM327 com a resposta bruta, a latência e timeouts/erros (`LoggingTransport`);
  - uma varredura única da ECU no início (`ATI`, `AT@1`, `ATDP`, todos os PIDs do modo 01 anunciados, VIN/calibração do modo 09 e DTCs);
  - eventos de conexão, energia, alertas, DTCs, PIDs desativados e erros, além de um retrato do estado a cada 1 s (leituras, consumo, marcha, GPS).

  Falhas de disco desativam só a gravação; limite de 1 GiB por sessão; arquivos com mais de 30 dias são apagados. Falhas fatais do app viram `crash_<data>.txt` na mesma pasta. Indicador `● REC` no painel.
- **Releases automáticos** (`.github/workflows/release.yml`): a tag `vX.Y.Z` gera o APK assinado e publica em GitHub Releases com as notas do CHANGELOG; valida tag × `versionName`, seção do CHANGELOG e secrets. `v0.*` sai como *pre-release*.
- `scripts/criar-chave-release.sh`: cria a chave de release fora do repositório e mostra os secrets a cadastrar no GitHub.
- **Chave de debug fixa** (`app/debug.keystore`): APKs de debug do CI e de qualquer máquina atualizam uns aos outros sem desinstalar o app (o que apagaria viagens e ajustes).
- Assinatura de release configurável por variáveis de ambiente ou `~/.gradle/gradle.properties` (`RELEASE_STORE_FILE`, `RELEASE_STORE_PASSWORD`, `RELEASE_KEY_ALIAS`, `RELEASE_KEY_PASSWORD`); a chave nunca entra no repositório.
- **Exportação de viagens** (aba *Histórico*, botões CSV e GPX), compartilhada pelo menu do Android via `FileProvider`:
  - CSV RFC 4180 com toda a telemetria da viagem; as saídas extras do perfil viram colunas;
  - GPX 1.1 com o trajeto (segmentos quebrados em falhas de GPS > 30 s), RPM/velocidade/temperatura/consumo nas extensões `obd:` e as falhas (DTCs) como waypoints.
- **CI no GitHub Actions** (`.github/workflows/ci.yml`): testes de unidade, lint e APK de debug em todo push no `master` e em PRs; relatórios e APK ficam como artefatos da execução.
- **Simulador de ELM327 em JVM** (`app/src/test/.../obd/sim/Elm327Simulator.kt`): comandos AT, modo 01 a partir de um estado de veículo, bitmaps de PIDs suportados, DTCs CAN (multi-frame ISO-TP) e K-Line, e falhas injetáveis (latência, timeout, `?`, `BUFFER FULL`, ignição desligada, PIDs mudos).
- `CommandQueueSimulatorTest`: 13 cenários do escalonador em tempo virtual (`kotlinx-coroutines-test`), entre eles saturação do adaptador, modo ocioso, queda de ignição, adaptador travado e clones sem sufixo de contagem.
- Interface `ElmTransport`: a `CommandQueue` não depende mais do `BluetoothSerialManager`.
- Gradle wrapper (`gradlew`, `gradle-wrapper.jar`) e esquema exportado do Room (`app/schemas/`), base para futuras migrações.

### Corrigido
- Ignição desligada por poucos segundos (motor apagou, partida) desativava RPM, velocidade, TPS e MAP pelo resto da viagem. Agora o contador de `NO DATA` só desativa um PID se a ECU continua respondendo aos outros.
- Com a ignição desligada e o adaptador energizado, a viagem nunca terminava por silêncio da ECU: o `NO DATA` dos modos 03/07 era contado como resposta e ainda apagava a lista de DTCs da tela.
- Projeto compila pela primeira vez: removido `conflate()` sobre `StateFlow` (deprecado com nível de erro no kotlinx.coroutines 1.9) em `MainActivity` e `TelemetryScreen`.
- Respostas K-Line (ISO 9141/KWP2000) que começam com `BUS INIT: ...OK` eram classificadas como `UNABLE_TO_CONNECT`, impedindo a conexão com o perfil genérico.
- Com busca automática de protocolo (`ATSP0`) o app tratava todo veículo como não-CAN e decodificava DTCs errados (o byte de contagem virava parte do código). O protocolo real agora é lido com `ATDPN` após o `0100`.
- Erro fatal do lint `InvalidFragmentVersionForActivityResult`: dependência explícita de `androidx.fragment:fragment-ktx:1.8.5`.

## [0.1.0] - 2026-10-14

Primeira versão funcional da arquitetura: captura OBD2 em segundo plano, caixa preta em SQLite, Android Auto e perfis de veículo em JSON.

### Adicionado
- **Projeto Android** (Kotlin, Gradle 8.9, AGP 8.7.3, minSdk 26, targetSdk 35), pacote `com.universal.obddashboard`.
- **Perfis JSON agnósticos** (`ProfileParser.kt`): validação na carga, esteiras configuráveis, papéis semânticos (`roles`), PIDs com múltiplas saídas e comandos de fallback; importação de perfis pelo usuário em `<filesDir>/profiles`.
- **Avaliador de fórmulas** compilado para AST: aritmética, operações de bits, comparações, `&&`/`||`, ternário e funções (`abs`, `min`, `max`, `clamp`, `signed8`, `signed16`...).
- **Parser ELM327** (`ElmProtocol.kt`): respostas com ou sem espaços, multi-frame ISO 15765-4, classificação de erros (`NO DATA`, `BUFFER FULL`, `UNABLE TO CONNECT`...), leitura `ATRV` e decodificação de DTC (modos 03/07/0A).
- **Transporte Bluetooth SPP** (`BluetoothSerialManager.kt`) com um comando em voo e fallback de canal RFCOMM para clones.
- **Escalonador de três esteiras** (`CommandQueue.kt`) por prazo mais antigo (EDF): alta (100 ms), média (1,5 s) e sentinela de diagnóstico (10 s); descoberta de PIDs suportados, sufixo de contagem de respostas e modo ocioso.
- **Serviço em primeiro plano** (`ObdForegroundService.kt`) com Partial WakeLock, GPS Fused Location, reconexão, detecção de ignição desligada (silêncio da ECU) e máquina de estados de inatividade (5 min parado → confirmação → encerramento).
- **Início/fim automáticos** por Bluetooth (`AutoDisconnectReceiver.kt`), por dispositivos-gatilho extras e pela sessão do Android Auto.
- **Métricas derivadas** (`TelemetryEngine.kt`): consumo por speed-density ou MAF com correção de fuel trims e mistura flex, nível estimado do tanque, indicador de troca de marcha e alertas com debounce.
- **Caixa preta Room**: tabelas `trips`, `telemetry_log` (amostra a cada 2 s) e `diagnostic_trouble_codes` com freeze frame e coordenadas GPS.
- **Android Auto** (`DashboardCarAppService.kt`, `TelemetryScreen.kt`): grade com RPM, velocidade, temperatura, consumo, tensão e alertas; avisos de alertas críticos na tela do carro.
- **Painel web local** (`assets/web`) via WebView: mostradores, sensores, histórico de viagens e falhas, ajustes de perfil, combustível e Bluetooth.
- **Perfil `fiat_uno_vivace_7gf.json`** (Magneti Marelli IAW 7GF, CAN 11-bit 500 kbps): redline 6250 RPM, faixas térmicas 87/97/103/105 °C, troca econômica 14,8/28,2/43,8/61,4 km/h, tanque de 48 L e 12 alertas.
- **Perfil `generic_obd2.json`** com busca automática de protocolo e PIDs SAE J1979.
- **Testes de unidade** do núcleo (`ObdCoreTest.kt`).
- `CHANGELOG.md` e seção de versionamento no README.

### Alterado
- Formato do perfil do Uno em relação ao rascunho inicial: campos de alerta fixos (`alert_redline`, `alert_fan1`, `alert_low`...) substituídos pela lista genérica `alerts[]` com condições; `ATS0` e `ATAT1` adicionados aos comandos de inicialização.

### Problemas conhecidos
- Projeto ainda não compilado nem testado em dispositivo/veículo.
- Um ELM327 via SPP responde ~10–25 req/s; a esteira de 100 ms roda no melhor esforço.
- `volumetric_efficiency` e `gear_kmh_per_1000rpm` do perfil do Uno precisam de calibração no carro.
- A categoria `IOT` do Android Auto exige "Fontes desconhecidas" para teste e pode não ser aceita na Play Store.
- O `gradle-wrapper.jar` não está no repositório (rode `gradle wrapper` uma vez).

[Não lançado]: https://github.com/AlanMartines/Universal-OBD-Dashboard/compare/v0.9.2...HEAD
[0.9.2]: https://github.com/AlanMartines/Universal-OBD-Dashboard/compare/v0.9.1...v0.9.2
[0.9.1]: https://github.com/AlanMartines/Universal-OBD-Dashboard/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/AlanMartines/Universal-OBD-Dashboard/compare/v0.8.1...v0.9.0
[0.4.0]: https://github.com/AlanMartines/Universal-OBD-Dashboard/compare/v0.3.2...v0.4.0
[0.3.2]: https://github.com/AlanMartines/Universal-OBD-Dashboard/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/AlanMartines/Universal-OBD-Dashboard/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/AlanMartines/Universal-OBD-Dashboard/compare/v0.2.7...v0.3.0
[0.2.7]: https://github.com/AlanMartines/Universal-OBD-Dashboard/compare/v0.2.6...v0.2.7
[0.2.6]: https://github.com/AlanMartines/Universal-OBD-Dashboard/compare/v0.2.5...v0.2.6
[0.2.5]: https://github.com/AlanMartines/Universal-OBD-Dashboard/compare/v0.2.4...v0.2.5
[0.2.4]: https://github.com/AlanMartines/Universal-OBD-Dashboard/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/AlanMartines/Universal-OBD-Dashboard/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/AlanMartines/Universal-OBD-Dashboard/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/AlanMartines/Universal-OBD-Dashboard/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/AlanMartines/Universal-OBD-Dashboard/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/AlanMartines/Universal-OBD-Dashboard/releases/tag/v0.1.0
