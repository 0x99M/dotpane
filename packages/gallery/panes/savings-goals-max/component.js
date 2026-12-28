// Several savings goals with targets and dates and a shared log of deposits in dash.storage. A plan
// splits what you can save each month across the goals by what each needs, projects when each is
// reached with interest, and charts the deposits by month. No network.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const DAY = /^\d{4}-\d{2}-\d{2}/;
let money = new Intl.NumberFormat('en', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});
let tab = 'goals';

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const later = (months) => {
  const d = new Date();
  d.setMonth(d.getMonth() + months);
  return dayKey(d);
};
const num = (text) => Number(String(text ?? '').replace(/[^\d.]/g, ''));
const short = (d) =>
  new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
const monthsUntil = (day) => {
  const now = new Date();
  const end = new Date(`${day}T12:00:00`);
  return (
    (end.getFullYear() - now.getFullYear()) * 12 +
    end.getMonth() -
    now.getMonth() +
    (end.getDate() >= now.getDate() ? 0 : -1)
  );
};

const rawGoals = await dash.storage.get('goals').catch(() => undefined);
/** @type {{ id: string, name: string, target: number, date: string }[]} */
let goals = Array.isArray(rawGoals)
  ? rawGoals
      .filter((g) => g && Number(g.target) > 0 && DAY.test(String(g.date)))
      .slice(0, 8)
      .map((g) => ({
        id: String(g.id ?? Math.random()).slice(0, 20),
        name: String(g.name ?? '').slice(0, 40) || 'Goal',
        target: Number(g.target),
        date: String(g.date).slice(0, 10),
      }))
  : [
      { id: 'g1', name: 'Emergency fund', target: 6000, date: later(12) },
      { id: 'g2', name: 'Holiday', target: 2400, date: later(8) },
    ];
const rawLog = await dash.storage.get('deposits').catch(() => undefined);
/** @type {{ id: string, g: string, d: string, a: number }[]} */
let log = (Array.isArray(rawLog) ? rawLog : [])
  .filter((x) => x && DAY.test(String(x.d)) && Number.isFinite(Number(x.a)) && Number(x.a) !== 0)
  .slice(-1000)
  .map((x) => ({
    id: String(x.id ?? Math.random()).slice(0, 20),
    g: String(x.g ?? ''),
    d: String(x.d).slice(0, 10),
    a: Number(x.a),
  }));
const rawPlan = /** @type {any} */ (await dash.storage.get('plan').catch(() => undefined));
let plan = {
  monthly: Number(rawPlan?.monthly) >= 0 ? Number(rawPlan.monthly) : 600,
  rate: Number(rawPlan?.rate) >= 0 && Number(rawPlan?.rate) <= 20 ? Number(rawPlan.rate) : 3,
};
if (['plan', 'history'].includes(rawPlan?.tab)) tab = rawPlan.tab;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function svg(tag, attrs) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function fail(err) {
  $('error').textContent = `Not saved (${err?.code ?? 'error'})`;
  $('error').hidden = false;
}
const store = {
  goals: () => dash.storage.set('goals', goals).catch(fail),
  log: () => dash.storage.set('deposits', log).catch(fail),
  plan: () => dash.storage.set('plan', { ...plan, tab }).catch(fail),
};

const savedFor = (g) => log.filter((x) => x.g === g.id).reduce((s, x) => s + x.a, 0);

// Each goal's monthly need by its date, what the plan gives it, and the month it is reached.
function project() {
  const rows = goals.map((g) => {
    const saved = savedFor(g);
    const left = Math.max(0, g.target - saved);
    const months = monthsUntil(g.date);
    return { g, saved, left, need: left > 0 ? left / Math.max(1, months) : 0, gets: 0, done: '' };
  });
  const needs = rows.reduce((s, r) => s + r.need, 0);
  const scale = needs > plan.monthly && needs > 0 ? plan.monthly / needs : 1;
  const spare = Math.max(0, plan.monthly - needs);
  const open = rows.filter((r) => r.left > 0).length;
  const r = plan.rate / 100 / 12;
  for (const row of rows) {
    row.gets = row.left > 0 ? row.need * scale + (open ? spare / open : 0) : 0;
    if (row.left <= 0) {
      row.done = 'Reached';
      continue;
    }
    let bal = row.saved;
    let m = 0;
    while (bal < row.g.target && m < 600 && row.gets > 0) {
      bal = bal * (1 + r) + row.gets;
      m++;
    }
    row.done = bal >= row.g.target ? later(m) : '';
  }
  return { rows, needs };
}

