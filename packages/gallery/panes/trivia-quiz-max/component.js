// Trivia rounds from the keyless Open Trivia Database (CC BY-SA 4.0): 24 categories, difficulty and
// type filters, a timer with speed points and players taking turns. One call fetches 50 questions;
// the pool, the round in progress, best rounds and accuracy by category live in dash.storage.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const CATS = {
  Any: 0,
  'General knowledge': 9,
  Books: 10,
  Film: 11,
  Music: 12,
  'Musicals and theatre': 13,
  Television: 14,
  'Video games': 15,
  'Board games': 16,
  'Science and nature': 17,
  Computers: 18,
  Mathematics: 19,
  Mythology: 20,
  Sports: 21,
  Geography: 22,
  History: 23,
  Politics: 24,
  Art: 25,
  Celebrities: 26,
  Animals: 27,
  Vehicles: 28,
  Comics: 29,
  Gadgets: 30,
  'Anime and manga': 31,
  Cartoons: 32,
};
const DIFFS = { Any: '', Easy: 'easy', Medium: 'medium', Hard: 'hard' };
const TYPES = { Any: '', 'Multiple choice': 'multiple', 'True or false': 'boolean' };
const LENGTHS = { 5: 5, 10: 10, 15: 15, 20: 20 };
const TIMERS = { Off: 0, '10 s': 10, '20 s': 20, '30 s': 30 };
const SELECTS = { category: CATS, difficulty: DIFFS, type: TYPES, length: LENGTHS, timer: TIMERS };
const DEFAULTS = { category: 'Any', difficulty: 'Any', type: 'Any', length: '10', timer: '20 s' };
const BATCH = 50;
const LEVEL_NAMES = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };

