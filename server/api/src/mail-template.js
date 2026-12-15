// Modelo dos e-mails: monta, na hora do envio, a versão em HTML a partir do assunto e do texto da fila
// (mail_outbox). O texto continua indo junto, para quem não abre HTML. Vale para todos os e-mails do projeto,
// inclusive os que já estavam na fila. Estilos dentro de cada elemento e layout em tabela, porque os leitores
// de e-mail (Gmail, Outlook) ignoram folhas de estilo e CSS moderno. Todo texto passa por escapeHtml.
import { readFileSync } from 'node:fs';

export const LOGO_CID = 'logo@telemetria-obd';
const LOGO = readFileSync(new URL('../assets/email-logo.png', import.meta.url));

// Cores do manual de identidade (docs/BRAND_GUIDELINES.md), tema claro.
const C = {
  red: '#FA1C22',
  bg: '#F2F5F8',
  card: '#FFFFFF',
  soft: '#EDF1F5',
  text: '#111A23',
  muted: '#5A6B7C',
  accent: '#0F7A40',
  onAccent: '#FFFFFF',
  line: '#DDE3EA',
};
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const URL_LINE = /^https?:\/\/\S+$/;
const FOOTER_START = /^Este é um aviso automático/;
const LABEL_LINE = /^(Endereço de origem|Última tentativa): (.+)$/;

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/** Separa o texto em parágrafos (linha em branco) e o rodapé automático, se houver. */
export function splitBody(body) {
  const paragraphs = String(body ?? '').replace(/\r\n?/g, '\n').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const footer = paragraphs.length && FOOTER_START.test(paragraphs.at(-1)) ? paragraphs.pop() : null;
  return { paragraphs, footer };
}

function button(url) {
  const href = escapeHtml(url);
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 4px">
<tr><td bgcolor="${C.accent}" style="border-radius:8px">
<a href="${href}" target="_blank" rel="noopener" style="display:inline-block;padding:12px 22px;font-family:${FONT};font-size:15px;font-weight:600;color:${C.onAccent};text-decoration:none;border-radius:8px">Abrir o link</a>
</td></tr></table>
<p class="muted" style="margin:6px 0 0;font-family:${FONT};font-size:12px;line-height:18px;color:${C.muted};word-break:break-all">Se o botão não abrir, copie o endereço: <a class="lnk" href="${href}" style="color:${C.accent}">${href}</a></p>`;
}

function lineHtml(line) {
  const label = LABEL_LINE.exec(line);
  if (label) {
    return `<span class="muted" style="color:${C.muted}">${escapeHtml(label[1])}:</span> `
      + `<span style="font-family:Menlo,Consolas,monospace;font-size:14px">${escapeHtml(label[2])}</span>`;
  }
  return escapeHtml(line);
}

function paragraphHtml(paragraph) {
  const parts = [];
  let text = [];
  const flush = () => {
    if (!text.length) return;
    parts.push(`<p style="margin:0 0 14px;font-family:${FONT};font-size:15px;line-height:23px;color:${C.text}">${text.map(lineHtml).join('<br>')}</p>`);
    text = [];
  };
  for (const raw of paragraph.split('\n')) {
    const line = raw.trim();
    if (URL_LINE.test(line)) {
      flush();
      parts.push(`<div style="margin:0 0 16px">${button(line)}</div>`);
    } else {
      text.push(line);
    }
  }
  flush();
  return parts.join('\n');
}

/** HTML do e-mail com o [subject] e o [body] (texto) da fila. */
export function renderMailHtml(subject, body) {
  const { paragraphs, footer } = splitBody(body);
  const title = escapeHtml(subject);
  const content = paragraphs.map(paragraphHtml).join('\n');
  const footerText = footer ? `${escapeHtml(footer)}<br><br>` : '';
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${title}</title>
<style>
@media (max-width: 620px) { .wrap { width: 100% !important; } .pad { padding: 22px 18px !important; } }
@media (prefers-color-scheme: dark) {
  .bg { background: #0B0F14 !important; }
  .card { background: #141B23 !important; border-color: #1B2430 !important; border-top-color: #FA1C22 !important; }
  .card .lnk { color: #3DDC84 !important; }
  .card p, .card h1, .brand { color: #E8EEF4 !important; }
  .muted, .card .muted { color: #8A99A8 !important; }
}
</style>
</head>
<body class="bg" style="margin:0;padding:0;background:${C.bg}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${title}</div>
<table role="presentation" class="bg" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.bg}" style="background:${C.bg}">
<tr><td align="center" style="padding:24px 12px">
<table role="presentation" class="wrap" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px">
<tr><td style="padding:0 4px 16px">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="vertical-align:middle"><img src="cid:${LOGO_CID}" width="36" height="36" alt="" style="display:block;border:0;border-radius:8px"></td>
<td class="brand" style="vertical-align:middle;padding-left:10px;font-family:${FONT};font-size:17px;font-weight:700;color:${C.text}">Telemetria OBD</td>
</tr></table>
</td></tr>
<tr><td class="card" style="background:${C.card};border:1px solid ${C.line};border-top:4px solid ${C.red};border-radius:12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="pad" style="padding:28px 32px">
<h1 style="margin:0 0 18px;font-family:${FONT};font-size:20px;line-height:28px;font-weight:700;color:${C.text}">${title}</h1>
${content}
</td></tr></table>
</td></tr>
<tr><td class="muted" style="padding:16px 8px 0;font-family:${FONT};font-size:12px;line-height:18px;color:${C.muted};text-align:center">
${footerText}Telemetria OBD · e-mail automático, não precisa responder.
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

/** Campos do nodemailer para o e-mail: texto, HTML e o logo anexado (Gmail e Outlook bloqueiam SVG e data:). */
export function renderMail(subject, body) {
  return {
    text: body,
    html: renderMailHtml(subject, body),
    attachments: [{ filename: 'logo.png', content: LOGO, cid: LOGO_CID, contentType: 'image/png' }],
  };
}
