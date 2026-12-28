// Lists the games a Steam player has played in the last two weeks, every 30 minutes, with the
// hours of those two weeks as bars and the hours played in all.
const list = document.getElementById('list');
const msg = document.getElementById('msg');
const total = document.getElementById('total');
const API = 'https://api.steampowered.com';
const KEY = 'key={{secrets.STEAM_API_KEY}}';

const hours = (minutes) => {
  const h = (Number(minutes) || 0) / 60;
  return `${h < 10 ? h.toFixed(1) : Math.round(h).toLocaleString('en')} h`;
};

function say(text) {
  msg.textContent = text;
  msg.hidden = text === '';
  if (text !== '') {
    list.replaceChildren();
    total.textContent = '';
  }
}

class SteamError extends Error {}

/** @returns {Promise<any>} */
async function steam(path, cache) {
  const res = await dash.fetch(`${API}${path}${path.includes('?') ? '&' : '?'}${KEY}`, { cache });
  if (res.status === 401 || res.status === 403)
    throw new SteamError(
      `Steam answered ${res.status} — check the Web API key, and that the profile's game details are public.`,
    );
  if (!res.ok) throw new SteamError(`Steam answered ${res.status} — trying again later.`);
  return res.json();
}

// A SteamID64 is 17 digits; anything else is taken as a custom profile name.
async function resolve(input) {
  if (/^\d{17}$/.test(input)) return input;
  const data = await steam(
    `/ISteamUser/ResolveVanityURL/v1/?vanityurl=${encodeURIComponent(input)}`,
    3600,
  );
  if (data?.response?.success !== 1 || !/^\d{17}$/.test(String(data.response.steamid)))
    throw new SteamError(`Steam has no profile called "${input}".`);
  return String(data.response.steamid);
}

function row(game, most) {
  const li = document.createElement('li');
  const icon = document.createElement('img');
  icon.className = 'icon';
  icon.alt = '';
  if (/^[0-9a-f]{40}$/.test(String(game.img_icon_url)))
    icon.src = `https://media.steampowered.com/steamcommunity/public/images/apps/${Number(game.appid)}/${game.img_icon_url}.jpg`;
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = String(game.name ?? `App ${Number(game.appid)}`);
  const recent = document.createElement('span');
  recent.className = 'recent';
  recent.textContent = hours(game.playtime_2weeks);
  const track = document.createElement('div');
  track.className = 'track';
  const fill = document.createElement('div');
  fill.className = 'fill';
  fill.style.width = `${Math.max(2, Math.round(((Number(game.playtime_2weeks) || 0) / most) * 100))}%`;
  track.append(fill);
  const all = document.createElement('span');
  all.className = 'all';
  all.textContent = `${hours(game.playtime_forever)} in all`;
  li.setAttribute(
    'aria-label',
    `${name.textContent}: ${recent.textContent} in two weeks, ${all.textContent}`,
  );
  li.append(icon, name, recent, track, all);
  return li;
}

async function load() {
  const input = String(dash.props.steamId ?? '').trim();
  if (input === '') return say('Add a SteamID64 or profile name in settings.');
  try {
    const id = await resolve(input);
    const data = await steam(
      `/IPlayerService/GetRecentlyPlayedGames/v1/?steamid=${id}&count=20`,
      600,
    );
    const games = Array.isArray(data?.response?.games) ? data.response.games : [];
    if (games.length === 0)
      return say('No games in the last two weeks, or the profile keeps its game details private.');
    games.sort((a, b) => (Number(b.playtime_2weeks) || 0) - (Number(a.playtime_2weeks) || 0));
    const most = Math.max(1, ...games.map((g) => Number(g.playtime_2weeks) || 0));
    say('');
    total.textContent = hours(games.reduce((s, g) => s + (Number(g.playtime_2weeks) || 0), 0));
    list.replaceChildren(...games.map((g) => row(g, most)));
  } catch (err) {
    if (err instanceof SteamError) return say(err.message);
    if (err?.code === 'PROXY_SECRET_NOT_BOUND')
      return say('Add your Steam Web API key in settings.');
    say(`Could not reach Steam (${err?.code ?? 'error'}).`);
  }
}

dash.refresh(1800, load);
dash.onProps(load);
