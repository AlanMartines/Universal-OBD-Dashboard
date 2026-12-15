import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown, ancora } from '../src/shared/markdown.js';

const BASE = 'https://github.com/dono/repo/blob/master/veiculos/carro';

test('markdown: títulos um nível abaixo, com âncora no estilo do GitHub', () => {
  const html = renderMarkdown('# Ligação prevista\n\n## ELM327 e ESP32 juntos');
  assert.match(html, /<h2 id="ligação-prevista">Ligação prevista<\/h2>/);
  assert.match(html, /<h3 id="elm327-e-esp32-juntos">/);
  assert.equal(ancora('Rede do painel (pinos 6/14): pesquisa'), 'rede-do-painel-pinos-614-pesquisa');
});

test('markdown: escapa HTML cru e recusa links perigosos', () => {
  const html = renderMarkdown('<script>alert(1)</script>\n\n[x](javascript:alert(1)) [y](data:text/html,oi) <img src=x onerror=alert(1)>');
  assert.ok(!html.includes('<script'));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!/href="(javascript|data):/.test(html));
  assert.match(html, /&lt;script&gt;/);
  assert.ok(!renderMarkdown('[a](" onmouseover="x)').includes('onmouseover="x'));
});

test('markdown: links relativos vão ao repositório e imagens só as copiadas', () => {
  const html = renderMarkdown('[guia](../../docs/can-escuta.md) [aqui](#ligacao) [site](https://exemplo.org)\n\n![Pinagem](img/a.svg) ![Outra](img/b.svg)',
    { base: BASE, imagens: { 'img/a.svg': '/modules/veiculos/carros/carro/img/a.svg' } });
  assert.match(html, /href="https:\/\/github.com\/dono\/repo\/blob\/master\/docs\/can-escuta.md"/);
  assert.match(html, /href="#ligacao">aqui/);
  assert.match(html, /href="https:\/\/exemplo.org" target="_blank" rel="noopener noreferrer"/);
  assert.match(html, /<img class="md-img" src="\/modules\/veiculos\/carros\/carro\/img\/a.svg" alt="Pinagem"/);
  assert.ok(!html.includes('img/b.svg'), 'imagem não copiada vira só o texto');
});

test('markdown: tabelas no padrão do painel, listas, código e ênfase', () => {
  const html = renderMarkdown('| A | B |\n|---|---|\n| `x|y` | **n** |\n\n- um\n  continua\n- dois\n\n1. primeiro\n\n```\n<b>\n```\n\n> nota *leve*\n\nfim_de_nome e _ênfase_');
  assert.match(html, /<table class="table table-sm table-striped table-hover md-tabela"><thead class="table-dark">/);
  assert.match(html, /<td><strong>n<\/strong><\/td>/);
  assert.match(html, /<ul><li>um continua<\/li><li>dois<\/li><\/ul>/);
  assert.match(html, /<ol><li>primeiro<\/li><\/ol>/);
  assert.match(html, /<pre class="md-pre"><code>&lt;b&gt;<\/code><\/pre>/);
  assert.match(html, /<blockquote class="md-quote"><p>nota <em>leve<\/em><\/p><\/blockquote>/);
  assert.match(html, /fim_de_nome e <em>ênfase<\/em>/);
});

test('markdown: sem desescape duplo e sem sobra de comentário', () => {
  // O endereço sai igual ao que está no texto: "&lt;" continua "&lt;" (escapado no atributo), nunca vira "<"
  const html = renderMarkdown('[a](https://exemplo.org/?q=&lt;script&gt;&amp;x)');
  assert.ok(!html.includes('<script'));
  assert.match(html, /href="https:\/\/exemplo.org\/\?q=&amp;lt;script&amp;gt;&amp;amp;x"/);
  for (const md of ['antes <!-- aberto sem fechar', 'a <!<!---->-- b -->c', '<!-- x --> visível']) {
    const out = renderMarkdown(md);
    assert.ok(!out.includes('<!--') && !out.includes('&lt;!--'), md);
  }
  assert.match(renderMarkdown('<!-- x --> visível'), /<p>visível<\/p>/);
});
