// Debts kept in dash.storage, planned two ways: snowball (smallest balance first) against
// avalanche (highest rate first) on one chart, extra-payment what-ifs, and the full schedule.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';
const MAX = 20;
const MAX_MONTHS = 600;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (v, lo, hi) => (Number.isFinite(v) && v >= lo && v <= hi ? v : null);

function clean(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((d) => isObj(d) && typeof d.name === 'string' && d.name.trim() !== '')
    .map((d, i) => ({
      id: Number.isFinite(d.id) ? d.id : i + 1,
      name: d.name.trim().slice(0, 30),
      balance: num(d.balance, 0, 1e9) ?? 0,
      rate: num(d.rate, 0, 100) ?? 0,
      min: num(d.min, 0, 1e8) ?? 0,
    }))
    .slice(0, MAX);
}

async function read(key) {
  try {
    return await dash.storage.get(key);
  } catch (err) {
    dash.log(`could not read ${key}:`, err.code ?? err);
    return undefined;
  }
}

let props = dash.props;
let debts = clean(await read('debts'));
/** @type {any} */
const stored = await read('plan');
let extra = isObj(stored) ? (num(stored.extra, 0, 1e6) ?? 0) : 0;
let method = isObj(stored) && stored.method === 'snowball' ? 'snowball' : 'avalanche';
let view = debts.length === 0 ? 'debts' : 'plan';
let editing = 0;
const timers = {};

function save(key, value) {
  clearTimeout(timers[key]);
  timers[key] = setTimeout(() => {
    dash.storage.set(key, value).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function money(n, cents = false) {
  const currency = String(props.currency ?? 'USD');
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency,
      maximumFractionDigits: cents ? 2 : 0,
      minimumFractionDigits: cents ? 2 : 0,
    }).format(n);
  } catch {
    return `${n.toFixed(cents ? 2 : 0)} ${currency}`;
  }
}
function short(n) {
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency: String(props.currency ?? 'USD'),
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(n);
  } catch {
    return String(Math.round(n));
  }
}
const fmtMonth = new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric' });
const fmtShortMonth = new Intl.DateTimeFormat('en-GB', { month: 'short', year: '2-digit' });
const monthAfter = (n) => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth() + n, 1);
};

function budgetOf() {
  const mins = debts.reduce((s, d) => s + d.min, 0);
  const b = Number(props.budget);
  return {
    mins,
    base: Math.max(Number.isFinite(b) ? b : 0, mins),
    short: Number.isFinite(b) && b < mins,
  };
}

// Month by month: interest, then minimums, then the rest to debts in the method's order.
function simulate(snowball, monthly) {
  const bal = debts.map((d) => d.balance);
  const paidOff = debts.map((d) => (d.balance <= 0 ? 0 : null));
  const totals = [bal.reduce((a, b) => a + b, 0)];
  const rows = [];
  let interest = 0;
  let month = 0;
  while (bal.some((b) => b > 0.005) && month < MAX_MONTHS) {
    month += 1;
    let monthInterest = 0;
    debts.forEach((d, i) => {
      if (bal[i] <= 0) return;
      const add = (bal[i] * d.rate) / 1200;
      bal[i] += add;
      monthInterest += add;
    });
    interest += monthInterest;
    let pool = monthly;
    debts.forEach((d, i) => {
      const pay = Math.min(d.min, bal[i], pool);
      bal[i] -= pay;
      pool -= pay;
    });
    const order = debts
      .map((d, i) => i)
      .filter((i) => bal[i] > 0.005)
      .sort((a, b) =>
        snowball
          ? bal[a] - bal[b] || debts[b].rate - debts[a].rate
          : debts[b].rate - debts[a].rate || bal[a] - bal[b],
      );
    for (const i of order) {
      const pay = Math.min(pool, bal[i]);
      bal[i] -= pay;
      pool -= pay;
    }
    bal.forEach((b, i) => {
      if (b <= 0.005) {
        bal[i] = 0;
        if (paidOff[i] === null) paidOff[i] = month;
      }
    });
    const left = bal.reduce((a, b) => a + b, 0);
    totals.push(left);
    rows.push({ month, paid: monthly - pool, interest: monthInterest, left, each: [...bal] });
  }
  return { months: month, interest, paidOff, totals, rows, stuck: bal.some((b) => b > 0.005) };
}

