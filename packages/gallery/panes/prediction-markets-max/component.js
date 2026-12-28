// A watchlist of Manifold yes/no markets kept in storage. Every 10 minutes it asks Manifold
// (keyless) for the watched markets' chances, and for the picked market's details and recent bets,
// which give the chart and its 24-hour and 7-day moves. Find searches Manifold for more to watch.
const API = 'https://api.manifold.markets/v0/';
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86_400_000;
const MAX_WATCH = 20;
const SORTS = {
  'Most traded today': '24-hour-vol',
  'Most popular': 'most-popular',
  'Most liquid': 'liquidity',
  'Closing soon': 'close-date',
  Newest: 'newest',
};
const $ = (id) => /** @type {any} */ (document.getElementById(id));

let sort = 'Most traded today';
let days = 30;
let view = 'watch';
let term = '';
let loaded = false;
/** @type {{ id: string, q: string, url: string, start: number, at: number }[]} */
let watch = [];
/** @type {Map<string, number>} */
let probs = new Map();
/** @type {any[]} */
let results = [];
let picked = '';
let detailRound = 0;
/** @type {{ market: any, bets: { t: number, p: number }[], first: number } | null} */
let detail = null;

const pctText = (p) => (Number.isFinite(p) ? `${Math.round(p * 100)}%` : '–');

