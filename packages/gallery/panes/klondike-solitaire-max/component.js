// Klondike patience with draw one or draw three, standard scoring, a timer, unlimited undo and
// hints. Your record per draw mode (played, won, best time, fewest moves, best score, streaks)
// and the deal in progress are kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const SUITS = ['♠', '♥', '♦', '♣'];
const SUIT_NAMES = ['spades', 'hearts', 'diamonds', 'clubs'];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const RANK_NAMES = ['Ace', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'Jack', 'Queen', 'King'];
const GAP = 4;
const MODES = ['1', '3'];
const suitOf = (c) => Math.floor(c / 13);
const rankOf = (c) => c % 13;
const isRed = (c) => suitOf(c) === 1 || suitOf(c) === 2;
const short = (c) => RANKS[rankOf(c)] + SUITS[suitOf(c)];
const named = (c) => `${RANK_NAMES[rankOf(c)]} of ${SUIT_NAMES[suitOf(c)]}`;
const nat = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);

function shuffled(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function deal(n) {
  const deck = shuffled([...Array(52).keys()]);
  const tab = [];
  for (let i = 0; i < 7; i += 1) tab.push(deck.splice(0, i + 1));
  return {
    n,
    stock: deck,
    waste: [],
    found: [[], [], [], []],
    tab,
    down: [0, 1, 2, 3, 4, 5, 6],
    moves: 0,
    score: 0,
    ms: 0,
    undos: 0,
    hints: 0,
    counted: false,
  };
}

// A saved deal must hold each of the 52 cards exactly once, in a shape a real game can reach.
const isCards = (v) => Array.isArray(v) && v.every((c) => Number.isInteger(c) && c >= 0 && c < 52);
function restore(v) {
  if (!v || typeof v !== 'object') return null;
  const { stock, waste, found, tab, down } = v;
  if (v.n !== 1 && v.n !== 3) return null;
  if (!isCards(stock) || !isCards(waste)) return null;
  if (!Array.isArray(found) || found.length !== 4 || !found.every(isCards)) return null;
  if (!found.every((f, s) => f.every((c, r) => c === s * 13 + r))) return null;
  if (!Array.isArray(tab) || tab.length !== 7 || !tab.every(isCards)) return null;
  if (!Array.isArray(down) || down.length !== 7) return null;
  if (!down.every((d, i) => Number.isInteger(d) && d >= 0 && (d < tab[i].length || d === 0)))
    return null;
  const all = [...stock, ...waste, ...found.flat(), ...tab.flat()];
  if (all.length !== 52 || new Set(all).size !== 52) return null;
  return {
    n: v.n,
    stock,
    waste,
    found,
    tab,
    down,
    moves: nat(v.moves),
    score: nat(v.score),
    ms: nat(v.ms),
    undos: nat(v.undos),
    hints: nat(v.hints),
    counted: v.counted === true || nat(v.moves) > 0,
  };
}

const blankStats = () => ({
  played: 0,
  won: 0,
  bestTime: 0,
  bestMoves: 0,
  bestScore: 0,
  streak: 0,
  bestStreak: 0,
});
const savedStats = /** @type {any} */ (await dash.storage.get('stats').catch(() => undefined));
const stats = {};
for (const m of MODES) {
  stats[m] = blankStats();
  for (const k of Object.keys(stats[m])) stats[m][k] = nat(savedStats?.[m]?.[k]);
}

const propMode = () => (dash.props.draw === 'Three cards' ? 3 : 1);
let nextN = propMode();
let g = restore(await dash.storage.get('game').catch(() => undefined)) ?? deal(nextN);
nextN = g.n;
let sel = null; // { at: 'w' | 'f' | 't', p, i }
let hint = null;
let won = false;
let note = '';
let newArmed = 0;
let resetArmed = 0;
let finishing = false;
let undo = [];
let since = null; // when the clock last started running

const elapsed = () => g.ms + (since === null ? 0 : performance.now() - since);
function clock() {
  const run = g.moves > 0 && !won && !document.hidden;
  if (run && since === null) since = performance.now();
  if (!run && since !== null) {
    g.ms = Math.round(elapsed());
    since = null;
  }
}
const mmss = (ms) => {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = String(Math.floor((s % 3600) / 60));
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${m.padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const done = won
      ? dash.storage.remove('game')
      : dash.storage.set('game', { ...g, ms: Math.round(elapsed()) });
    done.catch((err) => dash.log('not saved:', err.code ?? err));
  }, 800);
}
const saveStats = () =>
  dash.storage.set('stats', stats).catch((err) => dash.log('not saved:', err.code ?? err));

