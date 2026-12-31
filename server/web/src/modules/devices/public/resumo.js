/* Aba Resumo (em Consumo): faixa de uso por período, preços do posto no comparativo de combustíveis (qual sai mais
   barato por km) e gráfico de km/l de cada tanque com a média de cada combustível (saiu a aba Relatórios, que
   repetia o gráfico). Os dados vêm no atributo data-resumo (sem script embutido); as frases vêm de
   comparativo-texto.js, o mesmo arquivo do app. */
(function () {
  'use strict';

  // Uso: um seletor de período ({{> periodo}}) troca a faixa de números mostrada (7 dias, Mês ou Tudo)
  var range = document.getElementById('summary-range');
  function showPeriod(v) {
    document.querySelectorAll('[data-resumo-periodo]').forEach(function (strip) { strip.hidden = strip.dataset.resumoPeriodo !== v; });
  }
  if (range && window.periodo) {
    showPeriod(window.periodo.valor(range));
    range.addEventListener('periodo', function (e) { showPeriod(e.detail.valor); });
  }

  var box = document.getElementById('summary-fuel');
  if (!box) return;
  var data;
  try { data = JSON.parse(box.dataset.resumo); } catch (e) { return; }

  var inputs = Array.prototype.slice.call(box.querySelectorAll('input[data-fuel]'));
  var out = document.getElementById('summary-price-result');

  var T = window.FuelCompareText;
  var bars = document.getElementById('summary-cost-bars');
  var source = document.getElementById('summary-price-source');
  var save = document.getElementById('summary-price-save');
  var line = document.getElementById('summary-price-line');
  var edit = document.getElementById('summary-price-edit');

  /** Linha de leitura dos preços: "Etanol R$ 4,19 · Comum — · Aditivada R$ 6,55" (números na fonte de telemetria). */
  function drawLine() {
    if (!line) return;
    var parts = [];
    inputs.forEach(function (i, n) {
      if (n) parts.push(document.createTextNode(' · '));
      // Cada combustível numa peça só (não quebra entre o nome, o R$ e o número)
      var item = document.createElement('span');
      item.className = 'text-nowrap';
      var v = parseFloat(i.value);
      var b = document.createElement('span');
      b.className = 'num';
      b.textContent = v > 0 ? 'R$\u00a0' + v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—';
      item.append((i.dataset.short || i.dataset.fuel) + '\u00a0', b);
      parts.push(item);
    });
    line.replaceChildren.apply(line, parts);
  }

  function typed() {
    var prices = {};
    inputs.forEach(function (i) { prices[i.dataset.fuel] = parseFloat(i.value); });
    return prices;
  }
  function saved() {
    try { return JSON.parse(localStorage.getItem(T.PRICE_KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  /** Preços: o salvo neste navegador, ou o do último abastecimento de cada combustível quando houver um mais novo. */
  function fill() {
    var picked = T.pickPrices(data.comparison, saved());
    inputs.forEach(function (i) { var p = picked[i.dataset.fuel]; i.value = p && p.price != null ? p.price.toFixed(2) : ''; });
    if (source) source.textContent = T.priceSource(picked);
    drawLine();
  }
  function drawBars(prices) {
    if (!bars) return;
    bars.replaceChildren.apply(bars, T.costBars(data.comparison, prices).map(function (r) {
      var row = document.createElement('div');
      row.className = 'cost-bar-row' + (r.best ? ' best' : '');
      var lab = document.createElement('span');
      lab.className = 'small text-body-secondary';
      lab.textContent = r.name;
      var track = document.createElement('span');
      track.className = 'cost-bar-track';
      var bar = document.createElement('span');
      bar.className = 'cost-bar cost-' + r.type;
      bar.style.width = r.widthPct + '%';
      track.appendChild(bar);
      var val = document.createElement('b');
      val.className = 'telemetry-value';
      val.textContent = r.value;
      row.append(lab, track, val);
      return row;
    }));
  }
  function check() {
    if (!data.comparison || !T || !out) return;
    var prices = typed();
    out.replaceChildren.apply(out, T.simulate(data.comparison, prices).map(function (t) {
      var p = document.createElement('p');
      p.className = 'mb-1';
      p.textContent = t;
      return p;
    }));
    drawBars(prices);
    drawLine();
  }
  if (data.comparison && T) {
    fill();
    // Sem preço nenhum: "Editar preços" já abre, para digitar
    if (edit && !inputs.some(function (i) { return parseFloat(i.value) > 0; })) edit.open = true;
    inputs.forEach(function (i) { i.addEventListener('input', check); });
    if (save) {
      save.addEventListener('click', function () {
        var s = T.savePrices(data.comparison, typed());
        if (!Object.keys(s).length) { if (source) source.textContent = 'Digite ao menos um preço.'; return; }
        try { localStorage.setItem(T.PRICE_KEY, JSON.stringify(s)); } catch (e) { if (source) source.textContent = 'Não foi possível salvar os preços.'; return; }
        fill();
        check();
        if (source) source.textContent = 'Preços salvos. ' + source.textContent;
      });
    }
    check();
  }

  var TANK_NAMES = { gasoline: 'Gasolina comum', gasoline_premium: 'Gasolina aditivada', ethanol: 'Etanol' };
  var canvas = document.getElementById('summary-chart');
  if (!canvas || !window.Chart || !data.chart.length) return;
  var chart = null;
  function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
  function draw() {
    if (chart) chart.destroy();
    var colors = {
      gasoline: css('--fuel-gasoline') || '#2a78d6',
      gasoline_premium: css('--fuel-gasoline-premium') || '#0f7a40',
      ethanol: css('--fuel-ethanol') || '#ffc107',
    };
    var ethanol = colors.ethanol;
    var brand = colors.gasoline;
    var muted = css('--bs-secondary-color') || '#6c757d';
    chart = new window.Chart(canvas, {
      type: 'bar',
      data: {
        labels: data.chart.map(function (p) { return p.label; }),
        datasets: [{
          label: 'km/l',
          data: data.chart.map(function (p) { return p.kmPerL; }),
          backgroundColor: data.chart.map(function (p) { return colors[p.type] || colors[p.fuel] || brand; }),
          borderRadius: 6,
          maxBarThickness: 48,
        }].concat(['gasoline', 'ethanol'].filter(function (f) { return data.avg && data.avg[f]; }).map(function (f) {
          // Média de cada combustível (a mesma do texto acima do gráfico)
          return {
            type: 'line',
            label: f === 'ethanol' ? 'Média etanol' : 'Média gasolina',
            data: data.chart.map(function () { return data.avg[f]; }),
            borderColor: f === 'ethanol' ? ethanol : (muted || brand),
            borderDash: [6, 4],
            borderWidth: 1.5,
            pointRadius: 0,
          };
        })),
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? false : undefined,
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: function (c) {
            var name = c.dataset.type === 'line' ? c.dataset.label : (TANK_NAMES[data.chart[c.dataIndex].type] || 'Gasolina');
            return name + ': ' + c.parsed.y.toLocaleString('pt-BR') + ' km/l';
          } } },
        },
        scales: {
          x: { ticks: { color: muted }, grid: { display: false } },
          y: { beginAtZero: true, ticks: { color: muted, callback: function (v) { return v.toLocaleString('pt-BR') + ' km/l'; } } },
        },
      },
    });
  }
  // O gráfico só tem tamanho quando a aba aparece; e acompanha o tema.
  var tab = document.querySelector('[data-bs-target="#pane-summary"]');
  if (tab) tab.addEventListener('shown.bs.tab', draw);
  if (canvas.offsetParent !== null) draw();
  document.addEventListener('app-theme', function () { if (chart) draw(); });
})();
