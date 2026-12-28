// Asks SendGrid every 15 minutes for yesterday's and today's global email stats (UTC days) and
// shows today's delivered, unique opens, bounces and spam reports next to yesterday's.
const $ = (id) => document.getElementById(id);
const note = $('note');
const number = (n) => new Intl.NumberFormat().format(n);
const day = (t) => new Date(t).toISOString().slice(0, 10);
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

class Answer extends Error {}

/** SendGrid answers [{ date, stats: [{ metrics: {...} }] }]. */
function metricsOf(rows, date) {
  const row = rows.find((r) => String(r?.date ?? '').slice(0, 10) === date);
  const m = Array.isArray(row?.stats) ? row.stats[0]?.metrics : null;
  return m && typeof m === 'object' ? m : {};
}

async function load() {
  try {
    const today = day(Date.now());
    const yesterday = day(Date.now() - 86_400_000);
    const res = await dash.fetch(
      `https://api.sendgrid.com/v3/stats?start_date=${yesterday}&end_date=${today}&aggregated_by=day`,
      {
        headers: { authorization: 'Bearer {{secrets.SENDGRID_KEY}}', accept: 'application/json' },
        cache: 300,
      },
    );
    if (!res.ok)
      throw new Answer(
        `SendGrid answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API key and its Stats access' : ''}.`,
      );
    /** @type {any} */
    const body = await res.json();
    const rows = Array.isArray(body) ? body : [];
    const t = metricsOf(rows, today);
    const y = metricsOf(rows, yesterday);
    const delivered = num(t.delivered);
    $('delivered').textContent = number(delivered);
    $('sub').textContent =
      delivered > 0
        ? `Delivered today · ${((num(t.unique_opens) / delivered) * 100).toFixed(0)}% opened`
        : 'Delivered today';
    const show = (id, key) => {
      $(id).textContent = number(num(t[key]));
      $(`${id}-was`).textContent = `Yesterday ${number(num(y[key]))}`;
    };
    show('opens', 'unique_opens');
    show('bounces', 'bounces');
    show('spam', 'spam_reports');
    note.textContent = `Yesterday ${number(num(y.delivered))} delivered · updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach SendGrid (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(900, load);
