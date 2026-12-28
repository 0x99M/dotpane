// Time converter: one timestamp in every format and zone with its ISO week, a batch converter
// for a list of timestamps (CSV copy), and the duration between two dates with business days.
// Runs in the browser only; inputs and the open tab are kept in dash.storage.
const $ = (id) => document.getElementById(id);
const field = (id) => /** @type {HTMLInputElement} */ ($(id));
const input = field('input');
const batch = /** @type {HTMLTextAreaElement} */ ($('batch'));
const from = field('from');
const to = field('to');
const calZone = /** @type {HTMLSelectElement} */ ($('cal-zone'));
const batchZone = /** @type {HTMLSelectElement} */ ($('batch-zone'));

const DAY = 86_400_000;
const UNITS = /** @type {const} */ ([
  ['year', 31_536_000],
  ['month', 2_592_000],
  ['week', 604_800],
  ['day', 86_400],
  ['hour', 3600],
  ['minute', 60],
  ['second', 1],
]);
const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const num = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 });
/** @type {Map<string, Intl.DateTimeFormat | null>} */
const formats = new Map();
const LOCAL = '';

let zones = zonesFrom(dash.props);
let tab = 'convert';
let timer;
/** @type {HTMLElement | null} */
let relCell = null;
let shown = 0;
/** @type {string[][]} */
let csvRows = [];

function zonesFrom(props) {
  const raw = Array.isArray(props.zones) ? props.zones : [];
  const names = raw.map((z) => String(z).trim().slice(0, 60)).filter((z) => z !== '');
  return [...new Set(names)].slice(0, 8);
}

// kind: 'show' (date and time with offset), 'plain' (no offset), 'parts' (for calendar maths).
function formatIn(zone, kind = 'show') {
  const key = `${zone}|${kind}`;
  if (!formats.has(key)) {
    const timeZone = zone === LOCAL ? undefined : zone;
    try {
      formats.set(
        key,
        kind === 'parts'
          ? new Intl.DateTimeFormat('en-US', {
              timeZone,
              year: 'numeric',
              month: 'numeric',
              day: 'numeric',
              hour: 'numeric',
              hourCycle: 'h23',
            })
          : new Intl.DateTimeFormat('en-GB', {
              timeZone,
              weekday: 'short',
              year: 'numeric',
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
              hourCycle: 'h23',
              ...(kind === 'show' ? { timeZoneName: 'shortOffset' } : {}),
            }),
      );
    } catch {
      formats.set(key, null);
    }
  }
  return formats.get(key);
}

// The civil date of an instant in a zone, as numbers.
function civil(date, zone) {
  const f = formatIn(zone, 'parts');
  if (!f) return null;
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day) };
}

// A number is a Unix time: 12+ digits are milliseconds, 15+ microseconds, 18+ nanoseconds.
function parse(text) {
  const t = text.trim();
  if (t === '') return { ms: Date.now(), how: 'Showing the current time.' };
  if (/^[-+]?\d+(\.\d+)?$/u.test(t)) {
    const n = Number(t);
    const digits = t.replace(/^[-+]/u, '').split('.')[0].length;
    if (digits >= 18) return { ms: n / 1e6, how: 'Read as nanoseconds.' };
    if (digits >= 15) return { ms: n / 1e3, how: 'Read as microseconds.' };
    if (digits >= 12) return { ms: n, how: 'Read as milliseconds.' };
    return { ms: n * 1000, how: 'Read as seconds.' };
  }
  const iso = t.replace(/^(\d{4}-\d{2}-\d{2})[ ](\d)/u, '$1T$2');
  const ms = Date.parse(iso);
  if (Number.isNaN(ms) || !Number.isFinite(new Date(ms).getTime())) return null;
  const how = /^\d{4}-\d{2}-\d{2}$/u.test(iso)
    ? 'Read as a date at midnight UTC.'
    : /(Z|[+-]\d{2}:?\d{2}|UTC|GMT)$/iu.test(iso)
      ? 'Read as a date with its own offset.'
      : 'Read as a date in your time zone.';
  return { ms, how };
}

function valid(got) {
  return got !== null && Number.isFinite(new Date(got.ms).getTime());
}

