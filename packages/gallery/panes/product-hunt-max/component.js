// Product Hunt's launches for today or one of the last six days (one GraphQL call every 15
// minutes, your own token). Today's votes are saved in storage on each run to draw how they grew.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const API = 'https://api.producthunt.com/v2/api/graphql';
const QUERY = `query Day($first: Int!, $after: DateTime!, $before: DateTime, $order: PostsOrder!, $topic: String) {
  posts(first: $first, order: $order, featured: true, postedAfter: $after, postedBefore: $before, topic: $topic) {
    edges { node {
      id name tagline url votesCount commentsCount
      thumbnail { url }
      topics(first: 3) { edges { node { name slug } } }
    } }
  }
}`;
const DAY_MS = 86400000;
const MAX_POINTS = 100;
const TOPIC = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

const days = document.getElementById('days');
const filter = document.getElementById('filter');
const list = document.getElementById('list');
const summary = document.getElementById('summary');
const status = document.getElementById('status');

let day = 0;
/** A topic picked from a row, which overrides the topic in the settings until cleared. */
let picked = '';
/** { date: 'YYYY-MM-DD' (Pacific), points: [{ t, v: { postId: votes } }] } for today only. */
let history = { date: '', points: [] };
let posts = [];
let loading = 0;

/** The Pacific-time calendar date and UTC offset `back` days ago. */
function pacific(back) {
  const at = new Date(Date.now() - back * DAY_MS);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      timeZoneName: 'longOffset',
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const offset = /[+-]\d{2}:\d{2}/u.exec(parts.timeZoneName ?? '')?.[0] ?? '-08:00';
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const start = new Date(`${date}T00:00:00${offset}`);
  return { date, weekday: parts.weekday ?? '', start };
}

function dayLabel(back) {
  if (back === 0) return 'Today';
  if (back === 1) return 'Yesterday';
  return pacific(back).weekday;
}

function topic() {
  const own = String(dash.props.topic ?? '')
    .trim()
    .toLowerCase();
  if (picked) return picked;
  return TOPIC.test(own) ? own : '';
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
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your developer token in the settings';
  if (code === 'RATE_LIMITED') return 'Too many calls, retrying soon';
  if (code === 'QUOTA_EXCEEDED') return 'Monthly call limit used up';
  if (code === 'PROXY_TIMEOUT') return 'Product Hunt took too long';
  return code ? `Could not reach Product Hunt (${code})` : 'Could not reach Product Hunt';
}

function answered(code) {
  if (code === 401) return 'Product Hunt answered 401 — check the developer token';
  if (code === 429) return 'Product Hunt rate limit reached';
  return `Product Hunt answered ${code}`;
}

/** Votes over the day for one post, as an inline SVG line; null when there is nothing to draw. */
function spark(id, votes) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'spark');
  svg.setAttribute('viewBox', '0 0 96 30');
  svg.setAttribute('role', 'img');
  const series = history.points
    .map((p) => ({ t: Number(p.t), v: Number(p.v?.[id]) }))
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v));
  if (series.length < 2) {
    svg.setAttribute('aria-label', 'Not enough readings yet to draw today’s votes');
    const t = document.createElementNS(ns, 'text');
    t.setAttribute('class', 'none');
    t.setAttribute('x', '0');
    t.setAttribute('y', '19');
    t.textContent = 'tracking…';
    svg.append(t);
    return svg;
  }
  const t0 = series[0].t;
  const span = Math.max(series.at(-1).t - t0, 1);
  const lo = Math.min(...series.map((p) => p.v));
  const hi = Math.max(...series.map((p) => p.v), lo + 1);
  const xy = series.map((p) => [((p.t - t0) / span) * 92 + 2, 28 - ((p.v - lo) / (hi - lo)) * 26]);
  const line = document.createElementNS(ns, 'polyline');
  line.setAttribute('points', xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' '));
  const dot = document.createElementNS(ns, 'circle');
  dot.setAttribute('cx', xy.at(-1)[0].toFixed(1));
  dot.setAttribute('cy', xy.at(-1)[1].toFixed(1));
  dot.setAttribute('r', '3');
  svg.setAttribute(
    'aria-label',
    `Votes today rose from ${series[0].v} to ${votes} over ${series.length} readings`,
  );
  svg.append(line, dot);
  return svg;
}

