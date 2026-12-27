/* Ajustes → Conexões → Pressão dos pneus: unidade, calibragem a frio e os sensores TPMS de bico de cada roda.
   O pareamento é um sensor por vez: a ponte (AndroidTpms) escuta até 2 minutos e devolve o sensor novo de sinal mais
   forte; só grava depois de o usuário confirmar. A tela nunca recebe o endereço inteiro dos sensores pareados. */
const TPMS_POS = [['FL', 'Dianteiro esquerdo'], ['FR', 'Dianteiro direito'], ['RL', 'Traseiro esquerdo'], ['RR', 'Traseiro direito']];
const TPMS_UNIT = { psi: [6.894757, 1], bar: [100, 2], kpa: [1, 0] };
let tpmsData = null;
let tpmsBusy = null; // roda em pareamento

const tpmsFromKpa = (kpa, unit) => kpa / TPMS_UNIT[unit][0];
const tpmsFmt = (kpa, unit) => tpmsFromKpa(kpa, unit).toFixed(TPMS_UNIT[unit][1]).replace('.', ',');
const tpmsUnitLabel = (u) => (u === 'kpa' ? 'kPa' : u);

function tpmsAge(ms) {
  if (ms == null) return 'sem leitura ainda';
  const m = Math.round(ms / 60000);
  return m < 1 ? 'agora' : m < 60 ? `há ${m} min` : `há ${Math.round(m / 60)} h`;
}

function tpmsMsg(text, isError) {
  const el = $('tpms-result');
  el.textContent = text;
  el.classList.toggle('err', !!isError);
}

function loadTpmsCard() {
  tpmsData = parse(bridge.getTpms ? bridge.getTpms() : null, null);
  const card = $('tpms-card');
  card.hidden = !tpmsData;
  if (!tpmsData) return;
  const u = tpmsData.unit;
  $('tpms-unit').value = u;
  document.querySelectorAll('.tpms-u').forEach((e) => { e.textContent = tpmsUnitLabel(u); });
  $('tpms-front').value = tpmsFromKpa(tpmsData.targetFrontKpa, u).toFixed(TPMS_UNIT[u][1]);
  $('tpms-rear').value = tpmsFromKpa(tpmsData.targetRearKpa, u).toFixed(TPMS_UNIT[u][1]);
  renderTpmsList();
}

function renderTpmsList() {
  const u = tpmsData.unit;
  const box = $('tpms-list');
  box.replaceChildren();
  TPMS_POS.forEach(([pos, label]) => {
    const s = (tpmsData.sensors || []).find((x) => x.pos === pos);
    const row = document.createElement('div');
    row.className = 'companion-row';
    const name = document.createElement('span');
    name.className = 'companion-name';
    name.textContent = label;
    const sub = document.createElement('span');
    sub.className = 'mac';
    if (s) {
      const last = s.kpa != null ? ` · ${tpmsFmt(s.kpa, u)} ${tpmsUnitLabel(u)} ${tpmsAge(s.ageMs)}` : ' · sem leitura ainda';
      sub.textContent = `${s.format} ${s.id}${last}`;
    } else sub.textContent = tpmsBusy === pos ? 'Procurando o sensor… rosqueie-o no bico desta roda' : 'Sem sensor';
    name.appendChild(sub);
    const pill = document.createElement('span');
    pill.className = 'pill ' + (s ? 'pill-ok' : '');
    pill.textContent = s ? 'Pareado' : 'Livre';
    row.append(name, pill);
    if (tpmsBusy === pos) {
      const c = document.createElement('button');
      c.className = 'btn btn-small';
      c.type = 'button';
      c.textContent = 'Cancelar';
      c.addEventListener('click', () => bridge.cancelTpmsPair());
      row.appendChild(c);
    } else {
      const b = document.createElement('button');
      b.className = 'btn btn-small';
      b.type = 'button';
      b.textContent = s ? 'Parear outro' : 'Parear';
      b.disabled = tpmsBusy != null;
      b.addEventListener('click', () => pairTpms(pos, label));
      row.appendChild(b);
      if (s) {
        const r = document.createElement('button');
        r.className = 'btn btn-small';
        r.type = 'button';
        r.textContent = 'Remover';
        r.disabled = tpmsBusy != null;
        r.addEventListener('click', () => {
          if (!confirm(`Remover o sensor do ${label.toLowerCase()}?`)) return;
          bridge.unpairTpms(pos);
          tpmsMsg('Sensor removido.');
          loadTpmsCard();
        });
        row.appendChild(r);
      }
    }
    box.appendChild(row);
  });
  // Rodízio: só com 2 ou mais sensores
  const paired = (tpmsData.sensors || []).length;
  $('tpms-swap-row').hidden = paired < 2;
  ['tpms-swap-a', 'tpms-swap-b'].forEach((id, i) => {
    const sel = $(id);
    const keep = sel.value;
    sel.replaceChildren();
    TPMS_POS.forEach(([pos, label]) => {
      const o = document.createElement('option');
      o.value = pos;
      o.textContent = label;
      sel.appendChild(o);
    });
    sel.value = keep || TPMS_POS[i * 2][0];
  });
}