function cards(p) {
  const saved = p.rows.reduce((s, r) => s + Math.max(0, r.saved), 0);
  const left = p.rows.reduce((s, r) => s + r.left, 0);
  $('total').textContent = money.format(saved);
  $('left').textContent = money.format(left);
  $('need').textContent = money.format(p.needs);
  const fits = plan.monthly >= p.needs - 0.5;
  $('fit').textContent = `${money.format(plan.monthly)} · ${fits ? 'enough' : 'short'}`;
  $('fit-card').className = fits ? 'good' : 'short';
}

function drawGoals(p) {
  $('goals').replaceChildren(
    ...p.rows.map((row) => {
      const li = el('li');
      const head = el('div', undefined, 'g-head');
      head.append(
        el('b', row.g.name, 'grow'),
        el('span', `${money.format(row.saved)} of ${money.format(row.g.target)}`, 'num'),
      );
      const bar = el('div', undefined, 'bar');
      const fill = el('i');
      fill.style.width = `${Math.max(0, Math.min(100, (row.saved / row.g.target) * 100))}%`;
      bar.append(fill);
      const foot = el('div', undefined, 'g-foot');
      const months = monthsUntil(row.g.date);
      foot.append(
        el(
          'span',
          row.left <= 0
            ? 'Reached'
            : months < 1
              ? `${money.format(row.left)} to go, wanted by ${short(row.g.date)}`
              : `${money.format(row.need)} a month to ${short(row.g.date)}`,
          'sub grow',
        ),
      );
      const amount = el('input');
      amount.inputMode = 'decimal';
      amount.placeholder = 'Amount';
      amount.setAttribute('aria-label', `Amount for ${row.g.name}`);
      const add = el('button', 'Add');
      add.type = 'button';
      const out = el('button', '−', 'x');
      out.type = 'button';
      out.setAttribute('aria-label', `Take out of ${row.g.name}`);
      const put = (sign) => {
        const a = num(amount.value);
        if (!(a > 0)) return amount.focus();
        log.push({
          id: Date.now().toString(36),
          g: row.g.id,
          d: dayKey(new Date()),
          a: (sign * Math.round(a * 100)) / 100,
        });
        log = log.slice(-1000);
        store.log();
        update();
      };
      add.addEventListener('click', () => put(1));
      out.addEventListener('click', () => put(-1));
      amount.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') put(1);
      });
      const remove = el('button', '×', 'x');
      remove.type = 'button';
      remove.setAttribute('aria-label', `Remove goal ${row.g.name}`);
      remove.addEventListener('click', () => {
        if (remove.dataset.sure !== 'yes') {
          remove.dataset.sure = 'yes';
          remove.textContent = 'Remove?';
          return;
        }
        goals = goals.filter((g) => g !== row.g);
        log = log.filter((x) => x.g !== row.g.id);
        store.goals();
        store.log();
        update();
      });
      foot.append(amount, add, out, remove);
      li.append(head, bar, foot);
      return li;
    }),
  );
  if (goals.length === 0)
    $('goals').replaceChildren(el('li', 'Add a goal below: a name, a target and a date.', 'muted'));
  $('new').hidden = goals.length >= 8;
}

function drawPlan(p) {
  const months = p.rows.map((r) =>
    Math.max(monthsUntil(r.g.date), r.done && r.done !== 'Reached' ? monthsUntil(r.done) : 0),
  );
  const span = Math.max(6, ...months) + 1;
  const h = 100 / Math.max(1, p.rows.length);
  const parts = [];
  p.rows.forEach((r, i) => {
    const y = i * h;
    const end = r.done === 'Reached' ? 0 : r.done ? monthsUntil(r.done) : span;
    const want = Math.max(0, monthsUntil(r.g.date));
    parts.push(
      svg('rect', {
        x: 0,
        y: y + h * 0.2,
        width: (Math.max(end, 0.15) / span) * 400,
        height: h * 0.6,
        class: !r.done ? 'late' : end <= want ? 'ok' : 'late',
      }),
      svg('line', {
        x1: (want / span) * 400,
        x2: (want / span) * 400,
        y1: y + h * 0.05,
        y2: y + h * 0.95,
        class: 'want',
      }),
    );
  });
  $('timeline').replaceChildren(...parts);
  $('timeline').setAttribute(
    'aria-label',
    `When each goal is reached on this plan, against the date it is wanted by: ${p.rows.map((r) => `${r.g.name} ${r.done === 'Reached' ? 'reached' : r.done ? short(r.done) : 'not reached'}`).join(', ')}`,
  );
  $('t-mid').textContent = `${Math.round(span / 2)} mo`;
  $('t-end').textContent = `${span} mo`;
  $('plan-rows').replaceChildren(
    ...p.rows.map((r) => {
      const tr = el('tr');
      const late = r.done !== 'Reached' && (!r.done || r.done > r.g.date);
      tr.append(
        el('td', r.g.name),
        el('td', r.left > 0 ? money.format(r.need) : '—'),
        el('td', r.left > 0 ? money.format(r.gets) : '—'),
        el(
          'td',
          r.done === 'Reached' ? 'Reached' : r.done ? short(r.done) : 'Never',
          late ? 'late' : 'ok',
        ),
        el('td', short(r.g.date)),
      );
      return tr;
    }),
  );
}

