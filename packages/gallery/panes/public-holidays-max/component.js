// Public holidays for one or two countries from Nager.Date, every 6 hours: the whole year side
// by side, the long weekends with the bridge days to take off, and a year calendar marking both.
const view = document.getElementById('view');
const legend = document.getElementById('legend');
const yearLabel = document.getElementById('year');
const tabs = /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll('[data-view]')]);
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const VIEWS = ['year', 'weekends', 'calendar'];

const regions = new Intl.DisplayNames(['en'], { type: 'region' });
const fmtDay = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const fmtShort = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const fmtWeekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short' });
const fmtMonth = new Intl.DateTimeFormat('en-GB', { month: 'long' });

const pad = (n) => String(n).padStart(2, '0');
const key = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localDay = (text) => {
  const [y, m, d] = text.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const todayKey = () => key(new Date());
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function countryName(code) {
  try {
    return regions.of(code) ?? code;
  } catch {
    return code;
  }
}

function codeOf(value) {
  const code = String(value ?? '')
    .trim()
    .toUpperCase();
  return /^[A-Z]{2}$/u.test(code) ? code : '';
}

let year = new Date().getFullYear();
let current = 'year';
let countries = [];
/** year → code → { holidays, weekends, error } */
const data = new Map();

try {
  const saved = String(await dash.storage.get('view'));
  if (VIEWS.includes(saved)) current = saved;
} catch (err) {
  dash.log('could not read the saved view:', err.code ?? err);
}

async function getJson(url) {
  const res = await dash.fetch(url, { cache: 3600 });
  if (!res.ok) {
    dash.log('Nager.Date answered', res.status, url);
    throw new Error(
      res.status === 404 || res.status === 500 ? 'unknown' : `Nager.Date answered ${res.status}`,
    );
  }
  const text = await res.text();
  const value = text.trim() === '' ? [] : JSON.parse(text);
  return Array.isArray(value) ? value : [];
}

// Nager.Date can list a day twice (national and regional); one row per day and name is enough.
function unique(list) {
  const seen = new Map();
  for (const h of list) {
    if (!h || typeof h.date !== 'string' || !DATE.test(h.date)) continue;
    const id = `${h.date}|${String(h.name)}`;
    const prev = seen.get(id);
    if (prev) prev.global = prev.global !== false || h.global !== false;
    else seen.set(id, { ...h });
  }
  return [...seen.values()].sort((a, b) => a.date.localeCompare(b.date));
}

async function fetchCountry(code, y) {
  try {
    const [holidays, weekends] = await Promise.all([
      getJson(`https://date.nager.at/api/v3/PublicHolidays/${y}/${code}`),
      getJson(`https://date.nager.at/api/v3/LongWeekend/${y}/${code}`),
    ]);
    return {
      holidays: unique(holidays),
      weekends: weekends.filter(
        (w) => w && DATE.test(String(w.startDate)) && DATE.test(String(w.endDate)),
      ),
      error: '',
    };
  } catch (err) {
    dash.log('Nager.Date call failed:', err.code ?? err);
    const error =
      err.message === 'unknown'
        ? `Nager.Date has no holidays for ${code}.`
        : 'Could not load these holidays. Trying again later.';
    return { holidays: [], weekends: [], error };
  }
}

async function load(force = false) {
  const y = year;
  if (!data.has(y) || force) {
    const entries = await Promise.all(
      countries.map(
        async (code) => /** @type {[string, any]} */ ([code, await fetchCountry(code, y)]),
      ),
    );
    data.set(y, new Map(entries));
  }
  if (y === year) render();
}

function holidayRow(h, other, today, nextDate) {
  const li = el('li');
  if (h.date < today) li.classList.add('past');
  if (h.date === nextDate) li.classList.add('next');
  if (other.has(h.date)) li.classList.add('both');
  li.append(el('span', 'when', fmtDay.format(localDay(h.date))));
  const what = el('span', 'what');
  what.append(el('span', 'name', String(h.name ?? h.localName ?? 'Holiday')));
  const notes = [];
  if (h.localName && h.localName !== h.name) notes.push(String(h.localName));
  if (h.global === false) notes.push('some regions');
  if (other.has(h.date)) notes.push('both countries');
  if (notes.length > 0) what.append(el('span', 'note', notes.join(' · ')));
  li.append(what);
  return li;
}

function renderYear(byCode) {
  const cols = el('div', 'cols');
  const today = todayKey();
  countries.forEach((code, i) => {
    const entry = byCode.get(code);
    const otherCode = countries[1 - i];
    const other = new Set(
      otherCode ? (byCode.get(otherCode)?.holidays ?? []).map((h) => h.date) : [],
    );
    const col = el('section');
    const h3 = el('h3', '', countryName(code));
    h3.append(el('small', '', entry.error ? '' : plural(entry.holidays.length, 'day')));
    col.append(h3);
    if (entry.error) col.append(el('p', 'empty', entry.error));
    else if (entry.holidays.length === 0) col.append(el('p', 'empty', 'No public holidays.'));
    else {
      const nextDate = entry.holidays.find((h) => h.date >= today)?.date ?? '';
      const ul = el('ul');
      ul.append(...entry.holidays.map((h) => holidayRow(h, other, today, nextDate)));
      col.append(ul);
    }
    cols.append(col);
  });
  return cols;
}

function renderWeekends(byCode) {
  const cols = el('div', 'cols');
  const today = todayKey();
  for (const code of countries) {
    const entry = byCode.get(code);
    const col = el('section');
    const h3 = el('h3', '', countryName(code));
    h3.append(el('small', '', entry.error ? '' : plural(entry.weekends.length, 'long weekend')));
    col.append(h3);
    if (entry.error) col.append(el('p', 'empty', entry.error));
    else if (entry.weekends.length === 0) col.append(el('p', 'empty', 'No long weekends.'));
    else {
      const ul = el('ul');
      for (const w of entry.weekends) {
        const li = el('li', 'lw');
        if (w.endDate < today) li.classList.add('past');
        const days = Number(w.dayCount);
        const start = localDay(w.startDate);
        const end = localDay(w.endDate);
        const what = el('span', 'what');
        what.append(el('span', 'name', `${fmtShort.format(start)} – ${fmtShort.format(end)}`));
        const bridges = (Array.isArray(w.bridgeDays) ? w.bridgeDays : []).filter((d) =>
          DATE.test(String(d)),
        );
        what.append(
          el(
            'span',
            'note',
            `${fmtWeekday.format(start)} – ${fmtWeekday.format(end)} · ${
              bridges.length > 0
                ? `take off ${bridges.map((d) => fmtDay.format(localDay(d))).join(', ')}`
                : 'no days off needed'
            }`,
          ),
        );
        li.append(what, el('span', 'when', Number.isFinite(days) ? plural(days, 'day') : ''));
        ul.append(li);
      }
      col.append(ul);
    }
    cols.append(col);
  }
  return cols;
}

function renderCalendar(byCode) {
  const names = new Map();
  countries.forEach((code, i) => {
    for (const h of byCode.get(code)?.holidays ?? []) {
      const prev = names.get(h.date) ?? { mask: 0, text: [] };
      prev.mask |= 1 << i;
      prev.text.push(`${code}: ${String(h.name ?? h.localName ?? 'Holiday')}`);
      names.set(h.date, prev);
    }
  });
  const today = todayKey();
  const months = el('div', 'months');
  for (let m = 0; m < 12; m += 1) {
    const box = el('div', 'month');
    box.append(el('b', '', fmtMonth.format(new Date(year, m, 1))));
    const grid = el('div', 'grid');
    grid.setAttribute('role', 'img');
    let count = 0;
    for (const d of ['M', 'T', 'W', 'T', 'F', 'S', 'S']) grid.append(el('span', 'head', d));
    const offset = (new Date(year, m, 1).getDay() + 6) % 7;
    for (let i = 0; i < offset; i += 1) grid.append(el('span'));
    const last = new Date(year, m + 1, 0).getDate();
    for (let d = 1; d <= last; d += 1) {
      const k = `${year}-${pad(m + 1)}-${pad(d)}`;
      const cell = el('span', '', String(d));
      const hit = names.get(k);
      if (hit) {
        count += 1;
        cell.className = hit.mask === 3 ? 'ab' : hit.mask === 1 ? 'a' : 'b';
        cell.title = hit.text.join('\n');
      }
      if (k === today) cell.classList.add('today');
      grid.append(cell);
    }
    grid.setAttribute(
      'aria-label',
      `${fmtMonth.format(new Date(year, m, 1))}: ${plural(count, 'holiday')}`,
    );
    box.append(grid);
    months.append(box);
  }
  return months;
}

function renderLegend() {
  const parts = countries.map((code, i) => {
    const span = el('span');
    span.append(el('i', `sw ${i === 0 ? 'a' : 'b'}`), countryName(code));
    return span;
  });
  if (countries.length === 2) {
    const both = el('span');
    both.append(el('i', `sw ${current === 'calendar' ? 'ab' : 'both'}`), 'Both');
    if (current !== 'calendar') both.firstChild.style.background = '#e3f7a8';
    parts.push(both);
  }
  legend.replaceChildren(...parts);
  legend.hidden = current === 'weekends';
}

function render() {
  yearLabel.textContent = String(year);
  for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.view === current));
  if (countries.length === 0) {
    legend.hidden = true;
    view.replaceChildren(
      el('p', 'empty', 'Set a two-letter country code in settings, such as US.'),
    );
    return;
  }
  renderLegend();
  const byCode = data.get(year);
  if (!byCode) {
    view.replaceChildren(el('p', 'empty', 'Loading…'));
    return;
  }
  const builders = { year: renderYear, weekends: renderWeekends, calendar: renderCalendar };
  view.replaceChildren(builders[current](byCode));
}

for (const tab of tabs)
  tab.addEventListener('click', () => {
    current = tab.dataset.view;
    render();
    dash.storage.set('view', current).catch((err) => dash.log('could not save:', err.code ?? err));
  });

function move(by) {
  year = Math.min(Math.max(year + by, 1975), 2075);
  render();
  void load();
}
document.getElementById('prev').addEventListener('click', () => move(-1));
document.getElementById('next').addEventListener('click', () => move(1));

function setProps(props) {
  const a = codeOf(props.countryA);
  const b = codeOf(props.countryB);
  countries = [...new Set([a, b].filter(Boolean))];
  data.clear();
}

setProps(dash.props);
render();
dash.refresh(21600, () => load(true));
dash.onProps((props) => {
  setProps(props);
  render();
  void load();
});
