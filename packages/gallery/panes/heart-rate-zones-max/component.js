// Five heart rate zones by heart rate reserve (Karvonen) or percent of maximum, and a session
// log kept in dash.storage: this week's minutes per zone and a stacked chart of the last 8 weeks.
const SVG = 'http://www.w3.org/2000/svg';
const KEEP_DAYS = 400;
const MAX_SESSIONS = 600;
const DATE = /^\d{4}-\d{2}-\d{2}/u;
const NAMES = ['Easy', 'Steady', 'Moderate', 'Hard', 'Maximum'];
const $ = (id) => document.getElementById(id);
const dateIn = /** @type {HTMLInputElement} */ ($('date'));
const activityIn = /** @type {HTMLInputElement} */ ($('activity'));
const avgHrIn = /** @type {HTMLInputElement} */ ($('avgHr'));
const avgMinIn = /** @type {HTMLInputElement} */ ($('avgMin'));
const form = $('log');

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));
const toDate = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const fmtDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const fmtLong = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const sum = (list) => list.reduce((a, b) => a + b, 0);
const minutes = (n) => (n >= 60 ? `${Math.floor(n / 60)} h ${pad(n % 60)} min` : `${n} min`);

let cfg = { max: 185, rest: 60, reserve: true, own: false, age: 35 };
let sessions = [];
let view = 'week';
let saveTimer;
let armed = '';
let armTimer;

function readProps(props) {
  const own = Number(props.maxHr);
  const a = Number(props.age);
  const age = Number.isFinite(a) ? Math.min(Math.max(Math.round(a), 10), 100) : 35;
  const hasOwn = Number.isFinite(own) && own >= 100 && own <= 230;
  const max = hasOwn ? Math.round(own) : 220 - age;
  const r = Number(props.restingHr);
  const rest = Number.isFinite(r)
    ? Math.min(Math.max(Math.round(r), 30), Math.min(120, max - 40))
    : 60;
  cfg = { max, rest, reserve: props.method !== 'Percent of maximum', own: hasOwn, age };
}

// The bpm at a share (0–1) of the range: the reserve between resting and max, or the max.
const bpmAt = (p) => Math.round(cfg.reserve ? cfg.rest + (cfg.max - cfg.rest) * p : cfg.max * p);

// The zone (0–4) of an average heart rate; anything under 50% counts as Easy.
function zoneOf(hr) {
  const p = cfg.reserve ? (hr - cfg.rest) / (cfg.max - cfg.rest) : hr / cfg.max;
  return Math.min(Math.max(Math.floor((p * 100 - 50) / 10), 0), 4);
}

function clean(value) {
  if (!Array.isArray(value)) return [];
  const oldest = dayKey(addDays(today(), -KEEP_DAYS));
  const out = [];
  for (const s of value) {
    if (!s || typeof s.d !== 'string' || !DATE.test(s.d) || !Array.isArray(s.m)) continue;
    const m = NAMES.map((_, i) => {
      const n = Number(s.m[i]);
      return Number.isFinite(n) ? Math.min(Math.max(Math.round(n), 0), 600) : 0;
    });
    const d = s.d.slice(0, 10);
    if (sum(m) === 0 || d < oldest) continue;
    out.push({
      id: typeof s.id === 'string' ? s.id.slice(0, 20) : `${d}-${out.length}`,
      d,
      a: typeof s.a === 'string' ? s.a.slice(0, 40) : '',
      m,
    });
  }
  return out.slice(-MAX_SESSIONS);
}

function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage.set('sessions', sessions).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 500);
}

function swatch(i) {
  const s = document.createElement('span');
  s.className = `sw z${i + 1}`;
  s.setAttribute('aria-hidden', 'true');
  return s;
}

function renderZones() {
  $('max').textContent = `Max ${cfg.max}${cfg.reserve ? ` · rest ${cfg.rest}` : ''} bpm`;
  const how = cfg.reserve ? 'Heart rate reserve (Karvonen).' : 'Percent of maximum.';
  $('note').textContent = cfg.own
    ? how
    : `${how} Max estimated as 220 − ${cfg.age}, a rough estimate.`;
  $('zones').replaceChildren(
    ...NAMES.map((name, i) => {
      const li = document.createElement('li');
      const label = document.createElement('span');
      label.className = 'name';
      label.textContent = name;
      const pct = document.createElement('span');
      pct.className = 'pct';
      pct.textContent = `${50 + i * 10}–${60 + i * 10}%`;
      label.append(pct);
      const bpm = document.createElement('span');
      bpm.className = 'bpm';
      bpm.textContent = `${bpmAt(0.5 + i * 0.1)}–${bpmAt(0.6 + i * 0.1)}`;
      li.append(swatch(i), label, bpm);
      return li;
    }),
  );
}

