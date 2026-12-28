// A Trakt user's diary from their public profile. Every 15 minutes: what is playing and the plays
// of the last 12 weeks (drawn per week). Every 6 hours: lifetime stats and the next episode of
// up to 3 shows they watched last, kept in dash.storage. Your app's Client ID is a placeholder.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const HEADERS = {
  'content-type': 'application/json',
  'trakt-api-version': '2',
  'trakt-api-key': '{{secrets.TRAKT_CLIENT_ID}}',
};
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86400000;
const WEEKS = 12;
const SLOW = 6 * 3600000;
const fmt = new Intl.NumberFormat('en');
const pad = (n) => String(n).padStart(2, '0');
/** @type {{ user: string, at: number, stats: any, next: any[] } | null} */
let slow = null;

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function problem(status) {
  if (status === 401) return 'This Trakt profile is private. Only public profiles can be shown.';
  if (status === 403) return 'Trakt answered 403 — check the Client ID.';
  if (status === 404) return 'Trakt has no user with that name.';
  if (status === 429) return 'Trakt asked us to slow down. Trying again later.';
  return `Trakt answered ${String(status)} — trying again later.`;
}

async function get(url) {
  const res = await dash.fetch(url, { headers: HEADERS });
  if (!res.ok) throw Object.assign(new Error('status'), { status: res.status });
  return res;
}

function describe(item) {
  if (item?.show) {
    const e = item.episode ?? {};
    return {
      title: String(item.show.title ?? 'A show'),
      sub: `S${pad(e.season ?? 0)}E${pad(e.number ?? 0)}${e.title ? ` · ${String(e.title)}` : ''}`,
    };
  }
  const m = item?.movie ?? {};
  return {
    title: String(m.title ?? 'A movie'),
    sub: m.year ? `Movie · ${String(m.year)}` : 'Movie',
  };
}

/** @param {string} iso @param {Intl.DateTimeFormatOptions} [opts] */
function day(iso, opts = { weekday: 'short', day: 'numeric', month: 'short' }) {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Intl.DateTimeFormat('en', opts).format(t) : '';
}

function row(title, sub, side) {
  const li = document.createElement('li');
  const t = document.createElement('span');
  t.dataset.dashPrivate = '';
  t.className = 'title';
  t.textContent = title;
  const w = document.createElement('span');
  w.className = 'small';
  w.textContent = side;
  const s = document.createElement('span');
  s.dataset.dashPrivate = '';
  s.className = 'small sub';
  s.textContent = sub;
  li.append(t, w, s);
  return li;
}

/** Monday 00:00 of this week, local time. */
function weekStart() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

function drawWeeks(plays) {
  const start = weekStart();
  const counts = Array.from({ length: WEEKS }, () => ({ m: 0, e: 0 }));
  for (const p of plays) {
    const t = Date.parse(p?.watched_at);
    if (!Number.isFinite(t)) continue;
    const back = t >= start ? 0 : Math.ceil((start - t) / (7 * DAY));
    if (back >= WEEKS) continue;
    counts[WEEKS - 1 - back][p.type === 'movie' ? 'm' : 'e'] += 1;
  }
  const top = Math.max(1, ...counts.map((c) => c.m + c.e));
  const w = 360 / WEEKS;
  $('bars').replaceChildren(
    ...counts.map((c, i) => {
      const n = c.m + c.e;
      const h = Math.max((n / top) * 94, n ? 2 : 0.5);
      const rect = /** @type {SVGRectElement} */ (document.createElementNS(SVG, 'rect'));
      rect.setAttribute('x', (i * w + w * 0.18).toFixed(1));
      rect.setAttribute('width', (w * 0.64).toFixed(1));
      rect.setAttribute('y', (99 - h).toFixed(1));
      rect.setAttribute('height', h.toFixed(1));
      rect.setAttribute('class', i === WEEKS - 1 ? 'now-bar' : 'bar');
      const tip = document.createElementNS(SVG, 'title');
      const from = new Date(start - (WEEKS - 1 - i) * 7 * DAY);
      tip.textContent = `Week of ${day(from.toISOString(), { day: 'numeric', month: 'short' })}: ${String(c.e)} ${c.e === 1 ? 'episode' : 'episodes'}, ${String(c.m)} ${c.m === 1 ? 'movie' : 'movies'}`;
      rect.append(tip);
      return rect;
    }),
  );
  const total = counts.reduce((s, c) => s + c.m + c.e, 0);
  const capped = plays.length >= 300 ? '+' : '';
  $('weeks-total').textContent = `${fmt.format(total)}${capped} plays`;
  $('chart').setAttribute(
    'aria-label',
    `Plays per week for ${String(WEEKS)} weeks: ${String(total)}${capped} in total, ${String(counts[WEEKS - 1].m + counts[WEEKS - 1].e)} this week`,
  );
}