function relative(ms) {
  const diff = (ms - Date.now()) / 1000;
  if (Math.abs(diff) < 1) return 'now';
  for (const [unit, size] of UNITS)
    if (Math.abs(diff) >= size || unit === 'second')
      return rtf.format(Math.round(diff / size), unit);
  return 'now';
}

function isoWeek(y, m, d) {
  const t = Date.UTC(y, m - 1, d);
  const wd = (new Date(t).getUTCDay() + 6) % 7; // Monday 0
  const thursday = t + (3 - wd) * DAY;
  const year = new Date(thursday).getUTCFullYear();
  const week = 1 + Math.floor((thursday - Date.UTC(year, 0, 1)) / (7 * DAY));
  return { year, week, wd };
}

const leap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const monthDays = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const plural = (n, word) => `${num.format(n)} ${word}${n === 1 ? '' : 's'}`;

function pairs(list) {
  return list.flatMap(([label, value, cls]) => {
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = value;
    dd.title = value;
    if (cls) dd.className = cls;
    return [dt, dd];
  });
}

function setNote(el, text, cls = '') {
  el.textContent = text;
  el.className = `note ${cls}`.trim();
}

function zoneOptions(select, keep) {
  const options = [LOCAL, ...zones].map((z) => {
    const o = document.createElement('option');
    o.value = z;
    o.textContent = z === LOCAL ? 'Your time' : z;
    return o;
  });
  select.replaceChildren(...options);
  select.value = [LOCAL, ...zones].includes(keep) ? keep : LOCAL;
}

// ---- Convert ----
function renderConvert() {
  const got = parse(input.value);
  if (!valid(got)) {
    setNote($('note'), 'Not a timestamp or a date I can read.', 'bad');
    for (const id of ['rows', 'cal', 'zones']) $(id).replaceChildren();
    relCell = null;
    return;
  }
  setNote($('note'), got.how);
  const date = new Date(got.ms);
  const ms = date.getTime();
  shown = ms;
  $('rows').replaceChildren(
    ...pairs([
      ['Seconds', String(Math.floor(ms / 1000))],
      ['Milliseconds', String(Math.round(ms))],
      ['ISO 8601', date.toISOString()],
      ['UTC', `${formatIn('UTC', 'plain')?.format(date) ?? ''} UTC`],
      ['Your time', formatIn(LOCAL)?.format(date) ?? ''],
      ['Relative', relative(ms), 'rel'],
    ]),
  );
  relCell = /** @type {HTMLElement} */ ($('rows').lastElementChild);

  const c = civil(date, calZone.value) ?? civil(date, LOCAL);
  const { year, week, wd } = isoWeek(c.y, c.m, c.d);
  const doy = (Date.UTC(c.y, c.m - 1, c.d) - Date.UTC(c.y, 0, 1)) / DAY + 1;
  const total = leap(c.y) ? 366 : 365;
  const names = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  $('cal').replaceChildren(
    ...pairs([
      ['Date', `${c.y}-${String(c.m).padStart(2, '0')}-${String(c.d).padStart(2, '0')}`],
      ['Weekday', names[wd]],
      ['ISO week', `${year}-W${String(week).padStart(2, '0')}-${wd + 1}`],
      ['Day of year', `${doy} of ${total}`],
      ['Quarter', `Q${Math.ceil(c.m / 3)} ${c.y}`],
      ['Month', `${monthDays(c.y, c.m)} days${leap(c.y) ? ', leap year' : ''}`],
    ]),
  );

  const here = civil(date, LOCAL);
  const hereDay = Date.UTC(here.y, here.m - 1, here.d);
  $('zones').replaceChildren(
    ...zones.map((zone) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = zone;
      name.title = zone;
      const value = document.createElement('b');
      const shift = document.createElement('i');
      const f = formatIn(zone);
      const z = civil(date, zone);
      if (f && z) {
        value.textContent = f.format(date);
        const days = Math.round((Date.UTC(z.y, z.m - 1, z.d) - hereDay) / DAY);
        shift.textContent = days === 0 ? '' : `${days > 0 ? '+' : '−'}${Math.abs(days)} day`;
        shift.title = 'Compared with your date';
      } else {
        value.textContent = 'Unknown time zone';
        value.className = 'bad';
      }
      li.append(name, value, shift);
      return li;
    }),
  );
  if (zones.length === 0) {
    const li = document.createElement('li');
    li.textContent = 'Add time zones in the pane settings.';
    $('zones').append(li);
  }
}

