// A Steam player's library charted by hours played, achievement progress for one game, and
// which friends are online. Library and achievements are asked hourly, friends every 15 min.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
/** @type {(sel: string) => any[]} */
const queryAll = (sel) => [...document.querySelectorAll(sel)];
const API = 'https://api.steampowered.com';
const KEY = 'key={{secrets.STEAM_API_KEY}}';
const SVG = 'http://www.w3.org/2000/svg';
const HOUR = 3_600_000;
const STATES = [
  'Offline',
  'Online',
  'Busy',
  'Away',
  'Snooze',
  'Looking to trade',
  'Looking to play',
];

let tab = 'library';
let id = '';
let input = '';
let owned = { at: 0, games: [] };
let friendIds = { at: 0, ids: [] };
let chosen = 0; // app ID shown under Achievements
let achievements = { at: 0, appid: 0, list: [], error: '' };

class SteamError extends Error {}

/** @returns {Promise<any>} */
async function steam(path, cache) {
  const res = await dash.fetch(`${API}${path}${path.includes('?') ? '&' : '?'}${KEY}`, { cache });
  if (res.status === 403) throw new SteamError('Steam answered 403 — check the Web API key.');
  if (res.status === 401) return { private: true };
  // GetPlayerAchievements answers 400 with a reason, e.g. a game without achievements.
  if (res.status === 400) return res.json().catch(() => ({}));
  if (!res.ok) throw new SteamError(`Steam answered ${res.status} — trying again later.`);
  return res.json();
}

const hours = (minutes) => Math.round((Number(minutes) || 0) / 60);
const fmt = new Intl.NumberFormat('en');

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

async function resolve() {
  if (/^\d{17}$/.test(input)) return input;
  const data = await steam(
    `/ISteamUser/ResolveVanityURL/v1/?vanityurl=${encodeURIComponent(input)}`,
    3600,
  );
  if (data?.response?.success !== 1 || !/^\d{17}$/.test(String(data.response.steamid)))
    throw new SteamError(`Steam has no profile called "${input}".`);
  return String(data.response.steamid);
}

async function loadOwned() {
  if (Date.now() - owned.at < HOUR) return;
  const data = await steam(
    `/IPlayerService/GetOwnedGames/v1/?steamid=${id}&include_appinfo=1&include_played_free_games=1`,
    3600,
  );
  const games = Array.isArray(data?.response?.games) ? data.response.games : [];
  games.sort((a, b) => (Number(b.playtime_forever) || 0) - (Number(a.playtime_forever) || 0));
  owned = { at: Date.now(), games };
}

async function loadAchievements() {
  const withStats = owned.games.filter((g) => g.has_community_visible_stats);
  const prop = Number(dash.props.appId) || 0;
  if (!chosen) chosen = prop || Number(withStats[0]?.appid) || 0;
  if (!chosen) return;
  if (achievements.appid === chosen && Date.now() - achievements.at < HOUR) return;
  const data = await steam(
    `/ISteamUserStats/GetPlayerAchievements/v1/?steamid=${id}&appid=${chosen}&l=english`,
    900,
  );
  const stats = data?.playerstats;
  achievements = {
    at: Date.now(),
    appid: chosen,
    list: Array.isArray(stats?.achievements) ? stats.achievements : [],
    error: data?.private
      ? 'This profile keeps its game details private.'
      : stats?.success === false
        ? String(stats.error ?? 'Steam has no achievements for this game.')
        : '',
  };
}

async function loadFriends() {
  if (Date.now() - friendIds.at >= HOUR) {
    const data = await steam(
      `/ISteamUser/GetFriendList/v1/?steamid=${id}&relationship=friend`,
      3600,
    );
    const list = Array.isArray(data?.friendslist?.friends) ? data.friendslist.friends : [];
    friendIds = {
      at: Date.now(),
      ids: list
        .map((f) => String(f.steamid))
        .filter((s) => /^\d{17}$/.test(s))
        .slice(0, 99),
    };
  }
  const data = await steam(
    `/ISteamUser/GetPlayerSummaries/v2/?steamids=${[id, ...friendIds.ids].join(',')}`,
    300,
  );
  return Array.isArray(data?.response?.players) ? data.response.players : [];
}

