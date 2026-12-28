// Several named timers that run side by side. Every stretch a timer runs is added to its total
// for that day in dash.storage, shown for today and as a 7-day chart. No network.
const DAY = 86400000;
const SVG = 'http://www.w3.org/2000/svg';
const list = document.getElementById('timers');
const chart = document.getElementById('chart');
const split = document.getElementById('split');
const form = /** @type {HTMLFormElement} */ (document.getElementById('form'));
const field = (name) => /** @type {HTMLInputElement} */ (form.elements.namedItem(name));
const message = document.getElementById('msg');

const savedTimers = await dash.storage.get('timers').catch(() => undefined);
/** @type {{ id: string, name: string, base: number, runFrom: number }[]} */
let timers = Array.isArray(savedTimers)
  ? savedTimers
      .filter((t) => t && typeof t.name === 'string')
      .map((t) => ({
        id: String(t.id),
        name: t.name,
        base: Number.isFinite(t.base) ? t.base : 0,
        runFrom: Number.isFinite(t.runFrom) ? t.runFrom : 0,
      }))
  : [];
const savedTotals = await dash.storage.get('totals').catch(() => undefined);
/** @type {Record<string, Record<string, number>>} day -> timer name -> ms */
let totals = savedTotals && typeof savedTotals === 'object' ? /** @type {any} */ (savedTotals) : {};
let displays = new Map(); // timer id -> element showing its time
let timer;
let lastChart = 0;

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const midnight = (t) => {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};
const elapsed = (t) => t.base + (t.runFrom ? Date.now() - t.runFrom : 0);

