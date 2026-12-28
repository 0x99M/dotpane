// Goals with targets, units and deadlines, kept in dash.storage. Each keeps a daily history of
// its value, milestones with the day they were passed, a chart, and a finish date projected
// from the pace of the last 30 days.
const SVG = 'http://www.w3.org/2000/svg';
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const MAX_GOALS = 6;
const MAX_HISTORY = 180; // 6 goals × 180 points stays far under 64 KB
const LIMIT = 1e9;
const DAY = 86400000;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const fromKey = (k) =>
  new Date(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, Number(k.slice(8)));
const daysBetween = (a, b) => Math.round((fromKey(b).getTime() - fromKey(a).getTime()) / DAY);
const fmt = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 });
const fmtDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const fmtShort = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const amount = (v, min = 0) => {
  const n = Math.round(Number(v) * 100) / 100;
  return v !== '' && Number.isFinite(n) && n >= min && n <= LIMIT ? n : null;
};
const withUnit = (n, g) => `${fmt.format(n)}${g.unit ? ` ${g.unit}` : ''}`;
// Three significant figures, enough for a pace.
const round3 = (n) => Number(n.toPrecision(3));
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function clean(value) {
  if (!Array.isArray(value)) return [];
  const goals = [];
  for (const g of value) {
    if (g === null || typeof g !== 'object') continue;
    const name = str(g.name, 40);
    const target = amount(g.target, 0.01);
    if (name === '' || target === null) continue;
    const history = (Array.isArray(g.history) ? g.history : [])
      .filter((h) => Array.isArray(h) && DATE.test(h[0]) && amount(h[1]) !== null)
      .map((h) => [h[0], amount(h[1])])
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(-MAX_HISTORY);
    const milestones = (Array.isArray(g.milestones) ? g.milestones : [])
      .filter((m) => m !== null && typeof m === 'object' && amount(m.at, 0.01) !== null)
      .map((m) => ({ at: amount(m.at, 0.01), label: str(m.label, 30) }))
      .sort((a, b) => a.at - b.at)
      .slice(0, 8);
    goals.push({
      id: Number.isSafeInteger(g.id) && g.id > 0 ? g.id : goals.length + 1,
      name,
      unit: str(g.unit, 12),
      target,
      deadline: DATE.test(g.deadline) ? g.deadline : '',
      history: history.length ? history : [[dayKey(today()), 0]],
      milestones,
    });
  }
  return goals.slice(0, MAX_GOALS);
}

let goals = [];
try {
  goals = clean(await dash.storage.get('goals'));
} catch (err) {
  dash.log('could not read goals:', err.code ?? err);
}
let selected = goals[0]?.id ?? 0;
let view = 'chart';
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('goals', goals).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const current = (g) => g.history[g.history.length - 1][1];
const goal = () => goals.find((g) => g.id === selected);

// The day's latest value replaces any earlier one that day.
function setValue(g, value) {
  const key = dayKey(today());
  const v = Math.min(Math.max(Math.round(value * 100) / 100, 0), LIMIT);
  const last = g.history[g.history.length - 1];
  if (last[0] === key) last[1] = v;
  else g.history.push([key, v]);
  g.history = g.history.slice(-MAX_HISTORY);
  save();
  render();
}

// Pace per day since the last point at least 30 days old (or the first point).
function projection(g) {
  const now = dayKey(today());
  const cutoff = dayKey(addDays(today(), -30));
  const base = g.history.findLast((h) => h[0] <= cutoff) ?? g.history[0];
  const days = daysBetween(base[0], now);
  const value = current(g);
  const pace = days > 0 ? (value - base[1]) / days : 0;
  if (value >= g.target) return { pace, finish: null, done: true };
  if (pace <= 0) return { pace, finish: null, done: false };
  return { pace, finish: addDays(today(), Math.ceil((g.target - value) / pace)), done: false };
}

function reachedOn(g, at) {
  return g.history.find((h) => h[1] >= at)?.[0] ?? '';
}

