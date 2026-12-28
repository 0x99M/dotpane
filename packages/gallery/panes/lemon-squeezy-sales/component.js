// Adds up Lemon Squeezy orders for today and this month every 10 minutes, reading orders newest
// first until the 1st of the month, and lists the latest ones.
const $ = (id) => document.getElementById(id);
const note = $('note');
const MAX_PAGES = 10;
const COUNTED = new Set(['paid', 'refunded', 'partial_refund']);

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

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min ago`;
  return min < 1440
    ? `${String(Math.round(min / 60))} h ago`
    : `${String(Math.round(min / 1440))} d ago`;
}

const plural = (n, word) => `${String(n)} ${word}${n === 1 ? '' : 's'}`;

async function load() {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const store = String(dash.props.storeId ?? '').trim();
  const orders = [];
  let partial = false;
  try {
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const query = new URLSearchParams({
        'page[size]': '100',
        'page[number]': String(page),
      });
      if (/^\d+$/u.test(store)) query.set('filter[store_id]', store);
      const res = await dash.fetch(`https://api.lemonsqueezy.com/v1/orders?${query}`, {
        headers: {
          accept: 'application/vnd.api+json',
          authorization: 'Bearer {{secrets.LEMON_SQUEEZY_KEY}}',
        },
      });
      if (!res.ok) {
        note.textContent = `Lemon Squeezy answered ${String(res.status)}${res.status === 401 ? ' — check the API key' : ''}.`;
        return;
      }
      const body = /** @type {any} */ (await res.json());
      const data = Array.isArray(body?.data) ? body.data : [];
      orders.push(...data);
      const oldest = Date.parse(data[data.length - 1]?.attributes?.created_at);
      const last = Number(body?.meta?.page?.lastPage) || page;
      if (data.length === 0 || page >= last || oldest < monthStart) break;
      if (page === MAX_PAGES) partial = true;
    }
  } catch (err) {
    note.textContent = `Couldn't reach Lemon Squeezy (${String(err?.code ?? 'error')}).`;
    return;
  }
  render(orders, monthStart, midnight, partial);
}

function render(orders, monthStart, midnight, partial) {
  const rows = orders.map((o) => o.attributes ?? {});
  const sums = new Map();
  for (const o of rows) {
    const t = Date.parse(o.created_at);
    if (!(t >= monthStart) || !COUNTED.has(o.status)) continue;
    const s = sums.get(o.currency) ?? {
      today: 0,
      todayN: 0,
      month: 0,
      monthN: 0,
    };
    const amount = (Number(o.total) || 0) - (Number(o.refunded_amount) || 0);
    s.month += amount;
    s.monthN += 1;
    if (t >= midnight) {
      s.today += amount;
      s.todayN += 1;
    }
    sums.set(o.currency, s);
  }
  const [currency, s] = [...sums].sort((a, b) => b[1].monthN - a[1].monthN)[0] ?? [
    'USD',
    { today: 0, todayN: 0, month: 0, monthN: 0 },
  ];
  $('today').textContent = money(s.today, currency);
  $('today-count').textContent = plural(s.todayN, 'order');
  $('month').textContent = `${money(s.month, currency)}${partial ? '+' : ''}`;
  $('month-count').textContent = `${plural(s.monthN, 'order')}${partial ? ' or more' : ''}`;
  $('mode').textContent = rows.some((o) => o.test_mode) ? 'Test mode' : '';

  const list = $('list');
  if (rows.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No orders yet.';
    list.replaceChildren(li);
  } else
    list.replaceChildren(
      ...rows.slice(0, 20).map((o) => {
        const li = document.createElement('li');
        const product = document.createElement('span');
        product.className = 'main';
        product.dataset.dashPrivate = '';
        product.textContent =
          o.first_order_item?.product_name || `Order #${String(o.order_number ?? '')}`;
        if (o.status !== 'paid') {
          const tag = document.createElement('span');
          tag.className = 'tag';
          tag.textContent = String(o.status_formatted || o.status || '');
          product.append(tag);
        }
        const amount = document.createElement('span');
        amount.className = 'amount';
        amount.dataset.dashPrivate = '';
        amount.textContent =
          o.total_formatted || money(Number(o.total) || 0, String(o.currency || 'USD'));
        const meta = document.createElement('span');
        meta.className = 'meta';
        meta.dataset.dashPrivate = '';
        meta.textContent = [o.user_name || o.user_email, ago(Date.parse(o.created_at))]
          .filter(Boolean)
          .join(' · ');
        li.append(product, amount, meta);
        return li;
      }),
    );
  const others = sums.size > 1 ? ` · ${String(sums.size - 1)} more currencies` : '';
  note.textContent = `Less refunds${others} · Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

dash.refresh(600, load);
dash.onProps(load);
