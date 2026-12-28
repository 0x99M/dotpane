// An account's Hugging Face models, datasets and Spaces every 15 minutes (three calls). Each day's
// downloads and likes are kept in storage for 30 days to draw trends; Spaces show runtime status.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const list = document.getElementById('list');
const note = document.getElementById('note');
const tabButtons = [...document.querySelectorAll('.tabs button')].map(
  (b) => /** @type {HTMLButtonElement} */ (b),
);
const AUTHOR = /^[\w.-]+$/u;
const HUB = 'https://huggingface.co';
const HEADERS = { authorization: 'Bearer {{secrets.HF_TOKEN}}' };
const DAY = 86400000;
const KEEP_DAYS = 30;
const SVG = 'http://www.w3.org/2000/svg';
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const KINDS = {
  models: {
    path: 'models',
    sort: 'downloads',
    fields: ['downloads', 'likes', 'pipeline_tag', 'lastModified', 'private'],
    metric: 'downloads',
  },
  datasets: {
    path: 'datasets',
    sort: 'downloads',
    fields: ['downloads', 'likes', 'lastModified', 'private'],
    metric: 'downloads',
  },
  spaces: {
    path: 'spaces',
    sort: 'likes',
    fields: ['likes', 'runtime', 'sdk', 'lastModified', 'private'],
    metric: 'likes',
  },
};
const STAGES = {
  RUNNING: ['Running', 'running'],
  RUNNING_BUILDING: ['Running, rebuilding', 'running'],
  SLEEPING: ['Sleeping', ''],
  PAUSED: ['Paused', ''],
  STOPPED: ['Stopped', ''],
  BUILDING: ['Building', 'busy'],
  APP_STARTING: ['Starting', 'busy'],
  RUNTIME_ERROR: ['Runtime error', 'broken'],
  BUILD_ERROR: ['Build error', 'broken'],
  CONFIG_ERROR: ['Config error', 'broken'],
  NO_APP_FILE: ['No app file', 'broken'],
};

let kind = 'models';
let author = '';
let me = '';
/** Items per kind. @type {Record<string, any[]>} */
const items = { models: [], datasets: [], spaces: [] };
/** History per kind: id → [dayIso, downloads, likes][]. @type {Record<string, Record<string, [string, number, number][]>>} */
const history = { models: {}, datasets: {}, spaces: {} };
let loaded = false;

function dayIso(time) {
  return new Date(Math.floor(time / DAY) * DAY).toISOString();
}

function today() {
  return dayIso(Date.now());
}

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min ago`;
  if (min < 1440) return `${String(Math.round(min / 60))} h ago`;
  const days = Math.round(min / 1440);
  return days < 60 ? `${String(days)} d ago` : `${String(Math.round(days / 30))} mo ago`;
}

function problem(status) {
  if (status === 401) return 'Hugging Face answered 401 — check the token';
  if (status === 404) return 'Hugging Face answered 404 — check the account name';
  if (status === 429) return 'Hugging Face answered 429 — too many calls, trying again later';
  return `Hugging Face answered ${String(status)}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a Hugging Face token in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'Hugging Face took too long to answer';
    default:
      return err?.code
        ? `Could not reach Hugging Face (${String(err.code)})`
        : 'Could not read Hugging Face’s answer';
  }
}

function value(entry, metric) {
  return metric === 'likes' ? entry[2] : entry[1];
}

/** The change on the entry closest to 7 days ago, as a fraction, or NaN. */
function weekChange(entries, metric) {
  if (entries.length < 2) return NaN;
  const now = entries[entries.length - 1];
  const target = Date.parse(now[0]) - 7 * DAY;
  const old = [...entries].reverse().find((e) => Date.parse(e[0]) <= target);
  const base = old ? value(old, metric) : NaN;
  return base > 0 ? (value(now, metric) - base) / base : NaN;
}

function changeText(change) {
  if (!Number.isFinite(change)) return ['', ''];
  const pct = Math.round(change * 1000) / 10;
  if (pct === 0) return ['±0%', ''];
  return [`${pct > 0 ? '+' : '−'}${String(Math.abs(pct))}%`, pct > 0 ? 'up' : 'down'];
}

