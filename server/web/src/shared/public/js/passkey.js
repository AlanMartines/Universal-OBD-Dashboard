/*
 * Passkeys (WebAuthn) nos formulários do painel, sem biblioteca externa:
 *
 *   <form method="post" action="/x" data-passkey="create|get" data-passkey-options="/x/opcoes">
 *     <input type="hidden" name="credential">  (preenchido aqui)
 *     <div data-passkey-status></div>          (mensagens)
 *   </form>
 *
 * No envio, pede as opções ao painel (POST com o _csrf ou o formToken do próprio formulário), chama o aparelho
 * (digital, rosto, PIN ou chave de segurança), põe a resposta no campo escondido e envia o formulário normalmente.
 * Sem suporte a passkeys no navegador, tudo o que tem [data-passkey-ui] fica escondido e [data-passkey-ui-off] aparece.
 */
(function () {
  'use strict';

  var supported = Boolean(window.PublicKeyCredential && navigator.credentials && window.fetch);
  document.querySelectorAll('[data-passkey-ui]').forEach(function (el) { el.hidden = !supported; });
  document.querySelectorAll('[data-passkey-ui-off]').forEach(function (el) { el.hidden = supported; });
  if (!supported) return;

  function toBuffer(text) {
    var s = String(text).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out.buffer;
  }
  function toText(buffer) {
    var bytes = new Uint8Array(buffer);
    var s = '';
    for (var i = 0; i < bytes.length; i += 1) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function withIds(list) {
    return (list || []).map(function (c) { return { type: c.type || 'public-key', id: toBuffer(c.id), transports: c.transports }; });
  }

  function creationOptions(o) {
    var p = Object.assign({}, o);
    p.challenge = toBuffer(o.challenge);
    p.user = Object.assign({}, o.user, { id: toBuffer(o.user.id) });
    p.excludeCredentials = withIds(o.excludeCredentials);
    return p;
  }
  function requestOptions(o) {
    var p = Object.assign({}, o);
    p.challenge = toBuffer(o.challenge);
    if (o.allowCredentials) p.allowCredentials = withIds(o.allowCredentials);
    return p;
  }
  function credentialJSON(cred) {
    var r = cred.response;
    var out = {
      id: cred.id,
      rawId: toText(cred.rawId),
      type: cred.type,
      clientExtensionResults: cred.getClientExtensionResults ? cred.getClientExtensionResults() : {},
      response: { clientDataJSON: toText(r.clientDataJSON) },
    };
    if (cred.authenticatorAttachment) out.authenticatorAttachment = cred.authenticatorAttachment;
    if (r.attestationObject) {
      out.response.attestationObject = toText(r.attestationObject);
      if (r.getTransports) out.response.transports = r.getTransports();
    } else {
      out.response.authenticatorData = toText(r.authenticatorData);
      out.response.signature = toText(r.signature);
      if (r.userHandle) out.response.userHandle = toText(r.userHandle);
    }
    return out;
  }

  function setup(form) {
    var mode = form.dataset.passkey;
    var button = form.querySelector('[type="submit"]');
    var field = form.querySelector('input[name="credential"]');
    var status = form.querySelector('[data-passkey-status]');
    var busy = false;

    function say(text, tone) {
      if (!status) return;
      status.textContent = text || '';
      status.className = 'small mt-2 ' + (tone === 'error' ? 'text-danger' : 'text-body-secondary');
      status.hidden = !text;
    }

    form.addEventListener('submit', function (e) {
      if (field.value) return; // segunda volta: já tem a resposta do aparelho
      e.preventDefault();
      if (busy || !form.reportValidity()) return;
      busy = true;
      if (button) button.disabled = true;
      say('Siga as instruções do aparelho (digital, rosto ou PIN)…');

      var body = new URLSearchParams();
      ['_csrf', 'formToken'].forEach(function (name) {
        var input = form.querySelector('input[name="' + name + '"]');
        if (input) body.set(name, input.value);
      });
      fetch(form.dataset.passkeyOptions, { method: 'POST', body: body, credentials: 'same-origin', headers: { Accept: 'application/json' } })
        .then(function (res) { return res.json().catch(function () { return { error: 'O painel não respondeu. Tente de novo.' }; }); })
        .then(function (data) {
          if (data.reauth) { window.location.assign(data.reauth); return null; }
          if (!data.options) throw new Error(data.error || 'Não deu para começar. Tente de novo.');
          return mode === 'create'
            ? navigator.credentials.create({ publicKey: creationOptions(data.options) })
            : navigator.credentials.get({ publicKey: requestOptions(data.options) });
        })
        .then(function (cred) {
          if (!cred) return;
          field.value = JSON.stringify(credentialJSON(cred));
          say('Conferindo…');
          form.submit();
        })
        .catch(function (err) {
          busy = false;
          if (button) button.disabled = false;
          var name = err && err.name;
          if (name === 'NotAllowedError' || name === 'AbortError') say('Cancelado ou o tempo acabou. Tente de novo quando quiser.', 'error');
          else if (name === 'InvalidStateError') say('Este aparelho já tem uma passkey desta conta.', 'error');
          else if (name === 'SecurityError') say('Passkeys só funcionam no endereço oficial do painel, com HTTPS.', 'error');
          else say((err && err.message) || 'Não deu certo. Tente de novo.', 'error');
        });
    });
  }

  document.querySelectorAll('form[data-passkey]').forEach(setup);
})();
