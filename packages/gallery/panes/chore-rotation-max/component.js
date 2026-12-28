// A weekly chore rota with points, kept in dash.storage: chores rotate every Monday, can be
// swapped or skipped for one week, and a chart shows each person's points over eight weeks.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const KEEP = 12;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));
const dayNumber = (d) =>
  Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
const weekNumber = (monday) => Math.floor((dayNumber(monday) - 4) / 7);
const fmtShort = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

function settingsFrom(props) {
  const raw = (v) =>
    (Array.isArray(v) ? v : []).map((x) => String(x).trim()).filter((x) => x !== '');
  const people = [...new Set(raw(props.people).map((p) => p.slice(0, 30)))].slice(0, 6);
  const seen = new Set();
  const chores = [];
  for (const line of raw(props.chores)) {
    const m = /^(.*?)\s*=\s*(\d{1,2})$/u.exec(line);
    const name = (m ? m[1] : line).slice(0, 30);
    if (name === '' || seen.has(name)) continue;
    seen.add(name);
    chores.push({ name, points: m ? Math.max(1, Number(m[2])) : 1 });
  }
  return { people, chores: chores.slice(0, 20) };
}
function cleanLog(value) {
  const out = {};
  if (!isObj(value)) return out;
  const map = (v) =>
    Object.fromEntries(Object.entries(isObj(v) ? v : {}).filter(([, p]) => typeof p === 'string'));
  for (const [week, w] of Object.entries(value))
    if (DATE.test(week) && isObj(w))
      out[week] = {
        done: map(w.done),
        swap: map(w.swap),
        skip: Array.isArray(w.skip) ? w.skip.filter((c) => typeof c === 'string') : [],
      };
  return out;
}

let set = settingsFrom(dash.props);
let log = {};
try {
  log = cleanLog(await dash.storage.get('log'));
} catch (err) {
  dash.log('could not read the rota:', err.code ?? err);
}
let view = 'week';
let offset = 0;
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const keep = Object.keys(log).sort().slice(-KEEP);
    log = Object.fromEntries(keep.map((k) => [k, log[k]]));
    dash.storage.set('log', log).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const weekOf = (key) => log[key] ?? { done: {}, swap: {}, skip: [] };
function rotaFor(monday, i) {
  const n = set.people.length;
  return set.people[(((i + weekNumber(monday)) % n) + n) % n];
}
// Who has each chore in a week, after swaps, and whether it is skipped or done.
function weekRows(monday) {
  const w = weekOf(dayKey(monday));
  return set.chores.map((c, i) => {
    const rota = rotaFor(monday, i);
    const swapped = set.people.includes(w.swap[c.name]) ? w.swap[c.name] : '';
    const skip = w.skip.includes(c.name);
    const doneBy = set.people.includes(w.done[c.name]) ? w.done[c.name] : '';
    return { ...c, i, rota, who: swapped || rota, swapped: Boolean(swapped), skip, doneBy };
  });
}
function pointsIn(monday) {
  const pts = new Map(set.people.map((p) => [p, 0]));
  for (const r of weekRows(monday))
    if (r.doneBy && !r.skip) pts.set(r.doneBy, (pts.get(r.doneBy) ?? 0) + r.points);
  return pts;
}

function update(monday, fn) {
  const key = dayKey(monday);
  const w = weekOf(key);
  fn(w);
  log[key] = w;
  save();
}

/** @returns {any} */
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (['chore', 'wname', 'lt'].includes(cls)) e.dataset.dashPrivate = '';
  if (text !== undefined) e.textContent = text;
  return e;
}

