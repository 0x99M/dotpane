// A New York Times front page: one tab per section from the Top Stories API and a Most popular
// tab, with images. Only the open tab is fetched, every 15 minutes, with your own key.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const API = 'https://api.nytimes.com/svc';
const KEY = 'api-key={{secrets.NYT_API_KEY}}';
const POPULAR = 'Most popular';
const SECTION = /^[a-z]{2,20}(?:[-/][a-z]{2,20})?$/u;

const tabs = document.getElementById('tabs');
const content = document.getElementById('content');
const status = document.getElementById('status');

let active = '';
let loading = 0;

function sections() {
  const raw = Array.isArray(dash.props.sections) ? dash.props.sections : [];
  const out = [];
  for (const s of raw) {
    const v = String(s).trim().toLowerCase();
    if (SECTION.test(v) && !out.includes(v)) out.push(v);
  }
  return (out.length ? out : ['home']).slice(0, 8);
}

function label(section) {
  if (section === POPULAR) return section;
  return section.charAt(0).toUpperCase() + section.slice(1).replace('/', ' ');
}

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function link(el, href) {
  try {
    const u = new URL(String(href));
    if (u.protocol !== 'https:') return false;
    el.href = u.href;
    el.target = '_blank';
    el.rel = 'noopener noreferrer';
    return true;
  } catch {
    return false;
  }
}

function image(src, alt) {
  try {
    const u = new URL(String(src));
    if (u.protocol !== 'https:') return null;
    const img = document.createElement('img');
    img.src = u.href;
    img.alt = alt;
    img.loading = 'lazy';
    return img;
  } catch {
    return null;
  }
}

function failure(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your NYT API key in the settings';
  if (code === 'RATE_LIMITED') return 'Too many calls, retrying soon';
  if (code === 'QUOTA_EXCEEDED') return 'Monthly call limit used up';
  if (code === 'PROXY_TIMEOUT') return 'The NYT took too long';
  return code ? `Could not reach the NYT (${code})` : 'Could not reach the NYT';
}

function answered(code) {
  if (code === 401) return 'NYT answered 401 — check the API key';
  if (code === 429) return 'NYT rate limit reached (500 a day)';
  return `NYT answered ${code}`;
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/** The picture of a Top Stories or Most Popular result in the wanted format, if any. */
function picture(story, formats) {
  const fromTop = Array.isArray(story.multimedia) ? story.multimedia : [];
  const fromPopular = (Array.isArray(story.media) ? story.media : []).flatMap((m) =>
    Array.isArray(m?.['media-metadata']) ? m['media-metadata'] : [],
  );
  const all = [...fromTop, ...fromPopular];
  for (const f of formats) {
    const hit = all.find((m) => m && m.format === f && typeof m.url === 'string');
    if (hit) return hit.url;
  }
  return '';
}

function parts(story, rank) {
  const box = document.createElement('div');
  box.className = 'text';
  const kicker = text(story.kicker) || text(story.subsection) || text(story.section);
  if (rank) {
    const k = document.createElement('span');
    k.className = 'kicker';
    const r = document.createElement('span');
    r.className = 'rank';
    r.textContent = `${rank}. `;
    k.append(r, kicker);
    box.append(k);
  } else if (kicker) {
    const k = document.createElement('span');
    k.className = 'kicker';
    k.textContent = kicker;
    box.append(k);
  }
  const title = document.createElement('a');
  title.className = 'title';
  title.textContent = text(story.title);
  link(title, story.url);
  box.append(title);
  if (text(story.abstract)) {
    const p = document.createElement('p');
    p.className = 'abstract';
    p.textContent = text(story.abstract);
    box.append(p);
  }
  const meta = document.createElement('div');
  meta.className = 'meta';
  const when = Date.parse(text(story.published_date));
  meta.textContent = [text(story.byline), Number.isFinite(when) ? ago(when) : '']
    .filter(Boolean)
    .join(' · ');
  box.append(meta);
  return box;
}

function lead(story) {
  const div = document.createElement('div');
  div.className = 'lead';
  const img = image(
    picture(story, ['threeByTwoSmallAt2X', 'Super Jumbo', 'mediumThreeByTwo440']),
    '',
  );
  if (img) div.append(img);
  div.append(parts(story));
  return div;
}

function item(story, rank) {
  const li = document.createElement('li');
  li.append(parts(story, rank));
  const img = image(
    picture(story, ['Large Thumbnail', 'mediumThreeByTwo210', 'Standard Thumbnail']),
    '',
  );
  if (img) li.append(img);
  return li;
}

function renderTabs() {
  const names = [...sections(), POPULAR];
  if (!names.includes(active)) active = names[0];
  tabs.replaceChildren(
    ...names.map((name) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(name === active));
      b.textContent = label(name);
      b.addEventListener('click', () => {
        if (name === active) return;
        active = name;
        content.replaceChildren();
        renderTabs();
        void load();
        dash.storage.set('tab', name).catch(() => undefined);
      });
      return b;
    }),
  );
}

function render(stories, popular) {
  if (stories.length === 0) {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = 'No stories here right now.';
    content.replaceChildren(p);
    return;
  }
  const ol = document.createElement('ol');
  if (popular) {
    ol.append(...stories.slice(0, 20).map((s, i) => item(s, i + 1)));
    content.replaceChildren(ol);
    return;
  }
  ol.append(...stories.slice(1, 30).map((s) => item(s)));
  content.replaceChildren(lead(stories[0]), ol);
}

async function load() {
  renderTabs();
  const name = active;
  const popular = name === POPULAR;
  const days = String(dash.props.period).split(' ')[0];
  const period = ['1', '7', '30'].includes(days) ? days : '1';
  const url = popular
    ? `${API}/mostpopular/v2/viewed/${period}.json?${KEY}`
    : `${API}/topstories/v2/${name}.json?${KEY}`;
  const mine = ++loading;
  status.textContent = 'Loading…';
  try {
    const res = await dash.fetch(url, { cache: 600 });
    if (mine !== loading) return;
    if (!res.ok) {
      status.textContent = answered(res.status);
      return;
    }
    const body = /** @type {any} */ (await res.json());
    const stories = (Array.isArray(body?.results) ? body.results : []).filter(
      (s) => s && text(s.title),
    );
    render(stories, popular);
    status.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    if (mine === loading) status.textContent = failure(err);
  }
}

async function start() {
  try {
    const saved = await dash.storage.get('tab');
    if (typeof saved === 'string') active = saved;
  } catch (err) {
    dash.log('storage unavailable:', err.code ?? err);
  }
  dash.refresh(900, load);
}

dash.onProps(() => void load());
void start();
