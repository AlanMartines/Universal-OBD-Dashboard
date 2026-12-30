'use strict';
/* Senha do Bluetooth da escuta CAN (firmware 2.7 ou mais novo), no cartão Ajustes → Conexões → Escuta CAN: a situação
   (de fábrica, própria, recusada), a troca pela conexão da escuta em andamento (só com a senha aceita) e a senha que o
   app usa. A tela nunca recebe a senha guardada; a ponte (AndroidFirmware) confere o formato de novo. */
const SENHA_MIN = 4;
const SENHA_MAX = 16;

let senhaStatus = null;
let senhaChave = '';
let senhaBusy = false;

/** Problema da senha digitada (as mesmas mensagens do app nativo); null se serve. */
function senhaProblema(v) {
  if (!v) return 'Digite a senha.';
  if (v.length < SENHA_MIN) return `A senha precisa ter pelo menos ${SENHA_MIN} caracteres.`;
  if (v.length > SENHA_MAX) return `A senha pode ter no máximo ${SENHA_MAX} caracteres.`;
  if (!/^[A-Za-z0-9]+$/.test(v)) return 'Use só letras sem acento e números (sem espaço nem símbolo).';
  return null;
}

/** Situação: [tipo da marca (ok, warn, bad, wait), texto]. */
function senhaSituacao(s) {
  if (s.estado === 'recusada') return ['bad', 'O ESP32 recusou a senha. Digite a senha do Bluetooth da escuta.'];
  if (s.estado === 'espera') {
    return ['bad', s.esperaS > 0
      ? `Muitas senhas erradas: o ESP32 recusa novas tentativas por ${s.esperaS} s. Confira a senha do Bluetooth da escuta.`
      : 'Muitas senhas erradas: confira a senha do Bluetooth da escuta antes de conectar de novo.'];
  }
  if (s.padrao === true) return ['warn', 'Troque a senha do Bluetooth: ainda é a de fábrica (1234).'];
  if (s.padrao === false) return ['ok', 'Senha própria.'];
  if (s.estado === 'aceita') return ['ok', 'Senha aceita.'];
  return ['wait', 'O app ainda não viu se o ESP32 pede senha: aparece depois de uma captura (firmware 2.7 ou mais novo).'];
}

/** Texto com a marca de estado na frente, sem HTML. */
function senhaTextoComMarca(el, kind, text) {
  const m = document.createElement('span');
  m.className = `st st-${kind}`;
  m.setAttribute('aria-hidden', 'true');
  el.replaceChildren(m, ' ' + text);
}

function renderSenhaCard() {
  if (typeof renderCanMore === 'function') queueMicrotask(renderCanMore); // resumo do "Avançado" (app-dispositivo.js)
  const s = typeof bridge.getEscutaSenha === 'function' ? parse(bridge.getEscutaSenha(), null) : null;
  senhaStatus = s;
  const box = $('senha-box');
  box.hidden = !s;
  if (!s) return;
  const [kind, text] = senhaSituacao(s);
  senhaTextoComMarca($('senha-situacao'), kind, text);
  const recusada = s.estado === 'recusada' || s.estado === 'espera';
  $('senha-app').classList.toggle('fw-attention', recusada);
  $('senha-trocar').disabled = senhaBusy || !s.podeTrocar;
  $('senha-trocar-dica').hidden = !!s.podeTrocar;
}

/** Chamado a cada estado do app (app-painel.js): a escuta conectou, a senha foi aceita ou recusada. */
function senhaOnState(s) {
  const i = s.canInfo || {};
  const chave = [s.running, s.canLink, i.senhaEstado, i.senhaPadrao].join('|');
  if (chave === senhaChave) return;
  senhaChave = chave;
  if (!$('can-card').hidden) renderSenhaCard();
}

$('senha-app-salvar').addEventListener('click', () => {
  const input = $('senha-app');
  const v = input.value;
  const problema = senhaProblema(v);
  if (problema) { $('senha-msg').textContent = problema; toast(problema, true); return; }
  const r = parse(bridge.setEscutaSenhaApp(v), { ok: false, mensagem: 'Resposta inválida do app.' });
  $('senha-msg').textContent = r.mensagem || '';
  toast(r.mensagem, !r.ok);
  if (r.ok) input.value = '';
  renderSenhaCard();
});

$('senha-trocar').addEventListener('click', () => {
  const s = parse(bridge.getEscutaSenha(), null);
  if (!s || !s.podeTrocar) { toast('Para trocar, a escuta precisa estar conectada com a senha aceita.', true); renderSenhaCard(); return; }
  $('senha-nova').value = '';
  $('senha-repetir').value = '';
  $('senha-dialog-msg').textContent = '';
  $('senha-dialog-ok').disabled = false;
  if (typeof $('senha-dialog').showModal === 'function') $('senha-dialog').showModal();
  $('senha-nova').focus();
});

$('senha-dialog-cancelar').addEventListener('click', () => $('senha-dialog').close());

$('senha-dialog-ok').addEventListener('click', async () => {
  const nova = $('senha-nova').value;
  const repetida = $('senha-repetir').value;
  const problema = senhaProblema(nova) || (nova !== repetida ? 'As duas senhas não são iguais.' : null);
  const msg = $('senha-dialog-msg');
  if (problema) { msg.textContent = problema; return; }
  senhaBusy = true;
  $('senha-dialog-ok').disabled = true;
  msg.textContent = 'Mandando a senha nova ao ESP32…';
  const raw = await nativeAsync((id) => bridge.trocarEscutaSenha(id, nova, repetida))
    .catch((e) => JSON.stringify({ ok: false, mensagem: e.message }));
  const r = parse(raw, { ok: false, mensagem: 'Resposta inválida do app.' });
  senhaBusy = false;
  $('senha-dialog-ok').disabled = false;
  if (r.ok) {
    $('senha-dialog').close();
    $('senha-msg').textContent = r.mensagem || '';
  } else {
    msg.textContent = r.mensagem || 'A senha não foi trocada.';
  }
  toast(r.mensagem, !r.ok);
  renderSenhaCard();
});

// Fechar o diálogo apaga o que foi digitado
$('senha-dialog').addEventListener('close', () => {
  $('senha-nova').value = '';
  $('senha-repetir').value = '';
});
