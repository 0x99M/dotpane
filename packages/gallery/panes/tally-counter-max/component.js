// Up to eight counters in dash.storage. Each press also goes into that day's total, kept for 90
// days, and the chosen counter's last 30 days are drawn as bars.
const SVG = 'http://www.w3.org/2000/svg';
const MAX_COUNTERS = 8;
const KEEP_DAYS = 90; // 8 counters × 90 days stays near 12 KB
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const $ = (id) => document.getElementById(id);
const field = (id) => /** @type {HTMLInputElement} */ (document.getElementById(id));

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const fmt = new Intl.NumberFormat('en-GB');
const fmtDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const signed = (n) => (n > 0 ? `+${fmt.format(n)}` : fmt.format(n));

function clean(value) {
  const counters = [];
  const days = {};
  if (!isObj(value) || !Array.isArray(value.counters)) return { counters, days };
  for (const c of value.counters) {
    if (!isObj(c) || !Number.isFinite(c.id) || typeof c.name !== 'string') continue;
    const name = c.name.trim().slice(0, 40);
    if (name === '' || counters.length >= MAX_COUNTERS) continue;
    counters.push({ id: c.id, name, count: Number.isFinite(c.count) ? c.count : 0 });
    const d = isObj(value.days) && isObj(value.days[c.id]) ? value.days[c.id] : {};
    days[c.id] = Object.fromEntries(
      Object.entries(d).filter(([k, n]) => DATE.test(k) && Number.isFinite(n)),
    );
  }
  return { counters, days };
}

let data = { counters: [], days: {} };
try {
  data = clean(await dash.storage.get('data'));
} catch (err) {
  dash.log('could not read the counters:', err.code ?? err);
}
if (data.counters.length === 0) {
  const names = Array.isArray(dash.props.counters) ? dash.props.counters : [];
  data.counters = [...new Set(names.map((n) => String(n).trim().slice(0, 40)).filter(Boolean))]
    .slice(0, MAX_COUNTERS)
    .map((name, i) => ({ id: i + 1, name, count: 0 }));
  for (const c of data.counters) data.days[c.id] = {};
}
let chosen = data.counters[0]?.id ?? 0;
let timer;
let armed = '';
let armTimer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const oldest = dayKey(addDays(today(), -KEEP_DAYS));
    for (const id of Object.keys(data.days))
      data.days[id] = Object.fromEntries(
        Object.entries(data.days[id]).filter(([k, n]) => k >= oldest && n !== 0),
      );
    dash.storage.set('data', data).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const dayTotal = (id, d) => data.days[id]?.[dayKey(d)] ?? 0;

function press(c, by) {
  chosen = c.id; // the chart follows the counter you press
  c.count = Math.max(-1e9, Math.min(1e9, c.count + by));
  const key = dayKey(new Date());
  data.days[c.id] ??= {};
  data.days[c.id][key] = (data.days[c.id][key] ?? 0) + by;
  save();
}

function renderList(focusId) {
  /** @type {HTMLElement | undefined} */
  let focus;
  const now = today();
  $('counters').replaceChildren(
    ...data.counters.map((c) => {
      const li = document.createElement('li');
      li.className = c.id === chosen ? 'on' : '';
      const pick = document.createElement('button');
      pick.dataset.dashPrivate = '';
      pick.type = 'button';
      pick.className = 'pick';
      pick.textContent = c.name;
      pick.setAttribute('aria-pressed', String(c.id === chosen));
      pick.addEventListener('click', () => {
        chosen = c.id;
        render(`pick${c.id}`);
      });
      const count = document.createElement('span');
      count.className = 'count';
      count.textContent = fmt.format(c.count);
      const t = dayTotal(c.id, now);
      const todayEl = document.createElement('span');
      todayEl.className = 'today';
      todayEl.textContent = `${signed(t)} today`;
      const minus = document.createElement('button');
      minus.type = 'button';
      minus.className = 'minus';
      minus.textContent = '−';
      minus.setAttribute('aria-label', `${c.name} minus one`);
      minus.addEventListener('click', () => {
        press(c, -1);
        render(`minus${c.id}`);
      });
      const plus = document.createElement('button');
      plus.type = 'button';
      plus.className = 'plus';
      plus.textContent = '+';
      plus.setAttribute('aria-label', `${c.name} plus one`);
      plus.addEventListener('click', () => {
        press(c, 1);
        render(`plus${c.id}`);
      });
      if (focusId === `pick${c.id}`) focus = pick;
      if (focusId === `minus${c.id}`) focus = minus;
      if (focusId === `plus${c.id}`) focus = plus;
      li.append(pick, count, todayEl, minus, plus);
      return li;
    }),
  );
  $('form').hidden = data.counters.length >= MAX_COUNTERS;
  return focus;
}

function stat(label, value) {
  const div = document.createElement('div');
  const dt = document.createElement('dt');
  const dd = document.createElement('dd');
  dt.textContent = label;
  dd.textContent = value;
  div.append(dt, dd);
  return div;
}

