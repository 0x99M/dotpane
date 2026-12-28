// A training log in dash.storage: today's exercises as sets × reps × weight, each exercise's
// weekly volume over 12 weeks, personal bests, and templates that add a saved workout to today.
// Each month has its own storage key (log-YYYY-MM), kept for a year.
const SVG = 'http://www.w3.org/2000/svg';
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const nameIn = $('name');
const setsIn = $('sets');
const repsIn = $('reps');
const weightIn = $('weight');
const MAX_PER_DAY = 25; // 31 days × 25 entries stays well under 64 KB a month
const MONTHS = 12;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));
const fromKey = (k) =>
  new Date(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, Number(k.slice(8)));
const fmtDay = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const fmtShort = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const fmtNum = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 });
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

function num(value, max, step = 1) {
  const n = Math.round(Number(value) / step) * step;
  return Number.isFinite(n) && n > 0 && n <= max ? n : 0;
}

function cleanEntry(e) {
  if (e === null || typeof e !== 'object') return null;
  const name = typeof e.name === 'string' ? e.name.trim().slice(0, 40) : '';
  const sets = num(e.sets, 99);
  const reps = num(e.reps, 999);
  if (name === '' || sets === 0 || reps === 0) return null;
  return { name, sets, reps, weight: num(e.weight, 2000, 0.5) };
}

function cleanDays(value) {
  const out = {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [day, entries] of Object.entries(value))
    if (DATE.test(day) && Array.isArray(entries))
      out[day] = entries.map(cleanEntry).filter(Boolean).slice(0, MAX_PER_DAY);
  return out;
}

function cleanTemplates(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((t) => t !== null && typeof t === 'object' && typeof t.name === 'string')
    .map((t) => ({
      name: t.name.trim().slice(0, 30),
      entries: (Array.isArray(t.entries) ? t.entries : [])
        .map(cleanEntry)
        .filter(Boolean)
        .slice(0, 15),
    }))
    .filter((t) => t.name !== '' && t.entries.length > 0)
    .slice(0, 10);
}

let unit = dash.props.unit === 'lb' ? 'lb' : 'kg';
let suggestions = Array.isArray(dash.props.exercises) ? dash.props.exercises.map(String) : [];
const log = {}; // day → entries, all months together
let templates = [];
let view = 'volume';
let picked = '';
const dirty = new Set(); // months changed since the last save
let templatesChanged = false;
let timer;

// Read the last twelve months and drop older ones, so storage never holds more than 13 keys.
try {
  const oldest = dayKey(new Date(today().getFullYear(), today().getMonth() - MONTHS + 1, 1)).slice(
    0,
    7,
  );
  const keys = (await dash.storage.keys()).filter((k) => /^log-\d{4}-\d{2}$/u.test(k));
  for (const k of keys.filter((k) => k.slice(4) < oldest)) await dash.storage.remove(k);
  const months = await Promise.all(
    keys.filter((k) => k.slice(4) >= oldest).map((k) => dash.storage.get(k)),
  );
  for (const m of months) Object.assign(log, cleanDays(m));
  templates = cleanTemplates(await dash.storage.get('templates'));
} catch (err) {
  dash.log('could not read the log:', err.code ?? err);
}

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    for (const month of dirty) {
      const days = Object.fromEntries(
        Object.entries(log).filter(([d, e]) => d.startsWith(month) && e.length > 0),
      );
      const write =
        Object.keys(days).length > 0
          ? dash.storage.set(`log-${month}`, days)
          : dash.storage.remove(`log-${month}`);
      write.catch((err) => dash.log('not saved:', err.code ?? err));
    }
    dirty.clear();
    if (templatesChanged) {
      templatesChanged = false;
      dash.storage
        .set('templates', templates)
        .catch((err) => dash.log('not saved:', err.code ?? err));
    }
  }, 1000);
}

function setDay(key, entries) {
  log[key] = entries;
  dirty.add(key.slice(0, 7));
  save();
}

const describe = (e) =>
  `${e.sets} × ${e.reps}${e.weight > 0 ? ` · ${fmtNum.format(e.weight)} ${unit}` : ''}`;
const allNames = () => {
  const seen = new Map();
  for (const day of Object.keys(log).sort().reverse())
    for (const e of log[day])
      if (!seen.has(e.name.toLowerCase())) seen.set(e.name.toLowerCase(), e.name);
  return [...seen.values()];
};
const weighted = (name) =>
  Object.values(log).some((d) => d.some((e) => same(e.name, name) && e.weight > 0));
const volumeOf = (e, byWeight) => (byWeight ? e.sets * e.reps * e.weight : e.sets * e.reps);

// Heaviest weight before a day, to mark a new personal best as it is logged.
function heaviestBefore(name, day) {
  let best = 0;
  for (const [d, entries] of Object.entries(log))
    if (d < day) for (const e of entries) if (same(e.name, name)) best = Math.max(best, e.weight);
  return best;
}

