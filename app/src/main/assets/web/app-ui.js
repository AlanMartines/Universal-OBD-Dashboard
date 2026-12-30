'use strict';
/*
 * Componentes comuns da tela (C0 a C5), reaproveitados pelas abas. Tudo montado com createElement e
 * textContent (nada de HTML por texto). Os arquivos app-*.js compartilham o escopo global e são carregados
 * em ordem (index.html): este vem logo depois do app-core.js.
 *
 *  - openSheet({ title, build, tall, onClose }) / closeSheet(): folha presa embaixo (C0/C4).
 *  - actionMenu(title, items) e moreButton(title, getItems): menu "Mais ações" (⋯) numa folha (C4).
 *  - multiPick(select): escolhidos de um select múltiplo como chips removíveis logo abaixo (C1).
 *  - setMore(details, state, alert): estado no resumo de um <details class="more"> e abertura no alerta (C3).
 *  - periodBar(box, { key, options, value, onChange }): chips de período ou filtro com contador, escolha salva (C5).
 *  - sheetForm(el, title, { onClose }): leva um formulário guardado na página para a folha e o devolve ao fechar (C4).
 *  - openDetailsAround(el): abre os <details> em volta de el (para "Corrigir" e "Atualizar agora" acharem o campo).
 *  - splitHelp(root): textos de ajuda longos (p.muted.small) com a primeira frase à vista e o resto em "Saiba mais" (C3).
 */

/* ---------------------------------------------------------------- C0. Folha presa embaixo */
const sheetState = { live: false, onClose: null, opener: null };

/**
 * Abre a folha (<dialog id="app-sheet"> com showModal). Uma só por vez: abrir outra fecha a anterior.
 * Fecha pelo Voltar do Android (appBack fecha o dialog aberto), pelo ✕, pelo Esc e tocando fora.
 * build(body, close) monta o conteúdo no corpo vazio; tall = até 90 % da altura (formulários), senão 50 %.
 * onClose roda uma vez quando a folha fecha, por qualquer caminho.
 */
function openSheet({ title = '', build, tall = false, onClose = null } = {}) {
  const d = $('app-sheet');
  if (sheetState.live) sheetFinish(false);
  if (d.open) d.close();
  sheetState.live = true;
  sheetState.opener = document.activeElement;
  sheetState.onClose = onClose;
  $('app-sheet-title').textContent = title;
  d.classList.toggle('sheet-tall', !!tall);
  const body = $('app-sheet-body');
  body.replaceChildren();
  if (build) build(body, closeSheet);
  d.showModal();
  d.scrollTop = 0;
}
/** Fecha a folha, se aberta (a limpeza roda na hora, antes de quem chamou seguir). */
function closeSheet() {
  const d = $('app-sheet');
  if (d.open) d.close();
  if (sheetState.live) sheetFinish(true);
}
/** Limpa a folha que fechou: esvazia o corpo, roda o onClose e devolve o foco a quem a abriu. */
function sheetFinish(refocus) {
  const cb = sheetState.onClose;
  const opener = sheetState.opener;
  Object.assign(sheetState, { live: false, onClose: null, opener: null });
  $('app-sheet-body').replaceChildren();
  if (cb) cb();
  if (refocus && opener && opener.isConnected && typeof opener.focus === 'function') opener.focus({ preventScroll: true });
}

(() => {
  const d = $('app-sheet');
  $('app-sheet-close').addEventListener('click', closeSheet);
  // Toque fora: no fundo escurecido o alvo é o próprio <dialog>, fora do retângulo dele
  d.addEventListener('click', (e) => {
    if (e.target !== d) return;
    const r = d.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closeSheet();
  });
  // Fechou pelo Voltar ou pelo Esc (o evento chega depois; se outra folha já abriu, não é com ela)
  d.addEventListener('close', () => { if (!d.open && sheetState.live) sheetFinish(true); });
})();

/* ---------------------------------------------------------------- C4. Menu de ações (⋯) */
/**
 * Menu de ações na folha. items: [{ label, action, danger, disabled, hint }] (itens falsos são ignorados).
 * As ações perigosas (danger) vão para o fim, em vermelho, depois de uma linha. Tocar fecha a folha e roda a ação.
 */
function actionMenu(title, items) {
  const list = (items || []).filter(Boolean);
  const safe = list.filter((it) => !it.danger);
  const danger = list.filter((it) => it.danger);
  openSheet({
    title,
    build(body) {
      const box = document.createElement('div');
      box.className = 'sheet-actions';
      box.setAttribute('role', 'group');
      const add = (it) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'sheet-action' + (it.danger ? ' danger' : '');
        const t = document.createElement('span');
        t.textContent = it.label;
        if (it.hint) { const s = document.createElement('small'); s.textContent = it.hint; t.append(s); }
        b.append(t);
        b.disabled = !!it.disabled;
        b.addEventListener('click', () => { closeSheet(); if (it.action) it.action(); });
        box.append(b);
      };
      safe.forEach(add);
      if (safe.length && danger.length) { const hr = document.createElement('hr'); hr.className = 'sheet-sep'; box.append(hr); }
      danger.forEach(add);
      body.append(box);
    },
  });
  const first = $('app-sheet-body').querySelector('.sheet-action:not(:disabled)');
  if (first) first.focus();
}

