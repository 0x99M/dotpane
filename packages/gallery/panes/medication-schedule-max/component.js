// Your own medicine log kept in dash.storage: today's ticks (and up to a week back), a 14 or
// 30-day history grid per medicine, counts left with the day they run out, and a CSV export.

// Files: a pane's frame can't download, so a file link shows its text to copy (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[download]') ?? null);
  if (link === null || !link.href.startsWith('data:')) return;
  event.preventDefault();
  const text = decodeURIComponent(link.href.slice(link.href.indexOf(',') + 1));
  const box = document.createElement('div');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', link.download || 'Export');
  box.style.cssText =
    'position:fixed;inset:8px;display:flex;flex-direction:column;gap:6px;padding:10px;z-index:9;' +
    'background:var(--dash-bg,#fff);color:var(--dash-text,#17191c);border:1px solid #c3c8d0;border-radius:8px';
  const head = document.createElement('p');
  head.style.cssText = 'margin:0;font-size:12px';
  head.textContent = `${link.download || 'Export'}: select all and copy, then paste into a file.`;
  const area = document.createElement('textarea');
  area.readOnly = true;
  area.value = text;
  area.style.cssText = 'flex:1;min-height:0;font:12px ui-monospace,monospace;resize:none';
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = 'Close';
  close.style.alignSelf = 'flex-end';
  close.addEventListener('click', () => box.remove());
  box.append(head, area, close);
  document.body.append(box);
  area.focus();
  area.select();
});

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const DATE = /^\d{4}-\d{2}-\d{2}/u;
const MAX = 20;
const KEEP_DAYS = 60;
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
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const nowTime = () => {
  const d = new Date();
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fmtDay = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});

// "8, 13:30, 20:00" becomes ["08:00", "13:30", "20:00"]; anything else is dropped.
function parseTimes(v) {
  const list = Array.isArray(v) ? v.map(String) : String(v ?? '').split(/[,;\s]+/u);
  const out = [];
  for (const t of list) {
    const m = /^(\d{1,2})(?:[:.](\d{2}))?$/u.exec(t.trim());
    if (!m) continue;
    const h = Number(m[1]);
    const min = Number(m[2] ?? 0);
    if (h <= 23 && min <= 59) out.push(`${pad(h)}:${pad(min)}`);
  }
  return [...new Set(out)].sort().slice(0, 8);
}

function cleanMeds(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((m) => isObj(m) && str(m.name, 40) !== '')
    .map((m, i) => ({
      id: Number.isFinite(m.id) ? m.id : i + 1,
      name: str(m.name, 40),
      dose: str(m.dose, 40),
      times: parseTimes(m.times),
      per: Number.isInteger(m.per) && m.per >= 1 && m.per <= 20 ? m.per : 1,
      left: Number.isInteger(m.left) && m.left >= 0 && m.left <= 9999 ? m.left : null,
      since: typeof m.since === 'string' && DATE.test(m.since) ? m.since.slice(0, 10) : '',
    }))
    .filter((m) => m.times.length > 0)
    .slice(0, MAX);
}
// Ticks: { "YYYY-MM-DD": ["<id>@HH:MM", ...] }.
function cleanTaken(value) {
  const out = {};
  if (!isObj(value)) return out;
  for (const [d, keys] of Object.entries(value))
    if (DATE.test(d) && Array.isArray(keys))
      out[d.slice(0, 10)] = keys.filter((k) => typeof k === 'string' && k.length < 20);
  return out;
}

const refillOf = (props) => {
  const n = Math.round(Number(props.refillDays));
  return n >= 1 && n <= 60 ? n : 7;
};