function renderLibrary() {
  const games = owned.games;
  const total = games.reduce((s, g) => s + (Number(g.playtime_forever) || 0), 0);
  const never = games.filter((g) => !Number(g.playtime_forever)).length;
  $('libstats').textContent = games.length
    ? `${fmt.format(games.length)} games · ${fmt.format(hours(total))} h in all · ${fmt.format(never)} never played`
    : 'No games to show, or the profile keeps its game details private.';
  const top = games.slice(0, 12);
  const max = Math.max(1, ...top.map((g) => Number(g.playtime_forever) || 0));
  const W = 400;
  const rowH = 22;
  const H = Math.max(rowH, top.length * rowH);
  const svg = $('chart');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('preserveAspectRatio', 'xMinYMin meet');
  svg.setAttribute(
    'aria-label',
    `Most played games: ${top.map((g) => `${String(g.name ?? g.appid)} ${hours(g.playtime_forever)} hours`).join(', ')}`,
  );
  const nodes = [];
  top.forEach((g, i) => {
    const y = i * rowH;
    const name = document.createElementNS(SVG, 'text');
    name.setAttribute('x', '0');
    name.setAttribute('y', String(y + 15));
    const label = String(g.name ?? `App ${Number(g.appid)}`);
    name.textContent = label.length > 24 ? `${label.slice(0, 23)}…` : label;
    const bar = document.createElementNS(SVG, 'rect');
    const w = Math.max(2, ((Number(g.playtime_forever) || 0) / max) * 170);
    bar.setAttribute('x', '160');
    bar.setAttribute('y', String(y + 5));
    bar.setAttribute('width', String(w));
    bar.setAttribute('height', '13');
    bar.setAttribute('rx', '2');
    bar.setAttribute('class', i === 0 ? 'bar top' : 'bar');
    const h = document.createElementNS(SVG, 'text');
    h.setAttribute('x', String(166 + w));
    h.setAttribute('y', String(y + 15));
    h.setAttribute('class', 'hours');
    h.textContent = `${fmt.format(hours(g.playtime_forever))} h`;
    nodes.push(name, bar, h);
  });
  svg.replaceChildren(...nodes);
}

function renderAchievements() {
  const withStats = owned.games.filter((g) => g.has_community_visible_stats);
  const options = withStats.map((g) => {
    const o = document.createElement('option');
    o.value = String(Number(g.appid));
    o.textContent = String(g.name ?? `App ${Number(g.appid)}`);
    return o;
  });
  if (chosen && !withStats.some((g) => Number(g.appid) === chosen)) {
    const o = document.createElement('option');
    o.value = String(chosen);
    o.textContent = `App ${chosen}`;
    options.unshift(o);
  }
  $('game').replaceChildren(...options);
  $('game').value = String(chosen);
  const list = achievements.list;
  const done = list.filter((a) => Number(a.achieved) === 1);
  const pct = list.length ? Math.round((done.length / list.length) * 100) : 0;
  $('bar').style.width = `${pct}%`;
  $('achstats').textContent = achievements.error
    ? achievements.error
    : list.length
      ? `${done.length} of ${list.length} unlocked · ${pct}%`
      : chosen
        ? 'No achievements for this game.'
        : 'No games with achievements.';
  done.sort((a, b) => (Number(b.unlocktime) || 0) - (Number(a.unlocktime) || 0));
  $('unlocks').replaceChildren(
    ...done.slice(0, 20).map((a) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = String(a.name ?? a.apiname ?? 'Achievement');
      const when = document.createElement('span');
      when.className = 'when';
      const t = Number(a.unlocktime) * 1000;
      when.textContent =
        t > 0
          ? new Date(t).toLocaleDateString('en', {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
            })
          : '';
      li.append(name, when);
      if (typeof a.description === 'string' && a.description) {
        const d = document.createElement('span');
        d.className = 'detail';
        d.textContent = a.description;
        li.append(d);
      }
      return li;
    }),
  );
}

