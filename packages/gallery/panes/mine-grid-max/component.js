// The hidden-mines grid in three sizes: flags, a first click that always opens a clear area,
// quick-open on numbers, a timer, and the best times, wins and streaks per size in storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const SIZES = {
  Small: { cols: 9, rows: 9, mines: 10 },
  Medium: { cols: 16, rows: 16, mines: 40 },
  Large: { cols: 30, rows: 16, mines: 99 },
};
const NAMES = Object.keys(SIZES);
const whole = (x) => (Number.isInteger(x) && x >= 0 ? Number(x) : 0);

function cleanStats(v) {
  const out = {};
  for (const name of NAMES) {
    const s = v?.[name];
    const times = (Array.isArray(s?.times) ? s.times : [])
      .filter((t) => whole(t?.t) > 0 && whole(t?.at) > 0)
      .map((t) => ({ t: t.t, at: t.at }))
      .sort((a, b) => a.t - b.t)
      .slice(0, 5);
    const won = Math.max(whole(s?.won), times.length);
    out[name] = {
      played: Math.max(whole(s?.played), won),
      won,
      streak: whole(s?.streak),
      bestStreak: Math.max(whole(s?.bestStreak), whole(s?.streak)),
      times,
    };
  }
  return out;
}

const stats = cleanStats(await dash.storage.get('stats').catch(() => undefined));
let size = 'Medium';
let cfg = SIZES[size];
let count = 0;
let near = [];
let mine = [];
let open = [];
let flag = [];
let state = 'ready'; // ready, playing, won, lost
let boom = -1;
let focusAt = 0;
let flagMode = false;
let startedAt = 0;
let finalTime = 0;
let clock;
let freshAt = 0;
let cells = [];

function neighbours() {
  const { cols, rows } = cfg;
  return [...Array(count).keys()].map((i) => {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const out = [];
    for (let dr = -1; dr <= 1; dr += 1)
      for (let dc = -1; dc <= 1; dc += 1) {
        const rr = r + dr;
        const cc = c + dc;
        if ((dr || dc) && rr >= 0 && rr < rows && cc >= 0 && cc < cols) out.push(rr * cols + cc);
      }
    return out;
  });
}

function fmt(ms, tenths) {
  const s = ms / 1000;
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  const sec = tenths ? rest.toFixed(1).padStart(4, '0') : String(Math.floor(rest)).padStart(2, '0');
  return `${m}:${sec}`;
}

const elapsed = () =>
  state === 'playing' ? Date.now() - startedAt : state === 'ready' ? 0 : finalTime;

function tick() {
  $('time').textContent = fmt(elapsed(), false);
  clearTimeout(clock);
  if (state === 'playing') clock = setTimeout(tick, 1000 - (elapsed() % 1000));
}

function setup(name) {
  size = name;
  cfg = SIZES[name];
  count = cfg.cols * cfg.rows;
  near = neighbours();
  mine = new Array(count).fill(false);
  open = new Array(count).fill(false);
  flag = new Array(count).fill(false);
  state = 'ready';
  boom = -1;
  focusAt = 0;
  freshAt = 0;
  clearTimeout(clock);
  const board = $('board');
  board.style.setProperty('--cols', String(cfg.cols));
  board.style.setProperty('--rows', String(cfg.rows));
  board.classList.toggle('dense', cfg.cols > 16);
  board.setAttribute('aria-label', `Mine field, ${cfg.cols} by ${cfg.rows}`);
  cells = [...Array(count).keys()].map((i) => {
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.addEventListener('click', () => {
      focusAt = i;
      if (flagMode && !open[i]) toggleFlag(i);
      else reveal(i);
    });
    cell.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      focusAt = i;
      toggleFlag(i);
    });
    cell.addEventListener('focus', () => {
      focusAt = i;
    });
    return cell;
  });
  board.replaceChildren(...cells);
  $('size').value = name;
  tick();
  render();
}

// Mines go anywhere but the first square and its neighbours, so the first click opens an area.
function lay(start) {
  const keepClear = new Set([start, ...near[start]]);
  let spots = [...Array(count).keys()].filter((i) => !keepClear.has(i));
  if (spots.length < cfg.mines) spots = [...Array(count).keys()].filter((i) => i !== start);
  for (let k = 0; k < cfg.mines; k += 1) {
    const j = k + Math.floor(Math.random() * (spots.length - k));
    [spots[k], spots[j]] = [spots[j], spots[k]];
    mine[spots[k]] = true;
  }
}

const around = (i) => near[i].filter((j) => mine[j]).length;
const flagsAround = (i) => near[i].filter((j) => flag[j]).length;

function openFrom(list) {
  const queue = [];
  for (const i of list) {
    if (open[i] || flag[i]) continue;
    if (mine[i]) {
      boom = i;
      return false;
    }
    open[i] = true;
    queue.push(i);
  }
  while (queue.length) {
    const i = queue.pop();
    if (around(i) !== 0) continue;
    for (const j of near[i])
      if (!open[j] && !mine[j] && !flag[j]) {
        open[j] = true;
        queue.push(j);
      }
  }
  return true;
}

function reveal(i) {
  if (state === 'won' || state === 'lost' || flag[i]) return;
  if (state === 'ready') {
    lay(i);
    state = 'playing';
    startedAt = Date.now();
    tick();
  }
  let safe;
  if (open[i]) {
    // Quick-open: a number whose mines are all flagged opens its other neighbours.
    const n = around(i);
    if (n === 0 || flagsAround(i) !== n) return;
    safe = openFrom(near[i]);
  } else safe = openFrom([i]);
  if (!safe) end(false);
  else if (open.filter(Boolean).length === count - cfg.mines) end(true);
  else render();
}

