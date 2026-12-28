// Converts one amount into a list of favourite currencies with today's rates, and with the
// rates of a past day when one is picked. Keyless Frankfurter calls, rates from the euro.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const CODE = /^[A-Z]{3,5}$/u;
const DAY = /^\d{4}-\d{2}-\d{2}$/u;
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const pane = document.querySelector('.pane');
const rowsEl = $('rows');
const status = $('status');
const API = 'https://api.frankfurter.dev/v2/rates?base=EUR';

let names = null;
try {
  names = new Intl.DisplayNames(['en'], { type: 'currency' });
} catch {
  names = null;
}
const nameOf = (c) => {
  try {
    const n = names?.of(c);
    return n && n !== c ? n : '';
  } catch {
    return '';
  }
};
const code = (v) =>
  String(v ?? '')
    .trim()
    .toUpperCase();
const today = () => new Date().toISOString().slice(0, 10);
const longDay = (iso) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

function money(value, currency) {
  const max = value === 0 || Math.abs(value) >= 1 ? 2 : 6;
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency,
      currencyDisplay: 'code',
      maximumFractionDigits: max,
    }).format(value);
  } catch {
    return `${value.toLocaleString('en', { maximumFractionDigits: max })} ${currency}`;
  }
}

const state = {
  amount: 100,
  from: 'USD',
  favs: [],
  date: '',
  now: { rates: {}, date: '' },
  then: { rates: {}, date: '' },
};

const per = (table, c) => (c === 'EUR' ? 1 : table.rates[c]);
const rate = (table, from, to) => {
  const f = per(table, from);
  const t = per(table, to);
  return f > 0 && t > 0 ? t / f : null;
};
const known = () => [...new Set(['EUR', ...Object.keys(state.now.rates)])].sort();

function parse(rows) {
  const rates = {};
  let date = '';
  for (const r of Array.isArray(rows) ? rows : []) {
    if (typeof r.rate !== 'number' || !(r.rate > 0) || typeof r.quote !== 'string') continue;
    rates[r.quote] = r.rate;
    if (typeof r.date === 'string' && r.date > date) date = r.date;
  }
  return { rates, date };
}

async function get(url) {
  try {
    const res = await dash.fetch(url, { cache: 3600 });
    if (!res.ok) {
      status.textContent = `Frankfurter answered ${res.status}.`;
      return null;
    }
    return parse(await res.json());
  } catch (err) {
    status.textContent = `Could not reach Frankfurter (${err.code ?? 'network error'}).`;
    return null;
  }
}

function cell(tr, text, cls) {
  const td = document.createElement('td');
  if (cls) td.className = cls;
  td.textContent = text;
  tr.append(td);
  return td;
}

