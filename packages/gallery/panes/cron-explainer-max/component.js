// Cron studio: build or type a cron expression, read it in words, and see its next runs in
// several time zones and on a seven-day timeline. Browser only; saved expressions in storage.
const $ = (id) => document.getElementById(id);
const input = /** @type {HTMLInputElement} */ ($('expr'));
const what = $('what');

// ---- cron core (the same in Cron explainer) ----
const MONTHS =
  'January February March April May June July August September October November December'.split(
    ' ',
  );
const DAYS = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ');
const FIELDS = [
  { key: 'minute', label: 'minute', min: 0, max: 59 },
  { key: 'hour', label: 'hour', min: 0, max: 23 },
  { key: 'day', label: 'day of month', min: 1, max: 31 },
  { key: 'month', label: 'month', min: 1, max: 12, names: MONTHS.map((m) => m.slice(0, 3)) },
  { key: 'weekday', label: 'weekday', min: 0, max: 7, names: DAYS.map((d) => d.slice(0, 3)) },
];
const MACROS = {
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *',
};

const pad = (n) => String(n).padStart(2, '0');
const ord = (n) => {
  const t = n % 100 > 10 && n % 100 < 14 ? 0 : n % 10;
  return `${n}${t === 1 ? 'st' : t === 2 ? 'nd' : t === 3 ? 'rd' : 'th'}`;
};
const joinWords = (list) =>
  list.length <= 1 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;

function parseValue(text, f) {
  const i = f.names ? f.names.findIndex((n) => n.toUpperCase() === text.toUpperCase()) : -1;
  if (i >= 0) return i + f.min;
  if (!/^\d+$/u.test(text)) throw new Error(`“${text}” is not a ${f.label}`);
  const n = Number(text);
  if (n < f.min || n > f.max) throw new Error(`The ${f.label} must be ${f.min} to ${f.max}`);
  return n;
}

function parseField(text, f) {
  const parts = [];
  const values = new Set();
  for (const raw of text.split(',')) {
    const m = /^(\*|[^*/-]+)(?:-([^/]+))?(?:\/(\d+))?$/u.exec(raw);
    if (!m || (m[1] === '*' && m[2] !== undefined))
      throw new Error(`Can't read “${raw}” in the ${f.label} field`);
    const star = m[1] === '*';
    const a = star ? f.min : parseValue(m[1], f);
    const b =
      star || (m[2] === undefined && m[3] !== undefined)
        ? f.max
        : m[2] === undefined
          ? a
          : parseValue(m[2], f);
    const step = m[3] === undefined ? 1 : Number(m[3]);
    if (step < 1) throw new Error(`A step in the ${f.label} field must be 1 or more`);
    if (b < a) throw new Error(`The ${f.label} range ${raw} runs backwards`);
    for (let v = a; v <= b; v += step) values.add(f.key === 'weekday' && v === 7 ? 0 : v);
    parts.push({ star, a, b, step, single: m[2] === undefined && m[3] === undefined && !star });
  }
  const sorted = [...values].sort((x, y) => x - y);
  // any: starts with *, which matters for the day rule; all: no limit at all.
  return { text, any: text.startsWith('*'), all: text === '*', parts, values, sorted };
}

/** @returns {Record<string, any>} */
function parseCron(expression) {
  const raw = expression.trim().replace(/\s+/gu, ' ');
  const text = MACROS[raw.toLowerCase()] ?? raw;
  const bits = text.split(' ');
  if (raw === '') throw new Error('Type a cron expression, such as 0 9 * * 1-5');
  if (bits.length !== 5)
    throw new Error(`Cron needs five fields (minute hour day month weekday), not ${bits.length}`);
  const c = { text };
  FIELDS.forEach((f, i) => {
    c[f.key] = parseField(bits[i], f);
  });
  return c;
}

// Cron runs on a day when the month matches and either day field does; a field that starts
// with * leaves the choice to the other one.
function dayMatches(c, p) {
  if (!c.month.values.has(p.mo)) return false;
  const d = c.day.values.has(p.d);
  const w = c.weekday.values.has(p.w);
  return c.day.any || c.weekday.any ? d && w : d || w;
}