function stat(label, value, sub) {
  const div = document.createElement('div');
  const dt = document.createElement('dt');
  const dd = document.createElement('dd');
  dt.textContent = label;
  dd.textContent = value;
  div.append(dt, dd);
  if (sub) {
    const small = document.createElement('small');
    small.textContent = sub;
    div.append(small);
  }
  return div;
}

function svgEl(tag, attrs, text) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}

function renderList(focusId) {
  /** @type {HTMLElement | undefined} */
  let focus;
  const reached = goals.filter((g) => current(g) >= g.target).length;
  $('summary').textContent = goals.length ? `${reached} of ${goals.length} reached` : '';
  $('goals').replaceChildren(
    ...goals.map((g) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(g.id === selected));
      const pct = Math.min(current(g) / g.target, 1);
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = g.name;
      name.dataset.dashPrivate = '';
      const p = document.createElement('span');
      p.className = 'pct';
      p.textContent = pct >= 1 ? 'Done' : `${Math.floor(pct * 100)}%`;
      const track = document.createElement('span');
      track.className = 'track';
      const fill = document.createElement('span');
      fill.className = pct >= 1 ? 'fill done' : 'fill';
      fill.style.width = `${pct * 100}%`;
      track.append(fill);
      b.append(name, p, track);
      b.addEventListener('click', () => {
        selected = g.id;
        render(g.id);
      });
      if (g.id === focusId) focus = b;
      li.append(b);
      return li;
    }),
  );
  $('new').hidden = goals.length >= MAX_GOALS;
  focus?.focus();
}

function renderChart(g, proj) {
  const first = g.history[0][0];
  const now = dayKey(today());
  let end = now;
  const span = Math.max(daysBetween(first, now), 7);
  if (proj.finish) {
    const f = dayKey(proj.finish);
    end = daysBetween(first, f) <= span * 3 ? f : dayKey(addDays(fromKey(first), span * 3));
  }
  if (g.deadline > end && daysBetween(first, g.deadline) <= span * 3) end = g.deadline;
  if (end === first) end = dayKey(addDays(fromKey(first), 7));
  const total = daysBetween(first, end);
  const maxV = Math.max(g.target, ...g.history.map((h) => h[1])) * 1.05;
  const L = 6;
  const R = 394;
  const T = 10;
  const B = 120;
  const x = (k) => L + (daysBetween(first, k) / total) * (R - L);
  const y = (v) => B - (v / maxV) * (B - T);
  const nodes = [
    svgEl('line', { x1: L, x2: R, y1: B, y2: B, class: 'axis' }),
    svgEl('line', { x1: L, x2: R, y1: y(g.target), y2: y(g.target), class: 'target' }),
    svgEl(
      'text',
      { x: L + 2, y: y(g.target) - 4, class: 'lbl' },
      `Target ${withUnit(g.target, g)}`,
    ),
  ];
  for (const m of g.milestones)
    if (m.at < g.target)
      nodes.push(svgEl('line', { x1: L, x2: R, y1: y(m.at), y2: y(m.at), class: 'mile' }));
  if (g.deadline && g.deadline >= first && g.deadline <= end) {
    nodes.push(
      svgEl('line', { x1: x(g.deadline), x2: x(g.deadline), y1: T, y2: B, class: 'deadline' }),
    );
    nodes.push(svgEl('text', { x: x(g.deadline) - 3, y: B - 4, class: 'lbl end' }, 'Deadline'));
  }
  // A step line: a value holds until the next update.
  let d = '';
  g.history.forEach(([k, v], i) => {
    d += i === 0 ? `M${x(k)},${y(v)}` : `H${x(k)}V${y(v)}`;
  });
  d += `H${x(now)}`;
  nodes.push(svgEl('path', { d, class: 'line' }));
  if (proj.finish) {
    const f = dayKey(proj.finish);
    const fx = f <= end ? x(f) : R;
    const fy = f <= end ? y(g.target) : y(current(g) + proj.pace * daysBetween(now, end));
    nodes.push(svgEl('line', { x1: x(now), y1: y(current(g)), x2: fx, y2: fy, class: 'proj' }));
  }
  nodes.push(svgEl('circle', { cx: x(now), cy: y(current(g)), r: 4, class: 'dot' }));
  nodes.push(svgEl('text', { x: L, y: 135, class: 'lbl' }, fmtShort.format(fromKey(first))));
  nodes.push(svgEl('text', { x: R, y: 135, class: 'lbl end' }, fmtShort.format(fromKey(end))));
  const chart = $('chart');
  chart.replaceChildren(...nodes);
  chart.setAttribute(
    'aria-label',
    `${g.name}: ${withUnit(current(g), g)} of ${withUnit(g.target, g)} since ${fmtDate.format(fromKey(first))}` +
      (proj.finish ? `, projected to finish on ${fmtDate.format(proj.finish)}` : ''),
  );
}

