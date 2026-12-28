// Paddle sales report: the completed transactions of the last `days` days against the `days`
// before, per currency, with top products (or prices) by earnings, refunds and the average order.
const MAX_PAGES = 10; // 30 transactions a page; 10 pages every 30 minutes is under 15,000 calls a month
const DAY = 86_400_000;
const $ = (id) => document.getElementById(id);
const title = $('title');
const status = $('status');
const chart = $('chart');
const top = $('top');
const adj = $('adj');
const pick = /** @type {HTMLSelectElement} */ ($('currency'));

/** @type {any} */
let report = null;
let chosen = '';
try {
  const saved = await dash.storage.get('currency');
  if (typeof saved === 'string' && /^[A-Z]{3}$/u.test(saved)) chosen = saved;
} catch (err) {
  dash.log('storage:', err?.code ?? err);
}

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Paddle amounts are strings in the currency's smallest unit. */
function money(amount, currency) {
  try {
    const format = new Intl.NumberFormat(undefined, { style: 'currency', currency });
    const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
    return format.format(amount / 10 ** digits);
  } catch {
    return `${(amount / 100).toFixed(2)} ${currency}`;
  }
}

const period = (days) => ({ total: 0, earnings: 0, count: 0, perDay: new Array(days).fill(0) });

function currencyOf(map, code, days) {
  let c = map.get(code);
  if (!c) {
    c = {
      now: period(days),
      before: period(days),
      items: new Map(),
      refund: 0,
      chargeback: 0,
      credit: 0,
      refunded: 0,
    };
    map.set(code, c);
  }
  return c;
}

function add(c, t, at, days, start, group) {
  const current = at >= start;
  const part = current ? c.now : c.before;
  const totals = t.details?.totals ?? {};
  const amount = num(totals.total);
  // Earnings after Paddle's fee, tax and any refund or credit since the sale.
  const earnings = num(t.details?.adjusted_totals?.earnings ?? totals.earnings);
  part.total += amount;
  part.earnings += earnings;
  part.count += 1;
  const ago = Math.floor(((current ? Date.now() : start) - at) / DAY);
  if (ago >= 0 && ago < days) part.perDay[days - 1 - ago] += amount;
  if (!current) return;

  const breakdown = t.adjustments_totals?.breakdown;
  const refund = Math.abs(num(breakdown?.refund));
  const chargeback = Math.abs(num(breakdown?.chargeback));
  c.refund += refund;
  c.chargeback += chargeback;
  c.credit += Math.abs(num(breakdown?.credit));
  if (refund + chargeback > 0) c.refunded += 1;

  const lines = Array.isArray(t.details?.line_items) ? t.details.line_items : [];
  const subtotal = lines.reduce((sum, l) => sum + num(l.totals?.subtotal), 0);
  for (const line of lines) {
    let name;
    if (group === 'price') {
      const item = (t.items ?? []).find((i) => i.price?.id === line.price_id);
      name = item?.price?.name || item?.price?.description || line.price_id;
    } else {
      name = line.product?.name;
    }
    name = typeof name === 'string' && name ? name : 'Unnamed';
    const share = subtotal > 0 ? num(line.totals?.subtotal) / subtotal : 1 / lines.length;
    const entry = c.items.get(name) ?? { earnings: 0, quantity: 0 };
    entry.earnings += earnings * share;
    entry.quantity += num(line.quantity);
    c.items.set(name, entry);
  }
}

