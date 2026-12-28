// A ListenBrainz listening report, with your user token as a placeholder. Every 10 minutes:
// what is playing and the latest listens. Every 3 hours (ListenBrainz works its stats out daily):
// top artists, top albums and listens over time for the chosen range, kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const API = 'https://api.listenbrainz.org/1';
const HEADERS = { authorization: 'Token {{secrets.LISTENBRAINZ_TOKEN}}' };
const SVG = 'http://www.w3.org/2000/svg';
const SLOW = 3 * 3600000;
const RANGES = {
  'This week': 'this_week',
  'This month': 'this_month',
  'This year': 'this_year',
  'Last week': 'week',
  'Last month': 'month',
  'Last quarter': 'quarter',
  'Last year': 'year',
  'All time': 'all_time',
};
const fmt = new Intl.NumberFormat('en');
const plays = (n) => `${fmt.format(n)} ${n === 1 ? 'listen' : 'listens'}`;
let owner = '';
/** @type {any} */
let stats = null;

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function problem(status) {
  if (status === 401) return 'ListenBrainz answered 401 — check the token.';
  if (status === 404) return 'ListenBrainz has no user with that name.';
  if (status === 429) return 'ListenBrainz asked us to slow down. Trying again later.';
  return `ListenBrainz answered ${String(status)} — trying again later.`;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function cover(m) {
  const mbid = String(m?.caa_release_mbid ?? '');
  const id = String(m?.caa_id ?? '');
  return /^[0-9a-f-]{36}$/u.test(mbid) && /^\d+$/u.test(id)
    ? `https://coverartarchive.org/release/${mbid}/${id}-250.jpg`
    : '';
}

function ago(unix) {
  const min = Math.round((Date.now() / 1000 - unix) / 60);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min`;
  if (min < 1440) return `${String(Math.round(min / 60))} h`;
  return `${String(Math.round(min / 1440))} d`;
}

/** GET that resolves to the JSON body, null for 204 (no stats yet), or throws with the status. */
async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS });
  if (res.status === 204) return null;
  if (!res.ok) throw Object.assign(new Error('status'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

async function user() {
  const wanted = String(dash.props.username ?? '').trim();
  if (wanted) return wanted;
  if (owner) return owner;
  const body = await get('/validate-token');
  if (!body?.valid || !body.user_name) throw Object.assign(new Error('token'), { status: 401 });
  owner = String(body.user_name);
  return owner;
}

async function refreshStats(name) {
  const label = String(dash.props.range ?? 'This month');
  const range = RANGES[label] ?? 'this_month';
  if (stats && stats.user === name && stats.range === range && Date.now() - stats.at < SLOW) return;
  const base = `/stats/user/${encodeURIComponent(name)}`;
  const [artists, releases, activity] = await Promise.all([
    get(`${base}/artists?range=${range}&count=8`),
    get(`${base}/releases?range=${range}&count=6`),
    get(`${base}/listening-activity?range=${range}`),
  ]);
  stats = {
    user: name,
    range,
    label,
    at: Date.now(),
    artists: (artists?.payload?.artists ?? []).map((a) => ({
      n: String(a?.artist_name ?? ''),
      c: Number(a?.listen_count) || 0,
    })),
    artistTotal: Number(artists?.payload?.total_artist_count) || 0,
    releases: (releases?.payload?.releases ?? []).map((r) => ({
      n: String(r?.release_name ?? ''),
      a: String(r?.artist_name ?? ''),
      c: Number(r?.listen_count) || 0,
      img: cover(r),
    })),
    activity: (activity?.payload?.listening_activity ?? []).map((x) => ({
      t: String(x?.time_range ?? ''),
      c: Number(x?.listen_count) || 0,
    })),
  };
  await dash.storage.set('stats', stats).catch(() => undefined);
}

function renderStats() {
  if (!stats) return;
  const top = Math.max(1, ...stats.artists.map((a) => a.c));
  $('artists-total').textContent = stats.artistTotal
    ? `${fmt.format(stats.artistTotal)} artists · ${stats.label.toLowerCase()}`
    : stats.label;
  $('artists').replaceChildren(
    ...stats.artists.map((a, i) => {
      const li = el('li');
      const bar = el('span', 'bar');
      const fill = el('span', i === 0 ? 'top' : '');
      fill.style.width = `${String(Math.max(2, Math.round((a.c / top) * 100)))}%`;
      bar.append(fill);
      li.append(el('span', 'name', a.n), el('span', 'num', fmt.format(a.c)), bar);
      return li;
    }),
  );
  if (stats.artists.length === 0)
    $('artists').append(
      el('li', 'small', 'No stats for this range yet. ListenBrainz works them out once a day.'),
    );

  $('releases').replaceChildren(
    ...stats.releases.map((r) => {
      const li = el('li');
      li.title = `${r.n} — ${r.a} · ${plays(r.c)}`;
      const img = /** @type {HTMLImageElement} */ (el('img'));
      img.alt = `${r.n} by ${r.a}`;
      if (r.img) img.src = r.img;
      li.append(img, el('span', 'cap', r.n), el('span', 'small', `${plays(r.c)}`));
      return li;
    }),
  );

  const act = stats.activity;
  const peak = Math.max(1, ...act.map((x) => x.c));
  const w = act.length ? 300 / act.length : 300;
  $('act-bars').replaceChildren(
    ...act.map((x, i) => {
      const h = x.c ? Math.max((x.c / peak) * 84, 1.5) : 0;
      const rect = /** @type {SVGRectElement} */ (document.createElementNS(SVG, 'rect'));
      rect.setAttribute('x', (i * w + w * 0.12).toFixed(1));
      rect.setAttribute('width', (w * 0.76).toFixed(1));
      rect.setAttribute('y', (89 - h).toFixed(1));
      rect.setAttribute('height', h.toFixed(1));
      rect.setAttribute('class', x.c === peak ? 'peak' : 'bar');
      const tip = document.createElementNS(SVG, 'title');
      tip.textContent = `${x.t}: ${plays(x.c)}`;
      rect.append(tip);
      return rect;
    }),
  );
  const sum = act.reduce((s, x) => s + x.c, 0);
  const best = act.find((x) => x.c === peak);
  $('activity-total').textContent = `${plays(sum)}`;
  $('act-from').textContent = act[0]?.t ?? '';
  $('act-to').textContent = act.length > 1 ? act[act.length - 1].t : '';
  $('activity').setAttribute(
    'aria-label',
    act.length
      ? `Listens over time: ${String(sum)} in ${String(act.length)} periods, most in ${best?.t ?? ''} (${String(peak)})`
      : 'No listening activity yet',
  );
}

async function load() {
  try {
    const name = await user();
    if (!/^[\w.@+-]{1,64}$/u.test(name)) return say('That ListenBrainz user name looks wrong.');
    $('user').textContent = `${name} · Listening report`;
    const base = `/user/${encodeURIComponent(name)}`;
    const [listens, now] = await Promise.all([
      get(`${base}/listens?count=8`),
      get(`${base}/playing-now`).catch(() => null),
    ]);
    const current = now?.payload?.listens?.[0]?.track_metadata;
    $('now').hidden = !current;
    if (current) {
      $('now-track').textContent = String(current.track_name ?? 'Unknown track');
      $('now-artist').textContent = String(current.artist_name ?? '');
    }
    const list = Array.isArray(listens?.payload?.listens) ? listens.payload.listens : [];
    $('recent').replaceChildren(
      ...list.map((l) => {
        const m = l?.track_metadata ?? {};
        const li = el('li');
        li.append(
          el('span', 'title', String(m.track_name ?? 'Unknown track')),
          el('span', 'small', ago(Number(l?.listened_at))),
          el('span', 'small sub', String(m.artist_name ?? '')),
        );
        return li;
      }),
    );
    if (list.length === 0) $('recent').append(el('li', 'small', 'No listens yet.'));
    await refreshStats(name);
    renderStats();
    say('');
    $('note').textContent =
      `Updated ${new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit' }).format(Date.now())}`;
  } catch (err) {
    say(
      err?.status
        ? problem(err.status)
        : `Could not reach ListenBrainz (${String(err?.code ?? 'error')}).`,
    );
  }
}

async function start() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('stats');
    if (saved && Array.isArray(saved.artists) && Array.isArray(saved.activity)) stats = saved;
  } catch {
    // ask again
  }
  renderStats();
  dash.refresh(600, load);
}

dash.onProps(load);
void start();
