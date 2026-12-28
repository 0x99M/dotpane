// A baby log kept in dash.storage: one-tap feeds, sleeps and nappies, a 24-hour timeline for
// each day, charts of the last seven days, entries editable afterwards and a CSV export.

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
const SVG = 'http://www.w3.org/2000/svg';
const MIN = 60000;
const DAY = 86400000;
const KEEP_DAYS = 45;
const MAX = 700;
const SIDES = { L: 'Left', R: 'Right', bottle: 'Bottle' };
const OZ = 29.5735;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const ms = (v) => (typeof v === 'string' ? Date.parse(v) : NaN);
const iso = (t) => `${new Date(t).toISOString().slice(0, 16)}Z`;
const pad = (n) => String(n).padStart(2, '0');
const fmtTime = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const fmtDay = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const fmtWd = new Intl.DateTimeFormat('en-GB', { weekday: 'narrow' });

function dur(t) {
  const m = Math.max(0, Math.floor(t / MIN));
  const h = Math.floor(m / 60);
  return h > 0 ? `${h} h ${pad(m % 60)} m` : `${m} m`;
}

// Stored data comes back as whatever was saved; keep only well-formed entries, oldest first.
function clean(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const e of value) {
    if (!isObj(e) || !Number.isFinite(ms(e.t))) continue;
    const t = iso(ms(e.t));
    const note = typeof e.note === 'string' ? e.note.trim().slice(0, 60) : '';
    if (e.kind === 'feed') {
      const side = typeof e.side === 'string' && Object.hasOwn(SIDES, e.side) ? e.side : 'L';
      const ml = Number.isFinite(e.ml) ? Math.min(999, Math.max(0, Math.round(e.ml))) : 0;
      out.push({ kind: 'feed', t, side, ml: side === 'bottle' ? ml : 0, note });
    } else if (e.kind === 'sleep') {
      const end = ms(e.end);
      out.push({ kind: 'sleep', t, end: end >= ms(t) ? iso(end) : '', note });
    } else if (e.kind === 'nappy') {
      const dirty = e.dirty === true;
      out.push({ kind: 'nappy', t, wet: e.wet === true || !dirty, dirty, note });
    }
  }
  out.sort((a, b) => a.t.localeCompare(b.t));
  let last = -1;
  out.forEach((e, i) => {
    if (e.kind === 'sleep') last = i;
  });
  return out
    .filter((e, i) => e.kind !== 'sleep' || e.end !== '' || i === last)
    .slice(-MAX)
    .map((e, i) => ({ id: i + 1, ...e }));
}

let unit = dash.props.unit === 'oz' ? 'oz' : 'ml';
let days = 7;
let log = [];
try {
  log = clean(await dash.storage.get('log'));
} catch (err) {
  dash.log('could not read the log:', err.code ?? err);
}
let view = 'day';
let editing = 0;
let timer;

function readProps(props) {
  unit = props.unit === 'oz' ? 'oz' : 'ml';
  const d = Math.round(Number(props.days));
  days = d >= 2 && d <= 14 ? d : 7;
  const n = Number(props.bottle);
  $('amount').value = String(Number.isFinite(n) && n > 0 ? Math.min(999, n) : 120);
  $('mllabel').textContent = `Amount (${unit})`;
}

const toUnit = (ml) => (unit === 'oz' ? Math.round((ml / OZ) * 10) / 10 : ml);
const fromUnit = (n) => Math.min(999, Math.round(unit === 'oz' ? n * OZ : n));
const amountText = (ml) => `${unit === 'oz' ? toUnit(ml).toFixed(1) : ml} ${unit}`;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const oldest = Date.now() - KEEP_DAYS * DAY;
    log = log.filter((e) => ms(e.t) >= oldest || (e.kind === 'sleep' && e.end === '')).slice(-MAX);
    dash.storage.set('log', log).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const sortLog = () => log.sort((a, b) => a.t.localeCompare(b.t));
const nextId = () => Math.max(0, ...log.map((e) => e.id)) + 1;
const running = () => log.find((e) => e.kind === 'sleep' && e.end === '');
function lastOf(kind) {
  for (let i = log.length - 1; i >= 0; i -= 1) if (log[i].kind === kind) return log[i];
  return undefined;
}
const dayStart = (ago) => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ago).getTime();
};
const endOf = (e) => (e.end === '' ? Date.now() : ms(e.end));

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function svg(tag, attrs) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}
function tip(node, text) {
  const t = svg('title', {});
  t.textContent = text;
  node.append(t);
  return node;
}

