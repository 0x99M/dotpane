// Lists the latest successful Stripe charges every 5 minutes: amount, who paid, the card and
// how long ago, with the total of today's payments at the top.
const list = document.getElementById('list');
const note = document.getElementById('note');
const today = document.getElementById('today');

/** Stripe amounts are in the currency's smallest unit; zero-decimal currencies have none. */
function money(amount, currency) {
  try {
    const format = new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
    });
    const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
    return format.format(amount / 10 ** digits);
  } catch {
    return `${String(amount)} ${currency}`;
  }
}

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min ago`;
  return min < 1440
    ? `${String(Math.round(min / 60))} h ago`
    : `${String(Math.round(min / 1440))} d ago`;
}

function row(c) {
  const li = document.createElement('li');
  const who = document.createElement('span');
  who.dataset.dashPrivate = '';
  who.className = 'main';
  who.textContent =
    c.billing_details?.name ||
    c.billing_details?.email ||
    c.receipt_email ||
    c.description ||
    'Customer';
  const amount = document.createElement('span');
  amount.dataset.dashPrivate = '';
  amount.className = 'amount';
  amount.textContent = money(Number(c.amount) || 0, String(c.currency ?? 'usd'));
  if (c.amount_refunded > 0) {
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = c.refunded ? 'Refunded' : 'Part refunded';
    who.append(tag);
  }
  const meta = document.createElement('span');
  meta.dataset.dashPrivate = '';
  meta.className = 'meta';
  const card = c.payment_method_details?.card;
  const how = card
    ? `${String(card.brand ?? 'card')} •••• ${String(card.last4 ?? '')}`
    : String(c.payment_method_details?.type ?? '');
  meta.textContent = [how, ago(Number(c.created) * 1000)].filter(Boolean).join(' · ');
  li.append(who, amount, meta);
  return li;
}

async function load() {
  const count = Math.min(Math.max(Math.round(Number(dash.props.count) || 10), 3), 50);
  try {
    const res = await dash.fetch('https://api.stripe.com/v1/charges?limit=50', {
      headers: { authorization: 'Bearer {{secrets.STRIPE_KEY}}' },
    });
    if (!res.ok) {
      note.textContent = `Stripe answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the key and its Charges access' : ''}.`;
      return;
    }
    /** @type {{ data: any[], has_more: boolean }} */
    const body = /** @type {any} */ (await res.json());
    const paid = (Array.isArray(body.data) ? body.data : []).filter(
      (c) => c && c.status === 'succeeded' && c.paid !== false,
    );
    const midnight = new Date().setHours(0, 0, 0, 0);
    const todays = paid.filter((c) => Number(c.created) * 1000 >= midnight);
    const byCurrency = new Map();
    for (const c of todays)
      byCurrency.set(
        c.currency,
        (byCurrency.get(c.currency) ?? 0) + c.amount - (c.amount_refunded || 0),
      );
    const [currency, sum] = [...byCurrency].sort((a, b) => b[1] - a[1])[0] ?? [];
    const all = todays.length === paid.length && body.has_more ? '+' : '';
    today.textContent = currency ? `Today ${money(sum, currency)}${all}` : 'Nothing today yet';

    if (paid.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No successful payments yet.';
      list.replaceChildren(li);
    } else list.replaceChildren(...paid.slice(0, count).map(row));
    const test = paid.some((c) => c.livemode === false) ? 'Test mode · ' : '';
    note.textContent = `${test}Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent = `Couldn't reach Stripe (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(300, load);
dash.onProps(load);
