// Up to four Bluesky accounts merged into one timeline, from Bluesky's keyless public API: every
// 15 minutes one profiles call and one feed call per account, cached for 5 minutes. Each day's
// follower count is kept in dash.storage (60 days) to draw a trend per account.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const API = 'https://public.api.bsky.app/xrpc';
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86400000;
const KEEP = 60;
const fmt = new Intl.NumberFormat('en');
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
/** followers[handle][YYYY-MM-DD] = count */
let followers = {};
let posts = [];
let lastProfiles = [];
let only = '';

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function dayKey(t) {
  const d = new Date(t);
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function ago(iso) {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))}m`;
  if (min < 1440) return `${String(Math.round(min / 60))}h`;
  if (min < 43200) return `${String(Math.round(min / 1440))}d`;
  return new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short' }).format(Date.parse(iso));
}

function link(post) {
  const m = /^at:\/\/([^/]+)\/app\.bsky\.feed\.post\/([\w~.:-]+)$/u.exec(String(post?.uri ?? ''));
  return m ? `https://bsky.app/profile/${m[1]}/post/${m[2]}` : '';
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (['num'].includes(cls)) e.dataset.dashPrivate = '';
  if (text !== undefined) e.textContent = text;
  return e;
}

function handles() {
  const list = Array.isArray(dash.props.handles) ? dash.props.handles : [];
  const ok = list
    .map((h) => String(h).trim().replace(/^@/u, '').toLowerCase())
    .filter((h) => /^([a-z0-9-]+\.)+[a-z0-9-]+$/u.test(h));
  return [...new Set(ok)].slice(0, 4);
}

function sparkline(series) {
  const svg = /** @type {SVGSVGElement} */ (document.createElementNS(SVG, 'svg'));
  svg.setAttribute('viewBox', '0 0 100 24');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('class', 'spark');
  if (series.length < 2) {
    svg.setAttribute('aria-hidden', 'true');
    return svg;
  }
  const lo = Math.min(...series.map((s) => s[1]));
  const hi = Math.max(...series.map((s) => s[1]));
  const t0 = series[0][0];
  const span = Math.max(1, series[series.length - 1][0] - t0);
  const pts = series.map(([t, v]) => [
    ((t - t0) / span) * 100,
    hi === lo ? 12 : 22 - ((v - lo) / (hi - lo)) * 20,
  ]);
  const line = document.createElementNS(SVG, 'polyline');
  line.setAttribute('points', pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' '));
  const dot = document.createElementNS(SVG, 'circle');
  const last = pts[pts.length - 1];
  dot.setAttribute('cx', last[0].toFixed(1));
  dot.setAttribute('cy', last[1].toFixed(1));
  dot.setAttribute('r', '2.5');
  svg.append(line, dot);
  svg.setAttribute('role', 'img');
  svg.setAttribute(
    'aria-label',
    `Followers over ${String(series.length)} days, from ${fmt.format(series[0][1])} to ${fmt.format(series[series.length - 1][1])}`,
  );
  return svg;
}

function renderAccounts(profiles) {
  $('accounts').replaceChildren(
    ...profiles.map((p) => {
      const h = String(p.handle);
      const days = followers[h] ?? {};
      const series = Object.entries(days)
        .map(([k, v]) => [Date.parse(`${k}T12:00:00`), Number(v)])
        .filter(([t, v]) => Number.isFinite(t) && Number.isFinite(v))
        .sort((a, b) => a[0] - b[0])
        .slice(-30);
      const now = Number(p.followersCount) || 0;
      const weekAgo = series.find(([t]) => t >= Date.now() - 7.5 * DAY);
      const change = weekAgo && series.length > 1 ? now - weekAgo[1] : null;
      const li = el('li');
      const btn = /** @type {HTMLButtonElement} */ (el('button', 'acct'));
      btn.type = 'button';
      btn.setAttribute('aria-pressed', String(only === h));
      btn.title = `Show only @${h}`;
      const img = /** @type {HTMLImageElement} */ (el('img'));
      img.alt = '';
      if (String(p.avatar ?? '').startsWith('https://')) img.src = String(p.avatar);
      const who = el('span', 'who');
      who.append(el('span', 'name', String(p.displayName || h)), el('span', 'small', `@${h}`));
      btn.append(img, who);
      const stats = el('div', 'stats');
      stats.append(
        el('span', 'num', `${compact.format(now)} followers`),
        el(
          'span',
          change ? (change > 0 ? 'up' : 'small') : 'small',
          change === null
            ? 'trend from today'
            : `${change >= 0 ? '+' : ''}${fmt.format(change)} in ${String(Math.round((Date.now() - weekAgo[0]) / DAY))}d`,
        ),
        sparkline(series),
      );
      btn.addEventListener('click', () => {
        only = only === h ? '' : h;
        renderAccounts(profiles);
        renderPosts();
      });
      li.append(btn, stats);
      return li;
    }),
  );
}