function addEntries(list) {
  const key = dayKey(today());
  const entries = [...(log[key] ?? []), ...list].slice(0, MAX_PER_DAY);
  setDay(key, entries);
}

function add() {
  const entry = cleanEntry({
    name: nameIn.value,
    sets: setsIn.value,
    reps: repsIn.value,
    weight: weightIn.value,
  });
  if (!entry) return nameIn.focus();
  addEntries([entry]);
  if (picked === '') picked = entry.name;
  nameIn.value = '';
  render();
  nameIn.focus();
}

function renderToday() {
  const now = today();
  const key = dayKey(now);
  const entries = log[key] ?? [];
  $('day').textContent = `Today · ${fmtDay.format(now)}`;
  weightIn.placeholder = unit;
  const sets = entries.reduce((sum, e) => sum + e.sets, 0);
  $('total').textContent = entries.length > 0 ? `${entries.length} logged · ${sets} sets` : '';
  $('empty').hidden = entries.length > 0;
  const names = [...new Set([...suggestions, ...allNames()])].slice(0, 50);
  $('names').replaceChildren(
    ...names.map((n) => {
      const option = document.createElement('option');
      option.value = n;
      return option;
    }),
  );
  $('list').replaceChildren(
    ...entries.map((e, i) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.dataset.dashPrivate = '';
      name.className = 'name';
      name.textContent = e.name;
      const before = heaviestBefore(e.name, key);
      const earlierToday = entries
        .slice(0, i)
        .some((o) => same(o.name, e.name) && o.weight >= e.weight);
      if (e.weight > 0 && e.weight > before && before > 0 && !earlierToday) {
        const pb = document.createElement('span');
        pb.className = 'pb';
        pb.textContent = 'PB';
        pb.title = `Heaviest yet, up from ${fmtNum.format(before)} ${unit}`;
        name.append(pb);
      }
      const detail = document.createElement('span');
      detail.className = 'detail';
      detail.textContent = describe(e);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove';
      remove.textContent = '×';
      remove.setAttribute('aria-label', `Remove ${e.name} ${describe(e)}`);
      remove.addEventListener('click', () => {
        setDay(
          key,
          entries.filter((_, j) => j !== i),
        );
        render();
        nameIn.focus();
      });
      li.append(name, detail, remove);
      return li;
    }),
  );
}

function svgEl(tag, attrs, text) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}

function renderVolume() {
  const names = allNames();
  if (!names.some((n) => same(n, picked))) picked = names[0] ?? '';
  const select = $('pick');
  select.replaceChildren(
    ...names.map((n) => {
      const option = document.createElement('option');
      option.value = n;
      option.textContent = n;
      option.selected = same(n, picked);
      return option;
    }),
  );
  select.disabled = names.length === 0;
  const chart = $('chart');
  if (picked === '') {
    $('volText').textContent = 'Log an exercise to see its weekly volume.';
    chart.replaceChildren();
    return;
  }
  const byWeight = weighted(picked);
  const label = byWeight ? unit : 'reps';
  const thisWeek = mondayOf(today());
  const weeks = Array.from({ length: 12 }, (_, i) => addDays(thisWeek, (i - 11) * 7));
  const totals = weeks.map(() => 0);
  for (const [d, entries] of Object.entries(log)) {
    const i = Math.round((mondayOf(fromKey(d)).getTime() - weeks[0].getTime()) / (7 * 86400000));
    if (i >= 0 && i < 12)
      for (const e of entries) if (same(e.name, picked)) totals[i] += volumeOf(e, byWeight);
  }
  const max = Math.max(...totals, 1);
  const done = totals.slice(0, 11).filter((t) => t > 0);
  const avg = done.length ? done.reduce((a, b) => a + b, 0) / done.length : 0;
  $('volText').textContent =
    `This week ${fmtNum.format(totals[11])} ${label}` +
    (avg > 0 ? ` · average of active weeks ${fmtNum.format(Math.round(avg))} ${label}` : '');
  const left = 4;
  const bottom = 132;
  const height = 112;
  const step = (360 - left) / 12;
  const nodes = [svgEl('line', { x1: left, x2: 360, y1: bottom, y2: bottom, class: 'axis' })];
  nodes.push(svgEl('text', { x: left, y: 10, class: 'lbl' }, `${fmtNum.format(max)} ${label}`));
  totals.forEach((t, i) => {
    const h = (t / max) * height;
    const bar = svgEl('rect', {
      x: left + i * step + 3,
      y: bottom - h,
      width: step - 6,
      height: Math.max(h, 0),
      rx: 3,
      class: i === 11 ? 'bar now' : 'bar',
    });
    bar.append(
      svgEl('title', {}, `Week of ${fmtShort.format(weeks[i])}: ${fmtNum.format(t)} ${label}`),
    );
    nodes.push(bar);
    if (i % 3 === 2 || i === 11)
      nodes.push(
        svgEl(
          'text',
          {
            x: i === 11 ? 360 : left + i * step + step / 2,
            y: 146,
            class: i === 11 ? 'lbl end' : 'lbl mid',
          },
          i === 11 ? 'This week' : fmtShort.format(weeks[i]),
        ),
      );
  });
  chart.replaceChildren(...nodes);
  chart.setAttribute(
    'aria-label',
    `${picked}, weekly volume for 12 weeks in ${label}: ${totals.map((t) => fmtNum.format(t)).join(', ')}`,
  );
}

