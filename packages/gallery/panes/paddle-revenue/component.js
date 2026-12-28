// Adds up the completed Paddle transactions billed in the last `days` days, every 15 minutes:
// the total in the main currency, what you earned after fees and tax, and a bar per day.
const title = document.getElementById('title');
const note = document.getElementById('note');
const total = document.getElementById('total');
const detail = document.getElementById('detail');
const bars = document.getElementById('bars');
/** Paddle returns at most 30 transactions a page; stop after this many pages. */
const MAX_PAGES = 10;
const DAY = 86_400_000;

/** Paddle amounts are strings in the currency's smallest unit. */
function money(amount, currency) {
  const format = new Intl.NumberFormat(undefined, { style: 'currency', currency });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return format.format(amount / 10 ** digits);
}

/** What went wrong, in words, under the data (LR-89): a pane's log isn't shown on a canvas. */
function problem(status) {
  if (status === 401) return 'Paddle answered 401 — check the key';
  if (status === 403) return 'Paddle answered 403 — the key has no access';
  if (status === 404) return 'Paddle answered 404 — check the key';
  if (status === 429) return 'Paddle answered 429 — too many calls, trying again soon';
  return `Paddle answered ${status}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a Paddle key in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'Paddle took too long to answer';
    default:
      return err?.code ? `Could not reach Paddle (${err.code})` : 'Could not read Paddle’s answer';
  }
}

async function load() {
  const days = Math.min(Math.max(Math.round(Number(dash.props.days) || 30), 1), 90);
  const since = new Date(Date.now() - days * DAY);
  const first = new URL('https://api.paddle.com/transactions');
  first.searchParams.set('status', 'completed');
  first.searchParams.set('billed_at[GTE]', since.toISOString());
  first.searchParams.set('order_by', 'billed_at[DESC]');
  first.searchParams.set('per_page', '30');
  title.textContent = `Paddle · last ${days} days`;

  /** @type {Map<string, { total: number, earnings: number, count: number, perDay: number[] }>} */
  const byCurrency = new Map();
  let next = first.toString();
  let pages = 0;
  try {
    while (next && pages < MAX_PAGES) {
      const res = await dash.fetch(next, {
        headers: { authorization: 'Bearer {{secrets.PADDLE_KEY}}' },
      });
      if (!res.ok) {
        note.textContent = problem(res.status);
        return dash.log('Paddle answered', res.status, await res.text());
      }
      /** @type {{ data: { currency_code: string, billed_at: string, details: { totals: { total: string, earnings: string | null } } }[], meta: { pagination: { next: string, has_more: boolean } } }} */
      const page = await res.json();
      for (const t of page.data) {
        const sum = byCurrency.get(t.currency_code) ?? {
          total: 0,
          earnings: 0,
          count: 0,
          perDay: new Array(days).fill(0),
        };
        const amount = Number(t.details.totals.total);
        sum.total += amount;
        sum.earnings += Number(t.details.totals.earnings ?? 0);
        sum.count += 1;
        const ago = Math.floor((Date.now() - Date.parse(t.billed_at)) / DAY);
        if (ago >= 0 && ago < days) sum.perDay[days - 1 - ago] += amount;
        byCurrency.set(t.currency_code, sum);
      }
      next = page.meta.pagination.has_more ? page.meta.pagination.next : '';
      pages += 1;
    }
  } catch (err) {
    note.textContent = failure(err);
    return dash.log('Paddle call failed:', err.code ?? err);
  }
  note.textContent = '';
  render(byCurrency, pages === MAX_PAGES && next !== '');
}

function render(byCurrency, partial) {
  const [currency, sum] = [...byCurrency].sort((a, b) => b[1].count - a[1].count)[0] ?? [];
  if (currency === undefined || sum === undefined) {
    total.textContent = '–';
    detail.textContent = 'No completed transactions';
    bars.replaceChildren();
    return;
  }
  total.textContent = money(sum.total, currency);
  const sales = `${sum.count} ${sum.count === 1 ? 'sale' : 'sales'}${partial ? ' or more' : ''}`;
  const more = byCurrency.size > 1 ? ` · ${byCurrency.size - 1} more currencies` : '';
  detail.textContent = `${sales} · ${money(sum.earnings, currency)} earned${more}`;
  const highest = Math.max(...sum.perDay, 1);
  const width = 300 / sum.perDay.length;
  bars.replaceChildren(
    ...sum.perDay.map((value, i) => {
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      const height = Math.max((value / highest) * 58, value > 0 ? 2 : 1);
      rect.setAttribute('x', String(i * width + width * 0.15));
      rect.setAttribute('y', String(60 - height));
      rect.setAttribute('width', String(width * 0.7));
      rect.setAttribute('height', String(height));
      if (i === sum.perDay.length - 1) rect.setAttribute('class', 'today');
      return rect;
    }),
  );
}

dash.refresh(900, load);
dash.onProps(load);