function renderWeek(monday, focus) {
  const future = offset > 0;
  const rows = weekRows(monday);
  /** @type {HTMLElement | undefined} */
  let target;
  $('list').replaceChildren(
    ...rows.map((r) => {
      const li = el('li', r.skip ? 'skip' : r.doneBy ? 'done' : '');
      const tick = el('button', 'tick', r.doneBy ? '✓' : '');
      tick.type = 'button';
      tick.disabled = future || r.skip;
      tick.setAttribute('aria-pressed', String(Boolean(r.doneBy)));
      tick.setAttribute('aria-label', `${r.name} done`);
      tick.addEventListener('click', () => {
        update(monday, (w) => {
          w.done = Object.fromEntries(Object.entries(w.done).filter(([c]) => c !== r.name));
          if (!r.doneBy) w.done[r.name] = r.who;
        });
        render(`t${r.i}`);
      });
      const name = el('span', 'chore', r.name);
      name.append(el('small', '', plural(r.points, 'pt')));
      if (r.swapped) name.append(el('em', '', `swapped from ${r.rota}`));
      if (r.skip) name.append(el('em', '', 'skipped'));
      const select = el('select');
      select.setAttribute('aria-label', `Who does ${r.name}`);
      for (const p of set.people) {
        const o = el('option', '', p === r.rota ? p : `${p} (swap)`);
        o.setAttribute('value', p);
        select.append(o);
      }
      select.value = r.who;
      select.disabled = r.skip;
      select.addEventListener('change', () => {
        update(monday, (w) => {
          w.swap = Object.fromEntries(Object.entries(w.swap).filter(([c]) => c !== r.name));
          if (select.value !== r.rota) w.swap[r.name] = select.value;
          if (w.done[r.name]) w.done[r.name] = select.value;
        });
        render(`s${r.i}`);
      });
      const skip = el('button', 'skip', 'Skip');
      skip.type = 'button';
      skip.setAttribute('aria-pressed', String(r.skip));
      skip.setAttribute('aria-label', `Skip ${r.name} this week`);
      skip.addEventListener('click', () => {
        update(monday, (w) => {
          w.skip = r.skip ? w.skip.filter((c) => c !== r.name) : [...w.skip, r.name];
        });
        render(`k${r.i}`);
      });
      if (focus === `t${r.i}`) target = tick;
      if (focus === `s${r.i}`) target = select;
      if (focus === `k${r.i}`) target = skip;
      li.append(tick, name, select, skip);
      return li;
    }),
  );
  const pts = pointsIn(monday);
  const owed = new Map(set.people.map((p) => [p, 0]));
  for (const r of rows) if (!r.skip) owed.set(r.who, (owed.get(r.who) ?? 0) + r.points);
  const left = rows.filter((r) => !r.skip && !r.doneBy).length;
  const people = set.people.map((p) => {
    const div = el('div', 'person');
    const top = el('div', 'top');
    const got = pts.get(p) ?? 0;
    const all = owed.get(p) ?? 0;
    top.append(el('b', '', p), el('span', '', `${got} of ${all} pts`));
    const meter = el('div', 'meter');
    const bar = el('i');
    bar.style.width = `${all > 0 ? Math.min(100, (got / all) * 100) : 0}%`;
    meter.append(bar);
    meter.setAttribute('role', 'img');
    meter.setAttribute('aria-label', `${p}: ${got} of ${all} points done`);
    div.append(top, meter);
    return div;
  });
  $('score').replaceChildren(
    el('h2', '', future ? 'Planned' : left === 0 ? 'All done' : `${plural(left, 'chore')} left`),
    ...people,
  );
  target?.focus();
}

function svgEl(tag, attrs, text) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