function describe(e) {
  if (e.kind === 'feed')
    return e.side === 'bottle' ? `Bottle · ${amountText(e.ml)}` : `Feed · ${SIDES[e.side]}`;
  if (e.kind === 'nappy')
    return `Nappy · ${e.wet && e.dirty ? 'wet and dirty' : e.dirty ? 'dirty' : 'wet'}`;
  if (e.end === '') return 'Sleep · still asleep';
  return `Sleep · ${dur(ms(e.end) - ms(e.t))} until ${fmtTime.format(ms(e.end))}`;
}

// Feeds, sleep time and nappies inside one local day.
function totals(from) {
  const to = from + DAY;
  const inDay = log.filter((e) => ms(e.t) >= from && ms(e.t) < to);
  let sleep = 0;
  let longest = 0;
  for (const e of log)
    if (e.kind === 'sleep') {
      const part = Math.min(endOf(e), to) - Math.max(ms(e.t), from);
      if (part > 0) sleep += part;
      if (ms(e.t) >= from && ms(e.t) < to) longest = Math.max(longest, endOf(e) - ms(e.t));
    }
  const feeds = inDay.filter((e) => e.kind === 'feed');
  const nappies = inDay.filter((e) => e.kind === 'nappy');
  return {
    feeds: feeds.length,
    ml: feeds.reduce((s, e) => s + e.ml, 0),
    sides: ['L', 'R', 'bottle'].map((s) => feeds.filter((e) => e.side === s).length),
    sleep,
    longest,
    wet: nappies.filter((e) => !e.dirty).length,
    dirty: nappies.filter((e) => e.dirty).length,
    nappies: nappies.length,
  };
}

function dayLabel(ago) {
  if (ago === 0) return 'Today';
  if (ago === 1) return 'Yesterday';
  return fmtDay.format(dayStart(ago));
}

function renderDay() {
  const nodes = [];
  const axis = el('div', 'axis');
  axis.append(el('span'), el('div', 'hours'), el('span'));
  for (const h of ['00', '06', '12', '18', '24']) axis.children[1].append(el('span', '', h));
  nodes.push(axis);
  for (let ago = 0; ago < days; ago += 1) {
    const from = dayStart(ago);
    const to = from + DAY;
    const x = (t) => ((Math.min(Math.max(t, from), to) - from) / DAY) * 288;
    const s = svg('svg', { viewBox: '0 0 288 22', class: 'bar', role: 'img' });
    s.append(svg('rect', { x: 0, y: 0, width: 288, height: 22, class: 'bg' }));
    for (const h of [6, 12, 18]) s.append(svg('line', { x1: h * 12, x2: h * 12, y1: 0, y2: 22 }));
    for (const e of log) {
      if (e.kind === 'sleep' && endOf(e) > from && ms(e.t) < to) {
        const r = svg('rect', {
          x: x(ms(e.t)),
          y: 3,
          width: Math.max(1, x(endOf(e)) - x(ms(e.t))),
          height: 12,
          rx: 2,
          class: 'sleep',
        });
        s.append(tip(r, `${fmtTime.format(ms(e.t))} ${describe(e)}`));
      }
    }
    for (const e of log) {
      const t = ms(e.t);
      if (e.kind === 'sleep' || t < from || t >= to) continue;
      const label = `${fmtTime.format(t)} ${describe(e)}`;
      if (e.kind === 'feed')
        s.append(
          tip(svg('rect', { x: x(t) - 0.75, y: 0, width: 1.5, height: 18, class: 'feed' }), label),
        );
      else
        s.append(
          tip(svg('circle', { cx: x(t), cy: 19, r: 2.2, class: e.dirty ? 'dirty' : 'wet' }), label),
        );
    }
    if (ago === 0)
      s.append(svg('line', { x1: x(Date.now()), x2: x(Date.now()), y1: 0, y2: 22, class: 'now' }));
    const t = totals(from);
    s.setAttribute(
      'aria-label',
      `${dayLabel(ago)}: ${t.feeds} feeds, ${dur(t.sleep)} sleep, ${t.nappies} nappies`,
    );
    const row = el('div', 'dayrow');
    row.append(
      el('span', 'dlabel', dayLabel(ago)),
      s,
      el('span', 'dsum', `${t.feeds} feeds · ${dur(t.sleep)} · ${t.nappies} nappies`),
    );
    nodes.push(row);
  }
  const key = el('p', 'legend');
  for (const [cls, text] of [
    ['sleep', 'Sleep'],
    ['feed', 'Feed'],
    ['wet', 'Wet nappy'],
    ['dirty', 'Dirty nappy'],
  ]) {
    const k = el('span');
    k.append(el('i', `k ${cls}`), document.createTextNode(text));
    key.append(k);
  }
  nodes.push(key);
  return nodes;
}

