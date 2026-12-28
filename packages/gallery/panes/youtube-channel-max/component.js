// A YouTube channel's latest videos with views, its 30-day growth kept day by day in
// dash.storage, and a side-by-side of several channels. Asks the YouTube Data API hourly.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
/** @type {(sel: string) => any[]} */
const queryAll = (sel) => [...document.querySelectorAll(sel)];
const API = 'https://www.googleapis.com/youtube/v3';
const KEY = 'key={{secrets.YOUTUBE_API_KEY}}';
const SVG = 'http://www.w3.org/2000/svg';
const short = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const signed = new Intl.NumberFormat('en', {
  notation: 'compact',
  maximumFractionDigits: 1,
  signDisplay: 'always',
});

let tab = 'videos';
let measure = 'subs';
let channels = []; // [{ id, title, handle, avatar, subs, views, videos, hidden, uploads }]
let history = {}; // channel ID → [[YYYY-MM-DD, subs, views], …] one per day, last 31
const saved = /** @type {any} */ (await dash.storage.get('history').catch(() => undefined));
if (saved && typeof saved === 'object' && !Array.isArray(saved)) history = saved;

class YouTubeError extends Error {}

/** @returns {Promise<any>} */
async function api(path, cache) {
  const res = await dash.fetch(`${API}/${path}&${KEY}`, { cache });
  if (!res.ok) {
    const body = /** @type {any} */ (await res.json().catch(() => ({})));
    if (String(body?.error?.errors?.[0]?.reason ?? '') === 'quotaExceeded')
      throw new YouTubeError('The API key has used its daily quota. Back tomorrow.');
    if (res.status === 400 || res.status === 403)
      throw new YouTubeError(
        `YouTube answered ${res.status} — check the API key and that YouTube Data API v3 is enabled.`,
      );
    throw new YouTubeError(`YouTube answered ${res.status} — trying again later.`);
  }
  return res.json();
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function channel(item) {
  const s = item.snippet ?? {};
  const st = item.statistics ?? {};
  return {
    id: String(item.id),
    title: String(s.title ?? 'Channel'),
    handle: String(s.customUrl ?? ''),
    avatar: String(s.thumbnails?.default?.url ?? ''),
    subs: num(st.subscriberCount),
    views: num(st.viewCount),
    videos: num(st.videoCount),
    hidden: Boolean(st.hiddenSubscriberCount),
    uploads: String(item.contentDetails?.relatedPlaylists?.uploads ?? ''),
  };
}

// IDs go in one call; each handle needs its own (forHandle takes one value).
async function loadChannels(list) {
  const part = 'part=snippet,statistics,contentDetails';
  const ids = list.filter((c) => /^UC[\w-]{22}$/.test(c));
  const found = new Map();
  if (ids.length) {
    const data = await api(`channels?${part}&id=${ids.join(',')}`, 1800);
    for (const item of data?.items ?? []) found.set(String(item.id), channel(item));
  }
  const out = [];
  for (const c of list) {
    if (/^UC[\w-]{22}$/.test(c)) {
      if (found.has(c)) out.push(found.get(c));
      continue;
    }
    const handle = c.startsWith('@') ? c : `@${c}`;
    const data = await api(`channels?${part}&forHandle=${encodeURIComponent(handle)}`, 1800);
    if (Array.isArray(data?.items) && data.items[0]) out.push(channel(data.items[0]));
  }
  return out;
}

async function loadVideos(main) {
  if (!main.uploads) return [];
  const count = Math.min(25, Math.max(3, Math.round(num(dash.props.videos) || 10)));
  const list = await api(
    `playlistItems?part=snippet,contentDetails&playlistId=${encodeURIComponent(main.uploads)}&maxResults=${count}`,
    1800,
  );
  const items = (list?.items ?? []).filter((i) => i?.contentDetails?.videoId);
  if (items.length === 0) return [];
  const stats = await api(
    `videos?part=statistics&id=${items.map((i) => encodeURIComponent(i.contentDetails.videoId)).join(',')}`,
    1800,
  );
  const views = new Map(
    (stats?.items ?? []).map((v) => [String(v.id), num(v.statistics?.viewCount)]),
  );
  return items.map((i) => ({
    title: String(i.snippet?.title ?? 'Video'),
    thumb: String(i.snippet?.thumbnails?.medium?.url ?? i.snippet?.thumbnails?.default?.url ?? ''),
    when: Date.parse(i.contentDetails.videoPublishedAt ?? i.snippet?.publishedAt ?? ''),
    views: views.get(String(i.contentDetails.videoId)),
  }));
}

async function track() {
  const day = today();
  let changed = false;
  for (const c of channels) {
    const rows = Array.isArray(history[c.id]) ? history[c.id] : [];
    const last = rows.at(-1);
    const row = [day, c.subs, c.views];
    if (last?.[0] === day) {
      if (last[1] === c.subs && last[2] === c.views) continue;
      rows[rows.length - 1] = row;
    } else rows.push(row);
    history[c.id] = rows.slice(-31);
    changed = true;
  }
  const keep = new Set(channels.map((c) => c.id));
  history = Object.fromEntries(Object.entries(history).filter(([id]) => keep.has(id)));
  if (changed)
    await dash.storage
      .set('history', history)
      .catch((err) => dash.log('not saved:', err.code ?? err));
}

function change(id, field) {
  const rows = history[id] ?? [];
  if (rows.length < 2) return null;
  const i = field === 'subs' ? 1 : 2;
  return num(rows.at(-1)[i]) - num(rows[0][i]);
}

function ago(time) {
  const days = Math.floor((Date.now() - time) / 86_400_000);
  if (!Number.isFinite(days)) return '';
  if (days < 1) return 'today';
  if (days < 30) return `${days} d ago`;
  return days < 365 ? `${Math.floor(days / 30)} mo ago` : `${Math.floor(days / 365)} y ago`;
}

function cell(tag, cls, text, hide = cls === 'num') {
  const el = document.createElement(tag);
  el.className = cls;
  if (hide) el.dataset.dashPrivate = '';
  el.textContent = text;
  return el;
}

function image(cls, src) {
  const img = document.createElement('img');
  img.className = cls;
  img.alt = '';
  if (src.startsWith('https://')) img.src = src;
  return img;
}

function renderVideos(videos) {
  $('videos').replaceChildren(
    ...videos.map((v) => {
      const li = document.createElement('li');
      li.append(
        image('thumb', v.thumb),
        cell('span', 'name', v.title),
        cell('span', 'num', v.views === undefined ? '—' : `${short.format(v.views)} views`),
        cell('span', 'sub', ago(v.when)),
      );
      return li;
    }),
  );
  if (videos.length === 0) $('videos').append(cell('li', 'sub', 'No public videos.'));
}

function renderGrowth() {
  const main = channels[0];
  for (const b of queryAll('[data-measure]'))
    b.setAttribute('aria-pressed', String(b.dataset.measure === measure));
  const rows = (main && history[main.id]) || [];
  const i = measure === 'subs' ? 1 : 2;
  const values = rows.map((r) => num(r[i]));
  const W = 320;
  const H = 130;
  const svg = $('chart');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const nodes = [];
  if (values.length >= 2) {
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    const span = hi - lo || 1;
    const x = (k) => 4 + (k / (values.length - 1)) * (W - 8);
    const y = (v) => H - 16 - ((v - lo) / span) * (H - 34);
    const points = values.map((v, k) => `${x(k).toFixed(1)},${y(v).toFixed(1)}`);
    const area = document.createElementNS(SVG, 'path');
    area.setAttribute('class', 'area');
    area.setAttribute(
      'd',
      `M${x(0)},${H - 16} L${points.join(' L')} L${x(values.length - 1)},${H - 16} Z`,
    );
    const line = document.createElementNS(SVG, 'polyline');
    line.setAttribute('class', 'line');
    line.setAttribute('points', points.join(' '));
    const dot = document.createElementNS(SVG, 'circle');
    dot.setAttribute('class', 'last');
    dot.setAttribute('cx', String(x(values.length - 1)));
    dot.setAttribute('cy', String(y(values.at(-1))));
    dot.setAttribute('r', '4');
    const first = document.createElementNS(SVG, 'text');
    first.setAttribute('x', '4');
    first.setAttribute('y', String(H - 2));
    first.textContent = String(rows[0][0]);
    const last = document.createElementNS(SVG, 'text');
    last.setAttribute('x', String(W - 4));
    last.setAttribute('y', String(H - 2));
    last.setAttribute('text-anchor', 'end');
    last.textContent = String(rows.at(-1)[0]);
    const top = document.createElementNS(SVG, 'text');
    top.setAttribute('x', '4');
    top.setAttribute('y', '10');
    top.textContent = short.format(hi);
    nodes.push(area, line, dot, first, last, top);
  }
  svg.replaceChildren(...nodes);
  const label = measure === 'subs' ? 'subscribers' : 'views';
  const delta = main ? change(main.id, measure) : null;
  svg.setAttribute(
    'aria-label',
    `${label} of ${main?.title ?? 'the channel'} over ${values.length} days`,
  );
  $('change').textContent =
    delta === null
      ? `Growth fills in one day at a time. Tracking since ${rows[0]?.[0] ?? today()}.`
      : `${signed.format(delta)} ${label} in ${rows.length} days`;
}

function renderCompare() {
  const most = Math.max(1, ...channels.map((c) => c.subs));
  $('compare').replaceChildren(
    ...channels.map((c) => {
      const li = document.createElement('li');
      const delta = change(c.id, 'subs');
      const meter = document.createElement('div');
      meter.className = 'meter';
      const fill = document.createElement('i');
      fill.style.width = `${Math.round((c.subs / most) * 100)}%`;
      meter.append(fill);
      li.append(
        image('face', c.avatar),
        cell('span', 'name', c.title),
        cell('span', 'num', c.hidden ? 'Hidden' : `${short.format(c.subs)} subs`),
        cell(
          'span',
          'sub',
          `${short.format(c.views)} views · ${short.format(c.videos)} videos${delta === null ? '' : ` · ${signed.format(delta)} subs`}`,
          true,
        ),
        meter,
      );
      return li;
    }),
  );
}

function show() {
  for (const b of queryAll('[data-tab]'))
    b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  for (const v of queryAll('.view')) v.hidden = v.id !== tab;
}

function header() {
  const main = channels[0];
  $('title').textContent = main.title;
  $('summary').textContent =
    `${main.hidden ? 'Hidden' : short.format(main.subs)} subscribers · ${short.format(main.views)} views · ${short.format(main.videos)} videos`;
  $('avatar').hidden = !main.avatar.startsWith('https://');
  if (!$('avatar').hidden) $('avatar').src = main.avatar;
}

async function load() {
  const list = (Array.isArray(dash.props.channels) ? dash.props.channels : [])
    .map((c) => String(c).trim())
    .filter(Boolean)
    .slice(0, 10);
  if (list.length === 0) return say('Add at least one channel handle or ID in settings.');
  try {
    channels = await loadChannels(list);
    if (channels.length === 0) return say('YouTube found none of these channels.');
    header();
    await track();
    renderVideos(await loadVideos(channels[0]));
    renderGrowth();
    renderCompare();
    say(channels.length < list.length ? 'Some channels were not found.' : '');
  } catch (err) {
    if (err instanceof YouTubeError) return say(err.message);
    if (err?.code === 'PROXY_SECRET_NOT_BOUND') return say('Add your YouTube API key in settings.');
    say(`Could not reach YouTube (${err?.code ?? 'error'}).`);
  }
}

for (const b of queryAll('[data-tab]'))
  b.addEventListener('click', () => {
    tab = b.dataset.tab;
    show();
  });
for (const b of queryAll('[data-measure]'))
  b.addEventListener('click', () => {
    measure = b.dataset.measure;
    renderGrowth();
  });

show();
dash.refresh(3600, load);
dash.onProps(load);
