// Lists the top stories on Hacker News from its official Firebase API every 30 minutes. That is
// one call for the ranking and one per story, so the pane shows 10 stories at most.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const API = 'https://hacker-news.firebaseio.com/v0';
const list = document.getElementById('list');
const status = document.getElementById('status');
const updated = document.getElementById('updated');

function ago(seconds) {
  const min = Math.round((Date.now() / 1000 - seconds) / 60);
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

function host(url) {
  try {
    return new URL(String(url)).hostname.replace(/^www\./u, '');
  } catch {
    return '';
  }
}

function failure(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'RATE_LIMITED') return 'Too many calls right now. Trying again soon.';
  if (code === 'QUOTA_EXCEEDED') return 'This month’s call limit is used up.';
  if (code === 'PROXY_TIMEOUT') return 'Hacker News took too long to answer.';
  return code ? `Could not reach Hacker News (${code}).` : 'Could not reach Hacker News.';
}

async function item(id) {
  const res = await dash.fetch(`${API}/item/${id}.json`, { cache: 600 });
  if (!res.ok) return null;
  const story = /** @type {any} */ (await res.json());
  return story && typeof story === 'object' && typeof story.title === 'string' ? story : null;
}

function row(story, rank) {
  const li = document.createElement('li');
  const num = document.createElement('span');
  num.className = 'rank';
  num.textContent = `${rank}.`;
  const discussion = `https://news.ycombinator.com/item?id=${Number(story.id)}`;
  const title = document.createElement('a');
  title.className = 'title';
  title.textContent = story.title;
  title.title = story.title;
  if (!link(title, story.url)) link(title, discussion);

  const meta = document.createElement('div');
  meta.className = 'meta';
  const points = document.createElement('span');
  points.className = 'points';
  points.textContent = `${Number(story.score) || 0}`;
  const comments = document.createElement('a');
  const count = Number(story.descendants) || 0;
  comments.textContent = `${count} comment${count === 1 ? '' : 's'}`;
  link(comments, discussion);
  const site = host(story.url);
  meta.append(
    points,
    ' points · ',
    comments,
    ` · ${ago(Number(story.time))}${site ? ` · ${site}` : ''}`,
  );
  li.append(num, title, meta);
  return li;
}

async function load() {
  const count = Math.min(Math.max(Math.round(Number(dash.props.count)) || 10, 3), 10);
  try {
    const res = await dash.fetch(`${API}/topstories.json`, { cache: 300 });
    if (!res.ok) {
      status.textContent = `Hacker News answered ${res.status}. Trying again later.`;
      return;
    }
    const ids = /** @type {any} */ (await res.json());
    const top = (Array.isArray(ids) ? ids : []).filter(Number.isSafeInteger).slice(0, count);
    const stories = (await Promise.all(top.map((id) => item(id).catch(() => null)))).filter(
      Boolean,
    );
    list.replaceChildren(...stories.map((s, i) => row(s, i + 1)));
    status.textContent = stories.length ? '' : 'No stories came back. Trying again later.';
    updated.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    status.textContent = failure(err);
  }
}

dash.refresh(1800, load);
dash.onProps(load);
