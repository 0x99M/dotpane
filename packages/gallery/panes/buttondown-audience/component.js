// Your Buttondown audience every 15 minutes: subscriber count, sign-ups in the last 30 days and
// the open and click rates of the last email you sent.
const $ = (id) => document.getElementById(id);
const API = 'https://api.buttondown.com/v1/';
const HEADERS = { authorization: 'Token {{secrets.BUTTONDOWN_KEY}}' };
const number = (n) => new Intl.NumberFormat().format(n);
const percent = (part, whole) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : '–');
const isoDay = (d) =>
  `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

class Answer extends Error {}

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS });
  if (!res.ok)
    throw new Answer(
      `Buttondown answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API key' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

async function load() {
  try {
    const all = await get('subscribers?type=regular');
    const recent = await get(
      `subscribers?type=regular&date__start=${isoDay(new Date(Date.now() - 30 * 86_400_000))}`,
    );
    const emails = await get('emails?status=sent&ordering=-publish_date&excluded_fields=body');
    const total = Number(all?.count) || 0;
    const fresh = Number(recent?.count) || 0;
    $('total').textContent = number(total);
    $('growth').textContent = `+${number(fresh)} in 30 days`;
    const last = Array.isArray(emails?.results) ? emails.results[0] : undefined;
    if (last) {
      const a = last.analytics ?? {};
      const delivered = Number(a.deliveries) || Number(a.recipients) || 0;
      const when = Date.parse(last.publish_date);
      $('subject').textContent = String(last.subject || 'Untitled');
      $('open').textContent = percent(Number(a.opens) || 0, delivered);
      $('click').textContent = percent(Number(a.clicks) || 0, delivered);
      $('note').textContent =
        `${Number.isFinite(when) ? `Sent ${new Date(when).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} to ${number(delivered)}` : `Delivered to ${number(delivered)}`}`;
    } else {
      $('subject').textContent = 'No emails sent yet';
      $('note').textContent =
        `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
    }
  } catch (err) {
    $('note').textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Buttondown (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(900, load);
