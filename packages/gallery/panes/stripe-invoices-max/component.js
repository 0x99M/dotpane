// Every 15 minutes, reads open Stripe invoices and those paid in the last 30 days. Splits what is
// owed by age and by customer, and can ask Stripe to email an invoice again (after a second click).

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.stripe.com/v1/';
const HEADERS = { authorization: 'Bearer {{secrets.STRIPE_KEY}}' };
const DAY = 86400;
const MAX_PAGES = 5;
const TABS = ['ageing', 'customers', 'invoices'];
const BUCKETS = [
  { name: 'Not yet due', test: (d) => d !== null && d <= 0 },
  { name: '1–30 days late', test: (d) => d !== null && d > 0 && d <= 30 },
  { name: '31–60 days late', test: (d) => d !== null && d > 30 && d <= 60 },
  { name: '61–90 days late', test: (d) => d !== null && d > 60 && d <= 90 },
  { name: 'Over 90 days late', test: (d) => d !== null && d > 90 },
  { name: 'Charged automatically', test: (d) => d === null },
];

let open = [];
let paid = [];
let truncated = false;
let tab = 'ageing';
let status = '';

class Answer extends Error {}

function money(amount, currency) {
  try {
    const format = new Intl.NumberFormat(undefined, { style: 'currency', currency });
    const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
    return format.format(amount / 10 ** digits);
  } catch {
    return `${String(Math.round(amount))} ${String(currency).toUpperCase()}`;
  }
}

async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, { ...init, headers: HEADERS });
  if (!res.ok)
    throw new Answer(
      `Stripe answered ${String(res.status)}${res.status === 401 ? ' — check the key' : res.status === 403 ? ' — the key needs Invoices access' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

async function list(query, pages) {
  const out = [];
  let after = '';
  let more = true;
  for (let page = 0; more && page < pages; page += 1) {
    const body = await call(
      `invoices?${query}&limit=100${after ? `&starting_after=${encodeURIComponent(after)}` : ''}`,
    );
    const data = Array.isArray(body?.data) ? body.data : [];
    out.push(...data.filter((i) => i && typeof i.currency === 'string'));
    more = body?.has_more === true && data.length > 0;
    after = String(data[data.length - 1]?.id ?? '');
  }
  return { out, more };
}

async function load() {
  try {
    const since = Math.floor(Date.now() / 1000) - 30 * DAY;
    const [o, p] = await Promise.all([
      list('status=open', MAX_PAGES),
      // Newest paid invoices; those paid in the last 30 days are kept below.
      list(`status=paid&created%5Bgte%5D=${String(since - 60 * DAY)}`, 2),
    ]);
    open = o.out;
    paid = p.out.filter((i) => Number(i.status_transitions?.paid_at) >= since);
    truncated = o.more;
    status = '';
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Stripe (${String(err?.code ?? 'error')}).`;
  }
}

/** Days past the due date (negative before it), or null for invoices charged automatically. */
function lateDays(inv) {
  return Number.isFinite(inv.due_date)
    ? Math.floor((Date.now() / 1000 - inv.due_date) / DAY)
    : null;
}

function isLate(inv) {
  const d = lateDays(inv);
  return d === null ? Number(inv.attempt_count) > 0 : d > 0;
}

const owed = (inv) => Number(inv.amount_remaining) || 0;
const who = (inv) => String(inv.customer_name || inv.customer_email || inv.customer || 'Customer');

function row(main, amount, meta, cls = '', mainPrivate = true) {
  const li = document.createElement('li');
  if (cls) li.className = cls;
  for (const [c, text] of [
    ['main', main],
    ['amount', amount],
    ['meta', meta],
  ]) {
    const s = document.createElement('span');
    s.className = c;
    if (c !== 'main' || mainPrivate) s.dataset.dashPrivate = '';
    s.textContent = text;
    li.append(s);
  }
  return li;
}

function bar(li, share, late) {
  const fill = document.createElement('span');
  fill.className = late ? 'fill late' : 'fill';
  fill.style.width = `${String(Math.max(2, Math.round(share * 100)))}%`;
  li.append(fill);
  return li;
}