function cardsAt(loc) {
  if (loc.at === 'w') return g.waste.slice(-1);
  if (loc.at === 'f') return g.found[loc.p].slice(-1);
  return g.tab[loc.p].slice(loc.i);
}

function canTab(c, p) {
  const pile = g.tab[p];
  if (!pile.length) return rankOf(c) === 12;
  const top = pile[pile.length - 1];
  return isRed(top) !== isRed(c) && rankOf(top) === rankOf(c) + 1;
}

function legal(loc, dest) {
  const cards = cardsAt(loc);
  if (!cards.length) return false;
  if (dest.at === 'f')
    return (
      cards.length === 1 && loc.at !== 'f' && g.found[suitOf(cards[0])].length === rankOf(cards[0])
    );
  if (loc.at === 't' && loc.p === dest.p) return false;
  return canTab(cards[0], dest.p);
}

function snapshot() {
  undo.push(JSON.stringify(g));
  if (undo.length > 500) undo.shift();
}

function begin() {
  if (!g.counted) {
    g.counted = true;
    stats[g.n].played += 1;
    saveStats();
  }
}

function move(loc, dest, auto = false) {
  if (!auto) snapshot();
  begin();
  let cards;
  if (loc.at === 'w') cards = [g.waste.pop()];
  else if (loc.at === 'f') cards = [g.found[loc.p].pop()];
  else {
    const pile = g.tab[loc.p];
    cards = pile.splice(loc.i);
    if (pile.length && g.down[loc.p] >= pile.length) g.score += 5; // a card turned over
    if (g.down[loc.p] >= pile.length) g.down[loc.p] = Math.max(0, pile.length - 1);
  }
  if (dest.at === 'f') {
    g.found[suitOf(cards[0])].push(cards[0]);
    g.score += 10;
  } else {
    g.tab[dest.p].push(...cards);
    if (loc.at === 'w') g.score += 5;
    if (loc.at === 'f') g.score = Math.max(0, g.score - 15);
  }
  g.moves += 1;
  after();
}

// Where a card goes when tapped twice: home first, then onto a column that takes it.
function autoDest(loc) {
  if (legal(loc, { at: 'f' })) return { at: 'f' };
  const first = cardsAt(loc)[0];
  if (loc.at === 't' && loc.i === 0 && rankOf(first) === 12) return null;
  const order = [...Array(7).keys()].sort(
    (a, b) => (g.tab[a].length ? 0 : 1) - (g.tab[b].length ? 0 : 1),
  );
  for (const p of order) if (legal(loc, { at: 't', p })) return { at: 't', p };
  return null;
}

function after() {
  sel = null;
  hint = null;
  note = '';
  if (g.found.every((f) => f.length === 13)) {
    clock();
    g.ms = Math.round(elapsed());
    since = null;
    won = true;
    const s = stats[g.n];
    s.won += 1;
    s.streak += 1;
    s.bestStreak = Math.max(s.bestStreak, s.streak);
    if (!s.bestTime || g.ms < s.bestTime) s.bestTime = g.ms;
    if (!s.bestMoves || g.moves < s.bestMoves) s.bestMoves = g.moves;
    s.bestScore = Math.max(s.bestScore, g.score);
    saveStats();
  }
  clock();
  save();
  render();
  if (!won && !finishing && !g.stock.length && !g.waste.length && g.down.every((d) => d === 0))
    finish();
}

// With every card face up and the stock used, the rest plays itself.
function finish() {
  finishing = true;
  snapshot();
  const step = () => {
    for (let p = 0; p < 7; p += 1) {
      const pile = g.tab[p];
      if (pile.length && legal({ at: 't', p, i: pile.length - 1 }, { at: 'f' })) {
        move({ at: 't', p, i: pile.length - 1 }, { at: 'f' }, true);
        if (!won) setTimeout(step, 60);
        else finishing = false;
        return;
      }
    }
    finishing = false;
    render();
  };
  setTimeout(step, 150);
}

function draw() {
  if (won || finishing) return;
  if (!g.stock.length && !g.waste.length) return;
  snapshot();
  begin();
  if (g.stock.length) {
    for (let k = 0; k < g.n && g.stock.length; k += 1) g.waste.push(g.stock.pop());
  } else {
    g.stock = g.waste.reverse();
    g.waste = [];
    g.score = Math.max(0, g.score - (g.n === 1 ? 100 : 20));
  }
  g.moves += 1;
  after();
}

