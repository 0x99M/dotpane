// One esports game from PandaScore: running and upcoming matches every 10 minutes, results and
// tournaments every 30, standings when a tournament is opened. Can follow a single team.
const list = document.getElementById('list');
const empty = document.getElementById('empty');
const note = document.getElementById('note');
const title = document.getElementById('title');
const tabs = {
  next: document.getElementById('tab-next'),
  results: document.getElementById('tab-results'),
  tournaments: document.getElementById('tab-tournaments'),
};

const API = 'https://api.pandascore.co';
const HEADERS = {
  accept: 'application/json',
  authorization: 'Bearer {{secrets.PANDASCORE_TOKEN}}',
};
const GAMES = {
  'League of Legends': 'lol',
  'Counter-Strike': 'csgo',
  'Dota 2': 'dota2',
  Valorant: 'valorant',
  'Rocket League': 'rl',
  Overwatch: 'ow',
  'Rainbow Six Siege': 'r6siege',
  'Call of Duty': 'codmw',
  PUBG: 'pubg',
  'Mobile Legends': 'mlbb',
  'EA Sports FC': 'fifa',
};
const TIERS = { 'All tiers': '', 'S and A': 'sa', 'S, A and B': 'sab' };

const timeFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const dateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

let tab = 'next';
let data = { running: [], upcoming: [], past: [], tours: [] };
let loaded = { matches: false, slow: false };
let runs = 0;
let key = '';
/** Team look-ups by "game|name", so the IDs are fetched once per setting. */
const teamIds = new Map();
/** Standings by tournament id, and which tournaments are open. */
const standings = new Map();
const open = new Set();

function dayLabel(date) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const days = Math.floor((date.getTime() - start.getTime()) / 86400000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  return dayFmt.format(date);
}

const dateOf = (m) => new Date(m.scheduled_at ?? m.begin_at ?? '');

