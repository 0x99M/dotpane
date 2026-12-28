// NBA from balldontlie: a scoreboard you can step through by day (every 2 minutes while a game is
// live, else 10), your team's season from one call every 30 minutes (record, splits, streak,
// margin chart, next games) and the conference standings hourly when the plan includes them.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const API = 'https://api.balldontlie.io/v1';
const HEADERS = { Authorization: '{{secrets.BALLDONTLIE_KEY}}' };
const SVG = 'http://www.w3.org/2000/svg';

/** balldontlie team ids 1–30 are the current teams in this (alphabetical) order. */
const TEAMS = [
  ['Atlanta Hawks', 'ATL'],
  ['Boston Celtics', 'BOS'],
  ['Brooklyn Nets', 'BKN'],
  ['Charlotte Hornets', 'CHA'],
  ['Chicago Bulls', 'CHI'],
  ['Cleveland Cavaliers', 'CLE'],
  ['Dallas Mavericks', 'DAL'],
  ['Denver Nuggets', 'DEN'],
  ['Detroit Pistons', 'DET'],
  ['Golden State Warriors', 'GSW'],
  ['Houston Rockets', 'HOU'],
  ['Indiana Pacers', 'IND'],
  ['LA Clippers', 'LAC'],
  ['Los Angeles Lakers', 'LAL'],
  ['Memphis Grizzlies', 'MEM'],
  ['Miami Heat', 'MIA'],
  ['Milwaukee Bucks', 'MIL'],
  ['Minnesota Timberwolves', 'MIN'],
  ['New Orleans Pelicans', 'NOP'],
  ['New York Knicks', 'NYK'],
  ['Oklahoma City Thunder', 'OKC'],
  ['Orlando Magic', 'ORL'],
  ['Philadelphia 76ers', 'PHI'],
  ['Phoenix Suns', 'PHX'],
  ['Portland Trail Blazers', 'POR'],
  ['Sacramento Kings', 'SAC'],
  ['San Antonio Spurs', 'SAS'],
  ['Toronto Raptors', 'TOR'],
  ['Utah Jazz', 'UTA'],
  ['Washington Wizards', 'WAS'],
];
const ORDER = { live: 0, scheduled: 1, final: 2, off: 3 };
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const shortDay = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});

const state = {
  offset: 0,
  tab: 'team',
  teamId: 2,
  /** @type {any[]} */ board: [],
  boardAt: 0,
  boardDate: '',
  boardLive: false,
  /** @type {any[]} */ season: [],
  seasonAt: 0,
  seasonKey: '',
  /** @type {any[] | null} */ standings: null,
  standingsAt: 0,
  standingsBlocked: false,
  boardError: '',
  sideError: '',
};

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/** Today's date (YYYY-MM-DD) on the NBA's calendar, US Eastern time. */
function nbaToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
}

