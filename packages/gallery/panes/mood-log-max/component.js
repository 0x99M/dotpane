// A mood log with tags and notes: a 90-day calendar to pick and edit any day, the average
// mood by weekday, and the average mood on days with each tag. One storage value per month.
const SVG = 'http://www.w3.org/2000/svg';
const MOODS = ['Awful', 'Bad', 'Okay', 'Good', 'Great'];
const DAYS = 90;
const KEEP_MONTHS = 13;
const MONTH_KEY = /^m:(\d{4}-\d{2})$/u;
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const fmtDay = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const note = /** @type {HTMLTextAreaElement} */ (document.getElementById('note'));
const status = document.getElementById('status');

function tagsFrom(props) {
  const raw = Array.isArray(props.tags) ? props.tags : [];
  const names = raw.map((t) => String(t).trim().toLowerCase().slice(0, 24)).filter(Boolean);
  return [...new Set(names)].slice(0, 12);
}

function cleanEntry(e) {
  if (e === null || typeof e !== 'object') return null;
  const m = Number.isInteger(e.m) && e.m >= 1 && e.m <= 5 ? e.m : 0;
  const n = typeof e.n === 'string' ? e.n.slice(0, 280) : '';
  const t = Array.isArray(e.t)
    ? [...new Set(e.t.filter((x) => typeof x === 'string').map((x) => x.slice(0, 24)))].slice(0, 12)
    : [];
  return m > 0 || n !== '' || t.length > 0 ? { m, n, t } : null;
}

// entries: { 'YYYY-MM-DD': { m, n, t } }, read from the values m:YYYY-MM.
let entries = {};
let tags = tagsFrom(dash.props);
let selected = dayKey(today());
const dirty = new Set();
try {
  const keys = (await dash.storage.keys()).filter((k) => MONTH_KEY.test(k));
  for (const key of keys) {
    const month = MONTH_KEY.exec(key)[1];
    const value = await dash.storage.get(key);
    if (value === null || typeof value !== 'object') continue;
    for (const [dd, e] of Object.entries(value)) {
      const clean = /^\d{2}$/u.test(dd) ? cleanEntry(e) : null;
      if (clean) entries[`${month}-${dd}`] = clean;
    }
  }
} catch (err) {
  dash.log('could not read the log:', err.code ?? err);
}
let timer;

// Only the months that changed are written, a second after the last change.
function save(day) {
  dirty.add(day.slice(0, 7));
  clearTimeout(timer);
  status.textContent = '· saving';
  timer = setTimeout(async () => {
    const months = [...dirty];
    dirty.clear();
    const now = today();
    const oldest = dayKey(new Date(now.getFullYear(), now.getMonth() - KEEP_MONTHS + 1, 1));
    try {
      for (const month of months) {
        const value = {};
        for (const [d, e] of Object.entries(entries))
          if (d.startsWith(month) && cleanEntry(e)) value[d.slice(8)] = e;
        if (Object.keys(value).length > 0) await dash.storage.set(`m:${month}`, value);
        else await dash.storage.remove(`m:${month}`);
      }
      for (const key of await dash.storage.keys()) {
        const m = MONTH_KEY.exec(key);
        if (m && `${m[1]}-01` < oldest) await dash.storage.remove(key);
      }
      status.textContent = '· saved';
    } catch (err) {
      status.textContent = err.code === 'LIMIT_REACHED' ? '· storage full' : '· not saved';
      dash.log('not saved:', err.code ?? err);
    }
  }, 1000);
}

function entryFor(day) {
  entries[day] ??= { m: 0, n: '', t: [] };
  return entries[day];
}

function face(mood) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 36 36');
  svg.setAttribute('aria-hidden', 'true');
  const bend = (mood - 3) * 4;
  /** @type {[string, Record<string, string | number>][]} */
  const parts = [
    ['circle', { cx: 18, cy: 18, r: 16, class: 'head' }],
    ['circle', { cx: 12.5, cy: 14, r: 2, class: 'eye' }],
    ['circle', { cx: 23.5, cy: 14, r: 2, class: 'eye' }],
    ['path', { d: `M11 ${24 - bend / 2} Q18 ${24 + bend} 25 ${24 - bend / 2}`, class: 'mouth' }],
  ];
  for (const [tag, attrs] of parts) {
    const el = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    svg.append(el);
  }
  return svg;
}

function renderEdit(focusId) {
  const isToday = selected === dayKey(today());
  const [y, mo, d] = selected.split('-').map(Number);
  document.getElementById('day').textContent =
    `${isToday ? 'Today' : 'Day'} · ${fmtDay.format(new Date(y, mo - 1, d))}`;
  document.getElementById('back').hidden = isToday;
  const entry = entries[selected] ?? { m: 0, n: '', t: [] };
  let focus;

  document.getElementById('faces').replaceChildren(
    ...MOODS.map((name, i) => {
      const mood = i + 1;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'face';
      b.setAttribute('aria-pressed', String(entry.m === mood));
      b.setAttribute('aria-label', name);
      b.title = name;
      b.append(face(mood));
      b.addEventListener('click', () => {
        const e = entryFor(selected);
        e.m = e.m === mood ? 0 : mood;
        save(selected);
        render(`face${mood}`);
      });
      if (focusId === `face${mood}`) focus = b;
      return b;
    }),
  );

  // Tags from the settings, plus any old tag this day still has.
  const shown = [...tags, ...entry.t.filter((t) => !tags.includes(t))];
  document.getElementById('tags').replaceChildren(
    ...shown.map((tag) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = tag;
      b.setAttribute('aria-pressed', String(entry.t.includes(tag)));
      b.addEventListener('click', () => {
        const e = entryFor(selected);
        e.t = e.t.includes(tag) ? e.t.filter((t) => t !== tag) : [...e.t, tag];
        save(selected);
        render(`tag:${tag}`);
      });
      if (focusId === `tag:${tag}`) focus = b;
      return b;
    }),
  );
  if (document.activeElement !== note) note.value = entry.n;
  return focus;
}