/** Votes gained in about the last hour, from the saved readings. */
function lastHour(id, votes) {
  const cutoff = Date.now() - 3600000;
  const before = history.points.find((p) => Number(p.t) >= cutoff - 900000 && p.v?.[id] != null);
  const then = Number(before?.v?.[id]);
  return Number.isFinite(then) ? votes - then : null;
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
  const topics = document.createElement('div');
  topics.className = 'topics';
  const edges = Array.isArray(post.topics?.edges) ? post.topics.edges : [];
  for (const e of edges) {
    const slug = String(e?.node?.slug ?? '');
    if (!TOPIC.test(slug)) continue;
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = String(e.node.name ?? slug);
    b.title = `Show only ${b.textContent}`;
    b.addEventListener('click', () => {
      picked = slug;
      void load();
    });
    topics.append(b);
  }
  text.append(name, tagline, topics);
  const votes = Number(post.votesCount) || 0;
  const box = document.createElement('span');
  box.className = 'votes';
  const small = document.createElement('small');
  const gained = day === 0 ? lastHour(String(post.id), votes) : null;
  small.textContent = gained != null && gained > 0 ? `+${gained} / h` : 'votes';
  box.title = `${Number(post.commentsCount) || 0} comments`;
  box.append(String(votes), small);
  const chart =
    day === 0 && !topic() ? spark(String(post.id), votes) : document.createElement('span');
  li.append(num, thumb, text, chart, box);
  return li;
}

function renderHeader() {
  days.replaceChildren(
    ...[0, 1, 2, 3, 4, 5, 6].map((back) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(back === day));
      b.textContent = dayLabel(back);
      b.addEventListener('click', () => {
        if (back === day) return;
        day = back;
        posts = [];
        render();
        void load();
      });
      return b;
    }),
  );
  const t = topic();
  if (t) {
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.textContent = `${t} ×`;
    clear.title = picked ? 'Show all topics' : 'Topic from the settings';
    clear.disabled = !picked;
    clear.addEventListener('click', () => {
      picked = '';
      void load();
    });
    filter.replaceChildren(clear);
  } else filter.replaceChildren();
}

function render() {
  renderHeader();
  list.replaceChildren(...posts.map((p, i) => row(p, i + 1)));
  const total = posts.reduce((sum, p) => sum + (Number(p.votesCount) || 0), 0);
  summary.textContent = posts.length
    ? `${posts.length} products · ${total} votes${day === 0 ? ' so far' : ''}`
    : '';
}

async function remember() {
  const today = pacific(0).date;
  if (history.date !== today) history = { date: today, points: [] };
  const v = {};
  for (const p of posts) v[String(p.id)] = Number(p.votesCount) || 0;
  history.points = [...history.points, { t: Date.now(), v }].slice(-MAX_POINTS);
  try {
    await dash.storage.set('history', history);
  } catch (err) {
    dash.log('could not save the votes:', err.code ?? err);
  }
}

async function load() {
  const first = Math.min(Math.max(Math.round(Number(dash.props.count)) || 15, 5), 20);
  const back = day;
  const { start } = pacific(back);
  const variables = {
    first,
    after: start.toISOString(),
    before: back === 0 ? null : new Date(start.getTime() + DAY_MS).toISOString(),
    order: back === 0 ? 'RANKING' : 'VOTES',
    topic: topic() || null,
  };
  const mine = ++loading;
  status.textContent = 'Loading…';
  renderHeader();
  try {
    const res = await dash.fetch(API, {
      method: 'POST',
      headers: {
        authorization: 'Bearer {{secrets.PRODUCT_HUNT_TOKEN}}',
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({ query: QUERY, variables }),
    });
    if (mine !== loading) return;
    if (!res.ok) {
      status.textContent = answered(res.status);
      return;
    }
    const body = /** @type {any} */ (await res.json());
    if (Array.isArray(body?.errors) && body.errors.length) {
      const message = body.errors[0]?.message;
      status.textContent = `Product Hunt: ${typeof message === 'string' ? message.slice(0, 80) : 'query failed'}`;
      return;
    }
    const edges = Array.isArray(body?.data?.posts?.edges) ? body.data.posts.edges : [];
    posts = edges.map((e) => e?.node).filter((p) => p && typeof p.name === 'string');
    if (back === 0 && !variables.topic && posts.length) await remember();
    render();
    if (!posts.length) summary.textContent = 'Nothing launched here on that day.';
    status.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    if (mine === loading) status.textContent = failure(err);
  }
}

async function start() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('history');
    if (saved && typeof saved === 'object' && Array.isArray(saved.points)) {
      history = {
        date: String(saved.date),
        points: saved.points.slice(-MAX_POINTS),
      };
    }
  } catch (err) {
    dash.log('storage unavailable:', err.code ?? err);
  }
  render();
  dash.refresh(900, load);
}

dash.onProps(() => {
  picked = '';
  void load();
});
void start();
