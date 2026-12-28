// Your own medicine reminder list: today's doses in time order with a tick for each one taken.
// The list and two weeks of ticks are kept in dash.storage. It gives no advice.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const MAX = 20;
const KEEP_DAYS = 14;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const nowTime = () => {
  const d = new Date();
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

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
      out[d] = keys.filter((k) => typeof k === 'string' && k.length < 20);
  return out;
}

let meds = [];
let taken = {};
try {
  meds = cleanMeds(await dash.storage.get('meds'));
  taken = cleanTaken(await dash.storage.get('taken'));
} catch (err) {
  dash.log('could not read the list:', err.code ?? err);
}
let manage = false;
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

function toggle(key) {
  const d = dayKey(today());
  const keys = taken[d] ?? [];
  taken[d] = keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key];
  save();
  render(key);
}

function renderToday(focusKey) {
  const done = new Set(taken[dayKey(today())] ?? []);
  const now = nowTime();
  const doses = meds
    .flatMap((m) => m.times.map((t) => ({ m, t, key: `${m.id}@${t}` })))
    .sort((a, b) => a.t.localeCompare(b.t) || a.m.name.localeCompare(b.m.name));
  /** @type {HTMLButtonElement | undefined} */
  let focus;
  let count = 0;
  const rows = doses.map(({ m, t, key }) => {
    const isDone = done.has(key);
    if (isDone) count += 1;
    const li = el('li', isDone ? 'done' : t <= now ? 'due' : '');
    const tick = btn(isDone ? '✓' : '', 'tick', () => toggle(key), `${m.name} at ${t}, taken`);
    tick.setAttribute('aria-pressed', String(isDone));
    if (key === focusKey) focus = tick;
    const text = el('span', 'text');
    text.append(el('span', 'name', m.name), el('span', 'sub', m.dose || ' '));
    li.append(el('span', 'time', t), text, tick);
    if (!isDone && t <= now) li.title = 'Time has passed, not ticked yet';
    return li;
  });
  $('list').replaceChildren(...rows);
  $('score').textContent = doses.length > 0 ? `${count} of ${doses.length} taken` : '';
  focus?.focus();
}

// Two presses to delete, as the sandbox has no confirm().
function renderManage() {
  $('list').replaceChildren(
    ...meds.map((m) => {
      const li = el('li', 'med');
      const text = el('span', 'text');
      text.append(
        el('span', 'name', m.name),
        el('span', 'sub', [m.dose, m.times.join(', ')].filter(Boolean).join(' · ')),
      );
      const del = btn(
        'Delete',
        'del',
        () => {
          if (del.dataset.armed !== '1') {
            del.dataset.armed = '1';
            del.textContent = 'Sure?';
            setTimeout(() => {
              del.dataset.armed = '';
              del.textContent = 'Delete';
            }, 3000);
            return;
          }
          meds = meds.filter((x) => x.id !== m.id);
          save();
          render();
        },
        `Delete ${m.name}`,
      );
      li.append(text, del);
      return li;
    }),
  );
  $('score').textContent = `${meds.length} on the list`;
}

function render(focusKey) {
  const label = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  $('day').textContent = manage ? 'Your list' : label.format(today());
  $('manage').textContent = manage ? 'Done' : 'Edit list';
  $('manage').setAttribute('aria-pressed', String(manage));
  $('form').hidden = !manage && meds.length > 0;
  $('empty').hidden = meds.length > 0;
  if (manage) renderManage();
  else renderToday(focusKey);
}

$('manage').addEventListener('click', () => {
  manage = !manage;
  render();
});

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = str($('name').value, 40);
  const times = parseTimes($('times').value);
  if (name === '' || meds.length >= MAX) return;
  if (times.length === 0) {
    $('times').setCustomValidity('Use times such as 08:00, 20:00');
    $('times').reportValidity();
    return;
  }
  const id = Math.max(0, ...meds.map((m) => m.id)) + 1;
  meds.push({ id, name, dose: str($('dose').value, 40), times });
  save();
  for (const f of ['name', 'dose', 'times']) $(f).value = '';
  render();
  $('name').focus();
});
$('times').addEventListener('input', () => $('times').setCustomValidity(''));

// Redraw each minute so a time that passes is marked, and a new day starts with no ticks.
function everyMinute() {
  setTimeout(
    () => {
      if (!manage) render();
      everyMinute();
    },
    60000 - (Date.now() % 60000) + 50,
  );
}

dash.onProps(() => render());
render();
everyMinute();
