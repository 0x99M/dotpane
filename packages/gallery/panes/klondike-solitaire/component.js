// Klondike patience dealt in the pane, drawing one card at a time. Tap a card, then the pile it
// goes to, or tap it twice to send it home. The deal in progress is kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const SUITS = ['♠', '♥', '♦', '♣'];
const SUIT_NAMES = ['spades', 'hearts', 'diamonds', 'clubs'];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const RANK_NAMES = ['Ace', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'Jack', 'Queen', 'King'];
const GAP = 4;
const suitOf = (c) => Math.floor(c / 13);
const rankOf = (c) => c % 13;
const isRed = (c) => suitOf(c) === 1 || suitOf(c) === 2;
const named = (c) => `${RANK_NAMES[rankOf(c)]} of ${SUIT_NAMES[suitOf(c)]}`;

function shuffled(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function deal() {
  const deck = shuffled([...Array(52).keys()]);
  const tab = [];
  for (let i = 0; i < 7; i += 1) tab.push(deck.splice(0, i + 1));
  return {
    stock: deck,
    waste: [],
    found: [[], [], [], []],
    tab,
    down: [0, 1, 2, 3, 4, 5, 6],
    moves: 0,
  };
}

// A saved deal must hold each of the 52 cards exactly once, in a shape a real game can reach.
const isCards = (v) => Array.isArray(v) && v.every((c) => Number.isInteger(c) && c >= 0 && c < 52);
function restore(v) {
  if (!v || typeof v !== 'object') return null;
  const { stock, waste, found, tab, down, moves } = v;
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
    stock,
    waste,
    found,
    tab,
    down,
    moves: Number.isInteger(moves) && moves >= 0 ? moves : 0,
  };
}

const savedWins = Number(await dash.storage.get('wins').catch(() => undefined));
let wins = Number.isInteger(savedWins) && savedWins > 0 ? savedWins : 0;
let g = restore(await dash.storage.get('game').catch(() => undefined)) ?? deal();
let sel = null; // { at: 'w' | 'f' | 't', p, i }
let won = false;
let note = '';
let newArmed = 0;
let finishing = false;

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const done = won ? dash.storage.remove('game') : dash.storage.set('game', g);
    done.catch((err) => dash.log('not saved:', err.code ?? err));
  }, 800);
}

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

function take(loc) {
  if (loc.at === 'w') return [g.waste.pop()];
  if (loc.at === 'f') return [g.found[loc.p].pop()];
  const pile = g.tab[loc.p];
  const cards = pile.splice(loc.i);
  // The card under the moved ones turns face up.
  if (g.down[loc.p] >= pile.length) g.down[loc.p] = Math.max(0, pile.length - 1);
  return cards;
}

function move(loc, dest) {
  const cards = take(loc);
  if (dest.at === 'f') g.found[suitOf(cards[0])].push(cards[0]);
  else g.tab[dest.p].push(...cards);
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
  note = '';
  if (g.found.every((f) => f.length === 13)) {
    won = true;
    wins += 1;
    dash.storage.set('wins', wins).catch((err) => dash.log('not saved:', err.code ?? err));
  }
  save();
  render();
  // With every card face up and the stock used, the rest plays itself.
  if (!won && !finishing && !g.stock.length && !g.waste.length && g.down.every((d) => d === 0))
    finish();
}

function finish() {
  finishing = true;
  const step = () => {
    for (let p = 0; p < 7; p += 1) {
      const pile = g.tab[p];
      if (pile.length && legal({ at: 't', p, i: pile.length - 1 }, { at: 'f' })) {
        finishing = !won;
        move({ at: 't', p, i: pile.length - 1 }, { at: 'f' });
        if (!won) setTimeout(step, 70);
        else finishing = false;
        return;
      }
    }
    finishing = false;
  };
  setTimeout(step, 150);
}

function draw() {
  if (won || finishing) return;
  if (g.stock.length) g.waste.push(g.stock.pop());
  else if (g.waste.length) {
    g.stock = g.waste.reverse();
    g.waste = [];
  } else return;
  g.moves += 1;
  after();
}

const same = (a, b) => a && b && a.at === b.at && a.p === b.p && a.i === b.i;

function tapCard(loc) {
  if (won || finishing) return;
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

function face(c, loc) {
  const b = el('button', `card${isRed(c) ? ' red' : ''}`, `c${c}`);
  const corner = el('span', 'corner');
  corner.textContent = RANKS[rankOf(c)] + SUITS[suitOf(c)];
  const big = el('span', 'big');
  big.textContent = SUITS[suitOf(c)];
  big.setAttribute('aria-hidden', 'true');
  b.append(corner, big);
  b.setAttribute('aria-label', named(c));
  if (same(sel, loc) || (sel?.at === 't' && loc.at === 't' && sel.p === loc.p && loc.i > sel.i))
    b.classList.add('sel');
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

function render() {
  const focusKey = /** @type {HTMLElement} */ (document.activeElement)?.dataset?.key;
  measure();
  const top = [];

  const stock = el('div', 'pile');
  stock.style.gridColumn = '1';
  const stockBtn = slot(
    g.stock.length
      ? `Stock, ${g.stock.length} cards. Draw one`
      : g.waste.length
        ? 'Stock is empty. Turn the waste over'
        : 'Stock is empty',
    'stock',
    g.stock.length ? String(g.stock.length) : g.waste.length ? '↻' : '',
    draw,
  );
  if (g.stock.length) stockBtn.classList.add('back');
  stock.append(stockBtn);
  top.push(stock);

  const waste = el('div', 'pile');
  waste.style.gridColumn = '2';
  if (g.waste.length) waste.append(face(g.waste[g.waste.length - 1], { at: 'w', p: 0, i: 0 }));
  else waste.append(el('div', 'slot empty'));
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
      f.append(b);
    }
    top.push(f);
  }

  const cols = [];
  for (let p = 0; p < 7; p += 1) {
    const col = el('div', 'col');
    const pile = g.tab[p];
    const down = g.down[p];
    if (!pile.length)
      col.append(
        slot(`Empty column ${p + 1}, takes a king`, `t${p}`, 'K', () => tapSlot({ at: 't', p })),
      );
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

  const status = $('status');
  status.classList.toggle('won', won);
  if (won) status.textContent = `Solved in ${g.moves} moves! ${wins} won so far.`;
  else if (note) status.textContent = note;
  else
    status.textContent = `Moves ${g.moves} · Stock ${g.stock.length}${wins ? ` · Won ${wins}` : ''}`;
}

function newGame() {
  if (g.moves > 0 && !won && Date.now() > newArmed) {
    newArmed = Date.now() + 3000;
    $('status').textContent = 'Press New deal again to give up this one';
    return;
  }
  newArmed = 0;
  g = deal();
  sel = null;
  won = false;
  finishing = false;
  note = '';
  save();
  render();
}

$('new').addEventListener('click', newGame);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && sel) {
    sel = null;
    render();
  } else if (e.key === 'd' || e.key === 'D') draw();
});
if (typeof ResizeObserver === 'function') new ResizeObserver(() => render()).observe(table);
dash.onResize(() => render());
render();
