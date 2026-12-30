/* Aba Manutenção: largura da barra da vida do óleo (o valor vem no atributo data-oil-pct, sem estilo embutido) e os
   chips Vencidos | Perto | Todos (parcial {{> periodo}}), que filtram a lista já ordenada por urgência. */
(function () {
  'use strict';

  document.querySelectorAll('[data-oil-pct]').forEach(function (bar) {
    var pct = Math.max(0, Math.min(100, Number(bar.getAttribute('data-oil-pct')) || 0));
    bar.style.width = pct + '%';
  });

  var filtro = document.getElementById('maint-filtro');
  var lista = document.getElementById('maint-lista');
  if (!filtro || !lista || !window.periodo) return;
  var vazio = document.getElementById('maint-vazio');
  function aplicar(v) {
    var vistos = 0;
    lista.querySelectorAll('[data-mt-grupo]').forEach(function (item) {
      var mostra = v === 'todos' || item.dataset.mtGrupo === v;
      item.hidden = !mostra;
      if (mostra) vistos += 1;
    });
    if (vazio) vazio.hidden = vistos > 0;
  }
  aplicar(window.periodo.valor(filtro));
  filtro.addEventListener('periodo', function (e) { aplicar(e.detail.valor); });
})();
