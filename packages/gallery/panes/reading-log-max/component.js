// Every book you are reading and have finished, kept in dash.storage, with the pages read per
// day (a 30-day chart) and the books finished this year against a yearly goal.
const SVG = 'http://www.w3.org/2000/svg';
const MAX_BOOKS = 200; // about 200 bytes each, so well under 64 KB
const KEEP_DAYS = 400;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const $ = (id) => document.getElementById(id);
const field = (id) => /** @type {HTMLInputElement} */ (document.getElementById(id));

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const parseDay = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const fmt = new Intl.NumberFormat('en-GB');
const fmtDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const fmtFull = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const date = (v) => (typeof v === 'string' && DATE.test(v) ? v : '');
const plural = (n, w) => `${fmt.format(n)} ${w}${n === 1 ? '' : 's'}`;

function cleanBooks(v) {
  if (!Array.isArray(v)) return [];
  return v
    .filter((b) => isObj(b) && typeof b.title === 'string' && b.title.trim() !== '')
    .map((b, i) => {
      const pages = Number.isFinite(b.pages) ? Math.min(Math.max(Math.round(b.pages), 1), 5000) : 1;
      return {
        id: Number.isFinite(b.id) ? b.id : i + 1,
        title: b.title.trim().slice(0, 80),
        pages,
        page: Number.isFinite(b.page) ? Math.min(Math.max(Math.round(b.page), 0), pages) : 0,
        started: date(b.started),
        finished: date(b.finished),
      };
    })
    .slice(-MAX_BOOKS);
}
function cleanDays(v) {
  if (!isObj(v)) return {};
  return Object.fromEntries(
    Object.entries(v).filter(([k, n]) => DATE.test(k) && Number.isFinite(n) && n > 0),
  );
}

async function read(key) {
  try {
    return await dash.storage.get(key);
  } catch (err) {
    dash.log(`could not read ${key}:`, err.code ?? err);
    return undefined;
  }
}

let books = cleanBooks(await read('books'));
let days = cleanDays(await read('days'));
let goal = 12;
let view = 'now';
let armed = 0;
let armTimer;

const dirty = new Set();
let timer;
function save(...keys) {
  for (const k of keys) dirty.add(k);
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (dirty.has('days')) {
      const oldest = dayKey(addDays(today(), -KEEP_DAYS));
      days = Object.fromEntries(Object.entries(days).filter(([k, n]) => k >= oldest && n > 0));
    }
    for (const key of dirty)
      dash.storage
        .set(key, key === 'books' ? books : days)
        .catch((err) => dash.log('not saved:', err.code ?? err));
    dirty.clear();
  }, 1000);
}

function setPage(book, page) {
  const next = Math.max(0, Math.min(book.pages, Math.round(page)));
  const key = dayKey(new Date());
  days[key] = Math.max(0, (days[key] ?? 0) + next - book.page);
  book.page = next;
  book.finished = next === book.pages ? key : '';
  save('books', 'days');
}

function remove(book) {
  if (armed !== book.id) {
    armed = book.id;
    clearTimeout(armTimer);
    armTimer = setTimeout(() => {
      armed = 0;
      render();
    }, 3000);
    render(`x${book.id}`);
    return;
  }
  armed = 0;
  books = books.filter((b) => b !== book);
  save('books');
  render();
  $('book').focus();
}

function delButton(book) {
  const x = document.createElement('button');
  x.type = 'button';
  x.className = armed === book.id ? 'del armed' : 'del';
  x.textContent = armed === book.id ? 'Remove?' : '×';
  x.setAttribute(
    'aria-label',
    armed === book.id ? `Press again to remove ${book.title}` : `Remove ${book.title}`,
  );
  x.addEventListener('click', () => remove(book));
  return x;
}

