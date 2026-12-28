// Searches Hacker News (HN Algolia API) for the newest stories that mention a keyword, every
// 10 minutes, and counts how many arrived in the last 24 hours.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const API = 'https://hn.algolia.com/api/v1/search_by_date';
const FIELDS =
  'typoTolerance=false&attributesToRetrieve=title,url,points,num_comments,author,created_at_i&attributesToHighlight=none';
const list = document.getElementById('list');
const status = document.getElementById('status');
const today = document.getElementById('today');
const label = document.getElementById('keyword');

function ago(seconds) {
  const min = Math.round((Date.now() / 1000 - seconds) / 60);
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

function failure(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'RATE_LIMITED') return 'Too many calls right now. Trying again soon.';
  if (code === 'QUOTA_EXCEEDED') return 'This month’s call limit is used up.';
  if (code === 'PROXY_TIMEOUT') return 'HN search took too long to answer.';
  return code ? `Could not reach HN search (${code}).` : 'Could not reach HN search.';
}

/** The title as text and <mark> nodes around each case-insensitive match of the keyword. */
function highlighted(title, word) {
  const parts = [];
  const lower = title.toLowerCase();
  const needle = word.toLowerCase();
  let from = 0;
  for (let at = lower.indexOf(needle); needle && at >= 0; at = lower.indexOf(needle, from)) {
    parts.push(title.slice(from, at));
    const mark = document.createElement('mark');
    mark.textContent = title.slice(at, at + needle.length);
    parts.push(mark);
    from = at + needle.length;
  }
  parts.push(title.slice(from));
  return parts;
}

function row(hit, rank, word) {
  const li = document.createElement('li');
  const created = Number(hit.created_at_i);
  if (Date.now() / 1000 - created < 86400) li.classList.add('fresh');
  const num = document.createElement('span');
  num.className = 'rank';
  num.textContent = `${rank}.`;
  const discussion = `https://news.ycombinator.com/item?id=${encodeURIComponent(String(hit.objectID))}`;
  const title = document.createElement('a');
  title.className = 'title';
  const text = typeof hit.title === 'string' ? hit.title : '(untitled)';
  title.title = text;
  title.append(...highlighted(text, word));
  if (!link(title, hit.url)) link(title, discussion);
  const meta = document.createElement('div');
  meta.className = 'meta';
  const points = document.createElement('span');
  points.className = 'points';
  points.textContent = String(Number(hit.points) || 0);
  const comments = document.createElement('a');
  const n = Number(hit.num_comments) || 0;
  comments.textContent = `${n} comment${n === 1 ? '' : 's'}`;
  link(comments, discussion);
  meta.append(points, ' points · ', comments, ` · ${ago(created)}`);
  li.append(num, title, meta);
  return li;
}

async function load() {
  const word = String(dash.props.keyword ?? '')
    .trim()
    .slice(0, 100);
  label.textContent = word ? `“${word}” on Hacker News` : 'Hacker News';
  if (!word) {
    list.replaceChildren();
    today.textContent = '';
    status.textContent = 'Add a keyword in the settings.';
    return;
  }
  try {
    const res = await dash.fetch(
      `${API}?query=${encodeURIComponent(word)}&tags=story&hitsPerPage=20&${FIELDS}`,
      { cache: 300 },
    );
    if (!res.ok) {
      status.textContent = `HN search answered ${res.status}. Trying again later.`;
      return;
    }
    const body = /** @type {any} */ (await res.json());
    const hits = Array.isArray(body?.hits) ? body.hits.filter((h) => h && h.objectID) : [];
    const fresh = hits.filter((h) => Date.now() / 1000 - Number(h.created_at_i) < 86400).length;
    today.textContent = `${fresh}${fresh === 20 ? '+' : ''} in 24 h`;
    list.replaceChildren(...hits.map((h, i) => row(h, i + 1, word)));
    status.textContent = hits.length ? '' : `No stories mention “${word}” yet.`;
  } catch (err) {
    status.textContent = failure(err);
  }
}

dash.refresh(600, load);
dash.onProps(load);
