// Counts active Paddle subscriptions every 15 minutes and lists the next ones to renew, with
// the customer's email, the plan, the amount before tax and the date.
const $ = (id) => document.getElementById(id);
const note = $('note');
const HEADERS = { authorization: 'Bearer {{secrets.PADDLE_KEY}}' };
const MAX_PAGES = 5;
const SHOWN = 8;

class Answer extends Error {}

/** Paddle amounts are strings in the currency's smallest unit. */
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

function when(time) {
  const days = Math.ceil((time - Date.now()) / 86_400_000);
  if (!Number.isFinite(days)) return '';
  if (days <= 0) return 'today';
  if (days === 1) return 'tomorrow';
  return days < 14
    ? `in ${String(days)} days`
    : new Date(time).toLocaleDateString(undefined, {
        day: 'numeric',
        month: 'short',
      });
}

async function get(url) {
  const res = await dash.fetch(url, { headers: HEADERS });
  if (!res.ok)
    throw new Answer(
      `Paddle answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API key and its permissions' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

const amountOf = (s) =>
  (s.items ?? [])
    .filter((i) => i.recurring !== false && i.status !== 'inactive')
    .reduce(
      (sum, i) => sum + (Number(i.price?.unit_price?.amount) || 0) * (Number(i.quantity) || 1),
      0,
    );

const planOf = (s) =>
  (s.items ?? [])
    .map((i) => i.product?.name || i.price?.name || i.price?.description)
    .filter(Boolean)
    .join(' + ') || 'Subscription';

async function load() {
  try {
    const subs = [];
    let next = 'https://api.paddle.com/subscriptions?status=active&per_page=200';
    let total = NaN;
    for (let page = 0; next && page < MAX_PAGES; page += 1) {
      const body = await get(next);
      subs.push(...(Array.isArray(body?.data) ? body.data : []));
      if (page === 0) total = Number(body?.meta?.pagination?.estimated_total);
      next = body?.meta?.pagination?.has_more ? String(body.meta.pagination.next ?? '') : '';
      if (next && !next.startsWith('https://api.paddle.com/')) next = '';
    }
    const upcoming = subs
      .filter((s) => s.next_billed_at && !s.scheduled_change)
      .sort((a, b) => Date.parse(a.next_billed_at) - Date.parse(b.next_billed_at))
      .slice(0, SHOWN);
    const ids = [
      ...new Set(
        upcoming.map((s) => s.customer_id).filter((id) => /^ctm_[a-z0-9]+$/u.test(String(id))),
      ),
    ];
    const emails = new Map();
    if (ids.length) {
      const body = await get(
        `https://api.paddle.com/customers?id=${ids.join(',')}&per_page=${String(ids.length)}`,
      );
      for (const c of Array.isArray(body?.data) ? body.data : [])
        emails.set(c.id, c.email || c.name);
    }
    $('active').textContent = String(total >= 0 ? total : subs.length);
    const week = subs.filter(
      (s) => Date.parse(s.next_billed_at) - Date.now() < 7 * 86_400_000,
    ).length;
    $('soon').textContent = `${String(week)} renew this week`;
    if (upcoming.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No renewals coming up.';
      $('list').replaceChildren(li);
    } else
      $('list').replaceChildren(
        ...upcoming.map((s) => {
          const li = document.createElement('li');
          const who = document.createElement('span');
          who.className = 'main';
          who.textContent = emails.get(s.customer_id) || String(s.customer_id ?? 'Customer');
          const amount = document.createElement('span');
          amount.className = 'amount';
          amount.textContent = money(amountOf(s), String(s.currency_code || 'USD'));
          const meta = document.createElement('span');
          meta.className = 'meta';
          meta.textContent = `${planOf(s)} · ${when(Date.parse(s.next_billed_at))}`;
          li.append(who, amount, meta);
          return li;
        }),
      );
    note.textContent = `Amounts before tax and discounts · Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Paddle (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(900, load);
