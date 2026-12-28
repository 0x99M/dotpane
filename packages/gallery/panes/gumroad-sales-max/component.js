// Thirty days of Gumroad sales: revenue per day, the best day and revenue by product. Gumroad
// returns 10 sales a page, so a short copy of each sale is kept in dash.storage and topped up
// every 30 minutes; everything is read again once a day to pick up refunds.
const $ = (id) => document.getElementById(id);
const note = $('note');
const DAYS = 30;
const DAY = 86_400_000;
const FULL_PAGES = 40;
const TOP_UP_PAGES = 5;

class Answer extends Error {}

function money(cents, currency) {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      maximumFractionDigits: cents % 100 ? 2 : 0,
    }).format(cents / 100);
  } catch {
    return `${String(cents / 100)} ${currency.toUpperCase()}`;
  }
}

const isoDay = (d) =>
  `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Reads pages of sales after `after` (YYYY-MM-DD), newest first, until a known id or `maxPages`. */
async function read(after, known, maxPages) {
  const found = [];
  let key = '';
  for (let page = 0; page < maxPages; page += 1) {
    const query = new URLSearchParams({ after });
    if (key) query.set('page_key', key);
    const res = await dash.fetch(
      `https://api.gumroad.com/v2/sales?access_token={{secrets.GUMROAD_TOKEN}}&${query}`,
    );
    if (!res.ok)
      throw new Answer(
        `Gumroad answered ${String(res.status)}${res.status === 401 ? ' — check the access token' : ''}.`,
      );
    const body = /** @type {any} */ (await res.json());
    if (body?.success === false)
      throw new Answer(`Gumroad: ${String(body.message ?? 'the request failed')}`);
    const sales = Array.isArray(body?.sales) ? body.sales : [];
    let met = false;
    for (const s of sales) {
      if (known.has(s.id)) met = true;
      else
        found.push({
          id: String(s.id),
          t: Date.parse(s.created_at),
          p: String(s.product_name ?? 'Product').slice(0, 80),
          c: s.refunded || s.chargedback ? 0 : Number(s.price) || 0,
          r: s.refunded || s.chargedback ? 1 : 0,
          u: String(s.currency || 'usd').toLowerCase(),
        });
    }
    key = typeof body.next_page_key === 'string' ? body.next_page_key : '';
    if (met || !key || sales.length === 0) return { found, partial: false };
  }
  return { found, partial: true };
}

async function load() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (DAYS - 1));
  try {
    const stored = /** @type {any} */ (await dash.storage.get('sales')) ?? null;
    let sales;
    let partial;
    if (!stored || !Array.isArray(stored.list) || Date.now() - stored.full > DAY) {
      const day = new Date(start.getTime() - DAY);
      const r = await read(isoDay(day), new Set(), FULL_PAGES);
      sales = r.found;
      partial = r.partial;
      await save({ full: Date.now(), partial, list: sales }, start);
    } else {
      const newest = Math.max(...stored.list.map((s) => s.t), start.getTime());
      const r = await read(
        isoDay(new Date(newest - DAY)),
        new Set(stored.list.map((s) => s.id)),
        TOP_UP_PAGES,
      );
      sales = [...r.found, ...stored.list];
      partial = stored.partial;
      await save({ full: stored.full, partial, list: sales }, start);
    }
    render(
      sales.filter((s) => s.t >= start.getTime()),
      start,
      partial,
    );
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Gumroad (${String(err?.code ?? 'error')}).`;
  }
}

/** Keeps the last 30 days, at most 1,200 sales, inside the 64 KB a stored value may use. */
function save(value, start) {
  value.list = value.list
    .filter((s) => s.t >= start.getTime())
    .sort((a, b) => b.t - a.t)
    .slice(0, 1200);
  return dash.storage.set('sales', value);
}

function render(sales, start, partial) {
  const byCurrency = new Map();
  for (const s of sales) byCurrency.set(s.u, (byCurrency.get(s.u) ?? 0) + 1);
  const currency = [...byCurrency].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'usd';
  const mine = sales.filter((s) => s.u === currency);
  const perDay = new Array(DAYS).fill(0);
  const products = new Map();
  for (const s of mine) {
    const d = new Date(s.t);
    d.setHours(0, 0, 0, 0);
    const i = Math.round((d.getTime() - start.getTime()) / DAY);
    if (i >= 0 && i < DAYS) perDay[i] += s.c;
    products.set(s.p, (products.get(s.p) ?? 0) + s.c);
  }
  const total = perDay.reduce((a, b) => a + b, 0);
  const plus = partial ? '+' : '';
  const day = (i) =>
    new Date(start.getTime() + i * DAY).toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'short',
    });
  const best = perDay.indexOf(Math.max(...perDay));
  $('revenue').textContent = `${money(total, currency)}${plus}`;
  $('count').textContent = `${String(mine.length)}${plus}`;
  $('best').textContent = total > 0 ? `${day(best)} · ${money(perDay[best], currency)}` : '–';
  $('refunds').textContent = String(mine.filter((s) => s.r).length);

  const NS = 'http://www.w3.org/2000/svg';
  const top = Math.max(...perDay, 1);
  const width = 300 / DAYS;
  $('chart').replaceChildren(
    ...perDay.map((v, i) => {
      const rect = document.createElementNS(NS, 'rect');
      const h = Math.max((v / top) * 98, v > 0 ? 2 : 1);
      rect.setAttribute('x', String(i * width + width * 0.15));
      rect.setAttribute('y', String(100 - h));
      rect.setAttribute('width', String(width * 0.7));
      rect.setAttribute('height', String(h));
      if (i === best && total > 0) rect.setAttribute('class', 'hi');
      return rect;
    }),
  );
  $('chart').setAttribute(
    'aria-label',
    `Revenue per day from ${day(0)}: ${perDay.map((v) => money(v, currency)).join(', ')}`,
  );

  const ranked = [...products].sort((a, b) => b[1] - a[1]).slice(0, 6);
  const most = Math.max(ranked[0]?.[1] ?? 0, 1);
  if (ranked.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No sales in the last 30 days.';
    $('products').replaceChildren(li);
  } else
    $('products').replaceChildren(
      ...ranked.map(([name, cents]) => {
        const li = document.createElement('li');
        const label = document.createElement('span');
        label.className = 'main';
        label.dataset.dashPrivate = '';
        label.textContent = name;
        const value = document.createElement('span');
        value.className = 'amount';
        value.dataset.dashPrivate = '';
        value.textContent = money(cents, currency);
        const fill = document.createElement('span');
        fill.className = 'fill';
        fill.style.width = `${String(Math.max((cents / most) * 100, 2))}%`;
        li.append(label, value, fill);
        return li;
      }),
    );
  $('status').textContent = partial ? 'Busy month: first 400 sales' : '';
  const others =
    byCurrency.size > 1 ? ` · ${String(byCurrency.size - 1)} more currencies not shown` : '';
  note.textContent = `Best day is the lime bar${others} · Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

dash.refresh(1800, load);
