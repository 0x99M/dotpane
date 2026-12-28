// A Chess.com player's recent games, six months of rating history from the monthly archives,
// and results by colour. Finished months are summed up once and kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
/** @type {(sel: string) => any[]} */
const queryAll = (sel) => [...document.querySelectorAll(sel)];
const SVG = 'http://www.w3.org/2000/svg';
const CLASSES = ['rapid', 'blitz', 'bullet', 'daily'];
const DRAWS = new Set([
  'agreed',
  'repetition',
  'stalemate',
  'insufficient',
  '50move',
  'timevsinsufficient',
]);
const MONTHS = 6;

let user = '';
let chosen = 'daily';
let months = {}; // "YYYY/MM" → summary, finished months only
let current = null; // summary of this month, asked every run

class ChessError extends Error {}

/** @returns {Promise<any>} */
async function get(url, cache) {
  const res = await dash.fetch(url, { cache });
  if (res.status === 404) throw new ChessError('Chess.com has no player with that username.');
  if (res.status === 429) throw new ChessError('Chess.com is busy. Trying again later.');
  if (!res.ok) throw new ChessError(`Chess.com answered ${res.status} — trying again later.`);
  return res.json();
}

const resultOf = (code) => (code === 'win' ? 'w' : DRAWS.has(code) ? 'd' : 'l');

// One month of games → rating per day for each time control, results by colour, last games.
function summarise(games) {
  const s = { r: {}, c: {}, last: [] };
  const mine = (Array.isArray(games) ? games : [])
    .filter((g) => g && g.rules === 'chess' && CLASSES.includes(g.time_class))
    .sort((a, b) => (Number(a.end_time) || 0) - (Number(b.end_time) || 0));
  for (const g of mine) {
    const white = String(g.white?.username ?? '').toLowerCase() === user;
    const me = white ? g.white : g.black;
    const them = white ? g.black : g.white;
    if (!me) continue;
    const res = resultOf(String(me.result ?? ''));
    const tc = g.time_class;
    const end = Number(g.end_time) || 0;
    const c = (s.c[tc] ??= { white: [0, 0, 0], black: [0, 0, 0] });
    c[white ? 'white' : 'black']['wdl'.indexOf(res)] += 1;
    if (g.rated && Number.isFinite(Number(me.rating))) {
      const day = Math.floor(end / 86400);
      const pts = (s.r[tc] ??= []);
      if (pts.at(-1)?.[0] === day) pts.at(-1)[1] = Number(me.rating);
      else pts.push([day, Number(me.rating)]);
    }
    s.last.push([
      end,
      tc,
      res,
      white ? 'white' : 'black',
      String(them?.username ?? '?'),
      Number(them?.rating) || 0,
      Number(me.rating) || 0,
    ]);
  }
  s.last = s.last.slice(-10);
  return s;
}

async function loadArchives() {
  const list = await get(`https://api.chess.com/pub/player/${user}/games/archives`, 3600);
  const urls = (Array.isArray(list?.archives) ? list.archives : [])
    .map(String)
    .filter((u) => /^https:\/\/api\.chess\.com\/pub\/player\/[^/]+\/games\/\d{4}\/\d{2}$/.test(u))
    .slice(-MONTHS);
  const now = new Date();
  const thisMonth = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  let changed = false;
  current = null;
  for (const url of urls) {
    const key = url.slice(-7);
    if (key !== thisMonth && months[key]) continue;
    let summary;
    try {
      summary = summarise((await get(url, key === thisMonth ? 600 : 3600))?.games);
    } catch (err) {
      // A month with thousands of games can pass the 2 MB answer limit; skip it.
      if (err?.code !== 'PROXY_RESPONSE_TOO_LARGE') throw err;
      summary = { r: {}, c: {}, last: [], skipped: true };
    }
    if (key === thisMonth) current = summary;
    else {
      months[key] = summary;
      changed = true;
    }
  }
  const keep = new Set(urls.map((u) => u.slice(-7)));
  months = Object.fromEntries(Object.entries(months).filter(([k]) => keep.has(k)));
  if (changed)
    await dash.storage
      .set('months', { user, months })
      .catch((err) => dash.log('not saved:', err.code ?? err));
}

function all() {
  return [
    ...Object.keys(months)
      .sort()
      .map((k) => months[k]),
    ...(current ? [current] : []),
  ];
}

