// Lists the newest DEV (dev.to) articles for a tag every 15 minutes, newest first, with reading
// time, reactions and comments. It calls with your own DEV API key (DEV's terms are personal use).

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const list = document.getElementById('list');
const status = document.getElementById('status');
const updated = document.getElementById('updated');

function ago(iso) {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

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

function failure(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your DEV API key in the pane settings.';
  if (code === 'RATE_LIMITED') return 'Too many calls right now. Trying again soon.';
  if (code === 'QUOTA_EXCEEDED') return 'This month’s call limit is used up.';
  if (code === 'PROXY_TIMEOUT') return 'DEV took too long to answer.';
  return code ? `Could not reach DEV (${code}).` : 'Could not reach DEV.';
}

function cleanTag(value) {
  const tag = String(value ?? '')
    .trim()
    .replace(/^#/u, '')
    .toLowerCase();
  return /^[a-z0-9]{1,30}$/u.test(tag) ? tag : 'javascript';
}

function row(a) {
  const li = document.createElement('li');
  const title = document.createElement('a');
  title.className = 'title';
  title.textContent = String(a.title);
  title.title = String(a.title);
  link(title, a.url);
  const meta = document.createElement('div');
  meta.className = 'meta';
  const reactions = document.createElement('span');
  reactions.className = 'reactions';
  reactions.textContent = `♥ ${Number(a.public_reactions_count) || 0}`;
  const comments = Number(a.comments_count) || 0;
  const author = typeof a.user?.name === 'string' ? `${a.user.name} · ` : '';
  const minutes = Number(a.reading_time_minutes) || 1;
  meta.append(
    `${author}${minutes} min read · `,
    reactions,
    ` · ${comments} comment${comments === 1 ? '' : 's'} · ${ago(a.published_at)}`,
  );
  li.append(title, meta);
  return li;
}

async function load() {
  const tag = cleanTag(dash.props.tag);
  document.getElementById('tag').textContent = `#${tag}`;
  try {
    const res = await dash.fetch(`https://dev.to/api/articles?tag=${tag}&per_page=20`, {
      headers: {
        accept: 'application/vnd.forem.api-v1+json',
        'api-key': '{{secrets.DEV_API_KEY}}',
      },
      cache: 600,
    });
    if (!res.ok) {
      status.textContent =
        res.status === 401
          ? 'DEV answered 401 — check the API key.'
          : `DEV answered ${res.status}. Trying again later.`;
      return;
    }
    const body = /** @type {any} */ (await res.json());
    const articles = (Array.isArray(body) ? body : [])
      .filter((a) => a && typeof a.title === 'string')
      .sort((a, b) => (Date.parse(b.published_at) || 0) - (Date.parse(a.published_at) || 0))
      .slice(0, 15);
    list.replaceChildren(...articles.map(row));
    status.textContent = articles.length ? '' : `No articles tagged #${tag} yet.`;
    updated.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    status.textContent = failure(err);
  }
}

dash.refresh(900, load);
dash.onProps(load);
