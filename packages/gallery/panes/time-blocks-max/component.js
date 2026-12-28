// Time blocking for any day, kept in dash.storage: a timeline with a now line and editable
// blocks of your own kinds, day templates applied in one press, and hours by kind per day and week.
const SVG = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);
const timeline = $('timeline');
const msg = $('msg');
const startInput = /** @type {HTMLInputElement} */ ($('start'));
const endInput = /** @type {HTMLInputElement} */ ($('end'));
const titleInput = /** @type {HTMLInputElement} */ ($('title'));
const kindSelect = /** @type {HTMLSelectElement} */ ($('kind'));
const submitButton = $('submit');
const deleteButton = $('delete');
const cancelButton = $('cancel');
const nameInput = /** @type {HTMLInputElement} */ ($('t-name'));
const COLORS = [
  '#c9f24d',
  '#cfe0ff',
  '#f3e2bb',
  '#e3e6ea',
  '#f6d5e6',
  '#bfe8dc',
  '#ffd8b8',
  '#ddd3f7',
];
const OTHER = '#cfd4da';
const KEEP_DAYS = 120;
const MAX_BLOCKS = 40;
const MAX_TEMPLATES = 12;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const fromKey = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const nowMin = () => {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
};
const toMin = (hm) => {
  const m = /^(\d{2}):(\d{2})$/u.exec(hm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};
const hm = (min) => `${pad(Math.floor(min / 60) % 24)}:${pad(min % 60)}`;
const hours = (min) => {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  if (h === 0) return `${String(m)} min`;
  return m > 0 ? `${String(h)} h ${String(m)}` : `${String(h)} h`;
};
const fmtDay = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const fmtWeekday = new Intl.DateTimeFormat('en-GB', { weekday: 'narrow' });

let settings = read(dash.props);

function read(props) {
  const num = (v, d, lo, hi) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(Math.max(n, lo), hi) : d;
  };
  const start = num(props.dayStart, 7, 0, 22);
  const end = Math.max(num(props.dayEnd, 21, 2, 24), start + 2);
  const raw = Array.isArray(props.kinds) ? props.kinds : [];
  const kinds = [
    ...new Set(raw.map((k) => String(k).trim().slice(0, 24)).filter((k) => k !== '')),
  ].slice(0, 8);
  return {
    start: start * 60,
    end: Math.min(end, 24) * 60,
    twelve: props.clock === '12-hour',
    kinds: kinds.length > 0 ? kinds : ['Focus', 'Meeting', 'Break'],
  };
}

const colorOf = (kind) => {
  const i = settings.kinds.indexOf(kind);
  return i === -1 ? OTHER : COLORS[i];
};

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
        typeof b.kind === 'string' &&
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
      kind: b.kind.slice(0, 24),
    }))
    .slice(0, MAX_BLOCKS);
}

function cleanDays(value) {
  const out = {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [k, list] of Object.entries(value)) if (DATE.test(k)) out[k] = cleanBlocks(list);
  return out;
}

function cleanTemplates(value) {
  return (Array.isArray(value) ? value : [])
    .filter((t) => t && typeof t.name === 'string')
    .map((t) => ({ name: t.name.slice(0, 40), blocks: cleanBlocks(t.blocks) }))
    .filter((t) => t.blocks.length > 0)
    .slice(0, MAX_TEMPLATES);
}

let days = {};
let templates = [];
try {
  days = cleanDays(await dash.storage.get('blocks'));
  templates = cleanTemplates(await dash.storage.get('templates'));
} catch (err) {
  dash.log('could not read the blocks:', err.code ?? err);
}
let todayKey = dayKey(new Date());
let key = todayKey;
let editing = null; // id of the block in the form
let armed = ''; // a template action waiting for its second press
let tab = 'totals';
let timer;

const blocks = (k = key) => days[k] ?? [];

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const oldest = dayKey(addDays(new Date(), -KEEP_DAYS));
    days = Object.fromEntries(
      Object.entries(days).filter(([k, list]) => k >= oldest && list.length > 0),
    );
    Promise.all([dash.storage.set('blocks', days), dash.storage.set('templates', templates)]).catch(
      (err) => dash.log('not saved:', err.code ?? err),
    );
  }, 1000);
}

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

// Minutes of each kind inside the visible day.
function minutesByKind(list) {
  const out = new Map();
  for (const b of list) {
    const m = Math.max(0, Math.min(b.end, settings.end) - Math.max(b.start, settings.start));
    out.set(b.kind, (out.get(b.kind) ?? 0) + m);
  }
  return out;
}

