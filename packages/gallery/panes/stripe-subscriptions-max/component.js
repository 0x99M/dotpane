// Every hour, reads all Stripe subscriptions (with customers) and the product names, rebuilds
// MRR at each month's end from when each one started paying and ended, and lists plans, trials
// ending soon and subscriptions at risk.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.stripe.com/v1/';
const HEADERS = { authorization: 'Bearer {{secrets.STRIPE_KEY}}' };
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86400;
const MAX_PAGES = 10;
const MONTHLY = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 };
const TABS = ['trend', 'plans', 'trials', 'risk'];
const NEVER_PAID = new Set(['incomplete', 'incomplete_expired']);

let subs = [];
let products = new Map();
let productsAt = 0;
let truncated = false;
let tab = 'trend';

class Answer extends Error {}

function money(amount, currency, compact = false) {
  try {
    const format = new Intl.NumberFormat(undefined, { style: 'currency', currency });
    const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
    const value = amount / 10 ** digits;
    if (!compact) return format.format(value);
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(value);
  } catch {
    return `${String(Math.round(amount))} ${String(currency).toUpperCase()}`;
  }
}

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS });
  if (!res.ok)
    throw new Answer(
      `Stripe answered ${String(res.status)}${res.status === 401 ? ' — check the key' : res.status === 403 ? ' — the key needs Subscriptions, Customers and Products read access' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

/** Monthly amount in the smallest currency unit, before discounts. */
function monthly(sub) {
  let sum = 0;
  for (const item of Array.isArray(sub?.items?.data) ? sub.items.data : []) {
    const price = item?.price ?? item?.plan;
    const recurring = price?.recurring ?? price;
    const unit = Number(price?.unit_amount ?? price?.unit_amount_decimal ?? price?.amount);
    const per = MONTHLY[recurring?.interval];
    if (!Number.isFinite(unit) || per === undefined) continue;
    sum += (unit * (Number(item.quantity) || 1) * per) / (Number(recurring.interval_count) || 1);
  }
  return sum;
}

/** When the subscription started paying (after a trial) and when it stopped, in Unix seconds. */
function span(sub) {
  const start = Number(sub.start_date ?? sub.created);
  const trialEnd = Number(sub.trial_end);
  const from = Number.isFinite(trialEnd) && trialEnd > start ? trialEnd : start;
  let to = sub.ended_at == null ? Infinity : Number(sub.ended_at);
  if (!Number.isFinite(to)) to = Infinity;
  if (sub.status === 'paused') to = Math.min(to, Date.now() / 1000);
  return { from, to };
}

function customerText(sub) {
  const c = sub.customer;
  if (c && typeof c === 'object' && !c.deleted)
    return String(c.email || c.name || c.id || 'Customer');
  return typeof c === 'string' ? c : 'Customer';
}

function planOf(sub) {
  const price = sub?.items?.data?.[0]?.price;
  const product = typeof price?.product === 'string' ? price.product : price?.product?.id;
  return {
    id: String(product ?? price?.id ?? 'other'),
    name: String(products.get(product) || price?.nickname || 'Other plan'),
  };
}

async function load() {
  try {
    if (Date.now() - productsAt > 6 * 3_600_000) {
      const body = await get('products?limit=100');
      products = new Map(
        (Array.isArray(body?.data) ? body.data : []).map((p) => [String(p.id), String(p.name)]),
      );
      productsAt = Date.now();
    }
    const all = [];
    let after = '';
    let more = true;
    for (let page = 0; more && page < MAX_PAGES; page += 1) {
      const body = await get(
        `subscriptions?status=all&limit=100&expand%5B%5D=data.customer${after ? `&starting_after=${encodeURIComponent(after)}` : ''}`,
      );
      const data = Array.isArray(body?.data) ? body.data : [];
      all.push(...data);
      more = body?.has_more === true && data.length > 0;
      after = String(data[data.length - 1]?.id ?? '');
    }
    subs = all.filter((s) => s && Number.isFinite(s.created) && !NEVER_PAID.has(s.status));
    truncated = more;
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Stripe (${String(err?.code ?? 'error')}).`;
  }
}

function row(main, amount, meta, cls = '') {
  const li = document.createElement('li');
  if (cls) li.className = cls;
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
  return li;
}

function inDays(unix) {
  const d = Math.ceil((unix - Date.now() / 1000) / DAY);
  if (!Number.isFinite(d)) return '';
  if (d <= 0) return 'today';
  return d === 1 ? 'tomorrow' : `in ${String(d)} days`;
}

