// An ice hockey league from API-Sports with the user's own key: the day's games with period
// scores every 30 minutes (other days on request) and the standings by group every 6 hours.
const API = 'https://v1.hockey.api-sports.io';
const LEAGUES = { NHL: 57, KHL: 35, OHL: 3 };
const LIVE = new Set(['P1', 'P2', 'P3', 'OT', 'PT', 'BT']);
const PERIOD = { P1: '1st', P2: '2nd', P3: '3rd', OT: 'OT', PT: 'SO', BT: 'Break' };
const DAY = 86_400_000;
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const list = $('list');
const note = $('note');
const groupSelect = $('group');
const tabs = { games: $('tab-games'), table: $('tab-table') };

let tab = 'games';
let offset = 0;
let groups = new Map();
let groupName = '';
let leagueKey = '';
let standingsMessage = 'Loading the standings…';

const timeFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const isoDay = new Intl.DateTimeFormat('en-CA', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function leagueOf(props) {
  const typed = Math.trunc(Number(props.leagueId));
  if (typed > 0) return { id: typed, name: `League ${String(typed)}` };
  const name = String(props.league);
  return LEAGUES[name] ? { id: LEAGUES[name], name } : { id: 57, name: 'NHL' };
}

/** Hockey seasons run across new year; API-Sports names them by the year they start. */
function seasonOf(date) {
  return date.getMonth() >= 7 ? date.getFullYear() : date.getFullYear() - 1;
}

function follows(name) {
  const want = String(dash.props.team ?? '')
    .trim()
    .toLowerCase();
  return want !== '' && String(name).toLowerCase().includes(want);
}

/** API-Sports answers 200 with an `errors` object (token, plan, requests…) when something is wrong. */
function apiError(body) {
  const errors = body && typeof body === 'object' ? body.errors : null;
  if (errors === null || errors === undefined || typeof errors !== 'object') return '';
  const keys = Array.isArray(errors) ? [] : Object.keys(errors);
  const text = Object.values(errors)
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean)[0];
  if (!text) return '';
  if (keys.includes('token')) return `${text.slice(0, 160)} Check the key in settings.`;
  return text.slice(0, 200);
}

async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, {
    headers: { 'x-apisports-key': '{{secrets.API_SPORTS_KEY}}' },
    cache,
  });
  if (!res.ok) {
    const hint = res.status === 401 || res.status === 403 ? ' — check the key' : '';
    throw new Error(`API-Sports answered ${String(res.status)}${hint}.`);
  }
  /** @type {any} */
  const body = await res.json();
  const message = apiError(body);
  if (message) throw new Error(message);
  return Array.isArray(body.response) ? body.response : [];
}

