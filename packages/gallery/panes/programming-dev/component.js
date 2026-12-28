// Lists the hot posts on programming.dev, a Lemmy instance for programmers, every 10 minutes.
// One call to the public Lemmy API; no key is needed.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const API = 'https://programming.dev/api/v3';
const list = document.getElementById('list');
const status = document.getElementById('status');
const updated = document.getElementById('updated');

function ago(iso) {
  const min = Math.round((Date.now() - Date.parse(String(iso))) / 60000);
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
  if (code === 'RATE_LIMITED') return 'Too many calls right now. Trying again soon.';
  if (code === 'QUOTA_EXCEEDED') return 'This month’s call limit is used up.';
  if (code === 'PROXY_TIMEOUT') return 'programming.dev took too long to answer.';
  return code ? `Could not reach programming.dev (${code}).` : 'Could not reach programming.dev.';
}

function row(view, rank) {
  const post = view.post;
  const counts = view.counts ?? {};
  const li = document.createElement('li');
  const num = document.createElement('span');
  num.className = 'rank';
  num.textContent = `${rank}.`;
  const page = `https://programming.dev/post/${Number(post.id)}`;
  const title = document.createElement('a');
  title.className = 'title';
  // Some titles are only invisible characters.
  const name = /[\p{L}\p{N}\p{S}]/u.test(post.name) ? post.name : '(untitled)';
  title.textContent = name;
  title.title = name;
  if (!link(title, post.url)) link(title, page);

  const meta = document.createElement('div');
  meta.className = 'meta';
  const points = document.createElement('span');
  points.className = 'points';
  points.textContent = `${Number(counts.score) || 0}`;
  const community = document.createElement('span');
  community.className = 'community';
  community.textContent = typeof view.community?.name === 'string' ? view.community.name : '';
  const comments = document.createElement('a');
  const n = Number(counts.comments) || 0;
  comments.textContent = `${n} comment${n === 1 ? '' : 's'}`;
  link(comments, page);
  meta.append(points, ' · ', community, ' · ', comments, ` · ${ago(post.published)}`);
  li.append(num, title, meta);
  return li;
}

async function load() {
  const count = Math.min(Math.max(Math.round(Number(dash.props.count)) || 15, 5), 30);
  try {
    const res = await dash.fetch(`${API}/post/list?sort=Hot&type_=Local&limit=${count}`, {
      cache: 300,
    });
    if (!res.ok) {
      status.textContent = `programming.dev answered ${res.status}. Trying again later.`;
      return;
    }
    const body = /** @type {any} */ (await res.json());
    const posts = (Array.isArray(body?.posts) ? body.posts : []).filter(
      (v) => v?.post && typeof v.post.name === 'string' && !v.post.nsfw,
    );
    list.replaceChildren(...posts.map((v, i) => row(v, i + 1)));
    status.textContent = posts.length ? '' : 'No posts came back. Trying again later.';
    updated.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    status.textContent = failure(err);
  }
}

dash.refresh(600, load);
dash.onProps(load);