function partWords(field, show, unit, counted) {
  return joinWords(
    field.parts.map((p) => {
      if (p.single) return show(p.a);
      const range = p.star ? '' : ` from ${show(p.a)} to ${show(p.b)}`;
      if (p.step > 1)
        return counted
          ? `every ${p.step} ${unit}s${range}`
          : `every ${ord(p.step)} ${unit}${range}`;
      return p.star ? `every ${unit}` : `${show(p.a)} to ${show(p.b)}`;
    }),
  );
}

function describe(c) {
  const M = c.minute;
  const H = c.hour;
  const plain = (f) => f.parts.every((p) => p.single);
  let time;
  if (plain(M) && plain(H) && M.sorted.length * H.sorted.length <= 6) {
    time = `At ${joinWords(H.sorted.flatMap((h) => M.sorted.map((m) => `${pad(h)}:${pad(m)}`)))}`;
  } else {
    const m = M.parts[0];
    if (M.all) time = 'Every minute';
    else if (M.parts.length === 1 && m.step > 1)
      time = `Every ${m.step} minutes${m.star ? '' : ` from minute ${m.a} to ${m.b}`}`;
    else time = `At minute ${partWords(M, String, 'minute', true)}`;
    const h = H.parts[0];
    if (H.all) time += plain(M) ? ' past every hour' : '';
    else if (H.parts.length === 1 && h.star)
      time += `${plain(M) ? ' past' : ','} every ${ord(h.step)} hour`;
    else if (H.parts.length === 1 && !h.single && !h.star && h.step === 1)
      time += `, between ${pad(h.a)}:00 and ${pad(h.b)}:59`;
    else time += `, ${plain(M) ? 'past' : 'during'} hour ${partWords(H, pad, 'hour', true)}`;
  }
  const bits = [time];
  const dom = c.day.all
    ? ''
    : `on ${c.day.parts.every((p) => p.star) ? '' : 'day '}${partWords(c.day, String, 'day', false)} of the month`;
  const dow = c.weekday.all ? '' : `on ${partWords(c.weekday, (v) => DAYS[v % 7], 'day', false)}`;
  if (dom && dow) bits.push(`${dom} or ${dow}`);
  else if (dom || dow) bits.push(dom || dow);
  if (!c.month.all) bits.push(`in ${partWords(c.month, (v) => MONTHS[v - 1], 'month', false)}`);
  return `${bits.join(', ')}.`;
}

function localParts(t) {
  const d = new Date(t);
  return {
    mo: d.getMonth() + 1,
    d: d.getDate(),
    w: d.getDay(),
    h: d.getHours(),
    mi: d.getMinutes(),
  };
}

// Walk forward from the next minute. A day that cannot match is skipped whole, then an hour,
// then the minutes up to the next listed one, so even yearly schedules take few steps.
function nextRuns(c, count, partsAt = localParts, from = Date.now()) {
  const runs = [];
  let t = Math.floor(from / 60000) * 60000 + 60000;
  const end = from + 9 * 366 * 864e5; // nine years, so 29 February is found
  for (let guard = 0; runs.length < count && t < end && guard < 60000; guard += 1) {
    const p = partsAt(t);
    if (!dayMatches(c, p)) {
      let next = t + (1440 - p.h * 60 - p.mi) * 60000;
      const q = partsAt(next);
      const over = q.h * 60 + q.mi;
      // A clock change made the day shorter: step back to the new day's midnight.
      if (over > 0 && over < 180 && q.d !== p.d) next -= over * 60000;
      t = next;
    } else if (!c.hour.values.has(p.h)) t += (60 - p.mi) * 60000;
    else {
      const m = c.minute.sorted.find((v) => v >= p.mi);
      if (m === undefined) t += (60 - p.mi) * 60000;
      else if (m > p.mi) t += (m - p.mi) * 60000;
      else {
        runs.push(t);
        t += 60000;
      }
    }
  }
  return runs;
}
// ---- end of cron core ----

const SHORT = DAYS.map((d) => d.slice(0, 3));
const formats = new Map();
function zoneFormat(zone) {
  let f = formats.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone || undefined,
      hourCycle: 'h23',
      weekday: 'short',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    });
    formats.set(zone, f);
  }
  return f;
}