function drawHistory() {
  const now = new Date();
  const keys = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - 11 + i, 15);
    return dayKey(d).slice(0, 7);
  });
  const sums = keys.map((k) =>
    log.filter((x) => x.d.startsWith(k) && x.a > 0).reduce((s, x) => s + x.a, 0),
  );
  const top = Math.max(1, ...sums);
  const w = 400 / 12;
  $('months').replaceChildren(
    ...sums.map((v, i) =>
      svg('rect', {
        x: i * w + 3,
        y: 98 - (v / top) * 92,
        width: w - 6,
        height: (v / top) * 92,
        class: 'dep',
      }),
    ),
  );
  $('months').setAttribute(
    'aria-label',
    `Money put aside in each of the last 12 months, up to ${money.format(top)}`,
  );
  $('m0').textContent = short(`${keys[0]}-15`);
  $('m1').textContent = short(`${keys[11]}-15`);
  const names = new Map(goals.map((g) => [g.id, g.name]));
  $('log').replaceChildren(
    ...log
      .slice(-60)
      .reverse()
      .map((x) => {
        const li = el('li');
        li.append(
          el(
            'span',
            new Date(`${x.d}T12:00:00`).toLocaleDateString('en-GB', {
              day: 'numeric',
              month: 'short',
            }),
            'sub',
          ),
          el('span', names.get(x.g) ?? 'Removed goal', 'grow'),
          el(
            'span',
            `${x.a > 0 ? '+' : '−'}${money.format(Math.abs(x.a))}`,
            `num ${x.a > 0 ? 'in' : 'out'}`,
          ),
        );
        return li;
      }),
  );
  if (log.length === 0) $('log').replaceChildren(el('li', 'No deposits yet.', 'muted'));
}

function update() {
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
  for (const t of ['goals', 'plan', 'history']) $(`panel-${t}`).hidden = t !== tab;
  const p = project();
  cards(p);
  if (tab === 'goals') drawGoals(p);
  if (tab === 'plan') drawPlan(p);
  if (tab === 'history') drawHistory();
}

$('new').addEventListener('submit', (e) => {
  e.preventDefault();
  const target = num($('n-target').value);
  const name = String($('n-name').value).trim().slice(0, 40);
  if (!name || !(target > 0) || !DAY.test($('n-date').value) || goals.length >= 8) return;
  goals.push({ id: Date.now().toString(36), name, target, date: $('n-date').value });
  for (const id of ['n-name', 'n-target']) $(id).value = '';
  $('n-date').value = later(12);
  store.goals();
  update();
});
let planTimer;
for (const id of ['monthly', 'rate'])
  $(id).addEventListener('input', () => {
    plan = { monthly: num($('monthly').value) || 0, rate: Math.min(20, num($('rate').value) || 0) };
    clearTimeout(planTimer);
    planTimer = setTimeout(store.plan, 800);
    update();
  });
$('plan').addEventListener('submit', (e) => e.preventDefault());
for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => {
    tab = t.dataset.tab ?? 'goals';
    store.plan();
    update();
  });

function applyProps(props) {
  /** @type {Intl.NumberFormatOptions} */
  const opts = { style: 'currency', currency: String(props.currency), maximumFractionDigits: 0 };
  try {
    money = new Intl.NumberFormat('en', opts);
  } catch {
    money = new Intl.NumberFormat('en', { ...opts, currency: 'USD' });
  }
  update();
}
$('monthly').value = String(plan.monthly);
$('rate').value = String(plan.rate);
$('n-date').value = later(12);
dash.onProps(applyProps);
applyProps(dash.props);