function failure(err) {
  const code = /** @type {any} */ (err)?.code;
  if (code) return `Couldn't reach API-Sports (${String(code)}).`;
  return err instanceof Error && err.message ? err.message : 'API-Sports did not answer.';
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function logo(url) {
  const img = document.createElement('img');
  img.alt = '';
  img.width = 16;
  img.height = 16;
  if (typeof url === 'string' && url.startsWith('https://')) img.src = url;
  else img.hidden = true;
  return img;
}

function status(g) {
  const short = String(g.status?.short ?? '');
  if (LIVE.has(short)) {
    const clock =
      typeof g.timer === 'string' || typeof g.timer === 'number' ? ` ${String(g.timer)}'` : '';
    return { text: `${PERIOD[short] ?? short}${short === 'BT' ? '' : clock}`, live: true };
  }
  if (short === 'FT') return { text: 'Final', live: false };
  if (short === 'AOT') return { text: 'Final · OT', live: false };
  if (short === 'AP') return { text: 'Final · SO', live: false };
  if (short === 'POST') return { text: 'Postponed', live: false };
  if (short === 'CANC') return { text: 'Cancelled', live: false };
  if (short === 'NS' && Number.isFinite(g.timestamp))
    return { text: timeFmt.format(g.timestamp * 1000), live: false };
  return { text: String(g.status?.long ?? ''), live: false };
}

function periods(g) {
  const p = g.periods ?? {};
  return [
    ['1st', p.first],
    ['2nd', p.second],
    ['3rd', p.third],
    ['OT', p.overtime],
    ['SO', p.penalties],
  ]
    .filter(([, v]) => typeof v === 'string' && /^\d+-\d+$/u.test(v))
    .map(([k, v]) => {
      const [h, a] = String(v).split('-');
      return `${k} ${a}–${h}`;
    })
    .join(' · ');
}

function gameRow(g) {
  const li = el('li', 'game');
  const st = status(g);
  const away = g.teams?.away ?? {};
  const home = g.teams?.home ?? {};
  const as = Number(g.scores?.away);
  const hs = Number(g.scores?.home);
  const scored =
    g.scores?.home !== null &&
    g.scores?.away !== null &&
    Number.isFinite(as) &&
    Number.isFinite(hs);
  const done = ['FT', 'AOT', 'AP'].includes(String(g.status?.short));
  if (follows(away.name) || follows(home.name)) li.classList.add('me');
  const line = (t, score, other) => {
    const team = el('span', 'team');
    team.append(logo(t.logo), el('span', 'name', String(t.name ?? 'Team')));
    if (done && scored && score !== other) team.classList.add(score > other ? 'won' : 'lost');
    return [team, el('span', 'score', scored ? String(score) : '')];
  };
  li.append(
    ...line(away, as, hs),
    el('span', `status${st.live ? ' live' : ''}`, st.text),
    ...line(home, hs, as),
  );
  const detail = periods(g);
  if (detail) li.append(el('span', 'periods', detail));
  li.setAttribute(
    'aria-label',
    `${String(away.name ?? 'Away')} at ${String(home.name ?? 'Home')}${scored ? `, ${String(as)} to ${String(hs)}` : ''}, ${st.text}`,
  );
  return li;
}

function message(text) {
  return el('li', 'empty', text);
}

async function loadGames() {
  const league = leagueOf(dash.props);
  const shown = offset;
  const date = new Date(Date.now() + shown * DAY);
  $('day').textContent =
    `${shown === 0 ? 'Today' : shown === -1 ? 'Yesterday' : shown === 1 ? 'Tomorrow' : ''}${Math.abs(shown) <= 1 ? ', ' : ''}${dayFmt.format(date)}`;
  $('today').hidden = shown === 0;
  $('prev').disabled = shown <= -7;
  $('next').disabled = shown >= 7;
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const games = await get(
      `/games?league=${String(league.id)}&season=${String(seasonOf(date))}&date=${isoDay.format(date)}&timezone=${encodeURIComponent(zone)}`,
      shown < 0 ? 3600 : 900,
    );
    if (shown !== offset) return;
    const rows = games
      .filter((g) => g && g.teams)
      .sort((a, b) => {
        const pin =
          Number(follows(b.teams.home?.name) || follows(b.teams.away?.name)) -
          Number(follows(a.teams.home?.name) || follows(a.teams.away?.name));
        return pin || (Number(a.timestamp) || 0) - (Number(b.timestamp) || 0);
      });
    const name = rows[0]?.league?.name;
    $('title').textContent = typeof name === 'string' && name ? name : league.name;
    list.replaceChildren(
      ...(rows.length > 0 ? rows.map(gameRow) : [message('No games on this day.')]),
    );
    const live = rows.filter((g) => LIVE.has(String(g.status?.short))).length;
    note.classList.remove('error');
    note.textContent = `${live > 0 ? `${String(live)} live · ` : ''}Updated ${timeFmt.format(new Date())}`;
  } catch (err) {
    if (shown !== offset) return;
    list.replaceChildren(message('No games to show.'));
    note.textContent = failure(err);
    note.classList.add('error');
  }
}