function renderBests() {
  const rows = allNames().map((name) => {
    let heavy = null;
    let reps = null;
    const weeks = new Map();
    const byWeight = weighted(name);
    for (const [d, entries] of Object.entries(log))
      for (const e of entries) {
        if (!same(e.name, name)) continue;
        if (e.weight > 0 && (!heavy || e.weight > heavy.e.weight)) heavy = { e, d };
        if (!reps || e.reps > reps.e.reps) reps = { e, d };
        const w = dayKey(mondayOf(fromKey(d)));
        weeks.set(w, (weeks.get(w) ?? 0) + volumeOf(e, byWeight));
      }
    const best = Math.max(...weeks.values(), 0);
    const tr = document.createElement('tr');
    const cells = [
      [name, ''],
      heavy
        ? [
            `${fmtNum.format(heavy.e.weight)} ${unit} × ${heavy.e.reps}`,
            fmtShort.format(fromKey(heavy.d)),
          ]
        : ['–', ''],
      reps ? [`${reps.e.reps} reps`, fmtShort.format(fromKey(reps.d))] : ['–', ''],
      [`${fmtNum.format(best)} ${byWeight ? unit : 'reps'}`, ''],
    ];
    cells.forEach(([text, when], i) => {
      const cell = document.createElement(i === 0 ? 'th' : 'td');
      if (i === 0) {
        cell.scope = 'row';
        cell.dataset.dashPrivate = '';
      }
      cell.textContent = text;
      if (when !== '') {
        const small = document.createElement('small');
        small.textContent = when;
        cell.append(small);
      }
      tr.append(cell);
    });
    return tr;
  });
  $('bestRows').replaceChildren(...rows);
  $('noBests').hidden = rows.length > 0;
}

function renderTemplates(focusIndex) {
  /** @type {HTMLElement | undefined} */
  let focus;
  $('tplList').replaceChildren(
    ...templates.map((t, i) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.dataset.dashPrivate = '';
      name.className = 'name';
      name.textContent = t.name;
      const detail = document.createElement('span');
      detail.className = 'detail muted';
      detail.textContent = t.entries.map((e) => e.name).join(', ');
      const apply = document.createElement('button');
      apply.type = 'button';
      apply.className = 'primary';
      apply.textContent = 'Add to today';
      apply.setAttribute('aria-label', `Add ${t.name} to today`);
      apply.addEventListener('click', () => {
        addEntries(t.entries.map((e) => ({ ...e })));
        render(i);
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove';
      remove.textContent = '×';
      remove.setAttribute('aria-label', `Delete template ${t.name}`);
      remove.addEventListener('click', () => {
        templates = templates.filter((_, j) => j !== i);
        templatesChanged = true;
        save();
        render();
        $('tplName').focus();
      });
      if (i === focusIndex) focus = apply;
      li.append(name, apply, remove, detail);
      return li;
    }),
  );
  $('noTpl').hidden = templates.length > 0;
  focus?.focus();
}

function saveTemplate() {
  const name = $('tplName').value.trim().slice(0, 30);
  const entries = (log[dayKey(today())] ?? []).slice(0, 15);
  if (name === '' || entries.length === 0) return $('tplName').focus();
  templates = [
    { name, entries: entries.map((e) => ({ ...e })) },
    ...templates.filter((t) => t.name !== name),
  ].slice(0, 10);
  templatesChanged = true;
  $('tplName').value = '';
  save();
  render();
}

function render(templateFocus) {
  renderToday();
  renderVolume();
  renderBests();
  renderTemplates(templateFocus);
  for (const b of /** @type {NodeListOf<HTMLElement>} */ (
    document.querySelectorAll('.tabs button')
  ))
    b.setAttribute('aria-pressed', String(b.dataset.view === view));
  for (const v of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.view')))
    v.hidden = v.id !== view;
}

for (const b of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.tabs button')))
  b.addEventListener('click', () => {
    view = b.dataset.view ?? 'volume';
    render();
    b.focus();
  });
$('pick').addEventListener('change', () => {
  picked = $('pick').value;
  renderVolume();
});
$('add').addEventListener('click', add);
for (const input of [nameIn, setsIn, repsIn, weightIn])
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') add();
  });
$('saveTpl').addEventListener('click', saveTemplate);
$('tplName').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') saveTemplate();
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

dash.onProps((props) => {
  unit = props.unit === 'lb' ? 'lb' : 'kg';
  suggestions = Array.isArray(props.exercises) ? props.exercises.map(String) : [];
  render();
});
render();
atMidnight();
