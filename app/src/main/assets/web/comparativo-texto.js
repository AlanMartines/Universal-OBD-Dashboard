/* Comparativo de combustíveis: as frases da tela Resumo, as mesmas no app e no painel web. Este arquivo existe em
   app/src/main/assets/web/ e, idêntico, em server/web/src/modules/devices/public/ (o teste do painel confere).
   Só monta textos a partir do comparativo (FuelComparison.kt / comparativo.js) e dos preços digitados; quem chama
   coloca na página com textContent. */
(function (root) {
  'use strict';

  var NAMES = { ethanol: 'Etanol', gasoline: 'Gasolina comum', gasoline_premium: 'Gasolina aditivada', mix: 'Troca de combustível' };
  var ART = { ethanol: 'o etanol', gasoline: 'a gasolina comum', gasoline_premium: 'a gasolina aditivada' };
  var TYPES = ['ethanol', 'gasoline', 'gasoline_premium'];
  var GASOLINES = ['gasoline', 'gasoline_premium'];

  function num(v, d) { return v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }); }
  function brl(v) { return 'R$ ' + num(v, 2); }
  function pct(v) { return num(v * 100, 0) + '%'; }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  function basis(c) {
    if (c.basis === 'city') return 'Tanques rodados na cidade, lado a lado.';
    if (c.basis === 'road') return 'Tanques rodados na estrada, lado a lado.';
    return 'Todos os tanques juntos: para comparar com o mesmo uso, falta um tanque de etanol e um de gasolina na cidade (ou na estrada).';
  }

  /** Uma linha por combustível: nome, km/l, custo medido, tanques e ar ligado. */
  function rows(c) {
    return TYPES.map(function (t) {
      var s = c.fuels[t];
      var sub = [];
      if (s.estimatedFrom) sub.push('sem tanque medido; usa o km/l da ' + NAMES[s.estimatedFrom].toLowerCase());
      else if (s.tanks > 0) sub.push(plural(s.tanks, 'tanque', 'tanques') + ', ' + num(s.km, 0) + ' km');
      if (s.costPerKm != null) sub.push(brl(s.costPerKm) + '/km pago');
      if (s.acPct != null) sub.push('ar ligado ' + pct(s.acPct) + ' do tempo');
      return {
        type: t,
        name: NAMES[t],
        kmPerL: s.kmPerL != null ? num(s.kmPerL, 1) + ' km/l' : null,
        missing: s.kmPerL == null ? 'sem tanque medido' : null,
        sub: sub.join(' · '),
        price: s.lastPricePerL,
      };
    });
  }

  /**
   * Preços digitados (R$/L por combustível): qual sai mais barato por km, quanto custa a mais a cada 1.000 km, até
   * que preço o etanol compensa e quantos tanques de um rendem os de outro.
   */
  function simulate(c, prices) {
    var priced = TYPES.filter(function (t) { return c.fuels[t].kmPerL > 0 && prices[t] > 0; })
      .map(function (t) { return { type: t, perKm: prices[t] / c.fuels[t].kmPerL }; })
      .sort(function (a, b) { return a.perKm - b.perKm; });
    if (priced.length < 2) return ['Digite o preço de pelo menos dois combustíveis para comparar.'];
    var best = priced[0];
    var out = ['Mais barato por km: ' + ART[best.type] + ', ' + brl(best.perKm) + '/km.'];
    priced.slice(1).forEach(function (p) {
      out.push(NAMES[p.type] + ': ' + brl(p.perKm) + '/km, ' + brl((p.perKm - best.perKm) * 1000) + ' a mais a cada 1.000 km.');
    });
    var eth = c.fuels.ethanol;
    var gas = GASOLINES.filter(function (g) { return c.ethanolRatio[g] != null && prices[g] > 0; })
      .sort(function (a, b) { return prices[a] / c.fuels[a].kmPerL - prices[b] / c.fuels[b].kmPerL; })[0];
    if (eth.kmPerL != null && gas) {
      var ratio = c.ethanolRatio[gas];
      out.push('Neste carro o etanol rende ' + pct(ratio) + ' da ' + NAMES[gas].toLowerCase() + ': compensa até ' +
        brl(prices[gas] * ratio) + '/L com ela a ' + brl(prices[gas]) + '/L.');
      out.push('3 tanques de etanol rendem o mesmo que ' + num(3 * ratio, 1) + ' de ' + NAMES[gas].toLowerCase() + '.');
    }
    return out;
  }

  /** Avisos: ar-condicionado bem diferente, tanques fora e poucos dados. */
  function notes(c) {
    var out = [];
    if (c.acNote) {
      out.push(cap(ART[c.acNote.fuel]) + ' rodou com o ar ligado bem mais que ' + ART[c.acNote.other] + ' (' + num(c.acNote.points, 0) +
        ' pontos a mais do tempo): com o mesmo uso do ar, ' + (c.acNote.fuel === 'ethanol' ? 'ele' : 'ela') +
        ' renderia um pouco mais do que aparece aqui.');
    }
    var off = [];
    if (c.excludedUse > 0) off.push(plural(c.excludedUse, 'tanque', 'tanques') + ' de outro uso ou sem viagens gravadas');
    if (c.excludedMix > 0) off.push(plural(c.excludedMix, 'tanque', 'tanques') + ' de troca de combustível');
    if (off.length) out.push('Fora da comparação: ' + off.join(' e ') + '.');
    var few = TYPES.filter(function (t) { return c.fuels[t].tanks > 0 && c.fuels[t].tanks < 3; });
    if (few.length) out.push('Com menos de 3 tanques medidos (' + few.map(function (t) { return ART[t]; }).join(', ') + '), o número ainda pode mudar.');
    return out;
  }

  /** Os tanques usados, do mais novo ao mais antigo: o que entrou na comparação e por quê ([timeZone]: o do painel). */
  function tanks(c, timeZone) {
    var DAY = new Intl.DateTimeFormat('pt-BR', { timeZone: timeZone, day: '2-digit', month: '2-digit' });
    return c.tanks.slice().reverse().map(function (t) {
      var use = t.use === 'city' ? 'cidade' : t.use === 'road' ? (t.useSource === 'kmPerDay' ? 'estrada (pelos km por dia)' : 'estrada') : 'sem viagens gravadas';
      var parts = [num(t.kmPerL, 1) + ' km/l', num(t.km, 0) + ' km', use];
      if (t.acPct != null) parts.push('ar ' + pct(t.acPct));
      if (t.idlePct != null) parts.push('parado ' + pct(t.idlePct));
      if (t.cost != null) parts.push(brl(t.cost / t.km) + '/km');
      return {
        label: DAY.format(new Date(t.from)) + '–' + DAY.format(new Date(t.to)),
        name: NAMES[t.type],
        type: t.type,
        parts: parts,
        used: t.type !== 'mix' && (c.basis == null || t.use === c.basis),
      };
    });
  }


  /** Chave do localStorage com os preços salvos (a mesma no app e no painel; no app entra no backup). */
  var PRICE_KEY = 'resumo.precos';
  function lastPrice(c, t) { var v = c.fuels[t].lastPricePerL; return v != null ? v : null; }

  /**
   * Preço de cada combustível para a conta: o salvo vale enquanto não houver abastecimento novo daquele combustível
   * (o salvo guarda o preço do último abastecimento de quando foi salvo); depois, vale o preço do abastecimento novo.
   * saved: {tipo: {price, base}}. Devolve {tipo: {price, source}}, com source 'saved', 'refuel' ou null.
   */
  function pickPrices(c, saved) {
    var out = {};
    TYPES.forEach(function (t) {
      var last = lastPrice(c, t);
      var s = saved && saved[t];
      if (s && s.price > 0 && (s.base != null ? s.base : null) === last) out[t] = { price: s.price, source: 'saved' };
      else if (last != null) out[t] = { price: last, source: 'refuel' };
      else out[t] = { price: null, source: null };
    });
    return out;
  }

  /** O que guardar ao salvar: o preço digitado e o do último abastecimento daquele combustível, como base. */
  function savePrices(c, prices) {
    var out = {};
    TYPES.forEach(function (t) {
      if (prices[t] > 0) out[t] = { price: Math.round(prices[t] * 100) / 100, base: lastPrice(c, t) };
    });
    return out;
  }

  /** De onde veio cada preço, numa frase. */
  function priceSource(picked) {
    var saved = [], refuel = [];
    TYPES.forEach(function (t) {
      if (picked[t].source === 'saved') saved.push(NAMES[t].toLowerCase());
      if (picked[t].source === 'refuel') refuel.push(NAMES[t].toLowerCase());
    });
    var out = [];
    if (refuel.length) out.push('Do último abastecimento: ' + refuel.join(', ') + '.');
    if (saved.length) out.push('Salvos por você: ' + saved.join(', ') + ' (um abastecimento novo do combustível troca pelo preço dele).');
    return out.join(' ');
  }

  /** Barras do custo por km nos preços da tela: a menor é a mais barata; largura em % da mais cara. */
  function costBars(c, prices) {
    var rows = TYPES.filter(function (t) { return c.fuels[t].kmPerL > 0 && prices[t] > 0; })
      .map(function (t) { return { type: t, name: NAMES[t], perKm: prices[t] / c.fuels[t].kmPerL }; })
      .sort(function (a, b) { return a.perKm - b.perKm; });
    var max = rows.reduce(function (m, r) { return Math.max(m, r.perKm); }, 0);
    rows.forEach(function (r, i) {
      r.widthPct = max > 0 ? Math.max(4, Math.round((r.perKm / max) * 100)) : 0;
      r.value = brl(r.perKm) + '/km';
      r.best = i === 0 && rows.length > 1;
    });
    return rows;
  }

  root.FuelCompareText = {
    NAMES: NAMES, TYPES: TYPES, PRICE_KEY: PRICE_KEY, basis: basis, rows: rows, simulate: simulate, notes: notes, tanks: tanks,
    pickPrices: pickPrices, savePrices: savePrices, priceSource: priceSource, costBars: costBars,
  };
})(typeof window !== 'undefined' ? window : globalThis);
