// Asks football-data.org every 10 minutes for a competition's standings and shows the league
// table: position, club, played, goal difference, points and form, with your team marked.
const rows = /** @type {HTMLElement} */ (document.getElementById('rows'));
const note = /** @type {HTMLElement} */ (document.getElementById('note'));
const nameEl = /** @type {HTMLElement} */ (document.getElementById('name'));
const seasonEl = /** @type {HTMLElement} */ (document.getElementById('season'));
const emblem = /** @type {HTMLImageElement} */ (document.getElementById('emblem'));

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

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const signed = (n) => (n > 0 ? `+${String(n)}` : String(n));
const crestUrl = (u) => (typeof u === 'string' && u.startsWith('https://') ? u : '');

function isMine(team, wanted) {
  if (!wanted) return false;
  const w = wanted.toLowerCase();
  return [team?.tla, team?.shortName, team?.name].some(
    (v) => typeof v === 'string' && v.toLowerCase() === w,
  );
}

function cell(text, className = '') {
  const td = document.createElement('td');
  if (className) td.className = className;
  td.textContent = text;
  return td;
}

function formDots(form) {
  const span = document.createElement('span');
  span.className = 'dots';
  const results = String(form ?? '')
    .split(',')
    .filter((r) => r === 'W' || r === 'D' || r === 'L')
    .slice(-5);
  for (const r of results) {
    const dot = document.createElement('span');
    dot.className = r;
    dot.textContent = r;
    span.append(dot);
  }
  span.setAttribute('aria-label', results.length ? `Last results ${results.join(' ')}` : 'No form');
  return span;
}

function row(entry, wanted) {
  const tr = document.createElement('tr');
  const team = entry.team ?? {};
  if (isMine(team, wanted)) tr.className = 'mine';
  const club = cell('', 'club');
  const crest = crestUrl(team.crest);
  if (crest) {
    const img = document.createElement('img');
    img.src = crest;
    img.alt = '';
    club.append(img);
  }
  club.append(String(team.shortName ?? team.name ?? 'Unknown'));
  club.title = String(team.name ?? '');
  const form = cell('', 'form wide');
  form.append(formDots(entry.form));
  tr.append(
    cell(String(num(entry.position)), 'pos'),
    club,
    cell(String(num(entry.playedGames)), 'num'),
    cell(String(num(entry.won)), 'num wide'),
    cell(String(num(entry.draw)), 'num wide'),
    cell(String(num(entry.lost)), 'num wide'),
    cell(signed(num(entry.goalDifference)), 'num'),
    cell(String(num(entry.points)), 'num pts'),
    form,
  );
  return tr;
}

function show(message) {
  note.textContent = message;
  note.hidden = false;
}

function failure(status) {
  if (status === 400 || status === 403)
    return `football-data.org answered ${String(status)} — check the token and that your plan covers this competition.`;
  if (status === 404)
    return 'This competition has no table right now (knockout stage or no season).';
  if (status === 429)
    return 'football-data.org says too many requests — the table updates shortly.';
  return `football-data.org answered ${String(status)}.`;
}

async function load() {
  const label = String(dash.props.competition ?? '');
  const code = CODES[label] ?? 'PL';
  const wanted = String(dash.props.team ?? '').trim();
  nameEl.textContent = CODES[label] ? label : 'Premier League (England)';
  try {
    const res = await dash.fetch(
      `https://api.football-data.org/v4/competitions/${code}/standings`,
      {
        headers: { 'X-Auth-Token': '{{secrets.FOOTBALL_DATA_KEY}}' },
        cache: 300,
      },
    );
    if (!res.ok) {
      show(failure(res.status));
      return;
    }
    /** @type {any} */
    const body = await res.json();
    const tables = (Array.isArray(body.standings) ? body.standings : []).filter(
      (s) => s && s.type === 'TOTAL' && Array.isArray(s.table),
    );
    if (body.competition?.name) nameEl.textContent = String(body.competition.name);
    const crest = crestUrl(body.competition?.emblem);
    emblem.hidden = !crest;
    if (crest) emblem.src = crest;
    const start = String(body.season?.startDate ?? '').slice(0, 4);
    const end = String(body.season?.endDate ?? '').slice(0, 4);
    const day = num(body.season?.currentMatchday);
    seasonEl.textContent = [
      start && end ? (start === end ? start : `${start}/${end.slice(2)}`) : '',
      day > 0 ? `Matchday ${String(day)}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    const out = [];
    for (const t of tables) {
      if (tables.length > 1 && t.group) {
        const tr = document.createElement('tr');
        tr.className = 'group';
        const td = cell(String(t.group).replace(/_/gu, ' ').toLowerCase());
        td.colSpan = 9;
        tr.append(td);
        out.push(tr);
      }
      for (const entry of t.table) out.push(row(entry, wanted));
    }
    rows.replaceChildren(...out);
    if (out.length === 0) {
      show('No table yet for this season.');
      return;
    }
    note.hidden = true;
    const mine = rows.querySelector('tr.mine');
    if (mine && typeof mine.scrollIntoView === 'function') mine.scrollIntoView({ block: 'center' });
  } catch (err) {
    show(`Couldn't reach football-data.org (${String(err?.code ?? 'error')}).`);
  }
}

dash.refresh(600, load);
dash.onProps(load);