let refillDays = refillOf(dash.props);
let meds = [];
let taken = {};
try {
  meds = cleanMeds(await dash.storage.get('meds'));
  taken = cleanTaken(await dash.storage.get('taken'));
} catch (err) {
  dash.log('could not read the log:', err.code ?? err);
}
let view = 'today';
let back = 0; // days back from today on the Today view, 0 to 6
let span = 30;
let editing = 0;
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const oldest = dayKey(addDays(today(), -KEEP_DAYS));
    taken = Object.fromEntries(
      Object.entries(taken).filter(([d, keys]) => d >= oldest && keys.length > 0),
    );
    Promise.all([dash.storage.set('meds', meds), dash.storage.set('taken', taken)]).catch((err) =>
      dash.log('not saved:', err.code ?? err),
    );
  }, 1000);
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

const doseKey = (m, t) => `${m.id}@${t}`;
// Doses due on a day: none before the medicine was added, and none later than now today.
function dueOn(m, d, onlyPast) {
  if (m.since && d < m.since) return [];
  const now = dayKey(today());
  if (d > now) return [];
  return onlyPast && d === now ? m.times.filter((t) => t <= nowTime()) : m.times;
}

function toggle(m, t, d) {
  const keys = taken[d] ?? [];
  const key = doseKey(m, t);
  const on = !keys.includes(key);
  taken[d] = on ? [...keys, key] : keys.filter((k) => k !== key);
  if (m.left !== null) m.left = Math.max(0, Math.min(9999, m.left + (on ? -m.per : m.per)));
  save();
}

function renderToday() {
  const d = dayKey(addDays(today(), -back));
  const done = new Set(taken[d] ?? []);
  const now = nowTime();
  const nav = el('div', 'nav');
  const prev = btn(
    '‹',
    'navb',
    () => {
      back = Math.min(6, back + 1);
      render();
      $('prev')?.focus();
    },
    'Day before',
  );
  prev.id = 'prev';
  prev.disabled = back >= 6;
  const next = btn(
    '›',
    'navb',
    () => {
      back = Math.max(0, back - 1);
      render();
      $('next')?.focus();
    },
    'Day after',
  );
  next.id = 'next';
  next.disabled = back === 0;
  nav.append(
    prev,
    el('strong', '', back === 0 ? 'Today' : back === 1 ? 'Yesterday' : fmtDay.format(parseDay(d))),
    next,
  );
  const doses = meds
    .flatMap((m) => (m.since && d < m.since ? [] : m.times.map((t) => ({ m, t }))))
    .sort((a, b) => a.t.localeCompare(b.t) || a.m.name.localeCompare(b.m.name));
  const ul = el('ul');
  for (const { m, t } of doses) {
    const key = doseKey(m, t);
    const isDone = done.has(key);
    const passed = back > 0 || t <= now;
    const li = el('li', isDone ? 'done' : passed ? 'due' : '');
    const tick = btn(
      isDone ? '✓' : '',
      'tick',
      () => {
        toggle(m, t, d);
        render();
        $(`t${key}`)?.focus();
      },
      `${m.name} at ${t}, taken`,
    );
    tick.id = `t${key}`;
    tick.setAttribute('aria-pressed', String(isDone));
    const sub = [m.dose, m.left !== null ? `${m.left} left` : ''].filter(Boolean).join(' · ');
    const text = el('span', 'text');
    text.append(el('span', 'name', m.name));
    if (sub) text.append(el('span', 'sub', sub));
    li.append(el('span', 'time', t), text, tick);
    ul.append(li);
  }
  const count = doses.filter(({ m, t }) => done.has(doseKey(m, t))).length;
  const nodes = [
    nav,
    el(
      'p',
      'note tight',
      doses.length > 0 ? `${count} of ${doses.length} taken` : 'No doses on this day.',
    ),
    ul,
  ];
  if (meds.length === 0) nodes.push(el('p', 'note', 'No medicines yet. Add one with the form.'));
  return nodes;
}

