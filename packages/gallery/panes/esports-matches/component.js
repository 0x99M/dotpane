// Lists the next matches of one esports game from PandaScore every 10 minutes: both teams, the
// start time in your time zone, the league and stage, the format and the tournament tier.
const list = document.getElementById('list');
const empty = document.getElementById('empty');
const note = document.getElementById('note');
const title = document.getElementById('title');

/** Game names shown in settings, and PandaScore's path slug for each. */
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

const timeFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric' });

function dayLabel(date) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const days = Math.floor((date.getTime() - start.getTime()) / 86400000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return dayFmt.format(date);
}

function format(m) {
  const n = Number(m.number_of_games);
  if (!(n > 0)) return '';
  if (m.match_type === 'best_of') return `Bo${String(n)}`;
  if (m.match_type === 'first_to') return `First to ${String(n)}`;
  return `${String(n)} ${n === 1 ? 'game' : 'games'}`;
}

function team(opponent) {
  const wrap = document.createElement('span');
  wrap.className = 'team';
  const o = opponent?.opponent;
  const url =
    typeof o?.image_url === 'string' && o.image_url.startsWith('https://') ? o.image_url : '';
  if (url) {
    const img = document.createElement('img');
    img.src = url;
    img.alt = '';
    img.loading = 'lazy';
    wrap.append(img);
  } else wrap.append(document.createElement('i'));
  const name = document.createElement('span');
  name.textContent = String(o?.acronym || o?.name || 'TBD');
  if (o?.name) name.title = String(o.name);
  wrap.append(name);
  return wrap;
}

function row(m) {
  const li = document.createElement('li');
  const when = document.createElement('span');
  when.className = 'when';
  const at = new Date(m.scheduled_at ?? m.begin_at ?? '');
  const time = document.createElement('b');
  const day = document.createElement('span');
  if (Number.isFinite(at.getTime())) {
    time.textContent = timeFmt.format(at);
    day.textContent = dayLabel(at);
  } else {
    time.textContent = 'TBD';
  }
  when.append(time, day);

  const body = document.createElement('span');
  body.className = 'body';
  const teams = document.createElement('span');
  teams.className = 'teams';
  const ops = Array.isArray(m.opponents) ? m.opponents : [];
  const vs = document.createElement('span');
  vs.className = 'vs';
  vs.textContent = 'vs';
  teams.append(team(ops[0]), vs, team(ops[1]));

  const meta = document.createElement('span');
  meta.className = 'meta';
  const where = document.createElement('span');
  where.textContent = [m.league?.name, m.tournament?.name].filter(Boolean).join(' · ');
  meta.append(where);
  const fmt = format(m);
  if (fmt) {
    const f = document.createElement('span');
    f.className = 'fmt';
    f.textContent = fmt;
    meta.append(f);
  }
  const tier = String(m.tournament?.tier ?? '');
  if (/^[sabcd]$/u.test(tier)) {
    const chip = document.createElement('span');
    chip.className = 'tier';
    chip.dataset.tier = tier;
    chip.textContent = `Tier ${tier.toUpperCase()}`;
    meta.append(chip);
  }
  body.append(teams, meta);
  li.append(when, body);
  return li;
}

function problem(status) {
  if (status === 401 || status === 403)
    return `PandaScore answered ${String(status)} — check the token.`;
  if (status === 429) return 'PandaScore limit reached — try again soon.';
  return `PandaScore answered ${String(status)}.`;
}

function fail(message) {
  empty.hidden = false;
  empty.textContent = message;
}

async function load() {
  const name = String(dash.props.game ?? 'League of Legends');
  const slug = GAMES[name] ?? 'lol';
  title.textContent = `${name in GAMES ? name : 'League of Legends'} · next matches`;
  try {
    const res = await dash.fetch(
      `https://api.pandascore.co/${slug}/matches/upcoming?sort=scheduled_at&page[size]=50`,
      {
        headers: {
          accept: 'application/json',
          authorization: 'Bearer {{secrets.PANDASCORE_TOKEN}}',
        },
      },
    );
    if (!res.ok) {
      fail(problem(res.status));
      return;
    }
    /** @type {any} */
    const body = await res.json();
    const all = Array.isArray(body) ? body : [];
    const shown = all
      .filter((m) => m && typeof m.id === 'number')
      .filter((m) => dash.props.topTiers !== true || ['s', 'a'].includes(m.tournament?.tier))
      .slice(0, 30);
    empty.hidden = shown.length > 0;
    empty.textContent =
      dash.props.topTiers === true ? 'No upcoming S or A tier matches.' : 'No upcoming matches.';
    list.replaceChildren(...shown.map(row));
    note.textContent = `Updated ${timeFmt.format(new Date())}`;
  } catch (err) {
    fail(
      err?.code === 'PROXY_SECRET_NOT_BOUND'
        ? 'Add your PandaScore token in settings.'
        : `Couldn't reach PandaScore (${String(err?.code ?? 'error')}).`,
    );
  }
}

dash.refresh(600, load);
dash.onProps(load);