// A small bar chart for seven days; `parts` gives one or two stacked values per day.
function chart(title, list, parts, fmt) {
  const box = el('figure', 'chart');
  const top = Math.max(1, ...list.map((d) => parts(d).reduce((a, b) => a + b, 0)));
  const s = svg('svg', { viewBox: '0 0 210 96', role: 'img' });
  s.append(svg('line', { x1: 0, x2: 210, y1: 80, y2: 80, class: 'base' }));
  const words = [];
  list.forEach((d, i) => {
    const values = parts(d);
    let y = 80;
    values.forEach((v, k) => {
      const h = (v / top) * 64;
      if (h > 0)
        s.append(svg('rect', { x: i * 30 + 6, y: y - h, width: 18, height: h, class: `b${k}` }));
      y -= h;
    });
    const total = values.reduce((a, b) => a + b, 0);
    const label = svg('text', { x: i * 30 + 15, y: y - 3, class: 'val' });
    label.textContent = fmt(total);
    const wd = svg('text', { x: i * 30 + 15, y: 93, class: 'wd' });
    wd.textContent = d.ago === 0 ? 'T' : fmtWd.format(d.from);
    s.append(label, wd);
    words.push(`${dayLabel(d.ago)} ${fmt(total)}`);
  });
  s.setAttribute('aria-label', `${title}: ${words.join(', ')}`);
  box.append(el('figcaption', '', title), s);
  return box;
}

function renderTotals() {
  const list = [];
  for (let ago = 6; ago >= 0; ago -= 1)
    list.push({ ago, from: dayStart(ago), ...totals(dayStart(ago)) });
  const charts = el('div', 'charts');
  charts.append(
    chart('Feeds', list, (d) => [d.feeds], String),
    chart(
      'Sleep, hours',
      list,
      (d) => [d.sleep / 3600000],
      (v) => v.toFixed(1),
    ),
    chart(
      'Nappies (dark: dirty)',
      list,
      (d) => [d.wet, d.dirty],
      (v) => String(Math.round(v)),
    ),
  );
  // Averages over the full days before today, so a half-finished today does not pull them down.
  const full = list.filter((d) => d.ago > 0 && log.some((e) => ms(e.t) < d.from + DAY));
  const avg = (f) => (full.length ? full.reduce((s, d) => s + f(d), 0) / full.length : 0);
  const sides = [0, 1, 2].map((k) => list.reduce((s, d) => s + d.sides[k], 0));
  const longest = Math.max(0, ...list.map((d) => d.longest));
  const dl = el('dl', 'stats');
  const stat = (k, v) => {
    const d = el('div');
    d.append(el('dt', '', k), el('dd', '', v));
    dl.append(d);
  };
  if (full.length > 0) {
    stat('Feeds a day', avg((d) => d.feeds).toFixed(1));
    stat('Sleep a day', dur(avg((d) => d.sleep)));
    stat('Nappies a day', avg((d) => d.nappies).toFixed(1));
    if (sides[2] > 0) stat('Bottle a day', amountText(Math.round(avg((d) => d.ml))));
  }
  stat('Longest sleep', longest > 0 ? dur(longest) : 'none yet');
  stat('Left · Right · Bottle', `${sides[0]} · ${sides[1]} · ${sides[2]}`);
  const note = el(
    'p',
    'note',
    `Last 7 days. Averages use the ${full.length} full days before today.`,
  );
  return [charts, dl, note];
}