const decode = (s) => {
  try {
    return decodeURIComponent(String(s));
  } catch {
    return String(s);
  }
};
const hash = (s) => {
  let h = 5381;
  for (let i = 0; i < s.length; i += 1) h = (Math.imul(h, 33) + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};
const isText = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;
const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
const short = (c) => c.replace(/^(Entertainment|Science): /u, '');

// One question, from the API (URL-encoded) or from storage (already decoded); else null.
function item(v, encoded) {
  const d = encoded ? decode : String;
  if (!v || typeof v !== 'object') return null;
  const q = v.question ?? v.q;
  const a = v.correct_answer ?? v.a;
  const w = v.incorrect_answers ?? v.w;
  if (!isText(q, 600) || !isText(a, 200) || !Array.isArray(w) || !w.length || w.length > 5)
    return null;
  if (!w.every((x) => isText(x, 200))) return null;
  const c = v.category ?? v.c;
  const l = v.difficulty ?? v.l;
  const out = {
    id: '',
    q: d(q),
    a: d(a),
    w: w.map(d),
    c: isText(c, 80) ? short(d(c)) : 'Trivia',
    l: l in LEVEL_NAMES ? l : '',
  };
  out.id = hash(out.q);
  return out;
}
const clean = (q) => ({ q: q.q, a: q.a, w: q.w, c: q.c, l: q.l });
const listOf = (v) => (Array.isArray(v) ? v : []).map((x) => item(x, false)).filter(Boolean);

// Everything stored is checked field by field before use.
const [savedPool, savedSeen, savedStats, savedRound, savedPrefs] = /** @type {any[]} */ (
  await Promise.all(
    ['pool', 'seen', 'stats', 'round', 'prefs'].map((k) =>
      dash.storage.get(k).catch(() => undefined),
    ),
  )
);
let pool = {
  key: typeof savedPool?.key === 'string' ? savedPool.key : '',
  items: listOf(savedPool?.items),
};
let seen = (Array.isArray(savedSeen) ? savedSeen : [])
  .filter((s) => typeof s === 'string' && s.length < 12)
  .slice(-800);
const tally = (v) => {
  const asked = count(v?.asked);
  return { asked, right: Math.min(asked, count(v?.right)) };
};
const roundRow = (r) =>
  r &&
  Number.isFinite(r.at) &&
  isText(r.cat, 40) &&
  isText(r.diff, 10) &&
  count(r.n) > 0 &&
  count(r.right) <= r.n &&
  Number.isInteger(r.points) &&
  (r.winner === undefined || isText(r.winner, 20));
let stats = {
  rounds: count(savedStats?.rounds),
  cats: Object.fromEntries(
    Object.entries(savedStats?.cats && typeof savedStats.cats === 'object' ? savedStats.cats : {})
      .filter(([k]) => isText(k, 80))
      .slice(0, 40)
      .map(([k, v]) => [k, tally(v)]),
  ),
  diffs: Object.fromEntries(
    Object.keys(LEVEL_NAMES).map((k) => [k, tally(savedStats?.diffs?.[k])]),
  ),
  best: (Array.isArray(savedStats?.best) ? savedStats.best : []).filter(roundRow).slice(0, 5),
  recent: (Array.isArray(savedStats?.recent) ? savedStats.recent : [])
    .filter(roundRow)
    .slice(0, 20),
};
let prefs = { ...DEFAULTS };
if (savedPrefs && typeof savedPrefs === 'object')
  for (const k of Object.keys(DEFAULTS))
    if (String(savedPrefs[k]) in SELECTS[k]) prefs[k] = String(savedPrefs[k]);

let round = null;
{
  const r = savedRound;
  const items = listOf(r?.items).slice(0, 20);
  const players = (Array.isArray(r?.players) ? r.players : [])
    .filter((p) => isText(p?.name, 20))
    .map((p) => ({ name: p.name, right: count(p.right), points: count(p.points) }))
    .slice(0, 6);
  const i = count(r?.i);
  if (
    items.length &&
    i < items.length &&
    players.length &&
    isText(r?.cat, 40) &&
    isText(r?.diff, 10)
  )
    round = {
      key: String(r.key),
      cat: r.cat,
      diff: r.diff,
      timer: count(r.timer),
      items,
      i,
      players,
    };
}

let names = [];
let picked = -2; // -2 waiting for an answer, -1 skipped or out of time, else the answer index
let order = [];
let busy = false;
let finished = false;
let deadline = 0;
let ticker = 0;
let resetArmed = 0;
let firstProps = true;

const warn = (err) => dash.log('not saved:', err.code ?? err);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const shuffled = (list) => {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const keyOf = () => `${CATS[prefs.category]}|${DIFFS[prefs.difficulty]}|${TYPES[prefs.type]}`;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Fetching -----------------------------------------------------------------------------------
class Problem extends Error {}

async function fetchBatch(amount) {
  const params = [`amount=${amount}`, 'encode=url3986'];
  if (CATS[prefs.category]) params.push(`category=${CATS[prefs.category]}`);
  if (DIFFS[prefs.difficulty]) params.push(`difficulty=${DIFFS[prefs.difficulty]}`);
  if (TYPES[prefs.type]) params.push(`type=${TYPES[prefs.type]}`);
  const res = await dash.fetch(`https://opentdb.com/api.php?${params.join('&')}`, { cache: 300 });
  const pause = 'Open Trivia DB asks for a short pause. Try again in a few seconds.';
  if (res.status === 429) throw new Problem(pause);
  if (!res.ok) throw new Problem(`Open Trivia DB answered ${res.status}. Try again later.`);
  /** @type {any} */
  const body = await res.json();
  if (body?.response_code === 5) throw new Problem(pause);
  if (body?.response_code === 1) return null;
  if (body?.response_code !== 0 || !Array.isArray(body.results))
    throw new Problem('Open Trivia DB could not answer that request.');
  return body.results.map((r) => item(r, true)).filter(Boolean);
}

async function startRound() {
  if (busy) return;
  busy = true;
  stopClock();
  finished = false;
  round = null;
  saveRound();
  say('Fetching questions…');
  const key = keyOf();
  const length = LENGTHS[prefs.length];
  const unseen = () => (pool.key === key ? pool.items.filter((q) => !seen.includes(q.id)) : []);
  let fresh = unseen();
  let problem = '';
  if (fresh.length < length) {
    try {
      let items = await fetchBatch(BATCH);
      // Not 50 questions for this mix: ask for one round's worth, after the API's 5 s pause.
      if (items === null) {
        say('Few questions match this mix, asking for fewer…');
        await wait(5500);
        items = await fetchBatch(length);
      }
      if (items === null)
        throw new Problem('Not enough questions for this mix. Try Any difficulty or type.');
      pool = { key, items };
      dash.storage.set('pool', { key, items: items.map(clean) }).catch(warn);
    } catch (err) {
      problem =
        err instanceof Problem
          ? err.message
          : `Could not reach Open Trivia DB (${err?.code ?? 'error'}).`;
    }
    fresh = unseen();
  }
  busy = false;
  // The settings changed while the questions were on their way: start over with the new mix.
  if (keyOf() !== key) return startRound();
  if (!fresh.length) {
    say(
      problem ||
        'You have answered every question fetched for this mix. Fresh ones come in a few minutes.',
    );
    $('new').textContent = 'Try again';
    return;
  }
  $('new').textContent = 'New round';
  const players = (names.length > 1 ? names : ['You']).map((name) => ({
    name,
    right: 0,
    points: 0,
  }));
  round = {
    key,
    cat: prefs.category,
    diff: prefs.difficulty,
    timer: TIMERS[prefs.timer],
    items: shuffled(fresh).slice(0, length),
    i: 0,
    players,
  };
  saveRound();
  show();
}

function saveRound() {
  if (!round || finished) dash.storage.remove('round').catch(warn);
  else dash.storage.set('round', { ...round, items: round.items.map(clean) }).catch(warn);
}

// Playing ------------------------------------------------------------------------------------
function say(message) {
  $('progress').textContent = 'Trivia night';
  $('points').textContent = '';
  $('meta').textContent = '';
  $('question').textContent = message;
  $('answers').replaceChildren();
  $('players').hidden = true;
  $('clock').hidden = true;
  $('done').hidden = true;
  $('skip').hidden = true;
  $('next').hidden = true;
}

const player = () => round.players[round.i % round.players.length];

function renderPlayers() {
  const multi = round.players.length > 1;
  $('players').hidden = !multi;
  if (!multi) return;
  const turn = finished ? null : player();
  $('players').replaceChildren(
    ...round.players.map((p) => {
      const li = el('li', p === turn ? 'turn' : '', `${p.name} ${p.points}`);
      if (p === turn) li.setAttribute('aria-current', 'true');
      return li;
    }),
  );
}

function stopClock() {
  clearInterval(ticker);
  ticker = 0;
}

function tick() {
  const left = Math.max(0, deadline - Date.now());
  const fill = $('clock-fill');
  fill.style.width = `${(left / (round.timer * 1000)) * 100}%`;
  $('clock').classList.toggle('low', left < 4000);
  $('clock').setAttribute('aria-label', `${Math.ceil(left / 1000)} seconds left`);
  if (left === 0) {
    stopClock();
    answer(-1, 'Out of time');
  }
}

function show() {
  const q = round.items[round.i];
  picked = -2;
  order =
    q.w.length === 1 && ['True', 'False'].includes(q.a)
      ? ['True', 'False']
      : shuffled([q.a, ...q.w]);
  $('done').hidden = true;
  $('next').hidden = true;
  $('skip').hidden = false;
  const multi = round.players.length > 1;
  $('progress').textContent =
    `Question ${round.i + 1} of ${round.items.length}${multi ? ` · ${player().name}` : ''}`;
  $('points').textContent = `${player().points} pts`;
  $('meta').textContent = [q.c, LEVEL_NAMES[q.l]].filter(Boolean).join(' · ');
  $('question').textContent = q.q;
  $('answers').replaceChildren(
    ...order.map((text, n) => {
      const button = el('button');
      button.type = 'button';
      button.append(el('span', 'k', String(n + 1)), text);
      button.setAttribute('aria-keyshortcuts', String(n + 1));
      button.addEventListener('click', () => answer(n, ''));
      return button;
    }),
  );
  renderPlayers();
  stopClock();
  $('clock').hidden = !round.timer;
  if (round.timer) {
    deadline = Date.now() + round.timer * 1000;
    $('clock-fill').style.width = '100%';
    ticker = setInterval(tick, 250);
  }
}

function answer(n, why) {
  if (!round || finished || picked !== -2 || n >= order.length) return;
  const secondsLeft = round.timer ? Math.max(0, Math.ceil((deadline - Date.now()) / 1000)) : 0;
  stopClock();
  const q = round.items[round.i];
  const p = player();
  picked = n;
  const right = n >= 0 && order[n] === q.a;
  const gained = right ? 100 + secondsLeft * 5 : 0;
  if (right) p.right += 1;
  p.points += gained;
  const cat = (stats.cats[q.c] ??= { asked: 0, right: 0 });
  cat.asked += 1;
  if (right) cat.right += 1;
  if (q.l) {
    stats.diffs[q.l].asked += 1;
    if (right) stats.diffs[q.l].right += 1;
  }
  seen = [...seen.filter((s) => s !== q.id), q.id].slice(-800);
  dash.storage.set('seen', seen).catch(warn);
  [...$('answers').children].forEach((button, i) => {
    button.disabled = true;
    button.className = order[i] === q.a ? 'right' : i === n ? 'wrong' : 'faded';
  });
  const verdict = right
    ? `Right! +${gained}`
    : `${why || (n < 0 ? 'Skipped' : 'Not quite')}. It's ${q.a}.`;
  $('meta').textContent = verdict;
  $('points').textContent = `${p.points} pts`;
  round.i += 1;
  const last = round.i >= round.items.length;
  if (last) finishRound();
  $('next').textContent = last ? 'See scores' : 'Next';
  $('next').hidden = false;
  $('skip').hidden = true;
  renderPlayers();
  saveRound();
  $('next').focus();
}

function finishRound() {
  finished = true;
  stats.rounds += 1;
  const top = round.players.reduce((a, b) => (b.points > a.points ? b : a));
  const row = {
    at: Date.now(),
    cat: round.cat,
    diff: round.diff,
    n: round.items.length,
    right: top.right,
    points: top.points,
  };
  if (round.players.length > 1) row.winner = top.name;
  stats.recent = [row, ...stats.recent].slice(0, 20);
  if (row.points > 0)
    stats.best = [...stats.best, row].sort((a, b) => b.points - a.points).slice(0, 5);
  dash.storage.set('stats', stats).catch(warn);
  renderSide();
}

function showScores() {
  $('progress').textContent = 'Round over';
  $('meta').textContent = '';
  $('question').textContent = '';
  $('answers').replaceChildren();
  $('next').hidden = true;
  $('clock').hidden = true;
  $('done').hidden = false;
  const ranked = round.players.slice().sort((a, b) => b.points - a.points);
  const n = round.items.length;
  if (ranked.length === 1) {
    $('result').textContent = `${ranked[0].right} of ${n} · ${ranked[0].points} pts`;
    const best = stats.best[0]?.points ?? 0;
    $('result-note').textContent =
      ranked[0].points === 0
        ? 'No points this round.'
        : ranked[0].points >= best
          ? 'Your best round yet!'
          : `Best round: ${best} pts`;
  } else {
    const tie = ranked[0].points === ranked[1].points;
    $('result').textContent = tie ? 'A tie!' : `${ranked[0].name} wins`;
    $('result-note').textContent = ranked
      .map((p) => `${p.name} ${p.points} (${p.right} right)`)
      .join(' · ');
  }
  round = null;
}

function next() {
  if (!round) return;
  if (finished) showScores();
  else show();
}

// The record ---------------------------------------------------------------------------------
const pct = (t) => (t.asked ? Math.round((t.right / t.asked) * 100) : 0);
const when = (at) => new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

function bars(target, rows) {
  target.replaceChildren(
    ...(rows.length
      ? rows.map(([name, t]) => {
          const row = el('div', 'cat');
          row.title = `${t.right} of ${t.asked} right`;
          const track = el('span', 'track');
          const fill = el('span');
          fill.style.width = `${pct(t)}%`;
          track.append(fill);
          row.append(el('span', 'name', name), el('span', 'pct', `${pct(t)}%`), track);
          return row;
        })
      : [el('p', 'muted', 'Nothing answered yet.')]),
  );
}

function roundList(target, rows) {
  target.replaceChildren(
    ...(rows.length
      ? rows.map((r) => {
          const li = el('li');
          const who = r.winner ? `${r.winner} · ` : '';
          li.append(
            el('span', 'n', String(r.points)),
            el('span', 'info', `${who}${r.right}/${r.n} · ${r.cat} · ${r.diff} · ${when(r.at)}`),
          );
          return li;
        })
      : [el('li', 'empty', 'No rounds yet.')]),
  );
}

function renderSide() {
  const all = Object.values(stats.cats).reduce(
    (t, c) => ({ asked: t.asked + c.asked, right: t.right + c.right }),
    { asked: 0, right: 0 },
  );
  $('summary').textContent = stats.rounds
    ? `${stats.rounds} ${stats.rounds === 1 ? 'round' : 'rounds'} · ${pct(all)}% right of ${all.asked}`
    : 'Your record will show here';
  roundList($('best'), stats.best);
  roundList($('recent'), stats.recent);
  bars(
    $('cats'),
    Object.entries(stats.cats)
      .filter(([, t]) => t.asked)
      .sort((a, b) => b[1].asked - a[1].asked)
      .slice(0, 8),
  );
  bars(
    $('diffs'),
    Object.entries(stats.diffs)
      .filter(([, t]) => t.asked)
      .map(([k, t]) => [LEVEL_NAMES[k], t]),
  );
  $('reset').hidden = stats.rounds === 0 && all.asked === 0;
}

// Wiring -------------------------------------------------------------------------------------
for (const [id, options] of Object.entries(SELECTS)) {
  $(id).replaceChildren(
    ...Object.keys(options).map((o) => {
      const option = el('option', '', o);
      option.value = o;
      return option;
    }),
  );
  $(id).addEventListener('change', () => {
    prefs[id] = $(id).value;
    dash.storage.set('prefs', prefs).catch(warn);
    if (!round || finished || (round.i === 0 && picked === -2)) startRound();
  });
}
const showPrefs = () => {
  for (const id of Object.keys(SELECTS)) $(id).value = prefs[id];
};

$('next').addEventListener('click', next);
$('skip').addEventListener('click', () => answer(-1, ''));
$('new').addEventListener('click', () => startRound());
$('reset').addEventListener('click', () => {
  if (Date.now() > resetArmed) {
    resetArmed = Date.now() + 3000;
    $('reset').textContent = 'Click again to clear';
    $('reset').classList.add('armed');
    setTimeout(() => {
      $('reset').textContent = 'Clear record';
      $('reset').classList.remove('armed');
    }, 3000);
    return;
  }
  resetArmed = 0;
  stats = { rounds: 0, cats: {}, diffs: {}, best: [], recent: [] };
  for (const k of Object.keys(LEVEL_NAMES)) stats.diffs[k] = { asked: 0, right: 0 };
  dash.storage.set('stats', stats).catch(warn);
  renderSide();
});
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (/** @type {Element} */ (e.target)?.closest?.('select')) return;
  if (/^[1-6]$/u.test(e.key) && picked === -2 && round && !finished) {
    e.preventDefault();
    answer(Number(e.key) - 1, '');
  } else if (e.key === 's' && picked === -2 && round && !finished) {
    e.preventDefault();
    answer(-1, '');
  } else if (e.key === 'Enter' && !$('next').hidden && e.target !== $('next')) {
    e.preventDefault();
    next();
  }
});

function applyProps(props) {
  names = (Array.isArray(props.players) ? props.players : [])
    .map((n) => String(n).trim().slice(0, 20))
    .filter(Boolean)
    .slice(0, 6);
  // Settings set the round the first time and whenever they change; choices made in the pane
  // are remembered in between.
  const before = keyOf();
  if (!firstProps || !savedPrefs)
    for (const k of Object.keys(DEFAULTS))
      prefs[k] = String(props[k]) in SELECTS[k] ? String(props[k]) : DEFAULTS[k];
  showPrefs();
  renderSide();
  if (firstProps) {
    firstProps = false;
    if (round) show();
    else startRound();
  } else if (keyOf() !== before && (!round || finished || (round.i === 0 && picked === -2)))
    startRound();
}
dash.onProps(applyProps);
applyProps(dash.props);
