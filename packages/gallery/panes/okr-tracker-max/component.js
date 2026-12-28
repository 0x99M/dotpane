// OKRs by quarter kept in dash.storage (one key per quarter): key results with a start and a
// target, dated check-ins, a confidence per objective, a chart of the score through the quarter
// against the expected pace, a check-in log, and carry-over of unfinished objectives.
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86_400_000;
const KEEP_QUARTERS = 8;
const MAX_OBJECTIVES = 4;
const MAX_KRS = 4;
const QKEY = /^\d{4}-Q[1-4]$/u;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const CONF = { on: 'On track', risk: 'At risk', off: 'Off track' };

const $ = (id) => document.getElementById(id);
const list = $('list');
const chart = $('chart');
const editButton = $('edit');
const titleInput = /** @type {HTMLInputElement} */ ($('title'));
const prevButton = /** @type {HTMLButtonElement} */ ($('prev'));
const nextButton = /** @type {HTMLButtonElement} */ ($('next'));

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDay = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const num = (v, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const pct = (p) => `${String(Math.round(p * 100))}%`;
const fmt = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 });
const fmtDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const fmtMonth = new Intl.DateTimeFormat('en-GB', { month: 'short' });

const qKey = (d) => `${String(d.getFullYear())}-Q${String(Math.floor(d.getMonth() / 3) + 1)}`;
function qRange(key) {
  const [y, q] = key.split('-Q').map(Number);
  return {
    start: new Date(y, (q - 1) * 3, 1),
    end: new Date(y, q * 3, 1),
    label: `Q${String(q)} ${String(y)}`,
  };
}
const shiftQ = (key, by) => {
  const { start } = qRange(key);
  return qKey(new Date(start.getFullYear(), start.getMonth() + by * 3, 1));
};

// Key result helpers. The value is the latest check-in on or before `upto`, else the start.
function valueOf(kr, upto = '9999-12-31') {
  let v = kr.start;
  for (const c of kr.checkins) if (c.d <= upto) v = c.v;
  return v;
}
function progress(kr, upto) {
  const v = valueOf(kr, upto);
  if (kr.target === kr.start) return v === kr.target ? 1 : 0;
  return Math.min(1, Math.max(0, (v - kr.start) / (kr.target - kr.start)));
}
const score = (o, upto) =>
  o.krs.length === 0 ? 0 : o.krs.reduce((s, k) => s + progress(k, upto), 0) / o.krs.length;
function overall(objs, upto) {
  const scored = objs.filter((o) => o.krs.length > 0);
  return scored.length ? scored.reduce((s, o) => s + score(o, upto), 0) / scored.length : 0;
}

function cleanQuarter(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((o) => o && typeof o.title === 'string')
    .slice(0, MAX_OBJECTIVES)
    .map((o) => ({
      id: num(o.id, Math.random()),
      title: o.title.slice(0, 80),
      conf: o.conf in CONF ? o.conf : 'on',
      krs: (Array.isArray(o.krs) ? o.krs : [])
        .filter((k) => k && typeof k.name === 'string')
        .slice(0, MAX_KRS)
        .map((k) => ({
          id: num(k.id, Math.random()),
          name: k.name.slice(0, 60),
          start: num(k.start),
          target: num(k.target, 1),
          unit: typeof k.unit === 'string' ? k.unit.slice(0, 8) : '',
          checkins: (Array.isArray(k.checkins) ? k.checkins : [])
            .filter((c) => c && typeof c.d === 'string' && DATE.test(c.d))
            .map((c) => ({ d: c.d, v: num(c.v) }))
            .sort((a, b) => a.d.localeCompare(b.d))
            .slice(-92),
        })),
    }));
}