async function load() {
  const days = Math.min(Math.max(Math.round(Number(dash.props.days) || 30), 1), 90);
  const group = dash.props.group === 'price' ? 'price' : 'product';
  const start = Date.now() - days * DAY;
  const first = new URL('https://api.paddle.com/transactions');
  first.searchParams.set('status', 'completed');
  first.searchParams.set('billed_at[GTE]', new Date(start - days * DAY).toISOString());
  first.searchParams.set('order_by', 'billed_at[DESC]');
  first.searchParams.set('per_page', '30');
  first.searchParams.set('include', 'adjustments_totals');
  title.textContent = `Paddle · last ${days} ${days === 1 ? 'day' : 'days'}`;

  const byCurrency = new Map();
  let next = first.toString();
  let pages = 0;
  let oldest = Date.now();
  try {
    while (next && pages < MAX_PAGES) {
      const res = await dash.fetch(next, {
        headers: { authorization: 'Bearer {{secrets.PADDLE_KEY}}' },
      });
      if (!res.ok) {
        status.textContent =
          res.status === 401 || res.status === 403
            ? `Paddle answered ${res.status} — check the API key and its transaction access`
            : `Paddle answered ${res.status}`;
        return dash.log('Paddle answered', res.status, await res.text());
      }
      /** @type {any} */
      const page = await res.json();
      for (const t of Array.isArray(page?.data) ? page.data : []) {
        const at = Date.parse(t.billed_at);
        if (!Number.isFinite(at) || typeof t.currency_code !== 'string') continue;
        add(currencyOf(byCurrency, t.currency_code, days), t, at, days, start, group);
        oldest = Math.min(oldest, at);
      }
      const pagination = page?.meta?.pagination;
      next = pagination?.has_more && typeof pagination.next === 'string' ? pagination.next : '';
      pages += 1;
    }
  } catch (err) {
    status.textContent = `Couldn't reach Paddle (${err?.code ?? 'error'})`;
    return dash.log('Paddle call failed:', err?.code ?? err);
  }
  const capped = next !== '';
  report = {
    days,
    group,
    byCurrency,
    // Reading stopped early: the older period is short, and maybe the current one too.
    nowPartial: capped && oldest >= start,
    beforePartial: capped,
  };
  render();
}

function change(el, now, before, partial) {
  el.className = 'c';
  if (partial) el.textContent = 'change unknown';
  else if (before === 0) el.textContent = now > 0 ? 'new' : 'no change';
  else {
    const pct = Math.round(((now - before) / Math.abs(before)) * 100);
    el.textContent = `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct)}% vs before`;
    if (pct !== 0) el.classList.add(pct > 0 ? 'up' : 'down');
  }
}

function render() {
  if (!report) return;
  const { days, group, byCurrency, nowPartial, beforePartial } = report;
  const codes = [...byCurrency.keys()].sort(
    (a, b) => byCurrency.get(b).now.count - byCurrency.get(a).now.count,
  );
  pick.replaceChildren(
    ...codes.map((code) => {
      const option = document.createElement('option');
      option.value = code;
      option.textContent = code;
      return option;
    }),
  );
  pick.disabled = codes.length < 2;
  const currency = codes.includes(chosen) ? chosen : codes[0];
  $('top-head').textContent = `Top ${group === 'price' ? 'prices' : 'products'} by earnings`;
  if (currency === undefined) {
    status.textContent = `No completed transactions in the last ${days * 2} days`;
    for (const id of ['sales', 'earned', 'orders', 'aov']) {
      $(`v-${id}`).textContent = '–';
      $(`c-${id}`).textContent = '';
    }
    chart.replaceChildren();
    chart.setAttribute('aria-label', 'No sales');
    top.replaceChildren();
    adj.replaceChildren();
    return;
  }
  pick.value = currency;
  const c = byCurrency.get(currency);
  const { now, before } = c;
  const or = nowPartial ? ' or more' : '';
  status.textContent =
    `Compared with the ${days} ${days === 1 ? 'day' : 'days'} before` +
    (beforePartial ? ' · stopped after 300 transactions' : '') +
    (codes.length > 1 ? ` · ${codes.length} currencies` : '');

  const partial = nowPartial || beforePartial;
  $('v-sales').textContent = money(now.total, currency) + (nowPartial ? '+' : '');
  change($('c-sales'), now.total, before.total, partial);
  $('v-earned').textContent = money(now.earnings, currency) + (nowPartial ? '+' : '');
  change($('c-earned'), now.earnings, before.earnings, partial);
  $('v-orders').textContent = `${now.count}${or}`;
  change($('c-orders'), now.count, before.count, partial);
  const aov = now.count > 0 ? now.total / now.count : 0;
  const aovBefore = before.count > 0 ? before.total / before.count : 0;
  $('v-aov').textContent = now.count > 0 ? money(aov, currency) : '–';
  change($('c-aov'), aov, aovBefore, nowPartial || before.count === 0);

  drawChart(now.perDay, before.perDay, currency);
  drawTop(c.items, currency);
  drawAdjustments(c, currency);
}

