// Race planner: a pace calculator with a split table, Riegel race-time estimates and saved
// results with a pace chart. Entries and results are kept in dash.storage.
const SVG = 'http://www.w3.org/2000/svg';
const MILE = 1.609344;
const KEEP = 30;
const RACES = [
  ['5K', 5],
  ['10K', 10],
  ['Half marathon', 21.0975],
  ['Marathon', 42.195],
];
const $ = (id) => document.getElementById(id);
const field = (id) => /** @type {HTMLInputElement} */ ($(id));
const fields = { dist: field('dist'), time: field('time'), pace: field('pace') };
const plan = /** @type {HTMLSelectElement} */ ($('plan'));
const saveBtn = /** @type {HTMLButtonElement} */ ($('save'));
const pad = (n) => String(n).padStart(2, '0');
const fmtDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });

let unit = dash.props.unit === 'mi' ? 'mi' : 'km';
let find = 'pace';
let tab = 'splits';
/** @type {{ d: number, t: number, p: number } | null} */
let run = null;
/** @type {{ at: string, km: number, secs: number }[]} */
let saved = [];
let saveTimer;

// "1:02:30", "25:00" or "25" (minutes) as seconds; null when it is not a time.
function parseClock(text) {
  const s = String(text).trim().replace(',', '.');
  if (!/^\d+(?:\.\d+)?$|^\d+(?::\d{1,2}(?:\.\d+)?){1,2}$/u.test(s)) return null;
  const parts = s.split(':').map(Number);
  const secs = parts.length === 1 ? parts[0] * 60 : parts.reduce((a, p) => a * 60 + p, 0);
  return Number.isFinite(secs) && secs > 0 ? secs : null;
}

function parseDist(text) {
  const s = String(text).trim().replace(',', '.');
  const n = Number(s);
  return s !== '' && Number.isFinite(n) && n > 0 && n < 100000 ? n : null;
}

function clock(secs) {
  const t = Math.round(secs);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  return h > 0 ? `${h}:${pad(m)}:${pad(t % 60)}` : `${m}:${pad(t % 60)}`;
}

const short = (n) => String(Number(n.toFixed(2)));
const toUnit = (km) => (unit === 'km' ? km : km / MILE);

function store() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const last = {
      unit,
      find,
      tab,
      plan: plan.value,
      dist: fields.dist.value.slice(0, 20),
      time: fields.time.value.slice(0, 20),
      pace: fields.pace.value.slice(0, 20),
    };
    dash.storage.set('last', last).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 800);
}

function td(text) {
  const cell = document.createElement('td');
  cell.textContent = text;
  return cell;
}

function row(cells, className = '') {
  const tr = document.createElement('tr');
  if (className) tr.className = className;
  tr.append(...cells.map(td));
  return tr;
}

// Each unit's split. A negative split runs the first half s slower and the second half s
// faster than the average, so the finish time stays the same.
function renderSplits() {
  $('splitUnit').textContent = unit === 'km' ? 'Km' : 'Mile';
  const body = $('splitRows');
  if (!run) {
    body.replaceChildren(row(['–', 'Fill in the calculator', '']));
    return;
  }
  const { d, p } = run;
  const s = Number(plan.value) || 0;
  const half = d / 2;
  const rows = [];
  let elapsed = 0;
  const count = Math.min(Math.ceil(d - 1e-9), 200);
  for (let i = 1; i <= count; i += 1) {
    const a = i - 1;
    const b = i === count ? d : i;
    const first = Math.max(0, Math.min(b, half) - a);
    const second = b - a - first;
    const secs = first * p * (1 + s) + second * p * (1 - s);
    elapsed += secs;
    const label = b === i ? String(i) : short(b);
    const marks = s > 0 && a < half && b >= half && i !== count ? 'half' : '';
    rows.push(row([label, clock(secs / (b - a)), clock(elapsed)], marks));
  }
  body.replaceChildren(...rows);
}

function renderPredictions() {
  const body = $('predictRows');
  if (!run) {
    body.replaceChildren(row(['–', 'Fill in the calculator', '']));
    return;
  }
  const km = unit === 'km' ? run.d : run.d * MILE;
  body.replaceChildren(
    ...RACES.map(([name, raceKm]) => {
      const secs = run.t * (Number(raceKm) / km) ** 1.06;
      const same = Math.abs(Number(raceKm) - km) < 0.05;
      return row(
        [String(name), clock(secs), `${clock(secs / toUnit(Number(raceKm)))} /${unit}`],
        same ? 'mark' : '',
      );
    }),
  );
}

