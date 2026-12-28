// Asks MailerLite for three subscriber counts every 30 minutes: active, joined in the last
// 30 days and unsubscribed. limit=0 makes MailerLite answer with the count only.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://connect.mailerlite.com/api/subscribers?limit=0&';
const number = (n) => new Intl.NumberFormat().format(n);

class Answer extends Error {}

function day(time) {
  const d = new Date(time);
  const pad = (n) => String(n).padStart(2, '0');
  return `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

async function total(query) {
  const res = await dash.fetch(`${API}${query}`, {
    headers: { authorization: 'Bearer {{secrets.MAILERLITE_KEY}}', accept: 'application/json' },
    cache: 300,
  });
  if (!res.ok)
    throw new Answer(
      `MailerLite answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API token' : ''}.`,
    );
  /** @type {any} */
  const body = await res.json();
  const n = Number(body?.total);
  return Number.isFinite(n) ? n : NaN;
}

async function load() {
  try {
    const from = day(Date.now() - 29 * 86_400_000);
    const to = day(Date.now());
    const [active, joined, unsubscribed] = await Promise.all([
      total('filter%5Bstatus%5D=active'),
      total(`filter%5Bsubscribed_from%5D=${from}&filter%5Bsubscribed_to%5D=${to}`),
      total('filter%5Bstatus%5D=unsubscribed'),
    ]);
    const show = (id, n) => {
      $(id).textContent = Number.isFinite(n) ? number(n) : '–';
    };
    show('active', active);
    show('joined', joined);
    show('unsubscribed', unsubscribed);
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach MailerLite (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(1800, load);