function addDays(date, days) {
  const t = Date.parse(`${date}T12:00:00Z`) + days * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

/** The NBA season (its starting year) that a date belongs to: September onwards is the new one. */
function seasonOf(date) {
  const [y, m] = date.split('-').map(Number);
  return m >= 9 ? y : y - 1;
}

function phase(g) {
  const s = String(g.status_state ?? '');
  if (s === 'final' || g.status === 'Final') return 'final';
  if (s === 'in_progress' || (!s && Number(g.period) > 0)) return 'live';
  if (['postponed', 'canceled', 'suspended', 'abandoned'].includes(s) || g.postponed === true)
    return 'off';
  return 'scheduled';
}

function statusText(g, p) {
  const period = Number(g.period);
  if (p === 'final')
    return period > 4 ? `Final/OT${period > 5 ? String(period - 4) : ''}` : 'Final';
  if (p === 'live') {
    const clock = String(g.time ?? '').trim();
    const status = String(g.status ?? '').trim();
    return clock && clock !== status && /\d/u.test(clock) ? `${status} ${clock}` : status || 'Live';
  }
  if (p === 'off')
    return String(g.status_state ?? 'postponed').replace(/^./u, (c) => c.toUpperCase());
  const tip = Date.parse(g.datetime);
  return Number.isFinite(tip) ? `Tip-off ${timeFmt.format(tip)}` : String(g.status ?? 'Scheduled');
}

function failure(status) {
  if (status === 401)
    return 'balldontlie answered 401 — check the API key, or this needs a higher plan.';
  if (status === 429) return 'balldontlie says too many requests — trying again shortly.';
  return `balldontlie answered ${String(status)}.`;
}

async function get(path, cache) {
  try {
    const res = await dash.fetch(`${API}/${path}`, { headers: HEADERS, cache });
    if (!res.ok) return { status: res.status, body: null };
    return { status: res.status, body: /** @type {any} */ (await res.json()) };
  } catch (err) {
    return { status: 0, body: null, code: String(err?.code ?? 'error') };
  }
}

/* ---------- Scoreboard ---------- */

function teamLine(team, score, show, notLost) {
  const name = el('span', 'team');
  name.append(
    el('b', '', String(team?.abbreviation ?? '???')),
    el('small', '', String(team?.name ?? '')),
  );
  const pts = el('span', `pts${show && !notLost ? ' lost' : ''}`);
  pts.textContent = show && Number.isFinite(Number(score)) ? String(Number(score)) : '';
  return [name, pts];
}

function renderBoard() {
  const date = addDays(nbaToday(), state.offset);
  $('today').textContent =
    state.offset === 0
      ? 'Today'
      : state.offset === -1
        ? 'Yesterday'
        : state.offset === 1
          ? 'Tomorrow'
          : shortDay.format(Date.parse(`${date}T12:00:00`));
  const mine = TEAMS[state.teamId - 1][1];
  const cards = state.board.map((g) => {
    const p = phase(g);
    const li = el('li');
    const isMine = [g.home_team?.abbreviation, g.visitor_team?.abbreviation].includes(mine);
    if (isMine) li.className = 'mine';
    const show = p === 'live' || p === 'final';
    const hs = Number(g.home_team_score);
    const vs = Number(g.visitor_team_score);
    li.append(
      ...teamLine(g.visitor_team, vs, show, p !== 'final' || vs > hs),
      ...teamLine(g.home_team, hs, show, p !== 'final' || hs > vs),
      el('span', `status${p === 'live' ? ' live' : ''}`, statusText(g, p)),
    );
    return { li, p, isMine, tip: Date.parse(g.datetime) || 0 };
  });
  cards.sort(
    (a, b) => Number(b.isMine) - Number(a.isMine) || ORDER[a.p] - ORDER[b.p] || a.tip - b.tip,
  );
  $('games').replaceChildren(...cards.map((c) => c.li));
  $('board-note').textContent =
    state.boardError || (state.boardAt && cards.length === 0 ? 'No NBA games on this day.' : '');
}

async function loadBoard() {
  const date = addDays(nbaToday(), state.offset);
  const r = await get(`games?dates[]=${date}&per_page=30`, state.offset === 0 ? 60 : 600);
  state.boardAt = Date.now();
  state.boardDate = date;
  if (!r.body) {
    state.boardError = r.code ? `Couldn't reach balldontlie (${r.code}).` : failure(r.status);
    renderBoard();
    return;
  }
  state.boardError = '';
  state.board = (Array.isArray(r.body.data) ? r.body.data : []).filter(
    (g) => g && g.home_team && g.visitor_team,
  );
  state.boardLive = state.board.some((g) => phase(g) === 'live');
  renderBoard();
}

/* ---------- Your team ---------- */

function renderTeam() {
  const [name, abbr] = TEAMS[state.teamId - 1];
  $('team-name').textContent = name;
  const games = state.season
    .filter((g) => g && g.home_team && g.visitor_team)
    .sort((a, b) => (Date.parse(a.datetime) || 0) - (Date.parse(b.datetime) || 0));
  const done = games
    .filter((g) => phase(g) === 'final')
    .map((g) => {
      const home = g.home_team.id === state.teamId;
      const us = Number(home ? g.home_team_score : g.visitor_team_score) || 0;
      const them = Number(home ? g.visitor_team_score : g.home_team_score) || 0;
      return { home, us, them, win: us > them, playoff: g.postseason === true };
    });
  const regular = done.filter((d) => !d.playoff);
  const rec = (list) =>
    `${String(list.filter((d) => d.win).length)}-${String(list.filter((d) => !d.win).length)}`;
  $('team-sub').textContent =
    `${abbr} · ${String(seasonOf(nbaToday()))}–${String((seasonOf(nbaToday()) + 1) % 100).padStart(2, '0')} season`;
  $('record').textContent = state.seasonAt ? rec(regular) : '–';
  $('home').textContent = state.seasonAt ? rec(regular.filter((d) => d.home)) : '–';
  $('road').textContent = state.seasonAt ? rec(regular.filter((d) => !d.home)) : '–';
  $('last10').textContent = state.seasonAt && done.length ? rec(done.slice(-10)) : '–';
  let streak = 0;
  for (let i = done.length - 1; i >= 0 && done[i].win === done[done.length - 1].win; i -= 1)
    streak += 1;
  $('streak').textContent = done.length
    ? `${done[done.length - 1].win ? 'W' : 'L'}${String(streak)}`
    : '–';
  const avg = (k) =>
    done.length
      ? (done.reduce((s, d) => s + d[k], 0) / done.length).toLocaleString(undefined, {
          maximumFractionDigits: 1,
          minimumFractionDigits: 1,
        })
      : '–';
  $('ppg').textContent = avg('us');
  $('opp').textContent = avg('them');
  drawChart(done);
  const ahead = games.filter((g) => phase(g) === 'scheduled' || phase(g) === 'live').slice(0, 5);
  $('upcoming').replaceChildren(
    ...(ahead.length
      ? ahead.map((g) => {
          const home = g.home_team.id === state.teamId;
          const other = home ? g.visitor_team : g.home_team;
          const tip = Date.parse(g.datetime);
          const li = el('li');
          li.append(
            el(
              'span',
              '',
              `${home ? 'vs' : '@'} ${String(other?.full_name ?? other?.abbreviation ?? '')}`,
            ),
            el(
              'span',
              '',
              phase(g) === 'live'
                ? 'Live now'
                : Number.isFinite(tip)
                  ? `${shortDay.format(tip)} ${timeFmt.format(tip)}`
                  : String(g.date ?? ''),
            ),
          );
          return li;
        })
      : [el('li', '', state.seasonAt ? 'No more games scheduled.' : '')]),
  );
}

function drawChart(done) {
  const svg = $('chart');
  const recent = done.slice(-40);
  const max = Math.max(10, ...recent.map((d) => Math.abs(d.us - d.them)));
  const w = 400 / Math.max(recent.length, 20);
  const nodes = [];
  const axis = document.createElementNS(SVG, 'line');
  axis.setAttribute('class', 'axis');
  for (const [k, v] of [
    ['x1', '0'],
    ['x2', '400'],
    ['y1', '40'],
    ['y2', '40'],
  ])
    axis.setAttribute(k, v);
  nodes.push(axis);
  recent.forEach((d, i) => {
    const m = d.us - d.them;
    const h = Math.max((Math.abs(m) / max) * 38, 1.5);
    const rect = document.createElementNS(SVG, 'rect');
    rect.setAttribute('class', m > 0 ? 'win' : 'loss');
    rect.setAttribute('x', String(i * w + w * 0.15));
    rect.setAttribute('width', String(w * 0.7));
    rect.setAttribute('y', String(m > 0 ? 40 - h : 40));
    rect.setAttribute('height', String(h));
    const title = document.createElementNS(SVG, 'title');
    title.textContent = `${d.win ? 'Won' : 'Lost'} ${String(d.us)}–${String(d.them)}`;
    rect.append(title);
    nodes.push(rect);
  });
  svg.replaceChildren(...nodes);
  svg.setAttribute(
    'aria-label',
    recent.length
      ? `Margins of the last ${String(recent.length)} games: ${String(recent.filter((d) => d.win).length)} wins`
      : 'No games played yet this season',
  );
}

async function loadSeason() {
  const season = seasonOf(nbaToday());
  const key = `${String(state.teamId)}:${String(season)}`;
  const r = await get(
    `games?team_ids[]=${String(state.teamId)}&seasons[]=${String(season)}&per_page=100`,
    900,
  );
  state.seasonAt = Date.now();
  if (!r.body) {
    state.sideError = r.code ? `Couldn't reach balldontlie (${r.code}).` : failure(r.status);
    return;
  }
  state.sideError = '';
  state.seasonKey = key;
  state.season = Array.isArray(r.body.data) ? r.body.data : [];
}

/* ---------- Standings ---------- */

function renderStandings() {
  const box = $('standings');
  if (state.standingsBlocked) {
    box.replaceChildren(
      el(
        'p',
        'note',
        'Standings need the GOAT plan on balldontlie, and your key’s plan does not include them. Your team’s record is on the other tab.',
      ),
    );
    return;
  }
  if (!state.standings) {
    box.replaceChildren(el('p', 'note', 'Loading standings…'));
    return;
  }
  const tables = ['East', 'West'].map((conf) => {
    const rows = /** @type {any[]} */ (state.standings)
      .filter((s) => String(s.team?.conference ?? '') === conf)
      .sort((a, b) => Number(a.conference_rank) - Number(b.conference_rank));
    const lead = rows[0];
    const table = el('table');
    const cap = el('caption', '', `${conf === 'East' ? 'Eastern' : 'Western'} Conference`);
    const head = el('tr');
    for (const h of ['#', 'Team', 'W', 'L', 'GB']) head.append(el('th', '', h));
    table.append(cap, head);
    for (const s of rows) {
      const rank = Number(s.conference_rank);
      const tr = el(
        'tr',
        `${s.team?.id === state.teamId ? 'mine' : ''}${rank === 7 || rank === 11 ? ' cut' : ''}`.trim(),
      );
      const gb = lead
        ? (Number(lead.wins) - Number(s.wins) + (Number(s.losses) - Number(lead.losses))) / 2
        : 0;
      tr.append(
        el('td', '', Number.isFinite(rank) ? String(rank) : ''),
        el('td', '', String(s.team?.abbreviation ?? '')),
        el('td', '', String(Number(s.wins) || 0)),
        el('td', '', String(Number(s.losses) || 0)),
        el('td', '', Number.isFinite(gb) && gb > 0 ? String(gb) : '–'),
      );
      table.append(tr);
    }
    return table;
  });
  box.replaceChildren(...tables);
}

async function loadStandings() {
  const r = await get(`standings?season=${String(seasonOf(nbaToday()))}`, 3600);
  state.standingsAt = Date.now();
  if (r.status === 401 || r.status === 403) {
    state.standingsBlocked = true;
    return;
  }
  if (r.body && Array.isArray(r.body.data)) state.standings = r.body.data;
}

/* ---------- Loop ---------- */

function renderSide() {
  for (const b of document.querySelectorAll('[role=tab]')) {
    const name = /** @type {HTMLElement} */ (b).dataset.tab;
    b.setAttribute('aria-selected', String(name === state.tab));
  }
  $('view-team').hidden = state.tab !== 'team';
  $('view-standings').hidden = state.tab !== 'standings';
  $('side-note').textContent = state.sideError;
  renderTeam();
  renderStandings();
}

async function tick(force = false) {
  const now = Date.now();
  const today = addDays(nbaToday(), state.offset);
  if (
    force ||
    today !== state.boardDate ||
    (state.offset === 0 && (state.boardLive || now - state.boardAt >= 590000))
  )
    await loadBoard();
  const key = `${String(state.teamId)}:${String(seasonOf(nbaToday()))}`;
  if (force || key !== state.seasonKey || now - state.seasonAt >= 1790000) await loadSeason();
  if (!state.standingsBlocked && (force || now - state.standingsAt >= 3590000))
    await loadStandings();
  renderSide();
}

function applyProps() {
  const i = TEAMS.findIndex(([name]) => name === String(dash.props.team ?? ''));
  state.teamId = i >= 0 ? i + 1 : 2;
  state.season = [];
  state.seasonAt = 0;
  state.seasonKey = '';
  void tick(true);
}

for (const b of document.querySelectorAll('[role=tab]'))
  b.addEventListener('click', () => {
    state.tab = String(/** @type {HTMLElement} */ (b).dataset.tab);
    renderSide();
  });
$('prev').addEventListener('click', () => {
  state.offset -= 1;
  void loadBoard();
});
$('next').addEventListener('click', () => {
  state.offset += 1;
  void loadBoard();
});
$('today').addEventListener('click', () => {
  state.offset = 0;
  void loadBoard();
});

const initial = TEAMS.findIndex(([name]) => name === String(dash.props.team ?? ''));
state.teamId = initial >= 0 ? initial + 1 : 2;
dash.refresh(120, () => tick());
dash.onProps(applyProps);