function renderNow(focusId) {
  /** @type {HTMLElement | undefined} */
  let focus;
  const reading = books.filter((b) => b.finished === '');
  $('now').replaceChildren(
    ...reading.map((book) => {
      const li = document.createElement('li');
      const title = document.createElement('span');
      title.className = 'title';
      title.dataset.dashPrivate = '';
      title.textContent = book.title;
      const x = delButton(book);
      if (focusId === `x${book.id}`) focus = x;
      const bar = document.createElement('span');
      bar.className = 'bar small';
      const fill = document.createElement('span');
      const pct = Math.round((book.page / book.pages) * 100);
      fill.style.width = `${pct}%`;
      bar.append(fill);
      bar.setAttribute('role', 'progressbar');
      bar.setAttribute('aria-label', `${book.title} progress`);
      bar.setAttribute('aria-valuenow', String(pct));
      const form = document.createElement('form');
      form.className = 'page';
      const info = document.createElement('label');
      info.htmlFor = `p${book.id}`;
      info.textContent = `Page ${fmt.format(book.page)} of ${fmt.format(book.pages)} · ${pct}%`;
      const input = document.createElement('input');
      input.id = `p${book.id}`;
      input.type = 'number';
      input.min = '0';
      input.max = String(book.pages);
      input.placeholder = 'Page';
      const go = document.createElement('button');
      go.type = 'submit';
      go.textContent = 'Save';
      form.append(info, input, go);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const n = Number(input.value);
        if (input.value === '' || !Number.isFinite(n)) return;
        setPage(book, n);
        render(book.finished === '' ? `p${book.id}` : undefined);
      });
      if (focusId === `p${book.id}`) focus = input;
      li.append(title, x, bar, form);
      return li;
    }),
  );
  $('now-empty').hidden = reading.length > 0;
  $('form').hidden = books.length >= MAX_BOOKS;
  return focus;
}

function renderDone(focusId) {
  /** @type {HTMLElement | undefined} */
  let focus;
  const finished = books
    .filter((b) => b.finished !== '')
    .sort((a, b) => b.finished.localeCompare(a.finished));
  $('done').replaceChildren(
    ...finished.map((book) => {
      const li = document.createElement('li');
      li.className = 'row';
      const title = document.createElement('span');
      title.className = 'title';
      title.dataset.dashPrivate = '';
      title.textContent = book.title;
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = `${fmtFull.format(parseDay(book.finished))} · ${fmt.format(book.pages)} p`;
      const x = delButton(book);
      if (focusId === `x${book.id}`) focus = x;
      li.append(title, when, x);
      return li;
    }),
  );
  $('done-empty').hidden = finished.length > 0;
  return focus;
}

function stat(label, value) {
  const div = document.createElement('div');
  const dt = document.createElement('dt');
  const dd = document.createElement('dd');
  dt.textContent = label;
  dd.textContent = value;
  div.append(dt, dd);
  return div;
}

