// A Lichess player's rating history over 12 months, the game in progress or the last one, and
// puzzle records. Keyless public API, one request at a time, cached; history once an hour.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
/** @type {(sel: string) => any[]} */
const queryAll = (sel) => [...document.querySelectorAll(sel)];
const SVG = 'http://www.w3.org/2000/svg';
const PERFS = ['bullet', 'blitz', 'rapid', 'classical', 'correspondence', 'puzzle'];
const HOUR = 3_600_000;
const fmt = new Intl.NumberFormat('en');

let user = '';
let perf = 'blitz';
let profile = null;
let history = { at: 0, user: '', lines: [] };

class LichessError extends Error {}

/** @returns {Promise<any>} */
async function get(path, cache) {
  const res = await dash.fetch(`https://lichess.org/api/user/${encodeURIComponent(user)}${path}`, {
    headers: { accept: 'application/json' },
    cache,
  });
  if (res.status === 404) return null;
  if (res.status === 429)
    throw new LichessError('Lichess asked us to slow down. Trying again later.');
  if (!res.ok) throw new LichessError(`Lichess answered ${res.status} — trying again later.`);
  return res.json();
}

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function svgText(x, y, text, anchor = 'start') {
  const t = document.createElementNS(SVG, 'text');
  t.setAttribute('x', String(x));
  t.setAttribute('y', String(y));
  t.setAttribute('text-anchor', anchor);
  t.textContent = text;
  return t;
}

function renderChart() {
  for (const b of queryAll('[data-perf]'))
    b.setAttribute('aria-pressed', String(b.dataset.perf === perf));
  const line = history.lines.find((l) => String(l?.name ?? '').toLowerCase() === perf);
  const since = Date.now() - 365 * 86_400_000;
  // Points are [year, month (0-11), day, rating].
  const pts = (Array.isArray(line?.points) ? line.points : [])
    .map((p) => [new Date(p[0], p[1], p[2]).getTime(), Number(p[3])])
    .filter(([t, r]) => t >= since && Number.isFinite(r));
  const W = 320;
  const H = 130;
  const svg = $('chart');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const label =
    perf === 'puzzle' ? 'Puzzle rating' : `${perf[0].toUpperCase()}${perf.slice(1)} rating`;
  $('charthead').textContent = `${label}, last 12 months`;
  if (pts.length < 2) {
    svg.replaceChildren(
      svgText(W / 2, H / 2, `Not enough ${perf} games in the last year`, 'middle'),
    );
    svg.setAttribute('aria-label', `Not enough ${perf} games in the last year`);
    $('delta').textContent = '';
    return;
  }
  const rs = pts.map((p) => p[1]);
  const lo = Math.min(...rs);
  const hi = Math.max(...rs);
  const t0 = pts[0][0];
  const t1 = pts.at(-1)[0];
  const x = (t) => 30 + ((t - t0) / (t1 - t0 || 1)) * (W - 36);
  const y = (r) => H - 16 - ((r - lo) / (hi - lo || 1)) * (H - 30);
  const coords = pts.map(([t, r]) => `${x(t).toFixed(1)},${y(r).toFixed(1)}`);
  const area = document.createElementNS(SVG, 'path');
  area.setAttribute('class', 'area');
  area.setAttribute('d', `M${x(t0)},${H - 16} L${coords.join(' L')} L${x(t1)},${H - 16} Z`);
  const poly = document.createElementNS(SVG, 'polyline');
  poly.setAttribute('class', 'line');
  poly.setAttribute('points', coords.join(' '));
  const dot = document.createElementNS(SVG, 'circle');
  dot.setAttribute('class', 'last');
  dot.setAttribute('cx', String(x(t1)));
  dot.setAttribute('cy', String(y(rs.at(-1))));
  dot.setAttribute('r', '4');
  const day = (t) => new Date(t).toLocaleDateString('en', { month: 'short', year: '2-digit' });
  svg.replaceChildren(
    area,
    poly,
    dot,
    svgText(0, 12, String(hi)),
    svgText(0, H - 18, String(lo)),
    svgText(30, H - 2, day(t0)),
    svgText(W, H - 2, day(t1), 'end'),
  );
  const change = rs.at(-1) - rs[0];
  svg.setAttribute('aria-label', `${label} from ${rs[0]} to ${rs.at(-1)}, between ${lo} and ${hi}`);
  $('delta').textContent =
    `Now ${rs.at(-1)} · ${change >= 0 ? '+' : ''}${change} over the period · peak ${hi}`;
}