function renderTimeline() {
  const { start, end } = settings;
  const span = end - start;
  const isToday = key === todayKey;
  const now = isToday ? nowMin() : key < todayKey ? 1441 : -1;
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
    el.className = 'block';
    el.style.background = colorOf(b.kind);
    if (b.end <= now) el.classList.add('past');
    if (b.start <= now && now < b.end) {
      el.classList.add('current');
      current = b;
    }
    if (Math.min(b.end, end) - Math.max(b.start, start) < 45) el.classList.add('short');
    el.style.top = pos(b.start);
    el.style.height = `calc(${pos(b.end)} - ${pos(b.start)} - 2px)`;
    el.style.left = `calc(3.4em + (100% - 3.4em) * ${String(lane / of)})`;
    el.style.width = `calc((100% - 3.4em) / ${String(of)} - 3px)`;
    el.setAttribute('aria-pressed', String(editing === b.id));
    const name = b.title || b.kind;
    el.setAttribute(
      'aria-label',
      `${name}, ${b.kind}, ${showTime(b.start)} to ${showTime(b.end)}. Edit`,
    );
    const title = document.createElement('b');
    title.dataset.dashPrivate = '';
    title.textContent = name;
    const when = document.createElement('small');
    when.textContent = `${showTime(b.start)}–${showTime(b.end)} · ${b.kind}`;
    el.append(title, when);
    el.addEventListener('click', () => (editing === b.id ? stopEditing() : edit(b)));
    nodes.push(el);
  }
  if (isToday && now >= start && now <= end) {
    const line = document.createElement('div');
    line.className = 'now';
    line.style.top = pos(now);
    nodes.push(line);
  }
  timeline.replaceChildren(...nodes);

  const planned = [...minutesByKind(list).values()].reduce((a, b) => a + b, 0);
  const next = list.filter((b) => b.start > now).sort((a, b) => a.start - b.start)[0];
  $('status').textContent = current
    ? `${current.title || current.kind} · ${hours(current.end - now)} left`
    : isToday && next
      ? `Next: ${next.title || next.kind} at ${showTime(next.start)}`
      : list.length > 0
        ? `${hours(planned)} planned`
        : 'No blocks yet';
}

function kindRow(kind, min, max) {
  const li = document.createElement('li');
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = kind;
  const track = document.createElement('span');
  track.className = 'track';
  const fill = document.createElement('span');
  fill.className = 'fill';
  fill.style.display = 'block';
  fill.style.width = `${String(max > 0 ? (min / max) * 100 : 0)}%`;
  fill.style.background = kind === 'Unplanned' ? 'transparent' : colorOf(kind);
  track.append(fill);
  const num = document.createElement('span');
  num.className = 'num';
  num.textContent = hours(min);
  li.append(name, track, num);
  return li;
}