/** Botão ⋯ ("Mais ações") que abre o actionMenu; getItems() é chamado a cada toque, com o estado da hora. */
function moreButton(title, getItems, ariaLabel = 'Mais ações') {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn btn-small btn-kebab';
  b.textContent = '⋯';
  b.setAttribute('aria-label', ariaLabel);
  b.setAttribute('aria-haspopup', 'dialog');
  b.addEventListener('click', () => actionMenu(title, getItems()));
  return b;
}

/* ---------------------------------------------------------------- C1. Escolha múltipla compacta */
const multiPicks = new WeakMap();
/**
 * Liga um <select multiple class="mt-multi"> aos chips dos escolhidos (um ✕ por item, que tira a escolha).
 * Usa o <div class="chips" id="<id do select>-chips"> do HTML ou cria um logo depois do rótulo do select.
 * Chamar de novo devolve o mesmo objeto: multiPick(sel).refresh() redesenha depois de mudar as opções pelo código.
 * Tirar pelo ✕ dispara 'change' no select, como uma escolha feita pela pessoa.
 */
function multiPick(sel) {
  if (multiPicks.has(sel)) return multiPicks.get(sel);
  let box = sel.id ? document.getElementById(sel.id + '-chips') : null;
  if (!box) {
    box = document.createElement('div');
    box.className = 'chips';
    if (sel.id) box.id = sel.id + '-chips';
    box.setAttribute('aria-live', 'polite');
    (sel.closest('label') || sel).after(box);
  }
  if (box.id) {
    const desc = (sel.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
    if (!desc.includes(box.id)) sel.setAttribute('aria-describedby', desc.concat(box.id).join(' '));
  }
  const render = () => {
    box.replaceChildren(...[...sel.selectedOptions].map((o) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip chip-del';
      b.setAttribute('aria-label', 'Tirar ' + o.textContent);
      const t = document.createElement('span');
      t.className = 'chip-text';
      t.textContent = o.textContent;
      const x = document.createElement('span');
      x.className = 'chip-x';
      x.setAttribute('aria-hidden', 'true');
      x.textContent = '✕';
      b.append(t, x);
      b.addEventListener('click', () => {
        const i = [...box.children].indexOf(b);
        o.selected = false;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        const next = box.children[Math.min(i, box.children.length - 1)];
        (next || sel).focus();
      });
      return b;
    }));
  };
  sel.addEventListener('change', render);
  const api = { refresh: render, values: () => [...sel.selectedOptions].map((o) => o.value) };
  multiPicks.set(sel, api);
  render();
  return api;
}

/* ---------------------------------------------------------------- C3. Seção recolhível com resumo */
/**
 * <details class="more"><summary>Rótulo <span class="more-state"></span></summary>…</details>.
 * state vai para o .more-state (o resumo do que está dentro); alert = true abre sozinho e marca em amarelo,
 * a não ser que a pessoa já o tenha fechado com o alerta valendo.
 */
function setMore(details, state, alert = false) {
  if (!details) return;
  const st = details.querySelector(':scope > summary .more-state');
  if (st && state != null) st.textContent = state;
  details.classList.toggle('more-alert', !!alert);
  if (!details.dataset.moreWired) {
    details.dataset.moreWired = '1';
    details.addEventListener('toggle', () => {
      if (!details.open && details.classList.contains('more-alert')) details.dataset.moreClosed = '1';
    });
  }
  if (!alert) delete details.dataset.moreClosed;
  else if (!details.open && !details.dataset.moreClosed) details.open = true;
}

/* ---------------------------------------------------------------- C5. Barra de período ou filtro */
/**
 * Chips de escolha única com contador opcional (aria-pressed), num role="group".
 * options: [{ value, label, count }]; key: nome da escolha salva em localStorage ('periodo-' + key), que entra
 * no backup; value: a escolha padrão. onChange(valor) roda quando a pessoa troca.
 * Devolve { value(), set(valor), setCounts({ valor: n }) }.
 */
function periodBar(box, { key, options, value, onChange, label = 'Período' } = {}) {
  const storeKey = key ? 'periodo-' + key : null;
  let cur = value;
  try { const saved = storeKey && localStorage.getItem(storeKey); if (saved && options.some((o) => String(o.value) === saved)) cur = saved; } catch (e) { /* sem armazenamento */ }
  if (!options.some((o) => String(o.value) === String(cur))) cur = options.length ? options[0].value : null;
  box.classList.add('period-bar');
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', label);
  const btns = new Map();
  const counts = new Map();
  const paint = () => btns.forEach((b, v) => b.setAttribute('aria-pressed', String(v === String(cur))));
  const draw = () => {
    btns.clear();
    box.replaceChildren(...options.map((o) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      const t = document.createElement('span');
      t.textContent = o.label;
      b.append(t);
      const n = counts.has(String(o.value)) ? counts.get(String(o.value)) : o.count;
      if (n != null) { const c = document.createElement('span'); c.className = 'chip-n'; c.textContent = String(n); b.append(' ', c); }
      b.addEventListener('click', () => {
        if (String(o.value) === String(cur)) return;
        api.set(o.value);
        if (onChange) onChange(cur);
      });
      btns.set(String(o.value), b);
      return b;
    }));
    paint();
  };
  const api = {
    value: () => cur,
    set(v) {
      const o = options.find((x) => String(x.value) === String(v));
      if (!o) return;
      cur = o.value;
      try { if (storeKey) localStorage.setItem(storeKey, String(cur)); } catch (e) { /* sem armazenamento */ }
      paint();
    },
    setCounts(map) { Object.entries(map || {}).forEach(([k, n]) => counts.set(String(k), n)); draw(); },
  };
  draw();
  return api;
}

