// Lists the movies coming to cinemas soon in one country, from TMDB, every 6 hours. Films that
// are already out are dropped; the rest are sorted by release date with the days left.
const list = document.getElementById('list');
const msg = document.getElementById('msg');
const IMG = 'https://image.tmdb.org/t/p/w92';

function say(text) {
  msg.textContent = text;
  msg.hidden = text === '';
  if (text !== '') list.replaceChildren();
}

const startOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

function dayOf(iso) {
  const [y, m, d] = String(iso ?? '')
    .slice(0, 10)
    .split('-')
    .map(Number);
  return y && m && d ? new Date(y, m - 1, d).getTime() : NaN;
}

function left(time) {
  const days = Math.round((time - startOfToday()) / 86_400_000);
  if (days <= 0) return 'Today';
  return days === 1 ? 'Tomorrow' : `In ${days} days`;
}

function row(movie) {
  const li = document.createElement('li');
  const poster = document.createElement('img');
  poster.className = 'poster';
  poster.alt = '';
  if (typeof movie.poster_path === 'string' && movie.poster_path.startsWith('/'))
    poster.src = IMG + movie.poster_path;
  const title = document.createElement('span');
  title.className = 'title';
  title.textContent = String(movie.title ?? 'Untitled');
  const badge = document.createElement('span');
  badge.className = 'left';
  badge.textContent = left(movie.time);
  const date = document.createElement('span');
  date.className = 'date';
  date.textContent = new Date(movie.time).toLocaleDateString('en', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  li.append(poster, title, badge, date);
  return li;
}

async function load() {
  const region = String(dash.props.region ?? '')
    .trim()
    .toUpperCase();
  const language = String(dash.props.language ?? '').trim() || 'en-US';
  document.getElementById('region').textContent = region || 'All countries';
  const query = new URLSearchParams({ language, page: '1' });
  if (/^[A-Z]{2}$/.test(region)) query.set('region', region);
  try {
    const res = await dash.fetch(`https://api.themoviedb.org/3/movie/upcoming?${query}`, {
      headers: {
        accept: 'application/json',
        authorization: 'Bearer {{secrets.TMDB_READ_TOKEN}}',
      },
      cache: 3600,
    });
    if (res.status === 401) return say('TMDB answered 401 — check the read access token.');
    if (!res.ok) return say(`TMDB answered ${res.status} — trying again later.`);
    const data = /** @type {any} */ (await res.json());
    const today = startOfToday();
    const movies = (Array.isArray(data?.results) ? data.results : [])
      .map((m) => ({ ...m, time: dayOf(m.release_date) }))
      .filter((m) => Number.isFinite(m.time) && m.time >= today)
      .sort((a, b) => a.time - b.time);
    if (movies.length === 0) return say('No upcoming releases listed for this country.');
    say('');
    list.replaceChildren(...movies.map(row));
  } catch (err) {
    if (err?.code === 'PROXY_SECRET_NOT_BOUND')
      return say('Add your TMDB read access token in settings.');
    say(`Could not reach TMDB (${err?.code ?? 'error'}).`);
  }
}

dash.refresh(21600, load);
dash.onProps(load);
