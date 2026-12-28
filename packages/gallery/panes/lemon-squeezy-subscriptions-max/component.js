// Every 30 minutes, reads all Lemon Squeezy subscriptions and their prices, rebuilds MRR at each
// month's end from when each one started and ended, and breaks it down by variant and status,
// with recent cancellations.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.lemonsqueezy.com/v1/';
const HEADERS = {
  accept: 'application/vnd.api+json',
  authorization: 'Bearer {{secrets.LEMON_SQUEEZY_KEY}}',
};
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86_400_000;
const MAX_PAGES = 10;
const MONTHLY = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 };
const TABS = ['trend', 'variants', 'statuses', 'churn'];
const STATUS = {
  active: 'Active',
  on_trial: 'On trial',
  past_due: 'Past due',
  unpaid: 'Unpaid',
  paused: 'Paused',
  cancelled: 'Cancelled, still running',
  expired: 'Expired',
};

let prices = new Map();
let currencies = new Map();
let readAt = 0;
let subs = [];
let truncated = false;
let tab = 'trend';

class Answer extends Error {}

function money(cents, currency, compact = false) {
  try {
    const opts = compact
      ? { style: 'currency', currency, notation: 'compact', maximumFractionDigits: 1 }
      : { style: 'currency', currency };
    const format = new Intl.NumberFormat(undefined, { style: 'currency', currency });
    const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
    return new Intl.NumberFormat(undefined, /** @type {any} */ (opts)).format(cents / 10 ** digits);
  } catch {
    return `${String(Math.round(cents) / 100)} ${String(currency)}`;
  }
}

async function pages(path, query, max) {
  const out = [];
  for (let page = 1; page <= max; page += 1) {
    const q = new URLSearchParams({ ...query, 'page[size]': '100', 'page[number]': String(page) });
    const res = await dash.fetch(`${API}${path}?${q}`, { headers: HEADERS });
    if (!res.ok)
      throw new Answer(
        `Lemon Squeezy answered ${String(res.status)}${res.status === 401 ? ' — check the API key' : ''}.`,
      );
    /** @type {any} */
    const body = await res.json();
    const data = Array.isArray(body?.data) ? body.data : [];
    out.push(...data);
    const last = Number(body?.meta?.page?.lastPage) || page;
    if (page >= last || data.length === 0) return { out, more: false };
  }
  return { out, more: true };
}

function monthly(s) {
  const item = s?.first_subscription_item;
  const price = prices.get(String(item?.price_id));
  if (!price) return 0;
  const per = MONTHLY[price.renewal_interval_unit];
  const unit = Number(price.unit_price ?? price.unit_price_decimal);
  if (per === undefined || !Number.isFinite(unit)) return 0;
  const qty = Number(item.quantity) || 1;
  const units =
    price.scheme === 'package' ? Math.ceil(qty / (Number(price.package_size) || 1)) : qty;
  return (unit * units * per) / (Number(price.renewal_interval_quantity) || 1);
}

/** From when to when (ms) a subscription paid; trials and expired ones are cut out. */
function span(s) {
  const created = Date.parse(s.created_at);
  const trial = Date.parse(s.trial_ends_at);
  const from = s.status === 'on_trial' && Number.isFinite(trial) ? trial : created;
  let to = Infinity;
  const ends = Date.parse(s.ends_at);
  if ((s.status === 'expired' || s.status === 'cancelled') && Number.isFinite(ends)) to = ends;
  if (s.status === 'paused' || s.status === 'unpaid') to = Math.min(to, Date.now());
  return { from, to };
}