function takeBack() {
  if (won || finishing || !undo.length) return;
  const ms = Math.round(elapsed());
  const { undos, hints, counted } = g;
  g = JSON.parse(undo.pop());
  g.ms = ms;
  g.undos = undos + 1;
  g.hints = hints;
  g.counted = counted;
  since = null;
  sel = null;
  hint = null;
  note = 'Move taken back';
  clock();
  save();
  render();
}

// The hint order: send a card home, turn a face-down card over (or empty a column), play the
// waste onto a column, and only then turn the stock.
function findHint() {
  const tops = [];
  if (g.waste.length) tops.push({ at: 'w', p: 0, i: 0 });
  for (let p = 0; p < 7; p += 1)
    if (g.tab[p].length) tops.push({ at: 't', p, i: g.tab[p].length - 1 });
  for (const s of tops) if (legal(s, { at: 'f' })) return { from: s, to: { at: 'f' } };
  for (let p = 0; p < 7; p += 1) {
    const i = g.down[p];
    if (i >= g.tab[p].length || (i === 0 && rankOf(g.tab[p][0]) === 12)) continue;
    for (let q = 0; q < 7; q += 1) {
      if (i === 0 && !g.tab[q].length) continue;
      if (legal({ at: 't', p, i }, { at: 't', p: q }))
        return { from: { at: 't', p, i }, to: { at: 't', p: q } };
    }
  }
  if (g.waste.length)
    for (let q = 0; q < 7; q += 1)
      if (legal({ at: 'w', p: 0, i: 0 }, { at: 't', p: q }))
        return { from: { at: 'w', p: 0, i: 0 }, to: { at: 't', p: q } };
  if (g.stock.length || g.waste.length) return { draw: true };
  return null;
}

function showHint() {
  if (won || finishing) return;
  hint = findHint();
  sel = null;
  g.hints += 1;
  if (!hint) note = 'No moves left. Undo, or deal again';
  else if (hint.draw)
    note = g.stock.length ? 'Hint: turn the stock' : 'Hint: turn the waste back over';
  else {
    const card = cardsAt(hint.from)[0];
    if (hint.to.at === 'f') note = `Hint: send ${short(card)} home`;
    else {
      const pile = g.tab[hint.to.p];
      note = pile.length
        ? `Hint: move ${short(card)} onto ${short(pile[pile.length - 1])}`
        : `Hint: move ${short(card)} to the empty column`;
    }
  }
  render();
}

const same = (a, b) => a && b && a.at === b.at && a.p === b.p && a.i === b.i;

function tapCard(loc) {
  if (won || finishing) return;
  hint = null;
  if (same(sel, loc)) {
    const dest = autoDest(loc);
    if (dest) move(loc, dest);
    else {
      sel = null;
      note = 'That card has no move';
      render();
    }
    return;
  }
  if (sel) {
    const dest = loc.at === 'f' ? { at: 'f' } : loc.at === 't' ? { at: 't', p: loc.p } : null;
    if (dest && legal(sel, dest)) {
      move(sel, dest);
      return;
    }
  }
  sel = loc;
  note = '';
  render();
}

function tapSlot(dest) {
  if (won || finishing) return;
  if (sel && legal(sel, dest)) move(sel, dest);
  else {
    sel = null;
    render();
  }
}

// ---- drawing ----
const table = $('table');
let cw = 46;
let ch = 64;
let colH = 260;

function measure() {
  const w = table.clientWidth;
  const h = table.clientHeight;
  if (w > 0 && h > 0) {
    cw = Math.max(18, Math.min((w - 6 * GAP) / 7, h / 2.6 / 1.4));
    ch = cw * 1.4;
    colH = h - ch - GAP;
  }
  table.style.setProperty('--cw', `${cw.toFixed(1)}px`);
  table.style.setProperty('--ch', `${ch.toFixed(1)}px`);
}

function el(tag, cls, key) {
  const node = document.createElement(tag);
  node.className = cls;
  if (key) node.dataset.key = key;
  if (tag === 'button') /** @type {HTMLButtonElement} */ (node).type = 'button';
  return node;
}