function renderMain() {
  const now = today();
  const year = now.getFullYear();
  const done = books.filter((b) => b.finished.startsWith(`${year}-`)).length;
  const start = new Date(year, 0, 1);
  const yearDays = (new Date(year + 1, 0, 1).getTime() - start.getTime()) / 86400000;
  const elapsed = Math.round((now.getTime() - start.getTime()) / 86400000) + 1;
  const expected = (goal * elapsed) / yearDays;
  const behind = Math.floor(expected - done);
  $('goal-text').textContent = `${done} of ${plural(goal, 'book')} in ${year}`;
  $('pace').textContent =
    done >= goal ? 'Goal reached' : behind <= 0 ? 'On track' : `${plural(behind, 'book')} behind`;
  $('pace').className = done >= goal || behind <= 0 ? 'ok' : 'behind';
  const pct = Math.min(100, Math.round((done / goal) * 100));
  $('goal-fill').style.width = `${pct}%`;
  $('goal-mark').style.left = `${Math.min(100, (expected / goal) * 100).toFixed(1)}%`;
  $('goal-bar').setAttribute('aria-valuenow', String(pct));

  const last30 = Array.from({ length: 30 }, (_, i) => addDays(now, i - 29));
  const values = last30.map((d) => days[dayKey(d)] ?? 0);
  const week = values.slice(-7).reduce((a, b) => a + b, 0);
  const avg = values.reduce((a, b) => a + b, 0) / 30;
  const yearPages = Object.entries(days)
    .filter(([k]) => k.startsWith(`${year}-`))
    .reduce((a, [, n]) => a + n, 0);
  $('stats').replaceChildren(
    stat('Today', plural(values[29], 'page')),
    stat('Last 7 days', plural(week, 'page')),
    stat('Per day (30 d)', avg.toFixed(1)),
    stat(`Pages in ${year}`, fmt.format(yearPages)),
  );

  const W = 300;
  const H = 110;
  const top = 12;
  const bottom = 16;
  const hi = Math.max(10, ...values);
  const scale = (H - top - bottom) / hi;
  const bw = W / 30;
  const nodes = [];
  values.forEach((v, i) => {
    const h = v === 0 ? 0 : Math.max(v * scale, 1.5);
    const r = document.createElementNS(SVG, 'rect');
    r.setAttribute('x', (i * bw + 1).toFixed(1));
    r.setAttribute('y', (H - bottom - h).toFixed(1));
    r.setAttribute('width', (bw - 2).toFixed(1));
    r.setAttribute('height', h.toFixed(1));
    r.setAttribute('class', i === 29 ? 'col now' : 'col');
    const t = document.createElementNS(SVG, 'title');
    t.textContent = `${fmtDay.format(last30[i])}: ${plural(v, 'page')}`;
    r.append(t);
    nodes.push(r);
  });
  const avgY = H - bottom - avg * scale;
  const line = document.createElementNS(SVG, 'line');
  line.setAttribute('x1', '0');
  line.setAttribute('x2', String(W));
  line.setAttribute('y1', avgY.toFixed(1));
  line.setAttribute('y2', avgY.toFixed(1));
  line.setAttribute('class', 'avg');
  nodes.push(line);
  const label = (x, y, text, anchor) => {
    const t = document.createElementNS(SVG, 'text');
    t.setAttribute('x', String(x));
    t.setAttribute('y', String(y));
    t.setAttribute('text-anchor', anchor);
    t.textContent = text;
    nodes.push(t);
  };
  label(0, 9, `Pages per day · max ${fmt.format(hi)}`, 'start');
  label(0, H - 3, fmtDay.format(last30[0]), 'start');
  label(W, H - 3, 'Today', 'end');
  const svg = $('chart');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.replaceChildren(...nodes);
  svg.setAttribute(
    'aria-label',
    `Pages read per day for the last 30 days: ${plural(
      values.reduce((a, b) => a + b, 0),
      'page',
    )}, ${avg.toFixed(1)} a day on average`,
  );
}

function render(focusId) {
  $('tab-now').setAttribute('aria-pressed', String(view === 'now'));
  $('tab-done').setAttribute('aria-pressed', String(view === 'done'));
  $('now-view').hidden = view !== 'now';
  $('done-view').hidden = view !== 'done';
  const a = renderNow(focusId);
  const b = renderDone(focusId);
  renderMain();
  (a ?? b)?.focus();
}

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const title = field('book').value.trim().slice(0, 80);
  const pages = Math.round(Number(field('pages').value));
  if (title === '' || !Number.isFinite(pages) || pages < 1 || books.length >= MAX_BOOKS) return;
  const id = Math.max(0, ...books.map((b) => b.id)) + 1;
  books.push({
    id,
    title,
    pages: Math.min(pages, 5000),
    page: 0,
    started: dayKey(new Date()),
    finished: '',
  });
  field('book').value = '';
  field('pages').value = '';
  save('books');
  render(`p${id}`);
});
for (const [id, v] of [
  ['tab-now', 'now'],
  ['tab-done', 'done'],
])
  $(id).addEventListener('click', () => {
    view = v;
    render();
    $(id).focus();
  });

function setProps(props) {
  const n = Number(props.goal);
  goal = Number.isFinite(n) && n >= 1 ? Math.min(Math.round(n), 365) : 12;
  render();
}

function atMidnight() {
  setTimeout(
    () => {
      render();
      atMidnight();
    },
    addDays(new Date(), 1).getTime() - Date.now() + 1000,
  );
}

dash.onProps(setProps);
setProps(dash.props);
atMidnight();