// A first run gets an example quarter with a few check-ins spread over the weeks so far.
function example(key) {
  const { start } = qRange(key);
  const gone = Math.max(0, Math.floor((Date.now() - start.getTime()) / DAY));
  const at = (f) =>
    dayKey(new Date(start.getFullYear(), start.getMonth(), 1 + Math.round(gone * f)));
  const series = (vals) =>
    vals
      .map((v, i) => ({ d: at((i + 1) / vals.length), v }))
      .filter((c, i, all) => i === all.length - 1 || c.d !== all[i + 1].d);
  return [
    {
      id: 1,
      title: 'Make onboarding effortless',
      conf: 'on',
      krs: [
        {
          id: 2,
          name: 'Activation rate',
          start: 22,
          target: 50,
          unit: '%',
          checkins: series([26, 29, 34]),
        },
        {
          id: 3,
          name: 'Time to first pane',
          start: 9,
          target: 3,
          unit: ' min',
          checkins: series([8, 6, 5]),
        },
        {
          id: 4,
          name: 'Customer interviews',
          start: 0,
          target: 12,
          unit: '',
          checkins: series([3, 5, 8]),
        },
      ],
    },
    {
      id: 5,
      title: 'Grow the newsletter',
      conf: 'risk',
      krs: [
        {
          id: 6,
          name: 'Subscribers',
          start: 900,
          target: 2000,
          unit: '',
          checkins: series([980, 1090, 1240]),
        },
        { id: 7, name: 'Issues sent', start: 0, target: 12, unit: '', checkins: series([2, 4, 5]) },
      ],
    },
  ];
}

const thisQ = qKey(new Date());
/** @type {Record<string, any[]>} */
let quarters = {};
try {
  const index = await dash.storage.get('quarters');
  if (index === undefined) quarters[thisQ] = example(thisQ);
  else if (Array.isArray(index))
    for (const key of index
      .filter((k) => typeof k === 'string' && QKEY.test(k))
      .slice(0, KEEP_QUARTERS))
      quarters[key] = cleanQuarter(await dash.storage.get(`q:${key}`));
} catch (err) {
  dash.log('could not read the OKRs:', err.code ?? err);
}
let view = thisQ;
let nextId =
  1 +
  Math.max(
    0,
    ...Object.values(quarters)
      .flat()
      .flatMap((o) => [o.id, ...o.krs.map((k) => k.id)]),
  );
let chosen = quarters[view]?.[0]?.id ?? 0;
let editing = false;
let armed = 0;
// The example quarter is only written once something in it changes.
const dirty = new Set();
let timer;

const objs = () => (quarters[view] ??= []);

// Save a second after the last change; only quarters that changed are written.
function save(key = view) {
  dirty.add(key);
  clearTimeout(timer);
  timer = setTimeout(async () => {
    const keep = Object.keys(quarters)
      .filter((k) => quarters[k].length > 0)
      .sort()
      .slice(-KEEP_QUARTERS);
    const dropped = Object.keys(quarters).filter((k) => !keep.includes(k));
    quarters = Object.fromEntries(Object.entries(quarters).filter(([k]) => keep.includes(k)));
    try {
      for (const k of dropped) await dash.storage.remove(`q:${k}`);
      for (const k of dirty) if (keep.includes(k)) await dash.storage.set(`q:${k}`, quarters[k]);
      dirty.clear();
      await dash.storage.set('quarters', keep);
    } catch (err) {
      dash.log('not saved:', err.code ?? err);
    }
  }, 1000);
}

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}
function button(text, label, onClick, className = '') {
  const b = /** @type {HTMLButtonElement} */ (el('button', className, text));
  b.type = 'button';
  if (label) b.setAttribute('aria-label', label);
  b.addEventListener('click', onClick);
  return b;
}

function timing() {
  const { start, end } = qRange(view);
  const now = Date.now();
  const elapsed = Math.min(
    1,
    Math.max(0, (now - start.getTime()) / (end.getTime() - start.getTime())),
  );
  let text = 'Ended';
  if (now < start.getTime())
    text = `Starts in ${String(Math.ceil((start.getTime() - now) / DAY))} d`;
  else if (now < end.getTime()) text = `${String(Math.ceil((end.getTime() - now) / DAY))} d left`;
  return { elapsed, text };
}