// The month, day, weekday, hour and minute of an instant on the clocks of a time zone.
function zoneParts(t, zone) {
  const o = {};
  for (const { type, value } of zoneFormat(zone).formatToParts(t)) o[type] = value;
  return {
    mo: Number(o.month),
    d: Number(o.day),
    w: SHORT.indexOf(o.weekday),
    h: Number(o.hour) % 24,
    mi: Number(o.minute),
  };
}

function validZone(zone) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone }).format(0);
    return true;
  } catch {
    return false;
  }
}

const LOCAL = new Intl.DateTimeFormat().resolvedOptions().timeZone || 'Your zone';
const HINTS = ['0–59', '0–23', '1–31', '1–12 or JAN–DEC', '0–6 or SUN–SAT, 0 is Sunday'];
const MODES = [
  ['every', 'Every'],
  ['step', 'Every n'],
  ['at', 'At'],
  ['range', 'From–to'],
];
const PLACEHOLDER = { step: 'n, such as 15', at: 'such as 0 or 0,30', range: 'such as 9-17' };
let schedZone = '';
let zones = [];
let badZones = [];
let count = 10;
let current = null;
/** @type {{ expr: string, words: string }[]} */
let saved = [];

// ---- builder ----
function option(text, value) {
  const o = document.createElement('option');
  o.textContent = text;
  o.value = value;
  return o;
}

const rows = FIELDS.map((f, i) => {
  const label = document.createElement('label');
  label.textContent = f.label[0].toUpperCase() + f.label.slice(1);
  label.htmlFor = `mode-${f.key}`;
  const mode = document.createElement('select');
  mode.id = `mode-${f.key}`;
  for (const [value, text] of MODES) mode.append(option(text, value));
  const value = document.createElement('input');
  value.type = 'text';
  value.spellcheck = false;
  value.setAttribute('aria-label', `${f.label} value`);
  const hint = document.createElement('span');
  hint.className = 'hint';
  hint.textContent = `Values ${HINTS[i]}`;
  $('build').append(label, mode, value, hint);
  mode.addEventListener('change', () => {
    value.value = '';
    fromBuilder();
  });
  value.addEventListener('input', fromBuilder);
  return { f, mode, value };
});

function fieldText({ f, mode, value }) {
  const v = value.value.trim().replace(/\s+/gu, '');
  value.hidden = mode.value === 'every';
  value.placeholder = PLACEHOLDER[mode.value] ?? '';
  if (mode.value === 'every') return '*';
  if (mode.value === 'step') return `*/${v || '2'}`;
  if (mode.value === 'range') return v || `${f.min}-${f.key === 'weekday' ? 6 : f.max}`;
  return v || String(f.min);
}

function fromBuilder() {
  input.value = rows.map(fieldText).join(' ');
  update(false);
}

function toBuilder(text) {
  text.split(' ').forEach((bit, i) => {
    const row = rows[i];
    const step = /^\*\/(\d+)$/u.exec(bit);
    if (bit === '*') row.mode.value = 'every';
    else if (step) row.mode.value = 'step';
    else if (/^[^,*/-]+-[^,*/-]+$/u.test(bit)) row.mode.value = 'range';
    else row.mode.value = 'at';
    row.value.value = bit === '*' ? '' : step ? step[1] : bit;
    fieldText(row);
  });
}

// ---- views ----
function svgEl(name, attrs, text) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}

const cellFormats = new Map();
function cell(t, zone) {
  let f = cellFormats.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone || undefined,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    cellFormats.set(zone, f);
  }
  const td = document.createElement('td');
  const parts = f.formatToParts(t);
  const day = document.createElement('span');
  day.className = 'day';
  const pick = (types) =>
    parts
      .filter((p) => types.includes(p.type))
      .map((p) => p.value)
      .join(' ');
  day.textContent = `${pick(['weekday', 'day', 'month'])} `;
  td.append(day, `${pick(['hour'])}:${pick(['minute'])}`);
  return td;
}