function renderChart() {
  const svg = $('chart');
  svg.hidden = saved.length === 0;
  const w = 300;
  const h = 70;
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  if (saved.length === 0) {
    svg.replaceChildren();
    return;
  }
  const paces = saved.map((r) => r.secs / toUnit(r.km));
  const lo = Math.min(...paces);
  const hi = Math.max(...paces);
  const span = hi - lo || 60;
  const x = (i) => (saved.length === 1 ? w / 2 : 30 + (i * (w - 40)) / (saved.length - 1));
  // Faster paces sit higher.
  const y = (v) => 8 + ((v - lo) / span) * (h - 22);
  const nodes = [];
  const axis = document.createElementNS(SVG, 'line');
  axis.setAttribute('class', 'axis');
  axis.setAttribute('x1', '28');
  axis.setAttribute('x2', String(w));
  axis.setAttribute('y1', String(h - 10));
  axis.setAttribute('y2', String(h - 10));
  nodes.push(axis);
  for (const [text, at] of [
    [clock(lo), y(lo) + 3],
    [clock(hi), y(hi) + 3],
  ]) {
    const label = document.createElementNS(SVG, 'text');
    label.setAttribute('x', '0');
    label.setAttribute('y', String(at));
    label.textContent = String(text);
    nodes.push(label);
  }
  if (saved.length > 1) {
    const line = document.createElementNS(SVG, 'polyline');
    line.setAttribute('class', 'line');
    line.setAttribute('points', paces.map((v, i) => `${x(i)},${y(v)}`).join(' '));
    nodes.push(line);
  }
  paces.forEach((v, i) => {
    const dot = document.createElementNS(SVG, 'circle');
    dot.setAttribute('cx', String(x(i)));
    dot.setAttribute('cy', String(y(v)));
    dot.setAttribute('r', v === lo ? '4' : '2.5');
    dot.setAttribute('class', v === lo ? 'best' : 'dot');
    const title = document.createElementNS(SVG, 'title');
    title.textContent = `${saved[i].at}: ${clock(v)} /${unit}`;
    dot.append(title);
    nodes.push(dot);
  });
  svg.replaceChildren(...nodes);
  svg.setAttribute(
    'aria-label',
    `Pace of ${saved.length} saved results, fastest ${clock(lo)} per ${unit}`,
  );
}

function dateText(at) {
  const [y, m, d] = at.split('-').map(Number);
  return fmtDate.format(new Date(y, m - 1, d));
}

function renderSaved() {
  $('savedEmpty').hidden = saved.length > 0;
  renderChart();
  $('savedList').replaceChildren(
    ...saved
      .map((r, i) => {
        const li = document.createElement('li');
        const text = document.createElement('span');
        text.textContent = `${short(toUnit(r.km))} ${unit} in ${clock(r.secs)}`;
        const small = document.createElement('small');
        small.textContent = ` ${dateText(r.at)} · ${clock(r.secs / toUnit(r.km))} /${unit}`;
        text.append(small);
        const use = document.createElement('button');
        use.type = 'button';
        use.textContent = 'Use';
        use.addEventListener('click', () => {
          find = 'pace';
          fields.dist.value = short(toUnit(r.km));
          fields.time.value = clock(r.secs);
          render();
          store();
        });
        const del = document.createElement('button');
        del.type = 'button';
        del.textContent = 'Delete';
        del.setAttribute('aria-label', `Delete the result of ${dateText(r.at)}`);
        let armed;
        del.addEventListener('click', () => {
          if (!armed) {
            del.textContent = 'Sure?';
            armed = setTimeout(() => {
              armed = undefined;
              del.textContent = 'Delete';
            }, 3000);
            return;
          }
          clearTimeout(armed);
          saved = saved.filter((_, j) => j !== i);
          dash.storage.set('saved', saved).catch((err) => dash.log('not saved:', err.code ?? err));
          renderSaved();
        });
        li.append(text, use, del);
        return li;
      })
      .reverse(),
  );
}