function renderHistory() {
  const days = Array.from({ length: span }, (_, i) => dayKey(addDays(today(), i - span + 1)));
  const bar = el('div', 'row');
  for (const n of [14, 30]) {
    const b = btn(`${n} days`, 'span', () => {
      span = n;
      render();
    });
    b.setAttribute('aria-pressed', String(span === n));
    bar.append(b);
  }
  const csv = /** @type {HTMLAnchorElement} */ (el('a', 'link', 'Save CSV'));
  csv.href = csvUrl();
  csv.download = `medication-log-${dayKey(today())}.csv`;
  bar.append(csv);
  const grid = el('div', 'grid');
  grid.style.setProperty('--days', String(span));
  for (const m of meds) {
    let due = 0;
    let got = 0;
    const cells = el('div', 'cells');
    cells.setAttribute('role', 'img');
    for (const d of days) {
      const list = dueOn(m, d, true);
      const done = new Set(taken[d] ?? []);
      const n = list.filter((t) => done.has(doseKey(m, t))).length;
      due += list.length;
      got += n;
      const c = el(
        'span',
        list.length === 0 ? 'c off' : n === list.length ? 'c full' : n > 0 ? 'c part' : 'c none',
      );
      c.title = `${fmtDay.format(parseDay(d))}: ${list.length === 0 ? 'nothing due' : `${n} of ${list.length} ticked`}`;
      cells.append(c);
    }
    const rate = due > 0 ? Math.round((got / due) * 100) : null;
    cells.setAttribute('aria-label', `${m.name}: ${got} of ${due} doses ticked in ${span} days`);
    const head = el('div', 'ghead');
    head.append(el('span', 'name', m.name), el('span', 'rate', rate === null ? '–' : `${rate}%`));
    grid.append(head, cells);
  }
  const legend = el('p', 'legend');
  legend.append(
    el('span', 'c full'),
    ' all ticked ',
    el('span', 'c part'),
    ' some ',
    el('span', 'c none'),
    ' none',
  );
  const nodes = [bar, grid, legend];
  if (meds.length === 0) nodes.push(el('p', 'note', 'No medicines yet.'));
  return nodes;
}

