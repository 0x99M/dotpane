// Every 15 minutes, reads Lemon Squeezy subscriptions and turns the active and past-due ones into
// monthly recurring revenue with their prices, counts them by status and lists the next renewals.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.lemonsqueezy.com/v1/';
const HEADERS = {
  accept: 'application/vnd.api+json',
  authorization: 'Bearer {{secrets.LEMON_SQUEEZY_KEY}}',
};
const MAX_PAGES = 5;
const MONTHLY = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 };
// Cancelled subscriptions still pay until they end, so they count until then.
const PAYING = new Set(['active', 'past_due', 'cancelled']);
const STATUSES = [
  ['active', 'active', 'good'],
  ['on_trial', 'on trial', ''],
  ['past_due', 'past due', 'bad'],
  ['unpaid', 'unpaid', 'bad'],
  ['paused', 'paused', ''],
  ['cancelled', 'cancelling', ''],
];

let prices = new Map();
let currencies = new Map();
let readAt = 0;

class Answer extends Error {}

function money(cents, currency) {
  try {
    const format = new Intl.NumberFormat(undefined, { style: 'currency', currency });
    const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
    return format.format(cents / 10 ** digits);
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

/** Monthly amount in cents of one subscription, from its price and quantity. */
function monthly(attrs) {
  const item = attrs?.first_subscription_item;
  const price = prices.get(String(item?.price_id));
  if (!price) return null;
  const per = MONTHLY[price.renewal_interval_unit];
  const unit = Number(price.unit_price ?? price.unit_price_decimal);
  if (per === undefined || !Number.isFinite(unit)) return null;
  const qty = Number(item.quantity) || 1;
  const units =
    price.scheme === 'package' ? Math.ceil(qty / (Number(price.package_size) || 1)) : qty;
  return (unit * units * per) / (Number(price.renewal_interval_quantity) || 1);
}

async function load() {
  const store = String(dash.props.storeId ?? '').trim();
  try {
    if (Date.now() - readAt > 6 * 3_600_000) {
      const [p, s] = await Promise.all([pages('prices', {}, 3), pages('stores', {}, 1)]);
      prices = new Map(p.out.map((x) => [String(x.id), x.attributes ?? {}]));
      currencies = new Map(
        s.out.map((x) => [String(x.id), String(x.attributes?.currency ?? 'USD')]),
      );
      readAt = Date.now();
    }
    const query = /^\d+$/u.test(store) ? { 'filter[store_id]': store } : {};
    const { out, more } = await pages('subscriptions', query, MAX_PAGES);
    render(
      out.map((s) => s?.attributes).filter((a) => a && typeof a.status === 'string'),
      more,
    );
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Lemon Squeezy (${String(err?.code ?? 'error')}).`;
  }
}

function when(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const days = Math.ceil((t - Date.now()) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'tomorrow';
  return days < 14
    ? `in ${String(days)} days`
    : new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function render(subs, truncated) {
  const live = subs.filter((s) => s.status !== 'expired');
  const paying = live.filter((s) => PAYING.has(s.status));
  const byCur = new Map();
  for (const s of paying) {
    const c = currencies.get(String(s.store_id)) ?? 'USD';
    byCur.set(c, (byCur.get(c) ?? 0) + 1);
  }
  const cur =
    [...byCur.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ??
    [...currencies.values()][0] ??
    'USD';
  let mrr = 0;
  let unpriced = 0;
  for (const s of paying) {
    if ((currencies.get(String(s.store_id)) ?? 'USD') !== cur) continue;
    const m = monthly(s);
    if (m === null) unpriced += 1;
    else mrr += m;
  }
  $('mode').textContent = subs.length && subs.every((s) => s.test_mode === true) ? 'Test mode' : '';
  $('mrr').textContent = money(mrr, cur);
  $('arr').textContent = `MRR · ${money(mrr * 12, cur)} ARR`;
  $('chips').replaceChildren(
    ...STATUSES.map(([status, label, cls]) => {
      const n = live.filter((s) => s.status === status).length;
      if (n === 0 && status !== 'active') return null;
      const li = document.createElement('li');
      if (cls && n > 0) li.className = cls;
      const b = document.createElement('b');
      b.textContent = String(n);
      li.append(b, ` ${label}`);
      return li;
    }).filter((x) => x !== null),
  );

  const next = live
    .filter((s) => (s.status === 'active' || s.status === 'on_trial') && !s.cancelled)
    .map((s) => ({ s, t: Date.parse(s.status === 'on_trial' ? s.trial_ends_at : s.renews_at) }))
    .filter((x) => Number.isFinite(x.t))
    .sort((a, b) => a.t - b.t)
    .slice(0, 5);
  $('list').replaceChildren(
    ...next.map(({ s }) => {
      const li = document.createElement('li');
      const who = document.createElement('span');
      who.className = 'who';
      who.dataset.dashPrivate = '';
      who.textContent = String(s.user_name || s.user_email || 'Customer');
      const at = document.createElement('span');
      at.className = 'when';
      at.textContent =
        s.status === 'on_trial' ? `trial ends ${when(s.trial_ends_at)}` : when(s.renews_at);
      const what = document.createElement('span');
      what.className = 'what';
      what.dataset.dashPrivate = '';
      const m = monthly(s);
      what.textContent = `${String(s.product_name ?? 'Product')} · ${String(s.variant_name ?? '')}${m === null ? '' : ` · ${money(m, currencies.get(String(s.store_id)) ?? cur)}/mo`}`;
      li.append(who, at, what);
      return li;
    }),
  );
  if (next.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No renewals coming up.';
    $('list').append(li);
  }
  const extra = [];
  if (unpriced) extra.push(`${String(unpriced)} without a fixed price left out`);
  if (truncated) extra.push(`newest ${String(subs.length)} read`);
  extra.push(
    `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`,
  );
  note.textContent = extra.join(' · ');
}

dash.refresh(900, load);
dash.onProps(load);
