// The HTML shell every Dotpane email uses: the app's Glow look (docs/design/app/AppSpec) in the
// subset of HTML that mail clients render. Tables for layout, inline styles only, no images, web
// fonts or external files (clients block or strip them), and a hidden preview line for the inbox
// list. Every value put into the HTML goes through escapeHtml first.
//
// OQ-137: the email has its own dark colours. A client in dark mode that is told "light only"
// recolours the email by its own rules (Outlook turned the lime button dark green and lost the
// mark). So each coloured element also has a class, and one <style> block says what it becomes in
// the dark: for clients that follow `prefers-color-scheme`, and for Outlook.com and the Outlook
// apps, which mark what they recoloured with `data-ogsc` (text) and `data-ogsb` (backgrounds).
// The button stays lime with dark text in both. A client that drops the block shows the light
// email, as before.

export const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => `&#${String(c.charCodeAt(0))};`);

const FONT = "Manrope, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const MONO = "'JetBrains Mono', SFMono-Regular, Menlo, Consolas, monospace";
const C = {
  page: '#eceef1',
  card: '#ffffff',
  ink: '#1a1c1f',
  muted: '#5b6270',
  line: '#e4e7eb',
  lime: '#c9f24d',
  field: '#f1f3f5',
};
/** The same parts in the dark. */
const D = {
  page: '#141619',
  card: '#1f2226',
  ink: '#f1f3f5',
  muted: '#a9afb9',
  line: '#33383f',
  field: '#2a2e33',
};

const darkRules = (text: string, back: string) => `
${back} .dp-page{background:${D.page} !important;background-color:${D.page} !important}
${back} .dp-card{background:${D.card} !important;background-color:${D.card} !important}
${back} .dp-field{background:${D.field} !important;background-color:${D.field} !important}
${back} .dp-line{background:${D.line} !important;background-color:${D.line} !important}
${back} .dp-dot{background:${D.ink} !important;background-color:${D.ink} !important}
${back} .dp-btn{background:${C.lime} !important;background-color:${C.lime} !important}
${text} .dp-ink,${text} .dp-field{color:${D.ink} !important}
${text} .dp-muted,${text} .dp-muted a{color:${D.muted} !important}
${text} .dp-btn-a{color:${C.ink} !important}`;

/** What the classes become in the dark (see the note at the top). No remote content in it. */
const STYLE = `<style>
:root{color-scheme:light dark;supported-color-schemes:light dark}
@media (prefers-color-scheme:dark){${darkRules('', '').replace(/\n /g, '\n')}
}${darkRules('[data-ogsc]', '[data-ogsb]')}
</style>`;

export interface EmailParts {
  /** The <title> and the card's heading. */
  title: string;
  /** Shown in the inbox list after the subject; never displayed in the message. */
  preview: string;
  /** Already-escaped HTML for the card body, built with the helpers below. */
  body: string;
  /** Already-escaped HTML for the small print under the card. */
  footer: string;
}

export const paragraph = (html: string) =>
  `<p class="dp-ink" style="margin:0 0 16px;font-family:${FONT};font-size:15px;line-height:24px;color:${C.ink};">${html}</p>`;

export const note = (html: string) =>
  `<p class="dp-muted" style="margin:0 0 12px;font-family:${FONT};font-size:13px;line-height:20px;color:${C.muted};">${html}</p>`;

/** A pill button that survives clients without border-radius or padding on links. */
export const button = (href: string, label: string) => `
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px;">
  <tr>
    <td class="dp-btn" align="center" bgcolor="${C.lime}" style="border-radius:999px;background:${C.lime};">
      <a class="dp-btn-a" href="${escapeHtml(href)}" target="_blank" style="display:inline-block;padding:15px 30px;border-radius:999px;font-family:${FONT};font-size:15px;font-weight:700;line-height:18px;color:${C.ink};text-decoration:none;">${escapeHtml(label)}</a>
    </td>
  </tr>
</table>`;

/** A long URL the reader can copy, in a grey box that wraps anywhere. */
export const urlBox = (url: string) =>
  `<p class="dp-field" style="margin:0 0 20px;padding:12px 14px;border-radius:12px;background:${C.field};font-family:${MONO};font-size:12px;line-height:18px;color:${C.ink};word-break:break-all;overflow-wrap:anywhere;">${escapeHtml(url)}</p>`;

/** OQ-115: the sign-in code, large and spaced, to read off one screen and type on another. */
export const codeBox = (code: string) =>
  `<p class="dp-field" style="margin:0 0 20px;padding:14px 16px;border-radius:12px;background:${C.field};font-family:${MONO};font-size:28px;line-height:32px;letter-spacing:6px;font-weight:700;color:${C.ink};text-align:center;">${escapeHtml(code)}</p>`;

export const divider = () =>
  `<div class="dp-line" style="height:1px;margin:8px 0 20px;background:${C.line};line-height:1px;font-size:1px;">&nbsp;</div>`;

/** The Dotpane mark (three dots and a pane) as table cells, then the word. */
const brand = `
<table role="presentation" cellpadding="0" cellspacing="0" border="0">
  <tr>
    <td style="padding-right:10px;vertical-align:middle;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;border-spacing:4px;">
        <tr>
          <td class="dp-dot" width="8" height="8" style="width:8px;height:8px;border-radius:50%;background:${C.ink};font-size:1px;line-height:1px;">&nbsp;</td>
          <td class="dp-dot" width="8" height="8" style="width:8px;height:8px;border-radius:50%;background:${C.ink};font-size:1px;line-height:1px;">&nbsp;</td>
        </tr>
        <tr>
          <td class="dp-dot" width="8" height="8" style="width:8px;height:8px;border-radius:50%;background:${C.ink};font-size:1px;line-height:1px;">&nbsp;</td>
          <td class="dp-dot" width="8" height="8" style="width:8px;height:8px;border-radius:2px;background:${C.ink};font-size:1px;line-height:1px;">&nbsp;</td>
        </tr>
      </table>
    </td>
    <td class="dp-ink" style="vertical-align:middle;font-family:${FONT};font-size:20px;font-weight:700;letter-spacing:-0.02em;color:${C.ink};">dotpane</td>
  </tr>
</table>`;

export function emailLayout({ title, preview, body, footer }: EmailParts): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(title)}</title>
${STYLE}
</head>
<body class="dp-page" style="margin:0;padding:0;background:${C.page};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeHtml(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}" class="dp-page" style="background:${C.page};">
  <tr>
    <td align="center" style="padding:40px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;">
        <tr>
          <td style="padding:0 8px 20px;">${brand}</td>
        </tr>
        <tr>
          <td class="dp-card" bgcolor="${C.card}" style="padding:36px 32px 24px;border-radius:24px;background:${C.card};">
            <h1 class="dp-ink" style="margin:0 0 16px;font-family:${FONT};font-size:26px;font-weight:700;line-height:32px;letter-spacing:-0.03em;color:${C.ink};">${escapeHtml(title)}</h1>
            ${body}
          </td>
        </tr>
        <tr>
          <td class="dp-muted" style="padding:20px 8px 0;font-family:${FONT};font-size:12px;line-height:18px;color:${C.muted};">${footer}</td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>
`;
}
