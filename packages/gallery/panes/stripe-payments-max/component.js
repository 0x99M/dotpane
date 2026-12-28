// Stripe MRR from active subscriptions, new and cancelled subscriptions this month, failed
// payments with reasons and a 12-month revenue chart. Past months are kept in dash.storage and
// re-added once a day, so a refresh every 30 minutes reads only this month's data.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.stripe.com/v1/';
const HEADERS = { authorization: 'Bearer {{secrets.STRIPE_KEY}}' };
const DAY = 86_400_000;
const MONTHLY = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 };

class Answer extends Error {}

function money(amount, currency, compact = false) {
  try {
    const format = new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
    });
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
    return `${String(Math.round(amount))} ${currency.toUpperCase()}`;
  }
}

/** Reads every page of a Stripe list, up to `maxPages` pages of 100. */
async function list(path, params, maxPages) {
  const items = [];
  let after = '';
  for (let page = 0; page < maxPages; page += 1) {
    const query = new URLSearchParams(params);
    query.set('limit', '100');
    if (after) query.set('starting_after', after);
    const res = await dash.fetch(`${API}${path}?${query}`, {
      headers: HEADERS,
    });
    if (!res.ok)
      throw new Answer(
        `Stripe answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the key and its read access' : ''}.`,
      );
    const body = /** @type {any} */ (await res.json());
    const data = Array.isArray(body?.data) ? body.data : [];
    items.push(...data);
    if (!body.has_more || data.length === 0) return { items, partial: false };
    after = String(data[data.length - 1].id);
  }
  return { items, partial: true };
}

const monthKey = (d) => `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const net = (c) =>
  c.status === 'succeeded'
    ? (Number(c.amount_captured ?? c.amount) || 0) - (Number(c.amount_refunded) || 0)
    : 0;

function monthlyOf(sub) {
  let sum = 0;
  for (const item of sub?.items?.data ?? []) {
    const price = item.price ?? item.plan;
    const recurring = price?.recurring ?? (price?.interval ? price : null);
    if (!recurring) continue;
    const unit = Number(price.unit_amount ?? price.amount ?? price.unit_amount_decimal) || 0;
    const factor = (MONTHLY[recurring.interval] ?? 0) / (Number(recurring.interval_count) || 1);
    sum += unit * (Number(item.quantity) || 1) * factor;
  }
  return sum;
}

/** Revenue of the 11 months before this one, per currency, from storage or Stripe. */
async function history(monthStart) {
  const stored = /** @type {any} */ (await dash.storage.get('history'));
  const key = monthKey(monthStart);
  if (stored && stored.month === key && Date.now() - stored.at < DAY) return stored;
  const start = new Date(monthStart.getFullYear(), monthStart.getMonth() - 11, 1);
  const { items, partial } = await list(
    'charges',
    {
      'created[gte]': String(Math.floor(start.getTime() / 1000)),
      'created[lt]': String(Math.floor(monthStart.getTime() / 1000)),
    },
    30,
  );
  const totals = {};
  for (const c of items) {
    const d = new Date(Number(c.created) * 1000);
    const i = (d.getFullYear() - start.getFullYear()) * 12 + d.getMonth() - start.getMonth();
    if (i < 0 || i > 10) continue;
    totals[c.currency] ??= new Array(11).fill(0);
    totals[c.currency][i] += net(c);
  }
  const fresh = { month: key, at: Date.now(), partial, totals };
  await dash.storage.set('history', fresh);
  return fresh;
}

async function load() {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const since = String(Math.floor(monthStart.getTime() / 1000));
  try {
    const subs = await list('subscriptions', { status: 'active' }, 10);
    const events = await list(
      'events',
      [
        ['types[]', 'customer.subscription.created'],
        ['types[]', 'customer.subscription.deleted'],
        ['created[gte]', since],
      ],
      5,
    );
    const charges = await list('charges', { 'created[gte]': since }, 10);
    const past = await history(monthStart);
    render(now, subs, events, charges, past);
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Stripe (${String(err?.code ?? 'error')}).`;
  }
}

