/* Notas do projeto, seção Pendente: filtro Em aberto | Feitos | Descartados | Todos (com a contagem em cada um) e
   busca local, sem acento. O tipo vem da cor da etiqueta: verde é feito, escura é descartado, o resto está em aberto.
   Sem script, a lista aparece inteira. */
(function () {
  'use strict';

  var secao = document.getElementById('pendente');
  var barra = secao && secao.querySelector('[data-notas-filtro]');
  var filtro = document.getElementById('pendente-filtro');
  if (!barra || !filtro || !window.periodo) return;
  var busca = document.getElementById('pendente-busca');
  var contagem = document.getElementById('pendente-contagem');
  var vazio = document.getElementById('pendente-vazio');

  function semAcento(t) { return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
  function tipoDe(li) {
    var b = li.querySelector('.badge');
    if (!b) return 'abertos';
    if (b.classList.contains('text-bg-success')) return 'feitos';
    if (b.classList.contains('text-bg-dark')) return 'descartados';
    return 'abertos';
  }
  var itens = Array.prototype.map.call(secao.querySelectorAll('.notas-list > li'), function (li) {
    return { li: li, tipo: tipoDe(li), texto: semAcento(li.textContent) };
  });
  var listas = Array.prototype.slice.call(secao.querySelectorAll('.notas-list'));

  // Contagem em cada escolha (botões e select do celular)
  var conta = { abertos: 0, feitos: 0, descartados: 0, todos: itens.length };
  itens.forEach(function (i) { conta[i.tipo] += 1; });
  filtro.querySelectorAll('.periodo-botoes label, .periodo-select option').forEach(function (el) {
    var v = el.tagName === 'OPTION' ? el.value : (document.getElementById(el.getAttribute('for')) || {}).value;
    if (v in conta) {
      var n = document.createElement('span');
      n.className = 'notas-conta';
      n.textContent = ' ' + conta[v];
      if (el.tagName === 'OPTION') el.textContent = el.textContent + ' (' + conta[v] + ')';
      else el.appendChild(n);
    }
  });

  function aplicar() {
    var tipo = window.periodo.valor(filtro) || 'abertos';
    var termo = semAcento(busca.value.trim());
    var vistos = 0;
    itens.forEach(function (i) {
      var ok = (tipo === 'todos' || i.tipo === tipo) && (!termo || i.texto.indexOf(termo) >= 0);
      i.li.hidden = !ok;
      if (ok) vistos += 1;
    });
    // Grupo sem nenhuma nota à vista: some com o título
    listas.forEach(function (ul) {
      var algum = Array.prototype.some.call(ul.children, function (li) { return !li.hidden; });
      ul.hidden = !algum;
      var titulo = ul.previousElementSibling;
      if (titulo && titulo.tagName === 'H3') titulo.hidden = !algum;
    });
    contagem.textContent = vistos === 1 ? '1 nota' : vistos + ' notas';
    vazio.hidden = vistos > 0;
  }

  barra.hidden = false;
  filtro.addEventListener('periodo', aplicar);
  var espera = 0;
  busca.addEventListener('input', function () { clearTimeout(espera); espera = setTimeout(aplicar, 120); });
  aplicar();
}());
