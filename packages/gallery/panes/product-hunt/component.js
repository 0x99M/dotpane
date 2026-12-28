// Ranks today's Product Hunt launches every 15 minutes through the Product Hunt GraphQL API, with
// your own developer token. "Today" is Product Hunt's day, which starts at midnight Pacific time.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const API = 'https://api.producthunt.com/v2/api/graphql';
const QUERY = `query Today($first: Int!, $after: DateTime!) {
  posts(first: $first, order: RANKING, featured: true, postedAfter: $after) {
    edges { node { id name tagline url votesCount commentsCount dailyRank thumbnail { url } } }
  }
}`;
const list = document.getElementById('list');
const status = document.getElementById('status');
const updated = document.getElementById('updated');

/** Midnight Pacific time at the start of today's Product Hunt day, as an ISO string. */
function pacificMidnight() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      timeZoneName: 'longOffset',
    })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value]),
  );
  const offset = /[+-]\d{2}:\d{2}/u.exec(parts.timeZoneName ?? '')?.[0] ?? '-08:00';
  const start = new Date(`${parts.year}-${parts.month}-${parts.day}T00:00:00${offset}`);
  return Number.isNaN(start.getTime())
    ? new Date(Date.now() - 86400000).toISOString()
    : start.toISOString();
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
  if (code === 'PROXY_SECRET_NOT_BOUND')
    return 'Add your Product Hunt developer token in the settings.';
  if (code === 'RATE_LIMITED') return 'Too many calls right now. Trying again soon.';
  if (code === 'QUOTA_EXCEEDED') return 'This month’s call limit is used up.';
  if (code === 'PROXY_TIMEOUT') return 'Product Hunt took too long to answer.';
  return code ? `Could not reach Product Hunt (${code}).` : 'Could not reach Product Hunt.';
}

function answered(code) {
  if (code === 401) return 'Product Hunt answered 401 — check the developer token.';
  if (code === 429) return 'Product Hunt rate limit reached. Trying again later.';
  return `Product Hunt answered ${code}. Trying again later.`;
}

function row(post, rank) {
  const li = document.createElement('li');
  const num = document.createElement('span');
  num.className = 'rank';
  num.textContent = String(rank);
  const thumb = document.createElement('img');
  thumb.className = 'thumb';
  thumb.alt = '';
  thumb.loading = 'lazy';
  try {
    const u = new URL(String(post.thumbnail?.url ?? ''));
    if (u.protocol === 'https:') thumb.src = u.href;
  } catch {
    // no picture
  }
  const text = document.createElement('div');
  text.className = 'text';
  const name = document.createElement('a');
  name.className = 'name';
  name.textContent = String(post.name);
  link(name, post.url);
  const tagline = document.createElement('span');
  tagline.className = 'tagline';
  tagline.textContent = typeof post.tagline === 'string' ? post.tagline : '';
  text.append(name, tagline);
  const votes = document.createElement('span');
  votes.className = 'votes';
  votes.title = `${Number(post.commentsCount) || 0} comments`;
  const small = document.createElement('small');
  small.textContent = 'votes';
  votes.append(String(Number(post.votesCount) || 0), small);
  li.append(num, thumb, text, votes);
  return li;
}

async function load() {
  const first = Math.min(Math.max(Math.round(Number(dash.props.count)) || 10, 5), 20);
  try {
    const res = await dash.fetch(API, {
      method: 'POST',
      headers: {
        authorization: 'Bearer {{secrets.PRODUCT_HUNT_TOKEN}}',
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        query: QUERY,
        variables: { first, after: pacificMidnight() },
      }),
    });
    if (!res.ok) {
      status.textContent = answered(res.status);
      return;
    }
    const body = /** @type {any} */ (await res.json());
    if (Array.isArray(body?.errors) && body.errors.length) {
      const message = body.errors[0]?.message;
      status.textContent = `Product Hunt: ${typeof message === 'string' ? message : 'query failed'}`;
      return;
    }
    const edges = Array.isArray(body?.data?.posts?.edges) ? body.data.posts.edges : [];
    const posts = edges.map((e) => e?.node).filter((p) => p && typeof p.name === 'string');
    list.replaceChildren(...posts.map((p, i) => row(p, i + 1)));
    status.textContent = posts.length ? '' : 'Nothing launched yet today.';
    updated.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    status.textContent = failure(err);
  }
}

dash.refresh(900, load);
dash.onProps(load);
