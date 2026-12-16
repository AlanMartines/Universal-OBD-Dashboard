/*
 * Página Backup: copiar a chave gerada, campos do S3, lista do cofre, envio de arquivo para restaurar (com
 * andamento) e acompanhamento do trabalho em andamento. Tudo montado com createElement e textContent, sem
 * montar HTML a partir de texto, por causa da política de segurança do painel.
 */
(function () {
  'use strict';

  // ---------- Copiar a chave privada gerada ----------
  document.querySelectorAll('[data-copiar]').forEach(function (botao) {
    botao.addEventListener('click', function () {
      var campo = document.getElementById(botao.getAttribute('data-copiar'));
      if (!campo) return;
      campo.select();
      var pronto = function () { botao.textContent = 'Copiada'; };
      if (navigator.clipboard) navigator.clipboard.writeText(campo.value).then(pronto, function () { document.execCommand('copy'); pronto(); });
      else { document.execCommand('copy'); pronto(); }
    });
  });

  // ---------- Campos do S3 só quando o armazenamento é S3 ----------
  var tipo = document.getElementById('backup-tipo');
  var s3 = document.getElementById('backup-s3');
  if (tipo && s3) tipo.addEventListener('change', function () { s3.hidden = tipo.value !== 's3'; });

  // ---------- Lista do cofre ----------
  var carregar = document.getElementById('backup-carregar-cofre');
  var remotos = document.getElementById('backup-remotos');
  var info = document.getElementById('backup-cofre-info');
  if (carregar && remotos) {
    carregar.addEventListener('click', function () {
      carregar.disabled = true;
      info.textContent = 'Buscando a lista no cofre…';
      fetch('/admin/backup/cofre.json', { credentials: 'same-origin' })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
        .then(function (res) {
          if (!res.ok) throw new Error('falhou');
          while (remotos.firstChild) remotos.removeChild(remotos.firstChild);
          res.d.arquivos.forEach(function (a) {
            var o = document.createElement('option');
            o.value = 'remoto:' + a.caminho;
            o.textContent = a.caminho + ' · ' + (a.tamanho || '—');
            remotos.appendChild(o);
          });
          remotos.hidden = !res.d.arquivos.length;
          info.textContent = res.d.arquivos.length ? res.d.arquivos.length + ' backups no cofre.' : 'Nenhum backup no cofre.';
        })
        .catch(function () { info.textContent = 'Não foi possível ler o cofre. Confira a configuração.'; })
        .then(function () { carregar.disabled = false; });
    });
  }

  // ---------- Enviar um arquivo e restaurar ----------
  var envio = document.getElementById('backup-envio');
  if (envio) {
    var arquivo = document.getElementById('backup-envio-arquivo');
    var chave = document.getElementById('backup-envio-chave');
    var barra = document.getElementById('backup-envio-barra');
    var fill = document.getElementById('backup-envio-fill');
    var msg = document.getElementById('backup-envio-msg');
    var botao = document.getElementById('backup-envio-botao');
    envio.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var f = arquivo.files && arquivo.files[0];
      if (!f || !chave.value.trim()) return;
      var nome = f.name.replace(/[^A-Za-z0-9._-]/g, '_');
      if (!/\.(age|gpg)$/.test(nome)) { msg.textContent = 'O arquivo precisa terminar em .age ou .gpg.'; return; }
      if (!window.confirm('Restaurar este arquivo? O banco atual é guardado e trocado pelo do backup; quem estiver usando o painel precisa entrar de novo.')) return;
      var xhr = new XMLHttpRequest();
      xhr.open('POST', '/admin/backup/restaurar-arquivo');
      xhr.setRequestHeader('content-type', 'application/octet-stream');
      xhr.setRequestHeader('x-csrf-token', envio.getAttribute('data-csrf'));
      xhr.setRequestHeader('x-nome', nome);
      xhr.setRequestHeader('x-chave', btoa(unescape(encodeURIComponent(chave.value.trim()))));
      barra.hidden = false;
      botao.disabled = true;
      msg.textContent = 'Enviando…';
      xhr.upload.addEventListener('progress', function (e) {
        if (!e.lengthComputable) return;
        var pct = Math.round((e.loaded / e.total) * 100);
        fill.style.width = pct + '%';
        barra.setAttribute('aria-valuenow', String(pct));
      });
      xhr.addEventListener('load', function () {
        var d = {};
        try { d = JSON.parse(xhr.responseText); } catch (e) { d = {}; }
        if (xhr.status === 202) {
          chave.value = '';
          window.location.href = '/admin/backup?ok=restore_started';
          return;
        }
        if (d.error === 'reauth_required') {
          window.location.href = '/confirmar-senha?volta=' + encodeURIComponent('/admin/backup');
          return;
        }
        msg.textContent = d.message || 'O envio falhou.';
        botao.disabled = false;
        barra.hidden = true;
      });
      xhr.addEventListener('error', function () {
        msg.textContent = 'O envio falhou (conexão).';
        botao.disabled = false;
        barra.hidden = true;
      });
      xhr.send(f);
    });
  }

  // ---------- Trabalho em andamento ----------
  var cartao = document.getElementById('backup-trabalho');
  if (!cartao) return;
  // Logo depois de pedir, o trabalho pode ainda não ter começado: a página confere algumas vezes.
  var pedido = /[?&]ok=(backup_started|backup_test_started|restore_started|restore_undo_started)(&|$)/.test(window.location.search);
  if (cartao.hidden && !pedido) return;
  var fase = document.getElementById('backup-trabalho-fase');
  var tipoTxt = document.getElementById('backup-trabalho-tipo');
  var badge = document.getElementById('backup-trabalho-badge');
  var tentativas = cartao.hidden ? 4 : 0;
  function atualizar() {
    fetch('/admin/backup/estado.json', { credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (d && d.trabalho) {
          cartao.hidden = false;
          tentativas = 0;
          tipoTxt.textContent = d.trabalho.rotulo;
          fase.textContent = d.trabalho.fase;
          window.setTimeout(atualizar, 2500);
          return;
        }
        if (cartao.hidden) {
          tentativas -= 1;
          if (tentativas > 0) window.setTimeout(atualizar, 1500);
          return;
        }
        badge.textContent = 'Concluído';
        window.setTimeout(function () { window.location.reload(); }, 1000);
      })
      // Na troca do banco (restauração), a sessão pode deixar de existir: a página recarrega e pede o login.
      .catch(function () { window.setTimeout(function () { window.location.reload(); }, 4000); });
  }
  window.setTimeout(atualizar, 2000);
}());