function render() {
  pane.classList.toggle('history', state.date !== '');
  const list = [state.from, ...state.favs.filter((c) => c !== state.from)];
  rowsEl.replaceChildren(
    ...list.map((c) => {
      const tr = document.createElement('tr');
      if (c === state.from) tr.className = 'base';
      const first = document.createElement('td');
      const pick = document.createElement('button');
      pick.type = 'button';
      pick.className = 'code';
      pick.textContent = c;
      pick.title = `Convert from ${c}`;
      pick.addEventListener('click', () => {
        // The old base stays in the list as a favourite.
        if (c !== state.from && !state.favs.includes(state.from))
          state.favs = [state.from, ...state.favs];
        state.from = c;
        sync();
      });
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = nameOf(c);
      first.append(pick, name);
      tr.append(first);

      const now = rate(state.now, state.from, c);
      const then = state.date ? rate(state.then, state.from, c) : null;
      cell(tr, then === null ? '–' : money(state.amount * then, c), 'num then');
      cell(tr, now === null ? '–' : money(state.amount * now, c), 'num now');
      const change = cell(tr, '', 'num then');
      if (now !== null && then !== null && c !== state.from) {
        const p = ((now - then) / then) * 100;
        change.textContent = `${p > 0 ? '▲ +' : p < 0 ? '▼ −' : ''}${Math.abs(p).toFixed(2)}%`;
        if (Math.abs(p) >= 0.005) change.classList.add(p > 0 ? 'up' : 'down');
      }

      const starCell = document.createElement('td');
      if (c !== state.from || state.favs.includes(c)) {
        const star = document.createElement('button');
        star.type = 'button';
        star.className = 'star';
        const fav = state.favs.includes(c);
        star.textContent = fav ? '★' : '☆';
        star.setAttribute(
          'aria-label',
          fav ? `Remove ${c} from favourites` : `Add ${c} to favourites`,
        );
        star.setAttribute('aria-pressed', String(fav));
        star.addEventListener('click', () => {
          state.favs = fav ? state.favs.filter((x) => x !== c) : [...state.favs, c];
          sync();
        });
        starCell.append(star);
      }
      tr.append(starCell);
      return tr;
    }),
  );

  const codes = known();
  const fromEl = $('from');
  const options = (select, list, first) =>
    select.replaceChildren(
      ...(first ? [first] : []),
      ...list.map((c) => {
        const o = document.createElement('option');
        o.value = c;
        const n = nameOf(c);
        o.textContent = n ? `${c} · ${n}` : c;
        return o;
      }),
    );
  options(fromEl, [...new Set([state.from, ...codes])].sort());
  fromEl.value = state.from;
  const hint = document.createElement('option');
  hint.value = '';
  hint.textContent = '+ Add a currency';
  options(
    $('add'),
    codes.filter((c) => !state.favs.includes(c) && c !== state.from),
    hint,
  );
  $('add').value = '';

  if (state.now.date) {
    status.textContent = state.date
      ? state.then.date
        ? `Then: ${longDay(state.then.date)} · Now: ${longDay(state.now.date)}`
        : `No rates for ${longDay(state.date)}`
      : `Rates of ${longDay(state.now.date)}`;
  }
}

let saveTimer;
function sync() {
  render();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage
      .set('desk', {
        amount: state.amount,
        from: state.from,
        favs: state.favs,
        date: state.date,
      })
      .catch(() => undefined);
  }, 1500);
}

async function loadThen() {
  if (!state.date) return;
  const asked = state.date;
  const table = await get(`${API}&date=${asked}`);
  if (table && asked === state.date) {
    state.then = table;
    render();
  }
}

async function loadNow() {
  const table = await get(API);
  if (table) {
    state.now = table;
    render();
  }
}

$('amount').addEventListener('input', () => {
  const v = Number($('amount').value);
  state.amount = Number.isFinite(v) && v >= 0 ? v : 0;
  sync();
});
$('from').addEventListener('change', () => {
  state.from = $('from').value;
  sync();
});
$('add').addEventListener('change', () => {
  const c = $('add').value;
  if (CODE.test(c) && !state.favs.includes(c)) state.favs = [...state.favs, c];
  sync();
});
$('date').addEventListener('change', () => {
  const d = $('date').value;
  state.date = DAY.test(d) && d < today() ? d : '';
  state.then = { rates: {}, date: '' };
  if (!state.date) $('date').value = '';
  sync();
  loadThen();
});
$('today').addEventListener('click', () => {
  state.date = '';
  $('date').value = '';
  sync();
});

function apply(props, saved) {
  const amount = Number(saved?.amount ?? props.amount);
  state.amount = Number.isFinite(amount) && amount >= 0 ? amount : 100;
  const from = code(saved?.from ?? props.from);
  state.from = CODE.test(from) ? from : 'USD';
  const favs = Array.isArray(saved?.favs) ? saved.favs : props.favourites;
  state.favs = [
    ...new Set((Array.isArray(favs) ? favs : []).map(code).filter((c) => CODE.test(c))),
  ].slice(0, 40);
  const date = String(saved?.date ?? '');
  state.date = DAY.test(date) && date < today() ? date : '';
  $('amount').value = String(state.amount);
  $('date').value = state.date;
  $('date').max = today();
}

async function start() {
  let saved;
  try {
    saved = await dash.storage.get('desk');
  } catch {
    saved = undefined;
  }
  apply(dash.props, saved && typeof saved === 'object' ? saved : undefined);
  render();
  loadThen();
  dash.refresh(3600, loadNow);
}

dash.onProps((props) => {
  apply(props, undefined);
  sync();
});
start();