function krRow(o, kr, elapsed) {
  const li = el('li');
  const name = el('span', 'name', kr.name);
  name.title = kr.name;
  const range = el('span', 'range', `${fmt.format(kr.start)} → ${fmt.format(kr.target)}${kr.unit}`);
  const input = /** @type {HTMLInputElement} */ (el('input'));
  input.type = 'number';
  input.step = 'any';
  input.id = `v${String(kr.id)}`;
  input.value = String(valueOf(kr));
  input.disabled = view !== thisQ;
  input.title =
    view === thisQ ? 'Type a new value to check in' : 'Check-ins are for the current quarter';
  input.setAttribute('aria-label', `${kr.name}, current value`);
  input.addEventListener('change', () => {
    const v = Number(input.value);
    if (input.value === '' || !Number.isFinite(v)) return;
    const today = dayKey(new Date());
    kr.checkins = kr.checkins.filter((c) => c.d !== today);
    kr.checkins.push({ d: today, v });
    kr.checkins = kr.checkins.slice(-92);
    chosen = o.id;
    save();
    render(input.id);
  });
  const track = el('div', 'track');
  const p = progress(kr);
  const fill = el('div', p >= 1 ? 'fill done' : p + 0.1 >= elapsed ? 'fill' : 'fill behind');
  fill.style.width = pct(p);
  track.append(fill);
  if (view === thisQ) {
    const pace = el('div', 'pace');
    pace.style.left = pct(elapsed);
    track.append(pace);
  }
  track.title = `${pct(p)} done`;
  li.append(name, range, input);
  if (editing)
    li.append(
      button(
        '×',
        `Remove ${kr.name}`,
        () => {
          o.krs = o.krs.filter((k) => k !== kr);
          save();
          render();
        },
        'x',
      ),
    );
  li.append(track);
  return li;
}

function krForm(o) {
  const f = el('form', 'kr-add');
  const fields = [
    ['Key result', 'text', 'Key result'],
    ['Start', 'number', 'Start value'],
    ['Target', 'number', 'Target value'],
    ['Unit', 'text', 'Unit, such as % or h'],
  ].map(([ph, type, label]) => {
    const i = /** @type {HTMLInputElement} */ (el('input'));
    i.type = type;
    i.placeholder = ph;
    i.setAttribute('aria-label', label);
    if (type === 'number') i.step = 'any';
    else i.maxLength = ph === 'Unit' ? 8 : 60;
    return i;
  });
  const [name, start, target, unit] = fields;
  name.id = `n${String(o.id)}`;
  start.value = '0';
  const add = el('button', '', 'Add');
  f.append(...fields, add);
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const s = Number(start.value || '0');
    const t = Number(target.value);
    if (
      name.value.trim() === '' ||
      target.value === '' ||
      !Number.isFinite(t) ||
      !Number.isFinite(s)
    ) {
      (name.value.trim() === '' ? name : target).focus();
      return;
    }
    o.krs.push({
      id: nextId++,
      name: name.value.trim().slice(0, 60),
      start: s,
      target: t,
      unit: unit.value.trim().slice(0, 8),
      checkins: [],
    });
    save();
    render(name.id);
  });
  return f;
}