function renderTabs() {
  for (const b of document.querySelectorAll('[data-tab]'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-tab') === tab));
  for (const id of ['splits', 'predict', 'saved']) $(id).hidden = id !== tab;
}

function compute() {
  let d = find === 'dist' ? null : parseDist(fields.dist.value);
  let t = find === 'time' ? null : parseClock(fields.time.value);
  let p = find === 'pace' ? null : parseClock(fields.pace.value);
  if (find === 'pace' && d && t) p = t / d;
  if (find === 'time' && d && p) t = p * d;
  if (find === 'dist' && t && p) d = t / p;
  run = d && t && p ? { d, t, p } : null;
  if (find === 'dist') fields.dist.value = run ? short(d) : '';
  if (find === 'time') fields.time.value = run ? clock(t) : '';
  if (find === 'pace') fields.pace.value = run ? clock(p) : '';
  saveBtn.disabled = !run;
  if (!run) {
    $('big').textContent = '--';
    $('sub').textContent = 'Fill in the other two fields.';
  } else {
    if (find === 'dist') $('big').textContent = `${short(d)} ${unit}`;
    else if (find === 'time') $('big').textContent = clock(t);
    else $('big').textContent = `${clock(p)} /${unit}`;
    const speed = d / (t / 3600);
    const other = unit === 'km' ? `${clock(p * MILE)} /mi` : `${clock(p / MILE)} /km`;
    $('sub').textContent = `${speed.toFixed(1)} ${unit === 'km' ? 'km/h' : 'mph'} · ${other}`;
  }
  renderSplits();
  renderPredictions();
}

function render() {
  $('unitName').textContent = unit === 'km' ? 'Kilometres' : 'Miles';
  $('distLabel').textContent = `Distance (${unit})`;
  $('paceLabel').textContent = `Pace (/${unit})`;
  for (const b of document.querySelectorAll('[data-find]'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-find') === find));
  for (const [key, el] of Object.entries(fields)) el.readOnly = key === find;
  $('races').replaceChildren(
    ...RACES.map(([name, km]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = name === 'Half marathon' ? 'Half' : String(name);
      b.addEventListener('click', () => {
        if (find === 'dist') find = 'pace';
        fields.dist.value = short(toUnit(Number(km)));
        render();
        store();
      });
      return b;
    }),
  );
  renderTabs();
  compute();
  renderSaved();
}

// A new unit converts what is already typed, so the run stays the same.
function setUnit(next) {
  if (next === unit) return;
  const factor = next === 'mi' ? 1 / MILE : MILE;
  const d = parseDist(fields.dist.value);
  const p = parseClock(fields.pace.value);
  if (d) fields.dist.value = short(d * factor);
  if (p) fields.pace.value = clock(p / factor);
  unit = next;
  render();
  store();
}

for (const b of document.querySelectorAll('[data-find]'))
  b.addEventListener('click', () => {
    find = b.getAttribute('data-find') ?? 'pace';
    render();
    store();
  });
for (const b of document.querySelectorAll('[data-tab]'))
  b.addEventListener('click', () => {
    tab = b.getAttribute('data-tab') ?? 'splits';
    renderTabs();
    store();
  });
for (const el of Object.values(fields))
  el.addEventListener('input', () => {
    compute();
    store();
  });
plan.addEventListener('change', () => {
  renderSplits();
  store();
});
saveBtn.addEventListener('click', () => {
  if (!run) return;
  const now = new Date();
  const at = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const km = unit === 'km' ? run.d : run.d * MILE;
  saved = [...saved, { at, km: Number(km.toFixed(4)), secs: Math.round(run.t) }].slice(-KEEP);
  dash.storage.set('saved', saved).catch((err) => dash.log('not saved:', err.code ?? err));
  tab = 'saved';
  renderTabs();
  renderSaved();
  store();
});

try {
  const [last, list] = /** @type {any[]} */ (
    await Promise.all([dash.storage.get('last'), dash.storage.get('saved')])
  );
  if (Array.isArray(list))
    saved = list
      .filter(
        (r) =>
          r &&
          /^\d{4}-\d{2}-\d{2}$/u.test(String(r.at)) &&
          Number.isFinite(r.km) &&
          r.km > 0 &&
          Number.isFinite(r.secs) &&
          r.secs > 0,
      )
      .slice(-KEEP);
  if (last && typeof last === 'object') {
    for (const key of ['dist', 'time', 'pace'])
      if (typeof last[key] === 'string') fields[key].value = last[key].slice(0, 20);
    if (['dist', 'time', 'pace'].includes(last.find)) find = last.find;
    if (['splits', 'predict', 'saved'].includes(last.tab)) tab = last.tab;
    if (['0', '0.01', '0.02', '0.03'].includes(last.plan)) plan.value = last.plan;
    if (last.unit === 'km' || last.unit === 'mi') unit = last.unit;
  } else {
    fields.dist.value = unit === 'km' ? '10' : '6.2';
    fields.time.value = '50:00';
  }
} catch (err) {
  dash.log('could not read storage:', err.code ?? err);
}
render();
setUnit(dash.props.unit === 'mi' ? 'mi' : 'km');
dash.onProps((props) => setUnit(props.unit === 'mi' ? 'mi' : 'km'));