function mana(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 'Ṁ0';
  if (v >= 1e6) return `Ṁ${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `Ṁ${Math.round(v / 1e3)}k`;
  return `Ṁ${Math.round(v)}`;
}

function until(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return 'no close date';
  const h = (ms - Date.now()) / 3_600_000;
  if (h < 0) return 'closed';
  if (h < 48) return `closes in ${Math.max(1, Math.round(h))} h`;
  return `closes ${new Date(ms).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}`;
}

/** A move in percentage points, with an arrow and a class for its colour. */
function move(delta) {
  if (!Number.isFinite(delta)) return { text: '', cls: '' };
  const pts = Math.round(delta * 100);
  if (pts === 0) return { text: '±0 pts', cls: '' };
  return { text: `${pts > 0 ? '▲' : '▼'} ${Math.abs(pts)} pts`, cls: pts > 0 ? 'up' : 'down' };
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(name, attrs, text) {
  const node = /** @type {SVGElement} */ (document.createElementNS(SVG, name));
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

function say(text, error = false) {
  $('note').textContent = text;
  $('note').classList.toggle('error', error);
}

function failText(err) {
  if (err?.code === 'RATE_LIMITED' || err?.code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (err?.code === 'PROXY_TIMEOUT') return 'Manifold took too long — trying again soon';
  if (err?.code) return `Manifold call failed (${err.code})`;
  return err?.shown ? err.message : 'Could not read Manifold';
}

async function manifold(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { cache });
  if (!res.ok)
    throw Object.assign(new Error(`Manifold answered ${res.status} — trying again later`), {
      shown: true,
    });
  return /** @type {any} */ (await res.json());
}

const safeId = (id) => /^[A-Za-z0-9]{4,40}$/u.test(String(id));

async function search() {
  const params = new URLSearchParams({
    term,
    sort: SORTS[sort] ?? '24-hour-vol',
    filter: 'open',
    contractType: 'BINARY',
    limit: '20',
  });
  const list = await manifold(`search-markets?${params}`, 300);
  results = (Array.isArray(list) ? list : []).filter((m) => safeId(m?.id));
}

async function saveWatch() {
  await dash.storage.set('watch', watch);
}

function watchItem(/** @type {any} */ m) {
  return {
    id: String(m.id),
    q: String(m.question ?? 'Untitled market').slice(0, 300),
    url: String(m.url ?? ''),
    start: typeof m.probability === 'number' ? m.probability : NaN,
    at: Date.now(),
  };
}

function pickButton(id, question, right, sub, subRight) {
  const b = /** @type {HTMLButtonElement} */ (el('button', `pick${id === picked ? ' on' : ''}`));
  b.type = 'button';
  b.setAttribute('aria-pressed', String(id === picked));
  b.append(el('span', 'q', question), el('span', 'p', right), sub, subRight);
  b.title = question;
  b.addEventListener('click', () => select(id));
  return b;
}

function drawWatch() {
  if (watch.length === 0) {
    $('watched').replaceChildren(
      el('li', 'empty', 'Nothing watched yet. Use Find to add markets.'),
    );
    return;
  }
  $('watched').replaceChildren(
    ...watch.map((w) => {
      const li = el('li');
      const p = probs.get(w.id) ?? NaN;
      const m = move(p - w.start);
      const since = new Date(w.at).toLocaleDateString([], { day: 'numeric', month: 'short' });
      const sub = el('span', 'sub', `since ${since}`);
      const right = el('span', `sub right ${m.cls}`, m.text);
      li.append(pickButton(w.id, w.q, pctText(p), sub, right));
      const x = /** @type {HTMLButtonElement} */ (el('button', 'remove', '✕'));
      x.type = 'button';
      x.setAttribute('aria-label', `Stop watching: ${w.q}`);
      x.addEventListener('click', async () => {
        watch = watch.filter((v) => v.id !== w.id);
        drawWatch();
        drawResults();
        await saveWatch();
      });
      li.append(x);
      return li;
    }),
  );
}

function drawResults() {
  if (results.length === 0) {
    $('results').replaceChildren(
      el('li', 'empty', term ? `No open markets match “${term}”.` : 'No open markets.'),
    );
    return;
  }
  $('results').replaceChildren(
    ...results.map((m) => {
      const li = el('li');
      const sub = el('span', 'sub', `${mana(m.volume24Hours)} today · ${until(m.closeTime)}`);
      li.append(
        pickButton(
          String(m.id),
          String(m.question ?? 'Untitled market'),
          pctText(m.probability),
          sub,
          el('span'),
        ),
      );
      const on = watch.some((w) => w.id === m.id);
      const add = /** @type {HTMLButtonElement} */ (
        el('button', 'add', on ? 'Watching' : '+ Watch')
      );
      add.type = 'button';
      add.setAttribute('aria-pressed', String(on));
      add.addEventListener('click', async () => {
        if (watch.some((w) => w.id === m.id)) watch = watch.filter((w) => w.id !== m.id);
        else if (watch.length >= MAX_WATCH)
          return say(`The watchlist holds up to ${MAX_WATCH} markets`, true);
        else watch = [...watch, watchItem(m)];
        if (typeof m.probability === 'number') probs.set(String(m.id), m.probability);
        drawResults();
        drawWatch();
        await saveWatch();
      });
      li.append(add);
      return li;
    }),
  );
}

/** The chance at time t: the last bet before it, or the first bet's starting chance. */
function probAt(t) {
  if (!detail) return NaN;
  let p = NaN;
  for (const b of detail.bets) {
    if (b.t > t) break;
    p = b.p;
  }
  return Number.isFinite(p)
    ? p
    : detail.bets.length
      ? detail.first
      : Number(detail.market?.probability);
}

function drawDetail() {
  const chart = $('chart');
  const box = $('plot').getBoundingClientRect();
  const W = Math.max(200, Math.round(box.width) || 400);
  const H = Math.max(70, Math.round(box.height) || 150);
  chart.setAttribute('viewBox', `0 0 ${W} ${H}`);
  if (!detail) return chart.replaceChildren();
  const m = detail.market;
  const now = Date.now();
  const p = typeof m.probability === 'number' ? m.probability : (probs.get(picked) ?? NaN);
  $('question').textContent = String(m.question ?? 'Untitled market');
  $('prob').textContent = pctText(p);
  const d1 = move(p - probAt(now - DAY));
  const d7 = move(p - probAt(now - 7 * DAY));
  $('moves').textContent = [d1.text && `24 h ${d1.text}`, d7.text && `7 d ${d7.text}`]
    .filter(Boolean)
    .join(' · ');
  const traders = Number(m.uniqueBettorCount);
  $('facts').textContent =
    `${mana(m.volume)} traded · ${Number.isFinite(traders) ? traders.toLocaleString('en-US') : 0} traders · ${until(m.closeTime)}`;
  const start = now - days * DAY;
  const pts = [
    { t: start, p: probAt(start) },
    ...detail.bets.filter((b) => b.t > start),
    { t: now, p },
  ].filter((x) => Number.isFinite(x.p));
  const L = 30;
  const B = 16;
  const x = (t) => L + ((t - start) / (now - start)) * (W - L - 6);
  const y = (v) => 4 + (1 - v) * (H - B - 8);
  const parts = [];
  for (const v of [0, 0.5, 1]) {
    parts.push(svg('line', { class: 'grid', x1: L, x2: W, y1: y(v), y2: y(v) }));
    parts.push(
      svg('text', { class: 'axis', x: L - 4, y: y(v) + 3, 'text-anchor': 'end' }, `${v * 100}%`),
    );
  }
  const every = days <= 7 ? 2 : 7;
  for (let t = start + every * DAY; t < now - DAY; t += every * DAY)
    parts.push(
      svg(
        'text',
        { class: 'axis', x: x(t), y: H - 3, 'text-anchor': 'middle' },
        new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' }),
      ),
    );
  if (pts.length >= 2) {
    // A step line: the chance holds until the next bet moves it.
    let d = `M${x(pts[0].t).toFixed(1)},${y(pts[0].p).toFixed(1)}`;
    for (let i = 1; i < pts.length; i += 1)
      d += `H${x(pts[i].t).toFixed(1)}V${y(pts[i].p).toFixed(1)}`;
    parts.push(svg('path', { class: 'area', d: `${d}V${y(0)}H${x(pts[0].t).toFixed(1)}Z` }));
    parts.push(svg('path', { class: 'line', d }));
    const last = pts[pts.length - 1];
    parts.push(svg('circle', { class: 'dot', cx: x(last.t), cy: y(last.p), r: 4 }));
  }
  chart.replaceChildren(...parts);
  chart.setAttribute('aria-label', `Chance of YES over the last ${days} days, now ${pctText(p)}`);
}

async function loadDetail() {
  const mine = ++detailRound;
  const id = picked;
  if (!safeId(id)) {
    detail = null;
    return drawDetail();
  }
  const since = Math.floor((Date.now() - days * DAY) / 60_000) * 60_000;
  const [market, bets] = await Promise.all([
    manifold(`market/${id}`, 300),
    manifold(`bets?contractId=${id}&limit=1000&afterTime=${since}`, 600),
  ]);
  if (mine !== detailRound) return;
  const list = (Array.isArray(bets) ? bets : [])
    .filter(
      (b) => !b.isCancelled && typeof b.probAfter === 'number' && typeof b.createdTime === 'number',
    )
    .map((b) => ({ t: b.createdTime, p: b.probAfter, before: b.probBefore }))
    .sort((a, b) => a.t - b.t);
  detail = {
    market,
    bets: list.map(({ t, p }) => ({ t, p })),
    first: typeof list[0]?.before === 'number' ? list[0].before : NaN,
  };
  if (typeof market?.probability === 'number') probs.set(id, market.probability);
  drawDetail();
}

function select(id) {
  picked = id;
  drawWatch();
  drawResults();
  loadDetail().catch((err) => say(failText(err), true));
}

async function load() {
  try {
    if (!loaded) {
      const kept = await dash.storage.get('watch');
      if (Array.isArray(kept)) watch = kept.filter((w) => safeId(w?.id)).slice(0, MAX_WATCH);
      else {
        await search();
        watch = results.slice(0, 4).map(watchItem);
        await saveWatch();
      }
      loaded = true;
    }
    if (watch.length) {
      const answer = await manifold(
        `market-probs?${watch.map((w) => `ids=${w.id}`).join('&')}`,
        60,
      );
      probs = new Map();
      for (const [id, v] of Object.entries(answer ?? {}))
        if (typeof v?.prob === 'number') probs.set(id, v.prob);
    }
    if (view === 'find') await search();
    if (!picked || (!watch.some((w) => w.id === picked) && !results.some((m) => m.id === picked)))
      picked = watch[0]?.id ?? results[0]?.id ?? '';
    drawWatch();
    drawResults();
    await loadDetail();
    say(
      `Manifold, play money · updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
    );
  } catch (err) {
    say(failText(err), true);
  }
}

