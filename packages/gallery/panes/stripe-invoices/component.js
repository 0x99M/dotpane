// Every 10 minutes, reads the open Stripe invoices, adds up what is still owed and what is
// overdue, and lists them with the most late first.
const $ = (id) => document.getElementById(id);
const note = $('note');
const HEADERS = { authorization: 'Bearer {{secrets.STRIPE_KEY}}' };
const MAX_PAGES = 3;
const DAY = 86400;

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

/** Days past due (positive), or until due (negative); null when there is no due date. */
function lateDays(inv, now) {
  if (Number.isFinite(inv.due_date)) return Math.floor((now - inv.due_date) / DAY);
  return null;
}

function isLate(inv, now) {
  const days = lateDays(inv, now);
  if (days !== null) return days > 0;
  // Charged automatically: overdue once a payment attempt has failed.
  return inv.collection_method === 'charge_automatically' && Number(inv.attempt_count) > 0;
}

function when(inv, now) {
  const days = lateDays(inv, now);
  if (days === null)
    return Number(inv.attempt_count) > 0
      ? `payment failed ${String(inv.attempt_count)}×`
      : 'charged automatically';
  if (days > 0) return `${String(days)} ${days === 1 ? 'day' : 'days'} overdue`;
  if (days === 0) return 'due today';
  return `due in ${String(-days)} ${days === -1 ? 'day' : 'days'}`;
}

async function load() {
  try {
    const invoices = [];
    let after = '';
    let more = true;
    for (let page = 0; more && page < MAX_PAGES; page += 1) {
      const res = await dash.fetch(
        `https://api.stripe.com/v1/invoices?status=open&limit=100${after ? `&starting_after=${encodeURIComponent(after)}` : ''}`,
        { headers: HEADERS },
      );
      if (!res.ok)
        throw new Answer(
          `Stripe answered ${String(res.status)}${res.status === 401 ? ' — check the key' : res.status === 403 ? ' — the key needs Invoices read access' : ''}.`,
        );
      /** @type {any} */
      const body = await res.json();
      const data = Array.isArray(body?.data) ? body.data : [];
      invoices.push(...data);
      more = body?.has_more === true && data.length > 0;
      after = String(data[data.length - 1]?.id ?? '');
    }
    render(
      invoices.filter((i) => i && typeof i.currency === 'string'),
      more,
    );
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Stripe (${String(err?.code ?? 'error')}).`;
  }
}

function render(invoices, truncated) {
  const now = Date.now() / 1000;
  const totals = new Map();
  for (const inv of invoices)
    totals.set(inv.currency, (totals.get(inv.currency) ?? 0) + (Number(inv.amount_remaining) || 0));
  const cur = [...totals.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'usd';
  const mine = invoices.filter((i) => i.currency === cur);
  const late = mine.filter((i) => isLate(i, now));
  const sum = (list) => list.reduce((s, i) => s + (Number(i.amount_remaining) || 0), 0);

  $('mode').textContent = invoices.some((i) => i.livemode === false) ? 'Test mode' : '';
  $('open').textContent = money(sum(mine), cur);
  $('open-n').textContent =
    `owed on ${String(mine.length)} open ${mine.length === 1 ? 'invoice' : 'invoices'}`;
  $('late').textContent = money(sum(late), cur);
  $('late-n').textContent = `${String(late.length)} overdue`;
  $('late-box').classList.toggle('bad', late.length > 0);

  const sorted = [...invoices].sort((a, b) => {
    const la = isLate(a, now) ? 1 : 0;
    const lb = isLate(b, now) ? 1 : 0;
    if (la !== lb) return lb - la;
    return (a.due_date ?? a.created ?? 0) - (b.due_date ?? b.created ?? 0);
  });
  $('list').replaceChildren(
    ...sorted.slice(0, 50).map((inv) => {
      const li = document.createElement('li');
      if (isLate(inv, now)) li.className = 'bad';
      const who = document.createElement('span');
      who.dataset.dashPrivate = '';
      who.className = 'who';
      who.textContent = String(
        inv.customer_name || inv.customer_email || inv.customer || 'Customer',
      );
      const amount = document.createElement('span');
      amount.dataset.dashPrivate = '';
      amount.className = 'amount';
      amount.textContent = money(Number(inv.amount_remaining) || 0, inv.currency);
      const meta = document.createElement('span');
      meta.dataset.dashPrivate = '';
      meta.className = 'meta';
      meta.textContent = `${inv.number ? `${String(inv.number)} · ` : ''}${when(inv, now)}`;
      li.append(who, amount, meta);
      return li;
    }),
  );
  if (invoices.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No open invoices. Everything is paid.';
    $('list').append(li);
  }
  const extra = [];
  if (mine.length < invoices.length) extra.push(`totals in ${cur.toUpperCase()} only`);
  if (truncated) extra.push(`first ${String(invoices.length)} read`);
  note.textContent = `${extra.length ? `${extra.join(' · ')} · ` : ''}Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

dash.refresh(600, load);
