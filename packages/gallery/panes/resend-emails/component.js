// Lists the 20 latest emails sent through Resend every 5 minutes, newest first, with the last
// event Resend recorded for each one (delivered, opened, bounced, …).
const $ = (id) => document.getElementById(id);
const note = $('note');

class Answer extends Error {}

const GOOD = new Set(['delivered', 'opened', 'clicked']);
const BAD = new Set(['bounced', 'complained', 'failed', 'canceled']);
const LABELS = {
  sent: 'Sent',
  queued: 'Queued',
  scheduled: 'Scheduled',
  delivered: 'Delivered',
  delivery_delayed: 'Delayed',
  opened: 'Opened',
  clicked: 'Clicked',
  bounced: 'Bounced',
  complained: 'Complained',
  failed: 'Failed',
  canceled: 'Canceled',
};

/** Resend times look like "2026-04-03 22:13:42.674981+00". */
function parseTime(text) {
  const iso = String(text ?? '')
    .replace(' ', 'T')
    .replace(/([+-]\d{2})$/u, '$1:00');
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : NaN;
}

function ago(t) {
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${String(Math.floor(s / 60))} min ago`;
  if (s < 86_400) return `${String(Math.floor(s / 3600))} h ago`;
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function chip(event) {
  const key = String(event ?? '');
  const c = el('span', 'chip', LABELS[key] ?? (key ? key.replace(/_/gu, ' ') : 'Unknown'));
  if (GOOD.has(key)) c.classList.add('good');
  if (BAD.has(key)) c.classList.add('bad');
  return c;
}

async function load() {
  try {
    const res = await dash.fetch('https://api.resend.com/emails?limit=20', {
      headers: { authorization: 'Bearer {{secrets.RESEND_KEY}}', accept: 'application/json' },
      cache: 60,
    });
    if (!res.ok)
      throw new Answer(
        `Resend answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — use a full-access API key' : res.status === 429 ? ' — too many calls, it will try again' : ''}.`,
      );
    /** @type {any} */
    const body = await res.json();
    const emails = Array.isArray(body?.data) ? body.data : [];
    $('count').textContent = `${String(emails.length)}${body?.has_more ? '+' : ''} shown`;
    $('list').replaceChildren(
      ...(emails.length === 0
        ? [el('li', 'empty', 'No emails sent yet.')]
        : emails.map((e) => {
            const li = el('li');
            const to = Array.isArray(e?.to) ? e.to.join(', ') : String(e?.to ?? '');
            const right = el('span', 'amount');
            right.append(chip(e?.last_event));
            li.append(
              el('span', 'main', String(e?.subject || '(no subject)')),
              right,
              el('span', 'meta', [to, ago(parseTime(e?.created_at))].filter(Boolean).join(' · ')),
            );
            return li;
          })),
    );
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Resend (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(300, load);