function dateText(unix) {
  return new Date(unix * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function render() {
  const now = Date.now() / 1000;
  const counts = new Map();
  for (const s of subs) {
    if (s.status === 'active' || s.status === 'past_due')
      counts.set(s.currency, (counts.get(s.currency) ?? 0) + 1);
  }
  const cur = String([...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'usd');
  const mine = subs.filter((s) => String(s.currency) === cur);
  const spans = new Map(mine.map((s) => [s, span(s)]));
  const mrrAt = (t) =>
    mine.reduce((sum, s) => {
      const p = spans.get(s);
      return p.from <= t && t < p.to ? sum + monthly(s) : sum;
    }, 0);
  const paying = mine.filter((s) => s.status === 'active' || s.status === 'past_due');
  const mrr = paying.reduce((sum, s) => sum + monthly(s), 0);
  const before = mrrAt(now - 30 * DAY);
  const started = mine.filter((s) => {
    const p = spans.get(s);
    return p.from > now - 30 * DAY && p.from <= now;
  });
  const churned = mine.filter((s) => {
    const p = spans.get(s);
    return p.to > now - 30 * DAY && p.to <= now && p.to > p.from;
  });
  const activeBefore = mine.filter((s) => {
    const p = spans.get(s);
    return p.from <= now - 30 * DAY && p.to > now - 30 * DAY;
  }).length;

  $('mode').textContent = subs.some((s) => s.livemode === false) ? 'Test mode' : '';
  $('mrr').textContent = money(mrr, cur);
  const change = mrr - before;
  $('mrr-change').textContent =
    `${change >= 0 ? '+' : '−'}${money(Math.abs(change), cur)} vs 30 days ago`;
  $('active').textContent = String(subs.filter((s) => s.status === 'active').length);
  $('arpu').textContent = paying.length ? `${money(mrr / paying.length, cur)} each` : '';
  $('new').textContent = String(started.length);
  $('churned').textContent = String(churned.length);
  $('churn-rate').textContent = activeBefore
    ? `${((churned.length / activeBefore) * 100).toFixed(1)}% of ${String(activeBefore)}`
    : '';

  for (const name of TABS) $(`tab-${name}`).setAttribute('aria-selected', String(name === tab));
  $('view-trend').hidden = tab !== 'trend';
  $('list').hidden = tab === 'trend';
  $('list').setAttribute('aria-labelledby', `tab-${tab}`);
  if (tab === 'trend') drawTrend(mine, spans, mrrAt, cur);
  else $('list').replaceChildren(...listRows(tab, paying, cur, now));

  const extra = [`MRR at today's prices, before discounts`];
  if (truncated) extra.push(`newest ${String(subs.length)} read`);
  if (mine.length < subs.length) extra.push(`${cur.toUpperCase()} only`);
  note.textContent = `${extra.join(' · ')} · Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

function listRows(which, paying, cur, now) {
  /** @type {HTMLLIElement[]} */
  let rows;
  if (which === 'plans') {
    const plans = new Map();
    for (const s of paying) {
      const p = planOf(s);
      const entry = plans.get(p.id) ?? { name: p.name, mrr: 0, n: 0 };
      entry.mrr += monthly(s);
      entry.n += 1;
      plans.set(p.id, entry);
    }
    const sorted = [...plans.values()].sort((a, b) => b.mrr - a.mrr);
    const top = Math.max(sorted[0]?.mrr ?? 0, 1);
    rows = sorted.map((p) => {
      const li = row(
        p.name,
        money(p.mrr, cur),
        `${String(p.n)} ${p.n === 1 ? 'subscription' : 'subscriptions'}`,
      );
      const fill = document.createElement('span');
      fill.className = 'fill';
      fill.style.width = `${String(Math.max(2, Math.round((p.mrr / top) * 100)))}%`;
      li.append(fill);
      return li;
    });
  } else if (which === 'trials') {
    rows = subs
      .filter((s) => s.status === 'trialing' && Number.isFinite(s.trial_end))
      .sort((a, b) => a.trial_end - b.trial_end)
      .slice(0, 50)
      .map((s) =>
        row(
          customerText(s),
          `${money(monthly(s), String(s.currency))}/mo`,
          `${planOf(s).name} · trial ends ${inDays(s.trial_end)}${s.cancel_at_period_end ? ' · set to cancel' : ''}`,
          s.trial_end - now < 3 * DAY ? 'soon' : '',
        ),
      );
  } else {
    const due = subs.filter((s) => s.status === 'past_due' || s.status === 'unpaid');
    const leaving = subs.filter(
      (s) => (s.status === 'active' || s.status === 'trialing') && s.cancel_at_period_end,
    );
    rows = [
      ...due.map((s) =>
        row(
          customerText(s),
          `${money(monthly(s), String(s.currency))}/mo`,
          `${planOf(s).name} · ${String(s.status).replace('_', ' ')}`,
          'bad',
        ),
      ),
      ...leaving.map((s) => {
        const end = Number(
          s.cancel_at ?? s.current_period_end ?? s.items?.data?.[0]?.current_period_end,
        );
        return row(
          customerText(s),
          `${money(monthly(s), String(s.currency))}/mo`,
          `${planOf(s).name} · cancels${Number.isFinite(end) ? ` ${dateText(end)}` : ' at period end'}`,
        );
      }),
    ];
  }
  if (rows.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent =
      which === 'plans'
        ? 'No paying subscriptions yet.'
        : which === 'trials'
          ? 'No trials running.'
          : 'Nothing at risk: no past-due payments or pending cancellations.';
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
    const start = new Date(today.getFullYear(), today.getMonth() - i, 1);
    const end = new Date(today.getFullYear(), today.getMonth() - i + 1, 1);
    const s = start.getTime() / 1000;
    const e = Math.min(end.getTime() / 1000, Date.now() / 1000);
    let added = 0;
    let lost = 0;
    for (const sub of mine) {
      const p = spans.get(sub);
      if (p.from >= s && p.from < e) added += 1;
      if (p.to >= s && p.to < e && p.to > p.from) lost += 1;
    }
    months.push({
      label: start.toLocaleDateString(undefined, { month: 'short' }),
      mrr: mrrAt(e - 1),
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

dash.refresh(3600, load);
dash.onProps(render);
