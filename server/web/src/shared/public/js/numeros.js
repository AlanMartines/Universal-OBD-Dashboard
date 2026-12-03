/*
 * Números no meio de linhas de texto ([data-nums], como a tabela Uso do Resumo): cada valor ganha
 * <span class="num"> com a fonte de telemetria. Palavras, datas, horários e versões ficam como estão.
 * Mesma regra do app (setNum/markNums em app-core.js). Só mexe em nós de texto, nunca monta HTML.
 */
(function () {
  var NUM_RE = /(?<![\p{L}\d/:.,-])(?:R\$\s?)?[+−-]?\d{1,3}(?:\.\d{3})*(?:,\d+)?(?:\d*)(?![\p{L}\d:]|\/\d|,\d|\.\d)/gu;
  function markNums(root) {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        return !n.parentElement || n.parentElement.closest('.num, .no-num, button, input, select, textarea, code, svg')
          ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      },
    });
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(function (n) {
      var t = n.textContent;
      NUM_RE.lastIndex = 0;
      if (!NUM_RE.test(t)) return;
      NUM_RE.lastIndex = 0;
      var frag = document.createDocumentFragment();
      var last = 0;
      var m;
      while ((m = NUM_RE.exec(t))) {
        if (m.index > last) frag.append(t.slice(last, m.index));
        var span = document.createElement('span');
        span.className = 'num';
        span.textContent = m[0];
        frag.append(span);
        last = m.index + m[0].length;
      }
      if (last < t.length) frag.append(t.slice(last));
      n.replaceWith(frag);
    });
  }
  function start() { document.querySelectorAll('[data-nums]').forEach(markNums); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