function isHint(loc) {
  if (!hint?.from) return false;
  const f = hint.from;
  if (loc.at === f.at && loc.p === f.p && (loc.at !== 't' || loc.i >= f.i)) return true;
  const t = hint.to;
  if (t.at === 'f') return loc.at === 'f' && loc.p === suitOf(cardsAt(f)[0]);
  return loc.at === 't' && loc.p === t.p && loc.i === g.tab[t.p].length - 1;
}

function face(c, loc) {
  const b = el(loc ? 'button' : 'div', `card${isRed(c) ? ' red' : ''}`, `c${c}`);
  const corner = el('span', 'corner');
  corner.textContent = short(c);
  const big = el('span', 'big');
  big.textContent = SUITS[suitOf(c)];
  big.setAttribute('aria-hidden', 'true');
  b.append(corner, big);
  if (!loc) return b;
  b.setAttribute('aria-label', named(c));
  if (same(sel, loc) || (sel?.at === 't' && loc.at === 't' && sel.p === loc.p && loc.i > sel.i))
    b.classList.add('sel');
  if (isHint(loc)) b.classList.add('hint');
  b.addEventListener('click', () => tapCard(loc));
  return b;
}

function slot(label, key, text, onTap) {
  const b = el('button', 'slot', key);
  b.textContent = text;
  b.setAttribute('aria-label', label);
  b.addEventListener('click', onTap);
  return b;
}

function renderTable() {
  const focusKey = /** @type {HTMLElement} */ (document.activeElement)?.dataset?.key;
  measure();
  const top = [];

  const stock = el('div', 'pile');
  stock.style.gridColumn = '1';
  const stockBtn = slot(
    g.stock.length
      ? `Stock, ${g.stock.length} cards. Draw ${g.n === 1 ? 'one' : 'three'}`
      : g.waste.length
        ? 'Stock is empty. Turn the waste over'
        : 'Stock is empty',
    'stock',
    g.stock.length ? String(g.stock.length) : g.waste.length ? '↻' : '',
    draw,
  );
  if (g.stock.length) stockBtn.classList.add('back');
  if (hint?.draw) stockBtn.classList.add('hint');
  stock.append(stockBtn);
  top.push(stock);

  const waste = el('div', 'pile');
  waste.style.gridColumn = '2 / span 2';
  if (g.waste.length) {
    const shown = g.waste.slice(-g.n);
    shown.forEach((c, k) => {
      const last = k === shown.length - 1;
      const node = face(c, last ? { at: 'w', p: 0, i: 0 } : null);
      node.style.left = `${(k * cw * 0.34).toFixed(1)}px`;
      waste.append(node);
    });
  } else waste.append(el('div', 'slot empty'));
  top.push(waste);

  for (let s = 0; s < 4; s += 1) {
    const f = el('div', 'pile');
    f.style.gridColumn = String(4 + s);
    const pile = g.found[s];
    if (pile.length) f.append(face(pile[pile.length - 1], { at: 'f', p: s, i: pile.length - 1 }));
    else {
      const b = slot(`Empty ${SUIT_NAMES[s]} foundation`, `f${s}`, SUITS[s], () =>
        tapSlot({ at: 'f' }),
      );
      if (s === 1 || s === 2) b.classList.add('red');
      if (isHint({ at: 'f', p: s, i: -1 })) b.classList.add('hint');
      f.append(b);
    }
    top.push(f);
  }

  const cols = [];
  for (let p = 0; p < 7; p += 1) {
    const col = el('div', 'col');
    const pile = g.tab[p];
    const down = g.down[p];
    if (!pile.length) {
      const b = slot(`Empty column ${p + 1}, takes a king`, `t${p}`, 'K', () =>
        tapSlot({ at: 't', p }),
      );
      if (hint?.to?.at === 't' && hint.to.p === p) b.classList.add('hint');
      col.append(b);
    }
    const need = down * ch * 0.12 + Math.max(0, pile.length - down - 1) * ch * 0.3;
    const room = colH - ch;
    const scale = need > room && room > 0 ? room / need : 1;
    let y = 0;
    pile.forEach((c, i) => {
      const node = i < down ? el('div', 'card back') : face(c, { at: 't', p, i });
      node.style.top = `${y.toFixed(1)}px`;
      col.append(node);
      y += (i < down ? ch * 0.12 : ch * 0.3) * scale;
    });
    col.setAttribute('aria-label', `Column ${p + 1}`);
    col.setAttribute('role', 'group');
    cols.push(col);
  }

  $('top').replaceChildren(...top);
  $('cols').replaceChildren(...cols);
  if (focusKey) table.querySelector(`[data-key="${focusKey}"]`)?.focus();
}

