// English Wikipedia's front page in one pane: featured article, most read (with a five-day trend),
// picture of the day and the news, all from one call to the public REST feed, once an hour.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const TABS = ['Featured', 'Most read', 'Picture', 'In the news'];
const NS = 'http://www.w3.org/2000/svg';
const view = document.getElementById('view');
const status = document.getElementById('status');
const tabButtons = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-tab]')]);

let tab = TABS.includes(String(dash.props.tab)) ? String(dash.props.tab) : 'Featured';
let feed = null;

const text = (v) => (typeof v === 'string' ? v : '');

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
  return code ? `Could not load (${code})` : 'Could not load';
}

function el(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function image(src, className) {
  if (!src) return el('span', className);
  const img = el('img', className);
  img.alt = '';
  img.loading = 'lazy';
  img.src = src;
  return img;
}

function empty(message) {
  return el('p', 'empty', message);
}

function pageLink(page) {
  const a = document.createElement('a');
  a.textContent = text(page?.titles?.normalized);
  link(a, page?.content_urls?.desktop?.page);
  return a;
}

function featured() {
  const tfa = feed?.tfa;
  if (!text(tfa?.titles?.normalized)) return [empty('No featured article for today yet.')];
  const out = [];
  const src = https(tfa.thumbnail?.source);
  if (src) out.push(image(src, 'lead'));
  const h2 = el('h2');
  h2.append(pageLink(tfa));
  out.push(h2);
  if (text(tfa.description)) out.push(el('span', 'tag', tfa.description));
  out.push(el('p', '', text(tfa.extract)));
  return out;
}

const views = (n) => new Intl.NumberFormat('en', { notation: 'compact' }).format(n);

function trend(history) {
  const points = (Array.isArray(history) ? history : [])
    .map((h) => Number(h?.views))
    .filter(Number.isFinite);
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'trend');
  svg.setAttribute('viewBox', '0 0 96 34');
  svg.setAttribute('role', 'img');
  svg.setAttribute(
    'aria-label',
    points.length
      ? `Views over ${points.length} days: ${points.map(views).join(', ')}`
      : 'No history',
  );
  if (points.length < 2) return svg;
  const max = Math.max(...points);
  const min = Math.min(...points);
  const xy = points.map((v, i) => [
    4 + (i / (points.length - 1)) * 60,
    4 + (1 - (v - min) / Math.max(max - min, 1)) * 26,
  ]);
  const line = document.createElementNS(NS, 'polyline');
  line.setAttribute('points', xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' '));
  const dot = document.createElementNS(NS, 'circle');
  const [lx, ly] = xy[xy.length - 1];
  dot.setAttribute('cx', lx.toFixed(1));
  dot.setAttribute('cy', ly.toFixed(1));
  dot.setAttribute('r', '3');
  const label = document.createElementNS(NS, 'text');
  label.setAttribute('x', '70');
  label.setAttribute('y', '21');
  label.textContent = views(points[points.length - 1]);
  svg.append(line, dot, label);
  return svg;
}

function mostRead() {
  const articles = Array.isArray(feed?.mostread?.articles) ? feed.mostread.articles : [];
  const rows = articles
    .filter((a) => text(a?.titles?.normalized))
    .slice(0, 25)
    .map((a, i) => {
      const li = el('li');
      const name = el('div', 'name');
      name.append(pageLink(a), el('span', '', text(a.description)));
      li.append(
        el('span', 'rank', `${i + 1}.`),
        image(https(a.thumbnail?.source), 'thumb'),
        name,
        trend(a.view_history),
      );
      return li;
    });
  if (rows.length === 0) return [empty('The most-read list for today is not out yet.')];
  const ol = el('ol');
  ol.append(...rows);
  return [ol];
}

function picture() {
  const pic = feed?.image;
  const src = https(pic?.thumbnail?.source);
  if (!src) return [empty('No picture of the day yet.')];
  const out = [image(src, 'picture')];
  out.push(el('p', '', text(pic.description?.text)));
  const credit = el('p', 'small');
  const who = text(pic.artist?.text);
  const license = text(pic.license?.type);
  credit.textContent = [who && `By ${who}`, license].filter(Boolean).join(' · ');
  const file = document.createElement('a');
  file.textContent = 'File page';
  if (link(file, pic.file_page)) credit.append(credit.textContent ? ' · ' : '', file);
  out.push(credit);
  return out;
}

/** The story is HTML from Wikipedia: parsed off-screen and only its text is used. */
function storyText(html) {
  const doc = new DOMParser().parseFromString(String(html), 'text/html');
  return (doc.body.textContent ?? '').replace(/\s+/gu, ' ').trim();
}

function news() {
  const items = (Array.isArray(feed?.news) ? feed.news : [])
    .map((n) => ({
      story: storyText(n?.story ?? ''),
      page: Array.isArray(n?.links) ? n.links[0] : null,
    }))
    .filter((n) => n.story);
  if (items.length === 0) return [empty('No news items today.')];
  const ul = el('ul');
  ul.append(
    ...items.map(({ story, page }) => {
      const li = el('li');
      const body = el('div', 'name');
      const p = el('p', '', story);
      p.style.margin = '0';
      body.append(p);
      if (page && text(page.titles?.normalized)) {
        const more = pageLink(page);
        more.style.fontWeight = '500';
        more.style.fontSize = '12px';
        body.append(more);
      }
      li.append(image(https(page?.thumbnail?.source), 'thumb'), body);
      return li;
    }),
  );
  return [ul];
}

function render() {
  for (const b of tabButtons) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  if (!feed) return;
  const parts = {
    Featured: featured,
    'Most read': mostRead,
    Picture: picture,
    'In the news': news,
  };
  view.replaceChildren(...parts[tab]());
  view.scrollTop = 0;
}

async function load() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  document.getElementById('date').textContent = now.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  try {
    const res = await dash.fetch(
      `https://en.wikipedia.org/api/rest_v1/feed/featured/${y}/${m}/${d}`,
      {
        cache: 3600,
      },
    );
    if (!res.ok) {
      status.textContent = `Wikipedia answered ${res.status}`;
      return;
    }
    const body = /** @type {any} */ (await res.json());
    feed = body && typeof body === 'object' ? body : {};
    status.textContent = `Updated ${now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    render();
  } catch (err) {
    status.textContent = failure(err);
  }
}

for (const b of tabButtons) {
  b.addEventListener('click', () => {
    tab = String(b.dataset.tab);
    render();
    dash.storage.set('tab', tab).catch(() => undefined);
  });
}
link(document.getElementById('credit'), 'https://en.wikipedia.org/wiki/Main_Page');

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

dash.onProps(render);
void start();
