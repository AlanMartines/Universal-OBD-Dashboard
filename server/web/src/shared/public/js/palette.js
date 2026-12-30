/* Paleta de comandos (Ctrl+K ou ⌘K, ou o botão "Ir para…" do menu): procura entre as páginas do menu, as abas
   da página aberta (listas com data-tabs), os botões do cabeçalho dela, qualquer botão ou link marcado com
   data-cmd="Rótulo" (grupo "Ações"; vazio usa o texto do botão) e os comandos fixos (tema e Sair). Tudo montado com createElement e textContent (CSP);
   setas escolhem, Enter abre, Esc fecha. Nada sai do navegador. */
(function () {
  'use strict';

  if (!window.HTMLDialogElement) return;

  function norm(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  }
  function labelOf(el) {
    var l = el.querySelector('.sidebar-label');
    var c = (l || el).cloneNode(true);
    c.querySelectorAll('.badge, .visually-hidden, kbd, [data-live-count]').forEach(function (x) { x.remove(); });
    return (c.textContent || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
  }
  // Ícone do item: cópia do SVG do menu (Tabler) ou a classe do Font Awesome das abas e botões
  function iconOf(el) {
    var svg = el.querySelector('svg.ti');
    if (svg) return function () { var c = svg.cloneNode(true); c.classList.add('cmdk-ico'); return c; };
    var i = el.querySelector('i[class*="fa-"]');
    var cls = (i ? i.className.replace(/\bme-\d\b/g, '').trim() : 'fa-solid fa-arrow-right') + ' fa-fw cmdk-ico';
    return function () { var n = document.createElement('i'); n.className = cls; n.setAttribute('aria-hidden', 'true'); return n; };
  }

  // Itens: lidos na hora de abrir (as abas podem mudar com o "Mais")
  function collect() {
    var items = [];
    var seen = {};
    function add(group, el, run) {
      var label = labelOf(el);
      if (!label || seen[group + label]) return;
      seen[group + label] = true;
      items.push({ group: group, label: label, icon: iconOf(el), key: norm(label + ' ' + group), run: run });
    }
    document.querySelectorAll('[data-tabs] [data-bs-toggle="tab"]').forEach(function (b) {
      add('Nesta página', b, function () {
        // A aba pode estar escondida no "Mais" ou ser uma sub-aba: abre pelo tabs.js (com as de fora), sem depender do clique
        if (window.showTabButton) window.showTabButton(b);
        else if (window.bootstrap) window.bootstrap.Tab.getOrCreateInstance(b).show(); else b.click();
        var list = b.closest('[data-tabs]');
        if (list) list.scrollIntoView({ block: 'nearest' });
      });
    });
    // data-cmd: qualquer botão ou link da página. Se estiver numa aba fechada, abre a aba antes de acionar.
    document.querySelectorAll('[data-cmd]').forEach(function (b) {
      if (b.disabled || b.closest('[hidden]')) return;
      var rotulo = (b.getAttribute('data-cmd') || '').trim();
      var label = rotulo || labelOf(b);
      if (!label || seen['Ações' + label]) return;
      seen['Ações' + label] = true;
      items.push({ group: 'Ações', label: label, icon: iconOf(b), key: norm(label + ' Ações'), run: function () {
        var pane = b.closest('.tab-pane');
        // Sub-aba aberta dentro de uma aba fechada também conta como fechada (o painel dela não aparece)
        if (pane && pane.id && (!pane.classList.contains('active') || pane.offsetParent === null)) {
          var tab = document.querySelector('[data-bs-toggle="tab"][data-bs-target="#' + pane.id + '"]');
          if (tab && window.showTabButton) window.showTabButton(tab);
          else if (tab && window.bootstrap) window.bootstrap.Tab.getOrCreateInstance(tab).show();
        }
        // Dentro de um <details> fechado (ex.: "Editar preços"): abre antes, para o botão aparecer
        for (var det = b.closest('details'); det; det = det.parentElement && det.parentElement.closest('details')) det.open = true;
        if (b.scrollIntoView && !b.closest('.dropdown-menu')) b.scrollIntoView({ block: 'center' });
        b.click();
      } });
    });
    document.querySelectorAll('.page-header-actions a[href], .page-header-actions button:not([disabled])').forEach(function (b) {
      if (b.closest('[hidden]')) return;
      add('Ações', b, function () { b.click(); });
    });
    document.querySelectorAll('#app-sidebar .sidebar-nav a[href]').forEach(function (a) {
      add('Páginas', a, function () { window.location.href = a.href; });
    });
    fixed().forEach(function (it) {
      if (seen[it.group + it.label]) return;
      seen[it.group + it.label] = true;
      items.push(it);
    });
    return items;
  }

  // Comandos fixos: os três temas e Sair (o mesmo formulário do menu, com o token dele)
  function fixedIcon(cls) {
    return function () { var n = document.createElement('i'); n.className = 'fa-solid ' + cls + ' fa-fw cmdk-ico'; n.setAttribute('aria-hidden', 'true'); return n; };
  }
  function fixed() {
    var out = [];
    if (window.appSetTheme) {
      var atual = window.appThemeMode ? window.appThemeMode() : '';
      [['light', 'Tema claro', 'fa-sun'], ['dark', 'Tema escuro', 'fa-moon'], ['auto', 'Tema automático', 'fa-circle-half-stroke']].forEach(function (t) {
        var label = t[1] + (t[0] === atual ? ' (em uso)' : '');
        out.push({ group: 'Comandos', label: label, icon: fixedIcon(t[2]), key: norm(label + ' tema aparencia cor Comandos'), run: function () { window.appSetTheme(t[0]); } });
      });
    }
    var sair = document.querySelector('form[action="/logout"]');
    if (sair) {
      out.push({ group: 'Comandos', label: 'Sair', icon: fixedIcon('fa-right-from-bracket'), key: norm('Sair logout encerrar sessao Comandos'), run: function () {
        if (sair.requestSubmit) sair.requestSubmit(); else sair.submit();
      } });
    }
    return out;
  }

  var dlg;
  var input;
  var list;
  var items = [];
  var shown = [];
  var sel = 0;
  var opener = null;

  function build() {
    dlg = document.createElement('dialog');
    dlg.className = 'cmdk';
    dlg.setAttribute('aria-label', 'Ir para');
    var box = document.createElement('div');
    box.className = 'cmdk-box';
    var top = document.createElement('div');
    top.className = 'cmdk-top';
    var ico = document.createElement('i');
    ico.className = 'fa-solid fa-magnifying-glass';
    ico.setAttribute('aria-hidden', 'true');
    input = document.createElement('input');
    input.type = 'search';
    input.className = 'cmdk-input';
    input.placeholder = 'Ir para… (página, aba ou ação)';
    input.setAttribute('aria-label', 'Procurar');
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-controls', 'cmdk-list');
    input.autocomplete = 'off';
    var esc = document.createElement('kbd');
    esc.textContent = 'Esc';
    top.append(ico, input, esc);
    list = document.createElement('ul');
    list.className = 'cmdk-list';
    list.id = 'cmdk-list';
    list.setAttribute('role', 'listbox');
    box.append(top, list);
    dlg.appendChild(box);
    document.body.appendChild(dlg);

    input.addEventListener('input', function () { sel = 0; render(); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!shown.length) return;
        sel = (sel + (e.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length;
        mark();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        choose(sel);
      }
    });
    // Clique fora da caixa fecha
    dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener('close', function () { if (opener && opener.focus) opener.focus(); });
  }

  function render() {
    var q = norm(input.value).split(/\s+/).filter(Boolean);
    shown = items.filter(function (it) { return q.every(function (w) { return it.key.indexOf(w) >= 0; }); });
    list.replaceChildren();
    var group = '';
    shown.forEach(function (it, i) {
      if (it.group !== group) {
        group = it.group;
        var h = document.createElement('li');
        h.className = 'cmdk-group';
        h.setAttribute('role', 'presentation');
        h.textContent = group;
        list.appendChild(h);
      }
      var li = document.createElement('li');
      li.className = 'cmdk-item';
      li.id = 'cmdk-' + i;
      li.setAttribute('role', 'option');
      var ic = it.icon();
      var tx = document.createElement('span');
      tx.textContent = it.label;
      li.append(ic, tx);
      li.addEventListener('mousemove', function () { if (sel !== i) { sel = i; mark(); } });
      li.addEventListener('click', function () { choose(i); });
      list.appendChild(li);
    });
    if (!shown.length) {
      var none = document.createElement('li');
      none.className = 'cmdk-empty';
      none.textContent = 'Nada encontrado';
      list.appendChild(none);
    }
    mark();
  }

  function mark() {
    list.querySelectorAll('.cmdk-item').forEach(function (li) {
      var on = li.id === 'cmdk-' + sel;
      li.classList.toggle('active', on);
      li.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on) li.scrollIntoView({ block: 'nearest' });
    });
    if (shown.length) input.setAttribute('aria-activedescendant', 'cmdk-' + sel);
    else input.removeAttribute('aria-activedescendant');
  }

  function choose(i) {
    var it = shown[i];
    if (!it) return;
    dlg.close();
    it.run();
  }

  function open() {
    if (!dlg) build();
    if (dlg.open) return;
    opener = document.activeElement;
    items = collect();
    input.value = '';
    sel = 0;
    render();
    dlg.showModal();
    input.focus();
  }

  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      if (dlg && dlg.open) dlg.close(); else open();
    }
  });
  document.querySelectorAll('[data-palette-open]').forEach(function (b) {
    b.addEventListener('click', function () {
      // No celular, fecha o menu antes
      var close = document.querySelector('.app-sidebar .sidebar-close');
      if (close && document.documentElement.classList.contains('sidebar-open')) close.click();
      open();
    });
  });
  window.cmdPalette = { open: open };
}());