function objectiveSection(o, elapsed) {
  const section = el('section');
  section.classList.toggle('chosen', o.id === chosen);
  const head = el('div', 'head');
  const title = button(
    o.title,
    '',
    () => {
      chosen = o.id;
      render(`t${String(o.id)}`);
    },
    'title',
  );
  title.id = `t${String(o.id)}`;
  title.title = `${o.title}: show on the chart`;
  title.setAttribute('aria-pressed', String(o.id === chosen));
  const conf = /** @type {HTMLSelectElement} */ (el('select', `conf ${o.conf}`));
  conf.setAttribute('aria-label', `Confidence for ${o.title}`);
  for (const [value, text] of Object.entries(CONF)) {
    const opt = /** @type {HTMLOptionElement} */ (el('option', '', text));
    opt.value = value;
    conf.append(opt);
  }
  conf.value = o.conf;
  conf.addEventListener('change', () => {
    o.conf = conf.value in CONF ? conf.value : 'on';
    conf.className = `conf ${o.conf}`;
    save();
  });
  const pill = el('span', 'pill', o.krs.length ? pct(score(o)) : '–');
  head.append(title, conf, pill);
  if (editing) {
    const sure = armed === o.id;
    const del = button(
      sure ? 'Delete?' : '×',
      sure ? `Press again to delete ${o.title}` : `Delete ${o.title}`,
      () => {
        if (!sure) {
          armed = o.id;
          render(`d${String(o.id)}`);
          return;
        }
        quarters[view] = objs().filter((x) => x !== o);
        armed = 0;
        save();
        render();
      },
      sure ? 'x danger' : 'x',
    );
    del.id = `d${String(o.id)}`;
    head.append(del);
  }
  const ul = el('ul');
  ul.append(...o.krs.map((kr) => krRow(o, kr, elapsed)));
  section.append(head, ul);
  if (editing && o.krs.length < MAX_KRS) section.append(krForm(o));
  return section;
}

