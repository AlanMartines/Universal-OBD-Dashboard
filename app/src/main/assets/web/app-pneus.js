/* Ajustes → Conexões → Pressão dos pneus: unidade, calibragem a frio e os sensores TPMS de bico de cada roda.
   O pareamento é uma roda por vez: a ponte (AndroidTpms) procura por até 3 minutos e a tela lista todos os sensores
   novos vistos, com a pressão, quanto ela mudou desde que apareceu e o sinal. Quem pareia escolhe: pelo manômetro, ou
   tirando um pouco de ar da roda (a pressão do sensor certo cai). O de sinal bem mais forte vem sugerido. A tela nunca
   recebe o endereço inteiro dos sensores. */
const TPMS_POS = [['FL', 'Dianteiro esquerdo'], ['FR', 'Dianteiro direito'], ['RL', 'Traseiro esquerdo'], ['RR', 'Traseiro direito']];
const TPMS_UNIT = { psi: [6.894757, 1], bar: [100, 2], kpa: [1, 0] };
let tpmsData = null;
let tpmsBusy = null; // roda em pareamento
let tpmsTimer = null;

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
  // Anúncios de formato desconhecido (só o tipo e o tamanho): ajuda a reconhecer um kit novo
  const unk = $('tpms-unknown');
  unk.hidden = !tpmsData.unknownCount;
  if (tpmsData.unknownCount) unk.textContent = `Pacotes de sensor não reconhecidos nesta captura: ${tpmsData.unknownCount} (último: ${tpmsData.unknownLast || '?'}). Mande um diagnóstico para incluir o formato.`;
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
    } else sub.textContent = tpmsBusy === pos ? 'Procurando… rosqueie o sensor no bico desta roda' : 'Sem sensor';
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
      c.addEventListener('click', () => stopTpmsPair('Pareamento cancelado.'));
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

function pairTpms(pos, label) {
  const res = bridge.startTpmsPair();
  if (res !== 'ok') { tpmsMsg(res, true); return; }
  tpmsBusy = pos;
  renderTpmsList();
  tpmsMsg(`Rosqueie o sensor no ${label.toLowerCase()} e escolha-o em "Sensores por perto". Na dúvida, tire um pouco de ar desta roda: a pressão do sensor certo cai.`);
  $('tpms-pair').hidden = false;
  $('tpms-pair-title').textContent = `Sensores por perto · ${label}`;
  renderTpmsPair(pos, label);
  tpmsTimer = setInterval(() => renderTpmsPair(pos, label), 1000);
}

function stopTpmsPair(msg, isError) {
  clearInterval(tpmsTimer);
  tpmsTimer = null;
  bridge.stopTpmsPair();
  tpmsBusy = null;
  $('tpms-pair').hidden = true;
  if (msg) tpmsMsg(msg, isError);
  loadTpmsCard();
}

/** Lista ao vivo do pareamento: um botão por sensor, com a pressão, a variação e o sinal. */
function renderTpmsPair(pos, label) {
  const r = parse(bridge.listTpmsPair(), null);
  if (!r) return;
  const u = tpmsData.unit;
  const box = $('tpms-pair-list');
  box.replaceChildren();
  if (!r.sensors.length) {
    const p = document.createElement('p');
    p.className = 'muted small';
    p.textContent = r.failed != null ? `O Android recusou a busca (código ${r.failed}). Desligue e ligue o Bluetooth.` : 'Nenhum sensor novo ainda. O sensor só transmite com pressão: rosqueie-o no bico.';
    box.appendChild(p);
  }
  r.sensors.forEach((c) => {
    const row = document.createElement('div');
    row.className = 'companion-row' + (c.token === r.suggest ? ' tpms-suggest' : '');
    const name = document.createElement('span');
    name.className = 'companion-name';
    name.textContent = `${tpmsFmt(c.kpa, u)} ${tpmsUnitLabel(u)}` + (c.tempC != null ? ` · ${Math.round(c.tempC)} °C` : '');
    const sub = document.createElement('span');
    sub.className = 'mac';
    const d = (c.kpa - c.firstKpa) / TPMS_UNIT[u][0];
    const change = Math.abs(d) >= Math.pow(10, -TPMS_UNIT[u][1]) ? ` · ${d < 0 ? 'caiu' : 'subiu'} ${Math.abs(d).toFixed(TPMS_UNIT[u][1]).replace('.', ',')}` : '';
    const wheel = c.wheelHint ? ` · roda ${c.wheelHint} no nome` : '';
    sub.textContent = `${c.format} ${c.shortId} · sinal ${c.rssi} dBm${change}${wheel}` + (c.ageMs > 30000 ? ` · última ${tpmsAge(c.ageMs)}` : '') + (c.token === r.suggest ? ' · sinal mais forte' : '');
    name.appendChild(sub);
    const b = document.createElement('button');
    b.className = 'btn btn-small' + (c.token === r.suggest ? ' btn-primary' : '');
    b.type = 'button';
    b.textContent = 'Escolher';
    b.addEventListener('click', () => {
      if (!confirm(`Parear o sensor ${c.format} ${c.shortId} (${tpmsFmt(c.kpa, u)} ${tpmsUnitLabel(u)}) no ${label.toLowerCase()}?`)) return;
      const res = bridge.pickTpms(pos, c.token);
      if (res !== 'ok') { tpmsMsg(res, true); return; }
      toast('Sensor pareado.');
      stopTpmsPair('Sensor pareado. As leituras aparecem na tela Pneus durante a captura.');
    });
    row.append(name, b);
    box.appendChild(row);
  });
  if (!r.active) stopTpmsPair(r.sensors.length ? 'A busca terminou (3 minutos). Toque em Parear para procurar de novo.' : 'Nenhum sensor novo em 3 minutos. Rosqueie o sensor no bico (ele só transmite com pressão) e tente de novo.', !r.sensors.length);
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