async function load() {
  const store = String(dash.props.storeId ?? '').trim();
  try {
    if (Date.now() - readAt > 6 * 3_600_000) {
      const [p, st] = await Promise.all([pages('prices', {}, 3), pages('stores', {}, 1)]);
      prices = new Map(p.out.map((x) => [String(x.id), x.attributes ?? {}]));
      currencies = new Map(
        st.out.map((x) => [String(x.id), String(x.attributes?.currency ?? 'USD')]),
      );
      readAt = Date.now();
    }
    const query = /^\d+$/u.test(store) ? { 'filter[store_id]': store } : {};
    const { out, more } = await pages('subscriptions', query, MAX_PAGES);
    subs = out
      .map((x) => x?.attributes)
      .filter(
        (a) => a && typeof a.status === 'string' && Number.isFinite(Date.parse(a.created_at)),
      );
    truncated = more;
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Lemon Squeezy (${String(err?.code ?? 'error')}).`;
  }
}

function row(main, amount, meta, fill = -1) {
  const li = document.createElement('li');
  for (const [c, text] of [
    ['main', main],
    ['amount', amount],
    ['meta', meta],
  ]) {
    const s = document.createElement('span');
    s.className = c;
    s.textContent = text;
    s.dataset.dashPrivate = '';
    li.append(s);
  }
  if (fill >= 0) {
    const bar = document.createElement('span');
    bar.className = 'fill';
    bar.style.width = `${String(Math.max(2, Math.round(fill * 100)))}%`;
    li.append(bar);
  }
  return li;
}

const dateText = (t) =>
  new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

function render() {
  const now = Date.now();
  const curOf = (s) => currencies.get(String(s.store_id)) ?? 'USD';
  const counts = new Map();
  for (const s of subs) counts.set(curOf(s), (counts.get(curOf(s)) ?? 0) + 1);
  const cur = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'USD';
  const mine = subs.filter((s) => curOf(s) === cur);
  const spans = new Map(mine.map((s) => [s, span(s)]));
  const live = (s, t) => {
    const p = spans.get(s);
    return p.from <= t && t < p.to;
  };
  const mrrAt = (t) => mine.reduce((sum, s) => (live(s, t) ? sum + monthly(s) : sum), 0);
  const paying = mine.filter(
    (s) => s.status === 'active' || s.status === 'past_due' || s.status === 'cancelled',
  );
  const mrr = paying.reduce((sum, s) => sum + monthly(s), 0);
  const change = mrr - mrrAt(now - 30 * DAY);
  const churned = mine.filter((s) => {
    const p = spans.get(s);
    return p.to > now - 30 * DAY && p.to <= now && p.to > p.from;
  });
  const before = mine.filter((s) => live(s, now - 30 * DAY)).length;
  const leaving = mine.filter((s) => s.status === 'cancelled');

  $('mode').textContent = subs.length && subs.every((s) => s.test_mode === true) ? 'Test mode' : '';
  $('mrr').textContent = money(mrr, cur);
  $('mrr-change').textContent =
    `${change >= 0 ? '+' : '−'}${money(Math.abs(change), cur)} vs 30 days ago`;
  const active = mine.filter((s) => s.status === 'active').length;
  $('active').textContent = String(active);
  $('arpu').textContent = paying.length ? `${money(mrr / paying.length, cur)} each` : '';
  $('churned').textContent = String(churned.length);
  $('churn-rate').textContent = before
    ? `${((churned.length / before) * 100).toFixed(1)}% of ${String(before)}`
    : '';
  $('leaving').textContent = String(leaving.length);
  $('leaving-mrr').textContent = leaving.length
    ? `${money(
        leaving.reduce((s, x) => s + monthly(x), 0),
        cur,
      )} MRR at risk`
    : '';

  for (const name of TABS) $(`tab-${name}`).setAttribute('aria-selected', String(name === tab));
  $('view-trend').hidden = tab !== 'trend';
  $('list').hidden = tab === 'trend';
  $('list').setAttribute('aria-labelledby', `tab-${tab}`);
  if (tab === 'trend') drawTrend(mine, spans, mrrAt, cur);
  else $('list').replaceChildren(...rowsFor(tab, mine, paying, cur, now));

  const extra = ['MRR at current prices, before tax and discounts'];
  if (truncated) extra.push(`newest ${String(subs.length)} read`);
  if (mine.length < subs.length) extra.push(`${cur} stores only`);
  note.textContent = `${extra.join(' · ')} · Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

function rowsFor(which, mine, paying, cur, now) {
  /** @type {HTMLLIElement[]} */
  let rows;
  if (which === 'variants') {
    const groups = new Map();
    for (const s of paying) {
      const key = String(s.variant_id ?? s.variant_name);
      const g = groups.get(key) ?? {
        name: `${String(s.product_name ?? 'Product')} · ${String(s.variant_name ?? 'Default')}`,
        mrr: 0,
        n: 0,
      };
      g.mrr += monthly(s);
      g.n += 1;
      groups.set(key, g);
    }
    const sorted = [...groups.values()].sort((a, b) => b.mrr - a.mrr);
    const top = Math.max(sorted[0]?.mrr ?? 0, 1);
    rows = sorted.map((g) => row(g.name, money(g.mrr, cur), `${String(g.n)} paying`, g.mrr / top));
  } else if (which === 'statuses') {
    const total = Math.max(mine.length, 1);
    rows = Object.entries(STATUS)
      .map(([status, label]) => {
        const list = mine.filter((s) => s.status === status);
        return { label, list };
      })
      .filter((x) => x.list.length > 0)
      .map((x) =>
        row(
          x.label,
          String(x.list.length),
          `${money(
            x.list.reduce((s, y) => s + monthly(y), 0),
            cur,
          )} a month at current prices`,
          x.list.length / total,
        ),
      );
  } else {
    const gone = mine
      .filter((s) => s.status === 'cancelled' || s.status === 'expired')
      .map((s) => ({ s, t: Date.parse(s.ends_at ?? s.updated_at) }))
      .filter((x) => Number.isFinite(x.t) && x.t > now - 90 * DAY)
      .sort((a, b) => b.t - a.t)
      .slice(0, 50);
    rows = gone.map(({ s, t }) =>
      row(
        String(s.user_email || s.user_name || 'Customer'),
        `−${money(monthly(s), cur)}/mo`,
        `${String(s.product_name ?? 'Product')} · ${s.status === 'expired' ? 'ended' : 'ends'} ${dateText(t)}`,
      ),
    );
  }
  if (rows.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent =
      which === 'churn' ? 'No cancellations in the last 90 days.' : 'No paying subscriptions yet.';
    rows = [li];
  }
  return rows;
}

function el(name, attrs) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function drawTrend(mine, spans, mrrAt, cur) {
  const count = String(dash.props.months) === '6 months' ? 6 : 12;
  const today = new Date();
  const months = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const start = new Date(today.getFullYear(), today.getMonth() - i, 1).getTime();
    const end = Math.min(
      new Date(today.getFullYear(), today.getMonth() - i + 1, 1).getTime(),
      Date.now(),
    );
    let added = 0;
    let lost = 0;
    for (const s of mine) {
      const p = spans.get(s);
      if (p.from >= start && p.from < end) added += 1;
      if (p.to >= start && p.to < end && p.to > p.from) lost += 1;
    }
    months.push({
      label: new Date(start).toLocaleDateString(undefined, { month: 'short' }),
      mrr: mrrAt(end - 1),
      added,
      lost,
    });
  }
  const top = Math.max(...months.map((m) => m.mrr), 1);
  const x = (i) => 10 + (i * 580) / (count - 1);
  const y = (v) => 94 - (v / top) * 86;
  const points = months.map((m, i) => `${x(i).toFixed(1)},${y(m.mrr).toFixed(1)}`);
  const last = months[months.length - 1];
  $('line').replaceChildren(
    el('path', {
      class: 'area',
      d: `M${x(0).toFixed(1)},100 L${points.join(' L')} L${x(count - 1).toFixed(1)},100 Z`,
    }),
    el('polyline', { class: 'stroke', points: points.join(' ') }),
    el('circle', { class: 'dot', cx: x(count - 1), cy: y(last.mrr), r: 4 }),
  );
  $('line').setAttribute(
    'aria-label',
    `MRR at each month's end, from ${money(months[0].mrr, cur)} in ${months[0].label} to ${money(last.mrr, cur)} now`,
  );
  const peak = Math.max(...months.map((m) => Math.max(m.added, m.lost)), 1);
  const w = 600 / count;
  const bars = [el('line', { x1: 0, x2: 600, y1: 30, y2: 30 })];
  months.forEach((m, i) => {
    const up = (m.added / peak) * 28;
    const down = (m.lost / peak) * 28;
    const add = el('rect', {
      class: 'new',
      x: i * w + w * 0.2,
      width: w * 0.6,
      y: 30 - up,
      height: up,
    });
    const tip = el('title', {});
    tip.textContent = `${m.label}: ${String(m.added)} new, ${String(m.lost)} churned, MRR ${money(m.mrr, cur)}`;
    add.append(tip);
    bars.push(
      add,
      el('rect', { class: 'gone', x: i * w + w * 0.2, width: w * 0.6, y: 30, height: down }),
    );
  });
  $('moves').replaceChildren(...bars);
  const added = months.reduce((s, m) => s + m.added, 0);
  const lost = months.reduce((s, m) => s + m.lost, 0);
  $('moves').setAttribute(
    'aria-label',
    `New and churned subscriptions per month: ${String(added)} new and ${String(lost)} churned in ${String(count)} months`,
  );
  $('first-month').textContent = months[0].label;
  $('legend').textContent = `▲ ${String(added)} new · ▼ ${String(lost)} churned`;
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