function render() {
  const totals = new Map();
  for (const inv of open) totals.set(inv.currency, (totals.get(inv.currency) ?? 0) + owed(inv));
  const cur = String(
    [...totals.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? paid[0]?.currency ?? 'usd',
  );
  const mine = open.filter((i) => i.currency === cur);
  const late = mine.filter(isLate);
  const sum = (l) => l.reduce((s, i) => s + owed(i), 0);
  const total = sum(mine);

  $('mode').textContent = [...open, ...paid].some((i) => i.livemode === false) ? 'Test mode' : '';
  $('owed').textContent = money(total, cur);
  $('owed-n').textContent =
    `${String(mine.length)} open ${mine.length === 1 ? 'invoice' : 'invoices'}`;
  $('late').textContent = money(sum(late), cur);
  $('late-n').textContent = `${String(late.length)} ${late.length === 1 ? 'invoice' : 'invoices'}`;
  $('late-tile').classList.toggle('bad', late.length > 0);
  const paidMine = paid.filter((i) => i.currency === cur);
  $('paid').textContent = money(
    paidMine.reduce((s, i) => s + (Number(i.amount_paid) || 0), 0),
    cur,
  );
  $('paid-n').textContent = `${String(paidMine.length)} paid`;
  const waits = paid
    .map((i) => Number(i.status_transitions?.paid_at) - Number(i.status_transitions?.finalized_at))
    .filter((w) => Number.isFinite(w) && w >= 0);
  $('dso').textContent = waits.length
    ? (waits.reduce((a, b) => a + b, 0) / waits.length / DAY).toFixed(1)
    : '–';

  for (const name of TABS) $(`tab-${name}`).setAttribute('aria-selected', String(name === tab));
  $('list').setAttribute('aria-labelledby', `tab-${tab}`);
  /** @type {HTMLLIElement[]} */
  let rows;
  if (tab === 'ageing') {
    rows = BUCKETS.map((b) => {
      const inside = mine.filter((i) => b.test(lateDays(i)));
      return { b, inside, amount: sum(inside) };
    })
      .filter((x) => x.inside.length > 0)
      .map((x) =>
        bar(
          row(
            x.b.name,
            money(x.amount, cur),
            `${String(x.inside.length)} ${x.inside.length === 1 ? 'invoice' : 'invoices'} · ${total ? Math.round((x.amount / total) * 100) : 0}% of what is owed`,
            '',
            false,
          ),
          total ? x.amount / total : 0,
          x.b.name.includes('late'),
        ),
      );
  } else if (tab === 'customers') {
    const people = new Map();
    for (const inv of mine) {
      const key = String(inv.customer ?? who(inv));
      const p = people.get(key) ?? { name: who(inv), amount: 0, n: 0, worst: null };
      p.amount += owed(inv);
      p.n += 1;
      const d = lateDays(inv);
      if (d !== null && d > 0 && (p.worst === null || d > p.worst)) p.worst = d;
      people.set(key, p);
    }
    const sorted = [...people.values()].sort((a, b) => b.amount - a.amount);
    const top = Math.max(sorted[0]?.amount ?? 0, 1);
    rows = sorted
      .slice(0, 50)
      .map((p) =>
        bar(
          row(
            p.name,
            money(p.amount, cur),
            `${String(p.n)} open${p.worst ? ` · oldest ${String(p.worst)} days late` : ''}`,
            p.worst ? 'bad' : '',
          ),
          p.amount / top,
          Boolean(p.worst),
        ),
      );
  } else {
    rows = [...open]
      .sort((a, b) => (lateDays(b) ?? -1e9) - (lateDays(a) ?? -1e9))
      .slice(0, 50)
      .map(invoiceRow);
  }
  if (rows.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No open invoices. Everything is paid.';
    rows = [li];
  }
  $('list').replaceChildren(...rows);
  const extra = [];
  if (status) extra.push(status);
  if (mine.length < open.length) extra.push(`totals in ${cur.toUpperCase()} only`);
  if (truncated) extra.push(`first ${String(open.length)} read`);
  extra.push(
    `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`,
  );
  note.textContent = extra.join(' · ');
}

function invoiceRow(inv) {
  const d = lateDays(inv);
  const when =
    d === null
      ? Number(inv.attempt_count) > 0
        ? `automatic payment failed ${String(inv.attempt_count)}×`
        : 'charged automatically'
      : d > 0
        ? `${String(d)} days late`
        : d === 0
          ? 'due today'
          : `due in ${String(-d)} days`;
  const li = row(
    who(inv),
    money(owed(inv), inv.currency),
    `${inv.number ? `${String(inv.number)} · ` : ''}${when}`,
    isLate(inv) ? 'bad' : '',
  );
  const actions = document.createElement('div');
  actions.className = 'actions';
  if (inv.collection_method === 'send_invoice' && /^in_[A-Za-z0-9]+$/u.test(String(inv.id))) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Remind';
    button.dataset.armed = 'false';
    button.setAttribute('aria-label', `Email invoice ${String(inv.number ?? '')} to ${who(inv)}`);
    button.addEventListener('click', () => void remind(inv, button));
    actions.append(button);
  }
  try {
    const url = new URL(String(inv.hosted_invoice_url ?? ''));
    if (url.protocol === 'https:') {
      const a = document.createElement('a');
      a.href = url.href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = 'Open invoice';
      actions.append(a);
    }
  } catch {
    // no hosted page for this invoice
  }
  if (actions.childElementCount) li.append(actions);
  return li;
}

async function remind(inv, button) {
  if (button.dataset.armed !== 'true') {
    button.dataset.armed = 'true';
    button.textContent = `Click again to email ${inv.customer_email ? String(inv.customer_email) : 'the customer'}`;
    setTimeout(() => {
      if (button.isConnected && button.dataset.armed === 'true') {
        button.dataset.armed = 'false';
        button.textContent = 'Remind';
      }
    }, 5000);
    return;
  }
  button.dataset.armed = 'false';
  button.disabled = true;
  button.textContent = 'Sending…';
  try {
    await call(`invoices/${String(inv.id)}/send`, { method: 'POST' });
    button.textContent = 'Sent';
    status = `Stripe emailed ${String(inv.number ?? 'the invoice')} to ${who(inv)}`;
    note.textContent = status;
  } catch (err) {
    button.disabled = false;
    button.textContent = 'Remind';
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Stripe (${String(err?.code ?? 'error')}).`;
  }
}

for (const name of TABS)
  $(`tab-${name}`).addEventListener('click', () => {
    tab = name;
    render();
  });

dash.refresh(900, load);
