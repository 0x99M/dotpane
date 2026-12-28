// Today as time blocks on a timeline, kept in dash.storage per day: add blocks of a kind, see
// a line for now and the block you are in, and press a block to delete it.
const timeline = document.getElementById('timeline');
const picked = document.getElementById('picked');
const msg = document.getElementById('msg');
const startInput = /** @type {HTMLInputElement} */ (document.getElementById('start'));
const endInput = /** @type {HTMLInputElement} */ (document.getElementById('end'));
const titleInput = /** @type {HTMLInputElement} */ (document.getElementById('title'));
const kindSelect = /** @type {HTMLSelectElement} */ (document.getElementById('kind'));
const KINDS = ['Focus', 'Meeting', 'Admin', 'Break', 'Personal'];
const KEEP_DAYS = 60;
const MAX_BLOCKS = 40;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const nowMin = () => {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
};
const toMin = (hm) => {
  const m = /^(\d{2}):(\d{2})$/u.exec(hm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};
const length = (min) => {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h > 0 ? `${String(h)} h${m > 0 ? ` ${String(m)} min` : ''}` : `${String(m)} min`;
};

let settings = read(dash.props);

function read(props) {
  const num = (v, d, lo, hi) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(Math.max(n, lo), hi) : d;
  };
  const start = num(props.dayStart, 7, 0, 22);
  const end = Math.max(num(props.dayEnd, 21, 2, 24), start + 2);
  return { start: start * 60, end: Math.min(end, 24) * 60, twelve: props.clock === '12-hour' };
}

function showTime(min) {
  const h = Math.floor(min / 60) % 24;
  const m = min % 60;
  if (!settings.twelve) return `${pad(h)}:${pad(m)}`;
  return `${String(((h + 11) % 12) + 1)}${m > 0 ? `:${pad(m)}` : ''} ${h < 12 ? 'am' : 'pm'}`;
}

function cleanBlocks(list) {
  return (Array.isArray(list) ? list : [])
    .filter(
      (b) =>
        b &&
        typeof b.title === 'string' &&
        Number.isInteger(b.start) &&
        Number.isInteger(b.end) &&
        b.start >= 0 &&
        b.end <= 1440 &&
        b.end > b.start,
    )
    .map((b, i) => ({
      id: Number.isFinite(b.id) ? b.id : i + 1,
      start: b.start,
      end: b.end,
      title: b.title.slice(0, 60),
      kind: Number.isInteger(b.kind) && b.kind >= 0 && b.kind < KINDS.length ? b.kind : 0,
    }))
    .slice(0, MAX_BLOCKS);
}

function clean(value) {
  const out = {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [k, list] of Object.entries(value)) if (DATE.test(k)) out[k] = cleanBlocks(list);
  return out;
}

let days = {};
try {
  days = clean(await dash.storage.get('blocks'));
} catch (err) {
  dash.log('could not read the blocks:', err.code ?? err);
}
let key = dayKey(new Date());
let chosen = null;
let timer;

const blocks = () => (days[key] ??= []);

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const oldest = dayKey(addDays(new Date(), -KEEP_DAYS));
    days = Object.fromEntries(
      Object.entries(days).filter(([k, list]) => k >= oldest && list.length > 0),
    );
    dash.storage.set('blocks', days).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

// Overlapping blocks share the width: each run of overlaps gets lanes, first free lane wins.
function lanes(list) {
  const out = new Map();
  let group = [];
  let groupEnd = -1;
  const flush = () => {
    const ends = [];
    for (const b of group) {
      let lane = ends.findIndex((e) => e <= b.start);
      if (lane === -1) lane = ends.length;
      ends[lane] = b.end;
      out.set(b, { lane, of: 0 });
    }
    for (const b of group) out.get(b).of = ends.length;
    group = [];
  };
  for (const b of [...list].sort((a, c) => a.start - c.start || a.end - c.end)) {
    if (b.start >= groupEnd && group.length > 0) flush();
    group.push(b);
    groupEnd = Math.max(groupEnd, b.end);
  }
  if (group.length > 0) flush();
  return out;
}

