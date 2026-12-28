// Square sales over 30 days: today, 7 and 30 day totals, a daily chart, top items and locations.
// The full 30 days of completed orders load every 6 hours; every 10 minutes only new ones are added.
const $ = (id) => document.getElementById(id);
const note = $('note');
const VERSION = '2026-09-16';
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86_400_000;
const FULL_EVERY = 6 * 3_600_000;
const PAGE = 500;
const MAX_PAGES = 6;
const TABS = ['days', 'items', 'places'];
let tab = 'days';
let locations = null;
let locationsAt = 0;
/** @type {Map<string, any>} */
let orders = new Map();
let fullAt = 0;
let sinceAt = 0;
let partial = false;
let base = '';

class Answer extends Error {}

function host() {
  return dash.props.environment === 'sandbox'
    ? 'https://connect.squareupsandbox.com'
    : 'https://connect.squareup.com';
}

async function call(path, init = {}) {
  const res = await dash.fetch(`${host()}/v2/${path}`, {
    ...init,
    headers: {
      authorization: 'Bearer {{secrets.SQUARE_TOKEN}}',
      'square-version': VERSION,
      'content-type': 'application/json',
    },
  });
  if (!res.ok)
    throw new Answer(
      `Square answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the token, its Orders read permission and the environment' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

function money(amount, currency, compact = false) {
  try {
    const format = new Intl.NumberFormat(undefined, { style: 'currency', currency });
    const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
    const value = amount / 10 ** digits;
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      notation: compact && Math.abs(value) >= 10_000 ? 'compact' : 'standard',
      maximumFractionDigits: compact ? (Math.abs(value) >= 10_000 ? 1 : 0) : digits,
    }).format(value);
  } catch {
    return `${String(amount)} ${String(currency)}`;
  }
}

/** Keeps only what the views need from an order. */
function slim(o) {
  const total = o.net_amounts?.total_money ?? o.total_money ?? {};
  return {
    id: String(o.id),
    at: Date.parse(o.closed_at || o.created_at),
    location: String(o.location_id ?? ''),
    amount: Number(total.amount) || 0,
    currency: String(total.currency || ''),
    items: (Array.isArray(o.line_items) ? o.line_items : []).map((li) => ({
      name: `${String(li.name || 'Custom amount')}${li.variation_name && li.variation_name !== 'Regular' ? ` (${String(li.variation_name)})` : ''}`,
      qty: Number(li.quantity) || 0,
      amount: Number(li.total_money?.amount) || 0,
    })),
  };
}

async function fetchOrders(ids, start) {
  let cursor = '';
  let pages = 0;
  for (; pages < MAX_PAGES; pages += 1) {
    const body = await call('orders/search', {
      method: 'POST',
      body: JSON.stringify({
        location_ids: ids,
        limit: PAGE,
        ...(cursor ? { cursor } : {}),
        query: {
          filter: {
            date_time_filter: { closed_at: { start_at: new Date(start).toISOString() } },
            state_filter: { states: ['COMPLETED'] },
          },
          sort: { sort_field: 'CLOSED_AT', sort_order: 'DESC' },
        },
      }),
    });
    for (const o of Array.isArray(body?.orders) ? body.orders : [])
      if (o?.id) orders.set(String(o.id), slim(o));
    cursor = String(body?.cursor ?? '');
    if (!cursor) break;
  }
  return cursor !== '';
}

async function load() {
  try {
    const key = `${String(dash.props.environment)}`;
    if (key !== base || !locations || Date.now() - locationsAt > 3_600_000) {
      const body = await call('locations');
      locations = (Array.isArray(body?.locations) ? body.locations : []).filter(
        (l) => l?.id && l.status !== 'INACTIVE',
      );
      locationsAt = Date.now();
    }
    if (key !== base) {
      orders = new Map();
      fullAt = 0;
      base = key;
    }
    const ids = locations.slice(0, 10).map((l) => String(l.id));
    if (ids.length === 0) {
      note.textContent = 'No active locations in this Square account.';
      return;
    }
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const from = start.getTime() - 29 * DAY;
    const now = Date.now();
    if (!fullAt || now - fullAt > FULL_EVERY) {
      orders = new Map();
      partial = await fetchOrders(ids, from);
      fullAt = now;
    } else {
      await fetchOrders(ids, sinceAt - 15 * 60_000);
    }
    sinceAt = now;
    for (const [id, o] of orders) if (!(o.at >= from)) orders.delete(id);
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Square (${String(err?.code ?? 'error')}).`;
  }
}

function span(cls, text) {
  const el = document.createElement('span');
  el.className = cls;
  el.textContent = text;
  return el;
}