function renderDetail() {
  const g = goal();
  $('none').hidden = Boolean(g);
  $('detail').hidden = !g;
  if (!g) return;
  const value = current(g);
  const pct = Math.min(value / g.target, 1);
  $('title').textContent = g.name;
  $('delete').dataset.armed = '';
  $('delete').textContent = 'Delete';
  $('now').textContent = withUnit(value, g);
  $('of').textContent = `of ${withUnit(g.target, g)}`;
  $('fill').style.width = `${pct * 100}%`;
  $('fill').className = pct >= 1 ? 'fill done' : 'fill';

  const proj = projection(g);
  const perWeek = proj.pace * 7;
  const stats = [
    stat('Pace', perWeek > 0 ? `${withUnit(round3(perWeek), g)}/wk` : '–', 'last 30 days'),
  ];
  if (proj.done)
    stats.push(
      stat('Finished', fmtDate.format(fromKey(reachedOn(g, g.target) || dayKey(today())))),
    );
  else
    stats.push(
      stat(
        'Projected finish',
        proj.finish ? fmtDate.format(proj.finish) : '–',
        proj.finish ? '' : 'no progress yet',
      ),
    );
  if (g.deadline) {
    const left = daysBetween(dayKey(today()), g.deadline);
    let sub = left >= 0 ? `${left} days left` : `${-left} days ago`;
    if (!proj.done && proj.finish) {
      const late = Math.round((proj.finish.getTime() - fromKey(g.deadline).getTime()) / DAY);
      sub = late > 0 ? `${late} days late at this pace` : 'on track';
    }
    if (!proj.done && left > 0 && sub !== 'on track')
      sub += ` · needs ${withUnit(round3(((g.target - value) / left) * 7), g)}/wk`;
    stats.push(stat('Deadline', fmtShort.format(fromKey(g.deadline)), sub));
  }
  $('stats').replaceChildren(...stats);
  renderChart(g, proj);

  $('milestones').replaceChildren(
    ...g.milestones.map((m, i) => {
      const li = document.createElement('li');
      const when = reachedOn(g, m.at);
      const mark = document.createElement('span');
      mark.className = when ? 'mark on' : 'mark';
      mark.textContent = when ? '✓' : '';
      const text = document.createElement('span');
      text.className = 'name';
      text.textContent = `${withUnit(m.at, g)}${m.label ? ` · ${m.label}` : ''}`;
      text.dataset.dashPrivate = '';
      const date = document.createElement('span');
      date.className = 'muted';
      date.textContent = when
        ? fmtShort.format(fromKey(when))
        : `${withUnit(Math.max(m.at - value, 0), g)} to go`;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove';
      remove.textContent = '×';
      remove.setAttribute('aria-label', `Delete milestone ${withUnit(m.at, g)}`);
      remove.addEventListener('click', () => {
        g.milestones = g.milestones.filter((_, j) => j !== i);
        save();
        render();
        $('mAt').focus();
      });
      li.append(mark, text, date, remove);
      return li;
    }),
  );
  if (g.milestones.length === 0) {
    const li = document.createElement('li');
    li.className = 'muted';
    li.textContent = 'No milestones yet.';
    $('milestones').append(li);
  }

  const rows = g.history.slice(-12).reverse();
  $('history').replaceChildren(
    ...rows.map(([k, v], i) => {
      const li = document.createElement('li');
      const prev = g.history[g.history.length - 2 - i];
      const date = document.createElement('span');
      date.className = 'name';
      date.textContent = fmtDate.format(fromKey(k));
      const val = document.createElement('span');
      val.textContent = withUnit(v, g);
      const delta = document.createElement('span');
      delta.className = 'muted';
      const diff = prev ? Math.round((v - prev[1]) * 100) / 100 : 0;
      delta.textContent = prev ? `${diff >= 0 ? '+' : '−'}${fmt.format(Math.abs(diff))}` : 'start';
      li.append(date, val, delta);
      return li;
    }),
  );
  for (const b of /** @type {NodeListOf<HTMLElement>} */ (
    document.querySelectorAll('.tabs button')
  ))
    b.setAttribute('aria-pressed', String(b.dataset.view === view));
  $('chartView').hidden = view !== 'chart';
  $('milestonesView').hidden = view !== 'milestones';
  $('historyView').hidden = view !== 'history';
}