function renderStandings() {
  const box = $('standings');
  const rows = groups.get(groupName) ?? [];
  if (rows.length === 0) {
    box.replaceChildren(el('p', 'empty', standingsMessage));
    return;
  }
  const head = el('div', 'row head');
  head.setAttribute('role', 'row');
  for (const [text, cls, label] of [
    ['#', 'pos', 'Position'],
    ['Team', 'tname', 'Team'],
    ['GP', 'num', 'Games played'],
    ['W', 'num', 'Wins'],
    ['L', 'num', 'Losses'],
    ['OTL', 'num', 'Overtime losses'],
    ['Goals', 'num wide', 'Goals for and against'],
    ['Form', 'form wide', 'Last five results'],
    ['Pts', 'num pts', 'Points'],
  ]) {
    const h = el('span', cls, text);
    h.setAttribute('role', 'columnheader');
    h.title = label;
    head.append(h);
  }
  const body = rows.map((r) => {
    const row = el('div', 'row');
    row.setAttribute('role', 'row');
    if (follows(r.name)) row.classList.add('me');
    const team = el('span', 'tname');
    team.append(logo(r.logo), el('span', 'name', r.name));
    if (r.description) team.title = r.description;
    const form = el('span', 'form wide');
    for (const ch of r.form.slice(-5)) {
      const f = el('span', 'f', ch);
      f.dataset.r = ch;
      form.append(f);
    }
    const cells = [
      el('span', 'pos', String(r.position || '–')),
      team,
      el('span', 'num', String(r.played)),
      el('span', 'num', String(r.wins)),
      el('span', 'num', String(r.losses)),
      el('span', 'num', String(r.otl)),
      el('span', 'num wide', `${String(r.gf)}–${String(r.ga)}`),
      form,
      el('span', 'num pts', String(r.points)),
    ];
    for (const c of cells) c.setAttribute('role', 'cell');
    row.append(...cells);
    if (r.playoff) row.classList.add('in');
    return row;
  });
  box.replaceChildren(head, ...body);
}

async function loadStandings() {
  const league = leagueOf(dash.props);
  try {
    const stages = await get(
      `/standings?league=${String(league.id)}&season=${String(seasonOf(new Date()))}`,
      3600,
    );
    const next = new Map();
    for (const stage of stages) {
      for (const r of Array.isArray(stage) ? stage : []) {
        if (!r || !r.team) continue;
        const name = String(r.group?.name ?? r.stage ?? 'Standings');
        const g = r.games ?? {};
        if (!next.has(name)) next.set(name, []);
        next.get(name).push({
          position: Number(r.position) || 0,
          name: String(r.team.name ?? 'Team'),
          logo: r.team.logo,
          played: Number(g.played) || 0,
          wins: (Number(g.win?.total) || 0) + (Number(g.win_overtime?.total) || 0),
          losses: Number(g.lose?.total) || 0,
          otl: Number(g.lose_overtime?.total) || 0,
          gf: Number(r.goals?.for) || 0,
          ga: Number(r.goals?.against) || 0,
          points: Number(r.points) || 0,
          form: typeof r.form === 'string' ? r.form.replace(/[^WLDO]/gu, '') : '',
          description: typeof r.description === 'string' ? r.description : '',
          playoff: typeof r.description === 'string' && /play ?offs?/iu.test(r.description),
        });
      }
    }
    for (const rows of next.values()) rows.sort((a, b) => (a.position || 99) - (b.position || 99));
    groups = next;
    standingsMessage = 'No standings for this season yet.';
    const names = [...groups.keys()];
    if (!groups.has(groupName)) {
      groupName = names.find((n) => groups.get(n).some((r) => follows(r.name))) ?? names[0] ?? '';
    }
    groupSelect.replaceChildren(
      ...names.map((n) => {
        const o = document.createElement('option');
        o.value = n;
        o.textContent = n;
        return o;
      }),
    );
    groupSelect.value = groupName;
    groupSelect.disabled = names.length < 2;
  } catch (err) {
    groups = new Map();
    standingsMessage = failure(err);
  }
  renderStandings();
}

function showTab(name) {
  tab = name;
  for (const [n, button] of Object.entries(tabs))
    button.setAttribute('aria-selected', String(n === tab));
  $('games').hidden = tab !== 'games';
  $('table').hidden = tab !== 'table';
}

function move(by) {
  offset = by === 0 ? 0 : Math.max(-7, Math.min(7, offset + by));
  list.replaceChildren(message('Loading…'));
  void loadGames();
}

tabs.games.addEventListener('click', () => showTab('games'));
tabs.table.addEventListener('click', () => showTab('table'));
$('prev').addEventListener('click', () => move(-1));
$('next').addEventListener('click', () => move(1));
$('today').addEventListener('click', () => move(0));
groupSelect.addEventListener('change', () => {
  groupName = String(groupSelect.value);
  renderStandings();
});

showTab('games');
renderStandings();
dash.refresh(1800, loadGames);
dash.refresh(21600, loadStandings);
dash.onProps((props) => {
  const key = `${String(leagueOf(props).id)}`;
  if (key !== leagueKey) groupName = '';
  leagueKey = key;
  void loadGames();
  void loadStandings();
});
leagueKey = String(leagueOf(dash.props).id);
