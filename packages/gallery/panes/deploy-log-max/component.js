// Every 2 minutes, asks the build API for the new lines of the open tab's latest deploy (one
// call; the other tabs wait until you open them). Counts warnings and errors, filters by level,
// searches with highlights, and can pause so you can read without the log moving.
const API = 'https://api.example.com/deploys/latest/log';
const tabsEl = document.getElementById('tabs');
const log = document.getElementById('log');
const statusEl = document.getElementById('status');
const startedEl = document.getElementById('started');
const followBtn = document.getElementById('follow');
const search = /** @type {HTMLInputElement} */ (document.getElementById('search'));
const note = document.getElementById('note');
const levelBtns = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-level]')]);
const counts = {
  all: document.getElementById('n-all'),
  warn: document.getElementById('n-warn'),
  err: document.getElementById('n-err'),
};
const LEVELS = { 'All lines': 'all', 'Warnings and errors': 'warn', 'Errors only': 'err' };
const STATUSES = ['running', 'queued', 'succeeded', 'failed', 'cancelled', 'finished'];

/** @type {Map<string, any>} one entry per service: build, next line, kept lines, counts */
const services = new Map();
let active = '';
let level = 'all';
let following = true;
let keep = 1000;

function blank() {
  return { build: null, next: 0, lines: [], warn: 0, err: 0, total: 0, status: '', started: NaN };
}

function kind(text) {
  if (text.startsWith('$')) return 'cmd';
  if (text.startsWith('✓')) return 'ok';
  if (text.startsWith('✗') || /\b(error|failed|fatal|panic)\b/i.test(text)) return 'err';
  return /\b(warn|warning|deprecated)\b/i.test(text) ? 'warn' : 'info';
}

function readProps(props) {
  const names = (Array.isArray(props.services) ? props.services : [])
    .map((s) => String(s).trim())
    .filter((s) => s !== '' && s.length <= 60);
  const list = [...new Set(names)].slice(0, 8);
  if (list.length === 0) list.push('api');
  for (const name of [...services.keys()]) if (!list.includes(name)) services.delete(name);
  for (const name of list) if (!services.has(name)) services.set(name, blank());
  if (!services.has(active)) active = list[0];
  level = LEVELS[String(props.level)] ?? 'all';
  const n = Number(props.keep);
  keep = Number.isFinite(n) ? Math.min(Math.max(Math.round(n), 100), 5000) : 1000;
}

function time(ms) {
  return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(ms);
}

function since(ms) {
  const min = Math.round((Date.now() - ms) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${String(min)} min ago`;
  return `${String(Math.floor(min / 60))} h ${String(min % 60)} min ago`;
}

async function load(force = false) {
  const name = active;
  const s = services.get(name);
  if ((!following && !force) || s === undefined) return;
  try {
    const res = await dash.fetch(
      `${API}?service=${encodeURIComponent(name)}&after=${String(s.next)}`,
      { headers: { authorization: 'Bearer {{secrets.BUILDS_TOKEN}}' } },
    );
    if (!res.ok) {
      note.textContent =
        res.status === 404
          ? `No deploy found for ${name}.`
          : `The build API answered ${String(res.status)}${res.status === 401 ? ' — check the token' : ''}.`;
      return;
    }
    /** @type {any} */
    const data = await res.json();
    if (services.get(name) !== s) return; // the settings changed while we waited
    if (data.build !== s.build) {
      // A new deploy started: forget the old one and read the new one from its first line.
      const stale = s.next > 0;
      Object.assign(s, blank(), { build: data.build });
      if (stale) return load(force);
    }
    const lines = Array.isArray(data.lines) ? data.lines : [];
    for (const raw of lines) {
      const text = String(raw);
      const k = kind(text);
      s.total += 1;
      if (k === 'warn') s.warn += 1;
      if (k === 'err') s.err += 1;
      s.lines.push({ n: s.total, text, kind: k });
    }
    if (s.lines.length > keep) s.lines.splice(0, s.lines.length - keep);
    if (Number.isInteger(data.next) && data.next >= 0) s.next = data.next;
    else s.next += lines.length;
    s.status = STATUSES.includes(data.status)
      ? data.status
      : data.finished === true
        ? 'finished'
        : 'running';
    const started = Date.parse(String(data.started_at ?? ''));
    if (Number.isFinite(started)) s.started = started;
    note.textContent = `Updated ${time(Date.now())} · every 2 minutes`;
    if (name === active) render(lines.length > 0);
    else renderTabs();
  } catch (err) {
    note.textContent = `Couldn't reach the build API (${String(err?.code ?? 'error')}).`;
  }
}

