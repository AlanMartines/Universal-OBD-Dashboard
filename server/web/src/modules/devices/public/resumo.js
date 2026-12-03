/* Aba Resumo: preços do posto (qual sai mais barato por km) e gráfico de km/l de cada tanque.
   Os dados vêm no atributo data-resumo (sem script embutido); as frases são as da tela Resumo do app. */
(function () {
  'use strict';

  var box = document.getElementById('summary-fuel');
  if (!box) return;
  var data;
  try { data = JSON.parse(box.dataset.resumo); } catch (e) { return; }

  function num(v, d) { return v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }); }
  function brl(v) { return 'R$ ' + num(v, 2); }

  var g = document.getElementById('summary-price-g');
  var e = document.getElementById('summary-price-e');
  var out = document.getElementById('summary-price-result');
  if (data.gPrice != null) g.value = data.gPrice.toFixed(2);
  if (data.ePrice != null) e.value = data.ePrice.toFixed(2);

  function check() {
    var gp = parseFloat(g.value);
    var ep = parseFloat(e.value);
    if (data.ratio == null) { out.textContent = ''; return; }
    if (!(gp > 0) || !(ep > 0)) { out.textContent = 'Digite os dois preços do posto para comparar.'; return; }
    var gKm = gp / data.gKmPerL;
    var eKm = ep / data.eKmPerL;
    var best = eKm < gKm ? 'etanol' : 'gasolina';
    var diff = 1 - Math.min(gKm, eKm) / Math.max(gKm, eKm);
    out.textContent = 'Etanol a ' + num((ep / gp) * 100, 0) + '% da gasolina: abasteça com ' + best + ' (' + brl(Math.min(gKm, eKm)) +
      '/km, ' + num(diff * 100, 0) + '% mais barato por km). Limite para o etanol: ' + brl(gp * data.ratio) + '/L.';
  }
  g.addEventListener('input', check);
  e.addEventListener('input', check);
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
