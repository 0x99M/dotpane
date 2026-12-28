// Today's NBA games from balldontlie (the date in US Eastern time): live scores with the quarter
// and clock, tip-off times in your time zone, finals. Every 2 minutes during games, else 10.
const list = /** @type {HTMLElement} */ (document.getElementById('games'));
const note = /** @type {HTMLElement} */ (document.getElementById('note'));
const dayEl = /** @type {HTMLElement} */ (document.getElementById('day'));
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

let lastFetch = 0;
let lastDate = '';
let anyLive = false;

/** Today's date (YYYY-MM-DD) on the NBA's calendar, US Eastern time. */
function nbaToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
}

/** 'live' | 'final' | 'scheduled' | 'off' for one game. */
function phase(g) {
  const s = String(g.status_state ?? '');
  if (s === 'final' || g.status === 'Final') return 'final';
  if (s === 'in_progress' || (!s && Number(g.period) > 0)) return 'live';
  if (['postponed', 'canceled', 'suspended', 'abandoned'].includes(s) || g.postponed === true)
    return 'off';
  return 'scheduled';
}

function statusText(g, p) {
  if (p === 'final')
    return Number(g.period) > 4
      ? `Final/OT${Number(g.period) > 5 ? String(Number(g.period) - 4) : ''}`
      : 'Final';
  if (p === 'live') {
    const clock = String(g.time ?? '').trim();
    const status = String(g.status ?? '').trim();
    return clock && clock !== status && /\d/u.test(clock) ? `${status} ${clock}` : status || 'Live';
  }
  if (p === 'off')
    return String(g.status_state ?? 'postponed').replace(/^./u, (c) => c.toUpperCase());
  const tip = Date.parse(g.datetime);
  return Number.isFinite(tip) ? `Tip-off ${timeFmt.format(tip)}` : String(g.status ?? 'Scheduled');
}

function teamLine(team, score, show, won) {
  const name = document.createElement('span');
  name.className = 'team';
  const abbr = document.createElement('b');
  abbr.textContent = String(team?.abbreviation ?? '???');
  const full = document.createElement('small');
  full.textContent = String(team?.name ?? '');
  name.append(abbr, full);
  const pts = document.createElement('span');
  pts.className = `pts${show && !won ? ' lost' : ''}`;
  pts.textContent = show && Number.isFinite(Number(score)) ? String(Number(score)) : '';
  return [name, pts];
}

function card(g, mine) {
  const p = phase(g);
  const li = document.createElement('li');
  const isMine =
    mine !== '' &&
    [g.home_team?.abbreviation, g.visitor_team?.abbreviation].some(
      (a) => String(a ?? '').toUpperCase() === mine,
    );
  if (isMine) li.className = 'mine';
  const show = p === 'live' || p === 'final';
  const hs = Number(g.home_team_score);
  const vs = Number(g.visitor_team_score);
  const status = document.createElement('span');
  status.className = `status${p === 'live' ? ' live' : ''}`;
  status.textContent = statusText(g, p);
  li.append(
    ...teamLine(g.visitor_team, vs, show, p !== 'final' || vs > hs),
    ...teamLine(g.home_team, hs, show, p !== 'final' || hs > vs),
    status,
  );
  return { li, p, isMine };
}

const ORDER = { live: 0, scheduled: 1, final: 2, off: 3 };

async function load(force = false) {
  const date = nbaToday();
  const due = force || date !== lastDate || anyLive || Date.now() - lastFetch >= 590000;
  if (!due) return;
  const mine = String(dash.props.team ?? '')
    .trim()
    .toUpperCase();
  dayEl.textContent = new Date(`${date}T12:00:00`).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  try {
    const res = await dash.fetch(
      `https://api.balldontlie.io/v1/games?dates[]=${date}&per_page=30`,
      { headers: { Authorization: '{{secrets.BALLDONTLIE_KEY}}' }, cache: 60 },
    );
    lastFetch = Date.now();
    lastDate = date;
    if (!res.ok) {
      note.textContent =
        res.status === 401
          ? 'balldontlie answered 401 — check the API key.'
          : res.status === 429
            ? 'balldontlie says too many requests — trying again shortly.'
            : `balldontlie answered ${String(res.status)}.`;
      note.hidden = false;
      return;
    }
    /** @type {any} */
    const body = await res.json();
    const games = (Array.isArray(body.data) ? body.data : []).filter(
      (g) => g && g.home_team && g.visitor_team,
    );
    const cards = games.map((g) => ({ ...card(g, mine), tip: Date.parse(g.datetime) || 0 }));
    cards.sort(
      (a, b) => Number(b.isMine) - Number(a.isMine) || ORDER[a.p] - ORDER[b.p] || a.tip - b.tip,
    );
    anyLive = cards.some((c) => c.p === 'live');
    list.replaceChildren(...cards.map((c) => c.li));
    note.hidden = cards.length > 0;
    note.textContent = 'No NBA games today.';
  } catch (err) {
    note.textContent = `Couldn't reach balldontlie (${String(err?.code ?? 'error')}).`;
    note.hidden = false;
  }
}

dash.refresh(120, () => load());
dash.onProps(() => load(true));
