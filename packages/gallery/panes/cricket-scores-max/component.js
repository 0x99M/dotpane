// Lists current cricket matches from CricketData.org and shows the full scorecard of the one you
// pick. The list refreshes hourly by default; the scorecard is fetched on pick and while live.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const ORDER = { live: 0, upcoming: 1, finished: 2 };
const EVERY = { '30 minutes': 1800, '1 hour': 3600, '2 hours': 7200 };
const API = 'https://api.cricapi.com/v1';
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const startFmt = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

/** @type {any[]} */
let matches = [];
let selected = '';
/** @type {any} */
let card = null;
let cardFor = '';
let cardNote = '';
let inning = 0;
let stop = () => undefined;
let every = 0;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function phase(m) {
  if (m.matchEnded === true) return 'finished';
  if (m.matchStarted === true) return 'live';
  if (m.matchStarted === false) return 'upcoming';
  if (m.matchWinner || /\b(won|drawn|tied|abandoned|no result)\b/iu.test(String(m.status ?? '')))
    return 'finished';
  return Array.isArray(m.score) && m.score.length ? 'live' : 'upcoming';
}

function inningTeam(text) {
  return String(text ?? '')
    .replace(/\s+inning\s+\d+\s*$/iu, '')
    .trim();
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? String(n) : '';
}

function runs(s) {
  const r = Number(s?.r ?? s?.R);
  const w = Number(s?.w ?? s?.W);
  const o = Number(s?.o ?? s?.O);
  if (!Number.isFinite(r)) return '';
  const main = Number.isFinite(w) && w < 10 ? `${String(r)}/${String(w)}` : String(r);
  return Number.isFinite(o) ? `${main} (${String(o)})` : main;
}

function innings(m, team) {
  return (Array.isArray(m.score) ? m.score : [])
    .filter((s) => s && inningTeam(s.inning).toLowerCase() === team.toLowerCase())
    .map(runs)
    .filter(Boolean)
    .join(' & ');
}

function start(m) {
  const raw = String(m.dateTimeGMT ?? '');
  const t = Date.parse(/[zZ]$/u.test(raw) ? raw : `${raw}Z`);
  return Number.isFinite(t) ? t : NaN;
}

function statusOf(m) {
  const t = start(m);
  return phase(m) === 'upcoming' && Number.isFinite(t)
    ? `Starts ${startFmt.format(t)}`
    : String(m.status ?? '');
}

function short(m, team) {
  const info = Array.isArray(m.teamInfo) ? m.teamInfo : [];
  const hit = info.find((i) => i && String(i.name) === team);
  return hit && typeof hit.shortname === 'string' && hit.shortname ? hit.shortname : team;
}

function renderList() {
  $('list').replaceChildren(
    ...(matches.length
      ? matches.map((m) => {
          const li = el('li');
          const b = el('button', 'match');
          b.type = 'button';
          b.setAttribute('aria-pressed', String(String(m.id) === selected));
          const meta = el('span', 'meta');
          if (phase(m) === 'live') meta.append(el('span', 'tag live', 'Live'));
          if (m.matchType) meta.append(el('span', 'tag', String(m.matchType)));
          meta.append(el('span', 'name', String(m.name ?? '')));
          b.append(meta);
          for (const team of Array.isArray(m.teams) ? m.teams.map(String) : []) {
            const side = el('span', 'side');
            side.append(el('span', 'team', team), el('span', 'runs', innings(m, team)));
            b.append(side);
          }
          b.append(el('span', 'status', statusOf(m)));
          b.addEventListener('click', () => {
            $('pane').classList.add('picked');
            pick(String(m.id), true).catch(() => undefined);
          });
          li.append(b);
          return li;
        })
      : [el('li', 'empty', 'No current matches to show.')]),
  );
}