function svgEl(tag, attrs, text) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}
/** @returns {any} */
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function renderChart(a, s, base) {
  const w = 460;
  const h = 200;
  const left = 46;
  const bottom = 18;
  const months = Math.max(1, a.months, s.months, base ? base.months : 0);
  const top = Math.max(1, ...a.totals);
  const x = (m) => left + (m / months) * (w - left - 6);
  const y = (v) => 8 + (1 - v / top) * (h - bottom - 8);
  const path = (totals) =>
    totals.map((v, m) => `${m === 0 ? 'M' : 'L'}${x(m).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const nodes = [];
  for (const f of [0, 0.5, 1]) {
    nodes.push(svgEl('line', { class: 'grid', x1: left, x2: w, y1: y(top * f), y2: y(top * f) }));
    nodes.push(
      svgEl('text', { x: left - 4, y: y(top * f) + 4, 'text-anchor': 'end' }, short(top * f)),
    );
  }
  const steps = months <= 24 ? 6 : 12 * Math.ceil(months / 60);
  for (let m = 0; m <= months; m += steps)
    nodes.push(
      svgEl(
        'text',
        { x: x(m), y: h - 4, 'text-anchor': 'middle' },
        fmtShortMonth.format(monthAfter(m)),
      ),
    );
  if (base) nodes.push(svgEl('path', { class: 'base', d: path(base.totals) }));
  nodes.push(
    svgEl('path', { class: 'a', d: path(a.totals) }),
    svgEl('path', { class: 's', d: path(s.totals) }),
  );
  const svg = $('chart');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.replaceChildren(...nodes);
  svg.setAttribute(
    'aria-label',
    `What you owe over time: avalanche clears it in ${a.months} months, snowball in ${s.months} months`,
  );
}

function freeText(r) {
  if (r.stuck) return 'Never';
  return fmtMonth.format(monthAfter(r.months));
}

function renderPlan() {
  const { base } = budgetOf();
  const a = simulate(false, base + extra);
  const s = simulate(true, base + extra);
  const chosen = method === 'snowball' ? s : a;
  const noExtra = extra > 0 ? simulate(method === 'snowball', base) : null;
  renderChart(a, s, noExtra);
  $('extraval').textContent = `${money(extra)} · ${money(base + extra)} a month in all`;
  const rows = [
    { name: 'Avalanche', r: a },
    { name: 'Snowball', r: s },
  ];
  const best = a.interest <= s.interest ? 'Avalanche' : 'Snowball';
  $('cmp').replaceChildren(
    ...rows.map(({ name, r }) => {
      const tr = el('tr', name === best && !r.stuck ? 'best' : '');
      tr.append(
        el('td', '', name),
        el('td', '', freeText(r)),
        el('td', '', r.stuck ? '–' : money(r.interest)),
      );
      return tr;
    }),
  );
  if (noExtra && !chosen.stuck) {
    const months = noExtra.stuck ? null : noExtra.months - chosen.months;
    const saved = noExtra.interest - chosen.interest;
    $('saves').textContent =
      months === null
        ? `With ${money(extra)} more a month the debts are paid off by ${freeText(chosen)}; without it, never.`
        : `${money(extra)} more a month: debt-free ${months} month${months === 1 ? '' : 's'} sooner, ${money(saved)} less interest.`;
  } else
    $('saves').textContent = chosen.stuck
      ? 'At this budget the debts are never paid off. Add an extra payment.'
      : `Slide to try paying more each month. ${method === 'snowball' ? 'Snowball' : 'Avalanche'}: debt-free ${freeText(chosen)}.`;
  const order = debts
    .map((d, i) => ({ d, at: chosen.paidOff[i] }))
    .sort((p, q) => (p.at ?? 1e9) - (q.at ?? 1e9));
  $('order').replaceChildren(
    ...order.map(({ d, at }) => {
      const li = el('li');
      li.append(
        el('span', 'nm', d.name),
        el(
          'span',
          'at',
          at === null ? 'Never' : at === 0 ? 'Paid' : fmtMonth.format(monthAfter(at)),
        ),
      );
      return li;
    }),
  );
}

function renderSched() {
  const { base } = budgetOf();
  const r = simulate(method === 'snowball', base + extra);
  const each = debts.length <= 4;
  const head = el('tr');
  head.append(
    el('th', '', 'Month'),
    el('th', '', 'Paid'),
    el('th', '', 'Interest'),
    el('th', '', 'Left'),
  );
  if (each) for (const d of debts) head.append(el('th', '', d.name));
  $('shead').replaceChildren(head);
  const rows = r.rows.slice(0, 120).map((row) => {
    const tr = el('tr');
    tr.append(
      el('td', '', fmtMonth.format(monthAfter(row.month))),
      el('td', '', money(row.paid)),
      el('td', '', money(row.interest)),
      el('td', '', money(row.left)),
    );
    if (each) for (const b of row.each) tr.append(el('td', '', b > 0 ? money(b) : '✓'));
    return tr;
  });
  if (r.rows.length > 120) {
    const tr = el('tr');
    const td = el('td', '', `…and ${r.rows.length - 120} more months`);
    td.colSpan = 4;
    tr.append(td);
    rows.push(tr);
  }
  if (rows.length === 0) {
    const tr = el('tr');
    const td = el('td', '', 'Add debts to see the schedule.');
    td.colSpan = 4;
    tr.append(td);
    rows.push(tr);
  }
  $('sbody').replaceChildren(...rows);
}

function renderDebts() {
  const items = debts.map((d) => {
    const li = el('li');
    const b = el('button');
    b.type = 'button';
    b.setAttribute('aria-current', String(d.id === editing));
    b.append(
      el('span', 'nm', d.name),
      el('span', 'bal', money(d.balance)),
      el('span', 'meta', `${d.rate}% a year · ${money(d.min, true)} minimum`),
    );
    b.addEventListener('click', () => {
      editing = d.id;
      fill(d);
      render();
      $('name').focus();
    });
    li.append(b);
    return li;
  });
  if (items.length === 0) items.push(el('li', 'note', 'No debts yet. Add one with the form.'));
  $('dlist').replaceChildren(...items);
  const d = debts.find((x) => x.id === editing);
  $('ftitle').textContent = d ? `Edit ${d.name}` : 'Add a debt';
  $('submit').textContent = d ? 'Save' : 'Add';
  $('cancel').hidden = !d;
  $('del').hidden = !d;
}

function fill(d) {
  $('name').value = d?.name ?? '';
  $('balance').value = d ? String(d.balance) : '';
  $('rate').value = d ? String(d.rate) : '';
  $('min').value = d ? String(d.min) : '';
}

function render() {
  for (const b of document.querySelectorAll('.tabs button'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-view') === view));
  for (const b of document.querySelectorAll('.method button'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-method') === method));
  $('v-plan').hidden = view !== 'plan';
  $('v-sched').hidden = view !== 'sched';
  $('v-debts').hidden = view !== 'debts';
  const { mins, short } = budgetOf();
  const warn = [];
  if (debts.length === 0 && view !== 'debts')
    warn.push('Add your debts on the Debts tab to see a plan.');
  if (debts.length > 0 && short)
    warn.push(`The budget is below the minimums; planned with ${money(mins)} a month.`);
  $('warn').hidden = warn.length === 0;
  $('warn').textContent = warn.join(' ');
  $('extra').value = String(extra);
  if (view === 'plan') renderPlan();
  else if (view === 'sched') renderSched();
  else renderDebts();
}

for (const b of document.querySelectorAll('.tabs button'))
  b.addEventListener('click', () => {
    view = b.getAttribute('data-view') ?? 'plan';
    render();
  });
for (const b of document.querySelectorAll('.method button'))
  b.addEventListener('click', () => {
    method = b.getAttribute('data-method') === 'snowball' ? 'snowball' : 'avalanche';
    save('plan', { extra, method });
    render();
  });
$('extra').addEventListener('input', () => {
  extra = num(Number($('extra').value), 0, 1e6) ?? 0;
  save('plan', { extra, method });
  renderPlan();
});

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const data = {
    name: String($('name').value).trim().slice(0, 30),
    balance: num(Number($('balance').value), 0, 1e9),
    rate: num(Number($('rate').value), 0, 100),
    min: num(Number($('min').value), 0, 1e8),
  };
  if (data.name === '' || data.balance === null || data.rate === null || data.min === null) return;
  const d = debts.find((x) => x.id === editing);
  if (d) Object.assign(d, data);
  else if (debts.length < MAX)
    debts.push({ id: Math.max(0, ...debts.map((x) => x.id)) + 1, ...data });
  save('debts', debts);
  editing = 0;
  fill(undefined);
  render();
  $('name').focus();
});
$('cancel').addEventListener('click', () => {
  editing = 0;
  fill(undefined);
  render();
  $('name').focus();
});
$('del').addEventListener('click', () => {
  const b = $('del');
  if (b.dataset.armed !== '1') {
    b.dataset.armed = '1';
    b.textContent = 'Sure?';
    setTimeout(() => {
      b.dataset.armed = '';
      b.textContent = 'Delete';
    }, 3000);
    return;
  }
  b.dataset.armed = '';
  b.textContent = 'Delete';
  debts = debts.filter((x) => x.id !== editing);
  editing = 0;
  fill(undefined);
  save('debts', debts);
  render();
});

dash.onProps((p) => {
  props = p;
  render();
});
render();
