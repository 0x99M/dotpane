// A football competition from football-data.org: the table (overall, home, away), each matchday's
// fixtures and results, the top scorers, and a card for your team. Standings and matches every
// 10 minutes, scorers every 30 minutes.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const API = 'https://api.football-data.org/v4/competitions';
const HEADERS = { 'X-Auth-Token': '{{secrets.FOOTBALL_DATA_KEY}}' };

/** Competition label → football-data.org code (all on the free plan). */
const CODES = {
  'Premier League (England)': 'PL',
  'Championship (England)': 'ELC',
  'Bundesliga (Germany)': 'BL1',
  'Serie A (Italy)': 'SA',
  'La Liga (Spain)': 'PD',
  'Ligue 1 (France)': 'FL1',
  'Eredivisie (Netherlands)': 'DED',
  'Primeira Liga (Portugal)': 'PPL',
  'Série A (Brazil)': 'BSA',
  'Champions League': 'CL',
  'European Championship': 'EC',
  'World Cup': 'WC',
};
const LIVE = new Set(['IN_PLAY', 'PAUSED', 'EXTRA_TIME', 'PENALTY_SHOOTOUT']);
const DONE = new Set(['FINISHED', 'AWARDED']);
const OFF = { POSTPONED: 'Postp.', SUSPENDED: 'Susp.', CANCELLED: 'Canc.' };

const state = {
  code: '',
  tab: 'table',
  kind: 'TOTAL',
  /** @type {any[]} */ standings: [],
  /** @type {any[]} */ matches: [],
  /** @type {any[]} */ scorers: [],
  scorersAt: 0,
  round: 0,
  current: 0,
  rounds: /** @type {number[]} */ ([]),
  onlyMine: false,
  wanted: '',
  errors: /** @type {string[]} */ ([]),
};

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const signed = (n) => (n > 0 ? `+${String(n)}` : String(n));
const crestUrl = (u) => (typeof u === 'string' && u.startsWith('https://') ? u : '');
const teamName = (t) => String(t?.shortName ?? t?.name ?? 'TBC');
const dayFmt = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });

function isMine(team) {
  if (!state.wanted || !team) return false;
  const w = state.wanted.toLowerCase();
  return [team.tla, team.shortName, team.name].some(
    (v) => typeof v === 'string' && v.toLowerCase() === w,
  );
}

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function crest(team) {
  const url = crestUrl(team?.crest);
  if (!url) return null;
  const img = /** @type {HTMLImageElement} */ (el('img', 'crest'));
  img.src = url;
  img.alt = '';
  return img;
}

function formDots(form) {
  const span = el('span', 'dots');
  const results = String(form ?? '')
    .split(',')
    .filter((r) => r === 'W' || r === 'D' || r === 'L')
    .slice(-5);
  for (const r of results) span.append(el('span', r, r));
  span.setAttribute('aria-label', results.length ? `Last results ${results.join(' ')}` : 'No form');
  return span;
}

/* ---------- Table ---------- */

function renderTable() {
  for (const b of document.querySelectorAll('.seg button'))
    b.setAttribute(
      'aria-pressed',
      String(/** @type {HTMLElement} */ (b).dataset.kind === state.kind),
    );
  const tables = state.standings.filter((s) => s.type === state.kind);
  const out = [];
  for (const t of tables) {
    if (tables.length > 1 && t.group) {
      const tr = el('tr', 'group');
      const td = /** @type {HTMLTableCellElement} */ (
        el('td', '', String(t.group).replace(/_/gu, ' ').toLowerCase())
      );
      td.colSpan = 11;
      tr.append(td);
      out.push(tr);
    }
    for (const e of t.table) {
      const tr = el('tr', isMine(e.team) ? 'mine' : '');
      const club = el('td', 'club');
      const img = crest(e.team);
      if (img) club.append(img);
      club.append(teamName(e.team));
      club.title = String(e.team?.name ?? '');
      const form = el('td', 'wide');
      form.append(formDots(e.form));
      tr.append(
        el('td', 'pos', String(num(e.position))),
        club,
        el('td', 'num', String(num(e.playedGames))),
        el('td', 'num', String(num(e.won))),
        el('td', 'num', String(num(e.draw))),
        el('td', 'num', String(num(e.lost))),
        el('td', 'num wide', String(num(e.goalsFor))),
        el('td', 'num wide', String(num(e.goalsAgainst))),
        el('td', 'num', signed(num(e.goalDifference))),
        el('td', 'num pts', String(num(e.points))),
        form,
      );
      out.push(tr);
    }
  }
  $('table-rows').replaceChildren(...out);
  if (out.length === 0 && state.standings.length === 0 && state.errors.length === 0)
    note('No table for this competition right now.');
}