function show(next) {
  view = next;
  for (const tab of document.querySelectorAll('[role="tab"]')) {
    const name = /** @type {HTMLElement} */ (tab).dataset.view;
    tab.setAttribute('aria-selected', String(name === view));
    $(name).hidden = name !== view;
  }
  if (view === 'find' && results.length === 0)
    search()
      .then(drawResults)
      .catch((err) => say(failText(err), true));
}

for (const tab of document.querySelectorAll('[role="tab"]'))
  tab.addEventListener('click', () => show(/** @type {HTMLElement} */ (tab).dataset.view));

$('search').addEventListener('submit', (/** @type {Event} */ e) => {
  e.preventDefault();
  term = String($('term').value ?? '')
    .trim()
    .slice(0, 100);
  $('results').replaceChildren(el('li', 'empty', 'Searching…'));
  search()
    .then(drawResults)
    .catch((err) => say(failText(err), true));
});

$('open').addEventListener('click', () => {
  const url = String(detail?.market?.url ?? watch.find((w) => w.id === picked)?.url ?? '');
  if (url.startsWith('https://manifold.markets/')) void dash.openLink(url);
});

function setProps(props) {
  sort = String(props.sort ?? 'Most traded today');
  if (!(sort in SORTS)) sort = 'Most traded today';
  days = Number.parseInt(String(props.days ?? '30'), 10) === 7 ? 7 : 30;
}

setProps(dash.props);
dash.onResize(() => drawDetail());
dash.refresh(600, load);
dash.onProps((props) => {
  setProps(props);
  results = [];
  load();
});
