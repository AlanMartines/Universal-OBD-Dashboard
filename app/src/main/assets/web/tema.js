'use strict';

/*
 * Aparência do app (Ajustes → Painel e alertas → Aparência): escuro (padrão), claro ou automático.
 * Carregado no <head> para a tela já abrir com o tema certo, sem piscar.
 *
 * Automático: no navegador segue o sistema; dentro do app (a WebView nem sempre informa o tema do
 * Android) usa o horário, claro das 6 h às 18 h, como o modo automático dos mostradores.
 * Usa html[data-app-theme], e não data-theme, para não forçar o dia/noite dos mostradores (dash.js).
 */
(function () {
  const KEY = 'app-theme';
  const MODES = ['dark', 'light', 'auto'];
  const root = document.documentElement;

  function stored() {
    try { const v = localStorage.getItem(KEY); return MODES.includes(v) ? v : 'dark'; } catch (e) { return 'dark'; }
  }
  function resolve(mode) {
    if (mode !== 'auto') return mode;
    if (!window.AndroidBridge && window.matchMedia) {
      if (window.matchMedia('(prefers-color-scheme: light)').matches) return 'light';
      if (window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
    }
    const h = new Date().getHours();
    return h >= 6 && h < 18 ? 'light' : 'dark';
  }
  let current = stored();

  /*
   * Cor de destaque: a da marca (verde, padrão) ou a do sistema (Material You, Android 12 em diante, lida pela
   * ponte). Só troca o destaque (botões, aba ativa, foco); as cores de estado (bom, atenção, ruim) continuam as
   * mesmas, para não confundir um aviso. Fica no localStorage, que vai no backup do app.
   */
  const ACCENT_KEY = 'app-accent';
  function storedAccent() {
    try { return localStorage.getItem(ACCENT_KEY) === 'system' ? 'system' : 'brand'; } catch (e) { return 'brand'; }
  }
  // As cores vêm da ponte (app-main.js chama setSystemColors ao abrir) e ficam guardadas para a próxima abertura
  // já pintar certo, antes de a ponte responder. Sem Android 12, a ponte devolve "{}" e a opção some.
  const COLORS_KEY = 'app-accent-colors';
  function parseColors(text) {
    try {
      const c = JSON.parse(text || 'null');
      const ok = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
      return c && ok(c.dark) && ok(c.light) ? { dark: c.dark, light: c.light } : null;
    } catch (e) { return null; }
  }
  let colors = (() => { try { return parseColors(localStorage.getItem(COLORS_KEY)); } catch (e) { return null; } })();
  function systemColors() { return colors; }
  function rgba(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
  }
  let accent = storedAccent();
  function applyAccent(theme) {
    const c = accent === 'system' ? systemColors() : null;
    const props = ['--accent', '--accent-soft', '--accent-line', '--on-accent'];
    if (!c) { props.forEach((p) => root.style.removeProperty(p)); return; }
    const light = theme === 'light';
    const hex = light ? c.light : c.dark;
    root.style.setProperty('--accent', hex);
    root.style.setProperty('--accent-soft', rgba(hex, light ? 0.11 : 0.14));
    root.style.setProperty('--accent-line', rgba(hex, 0.45));
    root.style.setProperty('--on-accent', light ? '#ffffff' : '#0b0f14');
  }

  function apply() {
    const t = resolve(current);
    if (t === 'light') root.dataset.appTheme = 'light'; else delete root.dataset.appTheme;
    applyAccent(t);
  }

  apply();
  setInterval(apply, 60000);
  window.AppTheme = {
    setSystemColors(text) {
      colors = parseColors(text);
      try { if (colors) localStorage.setItem(COLORS_KEY, JSON.stringify(colors)); else localStorage.removeItem(COLORS_KEY); } catch (e) { /* sem armazenamento */ }
      const row = document.getElementById('app-accent-row');
      if (row) row.hidden = !colors;
      apply();
    },
  };
  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    (mq.addEventListener ? mq.addEventListener.bind(mq, 'change') : mq.addListener.bind(mq))(apply);
  }

  document.addEventListener('DOMContentLoaded', () => {
    const sel = document.getElementById('app-theme');
    if (!sel) return;
    sel.value = stored();
    sel.addEventListener('change', () => {
      if (!MODES.includes(sel.value)) return;
      current = sel.value;
      try { localStorage.setItem(KEY, current); } catch (e) { /* sem armazenamento: vale só nesta abertura */ }
      apply();
    });
    // "Cor do sistema" só aparece onde o Android informa a cor (12 em diante)
    const acc = document.getElementById('app-accent');
    const accRow = document.getElementById('app-accent-row');
    if (acc && accRow) {
      accRow.hidden = !systemColors();
      acc.value = accent;
      acc.addEventListener('change', () => {
        accent = acc.value === 'system' ? 'system' : 'brand';
        try { localStorage.setItem(ACCENT_KEY, accent); } catch (e) { /* vale só nesta abertura */ }
        apply();
      });
    }
  });
})();
