/* Aba Resumo: preços do posto no comparativo de combustíveis (qual sai mais barato por km) e gráfico de km/l de cada
   tanque. Os dados vêm no atributo data-resumo (sem script embutido); as frases vêm de comparativo-texto.js, o mesmo
   arquivo do app. */
(function () {
  'use strict';

  var box = document.getElementById('summary-fuel');
  if (!box) return;
  var data;
  try { data = JSON.parse(box.dataset.resumo); } catch (e) { return; }

  var inputs = Array.prototype.slice.call(box.querySelectorAll('input[data-fuel]'));
  var out = document.getElementById('summary-price-result');

  function check() {
    if (!data.comparison || !window.FuelCompareText || !out) return;
    var prices = {};
    inputs.forEach(function (i) { prices[i.dataset.fuel] = parseFloat(i.value); });
    out.replaceChildren.apply(out, window.FuelCompareText.simulate(data.comparison, prices).map(function (t) {
      var p = document.createElement('p');
      p.className = 'mb-1';
      p.textContent = t;
      return p;
    }));
  }
  inputs.forEach(function (i) { i.addEventListener('input', check); });
  check();

  var canvas = document.getElementById('summary-chart');
  if (!canvas || !window.Chart || !data.chart.length) return;
  var chart = null;
  function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
  function draw() {
    if (chart) chart.destroy();
    var brand = css('--app-brand') || '#0f7a40';
    var ethanol = css('--bs-warning') || '#ffc107';
    var muted = css('--bs-secondary-color') || '#6c757d';
    var grid = css('--bs-border-color') || 'rgba(0,0,0,.1)';
    chart = new window.Chart(canvas, {
      type: 'bar',
      data: {
        labels: data.chart.map(function (p) { return p.label; }),
        datasets: [{
          label: 'km/l',
          data: data.chart.map(function (p) { return p.kmPerL; }),
          backgroundColor: data.chart.map(function (p) { return p.fuel === 'ethanol' ? ethanol : brand; }),
          borderRadius: 6,
          maxBarThickness: 48,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? false : undefined,
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: function (c) { return (data.chart[c.dataIndex].fuel === 'ethanol' ? 'Etanol' : 'Gasolina') + ': ' + c.parsed.y.toLocaleString('pt-BR') + ' km/l'; } } },
        },
        scales: {
          x: { ticks: { color: muted }, grid: { display: false } },
          y: { beginAtZero: true, ticks: { color: muted, callback: function (v) { return v.toLocaleString('pt-BR') + ' km/l'; } }, grid: { color: grid } },
        },
      },
    });
  }
  // O gráfico só tem tamanho quando a aba aparece; e acompanha o tema.
  var tab = document.querySelector('[data-bs-target="#pane-summary"]');
  if (tab) tab.addEventListener('shown.bs.tab', draw);
  if (document.getElementById('pane-summary').classList.contains('active')) draw();
  document.addEventListener('app-theme', function () { if (chart) draw(); });
})();
