// Thirty days of Lemon Squeezy orders every 30 minutes: revenue per day, top products, refunds,
// and the number of active subscriptions.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.lemonsqueezy.com/v1/';
const HEADERS = {
  accept: 'application/vnd.api+json',
  authorization: 'Bearer {{secrets.LEMON_SQUEEZY_KEY}}',
};
const DAYS = 30;
const MAX_PAGES = 15;
const COUNTED = new Set(['paid', 'refunded', 'partial_refund']);

class Answer extends Error {}

function money(cents, currency) {
  try {
    const format = new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
    });
    const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
    return format.format(cents / 10 ** digits);
  } catch {
    return `${String(cents / 100)} ${currency}`;
  }
}

async function get(path, query) {
  const store = String(dash.props.storeId ?? '').trim();
  if (/^\d+$/u.test(store)) query.set('filter[store_id]', store);
  const res = await dash.fetch(`${API}${path}?${query}`, { headers: HEADERS });
  if (!res.ok)
    throw new Answer(
      `Lemon Squeezy answered ${String(res.status)}${res.status === 401 ? ' — check the API key' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

async function load() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (DAYS - 1));
  const orders = [];
  let partial = false;
  try {
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const body = await get(
        'orders',
        new URLSearchParams({
          'page[size]': '100',
          'page[number]': String(page),
        }),
      );
      const data = Array.isArray(body?.data) ? body.data : [];
      orders.push(...data.map((o) => o.attributes ?? {}));
      const oldest = Date.parse(data[data.length - 1]?.attributes?.created_at);
      if (
        data.length === 0 ||
        page >= (Number(body?.meta?.page?.lastPage) || page) ||
        oldest < start.getTime()
      )
        break;
      if (page === MAX_PAGES) partial = true;
    }
    const subs = await get(
      'subscriptions',
      new URLSearchParams({ 'filter[status]': 'active', 'page[size]': '1' }),
    );
    render(orders, start, partial, Number(subs?.meta?.page?.total));
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Lemon Squeezy (${String(err?.code ?? 'error')}).`;
  }
}

function render(orders, start, partial, activeSubs) {
  const recent = orders.filter(
    (o) => Date.parse(o.created_at) >= start.getTime() && COUNTED.has(o.status),
  );
  const byCurrency = new Map();
  for (const o of recent) byCurrency.set(o.currency, (byCurrency.get(o.currency) ?? 0) + 1);
  const currency = [...byCurrency].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'USD';
  const mine = recent.filter((o) => o.currency === currency);

  const perDay = new Array(DAYS).fill(0);
  const products = new Map();
  let revenue = 0;
  let refunds = 0;
  let refunded = 0;
  for (const o of mine) {
    const amount = (Number(o.total) || 0) - (Number(o.refunded_amount) || 0);
    revenue += amount;
    const created = new Date(Date.parse(o.created_at));
    created.setHours(0, 0, 0, 0);
    const day = Math.round((created.getTime() - start.getTime()) / 86_400_000);
    if (day >= 0 && day < DAYS) perDay[day] += amount;
    const name = o.first_order_item?.product_name || 'Other';
    products.set(name, (products.get(name) ?? 0) + amount);
    if (o.status === 'refunded' || o.status === 'partial_refund') {
      refunds += 1;
      refunded += Number(o.refunded_amount) || (o.status === 'refunded' ? Number(o.total) || 0 : 0);
    }
  }
  $('revenue').textContent = `${money(revenue, currency)}${partial ? '+' : ''}`;
  $('orders').textContent = `${String(mine.length)}${partial ? '+' : ''}`;
  $('refunds').textContent = refunds ? `${String(refunds)} · ${money(refunded, currency)}` : '0';
  $('subs').textContent = Number.isFinite(activeSubs) ? String(activeSubs) : '–';
  $('mode').textContent = orders.some((o) => o.test_mode) ? 'Test mode' : '';
  drawChart(perDay, start, currency);

  const ranked = [...products].sort((a, b) => b[1] - a[1]).slice(0, 6);
  const top = Math.max(ranked[0]?.[1] ?? 0, 1);
  if (ranked.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No sales in the last 30 days.';
    $('products').replaceChildren(li);
  } else
    $('products').replaceChildren(
      ...ranked.map(([name, amount]) => {
        const li = document.createElement('li');
        const label = document.createElement('span');
        label.className = 'main';
        label.dataset.dashPrivate = '';
        label.textContent = name;
        const value = document.createElement('span');
        value.className = 'amount';
        value.dataset.dashPrivate = '';
        value.textContent = money(amount, currency);
        const fill = document.createElement('span');
        fill.className = 'fill';
        fill.style.width = `${String(Math.max((amount / top) * 100, 2))}%`;
        li.append(label, value, fill);
        return li;
      }),
    );
  const others =
    byCurrency.size > 1 ? ` · ${String(byCurrency.size - 1)} more currencies not shown` : '';
  note.textContent = `Less refunds${others} · Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

function drawChart(perDay, start, currency) {
  const NS = 'http://www.w3.org/2000/svg';
  const top = Math.max(...perDay, 1);
  const width = 300 / perDay.length;
  const best = perDay.indexOf(Math.max(...perDay));
  $('chart').replaceChildren(
    ...perDay.map((v, i) => {
      const rect = document.createElementNS(NS, 'rect');
      const h = Math.max((v / top) * 98, v > 0 ? 2 : 1);
      rect.setAttribute('x', String(i * width + width * 0.15));
      rect.setAttribute('y', String(100 - h));
      rect.setAttribute('width', String(width * 0.7));
      rect.setAttribute('height', String(h));
      if (i === perDay.length - 1) rect.setAttribute('class', 'hi');
      return rect;
    }),
  );
  const day = (i) =>
    new Date(start.getTime() + i * 86_400_000).toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'short',
    });
  const total = perDay.reduce((a, b) => a + b, 0);
  $('chart-title').textContent =
    total > 0 ? `Revenue per day · best ${day(best)}` : 'Revenue per day';
  $('chart').setAttribute(
    'aria-label',
    `Revenue per day for 30 days, from ${day(0)}: ${perDay.map((v) => money(v, currency)).join(', ')}`,
  );
}

dash.refresh(1800, load);
dash.onProps(load);
