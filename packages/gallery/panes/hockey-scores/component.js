// Today's ice hockey games in one league from API-Sports, with the user's own key, every 30
// minutes: both teams, the score, and the live period, Final or the local start time.
const API = 'https://v1.hockey.api-sports.io';
const LEAGUES = { NHL: 57, KHL: 35, OHL: 3 };
const LIVE = new Set(['P1', 'P2', 'P3', 'OT', 'PT', 'BT']);
const PERIOD = { P1: '1st', P2: '2nd', P3: '3rd', OT: 'OT', PT: 'SO', BT: 'Break' };
const list = document.getElementById('list');
const title = document.getElementById('title');
const summary = document.getElementById('summary');
const note = document.getElementById('note');

/** The league id: the typed one, else the one picked from the list. */
function leagueOf(props) {
  const typed = Math.trunc(Number(props.leagueId));
  if (typed > 0) return { id: typed, name: `League ${String(typed)}` };
  const name = String(props.league);
  return LEAGUES[name] ? { id: LEAGUES[name], name } : { id: 57, name: 'NHL' };
}

/** Hockey seasons run across new year; API-Sports names them by the year they start. */
function seasonOf(now) {
  return now.getMonth() >= 7 ? now.getFullYear() : now.getFullYear() - 1;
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

function show(message, isError) {
  note.textContent = message;
  note.classList.toggle('error', isError === true);
}

function cell(className, text) {
  const span = document.createElement('span');
  span.className = className;
  span.textContent = text;
  return span;
}

const timeFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });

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

function gameRow(g) {
  const li = document.createElement('li');
  const st = status(g);
  const home = Number(g.scores?.home);
  const away = Number(g.scores?.away);
  const scored =
    g.scores?.home !== null &&
    g.scores?.away !== null &&
    Number.isFinite(home) &&
    Number.isFinite(away);
  const done = ['FT', 'AOT', 'AP'].includes(String(g.status?.short));
  const awayTeam = cell('team', String(g.teams?.away?.name ?? 'Away'));
  const homeTeam = cell('team', String(g.teams?.home?.name ?? 'Home'));
  const awayScore = cell('score', scored ? String(away) : '');
  const homeScore = cell('score', scored ? String(home) : '');
  if (done && scored && home !== away) {
    const [win, lose] = home > away ? [homeTeam, awayTeam] : [awayTeam, homeTeam];
    win.classList.add('won');
    lose.classList.add('lost');
  }
  const state = cell(`status${st.live ? ' live' : ''}`, st.text);
  li.append(awayTeam, awayScore, state, homeTeam, homeScore);
  li.setAttribute(
    'aria-label',
    `${awayTeam.textContent} at ${homeTeam.textContent}${scored ? `, ${String(away)} to ${String(home)}` : ''}, ${st.text}`,
  );
  return li;
}

async function load() {
  const league = leagueOf(dash.props);
  const now = new Date();
  const day = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  title.textContent = `${league.name} · today`;
  try {
    const res = await dash.fetch(
      `${API}/games?league=${String(league.id)}&season=${String(seasonOf(now))}&date=${day}&timezone=${encodeURIComponent(zone)}`,
      { headers: { 'x-apisports-key': '{{secrets.API_SPORTS_KEY}}' }, cache: 900 },
    );
    if (!res.ok) {
      const hint = res.status === 401 || res.status === 403 ? ' — check the key' : '';
      show(`API-Sports answered ${String(res.status)}${hint}.`, true);
      return;
    }
    /** @type {any} */
    const body = await res.json();
    const problem = apiError(body);
    if (problem) {
      list.replaceChildren();
      summary.textContent = '';
      show(problem, true);
      return;
    }
    const games = (Array.isArray(body.response) ? body.response : [])
      .filter((g) => g && g.teams)
      .sort((a, b) => (Number(a.timestamp) || 0) - (Number(b.timestamp) || 0));
    const name = games[0]?.league?.name;
    if (typeof name === 'string' && name) title.textContent = `${name} · today`;
    const live = games.filter((g) => LIVE.has(String(g.status?.short))).length;
    summary.textContent =
      games.length === 0
        ? ''
        : live > 0
          ? `${String(live)} live`
          : `${String(games.length)} ${games.length === 1 ? 'game' : 'games'}`;
    if (games.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No games today.';
      list.replaceChildren(li);
    } else list.replaceChildren(...games.map(gameRow));
    show(`Updated ${timeFmt.format(now)}`);
  } catch (err) {
    show(`Couldn't reach API-Sports (${String(err?.code ?? 'error')}).`, true);
  }
}

dash.refresh(1800, load);
dash.onProps(load);