async function history(base) {
  const since = new Date(weekStart() - (WEEKS - 1) * 7 * DAY).toISOString();
  const plays = [];
  for (let page = 1; page <= 3; page++) {
    const res = await get(
      `${base}/history?start_at=${encodeURIComponent(since)}&limit=100&page=${String(page)}`,
    );
    /** @type {any} */
    const list = await res.json();
    if (Array.isArray(list)) plays.push(...list);
    if (page >= (Number(res.headers['x-pagination-page-count']) || 1)) break;
  }
  return plays;
}

async function refreshSlow(user, base, plays) {
  if (slow && slow.user === user && Date.now() - slow.at < SLOW) return;
  const stats = await (await get(`${base}/stats`)).json();
  const shows = [];
  for (const p of plays) {
    const slug = p?.show?.ids?.slug;
    if (slug && !shows.some((s) => s.slug === slug))
      shows.push({ slug, title: String(p.show.title ?? slug) });
    if (shows.length === 3) break;
  }
  const next = [];
  for (const s of shows) {
    const res = await dash.fetch(
      `https://api.trakt.tv/shows/${encodeURIComponent(s.slug)}/next_episode?extended=full`,
      { headers: HEADERS },
    );
    if (res.status !== 200) continue; // 204: nothing scheduled
    /** @type {any} */
    const e = await res.json().catch(() => null);
    if (e)
      next.push({
        show: s.title,
        season: e.season,
        number: e.number,
        title: e.title,
        aired: e.first_aired,
      });
  }
  slow = { user, at: Date.now(), stats, next };
  await dash.storage.set('slow', slow).catch(() => undefined);
}

function renderSlow() {
  const s = slow?.stats ?? {};
  const num = (v) => (Number.isFinite(Number(v)) ? fmt.format(Number(v)) : '–');
  $('movies').textContent = num(s.movies?.watched);
  $('episodes').textContent = num(s.episodes?.plays);
  $('shows').textContent = num(s.shows?.watched);
  const minutes = (Number(s.movies?.minutes) || 0) + (Number(s.episodes?.minutes) || 0);
  $('hours').textContent = slow ? fmt.format(Math.round(minutes / 60)) : '–';
  const next = (slow?.next ?? []).filter((n) => Date.parse(n.aired) > Date.now() - DAY);
  $('next').replaceChildren(
    ...next.map((n) =>
      row(
        String(n.show),
        `S${pad(n.season ?? 0)}E${pad(n.number ?? 0)}${n.title ? ` · ${String(n.title)}` : ''}`,
        day(n.aired) || 'Date to be announced',
      ),
    ),
  );
  if (next.length === 0) {
    const li = document.createElement('li');
    li.className = 'small';
    li.textContent = 'No new episodes scheduled for their recent shows.';
    $('next').append(li);
  }
}

async function load() {
  const user = String(dash.props.username ?? '').trim();
  if (!/^[\w.-]{1,64}$/u.test(user)) return say('Add a Trakt username in settings.');
  $('user').textContent = `${user} · Trakt diary`;
  const base = `https://api.trakt.tv/users/${encodeURIComponent(user)}`;
  try {
    const [now, plays] = await Promise.all([
      dash.fetch(`${base}/watching`, { headers: HEADERS }),
      history(base),
    ]);
    /** @type {any} */
    const watching = now.status === 200 ? await now.json().catch(() => null) : null;
    $('now').hidden = !watching;
    if (watching) {
      const d = describe(watching);
      $('now-title').textContent = d.title;
      $('now-sub').textContent = d.sub;
    }
    drawWeeks(plays);
    $('recent').replaceChildren(
      ...plays.slice(0, 8).map((p) => {
        const d = describe(p);
        return row(d.title, d.sub, day(p.watched_at, { day: 'numeric', month: 'short' }));
      }),
    );
    if (plays.length === 0) {
      const li = document.createElement('li');
      li.className = 'small';
      li.textContent = 'Nothing watched in the last 12 weeks.';
      $('recent').append(li);
    }
    await refreshSlow(user, base, plays);
    renderSlow();
    say('');
    $('note').textContent =
      `Updated ${new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit' }).format(Date.now())}`;
  } catch (err) {
    say(
      err?.status
        ? problem(err.status)
        : `Could not reach Trakt (${String(err?.code ?? 'error')}).`,
    );
  }
}

async function start() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('slow');
    if (saved && typeof saved.user === 'string' && Number.isFinite(saved.at)) slow = saved;
  } catch {
    // read the stats again
  }
  renderSlow();
  dash.refresh(900, load);
}

dash.onProps(load);
void start();