function confirmDelete(b, label, done) {
  if (b.dataset.armed !== '1') {
    b.dataset.armed = '1';
    b.textContent = 'Sure?';
    setTimeout(() => {
      b.dataset.armed = '';
      b.textContent = label;
    }, 3000);
    return;
  }
  b.dataset.armed = '';
  b.textContent = label;
  done();
}

function renderLog() {
  const nodes = [];
  let day = '';
  let ul = el('ul', 'log');
  for (const e of [...log].reverse().slice(0, 200)) {
    const d = fmtDay.format(ms(e.t));
    if (d !== day) {
      day = d;
      nodes.push(el('h3', '', d));
      ul = el('ul', 'log');
      nodes.push(ul);
    }
    const li = el('li', e.id === editing ? 'editing' : '');
    const pick = el('button', 'pick', fmtTime.format(ms(e.t)));
    pick.setAttribute('type', 'button');
    pick.setAttribute('aria-label', `Edit ${describe(e)} at ${fmtTime.format(ms(e.t))}`);
    pick.addEventListener('click', () => {
      editing = e.id;
      fill(e);
      render();
      $('start').focus();
    });
    const x = el('button', 'undo', '×');
    x.setAttribute('type', 'button');
    x.setAttribute('aria-label', `Delete ${describe(e)}`);
    x.addEventListener('click', () =>
      confirmDelete(x, '×', () => {
        log = log.filter((y) => y.id !== e.id);
        if (editing === e.id) {
          editing = 0;
          fill(undefined);
        }
        save();
        render();
      }),
    );
    li.append(pick, el('span', 'what', describe(e)), x);
    if (e.note) li.append(el('span', 'enote', e.note));
    ul.append(li);
  }
  if (log.length === 0) nodes.push(el('p', 'note', 'Nothing logged yet. Use the buttons above.'));
  return nodes;
}

