// Every 15 minutes, asks Polar for 30 days of daily metrics and the 10 newest orders, then shows
// the 30-day revenue with a bar per day, today's total and the latest orders.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.polar.sh/v1/';
const HEADERS = { authorization: 'Bearer {{secrets.POLAR_TOKEN}}' };
const SVG = 'http://www.w3.org/2000/svg';
const DAYS = 30;

class Answer extends Error {}

function money(cents, currency) {
  try {
    const format = new Intl.NumberFormat(undefined, { style: 'currency', currency });
    const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
    return format.format(cents / 10 ** digits);
  } catch {
    return `${String(Math.round(cents) / 100)} ${String(currency).toUpperCase()}`;
  }
}

function dayKey(time) {
  const d = new Date(time);
  const pad = (n) => String(n).padStart(2, '0');
  return `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min ago`;
  return min < 1440
    ? `${String(Math.round(min / 60))} h ago`
    : `${String(Math.round(min / 1440))} d ago`;
}

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS });
  if (!res.ok)
    throw new Answer(
      `Polar answered ${String(res.status)}${res.status === 401 ? ' — check the access token' : res.status === 403 ? ' — the token needs orders:read and metrics:read' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

async function load() {
  const today = dayKey(Date.now());
  const first = dayKey(Date.now() - (DAYS - 1) * 86_400_000);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  try {
    const [metrics, orders] = await Promise.all([
      get(
        `metrics/?start_date=${first}&end_date=${today}&interval=day&timezone=${encodeURIComponent(zone)}`,
      ),
      get('orders/?limit=10&sorting=-created_at'),
    ]);
    const periods = Array.isArray(metrics?.periods) ? metrics.periods : [];
    const items = Array.isArray(orders?.items) ? orders.items : [];
    const cur = String(items[0]?.currency ?? 'usd');
    const days = new Map(
      periods.map((p) => [
        String(p.timestamp).slice(0, 10),
        { r: Number(p.revenue) || 0, o: Number(p.orders) || 0 },
      ]),
    );
    const series = [];
    for (let i = DAYS - 1; i >= 0; i -= 1) {
      const k = dayKey(Date.now() - i * 86_400_000);
      series.push({ k, ...(days.get(k) ?? { r: 0, o: 0 }) });
    }
    const revenue = series.reduce((s, d) => s + d.r, 0);
    const count = series.reduce((s, d) => s + d.o, 0);
    const now = series[series.length - 1];
    $('revenue').textContent = money(revenue, cur);
    $('sub').textContent = `Last 30 days · ${String(count)} ${count === 1 ? 'order' : 'orders'}`;
    $('today').textContent = `Today ${money(now.r, cur)}`;
    draw(series, cur, revenue);
    list(items);
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Polar (${String(err?.code ?? 'error')}).`;
  }
}

function draw(series, cur, total) {
  const top = Math.max(...series.map((d) => d.r), 1);
  const w = 300 / series.length;
  $('bars').replaceChildren(
    ...series.map((d, i) => {
      const h = Math.max((d.r / top) * 38, d.r > 0 ? 1.5 : 0.5);
      const rect = document.createElementNS(SVG, 'rect');
      rect.setAttribute('x', (i * w + w * 0.15).toFixed(1));
      rect.setAttribute('width', (w * 0.7).toFixed(1));
      rect.setAttribute('y', (40 - h).toFixed(1));
      rect.setAttribute('height', h.toFixed(1));
      if (i === series.length - 1) rect.setAttribute('class', 'today');
      const tip = document.createElementNS(SVG, 'title');
      tip.textContent = `${d.k}: ${money(d.r, cur)}, ${String(d.o)} ${d.o === 1 ? 'order' : 'orders'}`;
      rect.append(tip);
      return rect;
    }),
  );
  $('bars').setAttribute(
    'aria-label',
    `Revenue per day for 30 days, ${money(total, cur)} in total`,
  );
}

function list(items) {
  $('list').replaceChildren(
    ...items.map((o) => {
      const li = document.createElement('li');
      const who = document.createElement('span');
      who.className = 'who';
      who.dataset.dashPrivate = '';
      who.textContent = String(
        o.customer?.name || o.customer?.email || o.billing_name || 'Customer',
      );
      const amount = document.createElement('span');
      amount.className = 'amount';
      amount.dataset.dashPrivate = '';
      amount.textContent = money(
        Number(o.net_amount ?? o.subtotal_amount) || 0,
        String(o.currency ?? 'usd'),
      );
      const what = document.createElement('span');
      what.className = 'what';
      what.dataset.dashPrivate = '';
      const reason =
        o.billing_reason === 'subscription_cycle'
          ? 'renewal'
          : String(o.billing_reason ?? '').startsWith('subscription')
            ? 'new subscription'
            : 'one-time';
      what.textContent = `${String(o.product?.name ?? o.description ?? 'Product')} · ${reason} · ${ago(Date.parse(o.created_at))}`;
      li.append(who, amount, what);
      if (o.status === 'refunded' || o.status === 'partially_refunded') {
        const tag = document.createElement('span');
        tag.className = 'refund';
        tag.textContent = o.status === 'refunded' ? 'Refunded' : 'Part refund';
        who.append(tag);
      }
      return li;
    }),
  );
  if (items.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No orders yet.';
    $('list').append(li);
  }
}

dash.refresh(900, load);