function drawRuns(c) {
  const sched = schedZone || LOCAL;
  const cols = [{ zone: '', name: `Your time (${LOCAL})` }];
  if (schedZone && schedZone !== LOCAL && !zones.includes(schedZone))
    cols.push({ zone: schedZone, name: `${schedZone} (schedule)` });
  for (const z of zones) if (z !== LOCAL) cols.push({ zone: z, name: z });
  const runs = nextRuns(c, count, (t) => zoneParts(t, schedZone));
  const note = [`The schedule runs on ${sched} time.`];
  if (badZones.length > 0) note.push(`Unknown time zone: ${badZones.join(', ')}.`);
  $('zone-note').textContent = note.join(' ');
  const head = document.createElement('tr');
  for (const col of [{ name: '#' }, ...cols]) {
    const th = document.createElement('th');
    th.textContent = col.name;
    head.append(th);
  }
  const body = runs.map((t, i) => {
    const tr = document.createElement('tr');
    const n = document.createElement('td');
    n.textContent = String(i + 1);
    tr.append(n);
    cols.forEach((col, j) => {
      const td = cell(t, col.zone);
      if (j === 0) td.className = 'mine';
      tr.append(td);
    });
    return tr;
  });
  if (runs.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = cols.length + 1;
    td.textContent = 'This schedule never runs: no date matches it.';
    tr.append(td);
    body.push(tr);
  }
  $('runs').replaceChildren(head, ...body);
}

function drawWeek(c) {
  const svg = $('week');
  const x0 = 64;
  const hw = (630 - x0) / 24;
  const els = [];
  for (const h of [0, 6, 12, 18, 24])
    els.push(
      svgEl(
        'text',
        { x: x0 + h * hw, y: 12, 'text-anchor': 'middle' },
        pad(h % 24 === 0 && h ? 24 : h),
      ),
    );
  const now = new Date();
  const label = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric' });
  let total = 0;
  for (let i = 0; i < 7; i += 1) {
    const y = 20 + i * 24;
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    els.push(svgEl('text', { x: 0, y: y + 14 }, i === 0 ? 'Today' : label.format(date)));
    els.push(svgEl('rect', { x: x0, y, width: 24 * hw, height: 20, rx: 3, class: 'lane' }));
    for (let h = 0; h < 24; h += 1) {
      const t = new Date(date.getFullYear(), date.getMonth(), date.getDate(), h).getTime();
      const p = zoneParts(t, schedZone);
      if (!dayMatches(c, p) || !c.hour.values.has(p.h)) continue;
      const n = c.minute.sorted.length;
      total += n;
      if (n <= 6) {
        for (const m of c.minute.sorted) {
          const x = x0 + (h + ((m - p.mi + 60) % 60) / 60) * hw;
          els.push(svgEl('line', { x1: x, x2: x, y1: y + 2, y2: y + 18, class: 'tick' }));
        }
      } else {
        els.push(
          svgEl('rect', {
            x: x0 + h * hw + 0.5,
            y: y + 2,
            width: hw - 1,
            height: 16,
            class: 'block',
            'fill-opacity': (0.35 + (0.65 * n) / 60).toFixed(2),
          }),
        );
      }
    }
  }
  const nx = x0 + ((now.getHours() * 60 + now.getMinutes()) / 1440) * 24 * hw;
  els.push(svgEl('line', { x1: nx, x2: nx, y1: 18, y2: 42, class: 'now' }));
  svg.replaceChildren(...els);
  svg.setAttribute('aria-label', `${total} runs over the next seven days, in your time`);
  $('week-note').textContent =
    `${total.toLocaleString('en-GB')} run${total === 1 ? '' : 's'} in the next seven days, shown in your time (${LOCAL}). The red line is now.`;
}

function update(sync = true) {
  try {
    current = parseCron(input.value);
  } catch (err) {
    current = null;
    input.setAttribute('aria-invalid', 'true');
    what.className = 'what bad';
    what.textContent = err instanceof Error ? err.message : 'That expression is not valid';
    return;
  }
  input.removeAttribute('aria-invalid');
  what.className = 'what';
  what.textContent = describe(current);
  if (sync) toBuilder(current.text);
  drawRuns(current);
  drawWeek(current);
  storeExpression();
}

