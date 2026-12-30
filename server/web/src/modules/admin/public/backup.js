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

  // ---------- Configuração em seções recolhidas: campo inválido abre a seção dele ----------
  var config = document.getElementById('backup-config');
  if (config && window.bootstrap) {
    config.addEventListener('invalid', function (e) {
      var secao = e.target.closest && e.target.closest('.accordion-collapse');
      if (secao && !secao.classList.contains('show')) window.bootstrap.Collapse.getOrCreateInstance(secao, { toggle: false }).show();
    }, true);
  }

  // ---------- Restaurar: da lista ou enviando um arquivo (um formulário por vez) ----------
  var origem = document.getElementById('restaurar-origem');
  function mostrarOrigem(valor) {
    document.querySelectorAll('[data-origem]').forEach(function (el) { el.hidden = el.getAttribute('data-origem') !== valor; });
  }
  if (origem) {
    origem.addEventListener('periodo', function (e) { mostrarOrigem(e.detail.valor); });
    if (window.periodo) mostrarOrigem(window.periodo.valor(origem));
  }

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
  var pedido = /[?&]ok=(backup_started|backup_test_started|restore_started|restore_undo_started|backup_cancel_requested)(&|$)/.test(window.location.search);
  if (cartao.hidden && !pedido) return;
  var fase = document.getElementById('backup-trabalho-fase');
  var tipoTxt = document.getElementById('backup-trabalho-tipo');
  var badge = document.getElementById('backup-trabalho-badge');
  var lista = document.getElementById('backup-trabalho-etapas');
  var progresso = document.getElementById('backup-trabalho-progresso');
  var fillT = document.getElementById('backup-trabalho-fill');
  var bytesTxt = document.getElementById('backup-trabalho-bytes');
  var parado = document.getElementById('backup-trabalho-parado');
  var tempo = document.getElementById('backup-trabalho-tempo');
  var inicioTxt = document.getElementById('backup-trabalho-inicio');
  var cancelar = document.getElementById('backup-trabalho-cancelar');
  var PARADO_BYTES = 3 * 60;     // s sem um byte novo numa etapa que copia: provável trava
  var PARADO_ETAPA = 30 * 60;    // s numa etapa sem contagem de bytes
  var atual = null;
  var diferenca = 0;             // relógio do navegador menos o do servidor
  var tentativas = cartao.hidden ? 4 : 0;

  function agora() { return Date.now() - diferenca; }
  function segundos(desde, ate) { return Math.max(0, Math.round(((ate || agora()) - Date.parse(desde)) / 1000)); }
  function duracao(s) {
    if (s < 60) return s + ' s';
    var m = Math.floor(s / 60);
    if (m < 60) return m + ' min ' + (s % 60) + ' s';
    return Math.floor(m / 60) + ' h ' + (m % 60) + ' min';
  }
  function mb(n) { return (n / 1048576).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' MB'; }
  var ICONES = { feita: 'fa-solid fa-circle-check', atual: 'fa-solid fa-circle-notch fa-spin', pendente: 'fa-regular fa-circle', pulada: 'fa-solid fa-minus' };

  function etapas(t) {
    while (lista.firstChild) lista.removeChild(lista.firstChild);
    lista.hidden = !t.etapas || !t.etapas.length;
    (t.etapas || []).forEach(function (e) {
      var li = document.createElement('li');
      li.className = 'is-' + e.estado;
      var i = document.createElement('i');
      i.className = ICONES[e.estado] || ICONES.pendente;
      i.setAttribute('aria-hidden', 'true');
      var nome = document.createElement('span');
      nome.className = 'backup-etapa-nome';
      nome.textContent = e.rotulo + (e.estado === 'pulada' ? ' (não precisou)' : '');
      var t2 = document.createElement('span');
      t2.className = 'backup-etapa-tempo num';
      if (e.estado === 'feita' && e.inicio && e.fim) t2.textContent = duracao(segundos(e.inicio, Date.parse(e.fim)));
      else if (e.estado === 'atual' && e.inicio) t2.textContent = duracao(segundos(e.inicio));
      li.appendChild(i);
      li.appendChild(nome);
      li.appendChild(t2);
      lista.appendChild(li);
    });
  }

  function mostrar() {
    var t = atual;
    if (!t) return;
    etapas(t);
    tempo.textContent = 'há ' + duracao(segundos(t.inicio));
    inicioTxt.textContent = 'Começou ' + (t.desde || '') + (t.quem ? ' · ' + t.quem : '');
    var temEtapas = t.etapas && t.etapas.length;
    fase.textContent = t.cancelado ? 'Cancelando…' : (t.detalhe || (temEtapas ? '' : t.fase));
    fase.hidden = !fase.textContent;
    if (t.bytes !== null && t.bytes !== undefined) {
      progresso.hidden = false;
      if (t.estimativa) {
        var pct = Math.min(99, Math.round((t.bytes / t.estimativa) * 100));
        fillT.style.width = pct + '%';
        fillT.parentNode.setAttribute('aria-valuenow', String(pct));
        bytesTxt.textContent = mb(t.bytes) + ' de cerca de ' + mb(t.estimativa) + ' (' + pct + ' %)';
      } else {
        fillT.style.width = '100%';
        fillT.parentNode.removeAttribute('aria-valuenow');
        bytesTxt.textContent = mb(t.bytes);
      }
    } else {
      progresso.hidden = true;
    }
    // Trava provável: a contagem parou ou a etapa passou muito do normal.
    var aviso = '';
    var etapa = temEtapas ? t.etapas[t.etapa] : null;
    if (!t.cancelado && t.bytesEm && segundos(t.bytesEm) >= PARADO_BYTES) {
      aviso = 'Nenhum dado novo há ' + duracao(segundos(t.bytesEm)) + ': pode estar travado.' + (t.cancelavel ? ' Se continuar assim, cancele.' : '');
    } else if (!t.cancelado && !t.bytesEm && etapa && etapa.inicio && segundos(etapa.inicio) >= PARADO_ETAPA) {
      aviso = 'Esta etapa já dura ' + duracao(segundos(etapa.inicio)) + ', bem mais que o normal.' + (t.cancelavel ? ' Se não mudar, cancele.' : '');
    }
    parado.querySelector('span').textContent = aviso;
    parado.hidden = !aviso;
    cancelar.hidden = !t.cancelavel;
    var texto = badge.lastChild;
    if (texto && texto.nodeType === 3) texto.textContent = t.cancelado ? 'Cancelando' : 'Em andamento';
  }

  function atualizar() {
    fetch('/admin/backup/estado.json', { credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (d && d.trabalho) {
          cartao.hidden = false;
          tentativas = 0;
          atual = d.trabalho;
          if (atual.agora) diferenca = Date.now() - Date.parse(atual.agora);
          tipoTxt.textContent = atual.rotulo;
          mostrar();
          window.setTimeout(atualizar, 2500);
          return;
        }
        if (cartao.hidden) {
          tentativas -= 1;
          if (tentativas > 0) window.setTimeout(atualizar, 1500);
          return;
        }
        badge.textContent = 'Terminou';
        window.setTimeout(function () { window.location.reload(); }, 1000);
      })
      // Na troca do banco (restauração), a sessão pode deixar de existir: a página recarrega e pede o login.
      .catch(function () { window.setTimeout(function () { window.location.reload(); }, 4000); });
  }
  // Os tempos andam a cada segundo entre uma consulta e outra.
  window.setInterval(function () { if (atual && !cartao.hidden) mostrar(); }, 1000);
  if (cartao.hidden) window.setTimeout(atualizar, 2000);
  else atualizar();
}());