function postItem(entry) {
  const post = entry.post;
  const li = el('li');
  const head = el('p', 'head');
  head.append(el('span', 'name', String(post.author?.displayName || post.author?.handle || '')));
  if (entry.reason?.$type === 'app.bsky.feed.defs#reasonRepost')
    head.append(el('span', 'small', ` reposted by @${String(entry.by)}`));
  li.append(head, el('p', 'text', String(post.record?.text ?? '') || '(media post)'));
  const images =
    post.embed?.$type === 'app.bsky.embed.images#view' ? (post.embed.images ?? []) : [];
  const thumb = String(images[0]?.thumb ?? '');
  if (thumb.startsWith('https://')) {
    const img = /** @type {HTMLImageElement} */ (el('img', 'thumb'));
    img.src = thumb;
    img.alt = String(images[0]?.alt ?? '');
    li.append(img);
  }
  const meta = el('p', 'meta');
  const when = /** @type {HTMLAnchorElement} */ (
    el('a', '', ago(post.record?.createdAt ?? post.indexedAt))
  );
  const href = link(post);
  if (href) {
    when.href = href;
    when.target = '_blank';
    when.rel = 'noopener noreferrer';
    when.title = 'Open on Bluesky';
  }
  meta.append(
    when,
    el('span', '', `Replies ${compact.format(Number(post.replyCount) || 0)}`),
    el('span', '', `Reposts ${compact.format(Number(post.repostCount) || 0)}`),
    el('span', '', `Likes ${compact.format(Number(post.likeCount) || 0)}`),
  );
  li.append(meta);
  return li;
}

function renderPosts() {
  const shown = posts.filter((p) => !only || p.by === only).slice(0, 40);
  $('feed-title').textContent = only ? `Posts by @${only}` : 'Latest posts';
  $('all').hidden = !only;
  $('posts').replaceChildren(...shown.map(postItem));
  if (shown.length === 0) $('posts').append(el('li', 'small', 'No posts yet.'));

  const week = posts.filter(
    (p) => !p.reason && Date.parse(p.post.record?.createdAt) > Date.now() - 7 * DAY,
  );
  const top = week.sort((a, b) => (b.post.likeCount ?? 0) - (a.post.likeCount ?? 0))[0];
  $('top').hidden = !top;
  if (top) {
    $('top-text').textContent = String(top.post.record?.text ?? '') || '(media post)';
    $('top-meta').textContent =
      `@${String(top.post.author?.handle ?? '')} · ${fmt.format(Number(top.post.likeCount) || 0)} likes · ${fmt.format(Number(top.post.repostCount) || 0)} reposts`;
  }
}

async function load() {
  const list = handles();
  if (list.length === 0) return say('Add one or more Bluesky handles in settings.');
  const filter = dash.props.replies ? 'posts_with_replies' : 'posts_no_replies';
  try {
    const query = list.map((h) => `actors=${encodeURIComponent(h)}`).join('&');
    const [profRes, ...feedRes] = await Promise.all([
      dash.fetch(`${API}/app.bsky.actor.getProfiles?${query}`, { cache: 300 }),
      ...list.map((h) =>
        dash.fetch(
          `${API}/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(h)}&limit=15&filter=${filter}`,
          { cache: 300 },
        ),
      ),
    ]);
    if (profRes.status === 429) return say('Bluesky asked us to slow down. Trying again later.');
    if (!profRes.ok) return say(`Bluesky answered ${String(profRes.status)} — trying again later.`);
    /** @type {any} */
    const profBody = await profRes.json();
    const profiles = (Array.isArray(profBody?.profiles) ? profBody.profiles : []).filter(
      (p) => p?.handle,
    );

    const today = dayKey(Date.now());
    const oldest = dayKey(Date.now() - KEEP * DAY);
    const kept = {};
    for (const h of list) if (followers[h]) kept[h] = followers[h];
    for (const p of profiles) {
      const days = { ...(kept[p.handle] ?? {}), [today]: Number(p.followersCount) || 0 };
      kept[p.handle] = Object.fromEntries(Object.entries(days).filter(([k]) => k >= oldest));
    }
    followers = kept;
    await dash.storage.set('followers', followers).catch(() => undefined);

    const merged = [];
    const missing = [];
    for (const [i, res] of feedRes.entries()) {
      if (!res.ok) {
        missing.push(list[i]);
        continue;
      }
      /** @type {any} */
      const body = await res.json();
      for (const f of Array.isArray(body?.feed) ? body.feed : [])
        if (f?.post?.uri) merged.push({ post: f.post, reason: f.reason, by: list[i] });
    }
    const seen = new Set();
    posts = merged
      .filter((p) => (seen.has(p.post.uri) ? false : (seen.add(p.post.uri), true)))
      .sort(
        (a, b) =>
          Date.parse(b.reason?.indexedAt ?? b.post.record?.createdAt ?? 0) -
          Date.parse(a.reason?.indexedAt ?? a.post.record?.createdAt ?? 0),
      );
    if (only && !list.includes(only)) only = '';
    lastProfiles = profiles;
    renderAccounts(profiles);
    renderPosts();
    say(missing.length ? `Bluesky has no account called ${missing.join(', ')}.` : '');
    $('note').textContent =
      `Updated ${new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit' }).format(Date.now())}`;
  } catch (err) {
    say(`Could not reach Bluesky (${String(err?.code ?? 'error')}).`);
  }
}

async function start() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('followers');
    if (saved && typeof saved === 'object') followers = saved;
  } catch {
    // start the trend today
  }
  dash.refresh(900, load);
}

$('all').addEventListener('click', () => {
  only = '';
  renderAccounts(lastProfiles);
  renderPosts();
});
dash.onProps(load);
void start();
