// Several body measurements logged by date in dash.storage: a chart per measurement with a
// 7-entry moving average over 30, 90 or 365 days, a goal each, and a list of entries.
const SVG = 'http://www.w3.org/2000/svg';
const KEEP_DAYS = 400;
const LB = 2.20462;
const IN = 1 / 2.54;
const RANGES = [30, 90, 365];
const $ = (id) => document.getElementById(id);
const dateIn = /** @type {HTMLInputElement} */ ($('date'));
const goalIn = /** @type {HTMLInputElement} */ ($('goal'));
const fmtDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const fmtLong = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

/** @typedef {{ date: string, values: Record<string, number> }} Entry */

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const parseDay = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const positive = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
const one = (n) => (Math.round(n * 10) / 10).toFixed(1);

let names = namesFrom(dash.props);
let imperial = dash.props.units === 'lb and in';
/** @type {Entry[]} */
let entries = [];
/** @type {Record<string, number>} */
let goals = {};
let chosen = names[0] ?? '';
let range = 90;

function namesFrom(props) {
  const raw = Array.isArray(props.measurements) ? props.measurements : [];
  const out = [];
  for (const item of raw) {
    const name = String(item).trim().slice(0, 30);
    if (name !== '' && !out.includes(name)) out.push(name);
  }
  return out.slice(0, 8);
}

// What a measurement is: a weight (kg/lb), a percentage, or a length (cm/in).
const kind = (name) => (/weight/iu.test(name) ? 'mass' : /%/u.test(name) ? 'pct' : 'len');
const unit = (name) =>
  ({ mass: imperial ? 'lb' : 'kg', len: imperial ? 'in' : 'cm', pct: '%' })[kind(name)];
const factor = (name) => ({ mass: imperial ? LB : 1, len: imperial ? IN : 1, pct: 1 })[kind(name)];
const show = (name, v) => v * factor(name);
const store = (name, v) => v / factor(name);
const text = (name, v) => `${one(show(name, v))} ${unit(name)}`;

// A stored date is YYYY-MM-DD or a full ISO time (taken as that local day).
function dateOf(v) {
  if (typeof v !== 'string') return null;
  if (/^\d{4}-\d{2}-\d{2}$/u.test(v)) return v;
  const t = Date.parse(v);
  return Number.isFinite(t) ? dayKey(new Date(t)) : null;
}

function cleanEntries(raw) {
  const byDay = new Map();
  for (const e of Array.isArray(raw) ? raw : []) {
    const date = dateOf(e?.date);
    if (!date || !e.values || typeof e.values !== 'object') continue;
    const values = {};
    for (const [k, v] of Object.entries(e.values)) if (positive(v) !== null) values[k] = v;
    if (Object.keys(values).length > 0)
      byDay.set(date, { date, values: { ...byDay.get(date)?.values, ...values } });
  }
  return [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function cleanGoals(raw) {
  /** @type {Record<string, number>} */
  const out = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw))
    for (const [k, v] of Object.entries(raw)) if (positive(v) !== null) out[k] = v;
  return out;
}

function save() {
  const oldest = dayKey(addDays(new Date(), -KEEP_DAYS));
  entries = entries.filter((e) => e.date >= oldest);
  Promise.all([dash.storage.set('entries', entries), dash.storage.set('goals', goals)]).catch(
    (err) => dash.log('not saved:', err?.code ?? err),
  );
}

function say(message) {
  $('msg').textContent = message;
}

function pills(id, items, isOn, label, pick) {
  const box = $(id);
  const had = box.contains(document.activeElement)
    ? /** @type {HTMLElement} */ (document.activeElement).dataset.key
    : null;
  box.replaceChildren(
    ...items.map((item) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.key = String(item);
      b.textContent = label(item);
      b.setAttribute('aria-pressed', String(isOn(item)));
      b.addEventListener('click', () => pick(item));
      return b;
    }),
  );
  if (had !== null)
    /** @type {HTMLElement | null} */ (
      box.querySelector(`[data-key="${CSS.escape(had)}"]`)
    )?.focus();
}

function stat(label, value) {
  const div = document.createElement('div');
  const dt = document.createElement('dt');
  const dd = document.createElement('dd');
  dt.textContent = label;
  dd.textContent = value;
  dd.title = value;
  div.append(dt, dd);
  return div;
}

function svg(name, attrs, content) {
  const el = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (content !== undefined) el.textContent = content;
  return el;
}

