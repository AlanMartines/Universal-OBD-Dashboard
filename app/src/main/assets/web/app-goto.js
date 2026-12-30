'use strict';
/*
 * "Ir para…": a mesma paleta do painel web (shared/public/js/palette.js), aberta pela lupa da barra do alto
 * (ou Ctrl+K). Procura sem acento entre as telas (.tab, inclusive as abas internas do Diagnóstico), as seções
 * dos Ajustes (.settings-item) e os botões marcados com data-cmd="Rótulo" (grupo "Ações"). Tudo montado com
 * createElement e textContent (CSP). Com o carro andando e a trava ligada (#drive-lock), só o Painel e os
 * Detalhes aparecem. Setas escolhem, Enter abre, Esc, o ✕, tocar fora e o Voltar do Android fecham.
 */
const gotoNorm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
let gotoItems = [];
let gotoShown = [];
let gotoSel = 0;
let gotoRan = false;

/** Ícone do item: cópia do SVG da aba ou da seção; nas ações, uma seta. */
function gotoIcon(src) {
  const svg = src && src.querySelector('svg');
  if (svg) {
    const c = svg.cloneNode(true);
    c.removeAttribute('class');
    c.setAttribute('aria-hidden', 'true');
    return c;
  }
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', 'M5 12h14M13 6l6 6-6 6');
  p.setAttribute('fill', 'none');
  p.setAttribute('stroke', 'currentColor');
  p.setAttribute('stroke-width', '1.8');
  p.setAttribute('stroke-linecap', 'round');
  p.setAttribute('stroke-linejoin', 'round');
  s.appendChild(p);
  return s;
}

/** Com o carro andando e a trava ligada, só as telas livres (Painel e Detalhes) e as ações de fora das telas. */
function gotoDriveBlocked() {
  return typeof driveLockEnabled === 'function' && driveLockEnabled() && typeof driveMoving !== 'undefined' && driveMoving
    && typeof drivePassengerTrip !== 'undefined' && drivePassengerTrip == null;
}
const gotoTabFree = (tab) => typeof DRIVE_FREE_TABS === 'undefined' || DRIVE_FREE_TABS.has(tab);

/** Abre a tela de [b] (aba ou subtela dos Ajustes) e os <details> em volta, antes de acionar o botão. */
function gotoReveal(b) {
  if (b.closest('.settings-sub')) { showInSettings(b); return; }
  const page = b.closest('.tab-page');
  if (page) {
    const tab = document.querySelector(`.tab[data-tab="${page.id.replace(/^tab-/, '')}"]`);
    if (tab && !tab.classList.contains('active')) tab.click();
  }
  openDetailsAround(b);
  if (b.scrollIntoView) b.scrollIntoView({ block: 'center' });
}

function gotoCollect() {
  const items = [];
  const seen = new Set();
  const blocked = gotoDriveBlocked();
  const add = (group, label, icon, run, extra = '', hint = '') => {
    if (!label || seen.has(group + label)) return;
    seen.add(group + label);
    items.push({ group, label, hint, icon, run, key: gotoNorm(label + ' ' + hint + ' ' + group + ' ' + extra) });
  };
  // Telas: as da barra de baixo e do "Mais"; as do Diagnóstico com o nome do grupo
  const navIcon = (tab) => document.querySelector(`.tabs .tab[data-tab="${tab}"]`);
  document.querySelectorAll('.tab[data-tab]').forEach((b) => {
    const tab = b.dataset.tab;
    if (blocked && !gotoTabFree(tab)) return;
    const diag = b.classList.contains('diag-tab');
    const label = (diag ? 'Diagnóstico › ' : '') + (b.getAttribute('aria-label') || b.textContent.trim());
    add('Telas', label, gotoIcon(diag ? $('nav-diag') : navIcon(tab) || b), () => b.click(), diag ? 'detalhes sensores falhas' : '');
  });
  if (!blocked) {
    // Seções dos Ajustes (e o Sobre)
    const settingsTab = document.querySelector('.tab[data-tab="settings"]');
    document.querySelectorAll('#settings-menu .settings-item').forEach((b) => {
      const name = b.querySelector('.si-text b');
      const sum = b.querySelector('.si-text small');
      add('Ajustes', name ? name.textContent.trim() : '', gotoIcon(b), () => {
        if (settingsTab && !settingsTab.classList.contains('active')) settingsTab.click();
        if (b.dataset.sub) openSettingsSub(b.dataset.sub); else b.click();
      }, 'ajustes configuracoes ' + (sum ? sum.textContent : ''));
    });
  }
  // Ações: qualquer botão com data-cmd que esteja disponível (dentro de uma subtela dos Ajustes também vale)
  document.querySelectorAll('[data-cmd]').forEach((b) => {
    if (b.disabled) return;
    const hidden = b.closest('[hidden]');
    if (hidden && !hidden.classList.contains('settings-sub')) return;
    const page = b.closest('.tab-page');
    if (blocked && (b.closest('.settings-sub') || (page && !gotoTabFree(page.id.replace(/^tab-/, ''))))) return;
    const label = (b.dataset.cmd || '').trim() || b.textContent.trim();
    add('Ações', label, gotoIcon(null), () => { gotoReveal(b); setTimeout(() => b.click(), 80); }, b.textContent);
  });
  // Comando fixo: a folha "Visual" do Painel (temas, luz, cor, telas e foco)
  if (window.Dash && Dash.openVisual) {
    add('Comandos', 'Visual do Painel', gotoIcon(navIcon('dash')), () => {
      const dash = document.querySelector('.tab[data-tab="dash"]');
      if (dash && !dash.classList.contains('active')) dash.click();
      setTimeout(() => Dash.openVisual(), 60);
    }, 'tema luz dia noite cor telas auto foco aparencia mostradores');
  }
  return items;
}

