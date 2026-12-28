// Formula 1 drivers' standings for a season from API-Sports, with the user's own key, every
// hour: position, driver, team, wins and points, and a bar for the gap to the leader.
const list = document.getElementById('list');
const title = document.getElementById('title');
const leader = document.getElementById('leader');
const note = document.getElementById('note');
const API = 'https://v1.formula-1.api-sports.io';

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

function row(d, top) {
  const li = document.createElement('li');
  const name = cell('name', d.name);
  name.title = d.name;
  const bar = document.createElement('span');
  bar.className = 'bar';
  const fill = document.createElement('span');
  fill.style.width = `${String(top > 0 ? Math.max(1, Math.round((d.points / top) * 100)) : 0)}%`;
  bar.append(fill);
  li.append(
    cell('pos', Number.isFinite(d.position) ? String(d.position) : '–'),
    name,
    cell('pts', `${String(d.points)} pts`),
    cell('team', d.team),
    cell('wins', d.wins === 1 ? '1 win' : `${String(d.wins)} wins`),
    bar,
  );
  return li;
}

async function load() {
  const season = seasonOf(dash.props);
  title.textContent = `F1 drivers · ${String(season)}`;
  try {
    const res = await dash.fetch(`${API}/rankings/drivers?season=${String(season)}`, {
      headers: { 'x-apisports-key': '{{secrets.API_SPORTS_KEY}}' },
      cache: 1800,
    });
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
      leader.textContent = '';
      show(problem, true);
      return;
    }
    const drivers = (Array.isArray(body.response) ? body.response : [])
      .filter((r) => r && r.driver)
      .map((r) => ({
        position: Number(r.position),
        name: String(r.driver.name ?? r.driver.abbr ?? 'Unknown driver'),
        abbr: String(r.driver.abbr ?? ''),
        team: String(r.team?.name ?? ''),
        points: Number(r.points) || 0,
        wins: Number(r.wins) || 0,
      }))
      .sort((a, b) => (a.position || 99) - (b.position || 99));
    if (drivers.length === 0) {
      list.replaceChildren();
      leader.textContent = '';
      show(`No standings for ${String(season)} yet.`);
      return;
    }
    const top = drivers[0].points;
    leader.textContent =
      drivers.length > 1 ? `Leads by ${String(top - drivers[1].points)} pts` : drivers[0].abbr;
    list.replaceChildren(...drivers.map((d) => row(d, top)));
    const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
    show(`Updated ${time.format(new Date())}`);
  } catch (err) {
    show(`Couldn't reach API-Sports (${String(err?.code ?? 'error')}).`, true);
  }
}

dash.refresh(3600, load);
dash.onProps(load);
