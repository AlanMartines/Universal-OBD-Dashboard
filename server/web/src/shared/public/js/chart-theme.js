/*
 * Gráficos com a cara do painel: fonte, cores do texto, grade e dicas tiradas dos tokens do tema
 * (claro ou escuro). Carregado logo depois do Chart.js; os gráficos são redesenhados ao trocar o tema.
 * Também registra dois plugins próprios (sem dependência nova):
 *  - faixas: options.plugins.faixas = [{ min, max, tom: 'ok' | 'warn' | 'bad', rotulo }] pinta a faixa de referência
 *    (o normal) atrás das séries, com o rótulo pequeno no canto;
 *  - ultimoPonto: options.plugins.ultimoPonto = true marca só o último valor de cada linha, com um anel.
 * E chartTheme.area(cor) devolve o degradê de uma cor até transparente, para o fundo sob a linha.
 */
(function () {
  'use strict';
  var Chart = window.Chart;
  if (!Chart) return;

  function css(name, fallback) {
    var v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  }
  function rgba(rgb, a) { return 'rgba(' + rgb + ', ' + a + ')'; }
  var TOM = { ok: '--bs-success-rgb', warn: '--bs-warning-rgb', bad: '--bs-danger-rgb' };

  Chart.register({
    id: 'faixas',
    beforeDatasetsDraw: function (chart, args, opts) {
      var list = Array.isArray(opts) ? opts : (opts && opts.lista) || [];
      var y = chart.scales.y;
      var area = chart.chartArea;
      if (!list.length || !y || !area) return;
      var ctx = chart.ctx;
      ctx.save();
      list.forEach(function (f) {
        var top = y.getPixelForValue(f.max != null ? f.max : y.max);
        var bottom = y.getPixelForValue(f.min != null ? f.min : y.min);
        top = Math.max(area.top, Math.min(area.bottom, top));
        bottom = Math.max(area.top, Math.min(area.bottom, bottom));
        if (bottom - top < 1) return;
        var rgb = css(TOM[f.tom || 'ok'], '25, 135, 84');
        ctx.fillStyle = rgba(rgb, 0.1);
        ctx.fillRect(area.left, top, area.right - area.left, bottom - top);
        ctx.strokeStyle = rgba(rgb, 0.35);
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(area.left, top + 0.5); ctx.lineTo(area.right, top + 0.5);
        ctx.moveTo(area.left, bottom - 0.5); ctx.lineTo(area.right, bottom - 0.5);
        ctx.stroke();
        if (f.rotulo && bottom - top >= 14) {
          ctx.setLineDash([]);
          ctx.fillStyle = rgba(rgb, 0.85);
          ctx.font = '600 10px ' + Chart.defaults.font.family;
          ctx.textAlign = 'right';
          ctx.textBaseline = 'top';
          ctx.fillText(f.rotulo, area.right - 4, top + 3);
        }
      });
      ctx.restore();
    },
  });

  Chart.register({
    id: 'ultimoPonto',
    afterDatasetsDraw: function (chart, args, opts) {
      if (opts !== true && !(opts && opts.ativo)) return;
      var ctx = chart.ctx;
      var ring = css('--app-card-bg', '#fff');
      chart.data.datasets.forEach(function (ds, i) {
        if (ds.band || !chart.isDatasetVisible(i)) return;
        var meta = chart.getDatasetMeta(i);
        if (meta.type !== 'line') return;
        for (var k = meta.data.length - 1; k >= 0; k--) {
          var v = ds.data[k];
          if (v == null || (typeof v === 'object' && v.y == null)) continue;
          var pt = meta.data[k];
          if (!pt || pt.skip) return;
          ctx.save();
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = typeof ds.borderColor === 'string' ? ds.borderColor : '#888';
          ctx.strokeStyle = ring;
          ctx.lineWidth = 2;
          ctx.fill();
          ctx.stroke();
          ctx.restore();
          return;
        }
      });
    },
  });

  /** Degradê da cor (#rrggbb) até transparente, de cima para baixo da área do gráfico. */
  function area(color) {
    return function (c) {
      var a = c.chart.chartArea;
      if (!a || !/^#[0-9a-f]{6}$/i.test(color)) return 'transparent';
      var n = parseInt(color.slice(1), 16);
      var rgb = (n >> 16) + ', ' + ((n >> 8) & 255) + ', ' + (n & 255);
      var g = c.chart.ctx.createLinearGradient(0, a.top, 0, a.bottom);
      g.addColorStop(0, rgba(rgb, 0.22));
      g.addColorStop(1, rgba(rgb, 0));
      return g;
    };
  }

  function apply() {
    var d = Chart.defaults;
    d.font.family = getComputedStyle(document.body).fontFamily;
    d.font.size = 12;
    d.color = css('--bs-secondary-color', '#6c757d');
    d.borderColor = css('--bs-border-color', 'rgba(0,0,0,.1)');
    // Grade bem fraca e sem a linha do eixo: o dado aparece, a moldura some
    d.scale.grid.color = rgba(css('--bs-body-color-rgb', '33, 37, 41'), 0.07);
    d.scale.border.display = false;
    d.animation.duration = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 400;
    d.plugins.legend.labels.usePointStyle = true;
    var tip = d.plugins.tooltip;
    tip.backgroundColor = css('--app-card-bg', '#fff');
    tip.titleColor = css('--bs-body-color', '#212529');
    tip.bodyColor = css('--bs-body-color', '#212529');
    tip.footerColor = css('--bs-body-color', '#212529');
    tip.borderColor = css('--bs-border-color', 'rgba(0,0,0,.1)');
    tip.borderWidth = 1;
    tip.padding = 10;
    tip.cornerRadius = 10;
    tip.boxPadding = 4;
    d.elements.line.tension = 0.3;
    d.elements.line.borderWidth = 2;
    d.elements.point.radius = 0;
    d.elements.point.hoverRadius = 4;
    d.elements.bar.borderRadius = 6;
  }
  apply();
  document.addEventListener('app-theme', function () {
    apply();
    Object.values(Chart.instances || {}).forEach(function (c) { c.update('none'); });
  });
  window.chartTheme = { css: css, area: area };
}());