// ---- Batch ----
function renderBatch() {
  const zone = batchZone.value;
  const f = formatIn(zone);
  $('batch-head').textContent = zone === LOCAL ? 'Your time' : zone;
  const lines = batch.value
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '')
    .slice(0, 500);
  let bad = 0;
  csvRows = [['input', 'unix_seconds', 'iso_utc', zone === LOCAL ? 'local' : zone]];
  const body = lines.map((line) => {
    const tr = document.createElement('tr');
    const got = parse(line);
    const cells = [line];
    if (valid(got)) {
      const date = new Date(got.ms);
      cells.push(String(Math.floor(date.getTime() / 1000)), date.toISOString());
      cells.push(f ? f.format(date) : 'Unknown time zone');
      csvRows.push(cells);
    } else {
      bad += 1;
      cells.push('Not readable');
    }
    for (const [i, text] of cells.entries()) {
      const td = document.createElement('td');
      td.textContent = text;
      td.title = text;
      if (cells.length === 2 && i === 1) {
        td.colSpan = 3;
        td.className = 'bad';
      }
      tr.append(td);
    }
    return tr;
  });
  $('batch-out').replaceChildren(...body);
  const ok = lines.length - bad;
  setNote(
    $('batch-note'),
    lines.length === 0
      ? 'Paste timestamps, one a line.'
      : `${plural(ok, 'line')} converted${bad ? `, ${bad} not readable` : ''}`,
    bad ? 'bad' : '',
  );
}