function renderCalendar(focusId) {
  const now = today();
  const first = addDays(now, -(DAYS - 1));
  const start = addDays(first, -((first.getDay() + 6) % 7));
  const cells = [];
  let focus;
  for (let d = start; d <= now; d = addDays(d, 1)) {
    const key = dayKey(d);
    if (d < first) {
      cells.push(document.createElement('span'));
      continue;
    }
    const e = entries[key];
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `m${e?.m ?? 0}${key === selected ? ' selected' : ''}`;
    b.setAttribute('aria-label', `${fmtDay.format(d)}: ${e?.m ? MOODS[e.m - 1] : 'no mood'}`);
    b.setAttribute('aria-pressed', String(key === selected));
    b.title = `${fmtDay.format(d)}: ${e?.m ? MOODS[e.m - 1] : 'no mood'}${e?.t.length ? ` · ${e.t.join(', ')}` : ''}`;
    b.addEventListener('click', () => {
      selected = key;
      note.blur();
      render(`cal:${key}`);
    });
    if (focusId === `cal:${key}`) focus = b;
    cells.push(b);
  }
  document.getElementById('calendar').replaceChildren(...cells);
  return focus;
}

function renderStats() {
  const now = today();
  const recent = [];
  for (let i = 0; i < DAYS; i += 1) {
    const d = addDays(now, -i);
    const e = entries[dayKey(d)];
    if (e?.m) recent.push({ d, e });
  }
  const avg = (list) => list.reduce((a, x) => a + x.e.m, 0) / list.length;
  document.getElementById('summary').textContent = recent.length
    ? `Average ${avg(recent).toFixed(1)} · ${recent.length} days`
    : 'No moods yet';

  // Average mood per weekday, Monday first, on a 1–5 scale.
  const svg = document.getElementById('weekdays');
  const W = 210;
  const H = 90;
  const base = H - 14;
  const nodes = [];
  const letters = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  const words = [
    'Mondays',
    'Tuesdays',
    'Wednesdays',
    'Thursdays',
    'Fridays',
    'Saturdays',
    'Sundays',
  ];
  const parts = [];
  letters.forEach((letter, i) => {
    const list = recent.filter((x) => (x.d.getDay() + 6) % 7 === i);
    const value = list.length ? avg(list) : 0;
    const h = (value / 5) * (base - 12);
    const x = i * 30 + 4;
    const r = document.createElementNS(SVG, 'rect');
    r.setAttribute('x', String(x));
    r.setAttribute('y', String(base - h));
    r.setAttribute('width', '22');
    r.setAttribute('height', String(h));
    r.setAttribute('rx', '3');
    r.setAttribute('class', value >= 3.5 ? 'up' : 'down');
    const t = document.createElementNS(SVG, 'text');
    t.setAttribute('x', String(x + 11));
    t.setAttribute('y', String(H - 2));
    t.setAttribute('text-anchor', 'middle');
    t.textContent = letter;
    const v = document.createElementNS(SVG, 'text');
    v.setAttribute('x', String(x + 11));
    v.setAttribute('y', String(base - h - 3));
    v.setAttribute('text-anchor', 'middle');
    v.setAttribute('class', 'value');
    v.textContent = list.length ? value.toFixed(1) : '–';
    nodes.push(r, t, v);
    if (list.length) parts.push(`${words[i]} ${value.toFixed(1)}`);
  });
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.replaceChildren(...nodes);
  svg.setAttribute(
    'aria-label',
    parts.length ? `Average mood by weekday, out of 5: ${parts.join(', ')}` : 'No moods yet',
  );

  // Each tag: how many days had it and their average mood.
  const byTag = new Map();
  for (const x of recent) for (const t of x.e.t) byTag.set(t, [...(byTag.get(t) ?? []), x]);
  const rows = [...byTag]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([tag, list]) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'tag';
      name.textContent = tag;
      const n = document.createElement('span');
      n.className = 'n';
      n.textContent = `${list.length}×`;
      const a = avg(list);
      const v = document.createElement('span');
      v.className = a >= avg(recent) ? 'v up' : 'v down';
      v.textContent = a.toFixed(1);
      li.append(name, n, v);
      return li;
    });
  if (rows.length === 0) {
    const li = document.createElement('li');
    li.className = 'none';
    li.textContent = 'Tag a few days to compare.';
    rows.push(li);
  }
  document.getElementById('tagstats').replaceChildren(...rows);
}

function render(focusId) {
  const a = renderEdit(focusId);
  const b = renderCalendar(focusId);
  renderStats();
  (a ?? b)?.focus();
}

note.addEventListener('input', () => {
  entryFor(selected).n = note.value.slice(0, 280);
  save(selected);
});
note.addEventListener('change', () => renderStats());
document.getElementById('back').addEventListener('click', () => {
  selected = dayKey(today());
  render();
});

function atMidnight() {
  const now = new Date();
  setTimeout(
    () => {
      selected = dayKey(today());
      note.blur();
      render();
      atMidnight();
    },
    addDays(now, 1).getTime() - now.getTime() + 1000,
  );
}

dash.onProps((props) => {
  tags = tagsFrom(props);
  render();
});
render();
atMidnight();
