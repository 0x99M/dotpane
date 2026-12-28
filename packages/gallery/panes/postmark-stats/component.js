// Asks Postmark's outbound overview every 15 minutes for the last 7 or 30 days and shows emails
// sent with the bounce, spam complaint and open rates. Open rate is unique opens of tracked emails.
const $ = (id) => document.getElementById(id);
const note = $('note');
const number = (n) => new Intl.NumberFormat().format(n);
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

class Answer extends Error {}

function day(time) {
  const d = new Date(time);
  const pad = (n) => String(n).padStart(2, '0');
  return `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const span = () => (String(dash.props.days) === '7 days' ? 7 : 30);

async function load() {
  try {
    const days = span();
    const from = day(Date.now() - (days - 1) * 86_400_000);
    const res = await dash.fetch(
      `https://api.postmarkapp.com/stats/outbound?fromdate=${from}&todate=${day(Date.now())}`,
      {
        headers: {
          'x-postmark-server-token': '{{secrets.POSTMARK_TOKEN}}',
          accept: 'application/json',
        },
        cache: 300,
      },
    );
    if (!res.ok)
      throw new Answer(
        `Postmark answered ${String(res.status)}${res.status === 401 || res.status === 422 ? ' — check the server API token' : ''}.`,
      );
    /** @type {any} */
    const s = await res.json();
    const sent = num(s?.Sent);
    const tracked = num(s?.Tracked) || num(s?.WithOpenTracking);
    $('period').textContent = `Last ${String(days)} days`;
    $('sent').textContent = number(sent);
    $('bounce').textContent = `${num(s?.BounceRate).toFixed(2)}%`;
    $('bounced').textContent = `${number(num(s?.Bounced))} bounced`;
    $('spam').textContent = `${num(s?.SpamComplaintsRate).toFixed(2)}%`;
    $('complaints').textContent = `${number(num(s?.SpamComplaints))} complaints`;
    $('open').textContent =
      tracked > 0 ? `${((num(s?.UniqueOpens) / tracked) * 100).toFixed(1)}%` : '–';
    $('opens').textContent =
      tracked > 0
        ? `${number(num(s?.UniqueOpens))} of ${number(tracked)} tracked`
        : 'No open tracking';
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Postmark (${String(err?.code ?? 'error')}).`;
  }
}

dash.onProps(() => void load());
dash.refresh(900, load);
