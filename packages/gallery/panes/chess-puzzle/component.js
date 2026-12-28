// Lichess's daily puzzle on a board drawn in the pane, from the side to move, once an hour
// (cached for an hour) from the keyless public API. The solution is shown on request.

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

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

/** board[row][col], row 0 is rank 8, col 0 is the a-file; null for an empty square. */
function parseFen(fen) {
  const [placement = '', turn = 'w'] = String(fen).split(' ');
  const rows = placement.split('/');
  if (rows.length !== 8) return null;
  const board = rows.map((r) => {
    const row = [];
    for (const ch of r) {
      if (/\d/u.test(ch)) for (let i = 0; i < Number(ch); i++) row.push(null);
      else if (/[kqrbnp]/iu.test(ch)) row.push(ch);
    }
    return row;
  });
  return board.every((r) => r.length === 8) ? { board, turn: turn === 'b' ? 'b' : 'w' } : null;
}

const at = (name) => [8 - Number(name[1]), FILES.indexOf(name[0])];

/** Plays a UCI move on the board and returns it in short notation (no check marks). */
function play(board, uci) {
  const [fr, fc] = at(uci.slice(0, 2));
  const [tr, tc] = at(uci.slice(2, 4));
  const piece = board[fr]?.[fc];
  if (!piece || fc < 0 || tc < 0) return uci;
  const kind = piece.toLowerCase();
  let capture = Boolean(board[tr][tc]);
  let san = '';
  if (kind === 'k' && Math.abs(tc - fc) === 2) {
    const [rookFrom, rookTo] = tc > fc ? [7, 5] : [0, 3];
    board[fr][rookTo] = board[fr][rookFrom];
    board[fr][rookFrom] = null;
    san = tc > fc ? 'O-O' : 'O-O-O';
  } else if (kind === 'p' && fc !== tc && !capture) {
    board[fr][tc] = null; // en passant
    capture = true;
  }
  const promo = uci[4];
  board[tr][tc] = promo ? (piece === piece.toUpperCase() ? promo.toUpperCase() : promo) : piece;
  board[fr][fc] = null;
  if (san) return san;
  const to = uci.slice(2, 4);
  if (kind === 'p')
    return `${capture ? `${uci[0]}x` : ''}${to}${promo ? `=${promo.toUpperCase()}` : ''}`;
  return `${kind.toUpperCase()}${capture ? 'x' : ''}${to}`;
}

function draw(board, flip, marks) {
  const cells = [];
  const coords = dash.props.coordinates !== false;
  for (let i = 0; i < 64; i++) {
    const r = flip ? 7 - Math.floor(i / 8) : Math.floor(i / 8);
    const c = flip ? 7 - (i % 8) : i % 8;
    const name = `${FILES[c]}${String(8 - r)}`;
    const sq = document.createElement('div');
    sq.className = `sq ${(r + c) % 2 ? 'dark' : 'light'}${marks.includes(name) ? ' mark' : ''}`;
    const p = board[r][c];
    if (p) {
      const s = document.createElement('span');
      s.className = p === p.toUpperCase() ? 'pc w' : 'pc b';
      s.textContent = `${GLYPH[p.toLowerCase()]}︎`;
      sq.append(s);
    }
    if (coords && i % 8 === 0) sq.dataset.rank = String(8 - r);
    if (coords && i >= 56) sq.dataset.file = FILES[c];
    cells.push(sq);
  }
  $('board').replaceChildren(...cells);
}

function describe(board) {
  const list = [];
  for (let r = 0; r < 8; r++)
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (p)
        list.push(
          `${p === p.toUpperCase() ? 'white' : 'black'} ${NAMES[p.toLowerCase()]} ${FILES[c]}${String(8 - r)}`,
        );
    }
  return list.join(', ');
}

let puzzle = null;

function render() {
  if (!puzzle) return;
  const pos = parseFen(puzzle.fen);
  if (!pos) return say('Lichess sent a position this pane cannot read.');
  const me = pos.turn;
  const last = String(puzzle.lastMove ?? '');
  draw(pos.board, me === 'b', last.length >= 4 ? [last.slice(0, 2), last.slice(2, 4)] : []);
  $('board').setAttribute(
    'aria-label',
    `Puzzle position, ${me === 'w' ? 'white' : 'black'} to move: ${describe(pos.board)}`,
  );
  $('turn').textContent = `${me === 'w' ? 'White' : 'Black'} to move`;
  $('turn').className = `turn ${me}`;

  // The solution in short notation, numbered from the solver's first move.
  const board = pos.board.map((r) => [...r]);
  const moves = (Array.isArray(puzzle.solution) ? puzzle.solution : []).map((m) =>
    play(board, String(m)),
  );
  let n = 1;
  $('solution').textContent = moves
    .map((m, i) => {
      const white = (me === 'w') === (i % 2 === 0);
      const text = white ? `${String(n)}. ${m}` : i === 0 ? `${String(n)}… ${m}` : m;
      if (!white) n += 1;
      return text;
    })
    .join(' ');
}

async function load() {
  try {
    const res = await dash.fetch('https://lichess.org/api/puzzle/daily', {
      headers: { accept: 'application/json' },
      cache: 3600,
    });
    if (res.status === 429) return say('Lichess asked us to slow down. Trying again later.');
    if (!res.ok) return say(`Lichess answered ${String(res.status)} — trying again later.`);
    /** @type {any} */
    const body = await res.json();
    if (!body?.puzzle?.fen) return say('Lichess sent no puzzle position.');
    puzzle = body.puzzle;
    $('rating').textContent = `Rating ${String(puzzle.rating ?? '–')}`;
    $('themes').textContent = (Array.isArray(puzzle.themes) ? puzzle.themes : [])
      .map((t) =>
        String(t)
          .replace(/([A-Z])/gu, ' $1')
          .toLowerCase(),
      )
      .join(' · ');
    $('open').href =
      `https://lichess.org/training/${encodeURIComponent(String(puzzle.id ?? 'daily'))}`;
    say('');
    render();
  } catch (err) {
    say(`Could not reach Lichess (${String(err?.code ?? 'error')}).`);
  }
}

$('reveal').addEventListener('click', () => {
  const open = $('solution').hidden;
  $('solution').hidden = !open;
  $('reveal').textContent = open ? 'Hide solution' : 'Show solution';
  $('reveal').setAttribute('aria-expanded', String(open));
});
dash.refresh(3600, load);
dash.onProps(render);
