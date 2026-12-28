// Every 10 minutes, reads the Stripe subscriptions that are not cancelled and adds their prices
// up as monthly recurring revenue, with active, trialing and past-due counts and the newest ones.
const $ = (id) => document.getElementById(id);
const note = $('note');
const HEADERS = { authorization: 'Bearer {{secrets.STRIPE_KEY}}' };
const MAX_PAGES = 5;
const MONTHLY = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 };
const PAYING = new Set(['active', 'past_due']);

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

/** Monthly amount of one subscription in its currency's smallest unit, before discounts. */
function monthly(sub) {
  let sum = 0;
  for (const item of Array.isArray(sub?.items?.data) ? sub.items.data : []) {
    const price = item?.price ?? item?.plan;
    const recurring = price?.recurring ?? price;
    const unit = Number(price?.unit_amount ?? price?.unit_amount_decimal ?? price?.amount);
    const per = MONTHLY[recurring?.interval];
    if (!Number.isFinite(unit) || per === undefined) continue;
    const every = Number(recurring.interval_count) || 1;
    sum += (unit * (Number(item.quantity) || 1) * per) / every;
  }
  return sum;
}

function priceText(sub) {
  const item = sub?.items?.data?.[0];
  const price = item?.price;
  const label = typeof price?.nickname === 'string' && price.nickname ? `${price.nickname} · ` : '';
  const unit = Number(price?.unit_amount);
  const interval = price?.recurring?.interval;
  if (!Number.isFinite(unit) || !interval) return `${label}Subscription`;
  const count = Number(price.recurring.interval_count) || 1;
  const per = count === 1 ? interval : `${String(count)} ${String(interval)}s`;
  const qty = Number(item.quantity) > 1 ? ` × ${String(item.quantity)}` : '';
  return `${label}${money(unit, String(sub.currency))} / ${per}${qty}`;
}

function ago(unix) {
  const days = Math.floor((Date.now() / 1000 - unix) / 86400);
  if (!Number.isFinite(days)) return '';
  if (days < 1) return 'today';
  return days < 60 ? `${String(days)} d ago` : `${String(Math.round(days / 30))} mo ago`;
}

async function get(url) {
  const res = await dash.fetch(url, { headers: HEADERS });
  if (!res.ok)
    throw new Answer(
      `Stripe answered ${String(res.status)}${res.status === 401 ? ' — check the key' : res.status === 403 ? ' — the key needs Subscriptions read access' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

async function load() {
  try {
    const subs = [];
    let after = '';
    let more = true;
    for (let page = 0; more && page < MAX_PAGES; page += 1) {
      const body = await get(
        `https://api.stripe.com/v1/subscriptions?limit=100${after ? `&starting_after=${encodeURIComponent(after)}` : ''}`,
      );
      const data = Array.isArray(body?.data) ? body.data : [];
      subs.push(...data);
      more = body?.has_more === true && data.length > 0;
      after = String(data[data.length - 1]?.id ?? '');
    }
    render(subs, more);
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Stripe (${String(err?.code ?? 'error')}).`;
  }
}

function render(subs, truncated) {
  const count = (status) => subs.filter((s) => s?.status === status).length;
  const paying = subs.filter((s) => PAYING.has(s?.status));
  // MRR in the currency most paying subscriptions use; others are counted separately.
  const byCurrency = new Map();
  for (const s of paying) {
    const cur = String(s.currency ?? 'usd');
    byCurrency.set(cur, (byCurrency.get(cur) ?? 0) + 1);
  }
  const currency = [...byCurrency.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'usd';
  const mine = paying.filter((s) => String(s.currency ?? 'usd') === currency);
  const mrr = mine.reduce((sum, s) => sum + monthly(s), 0);
  const others = paying.length - mine.length;

  $('mode').textContent = subs.some((s) => s?.livemode === false) ? 'Test mode' : '';
  $('mrr').textContent = money(mrr, currency);
  $('arr').textContent =
    `MRR · ${money(mrr * 12, currency)} ARR` +
    (mine.length ? ` · ${money(mrr / mine.length, currency)} per customer` : '');
  $('active').textContent = String(count('active'));
  $('trialing').textContent = String(count('trialing'));
  const pastDue = count('past_due') + count('unpaid');
  $('past-due').textContent = String(pastDue);
  $('past-due-box').classList.toggle('bad', pastDue > 0);

  const newest = [...subs]
    .filter((s) => Number.isFinite(s?.created))
    .sort((a, b) => b.created - a.created)
    .slice(0, 5);
  $('list').replaceChildren(
    ...newest.map((s) => {
      const li = document.createElement('li');
      const what = document.createElement('span');
      what.dataset.dashPrivate = '';
      what.textContent = priceText(s);
      const when = document.createElement('span');
      const status = s.status === 'active' ? '' : `${String(s.status).replaceAll('_', ' ')} · `;
      when.textContent = `${status}${ago(s.created)}`;
      li.append(what, when);
      return li;
    }),
  );
  if (newest.length === 0) {
    const li = document.createElement('li');
    li.textContent = 'No subscriptions yet.';
    $('list').append(li);
  }
  const extra = [];
  if (others > 0) extra.push(`${String(others)} in other currencies not in MRR`);
  if (truncated) extra.push(`first ${String(subs.length)} read`);
  note.textContent = `${extra.length ? `${extra.join(' · ')} · ` : ''}Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

dash.refresh(600, load);