// ---- storage ----
let timer;
function storeExpression() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage
      .set('expression', input.value.slice(0, 200))
      .catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function drawSaved() {
  if (saved.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No saved expressions yet. Press Save to keep the one above.';
    $('saved').replaceChildren(li);
    return;
  }
  $('saved').replaceChildren(
    ...saved.map((item) => {
      const li = document.createElement('li');
      const code = document.createElement('code');
      code.textContent = item.expr;
      const load = document.createElement('button');
      load.type = 'button';
      load.className = 'primary';
      load.textContent = 'Use';
      load.addEventListener('click', () => {
        input.value = item.expr;
        update();
        select('runs');
      });
      const drop = document.createElement('button');
      drop.type = 'button';
      drop.textContent = '×';
      drop.setAttribute('aria-label', `Remove ${item.expr}`);
      drop.addEventListener('click', () => {
        saved = saved.filter((s) => s !== item);
        storeSaved();
      });
      const small = document.createElement('small');
      small.textContent = item.words;
      li.append(code, load, drop, small);
      return li;
    }),
  );
}

function storeSaved() {
  drawSaved();
  dash.storage.set('saved', saved).catch((err) => dash.log('not saved:', err.code ?? err));
}

$('save').addEventListener('click', () => {
  const button = $('save');
  if (!current) return;
  const expr = input.value.trim().replace(/\s+/gu, ' ');
  if (!saved.some((s) => s.expr === expr)) {
    saved = [{ expr, words: describe(current) }, ...saved].slice(0, 20);
    storeSaved();
  }
  button.textContent = 'Saved';
  setTimeout(() => {
    button.textContent = 'Save';
  }, 1500);
});

const examples = /** @type {HTMLSelectElement} */ ($('examples'));
examples.addEventListener('change', () => {
  if (examples.value === '') return;
  input.value = examples.value;
  examples.value = '';
  update();
});
input.addEventListener('input', () => update());

// ---- tabs ----
const tabs = /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]'));
function select(name) {
  for (const t of tabs) t.setAttribute('aria-selected', String(t.dataset.tab === name));
  for (const p of /** @type {NodeListOf<HTMLElement>} */ (
    document.querySelectorAll('[data-panel]')
  ))
    p.hidden = p.dataset.panel !== name;
}
for (const t of tabs) t.addEventListener('click', () => select(t.dataset.tab));

function readProps(props) {
  const zone = String(props.scheduleZone ?? '').trim();
  schedZone = zone && validZone(zone) ? zone : '';
  const list = Array.isArray(props.zones)
    ? props.zones.map((z) => String(z).trim()).filter(Boolean)
    : [];
  zones = [...new Set(list.filter(validZone))].slice(0, 4);
  badZones = list.filter((z) => !validZone(z));
  if (zone && !schedZone) badZones.unshift(zone);
  const n = Number(props.count);
  count = Number.isFinite(n) ? Math.min(25, Math.max(3, Math.round(n))) : 10;
}

const fromProps = (props) => String(props.expression ?? '').trim() || '0 9 * * 1-5';
let stored;
/** @type {any} */
let list;
try {
  [stored, list] = await Promise.all([dash.storage.get('expression'), dash.storage.get('saved')]);
} catch (err) {
  dash.log('could not read storage:', err.code ?? err);
}
saved = Array.isArray(list)
  ? list.filter((s) => s && typeof s.expr === 'string' && typeof s.words === 'string').slice(0, 20)
  : [];
readProps(dash.props);
input.value = typeof stored === 'string' && stored.trim() !== '' ? stored : fromProps(dash.props);
dash.onProps((props) => {
  readProps(props);
  input.value = fromProps(props);
  update();
});
select('runs');
drawSaved();
update();

// Move the "now" line and drop runs that have passed at the start of every minute.
function everyMinute() {
  setTimeout(
    () => {
      if (current) {
        drawRuns(current);
        drawWeek(current);
      }
      everyMinute();
    },
    60000 - (Date.now() % 60000) + 50,
  );
}
everyMinute();