function drawChart(perDay, previous, currency) {
  const highest = Math.max(...perDay, ...previous, 1);
  const width = 300 / perDay.length;
  const svgNs = 'http://www.w3.org/2000/svg';
  const bars = perDay.map((value, i) => {
    const rect = /** @type {SVGElement} */ (document.createElementNS(svgNs, 'rect'));
    const height = Math.max((value / highest) * 58, value > 0 ? 2 : 1);
    rect.setAttribute('x', String(i * width + width * 0.15));
    rect.setAttribute('y', String(60 - height));
    rect.setAttribute('width', String(width * 0.7));
    rect.setAttribute('height', String(height));
    if (i === perDay.length - 1) rect.setAttribute('class', 'today');
    return rect;
  });
  const line = /** @type {SVGElement} */ (document.createElementNS(svgNs, 'polyline'));
  line.setAttribute(
    'points',
    previous.map((v, i) => `${i * width + width / 2},${60 - (v / highest) * 58}`).join(' '),
  );
  chart.replaceChildren(...bars, line);
  const best = perDay.indexOf(Math.max(...perDay));
  chart.setAttribute(
    'aria-label',
    `Sales per day, today last; the dashed line is the period before. Best day: ${money(perDay[best] ?? 0, currency)}, ${perDay.length - 1 - best} days ago.`,
  );
}

function drawTop(items, currency) {
  const ranked = [...items].sort((a, b) => b[1].earnings - a[1].earnings).slice(0, 5);
  const highest = Math.max(...ranked.map(([, e]) => e.earnings), 1);
  if (ranked.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No line items';
    top.replaceChildren(li);
    return;
  }
  top.replaceChildren(
    ...ranked.map(([name, entry]) => {
      const li = document.createElement('li');
      const bar = document.createElement('span');
      bar.className = 'bar';
      bar.style.width = `${Math.max((entry.earnings / highest) * 100, 0)}%`;
      const label = document.createElement('span');
      label.className = 'name';
      label.textContent = name;
      label.title = `${name} · ${entry.quantity} sold`;
      const amount = document.createElement('span');
      amount.className = 'amount';
      amount.textContent = money(entry.earnings, currency);
      li.append(bar, label, amount);
      return li;
    }),
  );
}

function drawAdjustments(c, currency) {
  /** @type {[string, string][]} */
  const rows = [
    ['Refunds', money(c.refund, currency)],
    ['Chargebacks', money(c.chargeback, currency)],
    ['Credits', money(c.credit, currency)],
    ['Sales refunded', String(c.refunded)],
  ];
  if (c.refund + c.chargeback + c.credit === 0) {
    const dt = document.createElement('dt');
    dt.className = 'empty';
    dt.textContent = 'No refunds on these sales';
    adj.replaceChildren(dt);
    return;
  }
  adj.replaceChildren(
    ...rows.flatMap(([k, v]) => {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      return [dt, dd];
    }),
  );
}

pick.addEventListener('change', () => {
  chosen = pick.value;
  render();
  dash.storage.set('currency', chosen).catch((err) => dash.log('not saved:', err?.code ?? err));
});

dash.refresh(1800, load);
dash.onProps(load);
