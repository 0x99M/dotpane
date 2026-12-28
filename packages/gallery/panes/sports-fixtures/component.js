// Asks TheSportsDB for one team's next matches every 30 minutes and shows the first one big with a
// countdown, then the rest with date, opponent, home or away and competition.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const BADGE_HOSTS = ['https://r2.thesportsdb.com/', 'https://www.thesportsdb.com/'];

/** @type {any[]} */
let events = [];
let teamId = '';
let loaded = false;

/** TheSportsDB timestamps are UTC without a zone; fall back to the date and time fields. */
function startOf(e) {
  const ts = String(e.strTimestamp ?? '');
  if (ts) {
    const t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/u.test(ts) ? ts : `${ts}Z`);
    if (Number.isFinite(t)) return t;
  }
  const t = Date.parse(`${String(e.dateEvent ?? '')}T${String(e.strTime || '00:00:00')}Z`);
  return Number.isFinite(t) ? t : NaN;
}

function countdown(t) {
  const min = Math.round((t - Date.now()) / 60000);
  if (min <= 0) return 'Started';
  if (min < 60) return `In ${String(min)} min`;
  if (min < 1440) return `In ${String(Math.round(min / 60))} h`;
  const days = Math.round(min / 1440);
  return `In ${String(days)} ${days === 1 ? 'day' : 'days'}`;
}

const dayFmt = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });

function badge(url) {
  const u = String(url ?? '');
  return BADGE_HOSTS.some((h) => u.startsWith(h)) ? `${u}/tiny` : '';
}

function render() {
  const first = events[0];
  const home = first ? String(first.idHomeTeam) === teamId : false;
  const name = first ? String((home ? first.strHomeTeam : first.strAwayTeam) ?? '') : '';
  $('team').textContent = name ? `${name} · next matches` : 'Next matches';
  const src = first ? badge(home ? first.strHomeTeamBadge : first.strAwayTeamBadge) : '';
  $('badge').hidden = !src;
  if (src) $('badge').src = src;

  $('next').hidden = !first;
  if (first) {
    const t = startOf(first);
    $('when').textContent = Number.isFinite(t)
      ? `${countdown(t)} · ${dayFmt.format(t)} ${timeFmt.format(t)}`
      : String(first.dateEvent ?? '');
    $('versus').textContent =
      `${String(first.strHomeTeam ?? '')} v ${String(first.strAwayTeam ?? '')}`;
    $('where').textContent = [first.strLeague, first.strVenue]
      .filter((s) => typeof s === 'string' && s)
      .join(' · ');
  }

  $('list').replaceChildren(
    ...events.slice(1).map((e) => {
      const isHome = String(e.idHomeTeam) === teamId;
      const t = startOf(e);
      const li = document.createElement('li');
      const date = document.createElement('span');
      date.className = 'date';
      date.textContent = Number.isFinite(t) ? dayFmt.format(t) : String(e.dateEvent ?? '');
      const opp = document.createElement('span');
      opp.className = 'opp';
      opp.textContent = String((isHome ? e.strAwayTeam : e.strHomeTeam) ?? '');
      const ha = document.createElement('span');
      ha.className = isHome ? 'ha home' : 'ha';
      ha.textContent = isHome ? 'Home' : 'Away';
      const comp = document.createElement('span');
      comp.className = 'comp';
      comp.textContent = [Number.isFinite(t) ? timeFmt.format(t) : '', e.strLeague]
        .filter((s) => typeof s === 'string' && s)
        .join(' · ');
      li.append(date, opp, ha, comp);
      return li;
    }),
  );
  if (loaded && events.length === 0) $('note').textContent = 'No upcoming matches listed.';
}

async function load() {
  teamId = String(dash.props.team ?? '').trim();
  if (!/^\d{1,9}$/u.test(teamId)) {
    events = [];
    loaded = false;
    render();
    $('note').textContent = 'Set a TheSportsDB team ID (a number) in the settings.';
    return;
  }
  try {
    const res = await dash.fetch(
      `https://www.thesportsdb.com/api/v1/json/{{secrets.THESPORTSDB_KEY}}/eventsnext.php?id=${teamId}`,
      { cache: 1800 },
    );
    if (!res.ok) {
      $('note').textContent =
        res.status === 400 || res.status === 401 || res.status === 403
          ? `TheSportsDB answered ${String(res.status)} — check the API key.`
          : `TheSportsDB answered ${String(res.status)}.`;
      return;
    }
    /** @type {any} */
    const body = await res.json();
    const list = Array.isArray(body?.events) ? body.events : [];
    events = list
      .filter((e) => e && (String(e.idHomeTeam) === teamId || String(e.idAwayTeam) === teamId))
      .sort((a, b) => (startOf(a) || 0) - (startOf(b) || 0));
    loaded = true;
    $('note').textContent = `Updated ${timeFmt.format(new Date())}`;
    render();
  } catch (err) {
    $('note').textContent = `Couldn't reach TheSportsDB (${String(err?.code ?? 'error')}).`;
  }
}

setInterval(() => {
  if (events.length > 0) render();
}, 60000);
dash.refresh(1800, load);
dash.onProps(load);
