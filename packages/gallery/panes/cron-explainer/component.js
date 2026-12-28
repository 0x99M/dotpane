// Explains a five-field cron expression in plain English and lists the next five times it
// runs in the viewer's time zone. Runs in the browser only; the expression is kept in storage.
const input = /** @type {HTMLInputElement} */ (document.getElementById('expr'));
const what = document.getElementById('what');
const runsList = document.getElementById('runs');
const partsBox = document.getElementById('parts');

// ---- cron core (the same in Cron studio) ----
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

const when = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function inWords(ms) {
  const min = Math.round(ms / 60000);
  if (min < 60) return `in ${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `in ${h} h`;
  const d = Math.round(h / 24);
  return d < 730 ? `in ${d} days` : `in ${Math.round(d / 365)} years`;
}

function show() {
  const text = input.value;
  let c;
  try {
    c = parseCron(text);
  } catch (err) {
    input.setAttribute('aria-invalid', 'true');
    what.className = 'what bad';
    what.textContent = err instanceof Error ? err.message : 'That expression is not valid';
    partsBox.replaceChildren();
    runsList.replaceChildren();
    return;
  }
  input.removeAttribute('aria-invalid');
  what.className = 'what';
  what.textContent = describe(c);
  partsBox.replaceChildren(
    ...FIELDS.map((f) => {
      const span = document.createElement('span');
      const b = document.createElement('b');
      b.textContent = c[f.key].text;
      span.append(b, f.key === 'day' ? 'day' : f.label);
      span.title = `${f.label}: ${c[f.key].text}`;
      return span;
    }),
  );
  const now = Date.now();
  const runs = nextRuns(c, 5);
  if (runs.length === 0) {
    const li = document.createElement('li');
    li.className = 'none';
    li.textContent = 'This schedule never runs: no date matches it.';
    runsList.replaceChildren(li);
    return;
  }
  runsList.replaceChildren(
    ...runs.map((t) => {
      const li = document.createElement('li');
      const a = document.createElement('span');
      a.textContent = when.format(t);
      const b = document.createElement('span');
      b.className = 'in';
      b.textContent = inWords(t - now);
      li.append(a, b);
      return li;
    }),
  );
}

let timer;
function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage
      .set('expression', input.value.slice(0, 200))
      .catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const fromProps = (props) => String(props.expression ?? '').trim() || '0 9 * * 1-5';
let stored;
try {
  stored = await dash.storage.get('expression');
} catch (err) {
  dash.log('could not read the expression:', err.code ?? err);
}
input.value = typeof stored === 'string' && stored.trim() !== '' ? stored : fromProps(dash.props);
input.addEventListener('input', () => {
  show();
  save();
});
dash.onProps((props) => {
  input.value = fromProps(props);
  show();
  save();
});
show();
// "in 5 min" goes stale, so draw the list again at the start of every minute.
function everyMinute() {
  setTimeout(
    () => {
      show();
      everyMinute();
    },
    60000 - (Date.now() % 60000) + 50,
  );
}
everyMinute();
