'use strict';

/*
 * Segurar para confirmar: botões de zerar e calibrar só agem depois de segurados por HOLD_MS.
 * Enquanto o dedo está no botão, uma faixa cinza semitransparente preenche o botão da esquerda para a direita;
 * soltar antes, arrastar para fora ou rolar a tela cancela. Um toque rápido só mostra a dica.
 * Teclado: segurar Enter ou Espaço. Leitores de tela (TalkBack): tocar duas vezes e segurar.
 *
 *   holdToConfirm(botao, acao, { ms, quick, onShort })
 *     quick():  quando devolve true, um toque comum basta (ex.: "Cancelar" de uma calibração em andamento)
 *     onShort(): o que fazer num toque curto (padrão: toast com a dica)
 */
window.HOLD_MS = 3000;
window.holdToConfirm = function holdToConfirm(btn, action, opts) {
  const o = opts || {};
  const ms = o.ms || window.HOLD_MS;
  const quick = o.quick || (() => false);
  const hint = `Segure ${Math.round(ms / 1000)} segundos para confirmar`;
  let timer = null;
  let startedAt = 0;

  btn.classList.add('hold');
  btn.style.setProperty('--hold-ms', ms + 'ms');
  btn.setAttribute('aria-description', hint);
  const fill = document.createElement('span');
  fill.className = 'hold-fill';
  fill.setAttribute('aria-hidden', 'true');
  btn.prepend(fill);

  function start(e) {
    if (btn.disabled || quick() || timer) return;
    if (e.type === 'pointerdown' && e.button !== 0) return;
    startedAt = Date.now();
    btn.classList.remove('held');
    btn.classList.add('holding');
    timer = setTimeout(done, ms);
  }
  function stop() {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    btn.classList.remove('holding');
    if (Date.now() - startedAt < ms) (o.onShort || (() => { if (typeof toast === 'function') toast(hint); }))();
  }
  function done() {
    timer = null;
    btn.classList.remove('holding');
    if (btn.disabled) return; // ficou indisponível no meio (ex.: o carro andou)
    btn.classList.add('held');
    setTimeout(() => btn.classList.remove('held'), 600);
    if (navigator.vibrate) navigator.vibrate(40);
    action();
  }

  btn.addEventListener('pointerdown', start);
  btn.addEventListener('pointerup', stop);
  btn.addEventListener('pointerleave', stop);
  btn.addEventListener('pointercancel', stop);
  // Toque longo no Android não abre menu nem seleciona o texto do botão
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
  btn.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    if (!e.repeat) start(e);
  });
  btn.addEventListener('keyup', (e) => { if (e.key === 'Enter' || e.key === ' ') stop(); });
  // O clique comum não faz nada, salvo quando um toque basta (quick)
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    if (quick() && !btn.disabled) action();
  });
};