function sparkline(entries, metric) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'spark');
  svg.setAttribute('viewBox', '0 0 64 18');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  if (entries.length >= 2) {
    const vals = entries.map((e) => value(e, metric));
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const line = document.createElementNS(SVG, 'polyline');
    line.setAttribute(
      'points',
      vals
        .map(
          (v, i) =>
            `${((i / (vals.length - 1)) * 64).toFixed(1)},${(16 - ((v - lo) / Math.max(hi - lo, 1)) * 14).toFixed(1)}`,
        )
        .join(' '),
    );
    svg.append(line);
  }
  return svg;
}

function totals(metric) {
  /** @type {Map<string, number>} */
  const byDay = new Map();
  for (const entries of Object.values(history[kind]))
    for (const e of entries) byDay.set(e[0], (byDay.get(e[0]) ?? 0) + value(e, metric));
  return [...byDay].sort((a, b) => Date.parse(a[0]) - Date.parse(b[0]));
}

function renderTrend() {
  const { metric } = KINDS[kind];
  const now = items[kind].reduce((s, x) => s + (Number(x[metric]) || 0), 0);
  document.getElementById('total').textContent = loaded ? compact.format(now) : '–';
  document.getElementById('total-label').textContent =
    metric === 'likes'
      ? `likes on ${String(items[kind].length)} Spaces`
      : `downloads, last 30 days`;
  const series = totals(metric);
  const line = document.getElementById('line');
  const area = document.getElementById('area');
  const chart = document.getElementById('chart');
  const delta = document.getElementById('delta');
  const [text, cls] = changeText(
    weekChange(
      series.map(([d, v]) => /** @type {[string, number, number]} */ ([d, v, v])),
      'downloads',
    ),
  );
  delta.textContent = text ? `${text} on a week ago` : '';
  delta.className = `delta${cls ? ` ${cls}` : ''}`;
  if (series.length < 2) {
    line.setAttribute('points', '');
    area.setAttribute('d', '');
    chart.setAttribute('aria-label', 'Not enough history yet');
    document.getElementById('since').textContent = loaded
      ? 'The trend fills in as the pane keeps a number each day.'
      : '';
    return;
  }
  const vals = series.map(([, v]) => v);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const pts = vals.map(
    (v, i) =>
      `${((i / (vals.length - 1)) * 300).toFixed(1)},${(48 - ((v - lo) / Math.max(hi - lo, 1)) * 44).toFixed(1)}`,
  );
  line.setAttribute('points', pts.join(' '));
  area.setAttribute('d', `M0,50 L${pts.join(' L')} L300,50 Z`);
  const first = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(
    new Date(Date.parse(series[0][0])),
  );
  document.getElementById('since').textContent =
    `Daily since ${first} · ${String(series.length)} days kept`;
  chart.setAttribute(
    'aria-label',
    `${metric === 'likes' ? 'Likes' : 'Downloads'} over ${String(series.length)} days, from ${compact.format(vals[0])} to ${compact.format(vals[vals.length - 1])}`,
  );
}

function row(x) {
  const { metric } = KINDS[kind];
  const id = String(x.id ?? '');
  const entries = history[kind][id] ?? [];
  const li = document.createElement('li');
  const name = document.createElement('span');
  name.className = 'name';
  const a = document.createElement('a');
  const prefix = kind === 'models' ? '' : `${kind}/`;
  a.href = `${HUB}/${prefix}${id}`;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = id.startsWith(`${author}/`) ? id.slice(author.length + 1) : id;
  name.append(a);
  name.title = id;
  const num = document.createElement('span');
  num.className = 'num';
  num.dataset.dashPrivate = '';
  num.textContent = compact.format(Number(x[metric]) || 0);
  num.title = metric === 'likes' ? 'likes' : 'downloads, last 30 days';
  const [text, cls] = changeText(weekChange(entries, metric));
  const chg = document.createElement('span');
  chg.className = `chg${cls ? ` ${cls}` : ''}`;
  chg.textContent = text || '–';
  chg.title = 'change on a week ago';
  chg.dataset.dashPrivate = '';
  const meta = document.createElement('span');
  meta.className = 'meta';
  if (x.private === true) {
    const p = document.createElement('span');
    p.className = 'private';
    p.textContent = 'Private';
    meta.append(p);
  }
  if (kind === 'spaces') {
    const stage = String(x.runtime?.stage ?? '');
    const [words, look] = STAGES[stage] ?? [
      stage ? stage.toLowerCase().replace(/_/gu, ' ') : 'No status',
      '',
    ];
    const chip = document.createElement('span');
    chip.className = `stage${look ? ` ${look}` : ''}`;
    chip.textContent = words;
    meta.append(chip);
  }
  const bits = [
    kind === 'spaces' ? '' : `${compact.format(Number(x.likes) || 0)} likes`,
    kind === 'models' ? String(x.pipeline_tag ?? '').replace(/-/gu, ' ') : '',
    kind === 'spaces' ? String(x.runtime?.hardware?.current ?? x.sdk ?? '') : '',
    x.lastModified ? `updated ${ago(Date.parse(x.lastModified))}` : '',
  ].filter(Boolean);
  const rest = document.createElement('span');
  rest.textContent = bits.join(' · ');
  meta.append(rest);
  li.append(name, sparkline(entries, metric), num, chg, meta);
  return li;
}

