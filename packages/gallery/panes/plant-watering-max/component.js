// Plant care kept in dash.storage: each plant has a watering interval per season and a log of
// the days it was watered. Views for what is due, every plant's last eight weeks, and history.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const MAX = 40;
const KEEP = 60;
const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const parseDay = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const between = (a, b) => Math.round((b.getTime() - a.getTime()) / 86400000);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const fmtDay = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long',
  day: 'numeric',
  month: 'short',
});
const interval = (v, d) => (Number.isInteger(v) && v >= 1 && v <= 90 ? v : d);

function clean(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((p) => isObj(p) && str(p.name, 40) !== '')
    .map((p, i) => {
      const every = Array.isArray(p.every) ? p.every : [];
      const log = Array.isArray(p.log)
        ? p.log.filter((d) => typeof d === 'string' && DATE.test(d))
        : [];
      return {
        id: Number.isFinite(p.id) ? p.id : i + 1,
        name: str(p.name, 40),
        room: str(p.room, 24),
        every: [7, 5, 8, 12].map((d, k) => interval(every[k], d)),
        log: [...new Set(log)].sort().slice(-KEEP),
      };
    })
    .slice(0, MAX);
}

let south = String(dash.props.hemisphere).startsWith('South');
let plants = [];
try {
  plants = clean(await dash.storage.get('plants'));
} catch (err) {
  dash.log('could not read plants:', err.code ?? err);
}
let view = 'due';
let editing = 0;
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('plants', plants).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

// 0 spring, 1 summer, 2 autumn, 3 winter: March to May is spring in the north.
const seasonOf = (d) => Math.floor(((d.getMonth() + (south ? 6 : 0) + 10) % 12) / 3);
const lastOf = (p) => p.log[p.log.length - 1] ?? '';
const everyNow = (p) => p.every[seasonOf(today())];
function left(p) {
  const last = lastOf(p);
  if (!last) return 0;
  return between(today(), addDays(parseDay(last), everyNow(p)));
}
// The average gap between the last few waterings, or null with fewer than three.
function realEvery(p) {
  const recent = p.log.slice(-6).map(parseDay);
  if (recent.length < 3) return null;
  return Math.round(between(recent[0], recent[recent.length - 1]) / (recent.length - 1));
}

function water(p) {
  const key = dayKey(today());
  if (lastOf(p) === key) p.log = p.log.slice(0, -1);
  else p.log = [...p.log, key].slice(-KEEP);
  save();
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function btn(text, cls, onClick, label) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = text;
  if (label) b.setAttribute('aria-label', label);
  b.addEventListener('click', onClick);
  return b;
}

function dueText(n) {
  if (n < 0) return `${plural(-n, 'day')} late`;
  if (n === 0) return 'due today';
  if (n === 1) return 'due tomorrow';
  return `in ${n} days`;
}

function strip(p) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'strip');
  svg.setAttribute('viewBox', '0 0 112 22');
  svg.setAttribute('role', 'img');
  const now = today();
  const done = new Set(p.log);
  let count = 0;
  for (let i = 0; i < 56; i += 1) {
    const d = addDays(now, i - 55);
    const on = done.has(dayKey(d));
    if (on) count += 1;
    const r = document.createElementNS(SVG, 'rect');
    r.setAttribute('x', String(i * 2));
    r.setAttribute('y', on ? '0' : '9');
    r.setAttribute('width', '1.6');
    r.setAttribute('height', on ? '22' : '4');
    if (on || i === 55)
      r.setAttribute('class', `${on ? 'on' : ''}${i === 55 ? ' now' : ''}`.trim());
    svg.append(r);
  }
  svg.setAttribute(
    'aria-label',
    `${p.name}: watered ${plural(count, 'time')} in the last eight weeks`,
  );
  return svg;
}

function row(p, extra) {
  const n = left(p);
  const done = lastOf(p) === dayKey(today());
  const li = el('li', done ? '' : n < 0 ? 'late' : n === 0 ? 'today' : '');
  const pick = btn(
    p.name,
    'pick',
    () => {
      pickPlant(p.id);
      $('name').focus();
    },
    `Edit ${p.name}`,
  );
  pick.setAttribute('aria-current', String(p.id === editing));
  const w = btn(
    done ? 'Done' : 'Water',
    'water',
    () => {
      water(p);
      render();
      $(`w${p.id}`)?.focus();
    },
    done ? `Undo watering ${p.name}` : `Water ${p.name}`,
  );
  w.id = `w${p.id}`;
  w.setAttribute('aria-pressed', String(done));
  const parts = [p.room, done ? `watered today, next ${dueText(n)}` : dueText(n), extra].filter(
    Boolean,
  );
  li.append(pick, w, el('span', 'sub', parts.join(' · ')));
  return li;
}

function renderDue() {
  const now = dayKey(today());
  const sorted = [...plants].sort((a, b) => left(a) - left(b) || a.room.localeCompare(b.room));
  const groups = [
    { title: 'Overdue', cls: 'late', list: sorted.filter((p) => left(p) < 0 && lastOf(p) !== now) },
    { title: 'Today', cls: '', list: sorted.filter((p) => left(p) === 0 && lastOf(p) !== now) },
    { title: 'Watered today', cls: '', list: sorted.filter((p) => lastOf(p) === now) },
    {
      title: 'Next 7 days',
      cls: '',
      list: sorted.filter((p) => left(p) > 0 && left(p) <= 7 && lastOf(p) !== now),
    },
  ];
  const nodes = [];
  for (const { title, list, cls } of groups) {
    if (list.length === 0) continue;
    nodes.push(el('h3', cls, `${title} · ${list.length}`));
    const ul = el('ul');
    ul.append(...list.map((p) => row(p, `every ${everyNow(p)} d`)));
    nodes.push(ul);
  }
  const later = sorted.filter((p) => left(p) > 7 && lastOf(p) !== now).length;
  if (later > 0) nodes.push(el('p', 'note', `${plural(later, 'more plant')} later than a week.`));
  if (plants.length === 0) nodes.push(el('p', 'note', 'No plants yet. Add one with the form.'));
  return nodes;
}