function csvUrl() {
  const rows = [['date', 'time', 'medicine', 'dose', 'taken']];
  for (let i = KEEP_DAYS; i >= 0; i -= 1) {
    const d = dayKey(addDays(today(), -i));
    const done = new Set(taken[d] ?? []);
    for (const m of meds)
      for (const t of dueOn(m, d, true))
        rows.push([d, t, m.name, m.dose, done.has(doseKey(m, t)) ? 'yes' : 'no']);
  }
  const text = rows
    .map((r) => r.map((v) => (/[",\n]/u.test(v) ? `"${v.replaceAll('"', '""')}"` : v)).join(','))
    .join('\n');
  return `data:text/csv;charset=utf-8,${encodeURIComponent(text)}`;
}

const perDay = (m) => m.times.length * m.per;
const daysLeft = (m) => (m.left === null ? null : Math.floor(m.left / perDay(m)));

function renderRefills() {
  const sorted = [...meds].sort((a, b) => (daysLeft(a) ?? 1e6) - (daysLeft(b) ?? 1e6));
  const ul = el('ul');
  for (const m of sorted) {
    const n = daysLeft(m);
    const soon = n !== null && n <= refillDays;
    const li = el('li', soon ? 'due refill' : 'refill');
    const text = el('span', 'text');
    text.append(el('span', 'name', `${m.name}${soon ? ' · refill soon' : ''}`));
    text.append(
      el(
        'span',
        'sub',
        n === null
          ? 'Not counted. Add the count left in the form.'
          : `${m.left} left · ${perDay(m)} a day · ${n === 0 ? 'runs out today' : `lasts ${plural(n, 'day')}, to ${fmtDay.format(addDays(today(), n))}`}`,
      ),
    );
    const add = /** @type {HTMLInputElement} */ (el('input', 'add'));
    add.type = 'number';
    add.min = '1';
    add.max = '999';
    add.placeholder = '+';
    add.setAttribute('aria-label', `Count to add to ${m.name}`);
    const go = btn(
      'Refilled',
      'go small',
      () => {
        const v = Math.round(Number(add.value));
        if (!(v >= 1 && v <= 999)) {
          add.focus();
          return;
        }
        m.left = Math.min(9999, (m.left ?? 0) + v);
        save();
        render();
      },
      `Add the count to ${m.name}`,
    );
    const tools = el('span', 'tools');
    tools.append(add, go);
    li.append(text, tools);
    ul.append(li);
  }
  const nodes = [ul];
  if (meds.length === 0) nodes.push(el('p', 'note', 'No medicines yet.'));
  return nodes;
}

function pickMed(id) {
  editing = id;
  fill(meds.find((m) => m.id === id));
  render();
  $('name').focus();
}
function fill(m) {
  $('name').value = m?.name ?? '';
  $('dose').value = m?.dose ?? '';
  $('times').value = m ? m.times.join(', ') : '';
  $('per').value = String(m?.per ?? 1);
  $('left').value = m?.left === null || m === undefined ? '' : String(m.left);
}

function medList() {
  const box = el('div', 'meds');
  box.append(el('h3', '', 'Your list'));
  for (const m of meds) {
    const b = btn(m.name, 'chip', () => pickMed(m.id), `Edit ${m.name}`);
    b.setAttribute('aria-current', String(m.id === editing));
    box.append(b);
  }
  return box;
}

function render() {
  for (const b of document.querySelectorAll('.tabs button'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-view') === view));
  const d = dayKey(today());
  const done = new Set(taken[d] ?? []);
  const due = meds.flatMap((m) => dueOn(m, d, true).map((t) => doseKey(m, t)));
  const open = due.filter((k) => !done.has(k)).length;
  const low = meds.filter((m) => (daysLeft(m) ?? 1e6) <= refillDays).length;
  $('status').textContent = [
    open > 0 ? `${open} not ticked yet` : 'all ticked so far',
    low > 0 ? `${low} to refill` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const nodes =
    view === 'history' ? renderHistory() : view === 'refills' ? renderRefills() : renderToday();
  if (meds.length > 0) nodes.push(medList());
  $('main').replaceChildren(...nodes);
  const m = meds.find((x) => x.id === editing);
  if (!m) editing = 0;
  $('ftitle').textContent = m ? `Edit ${m.name}` : 'Add a medicine';
  $('submit').textContent = m ? 'Save' : 'Add';
  $('cancel').hidden = !m;
  $('del').hidden = !m;
}

for (const b of document.querySelectorAll('.tabs button'))
  b.addEventListener('click', () => {
    view = b.getAttribute('data-view') ?? 'today';
    render();
  });

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = str($('name').value, 40);
  const times = parseTimes($('times').value);
  const per = Math.round(Number($('per').value));
  const raw = String($('left').value).trim();
  const left = raw === '' ? null : Math.round(Number(raw));
  if (name === '' || !(per >= 1 && per <= 20)) return;
  if (left !== null && !(left >= 0 && left <= 9999)) return;
  if (times.length === 0) {
    $('times').setCustomValidity('Use times such as 08:00, 20:00');
    $('times').reportValidity();
    return;
  }
  const fields = { name, dose: str($('dose').value, 40), times, per, left };
  const m = meds.find((x) => x.id === editing);
  if (m) Object.assign(m, fields);
  else if (meds.length < MAX)
    meds.push({ id: Math.max(0, ...meds.map((x) => x.id)) + 1, since: dayKey(today()), ...fields });
  save();
  editing = 0;
  fill(undefined);
  render();
  $('name').focus();
});
$('times').addEventListener('input', () => $('times').setCustomValidity(''));
$('cancel').addEventListener('click', () => {
  editing = 0;
  fill(undefined);
  render();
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
  meds = meds.filter((x) => x.id !== editing);
  editing = 0;
  fill(undefined);
  save();
  render();
});

// Redraw each minute (not while typing in the pane) so passed times and a new day show.
function everyMinute() {
  setTimeout(
    () => {
      if (!document.activeElement?.matches('input')) render();
      everyMinute();
    },
    60000 - (Date.now() % 60000) + 50,
  );
}

dash.onProps((props) => {
  refillDays = refillOf(props);
  render();
});
fill(undefined);
render();
everyMinute();