function renderTotals() {
  const { start, end, kinds } = settings;
  const span = end - start;
  const byKind = minutesByKind(blocks());
  const extra = [...byKind.keys()].filter((k) => !kinds.includes(k));
  const order = [...kinds, ...extra].filter((k) => (byKind.get(k) ?? 0) > 0);
  // Unplanned time is the visible day minus the union of the blocks.
  let covered = 0;
  let reach = start;
  for (const b of [...blocks()].sort((a, c) => a.start - c.start)) {
    const s = Math.max(b.start, reach);
    const e = Math.min(b.end, end);
    if (e > s) covered += e - s;
    reach = Math.max(reach, Math.min(b.end, end));
  }
  $('day-h').textContent = key === todayKey ? 'Today' : fmtDay.format(fromKey(key));
  const dayRows = order.map((k) => kindRow(k, byKind.get(k), span));
  dayRows.push(kindRow('Unplanned', Math.max(0, span - covered), span));
  $('day-kinds').replaceChildren(...dayRows);

  // The week of the chosen day, Monday first: a stacked bar of hours by kind for each day.
  const d = fromKey(key);
  const monday = addDays(d, -((d.getDay() + 6) % 7));
  const week = Array.from({ length: 7 }, (_, i) => dayKey(addDays(monday, i)));
  $('week-h').textContent = week.includes(todayKey)
    ? 'This week'
    : `Week of ${fmtDay.format(monday)}`;
  const perDay = week.map((k) => minutesByKind(blocks(k)));
  const totals = new Map();
  for (const m of perDay) for (const [k, v] of m) totals.set(k, (totals.get(k) ?? 0) + v);
  const top = Math.max(60, ...perDay.map((m) => [...m.values()].reduce((a, b) => a + b, 0)));
  const svg = $('week');
  const W = 210;
  const H = 100;
  const base = H - 14;
  svg.setAttribute('viewBox', `0 0 ${String(W)} ${String(H)}`);
  const nodes = [];
  const slot = W / 7;
  const allKinds = [...kinds, ...[...totals.keys()].filter((k) => !kinds.includes(k))];
  week.forEach((k, i) => {
    let y = base;
    for (const kind of allKinds) {
      const v = perDay[i].get(kind) ?? 0;
      if (v === 0) continue;
      const h = (v / top) * (base - 4);
      const r = /** @type {SVGRectElement} */ (document.createElementNS(SVG, 'rect'));
      r.setAttribute('x', String(i * slot + slot * 0.2));
      r.setAttribute('y', String(y - h));
      r.setAttribute('width', String(slot * 0.6));
      r.setAttribute('height', String(h));
      r.setAttribute('fill', colorOf(kind));
      r.setAttribute('stroke', '#1a1c1f');
      r.setAttribute('stroke-width', '0.6');
      const tip = document.createElementNS(SVG, 'title');
      tip.textContent = `${fmtDay.format(fromKey(k))}: ${kind} ${hours(v)}`;
      r.append(tip);
      nodes.push(r);
      y -= h;
    }
    const t = document.createElementNS(SVG, 'text');
    t.setAttribute('x', String(i * slot + slot / 2));
    t.setAttribute('y', String(H - 2));
    t.setAttribute('text-anchor', 'middle');
    t.textContent = fmtWeekday.format(fromKey(k));
    if (k === key) t.setAttribute('font-weight', '800');
    nodes.push(t);
  });
  const axis = document.createElementNS(SVG, 'line');
  axis.setAttribute('class', 'axis');
  axis.setAttribute('x1', '0');
  axis.setAttribute('x2', String(W));
  axis.setAttribute('y1', String(base));
  axis.setAttribute('y2', String(base));
  nodes.push(axis);
  svg.replaceChildren(...nodes);
  const sum = [...totals.values()].reduce((a, b) => a + b, 0);
  svg.setAttribute('aria-label', `Hours by kind for each day of the week, ${hours(sum)} in all`);
  $('week-kinds').replaceChildren(
    ...allKinds
      .filter((k) => (totals.get(k) ?? 0) > 0)
      .map((k) => {
        const li = document.createElement('li');
        const sw = document.createElement('span');
        sw.className = 'swatch';
        sw.style.background = colorOf(k);
        const text = document.createElement('span');
        text.textContent = `${k} ${hours(totals.get(k))}`;
        li.append(sw, text);
        return li;
      }),
  );
}

function renderTemplates() {
  $('t-empty').hidden = templates.length > 0;
  const has = blocks().length;
  $('t-list').replaceChildren(
    ...templates.map((t, i) => {
      const li = document.createElement('li');
      const info = document.createElement('span');
      info.dataset.dashPrivate = '';
      info.className = 't-name';
      info.textContent = t.name;
      const small = document.createElement('small');
      const total = t.blocks.reduce((a, b) => a + b.end - b.start, 0);
      small.textContent = `${String(t.blocks.length)} blocks · ${hours(total)}`;
      info.append(small);
      const apply = document.createElement('button');
      apply.type = 'button';
      const applyArmed = armed === `apply${String(i)}`;
      apply.textContent = applyArmed ? `Replace ${String(has)}?` : 'Apply';
      apply.className = applyArmed ? 'confirm' : '';
      apply.setAttribute('aria-label', applyArmed ? 'Replace this day' : `Apply ${t.name}`);
      apply.addEventListener('click', () => {
        if (has > 0 && !applyArmed) {
          armed = `apply${String(i)}`;
          renderTemplates();
          return;
        }
        armed = '';
        const stamp = Date.now();
        days[key] = t.blocks.map((b, n) => ({ ...b, id: stamp + n }));
        stopEditing();
        save();
        renderAll();
      });
      const del = document.createElement('button');
      del.type = 'button';
      const delArmed = armed === `del${String(i)}`;
      del.textContent = delArmed ? 'Delete?' : '×';
      del.className = delArmed ? 'confirm' : '';
      del.setAttribute('aria-label', delArmed ? 'Yes, delete' : `Delete ${t.name}`);
      del.addEventListener('click', () => {
        if (!delArmed) {
          armed = `del${String(i)}`;
          renderTemplates();
          return;
        }
        armed = '';
        templates.splice(i, 1);
        save();
        renderTemplates();
      });
      li.append(info, apply, del);
      return li;
    }),
  );
}

function renderKinds() {
  const kinds = [...settings.kinds];
  const current = blocks().find((b) => b.id === editing);
  if (current && !kinds.includes(current.kind)) kinds.push(current.kind);
  const value = kindSelect.value;
  kindSelect.replaceChildren(
    ...kinds.map((k) => {
      const o = document.createElement('option');
      o.value = k;
      o.textContent = k;
      return o;
    }),
  );
  if (kinds.includes(value)) kindSelect.value = value;
}