function renderTabs() {
  tabsEl.replaceChildren(
    ...[...services.entries()].map(([name, s]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(name === active));
      b.setAttribute('aria-controls', 'log');
      b.dataset.status = s.status || 'none';
      b.textContent = name;
      b.addEventListener('click', () => {
        if (active === name) return;
        active = name;
        void dash.storage.set('tab', name).catch(() => undefined);
        render(true);
        void load(services.get(name)?.build === null); // a tab never read is read even when paused
      });
      return b;
    }),
  );
}

function highlight(el, text, q) {
  if (q === '') {
    el.textContent = text;
    return;
  }
  const lower = text.toLowerCase();
  let at = 0;
  let i = lower.indexOf(q);
  while (i !== -1) {
    if (i > at) el.append(text.slice(at, i));
    const mark = document.createElement('mark');
    mark.textContent = text.slice(i, i + q.length);
    el.append(mark);
    at = i + q.length;
    i = lower.indexOf(q, at);
  }
  if (at < text.length) el.append(text.slice(at));
}

function render(toEnd = false) {
  renderTabs();
  const s = services.get(active);
  if (s === undefined) return;
  statusEl.textContent = s.status || 'waiting';
  statusEl.dataset.status = s.status || 'waiting';
  startedEl.textContent = Number.isFinite(s.started)
    ? `Started ${time(s.started)} · ${since(s.started)}`
    : s.build
      ? `Build ${String(s.build)}`
      : '';
  counts.all.textContent = String(s.lines.length);
  counts.warn.textContent = String(s.warn);
  counts.err.textContent = String(s.err);
  for (const b of levelBtns) b.setAttribute('aria-pressed', String(b.dataset.level === level));

  const q = search.value.trim().toLowerCase();
  const shown = s.lines.filter(
    (l) =>
      (level === 'all' || l.kind === 'err' || (level === 'warn' && l.kind === 'warn')) &&
      (q === '' || l.text.toLowerCase().includes(q)),
  );
  const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 8;
  const top = log.scrollTop;
  log.replaceChildren(
    ...shown.map((l) => {
      const row = document.createElement('div');
      row.className = l.kind;
      const num = document.createElement('span');
      num.className = 'num';
      num.textContent = String(l.n);
      const text = document.createElement('span');
      highlight(text, l.text, q);
      row.append(num, text);
      return row;
    }),
  );
  if (shown.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent =
      s.build === null ? 'Waiting for the first lines…' : q ? 'No line matches.' : 'No lines here.';
    log.append(empty);
  }
  // Follow new lines unless you paused or scrolled up to read something.
  if (following && (atEnd || toEnd)) log.scrollTop = log.scrollHeight;
  else log.scrollTop = top;
}

for (const b of levelBtns)
  b.addEventListener('click', () => {
    level = b.dataset.level ?? 'all';
    render();
  });

search.addEventListener('input', () => render());

followBtn.addEventListener('click', () => {
  following = !following;
  followBtn.setAttribute('aria-pressed', String(following));
  followBtn.textContent = following ? 'Following' : 'Paused';
  if (following) {
    render(true);
    void load(); // catch up: the API sends every line after the last one we have
  }
});

async function start() {
  readProps(dash.props);
  try {
    const saved = await dash.storage.get('tab');
    if (typeof saved === 'string' && services.has(saved)) active = saved;
  } catch {
    // no stored tab: start on the first service
  }
  render();
  dash.refresh(120, load);
}

dash.onProps((props) => {
  readProps(props);
  render(true);
  void load();
});

void start();