function renderPeople(players) {
  const me = players.find((p) => String(p.steamid) === id);
  if (me) {
    $('persona').textContent = String(me.personaname ?? 'Steam');
    $('state').textContent = me.gameextrainfo
      ? `Playing ${String(me.gameextrainfo)}`
      : (STATES[Number(me.personastate)] ?? 'Offline');
    const avatar = String(me.avatarmedium ?? '');
    $('avatar').hidden = !avatar.startsWith('https://');
    if (!$('avatar').hidden) $('avatar').src = avatar;
  }
  const friends = players
    .filter((p) => String(p.steamid) !== id)
    .map((p) => ({
      name: String(p.personaname ?? 'Friend'),
      state: Number(p.personastate) || 0,
      game: String(p.gameextrainfo ?? ''),
    }))
    .sort(
      (a, b) =>
        Number(Boolean(b.game)) - Number(Boolean(a.game)) ||
        Number(b.state > 0) - Number(a.state > 0) ||
        a.name.localeCompare(b.name),
    );
  const online = friends.filter((f) => f.state > 0).length;
  $('online').textContent = friends.length ? `· ${online}` : '';
  $('people').replaceChildren(
    ...friends.map((f) => {
      const li = document.createElement('li');
      li.className = 'friend';
      const dot = document.createElement('i');
      dot.className = `dot${f.game ? ' game' : f.state > 0 ? ' on' : ''}`;
      const name = document.createElement('span');
      name.textContent = f.name;
      const what = document.createElement('span');
      what.className = 'when';
      what.textContent = f.game ? `Playing ${f.game}` : (STATES[f.state] ?? 'Online');
      li.append(dot, name, what);
      return li;
    }),
  );
  if (friends.length === 0) {
    const li = document.createElement('li');
    li.textContent = 'No friends to show, or the friends list is private.';
    $('people').append(li);
  }
}

function show() {
  for (const b of queryAll('[data-tab]'))
    b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  for (const v of queryAll('.view')) v.hidden = v.id !== tab;
}

async function load() {
  const next = String(dash.props.steamId ?? '').trim();
  if (next !== input) {
    input = next;
    owned = { at: 0, games: [] };
    friendIds = { at: 0, ids: [] };
    achievements = { at: 0, appid: 0, list: [], error: '' };
    chosen = 0;
  }
  if (input === '') return say('Add a SteamID64 or profile name in settings.');
  try {
    id = await resolve();
    await loadOwned();
    renderLibrary();
    await loadAchievements();
    renderAchievements();
    renderPeople(await loadFriends());
    say('');
  } catch (err) {
    if (err instanceof SteamError) return say(err.message);
    if (err?.code === 'PROXY_SECRET_NOT_BOUND')
      return say('Add your Steam Web API key in settings.');
    say(`Could not reach Steam (${err?.code ?? 'error'}).`);
  }
}

for (const b of queryAll('[data-tab]'))
  b.addEventListener('click', () => {
    tab = b.dataset.tab;
    show();
  });
$('game').addEventListener('change', async () => {
  chosen = Number($('game').value) || 0;
  try {
    await loadAchievements();
    renderAchievements();
  } catch (err) {
    say(
      err instanceof SteamError ? err.message : `Could not reach Steam (${err?.code ?? 'error'}).`,
    );
  }
});

show();
dash.refresh(900, load);
dash.onProps((props) => {
  if ((Number(props.appId) || 0) !== 0) chosen = Number(props.appId);
  void load();
});
