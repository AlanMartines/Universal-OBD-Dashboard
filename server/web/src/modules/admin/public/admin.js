/* Novo usuário: a conta só é pedida para o perfil Usuário (Super Admin); os veículos e o prazo, só para o
 * Mecânico (dono da conta). O servidor valida de qualquer forma. */
(function () {
  'use strict';

  var role = document.getElementById('new-role');
  if (!role) return;
  var box = document.getElementById('new-account-box');
  var account = document.getElementById('new-account');
  var mechanic = document.getElementById('new-mechanic-box');

  function sync() {
    if (box && account) {
      var needed = role.value === 'user';
      box.hidden = !needed;
      account.disabled = !needed;
      account.required = needed;
    }
    if (mechanic) {
      var isMechanic = role.value === 'mechanic';
      mechanic.hidden = !isMechanic;
      mechanic.querySelectorAll('input, select').forEach(function (el) { el.disabled = !isMechanic; });
    }
  }
  role.addEventListener('change', sync);
  sync();
}());

/* Regras do painel como interruptores: mudar o interruptor envia o formulário (a confirmação do confirm.js vale
 * igual). Se a pessoa cancelar a pergunta, o interruptor volta para o estado salvo. O botão de enviar fica só
 * para quem está sem script. */
(function () {
  'use strict';

  var switches = document.querySelectorAll('[data-regra-switch]');
  if (!switches.length) return;
  var enviando = false;
  var ok = document.getElementById('confirm-ok');
  if (ok) ok.addEventListener('click', function () { enviando = true; });
  var modal = document.getElementById('confirm-modal');
  if (modal) {
    modal.addEventListener('hidden.bs.modal', function () {
      if (enviando) return;
      switches.forEach(function (s) { s.checked = s.defaultChecked; s.disabled = false; });
    });
  }
  switches.forEach(function (s) {
    var form = s.closest('form');
    if (!form) return;
    form.querySelectorAll('.regra-enviar').forEach(function (b) { b.hidden = true; });
    s.addEventListener('change', function () {
      if (!form.hasAttribute('data-confirm')) { enviando = true; s.disabled = true; }
      if (form.requestSubmit) form.requestSubmit(); else form.submit();
    });
  });
}());
