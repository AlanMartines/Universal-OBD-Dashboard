'use strict';
/* Velocidade da rede da escuta CAN (firmware 3.1 ou mais novo), no cartão Ajustes → Conexões → Escuta CAN: a velocidade
   em que o ESP32 está, como ela foi escolhida (automática, fixa ou ainda procurando) e a troca pela conexão da escuta em
   andamento (só com a senha aceita). A troca só muda como o ESP32 escuta: nada é enviado ao carro. */
let velChave = '';
let velBusy = false;
/** Última situação lida da ponte (o resumo do "Avançado" usa). */
let velStatus = null;

/** Situação: [tipo da marca (ok, warn, wait), texto]. */
function velSituacao(v) {
  if (!v.conectada) return ['wait', 'Aparece durante uma captura, com a escuta conectada.'];
  if (v.modo === 'procurando') return ['wait', 'Procurando a velocidade da rede (o carro precisa estar ligado).'];
  if (v.kbps == null) return ['wait', 'O ESP32 ainda não disse a velocidade.'];
  const txt = velocidadeTexto(v.kbps);
  if (v.modo === 'fixa') return ['ok', `Fixa em ${txt}.`];
  if (v.modo === 'auto') {
    if (v.perfilKbps && Math.abs(v.perfilKbps - v.kbps) > 0.5) return ['warn', `Achada sozinha: ${txt}. O perfil do carro indica ${velocidadeTexto(v.perfilKbps)}.`];
    return ['ok', `Achada sozinha: ${txt}.`];
  }
  return ['ok', `${txt} (firmware sem a velocidade automática).`];
}

function renderVelocidadeCard() {
  if (typeof renderCanMore === 'function') queueMicrotask(renderCanMore); // resumo do "Avançado" (app-dispositivo.js)
  const v = typeof bridge.getEscutaVelocidade === 'function' ? parse(bridge.getEscutaVelocidade(), null) : null;
  velStatus = v;
  const box = $('vel-box');
  box.hidden = !v;
  if (!v) return;
  const [kind, text] = velSituacao(v);
  senhaTextoComMarca($('vel-situacao'), kind, text);
  // O seletor mostra a escolha atual, menos enquanto a pessoa mexe nele
  if (document.activeElement !== $('vel-escolha') && !velBusy) {
    const atual = v.modo === 'fixa' && v.kbps != null ? String(v.kbps) : 'auto';
    if ([...$('vel-escolha').options].some((o) => o.value === atual)) $('vel-escolha').value = atual;
  }
  $('vel-aplicar').disabled = velBusy || !v.podeMudar;
  $('vel-escolha').disabled = velBusy || !v.podeMudar;
  $('vel-dica').hidden = !!v.podeMudar;
}

/** Chamado a cada estado do app (app-painel.js): a escuta conectou, achou a velocidade ou mudou. */
function velocidadeOnState(s) {
  const i = s.canInfo || {};
  const chave = [s.running, s.canLink, i.firmware, i.bitrateKbps, i.bitrateMode, i.senhaEstado].join('|');
  if (chave === velChave) return;
  velChave = chave;
  if (!$('can-card').hidden) renderVelocidadeCard();
}

$('vel-aplicar').addEventListener('click', async () => {
  const valor = $('vel-escolha').value;
  velBusy = true;
  renderVelocidadeCard();
  $('vel-msg').textContent = 'Mandando ao ESP32…';
  const raw = await nativeAsync((id) => bridge.mudarEscutaVelocidade(id, valor))
    .catch((e) => JSON.stringify({ ok: false, mensagem: e.message }));
  const r = parse(raw, { ok: false, mensagem: 'Resposta inválida do app.' });
  velBusy = false;
  $('vel-msg').textContent = r.mensagem || '';
  toast(r.mensagem, !r.ok);
  renderVelocidadeCard();
});