function barRow(label, value, top, meta, currency) {
  const li = document.createElement('li');
  const fill = span('fill', '');
  fill.style.width = `${String(Math.max(2, (value / top) * 100))}%`;
  li.append(span('main', label), span('amount', money(value, currency)), fill, span('meta', meta));
  return li;
}

function render() {
  for (const name of TABS) $(`tab-${name}`).setAttribute('aria-selected', String(name === tab));
  $('days').hidden = tab !== 'days';
  $('list').hidden = tab === 'days';
  $('list').setAttribute('aria-labelledby', `tab-${tab}`);
  if (!locations) return;
  const all = [...orders.values()];
  const counts = new Map();
  for (const o of all) if (o.currency) counts.set(o.currency, (counts.get(o.currency) ?? 0) + 1);
  const currency =
    [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ||
    String(locations[0]?.currency || 'USD');
  const list = all.filter((o) => !o.currency || o.currency === currency);
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const today = start.getTime();
  const days = Array.from({ length: 30 }, () => 0);
  for (const o of list) {
    const d = new Date(o.at);
    d.setHours(0, 0, 0, 0);
    const i = 29 - Math.round((today - d.getTime()) / DAY);
    if (i >= 0 && i < 30) days[i] += o.amount;
  }
  const sum = (arr) => arr.reduce((s, v) => s + v, 0);
  const month = sum(days);
  const plus = partial ? '+' : '';
  $('title').textContent =
    locations.length === 1 ? String(locations[0].name || 'Square sales') : 'Square sales';
  $('count').textContent = `${String(list.length)}${plus} orders in 30 days`;
  $('today').textContent = money(days[29], currency, true);
  $('week').textContent = money(sum(days.slice(23)), currency, true);
  $('month').textContent = `${money(month, currency, true)}${plus}`;
  $('avg').textContent = list.length ? money(Math.round(month / list.length), currency) : '–';

  if (tab === 'days') {
    const top = Math.max(1, ...days);
    const w = 300 / 30;
    $('chart').replaceChildren(
      ...days.map((v, i) => {
        const rect = /** @type {SVGRectElement} */ (document.createElementNS(SVG, 'rect'));
        const h = v > 0 ? Math.max(2, (v / top) * 98) : 1;
        rect.setAttribute('x', String(i * w + 1));
        rect.setAttribute('y', String(100 - h));
        rect.setAttribute('width', String(w - 2));
        rect.setAttribute('height', String(h));
        const day = new Date(today - (29 - i) * DAY).getDay();
        if (i === 29) rect.setAttribute('class', 'hi');
        else if (day === 0 || day === 6) rect.setAttribute('class', 'weekend');
        return rect;
      }),
    );
    const best = days.indexOf(Math.max(...days));
    $('from').textContent = new Date(today - 29 * DAY).toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'short',
    });
    $('best').textContent = month
      ? `Best: ${new Date(today - (29 - best) * DAY).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })} · ${money(days[best], currency, true)}`
      : 'No sales yet';
  } else {
    let rows;
    if (tab === 'items') {
      const items = new Map();
      for (const o of list)
        for (const it of o.items) {
          const g = items.get(it.name) ?? { qty: 0, amount: 0 };
          g.qty += it.qty;
          g.amount += it.amount;
          items.set(it.name, g);
        }
      const sorted = [...items.entries()].sort((a, b) => b[1].amount - a[1].amount).slice(0, 25);
      const top = Math.max(1, sorted[0]?.[1].amount ?? 1);
      rows = sorted.map(([name, g]) =>
        barRow(name, g.amount, top, `${new Intl.NumberFormat().format(g.qty)} sold`, currency),
      );
    } else {
      const sums = locations.map((l) => {
        const mine = list.filter((o) => o.location === String(l.id));
        return { l, n: mine.length, amount: sum(mine.map((o) => o.amount)) };
      });
      const top = Math.max(1, ...sums.map((x) => x.amount));
      rows = sums
        .sort((a, b) => b.amount - a.amount)
        .map(({ l, n, amount }) =>
          barRow(
            String(l.name || l.id),
            amount,
            top,
            `${String(n)} orders${l.address?.locality ? ` · ${String(l.address.locality)}` : ''}`,
            currency,
          ),
        );
    }
    if (rows.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No completed orders in the last 30 days.';
      rows = [li];
    }
    $('list').replaceChildren(...rows);
  }
  note.textContent = `${dash.props.environment === 'sandbox' ? 'Sandbox · ' : ''}Completed orders, after refunds · Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

for (const name of TABS)
  $(`tab-${name}`).addEventListener('click', () => {
    tab = name;
    render();
  });

dash.refresh(600, load);
dash.onProps(() => {
  base = '';
  void load();
});