function render(focusId) {
  if (!goal()) selected = goals[0]?.id ?? 0;
  renderList(focusId);
  renderDetail();
}

function addGoal() {
  const name = $('gName').value.trim().slice(0, 40);
  const target = amount($('gTarget').value, 0.01);
  if (name === '') return $('gName').focus();
  if (target === null) return $('gTarget').focus();
  if (goals.length >= MAX_GOALS) return;
  const id = Math.max(0, ...goals.map((g) => g.id)) + 1;
  const deadline = DATE.test($('gDeadline').value) ? $('gDeadline').value : '';
  goals.push({
    id,
    name,
    unit: str($('gUnit').value, 12),
    target,
    deadline,
    history: [[dayKey(today()), 0]],
    milestones: [],
  });
  for (const f of ['gName', 'gTarget', 'gUnit', 'gDeadline']) $(f).value = '';
  selected = id;
  save();
  render(id);
}

$('gAdd').addEventListener('click', addGoal);
$('gName').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') addGoal();
});
$('plus').addEventListener('click', () => {
  const g = goal();
  const n = amount($('amount').value, -LIMIT);
  if (!g || n === null) return $('amount').focus();
  setValue(g, current(g) + n);
  $('amount').value = '';
  $('amount').focus();
});
$('set').addEventListener('click', () => {
  const g = goal();
  const n = amount($('amount').value);
  if (!g || n === null) return $('amount').focus();
  setValue(g, n);
  $('amount').value = '';
  $('set').focus();
});
$('amount').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('plus').click();
});
$('mAdd').addEventListener('click', () => {
  const g = goal();
  const at = amount($('mAt').value, 0.01);
  if (!g || at === null) return $('mAt').focus();
  if (g.milestones.length >= 8) return;
  g.milestones = [
    ...g.milestones.filter((m) => m.at !== at),
    { at, label: str($('mLabel').value, 30) },
  ].sort((a, b) => a.at - b.at);
  $('mAt').value = '';
  $('mLabel').value = '';
  save();
  render();
  $('mAt').focus();
});
// Deleting asks once more, since a goal's whole history goes with it.
$('delete').addEventListener('click', () => {
  const b = $('delete');
  if (b.dataset.armed !== 'yes') {
    b.dataset.armed = 'yes';
    b.textContent = 'Delete goal and history?';
    return;
  }
  goals = goals.filter((g) => g.id !== selected);
  save();
  render(goals[0]?.id);
});
for (const b of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.tabs button')))
  b.addEventListener('click', () => {
    view = b.dataset.view ?? 'chart';
    renderDetail();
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