function format(m) {
  const n = Number(m.number_of_games);
  if (!(n > 0)) return '';
  if (m.match_type === 'best_of') return `Bo${String(n)}`;
  if (m.match_type === 'first_to') return `First to ${String(n)}`;
  return `${String(n)} ${n === 1 ? 'game' : 'games'}`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function team(opponent, lost) {
  const wrap = el('span', lost ? 'team lost' : 'team');
  const o = opponent?.opponent;
  const url =
    typeof o?.image_url === 'string' && o.image_url.startsWith('https://') ? o.image_url : '';
  if (url) {
    const img = document.createElement('img');
    img.src = url;
    img.alt = '';
    img.loading = 'lazy';
    wrap.append(img);
  } else wrap.append(el('i'));
  const name = el('span', '', String(o?.acronym || o?.name || 'TBD'));
  if (o?.name) name.title = String(o.name);
  wrap.append(name);
  return wrap;
}

function scoreOf(m, opponent) {
  const id = opponent?.opponent?.id;
  const r = (Array.isArray(m.results) ? m.results : []).find((x) => x?.team_id === id);
  return Number.isFinite(Number(r?.score)) ? Number(r.score) : 0;
}

function tierChip(tier) {
  const t = String(tier ?? '');
  if (!/^[sabcd]$/u.test(t)) return null;
  const chip = el('span', 'tier', `Tier ${t.toUpperCase()}`);
  chip.dataset.tier = t;
  return chip;
}

function stream(m) {
  const streams = Array.isArray(m.streams_list) ? m.streams_list : [];
  const best = streams.find((s) => s?.main) ?? streams[0];
  const url = String(best?.raw_url ?? '');
  return url.startsWith('https://') ? url : '';
}

function matchRow(m, kind) {
  const li = el('li', 'match');
  const at = dateOf(m);
  const when = el('span', 'when');
  const ok = Number.isFinite(at.getTime());
  when.append(
    el('b', '', ok ? timeFmt.format(at) : 'TBD'),
    el('span', '', kind === 'running' ? 'Started' : ''),
  );
  const ops = Array.isArray(m.opponents) ? m.opponents : [];
  const teams = el('span', 'teams');
  const winner = m.winner_id;
  const lostA = kind === 'past' && winner != null && ops[0]?.opponent?.id !== winner;
  const lostB = kind === 'past' && winner != null && ops[1]?.opponent?.id !== winner;
  const middle =
    kind === 'upcoming'
      ? el('span', 'vs', 'vs')
      : el('span', 'score', `${String(scoreOf(m, ops[0]))}–${String(scoreOf(m, ops[1]))}`);
  teams.append(team(ops[0], lostA), middle, team(ops[1], lostB));

  const meta = el('span', 'meta');
  meta.append(el('span', '', [m.league?.name, m.tournament?.name].filter(Boolean).join(' · ')));
  const fmt = format(m);
  if (fmt) meta.append(el('span', 'fmt', fmt));
  const chip = tierChip(m.tournament?.tier);
  if (chip) meta.append(chip);
  if (kind === 'past' && m.forfeit) meta.append(el('span', 'fmt', 'Forfeit'));
  const body = el('span', 'body');
  body.append(teams, meta);

  const side = el('span', '');
  if (kind === 'running') {
    side.append(el('span', 'live', 'LIVE'));
    const url = stream(m);
    if (url) {
      const watch = el('button', 'small', 'Watch');
      watch.type = 'button';
      watch.style.marginLeft = '6px';
      watch.setAttribute('aria-label', 'Watch the stream');
      watch.addEventListener('click', () => void dash.openLink(url));
      side.append(watch);
    }
  }
  li.append(when, body, side);
  return li;
}

function withDays(matches, kind) {
  const out = [];
  let last = '';
  for (const m of matches) {
    const at = dateOf(m);
    const label = Number.isFinite(at.getTime()) ? dayLabel(at) : 'Date to be set';
    if (label !== last) {
      out.push(el('li', 'day', label));
      last = label;
    }
    out.push(matchRow(m, kind));
  }
  return out;
}

function standingsBox(id) {
  const box = el('div', 'standings');
  const rows = standings.get(id);
  if (rows === undefined) {
    box.textContent = 'Loading standings…';
    return box;
  }
  if (typeof rows === 'string' || rows.length === 0) {
    box.textContent = typeof rows === 'string' ? rows : 'No standings yet.';
    return box;
  }
  const groups = rows.some((r) => Number.isFinite(Number(r.wins)));
  const table = document.createElement('table');
  const head = document.createElement('tr');
  for (const h of groups ? ['#', 'Team', 'W', 'L', 'Games'] : ['#', 'Team'])
    head.append(el('th', '', h));
  table.append(head);
  for (const r of rows.slice(0, 16)) {
    const tr = document.createElement('tr');
    tr.append(
      el('td', '', String(r.rank ?? '')),
      el('td', '', String(r.team?.name ?? r.team?.acronym ?? 'TBD')),
    );
    if (groups)
      tr.append(
        el('td', '', String(Number(r.wins) || 0)),
        el('td', '', String(Number(r.losses) || 0)),
        el('td', '', `${String(Number(r.game_wins) || 0)}–${String(Number(r.game_losses) || 0)}`),
      );
    table.append(tr);
  }
  box.append(table);
  return box;
}

function tourRow(t) {
  const li = el('li', 'tour');
  const body = el('span', 'body');
  body.append(
    el('span', 'name', [t.league?.name, t.serie?.full_name, t.name].filter(Boolean).join(' · ')),
  );
  const meta = el('span', 'meta');
  const begin = new Date(t.begin_at ?? '');
  const end = new Date(t.end_at ?? '');
  const now = Date.now();
  const when =
    Number.isFinite(begin.getTime()) && begin.getTime() > now
      ? `Starts ${dateFmt.format(begin)}`
      : Number.isFinite(end.getTime())
        ? `Ends ${dateFmt.format(end)}`
        : 'Running';
  const teams = Array.isArray(t.teams) ? t.teams.length : 0;
  meta.append(
    el(
      'span',
      '',
      [when, t.region, t.prizepool, teams > 0 ? `${String(teams)} teams` : '']
        .filter(Boolean)
        .join(' · '),
    ),
  );
  const chip = tierChip(t.tier);
  if (chip) meta.append(chip);
  body.append(meta);
  const id = Number(t.id);
  const button = el('button', 'small', open.has(id) ? 'Hide' : 'Standings');
  button.type = 'button';
  button.setAttribute('aria-expanded', String(open.has(id)));
  button.addEventListener('click', () => {
    if (open.has(id)) {
      open.delete(id);
      // A failed load is tried again the next time the tournament is opened.
      if (typeof standings.get(id) === 'string') standings.delete(id);
    } else {
      open.add(id);
      if (!standings.has(id)) void loadStandings(id);
    }
    render();
  });
  li.append(body, button);
  if (open.has(id)) li.append(standingsBox(id));
  return li;
}

function render() {
  const counts = {
    next: data.running.length + data.upcoming.length,
    results: data.past.length,
    tournaments: data.tours.length,
  };
  const names = { next: 'Live and next', results: 'Results', tournaments: 'Tournaments' };
  const ready = { next: loaded.matches, results: loaded.slow, tournaments: loaded.slow };
  for (const [name, button] of Object.entries(tabs)) {
    button.setAttribute('aria-selected', String(name === tab));
    button.textContent = `${names[name]}${ready[name] ? ` · ${String(counts[name])}` : ''}`;
  }
  list.setAttribute('aria-labelledby', tabs[tab].id);
  const rows =
    tab === 'next'
      ? [
          ...(data.running.length > 0 ? [el('li', 'day', 'Live now')] : []),
          ...data.running.map((m) => matchRow(m, 'running')),
          ...withDays(data.upcoming, 'upcoming'),
        ]
      : tab === 'results'
        ? withDays(data.past, 'past')
        : data.tours.map(tourRow);
  list.replaceChildren(...rows);
  if (ready[tab] && rows.length === 0) {
    empty.hidden = false;
    empty.textContent =
      tab === 'tournaments'
        ? 'No running or upcoming tournaments.'
        : tab === 'results'
          ? 'No recent results.'
          : 'No live or upcoming matches.';
  } else if (!empty.dataset.error) empty.hidden = true;
}

function fail(message) {
  empty.hidden = false;
  empty.textContent = message;
  empty.dataset.error = '1';
}

function problem(status) {
  if (status === 401 || status === 403)
    return `PandaScore answered ${String(status)} — check the token.`;
  if (status === 429) return 'PandaScore limit reached — try again soon.';
  return `PandaScore answered ${String(status)}.`;
}

async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS, ...(cache ? { cache } : {}) });
  if (!res.ok) throw Object.assign(new Error('upstream'), { status: res.status });
  /** @type {any} */
  const body = await res.json();
  return Array.isArray(body) ? body : [];
}