/* ---------- Matches ---------- */

function scoreBox(m) {
  const box = el('span', 'score');
  const h = m.score?.fullTime?.home;
  const a = m.score?.fullTime?.away;
  const has = Number.isFinite(h) && Number.isFinite(a);
  const when = Date.parse(m.utcDate);
  if (LIVE.has(m.status)) {
    box.classList.add('live');
    box.textContent = has ? `${String(h)}–${String(a)}` : 'Live';
    box.title = 'Live';
  } else if (DONE.has(m.status) && has) {
    box.textContent = `${String(h)}–${String(a)}`;
  } else if (OFF[m.status]) {
    box.classList.add('later');
    box.textContent = OFF[m.status];
  } else {
    box.classList.add('later');
    box.textContent = Number.isFinite(when) ? timeFmt.format(when) : 'TBC';
  }
  return box;
}

function matchRow(m, showRound) {
  const li = el('li', `match${isMine(m.homeTeam) || isMine(m.awayTeam) ? ' mine' : ''}`);
  const home = el('span', 'home');
  const away = el('span', 'away');
  home.append(teamName(m.homeTeam));
  const hc = crest(m.homeTeam);
  if (hc) home.prepend(hc);
  const ac = crest(m.awayTeam);
  away.append(teamName(m.awayTeam));
  if (ac) away.prepend(ac);
  if (m.score?.winner === 'HOME_TEAM') home.classList.add('won');
  if (m.score?.winner === 'AWAY_TEAM') away.classList.add('won');
  const box = scoreBox(m);
  if (showRound && num(m.matchday) > 0) box.title = `Matchday ${String(m.matchday)}`;
  li.append(home, box, away);
  return li;
}

function renderMatches() {
  const list = $('match-list');
  const mine = state.onlyMine && state.wanted;
  $('only-mine').checked = state.onlyMine;
  $('only-mine').disabled = !state.wanted;
  const shown = mine
    ? state.matches.filter((m) => isMine(m.homeTeam) || isMine(m.awayTeam))
    : state.matches.filter((m) => num(m.matchday) === state.round);
  const i = state.rounds.indexOf(state.round);
  $('prev').disabled = Boolean(mine) || i <= 0;
  $('next').disabled = Boolean(mine) || i < 0 || i >= state.rounds.length - 1;
  $('round').textContent = mine
    ? `${state.wanted}'s season`
    : state.round > 0
      ? `Matchday ${String(state.round)}`
      : 'Matches';
  const out = [];
  let lastDay = '';
  for (const m of shown) {
    const when = Date.parse(m.utcDate);
    const day = Number.isFinite(when) ? dayFmt.format(when) : 'Date to be confirmed';
    if (day !== lastDay) {
      out.push(el('li', 'day', day));
      lastDay = day;
    }
    out.push(matchRow(m, Boolean(mine)));
  }
  if (out.length === 0) out.push(el('li', 'day', mine ? 'No games for your team.' : 'No games.'));
  list.replaceChildren(...out);
  if (mine) {
    const next = list.querySelector('.score.later, .score.live');
    if (next && typeof next.scrollIntoView === 'function') next.scrollIntoView({ block: 'center' });
  }
}