function format(ms) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}
function short(ms) {
  if (ms > 0 && ms < 60000) return `${Math.round(ms / 1000)} s`;
  const min = Math.round(ms / 60000);
  return min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`;
}

// Adds a run to the day totals, split at midnight when it crosses one.
function addSpan(name, from, to) {
  let start = from;
  while (start < to) {
    const d = new Date(start);
    const stop = Math.min(to, new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime());
    const key = dayKey(start);
    totals[key] ??= {};
    totals[key][name] = (totals[key][name] ?? 0) + (stop - start);
    start = stop;
  }
  const keep = dayKey(Date.now() - 60 * DAY);
  totals = Object.fromEntries(Object.entries(totals).filter(([key]) => key >= keep));
}

function save(withTotals) {
  const writes = [dash.storage.set('timers', timers)];
  if (withTotals) writes.push(dash.storage.set('totals', totals));
  Promise.all(writes).catch((err) => {
    message.textContent = 'Not saved, storage is busy. Try again in a minute.';
    dash.log('not saved:', err.code ?? err);
  });
}

// Today's and earlier totals, with the stretches still running added on.
function dayTotals(key) {
  const out = { ...(totals[key] ?? {}) };
  const [y, m, d] = key.split('-').map(Number);
  const from = new Date(y, m - 1, d).getTime();
  const to = new Date(y, m - 1, d + 1).getTime();
  for (const t of timers) {
    if (!t.runFrom) continue;
    const a = Math.max(t.runFrom, from);
    const b = Math.min(Date.now(), to);
    if (b > a) out[t.name] = (out[t.name] ?? 0) + (b - a);
  }
  return out;
}

function renderList() {
  document.getElementById('empty').hidden = timers.length > 0;
  displays = new Map();
  list.replaceChildren(
    ...timers.map((t) => {
      const li = document.createElement('li');
      li.className = t.runFrom ? 'running' : '';
      li.innerHTML =
        '<span class="name"></span><span class="time" role="timer"></span><button type="button" class="go"></button><button type="button" class="reset">Reset</button><button type="button" class="del">×</button>';
      const [name, time, go, reset, del] = li.children;
      name.textContent = t.name;
      displays.set(t.id, time);
      go.textContent = t.runFrom ? 'Stop' : 'Start';
      go.setAttribute('aria-label', `${t.runFrom ? 'Stop' : 'Start'} ${t.name}`);
      go.addEventListener('click', () => {
        if (t.runFrom) {
          addSpan(t.name, t.runFrom, Date.now());
          t.base += Date.now() - t.runFrom;
          t.runFrom = 0;
          save(true);
        } else {
          t.runFrom = Date.now();
          save(false);
        }
        render();
      });
      reset.setAttribute('aria-label', `Reset ${t.name}; its day totals stay`);
      reset.addEventListener('click', () => {
        if (t.runFrom) addSpan(t.name, t.runFrom, Date.now());
        t.base = 0;
        t.runFrom = 0;
        save(true);
        render();
      });
      del.setAttribute('aria-label', `Delete ${t.name}`);
      del.addEventListener('click', () => {
        if (t.runFrom) addSpan(t.name, t.runFrom, Date.now());
        timers = timers.filter((x) => x.id !== t.id);
        save(true);
        render();
      });
      return li;
    }),
  );
}

function renderStats() {
  lastChart = Date.now();
  const today = midnight(Date.now());
  const days = Array.from({ length: 7 }, (_, i) => {
    const from = today - (6 - i) * DAY + 3600000 * 3; // safe from DST shifts
    const sums = dayTotals(dayKey(from));
    return { from, ms: Object.values(sums).reduce((a, b) => a + b, 0), sums };
  });
  const W = 280;
  const H = 90;
  const max = Math.max(...days.map((d) => d.ms), 3600000);
  const nodes = [];
  days.forEach((d, i) => {
    const bw = W / 7;
    const h = Math.max((d.ms / max) * (H - 6), 1.5);
    const r = document.createElementNS(SVG, 'rect');
    r.setAttribute('x', String(i * bw + 6));
    r.setAttribute('y', String(H - h));
    r.setAttribute('width', String(bw - 12));
    r.setAttribute('height', String(h));
    r.setAttribute('class', i === 6 ? 'today' : 'bar');
    const title = document.createElementNS(SVG, 'title');
    title.textContent = short(d.ms);
    r.append(title);
    const t = document.createElementNS(SVG, 'text');
    t.setAttribute('x', String(i * bw + bw / 2));
    t.setAttribute('y', String(H + 13));
    t.setAttribute('text-anchor', 'middle');
    t.textContent = new Date(d.from).toLocaleDateString('en-GB', { weekday: 'short' });
    nodes.push(r, t);
  });
  chart.setAttribute('viewBox', `0 0 ${W} ${H + 16}`);
  chart.setAttribute(
    'aria-label',
    `Time tracked per day, last 7 days: ${days.map((d) => short(d.ms)).join(', ')}`,
  );
  chart.replaceChildren(...nodes);

  const todaySums = Object.entries(days[6].sums).sort((a, b) => b[1] - a[1]);
  const top = Math.max(...todaySums.map(([, ms]) => ms), 1);
  document.getElementById('todaytotal').textContent = short(days[6].ms);
  split.replaceChildren(
    ...todaySums.map(([name, ms]) => {
      const li = document.createElement('li');
      li.innerHTML =
        '<span class="name"></span><span class="ms"></span><span class="bar"><span></span></span>';
      li.children[0].textContent = name;
      li.children[1].textContent = short(ms);
      /** @type {HTMLElement} */ (li.children[2].firstElementChild).style.width =
        `${(ms / top) * 100}%`;
      return li;
    }),
  );
  document.getElementById('nosplit').hidden = todaySums.length > 0;
}

function tick() {
  clearTimeout(timer);
  for (const t of timers) {
    const el = displays.get(t.id);
    if (el) el.textContent = format(elapsed(t));
  }
  if (Date.now() - lastChart > 30000) renderStats();
  timer = setTimeout(tick, 1000 - (Date.now() % 1000));
}

function render() {
  renderList();
  renderStats();
  tick();
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = field('name').value.trim();
  if (name === '') return;
  if (['__proto__', 'constructor', 'prototype'].includes(name)) {
    message.textContent = 'Pick another name.';
    return;
  }
  if (timers.length >= 12) {
    message.textContent = 'Up to 12 timers.';
    return;
  }
  if (timers.some((t) => t.name === name)) {
    message.textContent = 'There is already a timer with that name.';
    return;
  }
  message.textContent = '';
  timers.push({ id: `${Date.now()}-${Math.random()}`, name, base: 0, runFrom: 0 });
  form.reset();
  save(false);
  render();
});

render();