function render(now, subs, events, charges, past) {
  // The currency with the most activity leads; others are mentioned in the note.
  const weight = new Map();
  const bump = (cur, n) => cur && weight.set(cur, (weight.get(cur) ?? 0) + n);
  for (const s of subs.items) bump(s.currency, 1);
  for (const c of charges.items) bump(c.currency, 1);
  for (const [cur, arr] of Object.entries(past.totals ?? {})) bump(cur, arr.filter(Boolean).length);
  const currency = [...weight].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'usd';

  const mrr = subs.items
    .filter((s) => s.currency === currency)
    .reduce((sum, s) => sum + monthlyOf(s), 0);
  $('mrr').textContent = money(mrr, currency);
  $('active').textContent = `${String(subs.items.length)}${subs.partial ? '+' : ''}`;
  const created = events.items.filter((e) => e.type === 'customer.subscription.created').length;
  const deleted = events.items.filter((e) => e.type === 'customer.subscription.deleted');
  $('new').textContent = String(created);
  const lostMrr = deleted.reduce(
    (sum, e) => sum + (e.data?.object?.currency === currency ? monthlyOf(e.data.object) : 0),
    0,
  );
  $('lost').textContent = deleted.length
    ? `${String(deleted.length)} · −${money(lostMrr, currency, true)}`
    : '0';
  $('mode').textContent = [...subs.items, ...charges.items].some((x) => x.livemode === false)
    ? 'Test mode'
    : '';

  // 12 bars: 11 stored months and this one.
  const values = [...(past.totals?.[currency] ?? new Array(11).fill(0)), 0];
  for (const c of charges.items) if (c.currency === currency) values[11] += net(c);
  drawChart(now, values, currency);
  $('chart-title').textContent = `Revenue, last 12 months${past.partial ? ' (partial)' : ''}`;

  const failed = charges.items.filter((c) => c.status === 'failed');
  $('failed-title').textContent = `Failed payments this month · ${String(failed.length)}`;
  if (failed.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No failed payments this month.';
    $('failed').replaceChildren(li);
  } else
    $('failed').replaceChildren(
      ...failed.slice(0, 20).map((c) => {
        const li = document.createElement('li');
        const who = document.createElement('span');
        who.dataset.dashPrivate = '';
        who.className = 'main';
        who.textContent =
          c.billing_details?.name || c.billing_details?.email || c.receipt_email || 'Customer';
        const amount = document.createElement('span');
        amount.dataset.dashPrivate = '';
        amount.className = 'amount';
        amount.textContent = money(Number(c.amount) || 0, String(c.currency ?? currency));
        const why = document.createElement('span');
        why.dataset.dashPrivate = '';
        why.className = 'meta';
        const when = new Date(Number(c.created) * 1000).toLocaleDateString(undefined, {
          day: 'numeric',
          month: 'short',
        });
        why.textContent = `${when} · ${String(c.outcome?.seller_message || c.failure_message || c.failure_code || 'No reason given')}`;
        li.append(who, amount, why);
        return li;
      }),
    );
  const others = weight.size > 1 ? ` · ${String(weight.size - 1)} more currencies not shown` : '';
  note.textContent = `MRR before discounts${others} · Updated ${now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

function drawChart(now, values, currency) {
  const svg = $('chart');
  const NS = 'http://www.w3.org/2000/svg';
  const top = Math.max(...values, 1);
  const width = 360 / 12;
  const labels = [];
  const nodes = values.flatMap((v, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - 11 + i, 1);
    const name = d.toLocaleDateString(undefined, { month: 'short' });
    labels.push(`${name} ${money(v, currency)}`);
    const h = Math.max((v / top) * 96, v > 0 ? 2 : 1);
    const rect = document.createElementNS(NS, 'rect');
    rect.setAttribute('x', String(i * width + 4));
    rect.setAttribute('y', String(102 - h));
    rect.setAttribute('width', String(width - 8));
    rect.setAttribute('height', String(h));
    if (i === 11) rect.setAttribute('class', 'hi');
    const text = document.createElementNS(NS, 'text');
    text.setAttribute('x', String(i * width + width / 2));
    text.setAttribute('y', '116');
    text.setAttribute('text-anchor', 'middle');
    text.textContent = name.slice(0, 1);
    return [rect, text];
  });
  svg.replaceChildren(...nodes);
  svg.setAttribute('aria-label', `Revenue by month: ${labels.join(', ')}`);
}

dash.refresh(1800, load);