function svg(tag, attrs, text) {
  const e = /** @type {SVGElement} */ (document.createElementNS(SVG, tag));
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

function drawChart() {
  const { start, end } = qRange(view);
  const L = 34;
  const R = 312;
  const T = 10;
  const B = 128;
  const span = end.getTime() - start.getTime();
  const x = (t) => L + ((t - start.getTime()) / span) * (R - L);
  const y = (p) => B - p * (B - T);
  const parts = [];
  for (const p of [0, 0.5, 1]) {
    parts.push(svg('line', { x1: L, x2: R, y1: y(p), y2: y(p), class: 'grid' }));
    parts.push(svg('text', { x: L - 4, y: y(p) + 4, 'text-anchor': 'end' }, pct(p)));
  }
  for (let m = 0; m < 3; m += 1) {
    const d = new Date(start.getFullYear(), start.getMonth() + m, 1);
    parts.push(svg('text', { x: x(d.getTime()) + 3, y: 145 }, fmtMonth.format(d)));
    if (m > 0)
      parts.push(
        svg('line', { x1: x(d.getTime()), x2: x(d.getTime()), y1: T, y2: B, class: 'grid' }),
      );
  }
  parts.push(
    svg('line', {
      x1: x(start.getTime()),
      y1: y(0),
      x2: x(end.getTime()),
      y2: y(1),
      class: 'pace',
    }),
  );
  const now = Date.now();
  const last = Math.min(now, end.getTime() - DAY);
  const objectives = objs();
  const series = (items) => {
    const dates = new Set();
    for (const o of items) for (const k of o.krs) for (const c of k.checkins) dates.add(c.d);
    const pts = [[start.getTime(), overall(items, dayKey(new Date(start.getTime() - DAY)))]];
    for (const d of [...dates].sort()) {
      const t = parseDay(d).getTime();
      if (t >= start.getTime() && t < end.getTime()) pts.push([t, overall(items, d)]);
    }
    if (now >= start.getTime()) pts.push([last, overall(items, dayKey(new Date(last)))]);
    return pts.map(([t, p]) => `${x(t).toFixed(1)},${y(p).toFixed(1)}`).join(' ');
  };
  let label = `Expected pace for ${qRange(view).label}`;
  if (now >= start.getTime() && objectives.some((o) => o.krs.length > 0)) {
    const one = objectives.find((o) => o.id === chosen);
    if (one && one.krs.length > 0) {
      const pts = series([one]);
      parts.push(svg('polyline', { points: pts, class: 'one-under' }));
      parts.push(svg('polyline', { points: pts, class: 'one' }));
    }
    parts.push(svg('polyline', { points: series(objectives), class: 'all' }));
    label = `Overall score ${pct(overall(objectives))} against the expected pace${one ? `; ${one.title} ${pct(score(one))}` : ''}`;
  }
  if (now >= start.getTime() && now < end.getTime())
    parts.push(svg('line', { x1: x(now), x2: x(now), y1: T, y2: B, class: 'today' }));
  chart.setAttribute('aria-label', label);
  chart.replaceChildren(...parts);
}

function drawLog() {
  const rows = [];
  for (const o of objs())
    for (const k of o.krs) {
      let prev = k.start;
      for (const c of k.checkins) {
        rows.push({ d: c.d, text: `${k.name} ${fmt.format(prev)} → ${fmt.format(c.v)}${k.unit}` });
        prev = c.v;
      }
    }
  rows.sort((a, b) => b.d.localeCompare(a.d));
  const log = $('log');
  log.replaceChildren(
    ...rows.slice(0, 10).map((r) => {
      const li = el('li');
      li.append(el('time', '', fmtDay.format(parseDay(r.d))), el('span', '', r.text));
      return li;
    }),
  );
  if (rows.length === 0) log.append(el('li', 'none', 'No check-ins yet.'));
}

function render(focusId) {
  const { elapsed, text } = timing();
  const objectives = objs();
  if (!objectives.some((o) => o.id === chosen)) chosen = objectives[0]?.id ?? 0;
  $('quarter').textContent = qRange(view).label;
  $('score').textContent = objectives.some((o) => o.krs.length)
    ? `${pct(overall(objectives))} · ${text}`
    : text;
  const stored = Object.keys(quarters)
    .filter((k) => quarters[k].length > 0)
    .sort();
  prevButton.disabled = view <= (stored[0] && stored[0] < thisQ ? stored[0] : shiftQ(thisQ, -1));
  nextButton.disabled = view >= shiftQ(thisQ, 1);
  editButton.setAttribute('aria-pressed', String(editing));
  editButton.textContent = editing ? 'Done' : 'Edit';
  $('add').hidden = !editing || objectives.length >= MAX_OBJECTIVES;
  const before = quarters[shiftQ(view, -1)] ?? [];
  const unfinished = before.filter((o) => o.krs.length === 0 || score(o) < 1);
  $('start').hidden = objectives.length > 0;
  $('carry').hidden = unfinished.length === 0;
  $('carry').textContent =
    `Carry over ${String(unfinished.length)} unfinished from ${qRange(shiftQ(view, -1)).label}`;
  $('start-text').textContent =
    editing || unfinished.length === 0
      ? 'Nothing planned for this quarter yet. Press Edit to add objectives.'
      : 'Nothing planned for this quarter yet.';
  list.replaceChildren(...objectives.map((o) => objectiveSection(o, elapsed)));
  drawChart();
  drawLog();
  if (focusId) $(focusId)?.focus();
}

prevButton.addEventListener('click', () => {
  view = shiftQ(view, -1);
  armed = 0;
  render('prev');
});
nextButton.addEventListener('click', () => {
  view = shiftQ(view, 1);
  armed = 0;
  render('next');
});
editButton.addEventListener('click', () => {
  editing = !editing;
  armed = 0;
  render();
});

// Unfinished objectives start the new quarter where they ended, without their check-ins.
$('carry').addEventListener('click', () => {
  const before = quarters[shiftQ(view, -1)] ?? [];
  quarters[view] = before
    .filter((o) => o.krs.length === 0 || score(o) < 1)
    .map((o) => ({
      id: nextId++,
      title: o.title,
      conf: 'on',
      krs: o.krs.map((k) => ({ ...k, id: nextId++, start: valueOf(k), checkins: [] })),
    }));
  save();
  render();
});

$('add').addEventListener('submit', (e) => {
  e.preventDefault();
  const title = titleInput.value.trim();
  if (title === '' || objs().length >= MAX_OBJECTIVES) return;
  const o = { id: nextId++, title: title.slice(0, 80), conf: 'on', krs: [] };
  objs().push(o);
  chosen = o.id;
  titleInput.value = '';
  save();
  render(`n${String(o.id)}`);
});

render();
