// Asks TheSportsDB for the next and last matches of up to six teams every 30 minutes and shows
// them merged: coming matches by day, results with win/draw/loss, and a form card per team.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const BADGE_HOSTS = ['https://r2.thesportsdb.com/', 'https://www.thesportsdb.com/'];
const TABS = { next: $('tab-next'), last: $('tab-last'), teams: $('tab-teams') };

/** @type {{ id: string, name: string, badge: string, next: any[], last: any[], status: number }[]} */
let teams = [];
let tab = 'next';
let only = '';
let loaded = false;

const dayFmt = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  day: 'numeric',
  month: 'short',
});
const shortFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });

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

function badge(url) {
  const u = String(url ?? '');
  return BADGE_HOSTS.some((h) => u.startsWith(h)) ? `${u}/tiny` : '';
}

function img(src) {
  const el = document.createElement('img');
  el.alt = '';
  el.width = 18;
  el.height = 18;
  el.src = src;
  return el;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function countdown(t) {
  const min = Math.round((t - Date.now()) / 60000);
  if (min <= 0) return 'Started';
  if (min < 60) return `in ${String(min)} min`;
  if (min < 1440) return `in ${String(Math.round(min / 60))} h`;
  return `in ${String(Math.round(min / 1440))} d`;
}

/** 'W', 'D' or 'L' for the team, or '' when there is no score. */
function outcome(e, id) {
  const h = Number.parseInt(String(e.intHomeScore ?? ''), 10);
  const a = Number.parseInt(String(e.intAwayScore ?? ''), 10);
  if (!Number.isFinite(h) || !Number.isFinite(a)) return '';
  const mine = String(e.idHomeTeam) === id ? h : a;
  const theirs = String(e.idHomeTeam) === id ? a : h;
  return mine > theirs ? 'W' : mine < theirs ? 'L' : 'D';
}

function involves(e, id) {
  return String(e.idHomeTeam) === id || String(e.idAwayTeam) === id;
}

/** Every event of the shown teams, once, sorted by start time. */
function merged(key, desc) {
  const ids = only ? [only] : teams.map((t) => t.id);
  const seen = new Map();
  for (const t of teams)
    if (ids.includes(t.id)) for (const e of t[key]) seen.set(String(e.idEvent), e);
  const list = [...seen.values()];
  list.sort((a, b) => (desc ? -1 : 1) * ((startOf(a) || 0) - (startOf(b) || 0)));
  return { list, ids };
}

function names(e, ids) {
  const span = el('span', 'names');
  const home = el(
    ids.includes(String(e.idHomeTeam)) ? 'b' : 'span',
    '',
    String(e.strHomeTeam ?? ''),
  );
  const away = el(
    ids.includes(String(e.idAwayTeam)) ? 'b' : 'span',
    '',
    String(e.strAwayTeam ?? ''),
  );
  span.append(home, ' v ', away);
  return span;
}

function renderNext() {
  const { list, ids } = merged('next', false);
  const out = [];
  let day = '';
  for (const e of list) {
    const t = startOf(e);
    const label = Number.isFinite(t) ? dayFmt.format(t) : String(e.dateEvent ?? '');
    if (label !== day) {
      day = label;
      out.push(el('h3', 'day', label));
    }
    const row = el('div', 'row');
    const match = el('span', 'match');
    const src = badge(ids.includes(String(e.idHomeTeam)) ? e.strHomeTeamBadge : e.strAwayTeamBadge);
    if (src) match.append(img(src));
    match.append(names(e, ids));
    row.append(
      el('span', 'time', Number.isFinite(t) ? timeFmt.format(t) : ''),
      match,
      el('span', 'side', Number.isFinite(t) ? countdown(t) : ''),
      el(
        'span',
        'comp',
        [e.strLeague, e.strVenue].filter((s) => typeof s === 'string' && s).join(' · '),
      ),
    );
    out.push(row);
  }
  return out.length ? out : [el('p', 'empty', 'No coming matches listed.')];
}

function renderLast() {
  const { list, ids } = merged('last', true);
  return list.length
    ? list.map((e) => {
        const t = startOf(e);
        const row = el('div', 'row');
        const match = el('span', 'match');
        match.append(names(e, ids));
        const h = String(e.intHomeScore ?? '');
        const a = String(e.intAwayScore ?? '');
        const followed = ids.filter((id) => involves(e, id));
        const res = followed.length === 1 ? outcome(e, followed[0]) : '';
        const side = el('span', 'side');
        side.append(el('span', 'score', h && a ? `${h}–${a}` : String(e.strStatus ?? '')));
        if (res) {
          const chip = el('span', `res ${res}`, res);
          chip.setAttribute('aria-label', res === 'W' ? 'Win' : res === 'L' ? 'Loss' : 'Draw');
          side.append(' ', chip);
        }
        row.append(
          el('span', 'time', Number.isFinite(t) ? shortFmt.format(t) : ''),
          match,
          side,
          el('span', 'comp', String(e.strLeague ?? '')),
        );
        return row;
      })
    : [el('p', 'empty', 'No results listed.')];
}

function renderTeams() {
  const grid = el('div', 'teams');
  for (const t of teams) {
    if (only && t.id !== only) continue;
    const card = el('div', 'team');
    const head = el('div', 'head');
    if (t.badge) head.append(img(t.badge));
    head.append(el('span', '', t.name));
    const form = el('div', 'form');
    form.setAttribute('aria-label', 'Form, most recent first');
    const recent = [...t.last].sort((a, b) => (startOf(b) || 0) - (startOf(a) || 0)).slice(0, 5);
    for (const e of recent) {
      const r = outcome(e, t.id);
      if (r) form.append(el('span', `res ${r}`, r));
    }
    if (!form.childElementCount) form.append(el('p', '', 'No recent results'));
    const n = [...t.next].sort((a, b) => (startOf(a) || 0) - (startOf(b) || 0))[0];
    const nt = n ? startOf(n) : NaN;
    const nextLine = n
      ? `Next: ${String((String(n.idHomeTeam) === t.id ? n.strAwayTeam : n.strHomeTeam) ?? '')} (${String(n.idHomeTeam) === t.id ? 'home' : 'away'})${Number.isFinite(nt) ? `, ${shortFmt.format(nt)} ${timeFmt.format(nt)}` : ''}`
      : t.status
        ? `TheSportsDB answered ${String(t.status)}`
        : 'No coming match listed';
    card.append(head, form, el('p', '', nextLine));
    grid.append(card);
  }
  return [grid];
}

function render() {
  for (const [name, button] of Object.entries(TABS))
    button.setAttribute('aria-selected', String(name === tab));
  $('view').setAttribute('aria-labelledby', TABS[tab].id);
  $('chips').replaceChildren(
    ...teams.map((t) => {
      const b = el('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(only === t.id));
      if (t.badge) b.append(img(t.badge));
      b.append(t.name);
      b.addEventListener('click', () => {
        only = only === t.id ? '' : t.id;
        render();
      });
      return b;
    }),
  );
  if (!loaded) return;
  $('view').replaceChildren(
    ...(tab === 'next' ? renderNext() : tab === 'last' ? renderLast() : renderTeams()),
  );
}

async function get(kind, id) {
  const res = await dash.fetch(
    `https://www.thesportsdb.com/api/v1/json/{{secrets.THESPORTSDB_KEY}}/${kind}.php?id=${id}`,
    { cache: 1800 },
  );
  if (!res.ok) return { status: res.status, list: [] };
  /** @type {any} */
  const body = await res.json();
  const list = Array.isArray(body?.events)
    ? body.events
    : Array.isArray(body?.results)
      ? body.results
      : [];
  return { status: 0, list: list.filter((e) => e && involves(e, id)) };
}

async function load() {
  const ids = [
    ...new Set(
      (Array.isArray(dash.props.teams) ? dash.props.teams : [])
        .map((v) => String(v).trim())
        .filter((v) => /^\d{1,9}$/u.test(v)),
    ),
  ].slice(0, 6);
  if (ids.length === 0) {
    teams = [];
    loaded = false;
    render();
    $('view').replaceChildren(
      el('p', 'empty', 'Add TheSportsDB team IDs (numbers) in the settings.'),
    );
    $('note').textContent = '';
    return;
  }
  try {
    const got = await Promise.all(
      ids.map(async (id) => {
        const [next, last] = await Promise.all([get('eventsnext', id), get('eventslast', id)]);
        const any = [...next.list, ...last.list][0];
        const home = any ? String(any.idHomeTeam) === id : false;
        return {
          id,
          name: any
            ? String((home ? any.strHomeTeam : any.strAwayTeam) ?? `Team ${id}`)
            : `Team ${id}`,
          badge: any ? badge(home ? any.strHomeTeamBadge : any.strAwayTeamBadge) : '',
          next: next.list,
          last: last.list,
          status: next.status || last.status,
        };
      }),
    );
    const failed = got.filter((t) => t.status);
    if (failed.length === got.length) {
      const status = failed[0].status;
      $('note').textContent =
        `TheSportsDB answered ${String(status)}${status === 400 || status === 401 || status === 403 ? ' — check the API key' : ''}.`;
      return;
    }
    teams = got;
    if (only && !teams.some((t) => t.id === only)) only = '';
    loaded = true;
    $('note').textContent = `Updated ${timeFmt.format(new Date())}`;
    render();
  } catch (err) {
    $('note').textContent = `Couldn't reach TheSportsDB (${String(err?.code ?? 'error')}).`;
  }
}

for (const [name, button] of Object.entries(TABS))
  button.addEventListener('click', () => {
    tab = name;
    render();
    dash.storage.set('tab', tab).catch(() => undefined);
  });

dash.storage
  .get('tab')
  .then((saved) => {
    if (typeof saved === 'string' && saved in TABS) {
      tab = saved;
      render();
    }
  })
  .catch(() => undefined);

setInterval(() => {
  if (loaded && tab === 'next') render();
}, 60000);
dash.refresh(1800, load);
dash.onProps(load);