function renderGame(game) {
  const box = $('game');
  if (!game?.players) {
    $('gamehead').textContent = 'Last game';
    box.replaceChildren(el('p', 'muted', 'No games yet.'));
    return;
  }
  const playing = game.status === 'started' || game.status === 'created';
  $('gamehead').textContent = playing ? 'Playing now' : 'Last game';
  const rows = ['white', 'black'].map((side) => {
    const p = game.players[side] ?? {};
    const name = String(
      p.user?.name ?? (p.aiLevel ? `Stockfish level ${Number(p.aiLevel)}` : 'Anonymous'),
    );
    const row = el('div', `player${name.toLowerCase() === user.toLowerCase() ? ' me' : ''}`);
    const diff = Number(p.ratingDiff);
    row.append(
      el('i', `dot ${side}`),
      el('span', 'who', name),
      el(
        'span',
        'num',
        `${Number.isFinite(Number(p.rating)) ? p.rating : ''}${Number.isFinite(diff) && diff !== 0 ? ` (${diff > 0 ? '+' : ''}${diff})` : ''}`,
      ),
    );
    return row;
  });
  const meSide = ['white', 'black'].find(
    (s) => String(game.players[s]?.user?.name ?? '').toLowerCase() === user.toLowerCase(),
  );
  let outcome = 'In progress';
  if (!playing) {
    if (!game.winner) outcome = 'Draw';
    else if (meSide) outcome = game.winner === meSide ? 'Won' : 'Lost';
    else outcome = `${game.winner === 'white' ? 'White' : 'Black'} won`;
    outcome += ` · ${String(game.status ?? '')}`;
  }
  const when = Number(game.lastMoveAt ?? game.createdAt);
  const facts = [
    String(game.speed ?? ''),
    game.rated ? 'rated' : 'casual',
    Number.isFinite(when)
      ? new Date(when).toLocaleDateString('en', { day: 'numeric', month: 'short' })
      : '',
  ].filter(Boolean);
  const parts = [...rows, el('p', 'outcome', outcome)];
  if (game.opening?.name) parts.push(el('p', 'muted', String(game.opening.name)));
  parts.push(el('p', 'muted', facts.join(' · ')));
  if (playing) parts.unshift(el('span', 'badge', 'Live'));
  box.replaceChildren(...parts);
}

function renderPuzzles() {
  const p = profile?.perfs ?? {};
  const items = [
    ['Puzzle rating', p.puzzle?.rating],
    ['Storm best', p.storm?.score],
    ['Streak best', p.streak?.score],
    ['Racer best', p.racer?.score],
  ].filter(([, v]) => Number.isFinite(Number(v)));
  $('puzzles').replaceChildren(
    ...items.map(([label, v]) => {
      const d = document.createElement('div');
      d.append(el('dt', '', label), el('dd', '', fmt.format(Number(v))));
      return d;
    }),
  );
  if (items.length === 0) $('puzzles').append(el('p', 'muted', 'No puzzles solved yet.'));
}

async function load() {
  const next = String(dash.props.username ?? '').trim();
  if (next !== user) {
    user = next;
    history = { at: 0, user: '', lines: [] };
  }
  if (!/^[\w-]{2,30}$/.test(user)) return say('Add a Lichess username in settings.');
  try {
    profile = await get('', 900);
    if (!profile) return say(`Lichess has no player called "${user}".`);
    $('name').textContent =
      `${profile.title ? `${String(profile.title)} ` : ''}${String(profile.username ?? user)}`;
    const all = Number(profile.count?.all);
    $('sub').textContent = Number.isFinite(all) ? `${fmt.format(all)} games` : '';
    renderPuzzles();
    if (history.user !== user || Date.now() - history.at > HOUR) {
      const lines = await get('/rating-history', 3600);
      history = { at: Date.now(), user, lines: Array.isArray(lines) ? lines : [] };
    }
    renderChart();
    renderGame(await get('/current-game?moves=false&clocks=false&evals=false&opening=true', 300));
    say('');
  } catch (err) {
    if (err instanceof LichessError) return say(err.message);
    say(`Could not reach Lichess (${err?.code ?? 'error'}).`);
  }
}

for (const b of queryAll('[data-perf]'))
  b.addEventListener('click', () => {
    perf = b.dataset.perf;
    renderChart();
  });

perf = PERFS.includes(String(dash.props.perf)) ? String(dash.props.perf) : 'blitz';
renderChart();
dash.refresh(900, load);
dash.onProps((props) => {
  if (PERFS.includes(String(props.perf))) perf = String(props.perf);
  void load();
});