function renderMain() {
  pills(
    'tabs',
    names,
    (n) => n === chosen,
    (n) => n,
    (n) => {
      chosen = n;
      render();
    },
  );
  pills(
    'ranges',
    RANGES,
    (r) => r === range,
    (r) => (r === 365 ? '1 y' : `${r} d`),
    (r) => {
      range = r;
      render();
    },
  );

  // Every entry of the chosen measurement, with the average of the last seven at each point.
  const series = entries
    .filter((e) => positive(e.values[chosen]) !== null)
    .map((e, i, all) => {
      const last = all.slice(Math.max(0, i - 6), i + 1).map((x) => x.values[chosen]);
      return {
        date: e.date,
        v: e.values[chosen],
        avg: last.reduce((a, b) => a + b, 0) / last.length,
      };
    });
  const from = dayKey(addDays(new Date(), -range));
  const shown = series.filter((p) => p.date >= from);
  const goal = positive(goals[chosen]);
  const latest = series.at(-1);
  $('count').textContent = `${shown.length} ${shown.length === 1 ? 'entry' : 'entries'}`;
  goalIn.value = goal === null ? '' : one(show(chosen, goal));
  $('goalLabel').textContent = `Goal (${unit(chosen)})`;

  let change = '–';
  if (shown.length > 1) {
    const d = show(chosen, shown.at(-1).v - shown[0].v);
    change = `${d > 0.05 ? '+' : d < -0.05 ? '−' : '±'}${one(Math.abs(d))} ${unit(chosen)}`;
  }
  let toGo = '–';
  if (goal !== null && latest) {
    const left = Math.abs(show(chosen, latest.v - goal));
    const first = series[0].v;
    const share = first === goal ? 1 : (first - latest.v) / (first - goal);
    toGo =
      left < 0.05 || share >= 1
        ? 'Reached'
        : `${one(left)} ${unit(chosen)} (${Math.max(0, Math.round(share * 100))}%)`;
  }
  $('stats').replaceChildren(
    stat('Latest', latest ? text(chosen, latest.v) : '–'),
    stat(`Change, ${range === 365 ? 'year' : `${range} d`}`, change),
    stat('Goal', goal === null ? 'Not set' : text(chosen, goal)),
    stat('To go', toGo),
  );

  const chart = $('chart');
  const W = 400;
  const left = 36;
  const top = 8;
  const H = 140;
  if (shown.length === 0) {
    chart.replaceChildren(
      svg(
        'text',
        { x: W / 2, y: 85, 'text-anchor': 'middle', class: 'empty' },
        `No ${chosen} entries in this range`,
      ),
    );
    chart.setAttribute('aria-label', `No ${chosen} entries in the last ${range} days`);
    return;
  }
  const vals = shown.flatMap((p) => [p.v, p.avg]);
  if (goal !== null) vals.push(goal);
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  const padY = (hi - lo) * 0.1 || Math.max(hi * 0.02, 0.5);
  lo -= padY;
  hi += padY;
  const start = parseDay(from).getTime();
  const span = Date.now() - start;
  const x = (p) => left + ((parseDay(p.date).getTime() - start) / span) * (W - left - 6);
  const y = (v) => top + H - ((v - lo) / (hi - lo)) * H;
  const nodes = [];
  for (let i = 0; i <= 3; i += 1) {
    const v = lo + ((hi - lo) * i) / 3;
    nodes.push(svg('line', { x1: left, x2: W, y1: y(v), y2: y(v), class: 'grid' }));
    nodes.push(
      svg('text', { x: left - 4, y: y(v) + 3, 'text-anchor': 'end' }, one(show(chosen, v))),
    );
  }
  for (let i = 0; i <= 3; i += 1) {
    const d = new Date(start + (span * i) / 3);
    const anchor = i === 0 ? 'start' : i === 3 ? 'end' : 'middle';
    nodes.push(
      svg(
        'text',
        { x: left + ((W - left - 6) * i) / 3, y: top + H + 16, 'text-anchor': anchor },
        fmtDay.format(d),
      ),
    );
  }
  if (goal !== null)
    nodes.push(svg('line', { x1: left, x2: W, y1: y(goal), y2: y(goal), class: 'goal-line' }));
  const line = (key) => shown.map((p) => `${x(p).toFixed(1)},${y(p[key]).toFixed(1)}`).join(' ');
  nodes.push(svg('polyline', { points: line('v'), class: 'raw' }));
  nodes.push(svg('polyline', { points: line('avg'), class: 'avg' }));
  for (const p of shown) {
    const dot = svg('circle', { cx: x(p), cy: y(p.v), r: shown.length > 60 ? 2 : 3, class: 'dot' });
    dot.append(svg('title', {}, `${fmtLong.format(parseDay(p.date))}: ${text(chosen, p.v)}`));
    nodes.push(dot);
  }
  chart.replaceChildren(...nodes);
  chart.setAttribute(
    'aria-label',
    `${chosen} over the last ${range} days: ${shown.length} entries, latest ${text(chosen, shown.at(-1).v)}, 7-entry average ${text(chosen, shown.at(-1).avg)}${goal === null ? '' : `, goal ${text(chosen, goal)}`}`,
  );
}

