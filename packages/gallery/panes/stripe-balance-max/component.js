// Every 10 minutes, three Stripe calls: the balance, the balance transactions since the last
// one seen (added up per day in dash.storage, so 30 days cost one call each time) and the
// latest payouts. Draws net money in per day and shows where the fees went.
const API = 'https://api.stripe.com/v1';
const HEADERS = { authorization: 'Bearer {{secrets.STRIPE_KEY}}' };
const DAY = 86400;
const KEEP_DAYS = 31;
const SVG = 'http://www.w3.org/2000/svg';
const FEES = {
  stripe_fee: 'Stripe fees',
  tax: 'Tax on fees',
  application_fee: 'Application fees',
  payment_method_passthrough_fee: 'Pass-through fees',
  withheld_tax: 'Withheld tax',
};
const $ = (id) => document.getElementById(id);

/**
 * newest: id of the newest transaction added; from: unix time the days are complete from;
 * days[currency][YYYY-MM-DD] = { n: net, g: gross, c: count, t: { feeType: amount } }
 * @type {{ newest: string, from: number, days: Record<string, Record<string, any>> } | null}
 */
let ledger = null;
let balance = null;
let payouts = [];

function money(amount, currency, compact = false) {
  try {
    const format = new Intl.NumberFormat(undefined, { style: 'currency', currency });
    const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
    const value = amount / 10 ** digits;
    return compact
      ? new Intl.NumberFormat(undefined, {
          style: 'currency',
          currency,
          notation: 'compact',
          maximumFractionDigits: 1,
        }).format(value)
      : format.format(value);
  } catch {
    return `${String(amount)} ${currency.toUpperCase()}`;
  }
}