function render() {
  for (const b of tabButtons) {
    const k = b.dataset.kind ?? 'models';
    b.setAttribute('aria-selected', String(k === kind));
    const label = k[0].toUpperCase() + k.slice(1);
    b.textContent = loaded ? `${label} · ${String(items[k].length)}` : label;
  }
  list.setAttribute('aria-labelledby', `tab-${kind}`);
  renderTrend();
  if (loaded && items[kind].length === 0) {
    const li = document.createElement('li');
    li.className = 'meta';
    li.textContent = `No ${kind} on this account yet.`;
    list.replaceChildren(li);
    return;
  }
  list.replaceChildren(...items[kind].map(row));
}

async function remember(k) {
  /** @type {any} */
  const saved = await dash.storage.get(`hist-${k}`).catch(() => undefined);
  const old = saved && saved.author === author && saved.items ? saved.items : {};
  const day = today();
  /** @type {Record<string, [string, number, number][]>} */
  const next = {};
  for (const x of items[k].slice(0, 30)) {
    const id = String(x.id);
    const entries = (Array.isArray(old[id]) ? old[id] : [])
      .filter((e) => Array.isArray(e) && Date.parse(e[0]) > Date.now() - KEEP_DAYS * DAY)
      .map(
        (e) =>
          /** @type {[string, number, number]} */ ([
            dayIso(Date.parse(e[0])),
            Number(e[1]) || 0,
            Number(e[2]) || 0,
          ]),
      )
      .filter((e) => e[0] !== day);
    entries.push([day, Number(x.downloads) || 0, Number(x.likes) || 0]);
    next[id] = entries.slice(-KEEP_DAYS);
  }
  history[k] = next;
  await dash.storage.set(`hist-${k}`, { author, items: next }).catch(() => undefined);
}

async function fetchKind(k) {
  const { path, sort, fields } = KINDS[k];
  const q = [
    `author=${encodeURIComponent(author)}`,
    `sort=${sort}`,
    'direction=-1',
    'limit=30',
    ...fields.map((f) => `expand%5B%5D=${f}`),
  ].join('&');
  const res = await dash.fetch(`${HUB}/api/${path}?${q}`, { headers: HEADERS });
  if (!res.ok) throw new Error(problem(res.status));
  /** @type {any} */
  const body = await res.json();
  items[k] = Array.isArray(body) ? body.filter((x) => x && x.id) : [];
}

async function load() {
  try {
    const set = String(dash.props.author ?? '').trim();
    if (!set && !me) {
      const res = await dash.fetch(`${HUB}/api/whoami-v2`, { headers: HEADERS, cache: 3600 });
      if (!res.ok) throw new Error(problem(res.status));
      /** @type {any} */
      const who = await res.json();
      me = String(who?.name ?? '');
    }
    author = set || me;
    document.getElementById('author').textContent = author;
    if (!AUTHOR.test(author)) {
      note.textContent = 'Set the account name in the pane settings';
      return;
    }
    await Promise.all(Object.keys(KINDS).map(fetchKind));
    for (const k of Object.keys(KINDS)) await remember(k);
    loaded = true;
    note.textContent = '';
    render();
  } catch (err) {
    note.textContent = err instanceof Error && !('code' in err) ? err.message : failure(err);
  }
}

for (const b of tabButtons)
  b.addEventListener('click', () => {
    kind = b.dataset.kind ?? 'models';
    render();
  });

render();
dash.refresh(900, load);
dash.onProps(load);
