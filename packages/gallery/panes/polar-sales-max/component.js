// Every 30 minutes, asks Polar for daily metrics over this period and the one before, the period's
// orders and the active subscriptions (products every 6 hours), and compares the two periods.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.polar.sh/v1/';
const HEADERS = { authorization: 'Bearer {{secrets.POLAR_TOKEN}}' };
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86_400_000;
const TABS = ['compare', 'subscriptions', 'products'];
const MONTHLY = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 };

let products = new Map();
let productsAt = 0;
let data = null;
let tab = 'compare';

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

const dateText = (time) =>
  new Date(time).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS });
  if (!res.ok)
    throw new Answer(
      `Polar answered ${String(res.status)}${res.status === 401 ? ' — check the access token' : res.status === 403 ? ' — the token needs orders, metrics, subscriptions and products read scopes' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

async function all(path, maxPages) {
  const out = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const body = await get(`${path}&limit=100&page=${String(page)}`);
    out.push(...(Array.isArray(body?.items) ? body.items : []));
    if (page >= (Number(body?.pagination?.max_page) || 1)) return out;
  }
  return out;
}

const periodDays = () => ({ '7 days': 7, '90 days': 90 })[String(dash.props.period)] ?? 30;

async function load() {
  const n = periodDays();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const start = new Date(Date.now() - (n - 1) * DAY);
  start.setHours(0, 0, 0, 0);
  try {
    if (Date.now() - productsAt > 6 * 3_600_000) {
      const list = await all('products/?is_archived=false', 2);
      products = new Map(list.map((p) => [String(p.id), String(p.name ?? 'Product')]));
      productsAt = Date.now();
    }
    const [metrics, orders, subs] = await Promise.all([
      get(
        `metrics/?start_date=${dayKey(Date.now() - (2 * n - 1) * DAY)}&end_date=${dayKey(Date.now())}&interval=day&timezone=${encodeURIComponent(zone)}`,
      ),
      all(
        `orders/?sorting=-created_at&created_after=${encodeURIComponent(start.toISOString())}`,
        3,
      ),
      all('subscriptions/?status=active&status=trialing&sorting=-started_at', 3),
    ]);
    data = {
      n,
      periods: Array.isArray(metrics?.periods) ? metrics.periods : [],
      orders: orders.filter((o) => o && Date.parse(o.created_at) >= start.getTime()),
      subs: subs.filter((s) => s && typeof s.status === 'string'),
    };
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Polar (${String(err?.code ?? 'error')}).`;
  }
}

function versus(el, now, before, format) {
  if (!Number.isFinite(before) || before === 0) {
    el.textContent = now > 0 ? 'new this period' : 'none before';
    el.className = 'label';
    return;
  }
  const pct = ((now - before) / Math.abs(before)) * 100;
  el.textContent = `${pct >= 0 ? '+' : '−'}${Math.abs(pct).toFixed(0)}% vs ${format(before)}`;
  el.className = `label ${pct >= 0 ? 'up' : 'down'}`;
}

function monthly(s) {
  const per = MONTHLY[s.recurring_interval];
  const amount = Number(s.amount);
  if (per === undefined || !Number.isFinite(amount)) return 0;
  return (amount * per) / (Number(s.recurring_interval_count) || 1);
}

