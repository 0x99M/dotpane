// Adds up today's completed Square payments every 5 minutes: takings minus refunds, number of
// payments, average ticket, an hourly bar chart and the latest four payments.
const $ = (id) => document.getElementById(id);
const note = $('note');
const VERSION = '2026-09-16';
const MAX_PAGES = 5;
const SVG = 'http://www.w3.org/2000/svg';
const LOCATION = /^[A-Za-z0-9_-]{1,64}$/u;
/** @type {Map<string, any>} */
let seen = new Map();
let fullKey = '';
let fullAt = 0;
let lastAt = 0;
let partial = false;

class Answer extends Error {}

function host() {
  return dash.props.environment === 'sandbox'
    ? 'https://connect.squareupsandbox.com'
    : 'https://connect.squareup.com';
}

/** Square amounts are in the currency's smallest unit. */
function money(amount, currency) {
  try {
    const format = new Intl.NumberFormat(undefined, { style: 'currency', currency });
    const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
    return format.format(amount / 10 ** digits);
  } catch {
    return `${String(amount)} ${String(currency)}`;
  }
}

function drawChart(hours, nowHour) {
  const svg = $('chart');
  const top = Math.max(1, ...hours);
  const w = 240 / 24;
  const bars = hours.map((v, h) => {
    const rect = /** @type {SVGRectElement} */ (document.createElementNS(SVG, 'rect'));
    const height = v > 0 ? Math.max(2, (v / top) * 46) : 1;
    rect.setAttribute('x', String(h * w + 1));
    rect.setAttribute('y', String(48 - height));
    rect.setAttribute('width', String(w - 2));
    rect.setAttribute('height', String(height));
    if (h === nowHour) rect.setAttribute('class', 'now');
    else if (v <= 0) rect.setAttribute('class', 'zero');
    return rect;
  });
  svg.replaceChildren(...bars);
}

async function load() {
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const location = String(dash.props.location ?? '').trim();
  if (location && !LOCATION.test(location)) {
    note.textContent = 'The location ID in settings looks wrong.';
    return;
  }
  $('mode').textContent = dash.props.environment === 'sandbox' ? 'Sandbox' : '';
  try {
    // Today's payments load in full once an hour; in between only newer payments are added.
    const started = Date.now();
    const key = `${String(dash.props.environment)}/${location}/${String(midnight.getTime())}`;
    const full = key !== fullKey || started - fullAt > 3_600_000;
    if (full) seen = new Map();
    const begin = full ? midnight.getTime() : Math.max(midnight.getTime(), lastAt - 600_000);
    let cursor = '';
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const query = new URLSearchParams({
        begin_time: new Date(begin).toISOString(),
        sort_order: 'DESC',
        limit: '100',
      });
      if (location) query.set('location_id', location);
      if (cursor) query.set('cursor', cursor);
      const res = await dash.fetch(`${host()}/v2/payments?${query.toString()}`, {
        headers: { authorization: 'Bearer {{secrets.SQUARE_TOKEN}}', 'square-version': VERSION },
      });
      if (!res.ok)
        throw new Answer(
          `Square answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the access token and environment' : ''}.`,
        );
      /** @type {any} */
      const body = await res.json();
      for (const p of Array.isArray(body?.payments) ? body.payments : [])
        if (p?.id) seen.set(String(p.id), p);
      cursor = String(body?.cursor ?? '');
      if (!cursor) break;
    }
    if (full) {
      fullAt = started;
      fullKey = key;
      partial = cursor !== '';
    }
    lastAt = started;
    const payments = [...seen.values()].sort(
      (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
    );
    const done = payments.filter((p) => p?.status === 'COMPLETED' && p.total_money);
    const currency = String(
      done[0]?.total_money?.currency || payments[0]?.amount_money?.currency || 'USD',
    );
    const net = (p) =>
      p.total_money?.currency === currency
        ? (Number(p.total_money.amount) || 0) - (Number(p.refunded_money?.amount) || 0)
        : 0;
    const total = done.reduce((s, p) => s + net(p), 0);
    const hours = Array.from({ length: 24 }, () => 0);
    for (const p of done) {
      const t = new Date(p.created_at);
      if (Number.isFinite(t.getTime())) hours[t.getHours()] += net(p);
    }
    $('total').textContent = money(total, currency);
    $('sub').textContent = done.length
      ? `${String(done.length)}${partial ? '+' : ''} ${done.length === 1 ? 'payment' : 'payments'} · avg ${money(Math.round(total / done.length), currency)}`
      : 'No payments yet today';
    drawChart(hours, new Date().getHours());
    $('list').replaceChildren(
      ...done.slice(0, 4).map((p) => {
        const li = document.createElement('li');
        const when = document.createElement('span');
        const amount = document.createElement('span');
        const time = new Date(p.created_at).toLocaleTimeString(undefined, {
          hour: '2-digit',
          minute: '2-digit',
        });
        const card = p.card_details?.card?.card_brand
          ? ` · ${String(p.card_details.card.card_brand).replaceAll('_', ' ').toLowerCase()}`
          : p.source_type
            ? ` · ${String(p.source_type).toLowerCase()}`
            : '';
        when.textContent = `${time}${card}`;
        amount.textContent = money(net(p), currency);
        li.append(when, amount);
        return li;
      }),
    );
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Square (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(300, load);
dash.onProps(() => void load());