function gotoMark() {
  $('goto-list').querySelectorAll('.goto-item').forEach((li) => {
    const on = li.id === 'goto-' + gotoSel;
    li.classList.toggle('active', on);
    li.setAttribute('aria-selected', String(on));
    if (on) li.scrollIntoView({ block: 'nearest' });
  });
  if (gotoShown.length) $('goto-q').setAttribute('aria-activedescendant', 'goto-' + gotoSel);
  else $('goto-q').removeAttribute('aria-activedescendant');
}

function gotoRender() {
  const q = gotoNorm($('goto-q').value).split(/\s+/).filter(Boolean);
  gotoShown = gotoItems.filter((it) => q.every((w) => it.key.includes(w)));
  const list = $('goto-list');
  list.replaceChildren();
  let group = '';
  gotoShown.forEach((it, i) => {
    if (it.group !== group) {
      group = it.group;
      const h = document.createElement('li');
      h.className = 'goto-group';
      h.setAttribute('role', 'presentation');
      h.textContent = group;
      list.appendChild(h);
    }
    const li = document.createElement('li');
    li.className = 'goto-item';
    li.id = 'goto-' + i;
    li.setAttribute('role', 'option');
    const tx = document.createElement('span');
    tx.textContent = it.label;
    li.append(it.icon.cloneNode(true), tx);
    li.addEventListener('click', () => gotoChoose(i));
    list.appendChild(li);
  });
  if (!gotoShown.length) {
    const none = document.createElement('li');
    none.className = 'goto-empty';
    none.textContent = 'Nada encontrado';
    list.appendChild(none);
  }
  gotoMark();
}

function gotoChoose(i) {
  const it = gotoShown[i];
  if (!it) return;
  gotoRan = true;
  $('goto-dialog').close();
  it.run();
}

function gotoOpen() {
  const d = $('goto-dialog');
  if (d.open) return;
  if (typeof setMoreOpen === 'function') setMoreOpen(false);
  gotoItems = gotoCollect();
  $('goto-lock').hidden = !gotoDriveBlocked();
  $('goto-q').value = '';
  gotoSel = 0;
  gotoRan = false;
  gotoRender();
  d.showModal();
  $('goto-q').focus();
}

$('goto-open').addEventListener('click', gotoOpen);
$('goto-close').addEventListener('click', () => $('goto-dialog').close());
$('goto-dialog').addEventListener('click', (e) => { if (e.target === $('goto-dialog')) $('goto-dialog').close(); });
// Fechou sem escolher: o foco volta à lupa (escolhendo, fica onde a tela nova o pôs)
$('goto-dialog').addEventListener('close', () => { if (!gotoRan && !document.querySelector('dialog[open]')) $('goto-open').focus({ preventScroll: true }); });
$('goto-q').addEventListener('input', () => { gotoSel = 0; gotoRender(); });
$('goto-q').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!gotoShown.length) return;
    gotoSel = (gotoSel + (e.key === 'ArrowDown' ? 1 : gotoShown.length - 1)) % gotoShown.length;
    gotoMark();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    gotoChoose(gotoSel);
  }
});
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')) {
    e.preventDefault();
    if ($('goto-dialog').open) $('goto-dialog').close(); else gotoOpen();
  }
});