function renderFair() {
  const thisMonday = mondayOf(today());
  const weeks = Array.from({ length: 8 }, (_, i) => addDays(thisMonday, (i - 7) * 7));
  const data = weeks.map((m) => pointsIn(m));
  const max = Math.max(1, ...data.flatMap((pts) => [...pts.values()]));
  const w = 520;
  const h = 170;
  const left = 24;
  const bottom = 18;
  const n = set.people.length;
  const slot = (w - left) / 8;
  const barW = Math.max(3, (slot - 10) / n);
  const y = (v) => h - bottom - (v / max) * (h - bottom - 8);
  const nodes = [];
  for (const v of [0, Math.round(max / 2), max]) {
    nodes.push(svgEl('line', { x1: left, x2: w, y1: y(v), y2: y(v) }));
    nodes.push(svgEl('text', { x: left - 4, y: y(v) + 4, 'text-anchor': 'end' }, String(v)));
  }
  weeks.forEach((m, wi) => {
    const x0 = left + wi * slot + 5;
    set.people.forEach((p, pi) => {
      const v = data[wi].get(p) ?? 0;
      const rect = svgEl('rect', {
        class: `c${pi % 5}`,
        x: x0 + pi * barW,
        y: y(v),
        width: barW - 1,
        height: Math.max(0, h - bottom - y(v)),
        rx: 1,
      });
      rect.append(svgEl('title', {}, `${p}, week of ${fmtShort.format(m)}: ${plural(v, 'point')}`));
      nodes.push(rect);
    });
    nodes.push(
      svgEl(
        'text',
        { x: x0 + (slot - 10) / 2, y: h - 4, 'text-anchor': 'middle' },
        wi === 7 ? 'Now' : fmtShort.format(m),
      ),
    );
  });
  const svg = $('chart');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.replaceChildren(...nodes);
  const totals = set.people.map((p) => data.reduce((s, pts) => s + (pts.get(p) ?? 0), 0));
  const sum = totals.reduce((a, b) => a + b, 0);
  const share = n > 0 ? sum / n : 0;
  svg.setAttribute(
    'aria-label',
    `Points over the last eight weeks: ${set.people.map((p, i) => `${p} ${totals[i]}`).join(', ')}`,
  );
  $('legend').replaceChildren(
    ...set.people.map((p, i) => {
      const span = el('span');
      span.append(el('i', `c${i % 5}`), p);
      return span;
    }),
  );
  const top = Math.max(1, ...totals);
  $('totals').replaceChildren(
    ...set.people.map((p, i) => {
      const li = el('li');
      const meter = el('div', 'meter');
      const bar = el('i');
      bar.style.width = `${(totals[i] / top) * 100}%`;
      meter.append(bar);
      const diff = Math.round(totals[i] - share);
      const text =
        sum === 0
          ? 'no points yet'
          : `${totals[i]} pts · ${diff === 0 ? 'fair share' : diff > 0 ? `${diff} over a fair share` : `${-diff} under a fair share`}`;
      li.append(el('b', '', p), meter, el('span', diff > 0 ? 'diff up' : 'diff', text));
      return li;
    }),
  );
}

function render(focus) {
  for (const b of document.querySelectorAll('.tabs button'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-view') === view));
  const ready = set.people.length > 0 && set.chores.length > 0;
  $('empty').hidden = ready;
  $('v-week').hidden = !ready || view !== 'week';
  $('v-fair').hidden = !ready || view !== 'fair';
  $('nav').hidden = view !== 'week';
  const monday = addDays(mondayOf(today()), 7 * offset);
  $('when').textContent =
    offset === 0
      ? `This week · ${fmtShort.format(monday)}`
      : offset === -1
        ? `Last week · ${fmtShort.format(monday)}`
        : offset === 1
          ? `Next week · ${fmtShort.format(monday)}`
          : `Week of ${fmtShort.format(monday)}`;
  $('prev').disabled = offset <= -(KEEP - 1);
  if (!ready) return;
  if (view === 'week') renderWeek(monday, focus);
  else renderFair();
}

for (const b of document.querySelectorAll('.tabs button'))
  b.addEventListener('click', () => {
    view = b.getAttribute('data-view') ?? 'week';
    render();
  });
$('prev').addEventListener('click', () => {
  offset -= 1;
  render();
});
$('next').addEventListener('click', () => {
  offset += 1;
  render();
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
  set = settingsFrom(props);
  render();
});
render();
atMidnight();
