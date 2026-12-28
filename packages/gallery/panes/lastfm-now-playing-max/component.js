// A Last.fm user's top artists and tracks for 7 days or a month, scrobbles per day as a bar
// chart, and the track playing now. Finished days are counted once and kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
/** @type {(sel: string) => any[]} */
const queryAll = (sel) => [...document.querySelectorAll(sel)];
const API = 'https://ws.audioscrobbler.com/2.0/?format=json&api_key={{secrets.LASTFM_API_KEY}}';
const NO_COVER = '2a96cbd8b46e442fc41c2b86b821562f';
const SVG = 'http://www.w3.org/2000/svg';
const HOUR = 3_600_000;

let user = '';
let period = '7day';
let list = 'artists';
let tops = { key: '', at: 0, artists: [], tracks: [] };
let counts = { user: '', days: {} }; // local date "YYYY-MM-DD" → scrobbles, finished days only
let today = 0;

const text = (v) =>
  typeof v === 'string' ? v : typeof v?.['#text'] === 'string' ? v['#text'] : '';
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const fmt = new Intl.NumberFormat('en');

function dayStart(back) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - back);
  return d;
}
const dayKey = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

class LastfmError extends Error {}

/** @returns {Promise<any>} */
async function call(params, cache = 0) {
  const res = await dash.fetch(`${API}&${new URLSearchParams(params)}`, cache ? { cache } : {});
  const data = /** @type {any} */ (await res.json().catch(() => ({})));
  if (!res.ok || data?.error) {
    const code = Number(data?.error);
    if (code === 10 || code === 26 || res.status === 403)
      throw new LastfmError('Last.fm refused the API key — check it in settings.');
    if (code === 6) throw new LastfmError(`Last.fm has no user called "${user}".`);
    if (code === 17) throw new LastfmError(`${user} keeps their listening private.`);
    if (code === 29) throw new LastfmError('Last.fm is busy (rate limit). Trying again soon.');
    throw new LastfmError(`Last.fm answered ${res.status} — trying again soon.`);
  }
  return data;
}

function say(message) {
  $('msg').textContent = message;
  $('msg').hidden = message === '';
}

function sayError(err) {
  if (err instanceof LastfmError) return say(err.message);
  if (err?.code === 'PROXY_SECRET_NOT_BOUND') return say('Add your Last.fm API key in settings.');
  if (err?.code === 'RATE_LIMITED') return say('Too many calls right now. Trying again soon.');
  say(`Could not reach Last.fm (${err?.code ?? 'error'}).`);
}

async function loadNow() {
  const data = await call({ method: 'user.getrecenttracks', user, limit: '1' });
  const track = [data?.recenttracks?.track ?? []].flat()[0];
  if (!track) {
    $('status').textContent = 'Nothing scrobbled yet';
    $('now').textContent = '';
    $('cover').hidden = true;
    return;
  }
  const playing = track['@attr']?.nowplaying === 'true';
  $('status').textContent = playing ? 'Now playing' : 'Last played';
  $('now').textContent = `${text(track.name)} — ${text(track.artist)}`;
  const images = Array.isArray(track.image) ? track.image : [];
  const url = text(images[1] ?? images.at(-1));
  $('cover').hidden = !url.startsWith('https://') || url.includes(NO_COVER);
  if (!$('cover').hidden) $('cover').src = url;
}

async function loadTops() {
  const key = `${user}|${period}`;
  if (tops.key === key && Date.now() - tops.at < HOUR) return;
  const base = { user, period, limit: '10' };
  const artists = await call({ method: 'user.gettopartists', ...base }, 3600);
  const tracks = await call({ method: 'user.gettoptracks', ...base }, 3600);
  tops = {
    key,
    at: Date.now(),
    artists: [artists?.topartists?.artist ?? []].flat().map((a) => ({
      name: text(a.name),
      by: '',
      plays: num(a.playcount),
    })),
    tracks: [tracks?.toptracks?.track ?? []].flat().map((t) => ({
      name: text(t.name),
      by: text(t.artist?.name ?? t.artist),
      plays: num(t.playcount),
    })),
  };
}

const total = (from, to) =>
  call({
    method: 'user.getrecenttracks',
    user,
    limit: '1',
    from: String(Math.floor(from / 1000)),
    to: String(Math.floor(to / 1000)),
  }).then((d) => num(d?.recenttracks?.['@attr']?.total));

// One call per day, one at a time; a finished day never changes, so it is kept.
async function loadDays() {
  const days = period === '7day' ? 7 : 30;
  if (counts.user !== user) counts = { user, days: {} };
  let changed = false;
  for (let back = days - 1; back >= 1; back--) {
    const key = dayKey(dayStart(back));
    if (counts.days[key] !== undefined) continue;
    counts.days[key] = await total(dayStart(back).getTime(), dayStart(back - 1).getTime());
    changed = true;
  }
  today = await total(dayStart(0).getTime(), Date.now());
  if (changed) {
    const keep = new Set(Array.from({ length: 31 }, (_, i) => dayKey(dayStart(i))));
    counts.days = Object.fromEntries(Object.entries(counts.days).filter(([key]) => keep.has(key)));
    await dash.storage
      .set('counts', counts)
      .catch((err) => dash.log('not saved:', err.code ?? err));
  }
}

