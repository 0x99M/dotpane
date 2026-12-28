// A Formula 1 season from API-Sports with the user's own key: drivers' and constructors'
// standings and the race calendar every 2 hours, and the result of any finished race on demand.
const API = 'https://v1.formula-1.api-sports.io';
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const list = $('list');
const note = $('note');
const strip = $('strip');
const raceHead = $('race-head');
const tabs = { drivers: $('tab-drivers'), teams: $('tab-teams'), race: $('tab-race') };

let tab = 'drivers';
let season = 0;
let state = { drivers: [], teams: [], races: [] };
/** Results of finished races by race id: they do not change, so each is asked for once. */
const results = new Map();
let picked = 0;
let loaded = false;
let problem = '';

const dateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });

function seasonOf(props) {
  const n = Math.trunc(Number(props.season));
  return n >= 1950 && n <= 2100 ? n : new Date().getFullYear();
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
  if (keys.includes('plan')) return `${text.slice(0, 160)} Pick another season in settings.`;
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

function cell(className, text) {
  const span = document.createElement('span');
  span.className = className;
  span.textContent = text;
  return span;
}

function bar(value, top) {
  const outer = document.createElement('span');
  outer.className = 'bar';
  const fill = document.createElement('span');
  fill.style.width = `${String(top > 0 ? Math.max(1, Math.round((value / top) * 100)) : 0)}%`;
  outer.append(fill);
  return outer;
}

function followed(name, abbr) {
  const want = String(dash.props.driver ?? '')
    .trim()
    .toLowerCase();
  if (!want) return false;
  return abbr.toLowerCase() === want || name.toLowerCase().includes(want);
}

function driverRows() {
  const top = state.drivers[0]?.points ?? 0;
  return state.drivers.map((d) => {
    const li = document.createElement('li');
    li.className = 'standing';
    if (followed(d.name, d.abbr)) li.classList.add('me');
    const who = cell('who', '');
    who.append(cell('abbr', d.abbr || '—'), cell('name', d.name));
    li.append(
      cell('pos', String(d.position || '–')),
      who,
      cell('pts', `${String(d.points)} pts`),
      cell('sub', d.team),
      cell(
        'side',
        `${d.wins === 1 ? '1 win' : `${String(d.wins)} wins`}${d.behind > 0 ? ` · −${String(d.behind)}` : ''}`,
      ),
      bar(d.points, top),
    );
    return li;
  });
}

function teamRows() {
  const top = state.teams[0]?.points ?? 0;
  const total = state.teams.reduce((sum, t) => sum + t.points, 0);
  const mine = state.drivers.find((d) => followed(d.name, d.abbr))?.team;
  return state.teams.map((t) => {
    const li = document.createElement('li');
    li.className = 'standing';
    if (mine && mine === t.name) li.classList.add('me');
    li.append(
      cell('pos', String(t.position || '–')),
      cell('name', t.name),
      cell('pts', `${String(t.points)} pts`),
      cell('sub', top > 0 && t.position !== 1 ? `${String(top - t.points)} behind` : 'Leader'),
      cell('side', total > 0 ? `${String(Math.round((t.points / total) * 100))}% of points` : ''),
      bar(t.points, top),
    );
    return li;
  });
}

function raceRows() {
  const race = state.races.find((r) => r.id === picked);
  const rows = results.get(picked);
  raceHead.hidden = !race;
  if (race) {
    raceHead.textContent = `${race.name} · ${race.circuit}${Number.isFinite(race.time) ? ` · ${dateFmt.format(race.time)}` : ''}`;
  }
  if (!race) return [message('No finished race this season yet.')];
  if (!rows) return [message('Loading the result…')];
  if (rows.length === 0) return [message('No result for this race yet.')];
  return rows.map((r) => {
    const li = document.createElement('li');
    li.className = 'result';
    if (followed(r.name, r.abbr)) li.classList.add('me');
    const who = cell('who', '');
    who.append(cell('abbr', r.abbr || '—'), cell('name', r.name));
    if (race.fastest && race.fastest === r.driverId) who.append(cell('chip', 'Fastest lap'));
    const moved =
      Number.isFinite(r.grid) && r.grid > 0 && r.position > 0 ? r.grid - r.position : NaN;
    const move = cell('move', '');
    if (Number.isFinite(moved)) {
      move.textContent = moved > 0 ? `▲${String(moved)}` : moved < 0 ? `▼${String(-moved)}` : '=';
      move.dataset.dir = moved > 0 ? 'up' : moved < 0 ? 'down' : 'same';
      move.title = `Started ${String(r.grid)}`;
    }
    li.append(
      cell('pos', r.position > 0 ? String(r.position) : 'DNF'),
      who,
      cell('pts', r.time),
      cell('sub', r.team),
      cell('side', r.pits > 0 ? `${String(r.pits)} ${r.pits === 1 ? 'stop' : 'stops'}` : ''),
      move,
    );
    return li;
  });
}

function message(text) {
  const li = document.createElement('li');
  li.className = 'empty';
  li.textContent = text;
  return li;
}

function renderStrip() {
  const now = Date.now();
  const next = state.races.find((r) => r.status !== 'Completed' && r.time > now - 3 * 3600_000);
  strip.replaceChildren(
    ...state.races.map((r, i) => {
      const done = r.status === 'Completed';
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'race';
      b.dataset.state = done
        ? 'done'
        : r === next
          ? 'next'
          : r.status === 'Cancelled'
            ? 'off'
            : 'later';
      b.setAttribute('aria-pressed', String(done && r.id === picked));
      b.setAttribute(
        'aria-label',
        `Round ${String(i + 1)}: ${r.name}${Number.isFinite(r.time) ? `, ${dateFmt.format(r.time)}` : ''}, ${r.status.toLowerCase()}`,
      );
      b.title = `${String(i + 1)}. ${r.name}`;
      b.disabled = !done;
      b.addEventListener('click', () => {
        picked = r.id;
        tab = 'race';
        render();
        void loadResult();
      });
      return b;
    }),
  );
  const done = state.races.filter((r) => r.status === 'Completed').length;
  if (next && Number.isFinite(next.time)) {
    const days = Math.max(0, Math.round((next.time - now) / 86_400_000));
    $('next').textContent =
      `Round ${String(done + 1)} of ${String(state.races.length)} · ${next.name} ${days === 0 ? 'today' : `in ${String(days)} d`}`;
  } else {
    $('next').textContent = state.races.length > 0 ? `${String(done)} races · season over` : '';
  }
}

function render() {
  for (const [name, button] of Object.entries(tabs))
    button.setAttribute('aria-selected', String(name === tab));
  list.setAttribute('aria-labelledby', tabs[tab].id);
  $('title').textContent = `F1 ${String(season)}`;
  if (tab !== 'race') raceHead.hidden = true;
  if (!loaded) {
    list.replaceChildren(message(problem ? 'Nothing to show yet.' : 'Loading the season…'));
    return;
  }
  renderStrip();
  list.replaceChildren(
    ...(tab === 'drivers' ? driverRows() : tab === 'teams' ? teamRows() : raceRows()),
  );
}

async function loadResult() {
  const id = picked;
  if (!id || results.has(id)) return;
  try {
    const rows = await get(`/rankings/races?race=${String(id)}`, 3600);
    results.set(
      id,
      rows
        .filter((r) => r && r.driver)
        .map((r) => ({
          driverId: Number(r.driver.id),
          position: Number(r.position) || 0,
          name: String(r.driver.name ?? 'Unknown driver'),
          abbr: String(r.driver.abbr ?? ''),
          team: String(r.team?.name ?? ''),
          time: typeof r.time === 'string' && r.time ? r.time : '—',
          grid: Number(r.grid),
          pits: Number(r.pits) || 0,
        }))
        .sort((a, b) => (a.position || 99) - (b.position || 99)),
    );
  } catch (err) {
    note.textContent =
      err instanceof Error && err.message ? err.message : 'The race result did not load.';
    note.classList.add('error');
  }
  if (picked === id) render();
}

async function load() {
  const wanted = seasonOf(dash.props);
  if (wanted !== season) {
    season = wanted;
    results.clear();
    picked = 0;
    loaded = false;
    render();
  }
  try {
    const [drivers, teams, races] = await Promise.all([
      get(`/rankings/drivers?season=${String(season)}`, 3600),
      get(`/rankings/teams?season=${String(season)}`, 3600),
      get(`/races?season=${String(season)}&type=Race`, 3600),
    ]);
    state = {
      drivers: drivers
        .filter((r) => r && r.driver)
        .map((r) => ({
          position: Number(r.position) || 0,
          name: String(r.driver.name ?? 'Unknown driver'),
          abbr: String(r.driver.abbr ?? ''),
          team: String(r.team?.name ?? ''),
          points: Number(r.points) || 0,
          wins: Number(r.wins) || 0,
          behind: Number(r.behind) || 0,
        }))
        .sort((a, b) => (a.position || 99) - (b.position || 99)),
      teams: teams
        .filter((r) => r && r.team)
        .map((r) => ({
          position: Number(r.position) || 0,
          name: String(r.team.name ?? 'Unknown team'),
          points: Number(r.points) || 0,
        }))
        .sort((a, b) => (a.position || 99) - (b.position || 99)),
      races: races
        .filter((r) => r && typeof r.id === 'number')
        .map((r) => ({
          id: r.id,
          name: String(r.competition?.name ?? 'Grand Prix'),
          circuit: String(r.circuit?.name ?? ''),
          time: Date.parse(r.date),
          status: String(r.status ?? 'Scheduled'),
          fastest: Number(r.fastest_lap?.driver?.id) || 0,
        }))
        .sort((a, b) => (a.time || 0) - (b.time || 0)),
    };
    loaded = true;
    problem = '';
    const finished = state.races.filter((r) => r.status === 'Completed');
    if (!finished.some((r) => r.id === picked)) picked = finished.at(-1)?.id ?? 0;
    note.classList.remove('error');
    note.textContent =
      state.drivers.length === 0
        ? `No standings for ${String(season)} yet.`
        : `Updated ${timeFmt.format(new Date())}`;
    render();
    await loadResult();
  } catch (err) {
    problem = err instanceof Error && err.message ? err.message : 'API-Sports did not answer.';
    if (/** @type {any} */ (err)?.code)
      problem = `Couldn't reach API-Sports (${String(/** @type {any} */ (err).code)}).`;
    note.textContent = problem;
    note.classList.add('error');
    render();
  }
}

for (const [name, button] of Object.entries(tabs))
  button.addEventListener('click', () => {
    tab = name;
    render();
    if (name === 'race') void loadResult();
  });

render();
dash.refresh(7200, load);
dash.onProps(load);
