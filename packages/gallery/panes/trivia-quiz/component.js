// Rounds of ten trivia questions from the keyless Open Trivia Database (CC BY-SA 4.0). One call
// fetches 50 questions, kept in dash.storage with the round in progress and your score.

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
const ROUND = 10;
const BATCH = 50;
const DIFFS = { Any: '', Easy: 'easy', Medium: 'medium', Hard: 'hard' };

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
const text = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;

// One question, from the API (URL-encoded) or from storage (already decoded); else null.
function item(v, encoded) {
  const d = encoded ? decode : String;
  if (!v || typeof v !== 'object') return null;
  const q = v.question ?? v.q;
  const a = v.correct_answer ?? v.a;
  const w = v.incorrect_answers ?? v.w;
  if (!text(q, 600) || !text(a, 200) || !Array.isArray(w) || !w.length || w.length > 5) return null;
  if (!w.every((x) => text(x, 200))) return null;
  const out = {
    id: '',
    q: d(q),
    a: d(a),
    w: w.map(d),
    c: text(v.category ?? v.c, 80) ? d(v.category ?? v.c) : 'Trivia',
    l: ['easy', 'medium', 'hard'].includes(v.difficulty ?? v.l) ? (v.difficulty ?? v.l) : '',
  };
  out.id = hash(out.q);
  return out;
}

const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
const [savedPool, savedSeen, savedStats, savedRound] = /** @type {any[]} */ (
  await Promise.all(
    ['pool', 'seen', 'stats', 'round'].map((k) => dash.storage.get(k).catch(() => undefined)),
  )
);
const listOf = (v) => (Array.isArray(v) ? v : []).map((x) => item(x, false)).filter(Boolean);
let pool = {
  key: typeof savedPool?.key === 'string' ? savedPool.key : '',
  items: listOf(savedPool?.items),
};
let seen = (Array.isArray(savedSeen) ? savedSeen : [])
  .filter((s) => typeof s === 'string' && s.length < 12)
  .slice(-600);
const stats = {
  rounds: count(savedStats?.rounds),
  asked: count(savedStats?.asked),
  right: count(savedStats?.right),
  best: Math.min(ROUND, count(savedStats?.best)),
};
stats.right = Math.min(stats.right, stats.asked);
let round = null;
{
  const items = listOf(savedRound?.items).slice(0, ROUND);
  const i = count(savedRound?.i);
  if (items.length && i < items.length && typeof savedRound?.key === 'string')
    round = { key: savedRound.key, items, i, right: Math.min(count(savedRound.right), i) };
}

let diff = '';
let picked = -1;
let order = [];
let busy = false;
let finished = false;

const warn = (err) => dash.log('not saved:', err.code ?? err);
const shuffled = (list) => {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const clean = (q) => ({ q: q.q, a: q.a, w: q.w, c: q.c, l: q.l });

function say(message) {
  $('progress').textContent = 'Trivia';
  $('score').textContent = '';
  $('meta').textContent = '';
  $('question').textContent = message;
  $('answers').replaceChildren();
  $('done').hidden = true;
  $('next').hidden = true;
}

async function fetchBatch() {
  const url = `https://opentdb.com/api.php?amount=${BATCH}&encode=url3986${diff ? `&difficulty=${diff}` : ''}`;
  const res = await dash.fetch(url, { cache: 300 });
  if (res.status === 429)
    throw new Error('Open Trivia DB asks for a short pause. Try again in a few seconds.');
  if (!res.ok) throw new Error(`Open Trivia DB answered ${res.status}. Try again later.`);
  /** @type {any} */
  const body = await res.json();
  if (body?.response_code === 5)
    throw new Error('Open Trivia DB asks for a short pause. Try again in a few seconds.');
  if (body?.response_code !== 0 || !Array.isArray(body.results))
    throw new Error('Open Trivia DB had no questions for this choice.');
  return body.results.map((r) => item(r, true)).filter(Boolean);
}

async function startRound() {
  if (busy) return;
  busy = true;
  finished = false;
  say('Fetching questions…');
  const key = diff || 'any';
  const unseen = () => (pool.key === key ? pool.items.filter((q) => !seen.includes(q.id)) : []);
  let fresh = unseen();
  let problem = '';
  if (fresh.length < ROUND) {
    try {
      const items = await fetchBatch();
      pool = { key, items };
      dash.storage.set('pool', { key, items: items.map(clean) }).catch(warn);
    } catch (err) {
      problem = err?.code ? `Could not reach Open Trivia DB (${err.code}).` : String(err.message);
    }
    fresh = unseen();
  }
  busy = false;
  if (!fresh.length) {
    say(
      problem ||
        'You have answered every question fetched so far. Fresh ones come in a few minutes.',
    );
    $('new').textContent = 'Try again';
    return;
  }
  $('new').textContent = 'New round';
  round = { key, items: fresh.slice(0, ROUND), i: 0, right: 0 };
  saveRound();
  show();
}

function saveRound() {
  if (!round || finished) dash.storage.remove('round').catch(warn);
  else dash.storage.set('round', { ...round, items: round.items.map(clean) }).catch(warn);
}

function show() {
  const q = round.items[round.i];
  picked = -1;
  order =
    q.w.length === 1 && ['True', 'False'].includes(q.a)
      ? ['True', 'False']
      : shuffled([q.a, ...q.w]);
  $('done').hidden = true;
  $('next').hidden = true;
  $('progress').textContent = `Question ${round.i + 1} of ${round.items.length}`;
  $('score').textContent = `${round.right} right`;
  $('meta').textContent = [q.c, q.l].filter(Boolean).join(' · ');
  $('question').textContent = q.q;
  $('answers').replaceChildren(
    ...order.map((answer, n) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = answer;
      button.setAttribute('aria-keyshortcuts', String(n + 1));
      button.addEventListener('click', () => choose(n));
      return button;
    }),
  );
}