function pickRound() {
  state.rounds = [...new Set(state.matches.map((m) => num(m.matchday)).filter((d) => d > 0))].sort(
    (a, b) => a - b,
  );
  if (state.rounds.includes(state.round)) return;
  const live = state.matches.find((m) => LIVE.has(m.status));
  const upcoming = state.matches.find((m) => !DONE.has(m.status) && num(m.matchday) > 0);
  state.round =
    num(live?.matchday) ||
    (state.rounds.includes(state.current) ? state.current : 0) ||
    num(upcoming?.matchday) ||
    state.rounds[state.rounds.length - 1] ||
    0;
}

/* ---------- Scorers ---------- */

function renderScorers() {
  const top = num(state.scorers[0]?.goals) || 1;
  const out = state.scorers.slice(0, 10).map((s, i) => {
    const li = el('li', isMine(s.team) ? 'mine' : '');
    const who = el('span', 'who', String(s.player?.name ?? 'Unknown'));
    const team = el('small', '', ` · ${teamName(s.team)}`);
    who.append(team);
    const goals = el('span', 'goals', String(num(s.goals)));
    goals.setAttribute('aria-label', `${String(num(s.goals))} goals`);
    const meter = el('span', 'meter');
    const fill = el('span');
    fill.style.width = `${String(Math.round((num(s.goals) / top) * 100))}%`;
    meter.append(fill);
    const extra = el(
      'span',
      'extra',
      `${String(num(s.assists))} ast · ${String(num(s.penalties))} pen`,
    );
    li.append(el('span', 'rank', String(i + 1)), who, goals, meter, extra);
    return li;
  });
  if (out.length === 0) out.push(el('li', '', 'No scorers yet this season.'));
  $('scorer-list').replaceChildren(...out);
}

/* ---------- Your team ---------- */

function renderCard() {
  const total = state.standings.find((s) => s.type === 'TOTAL');
  const entry = (total?.table ?? []).find((e) => isMine(e.team));
  $('card').hidden = !entry;
  if (!entry) return;
  $('card-name').textContent = String(entry.team?.name ?? teamName(entry.team));
  const url = crestUrl(entry.team?.crest);
  $('card-crest').hidden = !url;
  if (url) $('card-crest').src = url;
  $('card-pos').textContent = `${String(num(entry.position))}${suffix(num(entry.position))}`;
  $('card-pts').textContent =
    `${String(num(entry.points))} pts · ${String(num(entry.playedGames))} played`;
  $('card-form').replaceChildren(...formDots(entry.form).childNodes);
  const theirs = state.matches.filter((m) => isMine(m.homeTeam) || isMine(m.awayTeam));
  const last = theirs.filter((m) => DONE.has(m.status)).at(-1);
  const next = theirs.find((m) => !DONE.has(m.status) && !OFF[m.status]);
  $('card-last').textContent = last
    ? `${teamName(last.homeTeam)} ${String(num(last.score?.fullTime?.home))}–${String(num(last.score?.fullTime?.away))} ${teamName(last.awayTeam)}`
    : '—';
  const when = next ? Date.parse(next.utcDate) : NaN;
  $('card-next').textContent = next
    ? `${isMine(next.homeTeam) ? `vs ${teamName(next.awayTeam)}` : `at ${teamName(next.homeTeam)}`}${
        LIVE.has(next.status)
          ? ' · live now'
          : Number.isFinite(when)
            ? ` · ${dayFmt.format(when)} ${timeFmt.format(when)}`
            : ''
      }`
    : '—';
  const rec = (kind) => {
    const e = (state.standings.find((s) => s.type === kind)?.table ?? []).find((x) =>
      isMine(x.team),
    );
    return e ? `${String(num(e.won))}-${String(num(e.draw))}-${String(num(e.lost))}` : '—';
  };
  $('card-split').textContent = `${rec('HOME')} · ${rec('AWAY')}`;
}

function suffix(n) {
  const t = n % 100;
  if (t >= 11 && t <= 13) return 'th';
  return ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
}

/* ---------- Loading ---------- */

function note(text) {
  $('note').textContent = text;
  $('note').hidden = text === '';
}