function table(caption, heads, rows) {
  const t = el('table');
  t.append(el('caption', '', caption));
  const tr = el('tr');
  for (const h of heads) tr.append(el('th', '', h));
  const thead = el('thead');
  thead.append(tr);
  const tbody = el('tbody');
  tbody.append(...rows);
  t.append(thead, tbody);
  return t;
}

function renderDetail() {
  const m = matches.find((x) => String(x.id) === selected);
  const data = cardFor === selected && card ? card : m;
  if (!data) {
    $('summary').replaceChildren(el('p', '', 'Pick a match to see its scorecard.'));
    $('innings').replaceChildren();
    $('card').replaceChildren();
    return;
  }
  const head = [el('h2', '', String(data.name ?? ''))];
  const where = [data.venue, data.matchType ? String(data.matchType).toUpperCase() : '']
    .filter((s) => typeof s === 'string' && s)
    .join(' · ');
  if (where) head.push(el('p', '', where));
  if (data.tossWinner && data.tossChoice)
    head.push(
      el(
        'p',
        '',
        `${String(data.tossWinner)} won the toss and chose to ${String(data.tossChoice)}`,
      ),
    );
  head.push(el('p', 'result', statusOf(data)));
  $('summary').replaceChildren(...head);

  const sheets = cardFor === selected && Array.isArray(card?.scorecard) ? card.scorecard : [];
  if (sheets.length === 0) {
    $('innings').replaceChildren();
    const lines = (Array.isArray(data.score) ? data.score : []).map((s) => {
      const p = el('div', 'total');
      p.append(el('span', '', String(s?.inning ?? '')), el('span', '', runs(s)));
      return p;
    });
    $('card').replaceChildren(...lines, el('p', 'empty', cardNote || 'Loading the scorecard…'));
    return;
  }
  if (inning >= sheets.length) inning = sheets.length - 1;
  $('innings').replaceChildren(
    ...sheets.map((s, i) => {
      const b = el('button');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(i === inning));
      const team = inningTeam(s?.inning);
      const n = /(\d+)\s*$/u.exec(String(s?.inning ?? ''))?.[1] ?? '';
      b.textContent = `${short(data, team) || `Innings ${String(i + 1)}`}${n ? ` ${n}` : ''}`;
      b.addEventListener('click', () => {
        inning = i;
        renderDetail();
      });
      return b;
    }),
  );

  const s = sheets[inning] ?? {};
  const bat = Array.isArray(s.batting) ? s.batting : [];
  const best = Math.max(0, ...bat.map((b) => Number(b?.r) || 0));
  const batRows = bat.map((b) => {
    const tr = el('tr');
    if (best > 0 && Number(b?.r) === best) tr.className = 'top';
    const who = el('td');
    who.append(
      el('b', '', String(b?.batsman?.name ?? '')),
      el('span', 'how', String(b?.['dismissal-text'] ?? b?.dismissal ?? 'not out')),
    );
    tr.append(who);
    for (const k of ['r', 'b', '4s', '6s', 'sr']) tr.append(el('td', '', num(b?.[k])));
    return tr;
  });
  const bowl = Array.isArray(s.bowling) ? s.bowling : [];
  const bowlRows = bowl.map((b) => {
    const tr = el('tr');
    tr.append(el('td', '', String(b?.bowler?.name ?? '')));
    for (const k of ['o', 'm', 'r', 'w', 'eco']) {
      const td = el('td', '', num(b?.[k]));
      if (k === 'w' && Number(b?.w) >= 3) td.style.fontWeight = '800';
      tr.append(td);
    }
    return tr;
  });
  const total = el('div', 'total');
  const x = s.extras ?? {};
  total.append(
    el(
      'span',
      '',
      `Extras ${num(x.r) || '0'} (b ${num(x.b) || '0'}, lb ${num(x.lb) || '0'}, w ${num(x.w) || '0'}, nb ${num(x.nb) || '0'})`,
    ),
    el(
      'span',
      '',
      `Total ${runs(s.totals)}${num(s.totals?.RR) ? ` · RR ${num(s.totals?.RR)}` : ''}`,
    ),
  );
  $('card').replaceChildren(
    table('Batting', ['Batter', 'R', 'B', '4s', '6s', 'SR'], batRows),
    total,
    table('Bowling', ['Bowler', 'O', 'M', 'R', 'W', 'Econ'], bowlRows),
  );
}