function renderMain() {
  const c = data.counters.find((x) => x.id === chosen);
  const svg = $('chart');
  $('reset').hidden = !c;
  $('drop').hidden = !c;
  if (!c) {
    $('title').textContent = 'Add a counter';
    $('stats').replaceChildren();
    svg.replaceChildren();
    return;
  }
  $('title').textContent = c.name;
  $('reset').textContent = armed === 'reset' ? 'Press again' : 'Reset count';
  $('drop').textContent = armed === 'drop' ? 'Press again' : 'Delete';
  const now = today();
  const last30 = Array.from({ length: 30 }, (_, i) => addDays(now, i - 29));
  const values = last30.map((d) => dayTotal(c.id, d));
  const week = values.slice(-7).reduce((a, b) => a + b, 0);
  const avg = values.reduce((a, b) => a + b, 0) / 30;
  let best = null;
  for (const [k, n] of Object.entries(data.days[c.id] ?? {}))
    if (best === null || n > best[1]) best = [k, n];
  const [by, bm, bd] = best ? best[0].split('-').map(Number) : [0, 1, 1];
  $('stats').replaceChildren(
    stat('Today', signed(values[29])),
    stat('Last 7 days', signed(week)),
    stat('Per day (30 d)', avg.toFixed(1)),
    stat(
      'Best day',
      best ? `${fmt.format(best[1])} · ${fmtDay.format(new Date(by, bm - 1, bd))}` : '—',
    ),
  );

  // Bars for the last 30 days; negative days (more − than +) hang below the zero line.
  const W = 300;
  const H = 120;
  const top = 12;
  const bottom = 16;
  const hi = Math.max(1, ...values);
  const lo = Math.min(0, ...values);
  const scale = (H - top - bottom) / (hi - lo);
  const zero = top + hi * scale;
  const bw = W / 30;
  const nodes = [];
  values.forEach((v, i) => {
    const r = document.createElementNS(SVG, 'rect');
    const h = Math.max(Math.abs(v) * scale, v === 0 ? 0 : 1.5);
    r.setAttribute('x', (i * bw + 1).toFixed(1));
    r.setAttribute('y', (v >= 0 ? zero - h : zero).toFixed(1));
    r.setAttribute('width', (bw - 2).toFixed(1));
    r.setAttribute('height', h.toFixed(1));
    r.setAttribute('class', i === 29 ? 'bar now' : 'bar');
    const title = document.createElementNS(SVG, 'title');
    title.textContent = `${fmtDay.format(last30[i])}: ${signed(v)}`;
    r.append(title);
    nodes.push(r);
  });
  const axis = document.createElementNS(SVG, 'line');
  axis.setAttribute('x1', '0');
  axis.setAttribute('x2', String(W));
  axis.setAttribute('y1', zero.toFixed(1));
  axis.setAttribute('y2', zero.toFixed(1));
  axis.setAttribute('class', 'axis');
  nodes.push(axis);
  const label = (x, y, text, anchor) => {
    const t = document.createElementNS(SVG, 'text');
    t.setAttribute('x', String(x));
    t.setAttribute('y', String(y));
    t.setAttribute('text-anchor', anchor);
    t.textContent = text;
    nodes.push(t);
  };
  label(0, 9, `max ${fmt.format(hi)}`, 'start');
  label(0, H - 3, fmtDay.format(last30[0]), 'start');
  label(W, H - 3, 'Today', 'end');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.replaceChildren(...nodes);
  svg.setAttribute(
    'aria-label',
    `${c.name}, daily totals for the last 30 days: ${signed(values.reduce((a, b) => a + b, 0))} in all, ${signed(values[29])} today`,
  );
}

function render(focusId) {
  if (!data.counters.some((c) => c.id === chosen)) chosen = data.counters[0]?.id ?? 0;
  const f = renderList(focusId);
  renderMain();
  f?.focus();
}

// Reset and Delete each need a second press within three seconds.
function arm(which, then) {
  if (armed !== which) {
    armed = which;
    clearTimeout(armTimer);
    armTimer = setTimeout(() => {
      armed = '';
      renderMain();
    }, 3000);
    renderMain();
    return;
  }
  armed = '';
  clearTimeout(armTimer);
  then();
}

$('reset').addEventListener('click', () =>
  arm('reset', () => {
    const c = data.counters.find((x) => x.id === chosen);
    if (c) c.count = 0;
    save();
    render();
    $('reset').focus();
  }),
);
$('drop').addEventListener('click', () =>
  arm('drop', () => {
    data.counters = data.counters.filter((x) => x.id !== chosen);
    data.days = Object.fromEntries(
      Object.entries(data.days).filter(([id]) => Number(id) !== chosen),
    );
    save();
    render();
    $('name').focus();
  }),
);
$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = field('name').value.trim().slice(0, 40);
  if (name === '' || data.counters.length >= MAX_COUNTERS) return;
  const id = Math.max(0, ...data.counters.map((c) => c.id)) + 1;
  data.counters.push({ id, name, count: 0 });
  data.days[id] = {};
  chosen = id;
  field('name').value = '';
  save();
  render(`plus${id}`);
});

function atMidnight() {
  setTimeout(
    () => {
      render();
      atMidnight();
    },
    addDays(new Date(), 1).getTime() - Date.now() + 1000,
  );
}

render();
atMidnight();
