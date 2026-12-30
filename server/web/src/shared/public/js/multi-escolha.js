/* Escolha múltipla compacta (C1, parcial {{> multiEscolha}}): o botão mostra o resumo ("Veículos: 2 de 5") e o menu
   traz as caixas de marcar nativas, mais "Marcar todos" e "Limpar". As caixas continuam no formulário com o mesmo
   name: o envio não muda. Funciona também em caixas que a página acrescenta depois (eventos delegados).
   API: window.multiEscolha.atualizar(el) refaz o resumo de um (ou de todos, sem argumento). */
(function () {
  'use strict';

  function caixas(box) { return box.querySelectorAll('.multi-escolha-lista input[type="checkbox"]'); }
  function rotuloDe(input) {
    var l = input.id ? document.querySelector('label[for="' + input.id + '"]') : null;
    if (!l) l = input.closest('label');
    return l ? l.textContent.replace(/\s+/g, ' ').trim() : input.value;
  }

  function atualizar(box) {
    if (!box) { document.querySelectorAll('[data-multi-escolha]').forEach(atualizar); return; }
    var todas = Array.prototype.filter.call(caixas(box), function (c) { return !c.disabled; });
    var marcadas = todas.filter(function (c) { return c.checked; });
    var rotulo = box.dataset.rotulo || '';
    var texto;
    if (!marcadas.length) texto = box.dataset.vazio || 'nenhum';
    else if (marcadas.length === 1) texto = rotuloDe(marcadas[0]);
    else texto = marcadas.length + ' de ' + todas.length;
    var resumo = box.querySelector('[data-multi-resumo]');
    if (resumo) resumo.textContent = rotulo ? rotulo + ': ' + texto : texto;
    var botao = box.querySelector('.multi-escolha-botao');
    if (botao) {
      botao.setAttribute('title', marcadas.length ? marcadas.map(rotuloDe).join(', ') : (rotulo ? rotulo + ': ' : '') + texto);
      botao.classList.toggle('multi-escolha-com', marcadas.length > 0);
    }
    var todos = box.querySelector('[data-multi-todos]');
    var limpar = box.querySelector('[data-multi-limpar]');
    if (todos) todos.disabled = marcadas.length === todas.length;
    if (limpar) limpar.disabled = !marcadas.length;
  }

  function marcar(box, valor) {
    caixas(box).forEach(function (c) {
      if (c.disabled || c.checked === valor) return;
      c.checked = valor;
      // Quem ouve as caixas (validação, prévia) fica sabendo
      c.dispatchEvent(new Event('change', { bubbles: true }));
    });
    atualizar(box);
  }

  document.addEventListener('change', function (e) {
    var box = e.target.closest && e.target.closest('[data-multi-escolha]');
    if (box) atualizar(box);
  });
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-multi-todos], [data-multi-limpar]');
    if (!b) return;
    var box = b.closest('[data-multi-escolha]');
    if (box) marcar(box, b.hasAttribute('data-multi-todos'));
  });
  // "Limpar" do formulário (type=reset): o navegador desfaz as caixas depois do evento
  document.addEventListener('reset', function (e) {
    setTimeout(function () { e.target.querySelectorAll('[data-multi-escolha]').forEach(atualizar); }, 0);
  });

  window.multiEscolha = { atualizar: atualizar };
  atualizar();
}());