/* ---------------------------------------------------------------- C4. Formulário guardado, aberto na folha */
/**
 * Leva [el] (um formulário guardado na página, em geral com hidden) para a folha, alta, e o devolve ao mesmo
 * lugar, escondido de novo, quando a folha fecha por qualquer caminho. Os ids continuam os mesmos.
 */
function sheetForm(el, title, { onClose = null } = {}) {
  if (!el) return;
  const home = document.createComment('lugar de ' + (el.id || 'formulário'));
  el.before(home);
  openSheet({
    title,
    tall: true,
    build(body) { el.hidden = false; body.append(el); },
    onClose() { el.hidden = true; home.replaceWith(el); if (onClose) onClose(); },
  });
  const first = el.querySelector('input:not([type=hidden]), select, textarea');
  if (first) first.focus({ preventScroll: true });
}
/** Fecha a folha se ela estiver com [el] (depois de salvar). */
function closeSheetWith(el) { if (el && el.closest('#app-sheet')) closeSheet(); }

/** Abre os <details> em volta de [el] (os recolhidos não mostram o campo que o roteiro ou o aviso quer apontar). */
function openDetailsAround(el) {
  for (let d = el && el.parentElement ? el.parentElement.closest('details') : null; d; d = d.parentElement ? d.parentElement.closest('details') : null) d.open = true;
}

/* ---------------------------------------------------------------- C3. Ajuda longa em "Saiba mais" */
const HELP_MIN = 150; // abaixo disso (umas duas linhas no celular) o texto fica inteiro
const HELP_FIRST_MIN = 40; // a frase à vista tem pelo menos isto
const HELP_REST_MIN = 50; // e o que vai para o "Saiba mais" também (senão não vale o toque)
const HELP_ABBR = new Set(['ex', 'ex.:', 'etc', 'p', 'pág', 'nº', 'n', 'sr', 'sra', 'aprox', 'obs', 'min', 'máx', 'mín']);

/**
 * Textos de ajuda longos (p.muted.small, do HTML) ficam com a primeira frase à vista e o resto num
 * <details class="more more-help"> "Saiba mais" (ou o rótulo de data-more, como "Como é calculado"). Nenhum texto
 * some. O parágrafo vira um <div> com as mesmas classes e o mesmo id, para o JS que esconde ou troca o texto
 * (hidden, textContent) seguir valendo. Ficam de fora os que já estão dentro de um <details> e os com data-no-split.
 */
function splitHelp(root = document) {
  root.querySelectorAll('p.muted.small').forEach((p) => {
    if (p.dataset.noSplit != null || p.closest('details, [data-no-split], template')) return;
    const total = p.textContent.length;
    if (p.textContent.trim().length < HELP_MIN) return;
    // A primeira frase termina num ponto (ou ! ?) seguido de espaço, num texto solto do parágrafo
    let cut = null;
    let before = 0;
    for (const n of p.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) {
        const re = /[.!?](?=\s+\S)/g;
        let m;
        while ((m = re.exec(n.data))) {
          const pos = before + m.index + 1;
          if (pos < HELP_FIRST_MIN) continue;
          const word = n.data.slice(0, m.index).split(/\s/).pop().toLowerCase();
          if (HELP_ABBR.has(word) || /^\d+$/.test(word)) continue;
          if (total - pos >= HELP_REST_MIN) cut = { node: n, offset: m.index + 1 };
          break;
        }
      }
      if (cut) break;
      before += n.textContent.length;
    }
    if (!cut) return;
    const rest = cut.node.splitText(cut.offset);
    rest.data = rest.data.replace(/^\s+/, '');
    const wrap = document.createElement('div');
    wrap.className = p.className + ' help-split';
    ['id', 'aria-live', 'role'].forEach((a) => { if (p.hasAttribute(a)) { wrap.setAttribute(a, p.getAttribute(a)); p.removeAttribute(a); } });
    wrap.hidden = p.hidden;
    p.hidden = false;
    p.replaceWith(wrap);
    const more = document.createElement('p');
    for (let n = rest; n;) { const next = n.nextSibling; more.append(n); n = next; }
    const d = document.createElement('details');
    d.className = 'more more-help';
    const sum = document.createElement('summary');
    sum.textContent = p.dataset.more || 'Saiba mais';
    d.append(sum, more);
    p.removeAttribute('class');
    p.removeAttribute('data-more');
    wrap.append(p, d);
  });
}
splitHelp();
