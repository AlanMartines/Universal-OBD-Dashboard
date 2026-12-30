/* Mapa da rede (página do carro): os quadros ficam recolhidos. "Ir para o quadro" abre a aba, abre o quadro e rola
   até ele; o endereço #id-281 faz o mesmo ao abrir a página. "Abrir todos" e "Fechar todos" para ler tudo. */
(function () {
  'use strict';

  var ir = document.getElementById('conf-ir');
  if (!ir) return;

  function abrir(id) {
    var alvo = id && document.getElementById(id);
    if (!alvo || alvo.tagName !== 'DETAILS') return false;
    if (window.showTab) window.showTab('mapa');
    alvo.open = true;
    setTimeout(function () { alvo.scrollIntoView({ block: 'start' }); }, 200);
    return true;
  }

  ir.addEventListener('change', function () {
    if (!ir.value) return;
    if (abrir(ir.value)) history.replaceState(null, '', '#' + ir.value);
  });
  document.querySelectorAll('[data-conf-todos]').forEach(function (b) {
    b.addEventListener('click', function () {
      var abre = b.getAttribute('data-conf-todos') === 'abrir';
      document.querySelectorAll('details.conf-id').forEach(function (d) { d.open = abre; });
    });
  });
  function doEndereco() {
    var h = window.location.hash.slice(1);
    if (/^id-/.test(h)) abrir(h);
  }
  window.addEventListener('hashchange', doEndereco);
  doEndereco();
}());