function renderFields() {
  const box = $('fields');
  const keep = new Map([...box.querySelectorAll('input')].map((i) => [i.dataset.name, i.value]));
  box.replaceChildren(
    ...names.map((name) => {
      const label = document.createElement('label');
      const span = document.createElement('span');
      span.textContent = `${name} (${unit(name)})`;
      const input = document.createElement('input');
      input.type = 'number';
      input.step = '0.1';
      input.min = '0';
      input.inputMode = 'decimal';
      input.dataset.name = name;
      input.value = keep.get(name) ?? '';
      label.append(span, input);
      return label;
    }),
  );
}

function renderList() {
  $('list').replaceChildren(
    ...entries
      .slice(-60)
      .reverse()
      .map((e) => {
        const li = document.createElement('li');
        const day = document.createElement('span');
        day.className = 'day';
        day.textContent = fmtDay.format(parseDay(e.date));
        const vals = document.createElement('span');
        vals.className = 'vals';
        vals.textContent =
          Object.entries(e.values)
            .filter(([k]) => names.includes(k))
            .map(([k, v]) => `${k} ${one(show(k, v))}`)
            .join(' · ') || 'Other measurements';
        vals.title = vals.textContent;
        const del = document.createElement('button');
        del.type = 'button';
        del.textContent = 'Remove';
        del.setAttribute('aria-label', `Remove the entry for ${fmtLong.format(parseDay(e.date))}`);
        // Two clicks: the first asks, the second removes.
        del.addEventListener('click', () => {
          if (del.dataset.sure !== 'yes') {
            del.dataset.sure = 'yes';
            del.textContent = 'Sure?';
            return;
          }
          entries = entries.filter((x) => x.date !== e.date);
          save();
          say(`Removed ${fmtDay.format(parseDay(e.date))}.`);
          render();
          dateIn.focus();
        });
        li.append(day, vals, del);
        return li;
      }),
  );
}

function render() {
  if (!names.includes(chosen)) chosen = names[0] ?? '';
  if (chosen === '') {
    $('stats').replaceChildren(stat('Measurements', 'Add some in the settings'));
    $('chart').replaceChildren();
    $('chart').setAttribute('aria-label', 'No measurements set up');
  } else renderMain();
  renderFields();
  renderList();
}

// The frame sandbox never fires a form submit, so Enter in a field runs the action instead.
function onEnter(box, action) {
  box.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      action();
    }
  });
}

function saveEntry() {
  const date = dateIn.value;
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) return say('Pick a date.');
  if (date > dayKey(new Date())) return say('The date cannot be in the future.');
  if (date < dayKey(addDays(new Date(), -KEEP_DAYS)))
    return say('Pick a date in the last 400 days.');
  const values = {};
  for (const input of $('fields').querySelectorAll('input')) {
    const v = positive(Number(input.value));
    if (input.value.trim() !== '' && v !== null)
      values[input.dataset.name] = store(input.dataset.name, v);
  }
  if (Object.keys(values).length === 0) return say('Fill in at least one measurement.');
  const old = entries.find((e) => e.date === date);
  entries = [
    ...entries.filter((e) => e.date !== date),
    { date, values: { ...old?.values, ...values } },
  ].sort((a, b) => a.date.localeCompare(b.date));
  for (const input of $('fields').querySelectorAll('input')) input.value = '';
  save();
  say(`Saved ${fmtDay.format(parseDay(date))}.`);
  render();
  return undefined;
}

function setGoal() {
  if (chosen === '') return;
  const v = positive(Number(goalIn.value));
  goals = Object.fromEntries(Object.entries(goals).filter(([k]) => k !== chosen));
  if (goalIn.value.trim() !== '' && v !== null) goals[chosen] = store(chosen, v);
  save();
  say(goals[chosen] ? `Goal set for ${chosen}.` : `Goal cleared for ${chosen}.`);
  render();
}

$('saveBtn').addEventListener('click', saveEntry);
onEnter($('form'), saveEntry);
$('goalBtn').addEventListener('click', setGoal);
onEnter($('goalForm'), setGoal);

try {
  entries = cleanEntries(await dash.storage.get('entries'));
  goals = cleanGoals(await dash.storage.get('goals'));
} catch (err) {
  dash.log('could not read storage:', err?.code ?? err);
}

dash.onProps((props) => {
  names = namesFrom(props);
  imperial = props.units === 'lb and in';
  render();
});
dateIn.value = dayKey(new Date());
dateIn.max = dateIn.value;
render();
