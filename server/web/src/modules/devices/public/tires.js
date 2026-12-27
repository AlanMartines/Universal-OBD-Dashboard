/* Aba Pneus: menor pressão a frio por dia e por roda, a partir do atributo data-tires (sem script embutido).
   Uma cor por roda; o eixo traseiro também tracejado. A faixa boa da calibragem fica ao fundo,
   preenchida entre duas séries invisíveis (sem plugin). */
(function () {
  'use strict';

  var box = document.querySelector('[data-tires]');
  if (!box || !window.Chart) return;
  var data;
  try { data = JSON.parse(box.dataset.tires); } catch (e) { return; }
  var chart = null;

  function css(name, fb) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fb; }
  function fmt(v) { return v.toLocaleString('pt-BR', { minimumFractionDigits: data.dec, maximumFractionDigits: data.dec }); }

  function draw() {
    var canvas = document.getElementById('tc-days');
    if (!canvas) return;
    if (chart) chart.destroy();
    var colors = [css('--app-series-1', '#0f7a40'), css('--app-series-2', '#2a78d6'), css('--bs-purple', '#6f42c1'), css('--bs-orange', '#fd7e14')];
    var n = data.labels.length;
    var sets = [];
    if (data.low != null && data.high != null) {
      var band = 'rgba(' + css('--bs-success-rgb', '25, 135, 84') + ', .14)';
      var flat = function (v) { return data.labels.map(function () { return v; }); };
      sets.push({ label: 'band-low', data: flat(data.low), borderWidth: 0, pointRadius: 0, pointHoverRadius: 0, fill: false, band: true });
      sets.push({ label: 'Faixa boa', data: flat(data.high), borderWidth: 0, pointRadius: 0, pointHoverRadius: 0, fill: '-1', backgroundColor: band, band: true });
    }
    data.series.forEach(function (s, i) {
      var c = colors[i % 4];
      sets.push({
        label: s.label, data: s.data, borderColor: c, backgroundColor: c, borderDash: i >= 2 ? [6, 4] : [],
        spanGaps: true, pointRadius: n <= 31 ? 3 : 0, pointHoverRadius: 5, fill: false,
      });
    });
    var values = [];
    data.series.forEach(function (s) { s.data.forEach(function (v) { if (v != null) values.push(v); }); });
    if (data.low != null) values.push(data.low, data.high);
    chart = new window.Chart(canvas, {
      type: 'line',
      data: { labels: data.labels, datasets: sets },
      options: {
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { position: 'bottom', labels: { filter: function (item, d) { return !d.datasets[item.datasetIndex].band; } } },
          tooltip: {
            filter: function (c) { return !c.dataset.band && c.parsed.y != null; },
            callbacks: { label: function (c) { return ' ' + c.dataset.label + ': ' + fmt(c.parsed.y) + ' ' + data.unit; } },
          },
        },
        scales: {
          x: { grid: { display: false }, ticks: { maxTicksLimit: 8, maxRotation: 0 } },
          y: {
            suggestedMin: values.length ? Math.min.apply(null, values) * 0.95 : undefined,
            suggestedMax: values.length ? Math.max.apply(null, values) * 1.02 : undefined,
            ticks: { maxTicksLimit: 6 },
          },
        },
      },
    });
  }

  // Desenhado escondido (aba fechada) fica sem tamanho: desenha ao abrir a aba e ao trocar o tema.
  var tab = document.getElementById('tab-tires');
  if (tab) tab.addEventListener('shown.bs.tab', draw);
  if (box.offsetParent !== null) draw();
  document.addEventListener('app-theme', function () { if (chart) draw(); });
}());