function settings() {
  const name = String(dash.props.game ?? '');
  const game = name in GAMES ? name : 'League of Legends';
  return {
    game,
    slug: GAMES[game],
    team: String(dash.props.team ?? '')
      .trim()
      .slice(0, 40),
    tiers: TIERS[String(dash.props.tiers ?? '')] ?? '',
  };
}

/** Looks the team up once by name, then by acronym, and returns up to 10 team ids. */
async function idsFor(slug, team) {
  const id = `${slug}|${team.toLowerCase()}`;
  if (teamIds.has(id)) return teamIds.get(id);
  const q = encodeURIComponent(team);
  let found = await get(`/${slug}/teams?search[name]=${q}&page[size]=10`, 3600);
  if (found.length === 0)
    found = await get(`/${slug}/teams?search[acronym]=${q}&page[size]=10`, 3600);
  const ids = found.map((t) => Number(t?.id)).filter((n) => Number.isInteger(n) && n > 0);
  teamIds.set(id, ids);
  return ids;
}

const keepTier = (tiers) => (t) => tiers === '' || tiers.includes(String(t ?? ''));
const isMatch = (m) => m && typeof m.id === 'number';

async function load() {
  const s = settings();
  const nextKey = `${s.slug}|${s.team}|${s.tiers}`;
  if (nextKey !== key) {
    key = nextKey;
    runs = 0;
    data = { running: [], upcoming: [], past: [], tours: [] };
    loaded = { matches: false, slow: false };
    open.clear();
  }
  title.textContent = s.team ? `${s.game} · ${s.team}` : `${s.game} esports`;
  delete empty.dataset.error;
  try {
    let filter = '';
    if (s.team) {
      const ids = await idsFor(s.slug, s.team);
      if (ids.length === 0) {
        fail(`PandaScore knows no ${s.game} team called “${s.team}”.`);
        return;
      }
      filter = `&filter[opponent_id]=${ids.join(',')}`;
    }
    const tier = keepTier(s.tiers);
    const slow = runs % 3 === 0;
    runs += 1;
    const [running, upcoming] = await Promise.all([
      get(`/${s.slug}/matches/running?sort=begin_at&page[size]=20${filter}`),
      get(`/${s.slug}/matches/upcoming?sort=scheduled_at&page[size]=50${filter}`),
    ]);
    data.running = running.filter(isMatch).filter((m) => tier(m.tournament?.tier));
    data.upcoming = upcoming
      .filter(isMatch)
      .filter((m) => tier(m.tournament?.tier))
      .slice(0, 30);
    loaded.matches = true;
    if (slow) {
      const [past, tRunning, tUpcoming] = await Promise.all([
        get(`/${s.slug}/matches/past?sort=-end_at&page[size]=40${filter}`),
        get(`/${s.slug}/tournaments/running?sort=end_at&page[size]=30`),
        get(`/${s.slug}/tournaments/upcoming?sort=begin_at&page[size]=20`),
      ]);
      data.past = past
        .filter(isMatch)
        .filter((m) => m.status === 'finished' || m.status === 'canceled')
        .filter((m) => tier(m.tournament?.tier))
        .slice(0, 30);
      const want = new Set(filter ? await idsFor(s.slug, s.team) : []);
      data.tours = [...tRunning, ...tUpcoming]
        .filter((t) => t && typeof t.id === 'number')
        .filter((t) => tier(t.tier))
        .filter(
          (t) =>
            want.size === 0 ||
            (Array.isArray(t.teams) && t.teams.some((x) => want.has(Number(x?.id)))),
        );
      loaded.slow = true;
    }
    note.textContent = `Updated ${timeFmt.format(new Date())}`;
    render();
  } catch (err) {
    render();
    if (err?.status) fail(problem(err.status));
    else
      fail(
        err?.code === 'PROXY_SECRET_NOT_BOUND'
          ? 'Add your PandaScore token in settings.'
          : `Couldn't reach PandaScore (${String(err?.code ?? 'error')}).`,
      );
  }
}

async function loadStandings(id) {
  try {
    const rows = await get(`/tournaments/${String(id)}/standings?page[size]=50`, 600);
    standings.set(
      id,
      rows
        .filter((r) => r && r.team)
        .sort((a, b) => (Number(a.rank) || 99) - (Number(b.rank) || 99)),
    );
  } catch (err) {
    standings.set(
      id,
      err?.status
        ? problem(err.status)
        : `Couldn't load standings (${String(err?.code ?? 'error')}).`,
    );
  }
  render();
}

for (const [name, button] of Object.entries(tabs))
  button.addEventListener('click', () => {
    tab = name;
    render();
  });

render();
dash.refresh(600, load);
dash.onProps(load);
