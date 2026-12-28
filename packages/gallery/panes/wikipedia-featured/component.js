// Shows today's featured article on English Wikipedia: title, picture and summary from the public
// REST feed, read once an hour (it changes once a day). No key is needed.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const status = document.getElementById('status');
const article = document.getElementById('article');
const thumb = /** @type {HTMLImageElement} */ (document.getElementById('thumb'));

/** Sets an https link that opens in a new tab; anything else stays plain text. */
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
  if (code === 'RATE_LIMITED') return 'Too many calls right now. Trying again soon.';
  if (code === 'QUOTA_EXCEEDED') return 'This month’s call limit is used up.';
  if (code === 'PROXY_TIMEOUT') return 'Wikipedia took too long to answer.';
  return code ? `Could not reach Wikipedia (${code}).` : 'Could not reach Wikipedia.';
}

const text = (v) => (typeof v === 'string' ? v : '');

async function load() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  document.getElementById('date').textContent = now.toLocaleDateString('en-GB', {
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
      status.textContent = `Wikipedia answered ${res.status}. Trying again later.`;
      return;
    }
    const tfa = /** @type {any} */ (await res.json())?.tfa;
    const name = text(tfa?.titles?.normalized);
    if (!name) {
      article.hidden = true;
      status.textContent = 'No featured article yet today. Trying again later.';
      return;
    }
    const title = document.getElementById('title');
    title.textContent = name;
    link(title, tfa.content_urls?.desktop?.page);
    document.getElementById('description').textContent = text(tfa.description);
    document.getElementById('extract').textContent = text(tfa.extract);
    const src = https(tfa.thumbnail?.source);
    thumb.hidden = !src;
    if (src) thumb.src = src;
    article.hidden = false;
    status.textContent = '';
  } catch (err) {
    status.textContent = failure(err);
  }
}

link(
  document.getElementById('credit'),
  'https://en.wikipedia.org/wiki/Wikipedia:Today%27s_featured_article',
);
dash.refresh(3600, load);
dash.onProps(load);