function render() {
  if (!data) return;
  const { n, periods, orders, subs } = data;
  const cur = String(orders[0]?.currency ?? subs[0]?.currency ?? 'usd');
  const byDay = new Map(periods.map((p) => [String(p.timestamp).slice(0, 10), p]));
  const series = [];
  for (let i = 2 * n - 1; i >= 0; i -= 1) {
    const k = dayKey(Date.now() - i * DAY);
    const p = byDay.get(k) ?? {};
    series.push({
      k,
      t: Date.now() - i * DAY,
      r: Number(p.revenue) || 0,
      o: Number(p.orders) || 0,
      p,
    });
  }
  const before = series.slice(0, n);
  const now = series.slice(n);
  const sum = (list, key) => list.reduce((s, d) => s + d[key], 0);
  const last = now[now.length - 1].p;
  const first = before[before.length - 1].p;
  const fmt = (v) => money(v, cur);

  $('range').textContent = `${dateText(now[0].t)} – today`;
  $('revenue').textContent = fmt(sum(now, 'r'));
  versus($('revenue-vs'), sum(now, 'r'), sum(before, 'r'), fmt);
  $('orders').textContent = String(sum(now, 'o'));
  versus($('orders-vs'), sum(now, 'o'), sum(before, 'o'), String);
  const mrr = Number(last.monthly_recurring_revenue);
  const mrrSubs = subs.filter((s) => s.status === 'active').reduce((s, x) => s + monthly(x), 0);
  $('mrr').textContent = fmt(Number.isFinite(mrr) ? mrr : mrrSubs);
  versus(
    $('mrr-vs'),
    Number.isFinite(mrr) ? mrr : mrrSubs,
    Number(first.monthly_recurring_revenue),
    fmt,
  );
  const active = Number(last.active_subscriptions);
  $('subs').textContent = String(Number.isFinite(active) ? active : subs.length);
  const added = now.reduce((s, d) => s + (Number(d.p.new_subscriptions) || 0), 0);
  const lost = now.reduce(
    (s, d) => s + (Number(d.p.churned_subscriptions ?? d.p.canceled_subscriptions) || 0),
    0,
  );
  $('subs-vs').textContent = `+${String(added)} new · −${String(lost)} churned`;
  $('subs-vs').className = 'label';

  for (const name of TABS) $(`tab-${name}`).setAttribute('aria-selected', String(name === tab));
  $('view-compare').hidden = tab !== 'compare';
  $('list').hidden = tab === 'compare';
  $('list').setAttribute('aria-labelledby', `tab-${tab}`);
  if (tab === 'compare') draw(now, before, cur);
  else
    $('list').replaceChildren(
      ...(tab === 'subscriptions' ? subRows(subs) : productRows(orders, subs, cur)),
    );
  note.textContent = `Revenue as Polar counts it · Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

function draw(now, before, cur) {
  const n = now.length;
  const top = Math.max(...now.map((d) => d.r), ...before.map((d) => d.r), 1);
  const w = 600 / n;
  const y = (v) => 98 - (v / top) * 92;
  const nodes = now.map((d, i) => {
    const h = Math.max(98 - y(d.r), d.r > 0 ? 1.5 : 0.5);
    const rect = document.createElementNS(SVG, 'rect');
    rect.setAttribute('x', (i * w + w * 0.15).toFixed(1));
    rect.setAttribute('width', (w * 0.7).toFixed(1));
    rect.setAttribute('y', (98 - h).toFixed(1));
    rect.setAttribute('height', h.toFixed(1));
    if (i === n - 1) rect.setAttribute('class', 'today');
    const tip = document.createElementNS(SVG, 'title');
    tip.textContent = `${dateText(d.t)}: ${money(d.r, cur)}, ${String(d.o)} orders · the day ${String(n)} days before: ${money(before[i].r, cur)}`;
    rect.append(tip);
    return rect;
  });
  const line = document.createElementNS(SVG, 'polyline');
  line.setAttribute('class', 'before');
  line.setAttribute(
    'points',
    before.map((d, i) => `${(i * w + w / 2).toFixed(1)},${y(d.r).toFixed(1)}`).join(' '),
  );
  $('chart').replaceChildren(...nodes, line);
  const a = now.reduce((s, d) => s + d.r, 0);
  const b = before.reduce((s, d) => s + d.r, 0);
  $('chart').setAttribute(
    'aria-label',
    `Revenue per day for ${String(n)} days, ${money(a, cur)}, against ${money(b, cur)} in the ${String(n)} days before`,
  );
  $('first-day').textContent = dateText(now[0].t);
  $('legend').textContent = `▮ this period · ┄ previous ${String(n)} days`;
}

function row(main, amount, meta, share = -1) {
  const li = document.createElement('li');
  for (const [c, text] of [
    ['main', main],
    ['amount', amount],
    ['meta', meta],
  ]) {
    const s = document.createElement('span');
    s.className = c;
    s.dataset.dashPrivate = '';
    s.textContent = text;
    li.append(s);
  }
  if (share >= 0) {
    const fill = document.createElement('span');
    fill.className = 'fill';
    fill.style.width = `${String(Math.max(2, Math.round(share * 100)))}%`;
    li.append(fill);
  }
  return li;
}

function empty(text) {
  const li = document.createElement('li');
  li.className = 'empty';
  li.textContent = text;
  return [li];
}

function subRows(subs) {
  if (subs.length === 0) return empty('No active subscriptions.');
  return [...subs]
    .sort((a, b) => monthly(b) - monthly(a))
    .slice(0, 100)
    .map((s) => {
      const end = Date.parse(s.status === 'trialing' ? s.trial_end : s.current_period_end);
      const every =
        Number(s.recurring_interval_count) > 1 ? `${String(s.recurring_interval_count)} ` : '';
      const when = !Number.isFinite(end)
        ? ''
        : s.status === 'trialing'
          ? ` · trial ends ${dateText(end)}`
          : s.cancel_at_period_end
            ? ` · cancels ${dateText(end)}`
            : ` · renews ${dateText(end)}`;
      return row(
        String(s.customer?.email || s.customer?.name || 'Customer'),
        `${money(Number(s.amount) || 0, String(s.currency ?? 'usd'))} / ${every}${String(s.recurring_interval ?? 'period')}`,
        `${String(s.product?.name ?? products.get(String(s.product_id)) ?? 'Product')}${when}`,
      );
    });
}

function productRows(orders, subs, cur) {
  const groups = new Map();
  const entry = (id, name) => {
    const key = String(id ?? name);
    const g = groups.get(key) ?? { name, revenue: 0, orders: 0, subs: 0, mrr: 0 };
    groups.set(key, g);
    return g;
  };
  for (const [id, name] of products) entry(id, name);
  for (const o of orders) {
    if (o.status === 'refunded') continue;
    const g = entry(o.product_id, String(o.product?.name ?? 'Product'));
    g.revenue += (Number(o.net_amount) || 0) - (Number(o.refunded_amount) || 0);
    g.orders += 1;
  }
  for (const s of subs) {
    const g = entry(s.product_id, String(s.product?.name ?? 'Product'));
    g.subs += 1;
    if (s.status === 'active') g.mrr += monthly(s);
  }
  const sorted = [...groups.values()]
    .filter((g) => g.orders || g.subs)
    .sort((a, b) => b.revenue - a.revenue || b.mrr - a.mrr);
  if (sorted.length === 0) return empty('No sales in this period.');
  const top = Math.max(sorted[0].revenue, 1);
  return sorted.map((g) =>
    row(
      g.name,
      money(g.revenue, cur),
      `${String(g.orders)} ${g.orders === 1 ? 'order' : 'orders'}${g.subs ? ` · ${String(g.subs)} subscribed · ${money(g.mrr, cur)} MRR` : ''}`,
      g.revenue / top,
    ),
  );
}

for (const name of TABS)
  $(`tab-${name}`).addEventListener('click', () => {
    tab = name;
    render();
  });

dash.refresh(1800, load);
dash.onProps(() => {
  void load();
});