function renderChart() {
  const pts = all().flatMap((m) => m.r?.[chosen] ?? []);
  const W = 320;
  const H = 120;
  const svg = $('chart');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const nodes = [];
  if (pts.length >= 2) {
    const lo = Math.min(...pts.map((p) => p[1]));
    const hi = Math.max(...pts.map((p) => p[1]));
    const t0 = pts[0][0];
    const t1 = pts.at(-1)[0] || t0 + 1;
    const x = (d) => 30 + ((d - t0) / (t1 - t0 || 1)) * (W - 36);
    const y = (r) => H - 16 - ((r - lo) / (hi - lo || 1)) * (H - 30);
    const line = document.createElementNS(SVG, 'polyline');
    line.setAttribute('class', 'line');
    line.setAttribute(
      'points',
      pts.map((p) => `${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(' '),
    );
    const dot = document.createElementNS(SVG, 'circle');
    dot.setAttribute('class', 'last');
    dot.setAttribute('cx', String(x(pts.at(-1)[0])));
    dot.setAttribute('cy', String(y(pts.at(-1)[1])));
    dot.setAttribute('r', '4');
    nodes.push(line, dot);
    for (const [v, yy] of [
      [hi, 12],
      [lo, H - 14],
    ]) {
      const t = document.createElementNS(SVG, 'text');
      t.setAttribute('x', '0');
      t.setAttribute('y', String(yy));
      t.textContent = String(v);
      nodes.push(t);
    }
    const date = (d) =>
      new Date(d * 86_400_000).toLocaleDateString('en', { month: 'short', day: 'numeric' });
    for (const [d, anchor, xx] of [
      [t0, 'start', 30],
      [t1, 'end', W],
    ]) {
      const t = document.createElementNS(SVG, 'text');
      t.setAttribute('x', String(xx));
      t.setAttribute('y', String(H - 2));
      t.setAttribute('text-anchor', anchor);
      t.textContent = date(d);
      nodes.push(t);
    }
    svg.setAttribute(
      'aria-label',
      `${chosen} rating from ${pts[0][1]} to ${pts.at(-1)[1]}, between ${lo} and ${hi}`,
    );
  } else {
    const t = document.createElementNS(SVG, 'text');
    t.setAttribute('x', String(W / 2));
    t.setAttribute('y', String(H / 2));
    t.setAttribute('text-anchor', 'middle');
    t.textContent = `Not enough rated ${chosen} games in six months`;
    nodes.push(t);
    svg.setAttribute('aria-label', t.textContent);
  }
  svg.replaceChildren(...nodes);
  $('now').textContent = pts.length
    ? `${chosen[0].toUpperCase()}${chosen.slice(1)} ${pts.at(-1)[1]}`
    : '';
}

function renderColours() {
  const sum = { white: [0, 0, 0], black: [0, 0, 0] };
  for (const m of all())
    for (const side of ['white', 'black'])
      (m.c?.[chosen]?.[side] ?? []).forEach((n, i) => (sum[side][i] += Number(n) || 0));
  $('colours').replaceChildren(
    ...['white', 'black'].map((side) => {
      const [w, d, l] = sum[side];
      const n = w + d + l;
      const row = document.createElement('div');
      row.className = 'colour';
      const name = document.createElement('span');
      name.textContent = side === 'white' ? 'White' : 'Black';
      const stack = document.createElement('div');
      stack.className = 'stack';
      stack.setAttribute('role', 'img');
      stack.setAttribute('aria-label', `With ${side}: ${w} wins, ${d} draws, ${l} losses`);
      for (const [cls, v] of [
        ['w', w],
        ['d', d],
        ['l', l],
      ]) {
        const seg = document.createElement('i');
        seg.className = cls;
        seg.style.width = n ? `${(v / n) * 100}%` : '0';
        stack.append(seg);
      }
      const counts = document.createElement('span');
      counts.className = 'counts';
      counts.textContent = n
        ? `${w} won · ${d} drawn · ${l} lost · ${Math.round((w / n) * 100)}% wins`
        : 'No games';
      row.append(name, stack, counts);
      return row;
    }),
  );
}

function renderGames() {
  const games = all().flatMap((m) => m.last ?? []);
  const pick = games.filter((g) => g[1] === chosen);
  const list = (pick.length ? pick : games).slice(-10).reverse();
  $('games').replaceChildren(
    ...list.map(([end, tc, res, side, opp, oppRating]) => {
      const li = document.createElement('li');
      const r = document.createElement('span');
      r.className = `res ${res}`;
      r.textContent = res.toUpperCase();
      r.setAttribute('aria-label', res === 'w' ? 'Won' : res === 'd' ? 'Draw' : 'Lost');
      const s = document.createElement('i');
      s.className = `side ${side}`;
      s.title = `Played ${side}`;
      const o = document.createElement('span');
      o.className = 'opp';
      o.textContent = `${opp}${oppRating ? ` (${oppRating})` : ''}`;
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = `${tc} · ${new Date(end * 1000).toLocaleDateString('en', { day: 'numeric', month: 'short' })}`;
      li.append(r, s, o, when);
      return li;
    }),
  );
  if (list.length === 0) {
    const li = document.createElement('li');
    li.textContent = 'No games in the last six months.';
    $('games').append(li);
  }
}

function render() {
  for (const b of queryAll('[data-class]'))
    b.setAttribute('aria-pressed', String(b.dataset.class === chosen));
  $('name').textContent = user || 'Chess.com';
  renderChart();
  renderColours();
  renderGames();
}

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

async function load() {
  const next = String(dash.props.username ?? '')
    .trim()
    .toLowerCase();
  if (next !== user) {
    user = next;
    months = {};
    current = null;
  }
  if (!/^[a-z0-9_-]{1,40}$/.test(user)) return say('Add a Chess.com username in settings.');
  try {
    await loadArchives();
    render();
    say(
      all().some((m) => m.skipped)
        ? 'Months with too many games for one answer (over 2 MB) are left out.'
        : '',
    );
  } catch (err) {
    render();
    if (err instanceof ChessError) return say(err.message);
    say(`Could not reach Chess.com (${err?.code ?? 'error'}).`);
  }
}

for (const b of queryAll('[data-class]'))
  b.addEventListener('click', () => {
    chosen = b.dataset.class;
    render();
  });

chosen = CLASSES.includes(String(dash.props.timeClass)) ? String(dash.props.timeClass) : 'daily';
user = String(dash.props.username ?? '')
  .trim()
  .toLowerCase();
const saved = /** @type {any} */ (await dash.storage.get('months').catch(() => undefined));
if (saved?.user === user && saved.months && typeof saved.months === 'object') months = saved.months;
render();
dash.refresh(1800, load);
dash.onProps((props) => {
  if (CLASSES.includes(String(props.timeClass))) chosen = String(props.timeClass);
  void load();
});