function stack(m) {
  const box = document.createElement('div');
  box.className = 'stack';
  const total = sum(m);
  m.forEach((n, i) => {
    if (n <= 0 || total === 0) return;
    const seg = document.createElement('span');
    seg.className = `z${i + 1}`;
    seg.style.width = `${(n / total) * 100}%`;
    box.append(seg);
  });
  return box;
}

function weekTotals(monday) {
  const from = dayKey(monday);
  const to = dayKey(addDays(monday, 7));
  const t = [0, 0, 0, 0, 0];
  let count = 0;
  for (const s of sessions)
    if (s.d >= from && s.d < to) {
      count += 1;
      s.m.forEach((n, i) => (t[i] += n));
    }
  return { t, count };
}

function el(name, attrs, text) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderWeek() {
  const monday = mondayOf(today());
  const { t, count } = weekTotals(monday);
  const total = sum(t);
  $('weekTotal').textContent = `${minutes(total)} this week`;
  $('weekCount').textContent =
    `${count} session${count === 1 ? '' : 's'} since ${fmtLong.format(monday)}`;
  const bar = stack(t);
  $('stack').replaceChildren(...bar.childNodes);
  $('stack').setAttribute(
    'aria-label',
    `This week: ${NAMES.map((n, i) => `${n} ${t[i]} min`).join(', ')}`,
  );
  $('legend').replaceChildren(
    ...NAMES.map((name, i) => {
      const li = document.createElement('li');
      const b = document.createElement('b');
      b.textContent = String(t[i]);
      li.append(swatch(i), `${name} `, b);
      return li;
    }),
  );

  // The last 8 weeks as stacked columns, this week on the right.
  const svg = $('weeks');
  const box = svg.getBoundingClientRect();
  const W = Math.max(240, Math.round(box.width) || 420);
  const H = Math.max(80, Math.round(box.height) || 130);
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const weeks = Array.from({ length: 8 }, (_, i) => {
    const start = addDays(monday, (i - 7) * 7);
    return { start, ...weekTotals(start) };
  });
  const top = Math.max(60, ...weeks.map((w) => sum(w.t)));
  const left = 30;
  const head = 6;
  const foot = 16;
  const slot = (W - left) / 8;
  const barW = Math.min(36, slot * 0.6);
  const y = (v) => head + (1 - v / top) * (H - head - foot);
  const nodes = [];
  for (const v of [top, top / 2, 0]) {
    nodes.push(el('line', { x1: left, x2: W, y1: y(v), y2: y(v), class: 'grid' }));
    nodes.push(
      el('text', { x: left - 4, y: y(v) + 3, 'text-anchor': 'end' }, String(Math.round(v))),
    );
  }
  weeks.forEach((w, i) => {
    const x = left + slot * i + (slot - barW) / 2;
    let base = 0;
    w.t.forEach((n, z) => {
      if (n <= 0) return;
      const r = el('rect', {
        x: x.toFixed(1),
        y: y(base + n).toFixed(1),
        width: barW.toFixed(1),
        height: (y(base) - y(base + n)).toFixed(1),
        class: `z${z + 1}`,
      });
      r.append(el('title', {}, `Week of ${fmtDay.format(w.start)}: ${NAMES[z]} ${n} min`));
      nodes.push(r);
      base += n;
    });
    if (i % 2 === 1 || W > 360)
      nodes.push(
        el(
          'text',
          { x: (x + barW / 2).toFixed(1), y: H - 3, 'text-anchor': 'middle' },
          fmtDay.format(w.start),
        ),
      );
  });
  svg.replaceChildren(...nodes);
  svg.setAttribute(
    'aria-label',
    `Minutes per week over the last 8 weeks: ${weeks.map((w) => sum(w.t)).join(', ')}`,
  );
}

function renderList() {
  const list = [...sessions].sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0)).slice(0, 60);
  $('noSessions').hidden = list.length > 0;
  $('sessions').replaceChildren(
    ...list.map((s) => {
      const li = document.createElement('li');
      const what = document.createElement('span');
      what.className = 'what';
      const when = document.createElement('small');
      when.textContent = fmtLong.format(toDate(s.d));
      what.dataset.dashPrivate = '';
      what.append(when, s.a || 'Session');
      const mins = document.createElement('span');
      mins.className = 'mins';
      mins.textContent = minutes(sum(s.m));
      const del = document.createElement('button');
      del.type = 'button';
      del.className = armed === s.id ? 'del sure' : 'del';
      del.textContent = armed === s.id ? 'Remove?' : 'Remove';
      del.setAttribute(
        'aria-label',
        `Remove ${s.a || 'session'} on ${fmtLong.format(toDate(s.d))}`,
      );
      del.addEventListener('click', () => remove(s.id));
      const bar = stack(s.m);
      bar.setAttribute('aria-hidden', 'true');
      li.append(what, mins, del, bar);
      return li;
    }),
  );
}

