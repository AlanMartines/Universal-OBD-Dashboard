/* Barra de período (C5, parcial {{> periodo}}): botões de escolha única que viram um select no celular. A escolha
   vai para o endereço (?periodo=15, ou o parâmetro de data-periodo-param) e vale para todas as barras da página com
   o mesmo parâmetro; ao abrir a página, vem de lá. A cada troca, o contêiner dispara o evento "periodo" com
   detail { valor }.
   API: window.periodo.valor(el) e window.periodo.definir(el, valor[, silencioso]). */
(function () {
  'use strict';

  function radios(box) { return box.querySelectorAll('.periodo-botoes input[type="radio"]'); }
  function tem(box, valor) {
    return Array.prototype.some.call(radios(box), function (r) { return r.value === valor; });
  }
  function valor(box) {
    var r = box.querySelector('.periodo-botoes input[type="radio"]:checked');
    return r ? r.value : (box.querySelector('.periodo-select') || {}).value || '';
  }

  function aplicar(box, v, silencioso) {
    if (!tem(box, v)) return false;
    radios(box).forEach(function (r) { r.checked = r.value === v; });
    var sel = box.querySelector('.periodo-select');
    if (sel) sel.value = v;
    if (!silencioso) box.dispatchEvent(new CustomEvent('periodo', { bubbles: true, detail: { valor: v } }));
    return true;
  }

  function guardar(param, v) {
    if (!param) return;
    try {
      var url = new URL(window.location.href);
      url.searchParams.set(param, v);
      history.replaceState(history.state, '', url.pathname + url.search + url.hash);
    } catch (e) { /* endereço sem suporte: vale só nesta visita */ }
  }

  function definir(box, v, silencioso) {
    if (!aplicar(box, v, silencioso)) return;
    var param = box.dataset.periodoParam;
    guardar(param, v);
    // As outras barras com o mesmo parâmetro acompanham (o período vale entre as abas)
    if (param) {
      document.querySelectorAll('[data-periodo]').forEach(function (outra) {
        if (outra !== box && outra.dataset.periodoParam === param && valor(outra) !== v) aplicar(outra, v, silencioso);
      });
    }
  }

  document.addEventListener('change', function (e) {
    var box = e.target.closest && e.target.closest('[data-periodo]');
    if (!box) return;
    if (e.target.matches('.periodo-select') || (e.target.matches('input[type="radio"]') && e.target.checked)) definir(box, e.target.value);
  });

  // Ao abrir: a escolha do endereço, sem disparar o evento (a página lê com periodo.valor ao começar)
  var params = new URLSearchParams(window.location.search);
  document.querySelectorAll('[data-periodo]').forEach(function (box) {
    var param = box.dataset.periodoParam;
    var v = param ? params.get(param) : null;
    if (v && tem(box, v)) aplicar(box, v, true);
    else {
      var sel = box.querySelector('.periodo-select');
      if (sel) sel.value = valor(box);
    }
  });

  window.periodo = { valor: valor, definir: definir };
}());