function failure(what, status) {
  if (status === 400 || status === 403)
    return `football-data.org answered ${String(status)} for the ${what} — check the token and that your plan covers this competition.`;
  if (status === 404) return `No ${what} for this competition right now.`;
  if (status === 429) return 'football-data.org says too many requests — this updates shortly.';
  return `football-data.org answered ${String(status)} for the ${what}.`;
}

async function get(path, what, cache) {
  try {
    const res = await dash.fetch(`${API}/${state.code}/${path}`, { headers: HEADERS, cache });
    if (!res.ok) {
      state.errors.push(failure(what, res.status));
      return null;
    }
    return /** @type {any} */ (await res.json());
  } catch (err) {
    state.errors.push(`Couldn't reach football-data.org (${String(err?.code ?? 'error')}).`);
    return null;
  }
}

function render() {
  for (const b of document.querySelectorAll('[role=tab]')) {
    const name = /** @type {HTMLElement} */ (b).dataset.tab;
    b.setAttribute('aria-selected', String(name === state.tab));
    $(`view-${String(name)}`).hidden = name !== state.tab;
  }
  renderTable();
  renderMatches();
  renderScorers();
  renderCard();
}

async function load() {
  const label = String(dash.props.competition ?? '');
  const code = CODES[label] ?? 'PL';
  if (code !== state.code) {
    state.code = code;
    state.standings = [];
    state.matches = [];
    state.scorers = [];
    state.scorersAt = 0;
    state.round = 0;
  }
  state.wanted = String(dash.props.team ?? '').trim();
  state.errors = [];
  $('name').textContent = CODES[label] ? label : 'Premier League (England)';

  const standings = await get('standings', 'table', 300);
  if (standings) {
    state.standings = (Array.isArray(standings.standings) ? standings.standings : []).filter(
      (s) => s && Array.isArray(s.table),
    );
    if (standings.competition?.name) $('name').textContent = String(standings.competition.name);
    const url = crestUrl(standings.competition?.emblem);
    $('emblem').hidden = !url;
    if (url) $('emblem').src = url;
    state.current = num(standings.season?.currentMatchday);
    const start = String(standings.season?.startDate ?? '').slice(0, 4);
    const end = String(standings.season?.endDate ?? '').slice(0, 4);
    $('season').textContent = [
      start && end ? (start === end ? start : `${start}/${end.slice(2)}`) : '',
      state.current > 0 ? `Matchday ${String(state.current)}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }
  const matches = await get('matches', 'matches', 300);
  if (matches) {
    state.matches = (Array.isArray(matches.matches) ? matches.matches : [])
      .filter((m) => m && m.homeTeam && m.awayTeam)
      .sort((a, b) => (Date.parse(a.utcDate) || 0) - (Date.parse(b.utcDate) || 0));
    pickRound();
  }
  if (Date.now() - state.scorersAt > 1800000) {
    const scorers = await get('scorers?limit=10', 'scorers', 1800);
    if (scorers) {
      state.scorers = Array.isArray(scorers.scorers) ? scorers.scorers : [];
      state.scorersAt = Date.now();
    }
  }
  note(
    state.errors[0] ??
      `Updated ${new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(new Date())}`,
  );
  render();
}

for (const b of document.querySelectorAll('[role=tab]'))
  b.addEventListener('click', () => {
    state.tab = String(/** @type {HTMLElement} */ (b).dataset.tab);
    render();
  });
for (const b of document.querySelectorAll('.seg button'))
  b.addEventListener('click', () => {
    state.kind = String(/** @type {HTMLElement} */ (b).dataset.kind);
    renderTable();
  });
$('prev').addEventListener('click', () => {
  const i = state.rounds.indexOf(state.round);
  if (i > 0) state.round = state.rounds[i - 1];
  renderMatches();
});
$('next').addEventListener('click', () => {
  const i = state.rounds.indexOf(state.round);
  if (i >= 0 && i < state.rounds.length - 1) state.round = state.rounds[i + 1];
  renderMatches();
});
$('only-mine').addEventListener('change', () => {
  state.onlyMine = $('only-mine').checked;
  renderMatches();
});

dash.refresh(600, load);
dash.onProps(load);