async function pairTpms(pos, label) {
  tpmsBusy = pos;
  renderTpmsList();
  tpmsMsg(`Rosqueie o sensor no ${label.toLowerCase()}. Procurando por até 2 minutos…`);
  try {
    const r = parse(await nativeAsync((id) => bridge.pairTpms(id)), null);
    if (!r) throw new Error('Resposta inválida.');
    const u = tpmsData.unit;
    const temp = r.tempC != null ? `, ${Math.round(r.tempC)} °C` : '';
    const more = r.others > 0 ? ` Havia outros ${r.others} por perto; ficou o de sinal mais forte.` : '';
    const ok = confirm(`Sensor ${r.format} ${r.shortId} encontrado: ${tpmsFmt(r.kpa, u)} ${tpmsUnitLabel(u)}${temp}.${more}\n\nParear no ${label.toLowerCase()}?`);
    if (ok) {
      const res = bridge.confirmTpms(pos, r.id, r.format);
      if (res !== 'ok') throw new Error(res);
      tpmsMsg('Sensor pareado. As leituras aparecem na tela Pneus durante a captura.');
      toast('Sensor pareado.');
    } else tpmsMsg('Pareamento descartado.');
  } catch (e) {
    tpmsMsg(e.message || 'Não deu para parear.', true);
  } finally {
    tpmsBusy = null;
    loadTpmsCard();
  }
}

$('tpms-unit').addEventListener('change', () => {
  // Converte os campos para a unidade nova, sem salvar ainda
  const old = tpmsData.unit;
  const u = $('tpms-unit').value;
  ['tpms-front', 'tpms-rear'].forEach((id) => {
    const v = parseFloat($(id).value.replace(',', '.'));
    if (Number.isFinite(v)) $(id).value = tpmsFromKpa(v * TPMS_UNIT[old][0], u).toFixed(TPMS_UNIT[u][1]);
  });
  tpmsData.unit = u;
  document.querySelectorAll('.tpms-u').forEach((e) => { e.textContent = tpmsUnitLabel(u); });
});

$('tpms-save').addEventListener('click', () => {
  const u = $('tpms-unit').value;
  const k = (id) => parseFloat($(id).value.replace(',', '.')) * TPMS_UNIT[u][0];
  const res = bridge.setTpms(u, k('tpms-front'), k('tpms-rear'));
  if (res !== 'ok') { tpmsMsg(res, true); return; }
  tpmsMsg('Calibragem salva.');
  toast('Calibragem dos pneus salva.');
  loadTpmsCard();
});

$('tpms-swap').addEventListener('click', () => {
  const a = $('tpms-swap-a').value;
  const b = $('tpms-swap-b').value;
  const res = bridge.swapTpms(a, b);
  if (res !== 'ok') { tpmsMsg(res, true); return; }
  tpmsMsg('Sensores trocados de roda.');
  loadTpmsCard();
});
