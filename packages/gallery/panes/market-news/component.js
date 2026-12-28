// Shows Finnhub's latest market headlines for one category (general, forex, crypto or merger),
// asked every 10 minutes and cached 5 minutes on the proxy; each one links to its article.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const $ = (id) => /** @type {any} */ (document.getElementById(id));
const NAMES = { general: 'General', forex: 'Forex', crypto: 'Crypto', merger: 'Mergers' };
let category = 'general';
let images = true;
let run = 0;

function ago(seconds) {
  const min = Math.round((Date.now() / 1000 - seconds) / 60);
  if (min < 1) return 'just now';
  if (min < 60) return `${String(min)} min ago`;
  if (min < 1440) return `${String(Math.round(min / 60))} h ago`;
  return `${String(Math.round(min / 1440))} d ago`;
}

function dashText(code) {
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Finnhub key in the pane settings';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (code === 'PROXY_TIMEOUT') return 'Finnhub took too long — trying again soon';
  return `Finnhub call failed (${String(code)})`;
}

function say(text, error = false) {
  $('note').textContent = text;
  $('note').classList.toggle('error', error);
}

const https = (url) => typeof url === 'string' && url.startsWith('https://');

function item(n) {
  const li = document.createElement('li');
  if (images && https(n.image)) {
    const img = document.createElement('img');
    img.src = n.image;
    img.alt = '';
    img.loading = 'lazy';
    img.addEventListener('error', () => img.remove());
    li.append(img);
  }
  const text = document.createElement('div');
  text.className = 'text';
  const link = document.createElement('a');
  link.textContent = n.headline;
  if (https(n.url) || (typeof n.url === 'string' && n.url.startsWith('http://'))) {
    link.href = n.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }
  if (typeof n.summary === 'string' && n.summary !== '') link.title = n.summary;
  const meta = document.createElement('small');
  const when = typeof n.datetime === 'number' && n.datetime > 0 ? ago(n.datetime) : '';
  meta.textContent = [n.source, when].filter((s) => typeof s === 'string' && s !== '').join(' · ');
  text.append(link, meta);
  li.append(text);
  return li;
}

async function load() {
  const mine = ++run;
  $('category').textContent = NAMES[category];
  try {
    const res = await dash.fetch(
      `https://finnhub.io/api/v1/news?category=${encodeURIComponent(category)}`,
      { headers: { 'X-Finnhub-Token': '{{secrets.FINNHUB_KEY}}' }, cache: 300 },
    );
    if (mine !== run) return;
    if (!res.ok) {
      const hint = res.status === 401 || res.status === 403 ? ' — check the key' : '';
      say(`Finnhub answered ${String(res.status)}${hint}`, true);
      return;
    }
    /** @type {any} */
    const body = await res.json();
    const news = (Array.isArray(body) ? body : [])
      .filter((n) => typeof n?.headline === 'string' && n.headline.trim() !== '')
      .sort((a, b) => (Number(b.datetime) || 0) - (Number(a.datetime) || 0))
      .slice(0, 40);
    $('list').replaceChildren(...news.map(item));
    if (news.length === 0) {
      say('No headlines right now');
      return;
    }
    const time = new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    say(`${String(news.length)} headlines · updated ${time}`);
  } catch (err) {
    if (mine !== run) return;
    say(err.code ? dashText(err.code) : 'Could not read the news', true);
  }
}

function setProps(props) {
  category = Object.hasOwn(NAMES, String(props.category)) ? String(props.category) : 'general';
  images = props.images !== false;
}

setProps(dash.props);
dash.refresh(600, load);
dash.onProps((props) => {
  setProps(props);
  void load();
});
