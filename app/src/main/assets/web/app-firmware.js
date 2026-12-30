'use strict';
/* Firmware do ESP32 da escuta CAN pelo Bluetooth: o cartão em Ajustes → Conexões → Escuta CAN (versões, situação,
   botão de segurar 3 s, progresso) e a pergunta "Firmware novo…" ao abrir o app parado ou ao fim da captura.
   Nunca com o carro andando. A gravação em si é do app (ponte AndroidFirmware); a assinatura quem confere é o ESP32. */
const FW_LATER_KEY = 'fw_ask_later_until';
const FW_LATER_MS = 24 * 3600e3;
const FW_POLL_MS = 700;
const FW_RETRY_MS = 5000;
const FW_RETRY_MAX = 60;

let fwStatus = null;
let fwPollTimer = null;
let fwBusy = false;
let fwAsked = false;
let fwRetryTimer = null;

function fwLoadStatus() {
  fwStatus = typeof bridge.getFirmwareStatus === 'function' ? parse(bridge.getFirmwareStatus(), null) : null;
  return fwStatus;
}

/** Compara versões por componente ("2.10" > "2.9"); null se alguma não é versão. */
function fwCompare(a, b) {
  const ok = (v) => typeof v === 'string' && /^\d{1,3}(\.\d{1,3}){0,3}$/.test(v);
  if (!ok(a) || !ok(b)) return null;
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** Situação do cartão: [tipo da marca (ok, warn, bad, wait), texto]. */
function fwSituation(s) {
  if (s.emAndamento) return ['wait', 'Atualização em andamento…'];
  if (s.invalida) return ['bad', `A versão ${s.invalida} não subiu; o ESP32 voltou para a ${s.voltouPara || 'anterior'}.`];
  if (s.voltou) return ['bad', 'A última atualização não subiu; o ESP32 voltou para a versão anterior.'];
  if (s.problema) return ['bad', s.problema];
  if (!s.noApp) return ['wait', 'Este app não traz firmware para gravar no ESP32.'];
  if (!s.conhecido || !s.noEsp32) return ['wait', 'O app ainda não viu a versão do ESP32: ela aparece depois de uma captura. O botão confere antes de gravar.'];
  if (!s.aceitaOta) return ['warn', 'Gravação só pelo cabo USB: este firmware não aceita atualização pelo app.'];
  const cmp = fwCompare(s.noApp, s.noEsp32);
  if (cmp == null) return ['wait', 'Versão do ESP32 desconhecida.'];
  if (cmp > 0) return ['warn', 'Versão nova disponível.'];
  if (cmp === 0) return ['ok', 'Atualizado.'];
  return ['ok', 'O ESP32 tem uma versão mais nova que a do app.'];
}

function renderFirmwareCard() {
  if (typeof renderCanMore === 'function') queueMicrotask(renderCanMore); // resumo do "Avançado" (app-dispositivo.js)
  const s = fwLoadStatus();
  const box = $('fw-box');
  box.hidden = !s || (!s.noApp && !s.noEsp32);
  if (box.hidden) return;
  $('fw-esp').textContent = s.noEsp32 || '--';
  $('fw-app').textContent = s.noApp || '--';
  const [kind, text] = fwSituation(s);
  $('fw-situacao').innerHTML = html`${mark(kind)} ${text}`;
  const btn = $('fw-update');
  $('fw-row').hidden = !s.podeAtualizar && !fwBusy;
  // Mesma versão: "Gravar de novo" (teste de bancada); versão do app mais antiga não chega aqui (podeAtualizar falso)
  if (!fwBusy) setFwButtonLabel(btn, fwCompare(s.noApp, s.noEsp32) === 0 ? 'Gravar de novo' : 'Atualizar o firmware');
  $('fw-captura').hidden = !s.capturando || fwBusy;
  fwUpdateButtonState();
  if (s.emAndamento && !fwPollTimer) fwStartPoll();
}

/** Troca só o texto do botão: o hold.js pôs a faixa de "segurar" como primeiro filho. */
function setFwButtonLabel(btn, text) {
  const node = [...btn.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim());
  if (node) node.textContent = text; else btn.append(text);
}

function fwUpdateButtonState() {
  $('fw-update').disabled = fwBusy || driveMoving;
}

function fwShowProgress(p) {
  const bar = $('fw-progress');
  bar.hidden = !p.ativo && p.ok == null;
  if (p.pct != null) bar.value = p.pct; else bar.removeAttribute('value'); // sem número: barra indeterminada
  let text = p.mensagem || '';
  if (p.fase === 'enviando' && p.total > 0) text += ` ${fmt(p.enviados / 1024)} de ${fmt(p.total / 1024)} KB (${fmt(p.pct)} %).`;
  $('fw-msg').textContent = text;
}

function fwStartPoll() {
  clearInterval(fwPollTimer);
  const tick = () => {
    const p = parse(bridge.getFirmwareProgress(), null);
    if (!p) return;
    fwShowProgress(p);
    if (!p.ativo && !fwBusy) fwStopPoll(); // a tela foi reaberta no meio: acabou
  };
  tick();
  fwPollTimer = setInterval(tick, FW_POLL_MS);
}

function fwStopPoll() {
  clearInterval(fwPollTimer);
  fwPollTimer = null;
}

/** A mesma frase do app (FirmwareUpdate.sameVersionMessage). */
function fwSameText(version) {
  return `O ESP32 já está com o firmware ${version}, a versão deste app. Gravar de novo mesmo assim?`;
}

/** O ESP32 já tem a versão do app: só grava de novo se a pessoa confirmar. */
function fwAskSame(version) {
  $('fw-same-dialog-text').textContent = fwSameText(version);
  if (typeof $('fw-same-dialog').showModal === 'function') $('fw-same-dialog').showModal();
}

/** [overwrite]: a pessoa já confirmou gravar de novo a mesma versão. */
async function fwStart(overwrite = false) {
  const s = fwLoadStatus();
  if (!s || !s.podeAtualizar) { toast('Atualização do firmware indisponível agora.', true); return; }
  if (driveMoving) { toast('Com o carro andando, não dá para gravar o firmware.', true); return; }
  // Versão já conhecida e igual à do app: pergunta antes de conectar (a sessão confere de novo depois de conectar)
  if (!overwrite && fwCompare(s.noApp, s.noEsp32) === 0) { fwAskSame(s.noApp); return; }
  $('fw-update').classList.remove('fw-attention');
  fwBusy = true;
  fwUpdateButtonState();
  $('fw-captura').hidden = true;
  fwStartPoll();
  // Segurar o botão já é a confirmação; com a captura rodando, o aviso no cartão diz que ela será encerrada
  const raw = await nativeAsync((id) => bridge.startFirmwareUpdate(id, !!s.capturando, !!overwrite))
    .catch((e) => JSON.stringify({ ok: false, mensagem: e.message }));
  const r = parse(raw, { ok: false, mensagem: 'Resposta inválida do app.' });
  fwBusy = false;
  fwStopPoll();
  // A sessão conectou e viu a mesma versão (o app ainda não a conhecia): nada foi enviado; pergunta
  if (r.mesmaVersao) {
    $('fw-progress').hidden = true;
    $('fw-msg').textContent = '';
    renderFirmwareCard();
    fwAskSame(r.mesmaVersao);
    return;
  }
  fwShowProgress(parse(bridge.getFirmwareProgress(), { ativo: false, ok: r.ok, mensagem: r.mensagem }));
  $('fw-msg').textContent = r.mensagem || '';
  toast(r.mensagem, !r.ok);
  renderFirmwareCard();
}

holdToConfirm($('fw-update'), () => fwStart(false));
$('fw-same-dialog-cancel').addEventListener('click', () => $('fw-same-dialog').close());
$('fw-same-dialog-go').addEventListener('click', () => {
  $('fw-same-dialog').close();
  if (driveMoving) { toast('Com o carro andando, não dá para gravar o firmware.', true); return; }
  fwStart(true);
});

/* ---------------------------------------------------------------- Pergunta ao abrir o app ou ao fim da captura */
function fwCanAskNow() {
  if (driveMoving) return false;
  // Viagem gravando: não pergunta (a gravação encerraria a captura); pergunta quando ela terminar
  if (lastState && lastState.running) return false;
  let until = 0;
  try { until = Number(localStorage.getItem(FW_LATER_KEY)) || 0; } catch (e) { /* sem armazenamento: pergunta */ }
  return Date.now() >= until;
}

function fwMaybeAsk(tries = 0) {
  clearTimeout(fwRetryTimer);
  if (fwAsked || fwBusy || !fwCanAskNow()) return;
  const s = fwLoadStatus();
  if (!s || !s.oferecer) return;
  // Outro aviso aberto (boas-vindas, resumo da viagem): espera ele fechar
  if (document.querySelector('dialog[open]')) {
    if (tries < FW_RETRY_MAX) fwRetryTimer = setTimeout(() => fwMaybeAsk(tries + 1), FW_RETRY_MS);
    return;
  }
  $('fw-dialog-text').textContent = `Firmware novo para a escuta CAN (${s.noEsp32} → ${s.noApp}). Atualizar agora?`;
  fwAsked = true;
  if (typeof $('fw-dialog').showModal === 'function') $('fw-dialog').showModal();
}

/** Chamado a cada estado do app (app-painel.js): carro andou, fecha a pergunta; captura terminou, pergunta. */
function fwOnState(s, wasRunning) {
  if (driveMoving && $('fw-dialog').open) $('fw-dialog').close();
  if (driveMoving && $('fw-same-dialog').open) $('fw-same-dialog').close();
  if (!$('fw-box').hidden) {
    fwUpdateButtonState();
    if (fwStatus && !fwBusy && !!fwStatus.capturando !== !!s.running) renderFirmwareCard();
  }
  if (wasRunning && !s.running) setTimeout(() => fwMaybeAsk(), 3000);
}

$('fw-dialog-later').addEventListener('click', () => {
  try { localStorage.setItem(FW_LATER_KEY, String(Date.now() + FW_LATER_MS)); } catch (e) { /* vale até fechar o app */ }
  $('fw-dialog').close();
});
$('fw-dialog-go').addEventListener('click', () => {
  $('fw-dialog').close();
  const btn = $('fw-update');
  showInSettings($('fw-box'));
  setTimeout(() => {
    btn.classList.add('fw-attention');
    btn.focus({ preventScroll: true });
    $('fw-msg').textContent = `Segure “${btn.textContent.trim()}” por 3 segundos para começar.`;
  }, 120);
});