// Removing asks twice: the first click arms the button for a few seconds.
function remove(id) {
  clearTimeout(armTimer);
  if (armed !== id) {
    armed = id;
    armTimer = setTimeout(() => {
      armed = '';
      renderList();
    }, 4000);
  } else {
    armed = '';
    sessions = sessions.filter((s) => s.id !== id);
    persist();
    renderWeek();
  }
  renderList();
}

function buildZoneInputs() {
  $('zoneInputs').replaceChildren(
    ...NAMES.map((name, i) => {
      const label = document.createElement('label');
      const span = document.createElement('span');
      span.textContent = name;
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '0';
      input.max = '600';
      input.step = '1';
      input.placeholder = '0';
      input.dataset.zone = String(i);
      label.append(span, input);
      return label;
    }),
  );
}

function mode() {
  const picked = /** @type {HTMLInputElement | null} */ (
    form.querySelector('input[name=mode]:checked')
  );
  return picked?.value === 'avg' ? 'avg' : 'zones';
}

function showMode() {
  const avg = mode() === 'avg';
  $('zoneInputs').hidden = avg;
  $('avgInputs').hidden = !avg;
  showAvgZone();
}

function showAvgZone() {
  const hr = Number(avgHrIn.value);
  $('avgZone').textContent =
    avgHrIn.value !== '' && Number.isFinite(hr) && hr >= 40 && hr <= 230
      ? `Counts as ${NAMES[zoneOf(hr)]}`
      : '';
}

// The pane frame does not submit forms, so Add is a plain button and Enter is handled here.
function addSession() {
  const m = [0, 0, 0, 0, 0];
  if (mode() === 'avg') {
    const hr = Number(avgHrIn.value);
    const mins = Math.round(Number(avgMinIn.value));
    if (!(hr >= 40 && hr <= 230) || !(mins >= 1 && mins <= 600)) {
      $('logMsg').textContent = 'Type an average bpm and the minutes.';
      return;
    }
    m[zoneOf(hr)] = mins;
  } else {
    for (const input of form.querySelectorAll('#zoneInputs input')) {
      const box = /** @type {HTMLInputElement} */ (input);
      const n = Math.round(Number(box.value));
      if (Number.isFinite(n) && n > 0) m[Number(box.dataset.zone)] = Math.min(n, 600);
    }
    if (sum(m) === 0) {
      $('logMsg').textContent = 'Type the minutes in at least one zone.';
      return;
    }
  }
  const d = /^\d{4}-\d{2}-\d{2}$/u.test(dateIn.value) ? dateIn.value : dayKey(today());
  sessions.push({
    id: `${Date.now().toString(36)}`,
    d,
    a: activityIn.value.trim().slice(0, 40),
    m,
  });
  sessions = sessions.slice(-MAX_SESSIONS);
  persist();
  for (const input of form.querySelectorAll('#zoneInputs input'))
    /** @type {HTMLInputElement} */ (input).value = '';
  avgHrIn.value = '';
  avgMinIn.value = '';
  showAvgZone();
  $('logMsg').textContent = `Added ${minutes(sum(m))} on ${fmtLong.format(toDate(d))}.`;
  renderWeek();
  renderList();
}

$('add').addEventListener('click', addSession);
form.addEventListener('keydown', (e) => {
  const target = /** @type {HTMLInputElement} */ (e.target);
  if (e.key !== 'Enter' || target.tagName !== 'INPUT' || target.type === 'radio') return;
  e.preventDefault();
  addSession();
});

for (const radio of form.querySelectorAll('input[name=mode]'))
  radio.addEventListener('change', showMode);
avgHrIn.addEventListener('input', showAvgZone);

function setView(next) {
  view = next;
  for (const b of document.querySelectorAll('.tabs button')) {
    const btn = /** @type {HTMLButtonElement} */ (b);
    btn.setAttribute('aria-pressed', String(btn.dataset.view === view));
  }
  for (const id of ['week', 'log', 'list']) $(id).hidden = id !== view;
  if (view === 'week') renderWeek();
}
for (const b of document.querySelectorAll('.tabs button'))
  b.addEventListener('click', () => setView(/** @type {HTMLButtonElement} */ (b).dataset.view));

readProps(dash.props);
try {
  sessions = clean(await dash.storage.get('sessions'));
} catch (err) {
  dash.log('could not read the sessions:', err.code ?? err);
}
dateIn.value = dayKey(today());
buildZoneInputs();
renderZones();
renderWeek();
renderList();

dash.onProps((props) => {
  readProps(props);
  renderZones();
  showAvgZone();
});
dash.onResize(() => {
  if (view === 'week') renderWeek();
});
