/* Aba Manutenção: largura da barra da vida do óleo. O valor vem no atributo data-oil-pct (sem estilo embutido). */
(function () {
  'use strict';

  document.querySelectorAll('[data-oil-pct]').forEach(function (bar) {
    var pct = Math.max(0, Math.min(100, Number(bar.getAttribute('data-oil-pct')) || 0));
    bar.style.width = pct + '%';
  });
})();
