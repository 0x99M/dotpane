// Events, births, deaths and holidays on any date from Wikipedia's public REST feed, in one of 12
// languages. Only the open tab is fetched, once an hour or when you change tab, day or language.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const LANGS = {
  English: 'en',
  Deutsch: 'de',
  Français: 'fr',
  Español: 'es',
  Italiano: 'it',
  Русский: 'ru',
  Português: 'pt',
  Svenska: 'sv',
  العربية: 'ar',
  Українська: 'uk',
  Türkçe: 'tr',
  中文: 'zh',
};
const TABS = ['Selected', 'Events', 'Births', 'Deaths', 'Holidays'];

const list = document.getElementById('list');
const status = document.getElementById('status');
const day = document.getElementById('day');
const filter = /** @type {HTMLInputElement} */ (document.getElementById('filter'));
const credit = document.getElementById('credit');
const tabButtons = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-tab]')]);

let tab = TABS.includes(String(dash.props.tab)) ? String(dash.props.tab) : 'Selected';
let offset = 0; // days from today
let items = [];
let loading = 0;

function lang() {
  return LANGS[String(dash.props.language)] ?? 'en';
}

function date() {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d;
}

function link(el, url) {
  try {
    const u = new URL(String(url));
    if (u.protocol !== 'https:') return false;
    el.href = u.href;
    el.target = '_blank';
    el.rel = 'noopener noreferrer';
    return true;
  } catch {
    return false;
  }
}

function https(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === 'https:' ? u.href : '';
  } catch {
    return '';
  }
}

function failure(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'RATE_LIMITED') return 'Too many calls, retrying soon';
  if (code === 'QUOTA_EXCEEDED') return 'Monthly call limit used up';
  if (code === 'PROXY_TIMEOUT') return 'Wikipedia took too long';
  if (code === 'PROXY_RESPONSE_TOO_LARGE') return 'This list is too large to load';
  return code ? `Could not load (${code})` : 'Could not load';
}

function row(item) {
  const li = document.createElement('li');
  li.dir = 'auto';
  const year = document.createElement('span');
  year.className = 'year';
  year.textContent = Number.isInteger(item.year) ? String(item.year) : '';
  const text = document.createElement('p');
  text.className = 'text';
  text.dir = 'auto';
  text.textContent = item.text;
  li.append(year, text);

  const page = Array.isArray(item.pages) ? item.pages[0] : undefined;
  const title = page?.titles?.normalized;
  const read = document.createElement('a');
  read.className = 'read';
  if (typeof title === 'string' && link(read, page.content_urls?.desktop?.page)) {
    read.textContent = title;
    li.append(read);
  }
  const src = https(page?.thumbnail?.source);
  if (dash.props.pictures !== false && src) {
    const img = document.createElement('img');
    img.loading = 'lazy';
    img.alt = '';
    img.src = src;
    li.append(img);
  }
  return li;
}

function render() {
  for (const b of tabButtons) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  const q = filter.value.trim().toLowerCase();
  const shown = q
    ? items.filter((i) => i.text.toLowerCase().includes(q) || String(i.year ?? '').includes(q))
    : items;
  list.replaceChildren(...shown.map(row));
}

async function load() {
  const mine = ++loading;
  const code = lang();
  const d = date();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  day.textContent = d.toLocaleDateString(code, {
    day: 'numeric',
    month: 'long',
  });
  link(credit, `https://${code}.wikipedia.org/`);
  status.textContent = 'Loading…';
  const kind = tab.toLowerCase();
  try {
    const res = await dash.fetch(
      `https://${code}.wikipedia.org/api/rest_v1/feed/onthisday/${kind}/${mm}/${dd}`,
      { cache: 3600 },
    );
    if (mine !== loading) return;
    if (!res.ok) {
      status.textContent =
        res.status === 404 ? 'Not available in this language' : `Wikipedia answered ${res.status}`;
      items = [];
      render();
      return;
    }
    const body = /** @type {any} */ (await res.json());
    if (mine !== loading) return;
    items = (Array.isArray(body?.[kind]) ? body[kind] : [])
      .filter((e) => e && typeof e.text === 'string')
      .sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0));
    status.textContent = `${items.length} ${kind}`;
    render();
  } catch (err) {
    if (mine === loading) status.textContent = failure(err);
  }
}

function go(change) {
  items = [];
  render();
  void load();
  if (change) dash.storage.set('tab', tab).catch(() => undefined);
}

for (const b of tabButtons) {
  b.addEventListener('click', () => {
    if (tab === b.dataset.tab) return;
    tab = String(b.dataset.tab);
    go(true);
  });
}
document.getElementById('prev').addEventListener('click', () => {
  offset -= 1;
  go(false);
});
document.getElementById('next').addEventListener('click', () => {
  offset += 1;
  go(false);
});
document.getElementById('today').addEventListener('click', () => {
  offset = 0;
  go(false);
});
filter.addEventListener('input', render);

async function start() {
  try {
    const saved = await dash.storage.get('tab');
    if (TABS.includes(String(saved))) tab = String(saved);
  } catch (err) {
    dash.log('storage unavailable:', err.code ?? err);
  }
  render();
  dash.refresh(3600, load);
}

dash.onProps(() => go(false));
void start();