async function pick(id, user) {
  if (id !== selected) inning = 0;
  selected = id;
  if (user) dash.storage.set('match', id).catch(() => undefined);
  renderList();
  const m = matches.find((x) => String(x.id) === id);
  if (!m) return renderDetail();
  if (m.fantasyEnabled === false) {
    card = null;
    cardFor = '';
    cardNote = 'CricketData has no full scorecard for this match.';
    return renderDetail();
  }
  if (cardFor !== id) {
    card = null;
    cardNote = '';
  }
  renderDetail();
  if (cardFor === id && card && phase(m) !== 'live') return undefined;
  try {
    const res = await dash.fetch(
      `${API}/match_scorecard?apikey={{secrets.CRICAPI_KEY}}&offset=0&id=${encodeURIComponent(id)}`,
      { cache: 900 },
    );
    if (selected !== id) return undefined;
    /** @type {any} */
    const body = res.ok ? await res.json() : null;
    if (body?.status === 'success' && body.data && typeof body.data === 'object') {
      card = body.data;
      cardFor = id;
      cardNote = '';
    } else {
      cardNote = res.ok
        ? `No scorecard: ${typeof body?.reason === 'string' ? body.reason : 'CricketData has none for this match'}.`
        : `CricketData answered ${String(res.status)}.`;
    }
  } catch (err) {
    cardNote = `Couldn't load the scorecard (${String(err?.code ?? 'error')}).`;
  }
  return renderDetail();
}

async function load() {
  const format = String(dash.props.format ?? 'All').toLowerCase();
  try {
    const res = await dash.fetch(`${API}/currentMatches?apikey={{secrets.CRICAPI_KEY}}&offset=0`, {
      cache: 600,
    });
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
    matches = (Array.isArray(body.data) ? body.data : [])
      .filter((m) => m && typeof m === 'object' && m.id)
      .filter((m) => format === 'all' || String(m.matchType ?? '').toLowerCase() === format)
      .sort(
        (a, b) =>
          ORDER[phase(a)] - ORDER[phase(b)] ||
          (phase(a) === 'upcoming' ? 1 : -1) * ((start(a) || 0) - (start(b) || 0)),
      );
    const hits = Number(body.info?.hitsToday);
    const limit = Number(body.info?.hitsLimit);
    $('note').textContent = `Updated ${timeFmt.format(new Date())}${
      Number.isFinite(hits) && Number.isFinite(limit) && limit > 0
        ? ` · ${String(hits)} of ${String(limit)} calls today`
        : ''
    }`;
    /** @type {unknown} */
    const saved = selected || (await dash.storage.get('match').catch(() => undefined));
    const keep = matches.find((m) => String(m.id) === saved);
    const auto =
      keep ??
      matches.find((m) => phase(m) === 'live' && m.fantasyEnabled !== false) ??
      matches.find((m) => m.fantasyEnabled !== false) ??
      matches[0];
    if (auto) await pick(String(auto.id), false);
    else {
      selected = '';
      renderList();
      renderDetail();
    }
  } catch (err) {
    $('note').textContent = `Couldn't reach CricketData (${String(err?.code ?? 'error')}).`;
  }
}

function schedule(props) {
  const seconds = EVERY[String(props.every)] ?? 3600;
  if (seconds !== every) {
    every = seconds;
    stop();
    stop = dash.refresh(seconds, load);
  } else load().catch(() => undefined);
}

$('back').addEventListener('click', () => $('pane').classList.remove('picked'));
renderDetail();
schedule(dash.props);
dash.onProps(schedule);
