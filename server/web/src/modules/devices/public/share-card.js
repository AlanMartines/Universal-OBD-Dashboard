/* Página da viagem: imagem para compartilhar (1080 × 1350, PNG), desenhada no próprio navegador a partir do atributo
   data-share-card (sem script embutido). Leva só os números do resumo e o desenho do percurso, já sem as zonas de
   privacidade e sem coordenadas; nada de nome do veículo, endereço ou placa. No celular, abre o compartilhar do sistema;
   no computador, baixa o arquivo. */
(function () {
  'use strict';

  var btn = document.querySelector('[data-share-card]');
  if (!btn) return;
  var data;
  try { data = JSON.parse(btn.dataset.shareCard); } catch (e) { btn.hidden = true; return; }

  var W = 1080;
  var H = 1350;
  var C = { bg: '#0b0f14', card: '#141b23', line: 'rgba(255,255,255,.08)', text: '#e8eef4', muted: '#9aa8b6', brand: '#3ddc84' };
  var NUM = '"Chakra Petch", system-ui, sans-serif';
  var LABEL = '"Barlow Semi Condensed", system-ui, sans-serif';

  function fmt(v, d) {
    return typeof v === 'number' && isFinite(v) ? v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—';
  }
  function minutes(m) {
    if (typeof m !== 'number') return ['—', ''];
    return m >= 60 ? [Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0'), ''] : [String(m), 'min'];
  }
  function round(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function draw() {
    var cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    var ctx = cv.getContext('2d');
    // Fundo com um brilho verde bem fraco no alto
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, W, H);
    var glow = ctx.createRadialGradient(W * 0.75, 0, 40, W * 0.75, 0, 900);
    glow.addColorStop(0, 'rgba(61,220,132,.16)');
    glow.addColorStop(1, 'rgba(61,220,132,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    // Cabeçalho: data e hora
    var start = data.start ? new Date(data.start) : null;
    ctx.fillStyle = C.muted;
    ctx.font = '600 34px ' + LABEL;
    ctx.fillText('VIAGEM', 80, 120);
    ctx.fillStyle = C.text;
    ctx.font = '600 60px ' + LABEL;
    ctx.fillText(start ? start.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' }) : 'Viagem', 80, 190);
    ctx.fillStyle = C.muted;
    ctx.font = '500 40px ' + NUM;
    if (start) ctx.fillText(start.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }), 80, 245);

    // Percurso: o desenho na caixa de cima
    var bx = 80; var by = 300; var bw = W - 160; var bh = 480;
    round(ctx, bx, by, bw, bh, 36);
    ctx.fillStyle = C.card;
    ctx.fill();
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 2;
    ctx.stroke();
    if (Array.isArray(data.thumb) && data.thumb.length) {
      var s = Math.min(bw, bh) - 80;
      var ox = bx + (bw - s) / 2;
      var oy = by + (bh - s) / 2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      // Traço largo e translúcido por baixo, fino e forte por cima
      [[22, 'rgba(61,220,132,.18)'], [9, C.brand]].forEach(function (st) {
        ctx.strokeStyle = st[1];
        ctx.lineWidth = st[0];
        data.thumb.forEach(function (part) {
          ctx.beginPath();
          part.forEach(function (p, i) {
            var x = ox + p[0] / 100 * s;
            var y = oy + p[1] / 100 * s;
            if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
          });
          ctx.stroke();
        });
      });
      var first = data.thumb[0][0];
      var lastPart = data.thumb[data.thumb.length - 1];
      var last = lastPart[lastPart.length - 1];
      [[first, C.text], [last, C.brand]].forEach(function (pt) {
        ctx.beginPath();
        ctx.arc(ox + pt[0][0] / 100 * s, oy + pt[0][1] / 100 * s, 16, 0, Math.PI * 2);
        ctx.fillStyle = pt[1];
        ctx.fill();
        ctx.lineWidth = 6;
        ctx.strokeStyle = C.card;
        ctx.stroke();
      });
    } else {
      ctx.fillStyle = C.muted;
      ctx.font = '500 36px ' + LABEL;
      ctx.textAlign = 'center';
      ctx.fillText('Percurso não mostrado', bx + bw / 2, by + bh / 2);
      ctx.textAlign = 'left';
    }

    // Números: duas colunas, três linhas
    var dur = minutes(data.minutes);
    var cells = [
      ['DISTÂNCIA', fmt(data.km, 1), 'km'],
      ['DURAÇÃO', dur[0], dur[1]],
      ['CONSUMO', fmt(data.kmPerL, 1), data.kmPerL ? 'km/l' : ''],
      ['VEL. MÉDIA', fmt(data.avgSpeed, 0), data.avgSpeed ? 'km/h' : ''],
      ['VEL. MÁXIMA', fmt(data.maxSpeed, 0), data.maxSpeed != null ? 'km/h' : ''],
      ['DIREÇÃO ECONÔMICA', data.score != null ? String(data.score) : '—', data.score != null ? '/100' : ''],
    ];
    var cw = (W - 160 - 30) / 2;
    cells.forEach(function (c, i) {
      var x = 80 + (i % 2) * (cw + 30);
      var y = 850 + Math.floor(i / 2) * 135;
      ctx.fillStyle = C.muted;
      ctx.font = '600 28px ' + LABEL;
      ctx.fillText(c[0], x, y);
      ctx.fillStyle = i === 5 && data.score != null ? C.brand : C.text;
      ctx.font = '700 72px ' + NUM;
      ctx.fillText(c[1], x, y + 76);
      var w = ctx.measureText(c[1]).width;
      ctx.fillStyle = C.muted;
      ctx.font = '500 32px ' + LABEL;
      ctx.fillText(c[2], x + w + 12, y + 76);
    });

    // Rodapé
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(80, H - 110); ctx.lineTo(W - 80, H - 110);
    ctx.stroke();
    ctx.fillStyle = C.muted;
    ctx.font = '600 30px ' + LABEL;
    ctx.fillText('TELEMETRIA OBD', 80, H - 60);
    ctx.textAlign = 'right';
    ctx.font = '500 26px ' + LABEL;
    ctx.fillText('Universal OBD Dashboard', W - 80, H - 60);
    ctx.textAlign = 'left';
    return cv;
  }

  function save(blob, name) {
    var file = typeof File === 'function' ? new File([blob], name, { type: 'image/png' }) : null;
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: 'Viagem' }).catch(function () {});
      return;
    }
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  btn.addEventListener('click', function () {
    btn.disabled = true;
    var fonts = document.fonts && document.fonts.load
      ? Promise.all(['700 72px "Chakra Petch"', '500 40px "Chakra Petch"', '600 60px "Barlow Semi Condensed"'].map(function (f) { return document.fonts.load(f); }))
      : Promise.resolve();
    fonts.catch(function () {}).then(function () {
      var cv = draw();
      cv.toBlob(function (blob) {
        btn.disabled = false;
        if (blob) save(blob, 'viagem-' + (data.start ? String(data.start).slice(0, 10) : 'obd') + '.png');
      }, 'image/png');
    });
  });
}());