function toggleFlag(i) {
  if (state === 'won' || state === 'lost' || open[i]) return;
  flag[i] = !flag[i];
  render();
}

function end(won) {
  finalTime = Date.now() - startedAt;
  state = won ? 'won' : 'lost';
  tick();
  const s = stats[size];
  s.played += 1;
  if (won) {
    s.won += 1;
    s.streak += 1;
    s.bestStreak = Math.max(s.bestStreak, s.streak);
    freshAt = Date.now();
    s.times = [...s.times, { t: finalTime, at: freshAt }].sort((a, b) => a.t - b.t).slice(0, 5);
    for (let i = 0; i < count; i += 1) if (mine[i]) flag[i] = true;
  } else s.streak = 0;
  dash.storage.set('stats', stats).catch((err) => dash.log('not saved:', err.code ?? err));
  render();
}

function render() {
  const lost = state === 'lost';
  const over = lost || state === 'won';
  cells.forEach((cell, i) => {
    const r = Math.floor(i / cfg.cols) + 1;
    const c = (i % cfg.cols) + 1;
    const n = open[i] ? around(i) : 0;
    const cls = ['cell', open[i] ? 'open' : 'hid'];
    let text = n ? String(n) : '';
    let label = 'hidden';
    if (n) cls.push(`n${n}`);
    if (open[i]) label = n ? `${n} mine${n === 1 ? '' : 's'} around` : 'clear';
    if (flag[i] && !(lost && !mine[i])) {
      cls.push('flag');
      label = 'flagged';
    }
    if (lost && mine[i] && !flag[i]) {
      cls.push('mine');
      label = i === boom ? 'mine, opened' : 'mine';
    }
    if (i === boom) cls.push('boom');
    if (lost && flag[i] && !mine[i]) {
      cls.push('misflag');
      text = '×';
      label = 'flagged, but no mine';
    }
    cell.className = cls.join(' ');
    cell.textContent = text;
    cell.tabIndex = i === focusAt ? 0 : -1;
    cell.setAttribute('aria-label', `Row ${r}, column ${c}: ${label}`);
    cell.setAttribute('aria-disabled', String(over));
  });
  $('board').classList.toggle('won', state === 'won');
  const flags = flag.filter(Boolean).length;
  $('left').textContent = String(cfg.mines - flags);
  $('flag').setAttribute('aria-pressed', String(flagMode));
  const s = stats[size];
  const best = s.times[0];
  const isBest = state === 'won' && best && best.at === freshAt;
  $('status').textContent =
    state === 'won'
      ? isBest
        ? `Cleared in ${fmt(finalTime, true)}, a new best!`
        : `Cleared in ${fmt(finalTime, true)}`
      : lost
        ? 'Boom. Press New for another go.'
        : state === 'ready'
          ? 'Open any square to start'
          : '';
  renderSide();
}

function renderSide() {
  const s = stats[size];
  $('sizeName').textContent = size;
  $('best').replaceChildren(
    ...s.times.map((t) => {
      const li = document.createElement('li');
      if (t.at === freshAt) li.className = 'fresh';
      const b = document.createElement('b');
      b.textContent = fmt(t.t, true);
      const span = document.createElement('span');
      span.textContent = new Date(t.at).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
      });
      li.append(b, span);
      return li;
    }),
  );
  $('nobest').hidden = s.times.length > 0;
  const rows = [
    ['Played', String(s.played)],
    ['Won', String(s.won)],
    ['Win rate', s.played ? `${Math.round((s.won / s.played) * 100)}%` : '–'],
    ['Streak', String(s.streak)],
    ['Best streak', String(s.bestStreak)],
  ];
  $('stats').replaceChildren(
    ...rows.flatMap(([k, v]) => {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      return [dt, dd];
    }),
  );
}

function moveFocus(key) {
  const { cols, rows } = cfg;
  const r = Math.floor(focusAt / cols);
  const c = focusAt % cols;
  if (key === 'ArrowUp') focusAt = ((r + rows - 1) % rows) * cols + c;
  if (key === 'ArrowDown') focusAt = ((r + 1) % rows) * cols + c;
  if (key === 'ArrowLeft') focusAt = r * cols + ((c + cols - 1) % cols);
  if (key === 'ArrowRight') focusAt = r * cols + ((c + 1) % cols);
  render();
  cells[focusAt].focus();
}

document.addEventListener('keydown', (e) => {
  const target = /** @type {Element} */ (e.target);
  if (!target.classList?.contains('cell') || e.ctrlKey || e.metaKey || e.altKey) return;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) moveFocus(e.key);
  else if (e.key === 'f' || e.key === 'F') toggleFlag(focusAt);
  else return;
  e.preventDefault();
});

$('size').replaceChildren(
  ...NAMES.map((name) => {
    const option = document.createElement('option');
    option.value = name;
    const { cols, rows, mines } = SIZES[name];
    option.textContent = `${name} ${cols}×${rows}, ${mines}`;
    return option;
  }),
);
$('size').addEventListener('change', (e) => setup(e.target.value));
$('new').addEventListener('click', () => setup(size));
$('flag').addEventListener('click', () => {
  flagMode = !flagMode;
  render();
});

function applyProps(props) {
  const name = String(props.size);
  setup(NAMES.includes(name) ? name : 'Medium');
}
dash.onProps(applyProps);
applyProps(dash.props);