function renderTops() {
  for (const b of queryAll('[data-list]'))
    b.setAttribute('aria-pressed', String(b.dataset.list === list));
  const rows = tops[list];
  const max = Math.max(1, ...rows.map((r) => r.plays));
  $('top').replaceChildren(
    ...rows.map((r, i) => {
      const li = document.createElement('li');
      const bar = document.createElement('i');
      bar.className = 'bar';
      bar.style.width = `${Math.round((r.plays / max) * 100)}%`;
      const rank = document.createElement('span');
      rank.className = 'rank';
      rank.textContent = String(i + 1);
      const name = document.createElement('span');
      name.textContent = r.name;
      if (r.by) {
        const by = document.createElement('span');
        by.className = 'by';
        by.textContent = ` · ${r.by}`;
        name.append(by);
      }
      const plays = document.createElement('span');
      plays.className = 'plays';
      plays.textContent = fmt.format(r.plays);
      li.setAttribute(
        'aria-label',
        `${i + 1}. ${r.name}${r.by ? ` by ${r.by}` : ''}, ${r.plays} plays`,
      );
      li.append(bar, rank, name, plays);
      return li;
    }),
  );
  if (rows.length === 0) {
    const li = document.createElement('li');
    li.textContent = 'Nothing played in this period.';
    $('top').append(li);
  }
}

function renderDays() {
  const days = period === '7day' ? 7 : 30;
  const points = Array.from({ length: days }, (_, i) => {
    const back = days - 1 - i;
    const d = dayStart(back);
    return { d, n: back === 0 ? today : num(counts.days[dayKey(d)]) };
  });
  const W = 300;
  const H = 120;
  const max = Math.max(1, ...points.map((p) => p.n));
  const step = W / days;
  const svg = $('chart');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  const nodes = [];
  points.forEach((p, i) => {
    const h = Math.max(1, (p.n / max) * (H - 26));
    const rect = document.createElementNS(SVG, 'rect');
    rect.setAttribute('x', String(i * step + step * 0.15));
    rect.setAttribute('y', String(H - 14 - h));
    rect.setAttribute('width', String(step * 0.7));
    rect.setAttribute('height', String(h));
    rect.setAttribute('class', i === days - 1 ? 'today' : 'col');
    const title = document.createElementNS(SVG, 'title');
    title.textContent = `${p.d.toLocaleDateString('en', { weekday: 'short', day: 'numeric', month: 'short' })}: ${p.n} scrobbles`;
    rect.append(title);
    nodes.push(rect);
    if (days === 7 || i % 7 === (days - 1) % 7) {
      const label = document.createElementNS(SVG, 'text');
      label.setAttribute('x', String(i * step + step / 2));
      label.setAttribute('y', String(H - 3));
      label.setAttribute('text-anchor', 'middle');
      label.textContent =
        days === 7
          ? p.d.toLocaleDateString('en', { weekday: 'short' })
          : p.d.toLocaleDateString('en', { day: 'numeric', month: 'short' });
      nodes.push(label);
    }
  });
  const top = document.createElementNS(SVG, 'text');
  top.setAttribute('x', '0');
  top.setAttribute('y', '9');
  top.textContent = `max ${fmt.format(max)}`;
  nodes.push(top);
  svg.replaceChildren(...nodes);
  const sum = points.reduce((s, p) => s + p.n, 0);
  svg.setAttribute('aria-label', `Scrobbles per day for the last ${days} days, ${sum} in all`);
  $('dayhead').textContent = `Scrobbles per day · last ${days} days`;
  $('total').textContent =
    `${fmt.format(sum)} scrobbles, ${fmt.format(Math.round(sum / days))} a day on average`;
}

function render() {
  for (const b of queryAll('[data-period]'))
    b.setAttribute('aria-pressed', String(b.dataset.period === period));
  renderTops();
  renderDays();
}

let running = false;
let again = false;
async function load() {
  if (running) {
    again = true;
    return;
  }
  running = true;
  $('user').textContent = user;
  try {
    if (user === '') {
      say('Add a Last.fm username in settings.');
      return;
    }
    await loadNow();
    await loadTops();
    render();
    await loadDays();
    render();
    say('');
  } catch (err) {
    sayError(err);
    render();
  } finally {
    running = false;
    if (again) {
      again = false;
      void load();
    }
  }
}

function applyProps(props) {
  user = String(props.user ?? '').trim();
  period = props.period === '1 month' ? '1month' : '7day';
}

for (const b of queryAll('[data-period]'))
  b.addEventListener('click', () => {
    period = b.dataset.period;
    render();
    void load();
  });
for (const b of queryAll('[data-list]'))
  b.addEventListener('click', () => {
    list = b.dataset.list;
    renderTops();
  });

applyProps(dash.props);
const saved = /** @type {any} */ (await dash.storage.get('counts').catch(() => undefined));
if (saved && typeof saved === 'object' && saved.days && typeof saved.days === 'object')
  counts = saved;
render();
dash.refresh(900, load);
dash.onProps((props) => {
  applyProps(props);
  void load();
});