function renderAll() {
  const rooms = [...new Set(plants.map((p) => p.room))].sort((a, b) => a.localeCompare(b));
  const nodes = [];
  for (const room of rooms) {
    nodes.push(el('h3', '', room || 'No room'));
    const ul = el('ul');
    for (const p of plants
      .filter((x) => x.room === room)
      .sort((a, b) => a.name.localeCompare(b.name))) {
      const real = realEvery(p);
      const li = row(
        p,
        real === null ? `every ${everyNow(p)} d` : `plan ${everyNow(p)} d, really ~${real} d`,
      );
      li.querySelector('.water')?.before(strip(p));
      ul.append(li);
    }
    nodes.push(ul);
  }
  if (plants.length === 0) nodes.push(el('p', 'note', 'No plants yet. Add one with the form.'));
  return nodes;
}

function renderLog() {
  const entries = [];
  for (const p of plants) for (const d of p.log) entries.push({ p, d });
  entries.sort((a, b) => b.d.localeCompare(a.d) || a.p.name.localeCompare(b.p.name));
  const now = today();
  const nodes = [];
  let day = '';
  let ul = el('ul', 'log');
  for (const { p, d } of entries.slice(0, 150)) {
    if (d !== day) {
      day = d;
      const ago = between(parseDay(d), now);
      nodes.push(
        el('h3', '', ago === 0 ? 'Today' : ago === 1 ? 'Yesterday' : fmtDay.format(parseDay(d))),
      );
      ul = el('ul', 'log');
      nodes.push(ul);
    }
    const li = el('li');
    li.append(
      el('span', 'pick', p.name),
      btn(
        '×',
        'undo',
        () => {
          p.log = p.log.filter((x) => x !== d);
          save();
          render();
        },
        `Remove ${p.name} on ${d}`,
      ),
      el('span', 'sub', p.room || ''),
    );
    ul.append(li);
  }
  if (entries.length === 0) nodes.push(el('p', 'note', 'Nothing watered yet.'));
  return nodes;
}

function pickPlant(id) {
  editing = id;
  fill(plants.find((p) => p.id === id));
  render();
}

function renderForm() {
  const p = plants.find((x) => x.id === editing);
  if (!p) editing = 0;
  $('ftitle').textContent = p ? `Edit ${p.name}` : 'Add a plant';
  $('submit').textContent = p ? 'Save' : 'Add';
  $('cancel').hidden = !p;
  $('del').hidden = !p;
  $('last').hidden = Boolean(p);
  $('lastlabel').hidden = Boolean(p);
}

function fill(p) {
  $('name').value = p?.name ?? '';
  $('room').value = p?.room ?? '';
  const every = p?.every ?? [7, 5, 8, 12];
  every.forEach((v, k) => {
    $(`e${k}`).value = String(v);
  });
  $('last').value = p ? '' : dayKey(today());
}

function render() {
  for (const b of document.querySelectorAll('.tabs button'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-view') === view));
  const season = SEASONS[seasonOf(today())];
  const due = plants.filter((p) => left(p) <= 0 && lastOf(p) !== dayKey(today())).length;
  $('season').textContent =
    `${season[0].toUpperCase()}${season.slice(1)} · ${due > 0 ? `${due} to water` : 'all watered'}`;
  $('all').disabled = due === 0;
  $('main').replaceChildren(
    ...(view === 'due' ? renderDue() : view === 'all' ? renderAll() : renderLog()),
  );
  const before = editing;
  renderForm();
  if (before !== editing) fill(undefined);
}

for (const b of document.querySelectorAll('.tabs button'))
  b.addEventListener('click', () => {
    view = b.getAttribute('data-view') ?? 'due';
    render();
  });

$('all').addEventListener('click', () => {
  const key = dayKey(today());
  for (const p of plants)
    if (left(p) <= 0 && lastOf(p) !== key) p.log = [...p.log, key].slice(-KEEP);
  save();
  render();
});

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = str($('name').value, 40);
  const every = [0, 1, 2, 3].map((k) => Math.round(Number($(`e${k}`).value)));
  if (name === '' || every.some((v) => !(v >= 1 && v <= 90))) return;
  const room = str($('room').value, 24);
  const p = plants.find((x) => x.id === editing);
  if (p) Object.assign(p, { name, room, every });
  else if (plants.length < MAX) {
    const last = String($('last').value);
    const id = Math.max(0, ...plants.map((x) => x.id)) + 1;
    plants.push({ id, name, room, every, log: DATE.test(last) ? [last] : [] });
  }
  save();
  editing = 0;
  fill(undefined);
  render();
  $('name').focus();
});
$('cancel').addEventListener('click', () => {
  editing = 0;
  fill(undefined);
  render();
  $('name').focus();
});
$('del').addEventListener('click', () => {
  const b = $('del');
  if (b.dataset.armed !== '1') {
    b.dataset.armed = '1';
    b.textContent = 'Sure?';
    setTimeout(() => {
      b.dataset.armed = '';
      b.textContent = 'Delete';
    }, 3000);
    return;
  }
  b.dataset.armed = '';
  b.textContent = 'Delete';
  plants = plants.filter((x) => x.id !== editing);
  editing = 0;
  fill(undefined);
  save();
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
  south = String(props.hemisphere).startsWith('South');
  render();
});
fill(undefined);
render();
atMidnight();