function render() {
  const { start, end } = settings;
  const span = end - start;
  const now = nowMin();
  const pos = (min) => `${String(((Math.min(Math.max(min, start), end) - start) / span) * 100)}%`;
  timeline.style.setProperty('--hours', String(span / 60));
  const nodes = [];
  for (let h = start; h <= end; h += 60) {
    const line = document.createElement('div');
    line.className = 'hour';
    line.style.top = pos(h);
    const label = document.createElement('span');
    label.textContent = showTime(h);
    line.append(label);
    nodes.push(line);
  }
  const list = blocks();
  const placed = lanes(list);
  let current = null;
  for (const b of list) {
    if (b.end <= start || b.start >= end) continue;
    const { lane, of } = placed.get(b);
    const el = document.createElement('button');
    el.type = 'button';
    el.setAttribute('role', 'listitem');
    el.className = `block k${String(b.kind)}`;
    if (b.end <= now) el.classList.add('past');
    if (Math.min(b.end, end) - Math.max(b.start, start) < (span > 720 ? 50 : 40))
      el.classList.add('short');
    if (b.start <= now && now < b.end) {
      el.classList.add('current');
      current = b;
    }
    el.style.top = pos(b.start);
    el.style.height = `calc(${pos(b.end)} - ${pos(b.start)} - 2px)`;
    el.style.left = `calc(3.4em + (100% - 3.4em) * ${String(lane / of)})`;
    el.style.width = `calc((100% - 3.4em) / ${String(of)} - 3px)`;
    el.setAttribute('aria-pressed', String(chosen === b.id));
    el.setAttribute(
      'aria-label',
      `${b.title || KINDS[b.kind]}, ${KINDS[b.kind]}, ${showTime(b.start)} to ${showTime(b.end)}`,
    );
    const title = document.createElement('b');
    title.dataset.dashPrivate = '';
    title.textContent = b.title || KINDS[b.kind];
    const when = document.createElement('small');
    when.textContent = `${showTime(b.start)}–${showTime(b.end)} · ${KINDS[b.kind]}`;
    el.append(title, when);
    el.addEventListener('click', () => {
      chosen = chosen === b.id ? null : b.id;
      render();
    });
    nodes.push(el);
  }
  if (now >= start && now <= end) {
    const line = document.createElement('div');
    line.className = 'now';
    line.style.top = pos(now);
    nodes.push(line);
  }
  timeline.replaceChildren(...nodes);

  const planned = list.reduce(
    (sum, b) => sum + Math.max(0, Math.min(b.end, end) - Math.max(b.start, start)),
    0,
  );
  const next = list.filter((b) => b.start > now).sort((a, b) => a.start - b.start)[0];
  document.getElementById('status').textContent = current
    ? `${current.title || KINDS[current.kind]} · ${length(current.end - now)} left`
    : next
      ? `Next: ${next.title || KINDS[next.kind]} at ${showTime(next.start)}`
      : list.length > 0
        ? `${length(planned)} planned`
        : 'No blocks yet';

  const pick = list.find((b) => b.id === chosen);
  picked.hidden = !pick;
  if (pick)
    document.getElementById('picked-text').textContent =
      `${pick.title || KINDS[pick.kind]} · ${showTime(pick.start)}–${showTime(pick.end)}`;
}

// Bring the now line (or the first block) into view, a third of the way down.
function scrollToNow() {
  const scroller = timeline.parentElement;
  const { start, end } = settings;
  const first = blocks().reduce((m, b) => Math.min(m, b.start), end);
  const at = nowMin() >= start && nowMin() <= end ? nowMin() : first;
  const y = ((at - start) / (end - start)) * timeline.offsetHeight;
  scroller.scrollTop = Math.max(0, y - scroller.clientHeight / 3);
}

function renderDay() {
  key = dayKey(new Date());
  document.getElementById('day').textContent = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date());
  render();
  scrollToNow();
}

kindSelect.replaceChildren(
  ...KINDS.map((k, i) => {
    const o = document.createElement('option');
    o.value = String(i);
    o.textContent = k;
    return o;
  }),
);

document.getElementById('add').addEventListener('submit', (e) => {
  e.preventDefault();
  const start = toMin(startInput.value);
  let end = toMin(endInput.value);
  if (end === 0) end = 1440; // 00:00 as an end means midnight
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    msg.textContent = 'The end must be after the start.';
    return;
  }
  if (blocks().length >= MAX_BLOCKS) {
    msg.textContent = `Up to ${String(MAX_BLOCKS)} blocks a day.`;
    return;
  }
  msg.textContent = '';
  const kind = Number(kindSelect.value) || 0;
  blocks().push({ id: Date.now(), start, end, title: titleInput.value.trim().slice(0, 60), kind });
  // The next block starts where this one ended, keeping its length.
  const len = end - start;
  startInput.value = `${pad(Math.floor(end / 60) % 24)}:${pad(end % 60)}`;
  const nextEnd = Math.min(end + len, 1439);
  endInput.value = `${pad(Math.floor(nextEnd / 60))}:${pad(nextEnd % 60)}`;
  titleInput.value = '';
  save();
  render();
  titleInput.focus();
});

document.getElementById('delete').addEventListener('click', () => {
  days[key] = blocks().filter((b) => b.id !== chosen);
  chosen = null;
  save();
  render();
});

document.getElementById('close').addEventListener('click', () => {
  chosen = null;
  render();
});

// Move the now line each minute and start a new day after midnight.
function tick() {
  if (dayKey(new Date()) !== key) {
    chosen = null;
    renderDay();
  } else render();
  setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
}

dash.onProps((props) => {
  settings = read(props);
  render();
});
renderDay();
setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
