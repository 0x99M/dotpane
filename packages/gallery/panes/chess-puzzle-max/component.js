// Play Lichess's daily puzzle in the pane. The puzzle comes from the keyless public API once an
// hour (cached for an hour). Each move is checked against the solution and the reply is played
// for you. Solved days are kept in dash.storage for a 30-day record and a streak.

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
const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const NAMES = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
const FILES = 'abcdefgh';
const DAY = 86400000;

let puzzle = null;
let board = [];
let me = 'w';
let step = 0;
let selected = '';
let marks = [];
let sans = [];
let mistakes = 0;
let helped = false;
let busy = false;
let round = 0;
/** solved[YYYY-MM-DD] = { id, m: mistakes, h: needed help } */
let solved = {};

function dayKey(t) {
  const d = new Date(t);
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function parseFen(fen) {
  const [placement = '', turn = 'w'] = String(fen).split(' ');
  const rows = placement.split('/');
  if (rows.length !== 8) return null;
  const b = rows.map((r) => {
    const row = [];
    for (const ch of r) {
      if (/\d/u.test(ch)) for (let i = 0; i < Number(ch); i++) row.push(null);
      else if (/[kqrbnp]/iu.test(ch)) row.push(ch);
    }
    return row;
  });
  return b.every((r) => r.length === 8) ? { board: b, turn: turn === 'b' ? 'b' : 'w' } : null;
}

const at = (name) => [8 - Number(name[1]), FILES.indexOf(name[0])];
const pieceAt = (name) => board[at(name)[0]]?.[at(name)[1]] ?? null;
const sideOf = (p) => (p === p.toUpperCase() ? 'w' : 'b');

/** Plays a UCI move and returns it in short notation (no check marks). */
function play(uci) {
  const [fr, fc] = at(uci.slice(0, 2));
  const [tr, tc] = at(uci.slice(2, 4));
  const piece = board[fr]?.[fc];
  if (!piece) return uci;
  const kind = piece.toLowerCase();
  let capture = Boolean(board[tr][tc]);
  let san = '';
  if (kind === 'k' && Math.abs(tc - fc) === 2) {
    const [rookFrom, rookTo] = tc > fc ? [7, 5] : [0, 3];
    board[fr][rookTo] = board[fr][rookFrom];
    board[fr][rookFrom] = null;
    san = tc > fc ? 'O-O' : 'O-O-O';
  } else if (kind === 'p' && fc !== tc && !capture) {
    board[fr][tc] = null;
    capture = true;
  }
  const promo = uci[4];
  board[tr][tc] = promo ? (sideOf(piece) === 'w' ? promo.toUpperCase() : promo) : piece;
  board[fr][fc] = null;
  marks = [uci.slice(0, 2), uci.slice(2, 4)];
  if (san) return san;
  const to = uci.slice(2, 4);
  if (kind === 'p')
    return `${capture ? `${uci[0]}x` : ''}${to}${promo ? `=${promo.toUpperCase()}` : ''}`;
  return `${kind.toUpperCase()}${capture ? 'x' : ''}${to}`;
}

function solution() {
  return Array.isArray(puzzle?.solution) ? puzzle.solution.map(String) : [];
}

function status(text, kind = '') {
  $('status').textContent = text;
  $('status').className = `status ${kind}`;
}

function draw() {
  const flip = me === 'b';
  const coords = dash.props.coordinates !== false;
  const cells = [];
  for (let i = 0; i < 64; i++) {
    const r = flip ? 7 - Math.floor(i / 8) : Math.floor(i / 8);
    const c = flip ? 7 - (i % 8) : i % 8;
    const name = `${FILES[c]}${String(8 - r)}`;
    const p = board[r]?.[c] ?? null;
    const sq = document.createElement('button');
    sq.type = 'button';
    sq.className = `sq ${(r + c) % 2 ? 'dark' : 'light'}${marks.includes(name) ? ' mark' : ''}${selected === name ? ' sel' : ''}`;
    sq.dataset.sq = name;
    sq.setAttribute(
      'aria-label',
      `${name}${p ? `, ${sideOf(p) === 'w' ? 'white' : 'black'} ${NAMES[p.toLowerCase()]}` : ''}`,
    );
    if (selected === name) sq.setAttribute('aria-pressed', 'true');
    if (p) {
      const s = document.createElement('span');
      s.className = `pc ${sideOf(p)}`;
      s.setAttribute('aria-hidden', 'true');
      s.textContent = `${GLYPH[p.toLowerCase()]}︎`;
      sq.append(s);
    }
    if (coords && i % 8 === 0) sq.dataset.rank = String(8 - r);
    if (coords && i >= 56) sq.dataset.file = FILES[c];
    cells.push(sq);
  }
  $('board').replaceChildren(...cells);

  let n = 1;
  $('moves').replaceChildren(
    ...sans.map((m, i) => {
      const white = (me === 'w') === (i % 2 === 0);
      const li = document.createElement('li');
      li.className = i % 2 === 0 ? 'mine' : 'theirs';
      li.textContent = white ? `${String(n)}. ${m}` : i === 0 ? `${String(n)}… ${m}` : m;
      if (!white) n += 1;
      return li;
    }),
  );
}

function renderRecord() {
  const today = Date.now();
  const cells = [];
  for (let i = 29; i >= 0; i--) {
    const k = dayKey(today - i * DAY);
    const s = solved[k];
    const li = document.createElement('li');
    li.className = s ? (s.m === 0 && !s.h ? 'clean' : 'helped') : 'none';
    li.title = `${new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short' }).format(today - i * DAY)}: ${s ? (s.m === 0 && !s.h ? 'solved first try' : 'solved with help or retries') : 'not solved'}`;
    cells.push(li);
  }
  $('days').replaceChildren(...cells);
  let streak = 0;
  for (let i = solved[dayKey(today)] ? 0 : 1; solved[dayKey(today - i * DAY)]; i++) streak += 1;
  const count = Object.keys(solved).filter((k) => k >= dayKey(today - 29 * DAY)).length;
  $('streak').textContent = `${String(count)} solved · streak ${String(streak)}`;
  $('days').setAttribute(
    'aria-label',
    `Solved ${String(count)} of the last 30 daily puzzles, a streak of ${String(streak)} days`,
  );
}

/** Ends the puzzle; a shown solution is not counted as solved. */
async function finish(revealed = false) {
  $('hint').disabled = true;
  $('solve').disabled = true;
  if (revealed) return status('That is the solution. Start over to play it yourself.');
  status(
    mistakes === 0 && !helped ? 'Solved on the first try. Well played!' : 'Solved. Well done!',
    'good',
  );
  const today = dayKey(Date.now());
  if (solved[today]?.id !== String(puzzle.id)) {
    solved[today] = { id: String(puzzle.id), m: mistakes, h: helped };
    const oldest = dayKey(Date.now() - 60 * DAY);
    solved = Object.fromEntries(Object.entries(solved).filter(([k]) => k >= oldest));
    await dash.storage.set('solved', solved).catch(() => undefined);
  }
  renderRecord();
}

/** Plays the opponent's reply after a short pause, then hands the move back. */
function reply() {
  busy = true;
  const mine = round;
  setTimeout(() => {
    if (mine !== round) return;
    sans.push(play(solution()[step]));
    step += 1;
    busy = false;
    draw();
    if (step >= solution().length) void finish();
    else status('Your move again.', '');
  }, 450);
}

function tryMove(from, to) {
  const want = solution()[step] ?? '';
  selected = '';
  if (want.slice(0, 4) === `${from}${to}`) {
    sans.push(play(want));
    step += 1;
    draw();
    if (step >= solution().length) return void finish();
    status('Correct! Keep going.', 'good');
    reply();
  } else {
    mistakes += 1;
    status('Not this one. Try again.', 'bad');
    draw();
  }
}

function onSquare(name) {
  if (!puzzle || busy || step >= solution().length) return;
  const p = pieceAt(name);
  if (p && sideOf(p) === me) {
    selected = selected === name ? '' : name;
    draw();
    return;
  }
  if (selected) tryMove(selected, name);
}

function reset() {
  round += 1;
  const pos = parseFen(puzzle?.fen);
  if (!pos) return status('Lichess sent a position this pane cannot read.', 'bad');
  board = pos.board;
  me = pos.turn;
  step = 0;
  selected = '';
  sans = [];
  mistakes = 0;
  helped = false;
  busy = false;
  const last = String(puzzle.lastMove ?? '');
  marks = last.length >= 4 ? [last.slice(0, 2), last.slice(2, 4)] : [];
  $('turn').textContent = `${me === 'w' ? 'White' : 'Black'} to move`;
  $('turn').className = `turn ${me}`;
  $('hint').disabled = false;
  $('solve').disabled = false;
  const done = solved[dayKey(Date.now())]?.id === String(puzzle.id);
  status(
    done
      ? 'You solved today’s puzzle. Play it again if you like.'
      : `Find the best move for ${me === 'w' ? 'White' : 'Black'}. Click a piece, then its square.`,
  );
  draw();
}

async function load() {
  try {
    const res = await dash.fetch('https://lichess.org/api/puzzle/daily', {
      headers: { accept: 'application/json' },
      cache: 3600,
    });
    if (res.status === 429)
      return status('Lichess asked us to slow down. Trying again later.', 'bad');
    if (!res.ok)
      return status(`Lichess answered ${String(res.status)} — trying again later.`, 'bad');
    /** @type {any} */
    const body = await res.json();
    if (!body?.puzzle?.fen) return status('Lichess sent no puzzle position.', 'bad');
    const fresh = body.puzzle.id !== puzzle?.id;
    puzzle = body.puzzle;
    $('rating').textContent =
      `Rating ${String(puzzle.rating ?? '–')} · ${new Intl.NumberFormat('en', { notation: 'compact' }).format(Number(puzzle.plays) || 0)} plays`;
    $('themes').textContent = (Array.isArray(puzzle.themes) ? puzzle.themes : [])
      .map((t) =>
        String(t)
          .replace(/([A-Z])/gu, ' $1')
          .toLowerCase(),
      )
      .join(' · ');
    const perf = body.game?.perf?.name;
    $('game').textContent = perf
      ? `From a ${String(perf).toLowerCase()} game${body.game?.clock ? ` (${String(body.game.clock)})` : ''}, after move ${String(Math.ceil((Number(puzzle.initialPly) + 1) / 2) || '?')}`
      : '';
    $('open').href =
      `https://lichess.org/training/${encodeURIComponent(String(puzzle.id ?? 'daily'))}`;
    if (fresh) reset();
  } catch (err) {
    status(`Could not reach Lichess (${String(err?.code ?? 'error')}).`, 'bad');
  }
}

$('board').addEventListener('click', (e) => {
  const target = /** @type {HTMLElement} */ (e.target);
  const sq = target.closest('[data-sq]');
  if (sq) onSquare(String(sq.getAttribute('data-sq')));
});
$('hint').addEventListener('click', () => {
  const want = solution()[step];
  if (!want || busy) return;
  helped = true;
  selected = want.slice(0, 2);
  status(`Move the ${NAMES[String(pieceAt(selected)).toLowerCase()] ?? 'piece'} on ${selected}.`);
  draw();
});
$('solve').addEventListener('click', () => {
  if (!puzzle || busy) return;
  helped = true;
  while (step < solution().length) {
    sans.push(play(solution()[step]));
    step += 1;
  }
  selected = '';
  draw();
  void finish(true);
});
$('reset').addEventListener('click', () => {
  if (puzzle) reset();
});
dash.onProps(() => {
  if (puzzle) draw();
});

async function start() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('solved');
    if (saved && typeof saved === 'object') solved = saved;
  } catch {
    // a fresh record
  }
  renderRecord();
  dash.refresh(3600, load);
}
void start();