function dayKey(unix) {
  const d = new Date(unix * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** @param {number} unix @param {Intl.DateTimeFormatOptions} [opts] */
function dateText(unix, opts = { day: 'numeric', month: 'short' }) {
  return new Intl.DateTimeFormat(undefined, opts).format(unix * 1000);
}

function add(list) {
  for (const t of list) {
    if (!t || typeof t.currency !== 'string' || !Number.isFinite(t.created)) continue;
    const days = (ledger.days[t.currency] ??= {});
    const d = (days[dayKey(t.created)] ??= { n: 0, g: 0, c: 0, t: {} });
    // Payouts move money out of the balance, not in: leave them out of the daily net.
    if (!String(t.type).startsWith('payout')) {
      d.n += Number(t.net) || 0;
      d.g += Number(t.amount) || 0;
      d.c += 1;
    }
    for (const f of Array.isArray(t.fee_details) ? t.fee_details : [])
      if (f && typeof f.type === 'string')
        d.t[f.type] = (d.t[f.type] ?? 0) + (Number(f.amount) || 0);
  }
}

function prune() {
  const oldest = dayKey(Date.now() / 1000 - KEEP_DAYS * DAY);
  for (const [cur, days] of Object.entries(ledger.days))
    ledger.days[cur] = Object.fromEntries(Object.entries(days).filter(([k]) => k >= oldest));
}

async function syncLedger() {
  const fresh = ledger === null || !ledger.newest;
  const since = Math.floor(Date.now() / 1000) - KEEP_DAYS * DAY;
  // Newer than the newest one we have; Stripe pages towards the present with ending_before.
  const query = fresh
    ? `limit=100&created%5Bgte%5D=${String(since)}`
    : `limit=100&ending_before=${encodeURIComponent(ledger.newest)}`;
  const res = await dash.fetch(`${API}/balance_transactions?${query}`, { headers: HEADERS });
  if (!res.ok) {
    if (!fresh && (res.status === 404 || res.status === 400)) {
      ledger = null; // the newest one is gone (another account or mode): start again
      return syncLedger();
    }
    return res.status;
  }
  /** @type {any} */
  const body = await res.json();
  const list = Array.isArray(body.data) ? body.data : [];
  if (fresh) {
    const oldest = list[list.length - 1];
    ledger = {
      newest: '',
      from: body.has_more === true && oldest ? oldest.created : since,
      days: {},
    };
  }
  add(list);
  if (list[0]?.id) ledger.newest = String(list[0].id);
  prune();
  try {
    await dash.storage.set('ledger', ledger);
  } catch (err) {
    dash.log('could not keep the daily totals:', err?.code ?? err);
  }
  return 0;
}

async function load() {
  try {
    const [b, p, sync] = await Promise.all([
      dash.fetch(`${API}/balance`, { headers: HEADERS }),
      dash.fetch(`${API}/payouts?limit=10`, { headers: HEADERS }),
      syncLedger(),
    ]);
    const failed = [b, p].find((r) => !r.ok)?.status ?? sync;
    if (failed) {
      $('note').textContent =
        `Stripe answered ${String(failed)}${failed === 401 ? ' — check the key' : failed === 403 ? ' — the key needs Balance and Payouts read access' : ''}.`;
    } else
      $('note').textContent =
        `Updated ${new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(Date.now())}`;
    if (b.ok) balance = await b.json();
    if (p.ok) {
      /** @type {any} */
      const body = await p.json();
      payouts = Array.isArray(body.data) ? body.data : [];
    }
    render();
  } catch (err) {
    $('note').textContent = `Couldn't reach Stripe (${String(err?.code ?? 'error')}).`;
  }
}

function mainCurrency() {
  const wanted = String(dash.props.currency ?? '')
    .trim()
    .toLowerCase();
  if (/^[a-z]{3}$/u.test(wanted)) return wanted;
  const sorted = [...(balance?.available ?? [])].sort((a, b) => b.amount - a.amount);
  if (sorted[0]?.currency) return String(sorted[0].currency);
  return Object.keys(ledger?.days ?? {})[0] ?? 'usd';
}

function li(name, value, extra) {
  const item = document.createElement('li');
  const a = document.createElement('span');
  a.textContent = name;
  const b = document.createElement('span');
  b.className = 'num';
  b.dataset.dashPrivate = '';
  b.textContent = value;
  item.append(a, b);
  if (extra) item.dataset.kind = extra;
  return item;
}

function render() {
  const cur = mainCurrency();
  $('mode').textContent = balance && balance.livemode === false ? 'Test mode' : '';
  const of = (list) =>
    (Array.isArray(list) ? list : []).find((x) => x.currency === cur)?.amount ?? 0;
  if (balance) {
    $('available').textContent = money(of(balance.available), cur);
    $('pending').textContent = `Available · ${money(of(balance.pending), cur)} pending`;
  }

  // Payouts: the soonest one still on its way, then the latest ones.
  const mine = payouts.filter((p) => p && p.currency === cur && Number.isFinite(p.arrival_date));
  const next = mine
    .filter((p) => p.status === 'pending' || p.status === 'in_transit')
    .sort((a, b) => a.arrival_date - b.arrival_date)[0];
  $('next-amount').textContent = next ? money(next.amount, cur) : 'None scheduled';
  $('next-when').textContent = next
    ? `${next.status === 'in_transit' ? 'In transit' : 'Pending'} · arrives ${dateText(next.arrival_date, { weekday: 'short', day: 'numeric', month: 'short' })}`
    : '';
  const recent = mine.filter((p) => p !== next).slice(0, 5);
  $('payouts').replaceChildren(
    ...recent.map((p) =>
      li(
        `${dateText(p.arrival_date)} · ${String(p.status).replaceAll('_', ' ')}`,
        money(p.amount, cur),
        p.status === 'failed' ? 'bad' : '',
      ),
    ),
  );
  if (recent.length === 0) $('payouts').append(li('No payouts yet', ''));

  // Net per day for the chosen number of days, oldest on the left.
  const count = String(dash.props.days) === '14 days' ? 14 : 30;
  const now = Date.now() / 1000;
  const days = ledger?.days[cur] ?? {};
  const fromKey = ledger ? dayKey(ledger.from) : dayKey(now);
  const series = [];
  for (let i = count - 1; i >= 0; i--) {
    const t = now - i * DAY;
    const k = dayKey(t);
    series.push({ t, k, d: days[k], known: k >= fromKey });
  }
  const net = series.reduce((s, x) => s + (x.d?.n ?? 0), 0);
  const gross = series.reduce((s, x) => s + (x.d?.g ?? 0), 0);
  const fees = {};
  for (const x of series)
    for (const [type, amount] of Object.entries(x.d?.t ?? {}))
      fees[type] = (fees[type] ?? 0) + amount;
  const feeTotal = Object.values(fees).reduce((a, b) => a + b, 0);
  $('chart-title').textContent = `Net per day · ${String(count)} days`;
  $('totals').textContent =
    `Net ${money(net, cur)} · fees ${money(feeTotal, cur)}` +
    (gross > 0 ? ` (${((feeTotal / gross) * 100).toFixed(1)}%)` : '');
  $('first-day').textContent =
    ledger && fromKey > series[0].k ? `Since ${dateText(ledger.from)}` : dateText(series[0].t);

  const top = Math.max(...series.map((x) => Math.abs(x.d?.n ?? 0)), 1);
  const neg = series.some((x) => (x.d?.n ?? 0) < 0);
  const base = neg ? 60 : 98;
  const scale = neg ? 56 : 94;
  const w = 600 / count;
  $('zero').setAttribute('y1', String(base));
  $('zero').setAttribute('y2', String(base));
  $('bar-g').replaceChildren(
    ...series.map((x, i) => {
      const v = x.d?.n ?? 0;
      const h = Math.max((Math.abs(v) / top) * scale, x.known ? 1 : 0);
      const rect = /** @type {SVGRectElement} */ (document.createElementNS(SVG, 'rect'));
      rect.setAttribute('x', (i * w + w * 0.15).toFixed(1));
      rect.setAttribute('width', (w * 0.7).toFixed(1));
      rect.setAttribute('y', (v < 0 ? base : base - h).toFixed(1));
      rect.setAttribute('height', h.toFixed(1));
      rect.dataset.kind = !x.known ? 'unknown' : v < 0 ? 'neg' : i === count - 1 ? 'today' : 'pos';
      const tip = document.createElementNS(SVG, 'title');
      tip.textContent = x.known
        ? `${dateText(x.t)}: ${x.d?.c ? `${money(v, cur)} net from ${String(x.d.c)} ${x.d.c === 1 ? 'transaction' : 'transactions'}` : 'no transactions'}`
        : `${dateText(x.t)}: not read yet`;
      rect.append(tip);
      return rect;
    }),
  );
  const best = series.reduce((a, b) => ((b.d?.n ?? 0) > (a.d?.n ?? 0) ? b : a));
  $('bars').setAttribute(
    'aria-label',
    `Net per day for ${String(count)} days: ${money(net, cur)} in total` +
      (best.d ? `, best day ${dateText(best.t)} with ${money(best.d.n, cur)}` : ''),
  );

  const feeRows = Object.entries(fees)
    .filter(([, a]) => a !== 0)
    .sort((a, b) => b[1] - a[1]);
  $('fees').replaceChildren(
    ...feeRows.map(([type, amount]) => {
      const item = li(FEES[type] ?? type.replaceAll('_', ' '), money(amount, cur));
      item.style.setProperty('--share', `${String(Math.round((amount / feeTotal) * 100))}%`);
      item.className = 'share';
      return item;
    }),
  );
  if (feeRows.length === 0) $('fees').append(li('No fees in these days', ''));
}

async function start() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('ledger');
    if (saved && typeof saved.newest === 'string' && saved.newest && saved.days) ledger = saved;
  } catch {
    // nothing kept yet: read the last 30 days
  }
  dash.refresh(600, load);
}

dash.onProps(render);
void start();
