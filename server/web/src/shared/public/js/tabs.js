/* Abas com endereço: #historico, #percurso… abre direto na aba e o voltar do navegador funciona.
   Sub-abas: uma lista data-tabs dentro do painel de outra aba (ex.: Consumo → Resumo | Abastecimentos). O endereço
   é sempre o da sub-aba aberta; ao abrir uma sub-aba pelo endereço, a aba de fora abre junto. data-hash-alias
   (separados por espaço) mantém endereços antigos: #relatorios leva ao Resumo. */
(function () {
  'use strict';

  function botoes() { return document.querySelectorAll('[data-tabs] [data-bs-toggle="tab"][data-hash]'); }
  function porHash(hash) {
    if (!hash) return null;
    var lista = botoes();
    for (var i = 0; i < lista.length; i += 1) {
      var b = lista[i];
      if (b.dataset.hash === hash || (b.dataset.hashAlias || '').split(/\s+/).indexOf(hash) >= 0) return b;
    }
    return null;
  }
  /** A aba de fora: a que abre o painel onde a sub-aba está. */
  function pai(b) {
    var pane = b.parentElement && b.parentElement.closest('.tab-pane');
    if (!pane || !pane.id) return null;
    return document.querySelector('[data-bs-toggle="tab"][data-bs-target="#' + pane.id + '"]');
  }
  function painel(b) {
    var alvo = b.getAttribute('data-bs-target');
    return alvo ? document.querySelector(alvo) : null;
  }
  /** Sub-abas abertas dentro do painel da aba (só o primeiro nível). */
  function subAtivas(b) {
    var p = painel(b);
    if (!p) return [];
    return Array.prototype.filter.call(p.querySelectorAll('[data-tabs] [data-bs-toggle="tab"].active'), function (s) {
      return pai(s) === b;
    });
  }
  /** Endereço de uma aba: o da sub-aba aberta dentro dela, se houver. */
  function hashDe(b) {
    var sub = subAtivas(b).filter(function (s) { return s.dataset.hash; })[0];
    return sub ? hashDe(sub) : b.dataset.hash;
  }
  function visivel(b) {
    for (var x = pai(b); x; x = pai(x)) if (!x.classList.contains('active')) return false;
    return true;
  }
  /** Abre a aba e, se ela for uma sub-aba, as de fora (de dentro para fora: o endereço termina no lugar certo). */
  function mostrar(b) {
    if (!b || !window.bootstrap) return;
    for (var x = b; x; x = pai(x)) window.bootstrap.Tab.getOrCreateInstance(x).show();
  }

  botoes().forEach(function (b) {
    b.addEventListener('shown.bs.tab', function () {
      if (!visivel(b)) return;
      var hash = '#' + hashDe(b);
      if (window.location.hash !== hash) history.replaceState(null, '', hash);
      // As sub-abas já abertas aparecem agora: avisa os gráficos e mapas delas (eles só têm tamanho quando aparecem)
      subAtivas(b).forEach(function (s) { s.dispatchEvent(new CustomEvent('shown.bs.tab', { bubbles: true, detail: { reaberta: true } })); });
    });
  });
  function fromLocation() {
    var hash = window.location.hash.slice(1);
    var b = porHash(hash);
    mostrar(b);
    // Endereço antigo de um cartão (ex.: /meus-dados#mfa): a aba abre e a página rola até o cartão
    if (b && b.dataset.hash !== hash) {
      var alvo = document.getElementById(hash);
      if (alvo && !alvo.classList.contains('tab-pane')) setTimeout(function () { alvo.scrollIntoView({ block: 'start' }); }, 200);
    }
  }
  window.addEventListener('hashchange', fromLocation);
  fromLocation();

  /*
   * "Mais": as abas que não cabem na largura (celular, ou tela estreita com o menu aberto) vão para um menu.
   * Os botões de verdade continuam os mesmos (só ficam escondidos); o menu só os aciona. Se a aba aberta
   * estiver no menu, o "Mais" mostra o nome dela; se uma escondida tiver aviso (falha ativa, manutenção
   * vencida), o "Mais" ganha um ponto vermelho.
   */
  document.querySelectorAll('[data-tabs]').forEach(function (list) {
    var mais = list.querySelector('[data-tabs-mais]');
    if (!mais) return;
    var menu = mais.querySelector('[data-tabs-menu]');
    var rotulo = mais.querySelector('[data-tabs-mais-rotulo]');
    var toggle = mais.querySelector('[data-bs-toggle="dropdown"]');
    var itens = Array.prototype.filter.call(list.children, function (li) { return li !== mais; });
    list.classList.add('tabs-mais-pronto');

    function cabe() {
      var limite = list.getBoundingClientRect().right + 1;
      return Array.prototype.every.call(list.children, function (li) {
        return li.hidden || li.classList.contains('tab-extra') || li.getBoundingClientRect().right <= limite;
      });
    }
    function botaoDe(li) { return li.querySelector('[data-bs-toggle="tab"]'); }

    function montarMenu() {
      menu.replaceChildren();
      var aviso = false;
      var ativoNoMenu = null;
      itens.forEach(function (li) {
        if (!li.classList.contains('tab-extra')) return;
        var b = botaoDe(li);
        if (!b) return;
        var item = document.createElement('button');
        item.type = 'button';
        item.className = 'dropdown-item d-flex align-items-center gap-2' + (b.classList.contains('active') ? ' active' : '');
        Array.prototype.forEach.call(b.childNodes, function (n) { item.appendChild(n.cloneNode(true)); });
        item.addEventListener('click', function () { if (window.bootstrap) window.bootstrap.Tab.getOrCreateInstance(b).show(); });
        var entrada = document.createElement('li');
        entrada.appendChild(item);
        menu.appendChild(entrada);
        if (b.querySelector('.badge.text-bg-danger, .badge.text-bg-warning')) aviso = true;
        if (b.classList.contains('active')) ativoNoMenu = b;
      });
      rotulo.textContent = ativoNoMenu ? ativoNoMenu.textContent.trim() : 'Mais';
      toggle.classList.toggle('active', Boolean(ativoNoMenu));
      toggle.classList.toggle('tabs-mais-aviso', aviso && !ativoNoMenu);
    }

    function arrumar() {
      itens.forEach(function (li) { li.classList.remove('tab-extra'); });
      mais.hidden = true;
      if (!cabe()) {
        mais.hidden = false;
        var i = itens.length - 1;
        for (; i > 0 && !cabe(); i -= 1) itens[i].classList.add('tab-extra');
        montarMenu();
        // O "Mais" pode ter ganhado o nome da aba aberta (mais largo que "Mais"): manda mais uma para o menu
        for (; i > 0 && !cabe(); i -= 1) { itens[i].classList.add('tab-extra'); montarMenu(); }
      }
      montarMenu();
    }

    var espera = 0;
    window.addEventListener('resize', function () { clearTimeout(espera); espera = setTimeout(arrumar, 120); });
    list.addEventListener('shown.bs.tab', arrumar);
    // As fontes mudam a largura dos rótulos: arruma de novo quando terminam de carregar
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(arrumar);
    arrumar();
  });

  /** Mostra uma aba pelo endereço (ex.: 'historico'), para atalhos de outras partes da página. */
  window.showTab = function (hash) { mostrar(porHash(hash)); };
  /** Mostra um botão de aba (com as abas de fora, se for sub-aba); usado pela paleta "Ir para…". */
  window.showTabButton = mostrar;
}());