function renderMeta() {
  $('meta').textContent = `Score ${g.score} · Moves ${g.moves} · ${mmss(elapsed())}`;
}

function renderStats() {
  const rows = [
    ['Played', (s) => String(s.played)],
    ['Won', (s) => String(s.won)],
    ['Win rate', (s) => (s.played ? `${Math.round((100 * s.won) / s.played)}%` : '–')],
    ['Best time', (s) => (s.bestTime ? mmss(s.bestTime) : '–')],
    ['Fewest moves', (s) => (s.bestMoves ? String(s.bestMoves) : '–')],
    ['Best score', (s) => (s.won ? String(s.bestScore) : '–')],
    ['Streak', (s) => String(s.streak)],
    ['Best streak', (s) => String(s.bestStreak)],
  ];
  $('stats').replaceChildren(
    ...rows.map(([label, fn]) => {
      const tr = document.createElement('tr');
      const th = document.createElement('th');
      th.scope = 'row';
      th.textContent = /** @type {string} */ (label);
      tr.append(th);
      for (const m of MODES) {
        const td = document.createElement('td');
        td.textContent = /** @type {(s: any) => string} */ (fn)(stats[m]);
        if (String(g.n) === m) td.className = 'now';
        tr.append(td);
      }
      return tr;
    }),
  );
}

function render() {
  renderTable();
  renderMeta();
  renderStats();
  $('draw').value = String(nextN);
  $('undo').disabled = won || finishing || !undo.length;
  $('hint').disabled = won || finishing;
  const status = $('status');
  status.classList.toggle('won', won);
  if (won)
    status.textContent = `Solved in ${mmss(g.ms)} with ${g.moves} moves and ${g.score} points!`;
  else if (note) status.textContent = note;
  else if (g.moves === 0)
    status.textContent = `Draw ${g.n === 1 ? 'one' : 'three'}. Tap a card, then where it goes.`;
  else status.textContent = `Draw ${g.n === 1 ? 'one' : 'three'} · stock ${g.stock.length}`;
}

function newGame() {
  if (g.counted && !won && Date.now() > newArmed) {
    newArmed = Date.now() + 3000;
    note = 'Press New deal again to give up this one';
    render();
    return;
  }
  if (g.counted && !won) {
    stats[g.n].streak = 0;
    saveStats();
  }
  newArmed = 0;
  g = deal(nextN);
  undo = [];
  sel = null;
  hint = null;
  since = null;
  won = false;
  finishing = false;
  note = '';
  save();
  render();
}

function setMode(n) {
  nextN = n;
  if (!g.counted || won) {
    g = deal(n);
    undo = [];
    won = false;
    note = '';
    save();
  } else note = `Draw ${n === 1 ? 'one' : 'three'} starts with the next deal`;
  render();
}

$('draw').addEventListener('change', () => setMode(Number($('draw').value) === 3 ? 3 : 1));
$('new').addEventListener('click', newGame);
$('undo').addEventListener('click', takeBack);
$('hint').addEventListener('click', showHint);
$('reset').addEventListener('click', () => {
  if (Date.now() > resetArmed) {
    resetArmed = Date.now() + 3000;
    $('reset').textContent = 'Press again to clear';
    return;
  }
  resetArmed = 0;
  $('reset').textContent = 'Clear record';
  for (const m of MODES) stats[m] = blankStats();
  saveStats();
  render();
});
document.addEventListener('keydown', (e) => {
  if (/** @type {Element} */ (e.target).tagName === 'SELECT') return;
  if (e.key === 'Escape' && (sel || hint)) {
    sel = null;
    hint = null;
    render();
  } else if (e.key === 'd' || e.key === 'D') draw();
  else if (e.key === 'u' || e.key === 'U' || ((e.ctrlKey || e.metaKey) && e.key === 'z')) {
    e.preventDefault();
    takeBack();
  } else if (e.key === 'h' || e.key === 'H') showHint();
});
document.addEventListener('visibilitychange', () => {
  clock();
  if (!document.hidden) renderMeta();
});
const tick = () => {
  if (since !== null) renderMeta();
  setTimeout(tick, 1000);
};
tick();
dash.onProps(() => {
  const n = propMode();
  if (n !== nextN) setMode(n);
});
if (typeof ResizeObserver === 'function') new ResizeObserver(() => renderTable()).observe(table);
dash.onResize(() => renderTable());
clock();
render();
