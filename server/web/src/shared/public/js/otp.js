/*
 * Código de 6 dígitos da verificação em duas etapas: um dígito por caixa. O campo original (name="code") fica
 * escondido e é ele que vai no envio; sem JavaScript, ele aparece como antes.
 *
 *   <input data-otp ...>             só o código do aplicativo
 *   <input data-otp="recovery" ...>  aceita também o código de recuperação: um link troca para o campo comum
 *
 * Digitar avança, apagar volta, as setas andam entre as caixas e colar (ou o preenchimento automático do
 * celular) espalha os 6 dígitos. Incompleto, o formulário não é enviado.
 */
(function () {
  'use strict';

  var DIGITS = 6;

  function setup(original) {
    var form = original.form;
    var label = form && form.querySelector('label[for="' + original.id + '"]');
    var recovery = original.dataset.otp === 'recovery';

    var group = document.createElement('div');
    group.className = 'otp-boxes';
    group.setAttribute('role', 'group');
    if (label) {
      if (!label.id) label.id = original.id + '-label';
      group.setAttribute('aria-labelledby', label.id);
    }
    var boxes = [];
    for (var i = 0; i < DIGITS; i += 1) {
      var box = document.createElement('input');
      box.type = 'text';
      box.className = 'form-control otp-box';
      box.inputMode = 'numeric';
      box.autocomplete = i === 0 ? 'one-time-code' : 'off';
      box.maxLength = DIGITS; // o preenchimento automático e o colar chegam inteiros na primeira caixa
      box.id = original.id + '-' + (i + 1);
      box.setAttribute('aria-label', 'Dígito ' + (i + 1) + ' de ' + DIGITS);
      boxes.push(box);
      group.appendChild(box);
    }
    if (label) label.htmlFor = boxes[0].id;

    var feedback = document.createElement('div');
    feedback.className = 'invalid-feedback';
    feedback.textContent = 'Digite os 6 números do aplicativo.';

    var toggle = null;
    if (recovery) {
      toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'btn btn-link btn-sm px-0 otp-toggle';
    }

    original.after(group, feedback);
    if (toggle) feedback.after(toggle);

    var usingBoxes = true;
    var code = function () { return boxes.map(function (b) { return b.value; }).join(''); };
    var sync = function () {
      original.value = code();
      group.classList.remove('is-invalid');
      feedback.classList.remove('d-block');
    };

    function fill(from, text) {
      var digits = String(text).replace(/\D/g, '').slice(0, DIGITS - from).split('');
      digits.forEach(function (d, k) { boxes[from + k].value = d; });
      var next = Math.min(from + digits.length, DIGITS - 1);
      boxes[next].focus();
      boxes[next].select();
      sync();
    }

    boxes.forEach(function (box, idx) {
      box.addEventListener('input', function () {
        var v = box.value.replace(/\D/g, '');
        if (v.length > 1) { box.value = ''; fill(idx, v); return; }
        box.value = v;
        sync();
        if (v && idx < DIGITS - 1) { boxes[idx + 1].focus(); boxes[idx + 1].select(); }
      });
      box.addEventListener('keydown', function (e) {
        if (e.key === 'Backspace' && !box.value && idx > 0) {
          e.preventDefault();
          boxes[idx - 1].value = '';
          boxes[idx - 1].focus();
          sync();
        } else if (e.key === 'ArrowLeft' && idx > 0) {
          e.preventDefault(); boxes[idx - 1].focus(); boxes[idx - 1].select();
        } else if (e.key === 'ArrowRight' && idx < DIGITS - 1) {
          e.preventDefault(); boxes[idx + 1].focus(); boxes[idx + 1].select();
        }
      });
      box.addEventListener('paste', function (e) {
        var text = (e.clipboardData || window.clipboardData).getData('text');
        if (!/\d/.test(text)) return;
        e.preventDefault();
        fill(idx, text);
      });
      box.addEventListener('focus', function () { box.select(); });
    });

    function show(boxesOn) {
      usingBoxes = boxesOn;
      group.hidden = !boxesOn;
      feedback.classList.remove('d-block');
      original.classList.toggle('d-none', boxesOn);
      original.value = boxesOn ? code() : '';
      if (toggle) toggle.textContent = boxesOn ? 'Usar um código de recuperação' : 'Usar o código do aplicativo (6 números)';
      if (label && boxesOn) label.htmlFor = boxes[0].id;
      if (label && !boxesOn) label.htmlFor = original.id;
    }
    if (toggle) {
      toggle.addEventListener('click', function () {
        show(!usingBoxes);
        (usingBoxes ? boxes[0] : original).focus();
      });
    }

    // Antes da validação da página (jQuery Validate ignora o campo escondido): incompleto não sai
    if (form) {
      form.addEventListener('submit', function (e) {
        if (!usingBoxes) return;
        sync();
        if (code().length === DIGITS) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        group.classList.add('is-invalid');
        feedback.classList.add('d-block');
        var empty = boxes.find(function (b) { return !b.value; }) || boxes[0];
        empty.focus();
      }, true);
    }

    show(true);
    if (original.autofocus) boxes[0].focus();
  }

  document.querySelectorAll('input[data-otp]').forEach(setup);
})();