function local(t) {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function csvHref() {
  const at = (t) => local(t).replace('T', ' ');
  const rows = [['kind', 'start', 'end', 'side', 'amount_ml', 'wet', 'dirty', 'note']];
  for (const e of log)
    rows.push([
      e.kind,
      at(ms(e.t)),
      e.kind === 'sleep' && e.end ? at(ms(e.end)) : '',
      e.kind === 'feed' ? SIDES[e.side] : '',
      e.kind === 'feed' && e.side === 'bottle' ? String(e.ml) : '',
      e.kind === 'nappy' ? String(e.wet) : '',
      e.kind === 'nappy' ? String(e.dirty) : '',
      e.note,
    ]);
  const text = rows
    .map((r) => r.map((v) => (/[",\n]/u.test(v) ? `"${v.replaceAll('"', '""')}"` : v)).join(','))
    .join('\n');
  return `data:text/csv;charset=utf-8,${encodeURIComponent(text)}`;
}

function showFields() {
  const kind = $('kind').value;
  $('feedf').hidden = kind !== 'feed';
  $('sleepf').hidden = kind !== 'sleep';
  $('nappyf').hidden = kind !== 'nappy';
  $('startlabel').textContent = kind === 'sleep' ? 'Fell asleep' : 'Time';
  $('ml').disabled = $('side').value !== 'bottle';
}

function fill(e) {
  $('kind').value = e?.kind ?? 'feed';
  $('start').value = local(e ? ms(e.t) : Date.now());
  $('side').value = e?.side ?? 'L';
  $('ml').value = e?.kind === 'feed' && e.side === 'bottle' ? String(toUnit(e.ml)) : '';
  $('end').value = e?.kind === 'sleep' && e.end ? local(ms(e.end)) : '';
  $('wet').checked = e?.kind === 'nappy' ? e.wet : true;
  $('dirty').checked = e?.kind === 'nappy' ? e.dirty : false;
  $('note').value = e?.note ?? '';
  $('ferr').textContent = '';
  showFields();
}

function renderHeader() {
  const now = Date.now();
  const feed = lastOf('feed');
  const run = running();
  const slept = lastOf('sleep');
  const parts = [
    feed ? `Last feed ${dur(now - ms(feed.t))} ago` : 'No feeds yet',
    run ? `asleep ${dur(now - ms(run.t))}` : slept ? `awake ${dur(now - endOf(slept))}` : '',
  ].filter(Boolean);
  $('status').textContent = parts.join(' · ');
  const b = $('sleep');
  b.textContent = run ? 'Woke up' : 'Asleep';
  b.classList.toggle('stop', Boolean(run));
  b.setAttribute('aria-pressed', String(Boolean(run)));
}

function render() {
  for (const b of document.querySelectorAll('.tabs button'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-view') === view));
  renderHeader();
  $('main').replaceChildren(
    ...(view === 'day' ? renderDay() : view === 'totals' ? renderTotals() : renderLog()),
  );
  const e = log.find((x) => x.id === editing);
  if (!e) editing = 0;
  $('ftitle').textContent = e ? 'Edit entry' : 'Add an entry';
  $('submit').textContent = e ? 'Save' : 'Add';
  $('cancel').hidden = !e;
  $('del').hidden = !e;
  $('csv').href = csvHref();
}

function add(entry, button) {
  log.push({ id: nextId(), t: iso(Date.now()), note: '', ...entry });
  save();
  render();
  button?.classList.add('flash');
  setTimeout(() => button?.classList.remove('flash'), 600);
}

for (const b of document.querySelectorAll('[data-feed]'))
  b.addEventListener('click', () => {
    const side = b.getAttribute('data-feed') ?? 'L';
    if (side !== 'bottle') return add({ kind: 'feed', side, ml: 0 }, b);
    const n = Number($('amount').value);
    if (!(n > 0 && n <= 999)) return $('amount').focus();
    add({ kind: 'feed', side, ml: fromUnit(n) }, b);
  });
for (const b of document.querySelectorAll('[data-nappy]'))
  b.addEventListener('click', () => {
    const k = b.getAttribute('data-nappy');
    add({ kind: 'nappy', wet: k !== 'dirty', dirty: k !== 'wet' }, b);
  });
$('sleep').addEventListener('click', () => {
  const run = running();
  if (run) {
    run.end = iso(Math.max(Date.now(), ms(run.t)));
    save();
    render();
  } else add({ kind: 'sleep', end: '' });
});

for (const b of document.querySelectorAll('.tabs button'))
  b.addEventListener('click', () => {
    view = b.getAttribute('data-view') ?? 'day';
    render();
  });
$('kind').addEventListener('change', showFields);
$('side').addEventListener('change', showFields);

$('form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const kind = $('kind').value;
  const t = Date.parse(String($('start').value));
  const err = (text) => {
    $('ferr').textContent = text;
  };
  if (!Number.isFinite(t)) return err('Pick a time.');
  if (t > Date.now() + 5 * MIN) return err('That time is in the future.');
  const note = String($('note').value).trim().slice(0, 60);
  /** @type {any} */
  let entry;
  if (kind === 'feed') {
    const side = $('side').value;
    const n = Number($('ml').value);
    if (side === 'bottle' && !(n > 0 && n <= 999)) return err('Give the bottle amount.');
    entry = { kind, side, ml: side === 'bottle' ? fromUnit(n) : 0 };
  } else if (kind === 'sleep') {
    const raw = String($('end').value);
    const end = raw === '' ? NaN : Date.parse(raw);
    if (raw !== '' && !(end >= t)) return err('Waking up must be after falling asleep.');
    const other = running();
    if (raw === '' && other && other.id !== editing) return err('A sleep is already running.');
    entry = { kind, end: raw === '' ? '' : iso(end) };
  } else {
    if (!$('wet').checked && !$('dirty').checked) return err('Tick wet, dirty or both.');
    entry = { kind, wet: $('wet').checked, dirty: $('dirty').checked };
  }
  const old = log.find((x) => x.id === editing);
  const item = { id: old ? old.id : nextId(), t: iso(t), note, ...entry };
  log = old ? log.map((x) => (x.id === old.id ? item : x)) : [...log, item];
  sortLog();
  editing = 0;
  fill(undefined);
  save();
  render();
});
$('cancel').addEventListener('click', () => {
  editing = 0;
  fill(undefined);
  render();
});
$('del').addEventListener('click', () =>
  confirmDelete($('del'), 'Delete', () => {
    log = log.filter((x) => x.id !== editing);
    editing = 0;
    fill(undefined);
    save();
    render();
  }),
);

// Times move on their own: redraw every minute (this keeps the timeline's now line moving too).
function tick() {
  render();
  setTimeout(tick, 60000);
}

dash.onProps((props) => {
  readProps(props);
  render();
});
readProps(dash.props);
fill(undefined);
render();
setTimeout(tick, 60000);
