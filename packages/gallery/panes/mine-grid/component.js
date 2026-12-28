// A 9×9 grid hiding ten mines. The mines are laid after the first click, never under it; numbers
// count the mines around a square, and an empty square opens its neighbours.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const SIZE = 9;
const MINES = 10;
const N = SIZE * SIZE;
const NEAR = [...Array(N).keys()].map((i) => {
  const r = Math.floor(i / SIZE);
  const c = i % SIZE;
  const out = [];
  for (let dr = -1; dr <= 1; dr += 1)
    for (let dc = -1; dc <= 1; dc += 1) {
      const rr = r + dr;
      const cc = c + dc;
      if ((dr || dc) && rr >= 0 && rr < SIZE && cc >= 0 && cc < SIZE) out.push(rr * SIZE + cc);
    }
  return out;
});

/** @type {any} */
const saved = await dash.storage.get('record').catch(() => undefined);
const whole = (x) => (Number.isInteger(x) && x >= 0 ? Number(x) : 0);
const record = { played: whole(saved?.played), won: whole(saved?.won) };
record.played = Math.max(record.played, record.won);

let mine = [];
let open = [];
let state = 'ready'; // ready, playing, won, lost
let boom = -1;
let focusAt = 0;

function reset() {
  mine = new Array(N).fill(false);
  open = new Array(N).fill(false);
  state = 'ready';
  boom = -1;
  render();
}

function lay(safe) {
  const spots = [...Array(N).keys()].filter((i) => i !== safe);
  for (let k = 0; k < MINES; k += 1) {
    const j = k + Math.floor(Math.random() * (spots.length - k));
    [spots[k], spots[j]] = [spots[j], spots[k]];
    mine[spots[k]] = true;
  }
}

const around = (i) => NEAR[i].filter((j) => mine[j]).length;

function reveal(start) {
  if (state === 'won' || state === 'lost' || open[start]) return;
  if (state === 'ready') {
    lay(start);
    state = 'playing';
  }
  if (mine[start]) {
    state = 'lost';
    boom = start;
    end(false);
    return;
  }
  const queue = [start];
  open[start] = true;
  while (queue.length) {
    const i = queue.pop();
    if (around(i) !== 0) continue;
    for (const j of NEAR[i])
      if (!open[j] && !mine[j]) {
        open[j] = true;
        queue.push(j);
      }
  }
  if (open.filter(Boolean).length === N - MINES) {
    state = 'won';
    end(true);
    return;
  }
  render();
}

function end(won) {
  record.played += 1;
  if (won) record.won += 1;
  dash.storage.set('record', record).catch((err) => dash.log('not saved:', err.code ?? err));
  render();
}

const cells = [...Array(N).keys()].map((i) => {
  const cell = document.createElement('button');
  cell.type = 'button';
  cell.addEventListener('click', () => {
    focusAt = i;
    reveal(i);
  });
  cell.addEventListener('focus', () => {
    focusAt = i;
  });
  return cell;
});
$('board').replaceChildren(...cells);

function render() {
  const over = state === 'won' || state === 'lost';
  cells.forEach((cell, i) => {
    const r = Math.floor(i / SIZE) + 1;
    const c = (i % SIZE) + 1;
    const n = open[i] ? around(i) : 0;
    const showMine = state === 'lost' && mine[i];
    cell.className = `cell ${open[i] ? 'open' : 'hid'}${n ? ` n${n}` : ''}`;
    if (showMine) cell.classList.add('mine');
    if (i === boom) cell.classList.add('boom');
    cell.textContent = n ? String(n) : '';
    cell.tabIndex = i === focusAt ? 0 : -1;
    let label = 'hidden';
    if (showMine) label = i === boom ? 'mine, opened' : 'mine';
    else if (open[i]) label = n ? `${n} mine${n === 1 ? '' : 's'} around` : 'clear';
    cell.setAttribute('aria-label', `Row ${r}, column ${c}: ${label}`);
    cell.setAttribute('aria-disabled', String(open[i] || over));
  });
  $('board').classList.toggle('won', state === 'won');
  const left = N - MINES - open.filter(Boolean).length;
  $('status').textContent =
    state === 'won'
      ? 'Cleared! Every mine found.'
      : state === 'lost'
        ? 'Boom. Press New to try again.'
        : state === 'ready'
          ? `${MINES} mines hidden. Open a square.`
          : `${left} safe squares left`;
  $('record').textContent = record.played
    ? `Won ${record.won} of ${record.played} games`
    : 'No games finished yet';
}

document.addEventListener('keydown', (e) => {
  const target = /** @type {Element} */ (e.target);
  if (!target.classList?.contains('cell')) return;
  if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  e.preventDefault();
  const r = Math.floor(focusAt / SIZE);
  const c = focusAt % SIZE;
  if (e.key === 'ArrowUp') focusAt = ((r + SIZE - 1) % SIZE) * SIZE + c;
  if (e.key === 'ArrowDown') focusAt = ((r + 1) % SIZE) * SIZE + c;
  if (e.key === 'ArrowLeft') focusAt = r * SIZE + ((c + SIZE - 1) % SIZE);
  if (e.key === 'ArrowRight') focusAt = r * SIZE + ((c + 1) % SIZE);
  render();
  cells[focusAt].focus();
});

$('new').addEventListener('click', reset);
reset();
