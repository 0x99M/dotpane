// Asks CricketData.org for the current cricket matches every 30 minutes (48 calls a day, inside
// the free plan) and lists them live first, with each side's runs, wickets and overs.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const ORDER = { live: 0, upcoming: 1, finished: 2 };
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const startFmt = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** 'live', 'upcoming' or 'finished', from the flags when present or the status text. */
function phase(m) {
  if (m.matchEnded === true) return 'finished';
  if (m.matchStarted === true) return 'live';
  if (m.matchStarted === false) return 'upcoming';
  if (m.matchWinner || /\b(won|drawn|tied|abandoned|no result)\b/iu.test(String(m.status ?? '')))
    return 'finished';
  return Array.isArray(m.score) && m.score.length ? 'live' : 'upcoming';
}

/** "India Inning 2" → "India". */
function inningTeam(inning) {
  return String(inning ?? '')
    .replace(/\s+inning\s+\d+\s*$/iu, '')
    .trim();
}

function innings(m, team) {
  const scores = Array.isArray(m.score) ? m.score : [];
  return scores
    .filter((s) => s && inningTeam(s.inning).toLowerCase() === team.toLowerCase())
    .map((s) => {
      const r = Number(s.r);
      const w = Number(s.w);
      const o = Number(s.o);
      if (!Number.isFinite(r)) return '';
      const runs = Number.isFinite(w) && w < 10 ? `${String(r)}/${String(w)}` : String(r);
      return Number.isFinite(o) ? `${runs} (${String(o)})` : runs;
    })
    .filter(Boolean);
}

function start(m) {
  const raw = String(m.dateTimeGMT ?? '');
  const t = Date.parse(/[zZ]$/u.test(raw) ? raw : `${raw}Z`);
  return Number.isFinite(t) ? t : NaN;
}

function row(m) {
  const p = phase(m);
  const li = el('li');
  const meta = el('div', 'meta');
  if (p === 'live') meta.append(el('span', 'tag live', 'Live'));
  if (m.matchType) meta.append(el('span', 'tag', String(m.matchType)));
  meta.append(el('span', 'name', String(m.name ?? '')));
  li.append(meta);
  const teams = Array.isArray(m.teams) ? m.teams.map(String) : [];
  for (const team of teams) {
    const side = el('div', 'side');
    const runs = el('span', 'runs');
    const parts = innings(m, team);
    runs.textContent = parts.join(' & ');
    side.append(el('span', 'team', team), runs);
    li.append(side);
  }
  const t = start(m);
  const status =
    p === 'upcoming' && Number.isFinite(t)
      ? `Starts ${startFmt.format(t)}`
      : String(m.status ?? '');
  li.append(el('span', 'status', status));
  return li;
}

async function load() {
  const format = String(dash.props.format ?? 'All').toLowerCase();
  const hideFinished = dash.props.hideFinished === true;
  try {
    const res = await dash.fetch(
      'https://api.cricapi.com/v1/currentMatches?apikey={{secrets.CRICAPI_KEY}}&offset=0',
      { cache: 600 },
    );
    if (!res.ok) {
      $('note').textContent = `CricketData answered ${String(res.status)}.`;
      return;
    }
    /** @type {any} */
    const body = await res.json();
    if (body?.status !== 'success') {
      const reason = typeof body?.reason === 'string' ? body.reason : 'the request failed';
      $('note').textContent =
        `CricketData: ${reason}${/key|subscription|invalid/iu.test(reason) ? ' — check the API key' : ''}.`;
      return;
    }
    const all = Array.isArray(body.data) ? body.data.filter((m) => m && typeof m === 'object') : [];
    const shown = all
      .filter((m) => format === 'all' || String(m.matchType ?? '').toLowerCase() === format)
      .filter((m) => !(hideFinished && phase(m) === 'finished'))
      .sort(
        (a, b) =>
          ORDER[phase(a)] - ORDER[phase(b)] ||
          (phase(a) === 'upcoming' ? 1 : -1) * ((start(a) || 0) - (start(b) || 0)),
      );
    const live = shown.filter((m) => phase(m) === 'live').length;
    $('count').textContent = live ? `${String(live)} live` : '';
    $('list').replaceChildren(
      ...(shown.length ? shown.map(row) : [el('li', 'empty', 'No current matches to show.')]),
    );
    const hits = Number(body.info?.hitsToday);
    const limit = Number(body.info?.hitsLimit);
    $('note').textContent = `Updated ${timeFmt.format(new Date())}${
      Number.isFinite(hits) && Number.isFinite(limit) && limit > 0
        ? ` · ${String(hits)} of ${String(limit)} calls today`
        : ''
    }`;
  } catch (err) {
    $('note').textContent = `Couldn't reach CricketData (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(1800, load);
dash.onProps(load);