function renderAll() {
  $('day').textContent =
    key === todayKey ? `Today · ${fmtDay.format(fromKey(key))}` : fmtDay.format(fromKey(key));
  renderTimeline();
  renderTotals();
  renderTemplates();
}

function edit(b) {
  editing = b.id;
  renderKinds();
  startInput.value = hm(b.start);
  endInput.value = hm(b.end);
  kindSelect.value = b.kind;
  titleInput.value = b.title;
  submitButton.textContent = 'Save';
  deleteButton.hidden = false;
  cancelButton.hidden = false;
  msg.textContent = '';
  renderTimeline();
  titleInput.focus();
}

function stopEditing() {
  editing = null;
  submitButton.textContent = 'Add';
  deleteButton.hidden = true;
  cancelButton.hidden = true;
  titleInput.value = '';
  renderKinds();
  renderTimeline();
}

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const start = toMin(startInput.value);
  let end = toMin(endInput.value);
  if (end === 0) end = 1440;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    msg.textContent = 'The end must be after the start.';
    return;
  }
  const list = (days[key] ??= []);
  const fields = {
    start,
    end,
    title: titleInput.value.trim().slice(0, 60),
    kind: kindSelect.value || settings.kinds[0],
  };
  const current = list.find((b) => b.id === editing);
  if (current) Object.assign(current, fields);
  else {
    if (list.length >= MAX_BLOCKS) {
      msg.textContent = `Up to ${String(MAX_BLOCKS)} blocks a day.`;
      return;
    }
    list.push({ id: Date.now(), ...fields });
    const len = end - start;
    startInput.value = hm(end);
    endInput.value = hm(Math.min(end + len, 1439));
  }
  msg.textContent = '';
  save();
  stopEditing();
  renderTotals();
  renderTemplates();
  titleInput.focus();
});

deleteButton.addEventListener('click', () => {
  days[key] = blocks().filter((b) => b.id !== editing);
  save();
  stopEditing();
  renderTotals();
  renderTemplates();
});
cancelButton.addEventListener('click', stopEditing);

$('save-t').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = nameInput.value.trim().slice(0, 40);
  if (blocks().length === 0) {
    nameInput.placeholder = 'Plan this day first';
    return;
  }
  if (name === '') {
    nameInput.focus();
    return;
  }
  const copy = blocks().map(({ start, end, title, kind }, n) => ({
    id: n + 1,
    start,
    end,
    title,
    kind,
  }));
  const same = templates.findIndex((t) => t.name === name);
  if (same >= 0) templates[same].blocks = copy;
  else if (templates.length < MAX_TEMPLATES) templates.push({ name, blocks: copy });
  else {
    nameInput.value = '';
    nameInput.placeholder = `Up to ${String(MAX_TEMPLATES)} templates`;
    return;
  }
  nameInput.value = '';
  save();
  renderTemplates();
});

for (const b of document.querySelectorAll('.tabs button'))
  b.addEventListener('click', () => {
    tab = b.getAttribute('data-tab');
    for (const o of document.querySelectorAll('.tabs button'))
      o.setAttribute('aria-pressed', String(o === b));
    $('totals').hidden = tab !== 'totals';
    $('templates').hidden = tab !== 'templates';
  });

function scrollToNow() {
  const scroller = timeline.parentElement;
  const { start, end } = settings;
  const first = blocks().reduce((m, b) => Math.min(m, b.start), end);
  const at = key === todayKey && nowMin() >= start && nowMin() <= end ? nowMin() : first;
  const y = ((at - start) / (end - start)) * timeline.offsetHeight;
  scroller.scrollTop = Math.max(0, y - scroller.clientHeight / 3);
}

function go(k) {
  key = k;
  armed = '';
  if (editing !== null) stopEditing();
  renderAll();
  scrollToNow();
}

$('prev').addEventListener('click', () => go(dayKey(addDays(fromKey(key), -1))));
$('next').addEventListener('click', () => go(dayKey(addDays(fromKey(key), 1))));
$('today').addEventListener('click', () => go(todayKey));

function tick() {
  const k = dayKey(new Date());
  if (k !== todayKey) {
    const follow = key === todayKey;
    todayKey = k;
    if (follow) go(k);
    else renderAll();
  } else if (key === todayKey) renderTimeline();
  setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
}

dash.onProps((props) => {
  settings = read(props);
  renderKinds();
  renderAll();
});
renderKinds();
renderAll();
scrollToNow();
setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