function choose(n) {
  if (!round || finished || picked >= 0 || n >= order.length) return;
  const q = round.items[round.i];
  picked = n;
  const right = order[n] === q.a;
  if (right) round.right += 1;
  stats.asked += 1;
  if (right) stats.right += 1;
  seen = [...seen.filter((s) => s !== q.id), q.id].slice(-600);
  dash.storage.set('seen', seen).catch(warn);
  [...$('answers').children].forEach((button, i) => {
    button.disabled = true;
    if (order[i] === q.a) button.className = 'right';
    else if (i === n) button.className = 'wrong';
    else button.className = 'faded';
  });
  $('question').textContent = `${q.q} — ${right ? 'Right!' : `It's ${q.a}.`}`;
  $('score').textContent = `${round.right} right`;
  round.i += 1;
  const last = round.i >= round.items.length;
  $('next').textContent = last ? 'See score' : 'Next';
  $('next').hidden = false;
  if (last) {
    stats.rounds += 1;
    if (round.items.length === ROUND) stats.best = Math.max(stats.best, round.right);
    finished = true;
  }
  dash.storage.set('stats', stats).catch(warn);
  saveRound();
  $('next').focus();
}

function next() {
  if (!round) return;
  if (!finished) {
    show();
    return;
  }
  $('progress').textContent = 'Round over';
  $('meta').textContent = '';
  $('question').textContent = '';
  $('answers').replaceChildren();
  $('next').hidden = true;
  $('done').hidden = false;
  const n = round.items.length;
  $('result').textContent = `${round.right} of ${n}`;
  const share = stats.asked ? Math.round((stats.right / stats.asked) * 100) : 0;
  $('record').textContent =
    `Best round ${stats.best} of ${ROUND} · ${stats.rounds} ${stats.rounds === 1 ? 'round' : 'rounds'} · ${share}% right overall`;
  round = null;
}

$('next').addEventListener('click', next);
$('new').addEventListener('click', () => startRound());
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (/^[1-6]$/u.test(e.key) && picked < 0) {
    e.preventDefault();
    choose(Number(e.key) - 1);
  } else if (e.key === 'Enter' && !$('next').hidden && e.target !== $('next')) {
    e.preventDefault();
    next();
  }
});

let started = false;
function applyProps(props) {
  const next = DIFFS[props.difficulty] ?? '';
  const changed = next !== diff;
  diff = next;
  if (!started) {
    started = true;
    if (round && round.key === (diff || 'any')) show();
    else startRound();
  } else if (changed && (!round || (round.i === 0 && picked < 0) || finished)) startRound();
}
dash.onProps(applyProps);
applyProps(dash.props);