function csv() {
  const quote = (s) => (/[",\n]/u.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
  return csvRows.map((r) => r.map(quote).join(',')).join('\n');
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.append(area);
    area.select();
    let ok;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

// ---- Duration ----
// Whole calendar parts between two local dates, then the rest of the time.
function breakdown(a, b) {
  let y = b.getFullYear() - a.getFullYear();
  let m = b.getMonth() - a.getMonth();
  let d = b.getDate() - a.getDate();
  const clock = (x) => x.getHours() * 3600 + x.getMinutes() * 60 + x.getSeconds();
  let rest = clock(b) - clock(a);
  if (rest < 0) {
    rest += 86_400;
    d -= 1;
  }
  if (d < 0) {
    m -= 1;
    d += new Date(b.getFullYear(), b.getMonth(), 0).getDate();
  }
  if (m < 0) {
    y -= 1;
    m += 12;
  }
  const h = Math.floor(rest / 3600);
  const min = Math.floor((rest % 3600) / 60);
  const parts = [];
  if (y) parts.push(plural(y, 'year'));
  if (m) parts.push(plural(m, 'month'));
  if (d) parts.push(plural(d, 'day'));
  if (h) parts.push(`${h} h`);
  if (min) parts.push(`${min} min`);
  return parts.length ? parts.join(' ') : 'Less than a minute';
}

// Monday to Friday from the start date up to (not including) the end date, in local days.
function businessDays(a, b) {
  const start = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const end = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  const days = Math.round((end - start) / DAY);
  const weeks = Math.floor(days / 7);
  let count = weeks * 5;
  const first = new Date(start).getUTCDay();
  for (let i = 0; i < days % 7; i += 1) {
    const wd = (first + i) % 7;
    if (wd !== 0 && wd !== 6) count += 1;
  }
  return { days, count };
}

function renderDuration() {
  const a = parse(from.value);
  const b = parse(to.value);
  const out = $('dur');
  if (!valid(a) || !valid(b)) {
    setNote($('dur-note'), `The ${valid(a) ? 'To' : 'From'} time is not readable.`, 'bad');
    $('dur-main').textContent = '';
    out.replaceChildren();
    return;
  }
  const back = b.ms < a.ms;
  const start = new Date(Math.min(a.ms, b.ms));
  const end = new Date(Math.max(a.ms, b.ms));
  const ms = end.getTime() - start.getTime();
  setNote(
    $('dur-note'),
    back ? 'To is before From, so this is how far back it goes.' : 'Calendar parts use your time.',
  );
  $('dur-main').textContent = breakdown(start, end);
  const biz = businessDays(start, end);
  out.replaceChildren(
    ...[
      ['Days', num.format(ms / DAY)],
      ['Weeks', num.format(ms / (7 * DAY))],
      ['Hours', num.format(ms / 3_600_000)],
      ['Minutes', num.format(Math.floor(ms / 60_000))],
      ['Seconds', num.format(Math.floor(ms / 1000))],
      ['Business days', num.format(biz.count)],
      ['Weekend days', num.format(biz.days - biz.count)],
      ['Calendar days', num.format(biz.days)],
    ].map(([label, value]) => {
      const div = document.createElement('div');
      div.append(...pairs([[label, value]]));
      return div;
    }),
  );
}

// ---- Tabs, saving, wiring ----
function render() {
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
  for (const p of /** @type {NodeListOf<HTMLElement>} */ (
    document.querySelectorAll('[data-panel]')
  ))
    p.hidden = p.dataset.panel !== tab;
  if (tab === 'convert') renderConvert();
  if (tab === 'batch') renderBatch();
  if (tab === 'duration') renderDuration();
}

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const state = {
      tab,
      input: input.value.slice(0, 200),
      batch: batch.value.slice(0, 20_000),
      from: from.value.slice(0, 200),
      to: to.value.slice(0, 200),
      calZone: calZone.value,
      batchZone: batchZone.value,
    };
    dash.storage.set('state', state).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

// Every second: an empty input follows the clock; otherwise only "Relative" moves.
function tick() {
  if (tab === 'convert') {
    if (input.value.trim() === '') renderConvert();
    else if (relCell) relCell.textContent = relative(shown);
  }
  if (tab === 'duration' && (from.value.trim() === '' || to.value.trim() === '')) renderDuration();
  setTimeout(tick, 1000 - (Date.now() % 1000));
}

for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => {
    tab = t.dataset.tab ?? 'convert';
    render();
    save();
  });
for (const [el, fn] of /** @type {const} */ ([
  [input, renderConvert],
  [calZone, renderConvert],
  [batch, renderBatch],
  [batchZone, renderBatch],
  [from, renderDuration],
  [to, renderDuration],
]))
  el.addEventListener(el instanceof HTMLSelectElement ? 'change' : 'input', () => {
    fn();
    save();
  });
$('convert-form').addEventListener('submit', (e) => e.preventDefault());
$('now').addEventListener('click', () => {
  input.value = String(Math.floor(Date.now() / 1000));
  renderConvert();
  save();
});
for (const b of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-now]')))
  b.addEventListener('click', () => {
    const f = b.dataset.now === 'from' ? from : to;
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    f.value = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    renderDuration();
    save();
  });
$('csv').addEventListener('click', async () => {
  const ok = csvRows.length > 1 && (await copy(csv()));
  setNote($('batch-note'), ok ? 'CSV copied.' : 'Nothing copied.', ok ? 'ok' : 'bad');
});
dash.onProps((props) => {
  zones = zonesFrom(props);
  zoneOptions(calZone, calZone.value);
  zoneOptions(batchZone, batchZone.value);
  render();
});

/** @type {any} */
let saved = {};
try {
  saved = (await dash.storage.get('state')) ?? {};
} catch (err) {
  dash.log('could not read state:', err.code ?? err);
}
const str = (v, fallback) => (typeof v === 'string' ? v : fallback);
const now = new Date();
tab = ['convert', 'batch', 'duration'].includes(saved.tab) ? saved.tab : 'convert';
input.value = str(saved.input, '');
batch.value = str(
  saved.batch,
  '1763290000\n1763290000000\n2026-01-01T00:00:00Z\n2026-11-16 09:30\nnot a date',
);
from.value = str(saved.from, '');
to.value = str(saved.to, `${now.getFullYear()}-12-31 23:59`);
zoneOptions(calZone, str(saved.calZone, LOCAL));
zoneOptions(batchZone, str(saved.batchZone, zones[0] ?? LOCAL));
render();
tick();
