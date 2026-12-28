// A single-elimination bracket kept in dash.storage: 2 to 16 entrants, seed 1 meets the lowest
// seed, top seeds get byes when the field is not full, and clicking a name sends them through.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const BYE = -1;
const TBD = -2;
const MAX = 16;

const fromProps = (props) =>
  (Array.isArray(props.entrants) ? props.entrants : [])
    .map((n) => String(n).trim())
    .filter(Boolean)
    .slice(0, MAX);

/** @type {{ names: string[], picks: Record<string, number> }} */
let state = { names: fromProps(dash.props), picks: {} };
/** @type {any} */
const saved = await dash.storage.get('bracket').catch(() => undefined);
if (saved && Array.isArray(saved.names)) {
  state = {
    names: saved.names.map(String).slice(0, MAX),
    picks: saved.picks && typeof saved.picks === 'object' ? saved.picks : {},
  };
}
let editing = state.names.length < 2;
let touched = Boolean(saved);
let timer;

// Save a second after the last change, which keeps well under 60 writes a minute.
function save() {
  touched = true;
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('bracket', state).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

/** Slot order for a bracket of `size`: seed 1 meets the last seed, seeds 1 and 2 meet last. */
function seedOrder(size) {
  let order = [0];
  while (order.length < size) {
    const len = order.length * 2;
    order = order.flatMap((s) => [s, len - 1 - s]);
  }
  return order;
}

function build() {
  const n = state.names.length;
  let size = 2;
  while (size < n) size *= 2;
  let prev = seedOrder(size).map((s) => (s < n ? s : BYE));
  const rounds = [];
  for (let r = 0; size >> (r + 1) >= 1; r++) {
    const matches = [];
    const next = [];
    for (let m = 0; m < size >> (r + 1); m++) {
      const a = prev[2 * m];
      const b = prev[2 * m + 1];
      const key = `${String(r)}-${String(m)}`;
      let w = TBD;
      if (a === BYE) w = b;
      else if (b === BYE) w = a;
      else if (a !== TBD && b !== TBD) {
        if (state.picks[key] === 0) w = a;
        if (state.picks[key] === 1) w = b;
      }
      matches.push({ key, r, m, a, b, w });
      next.push(w);
    }
    rounds.push(matches);
    prev = next;
  }
  return { rounds, champion: prev[0] };
}

function roundName(count) {
  if (count === 1) return 'Final';
  if (count === 2) return 'Semi-finals';
  if (count === 4) return 'Quarter-finals';
  return `Round of ${String(count * 2)}`;
}

function pick(match, side) {
  const was = state.picks[match.key];
  // Later matches on this path may now have a different entrant: clear them.
  const drop = new Set([match.key]);
  for (let r = match.r + 1, m = match.m >> 1; r < 5; r++, m >>= 1)
    drop.add(`${String(r)}-${String(m)}`);
  state.picks = Object.fromEntries(Object.entries(state.picks).filter(([k]) => !drop.has(k)));
  if (was !== side) state.picks[match.key] = side;
  save();
  render();
}

function slotButton(match, side) {
  const who = side === 0 ? match.a : match.b;
  const button = document.createElement('button');
  button.type = 'button';
  const name = document.createElement('span');
  const seed = document.createElement('small');
  if (who >= 0) {
    name.textContent = state.names[who] ?? '';
    name.dataset.dashPrivate = '';
    seed.textContent = String(who + 1);
  } else name.textContent = who === BYE ? 'bye' : '—';
  button.append(name, seed);
  const playable = match.a >= 0 && match.b >= 0;
  button.disabled = !playable;
  if (match.w >= 0 && who >= 0) button.className = match.w === who ? 'won' : 'lost';
  if (playable) {
    button.setAttribute('aria-pressed', String(match.w === who));
    button.setAttribute('aria-label', `${name.textContent} wins`);
    button.addEventListener('click', () => pick(match, side));
  }
  return button;
}

function render() {
  $('title').textContent = String(dash.props.title ?? '').trim() || 'Tournament';
  $('setup').hidden = !editing;
  $('play').hidden = editing;
  if (editing) {
    $('progress').textContent = '';
    return;
  }
  const { rounds, champion } = build();
  const real = rounds.flat().filter((m) => m.a !== BYE && m.b !== BYE);
  const played = real.filter((m) => m.w >= 0).length;
  $('progress').textContent = `${String(played)} of ${String(real.length)} played`;
  const hero = $('champion');
  if (champion >= 0) {
    const b = document.createElement('b');
    b.textContent = state.names[champion] ?? '';
    hero.replaceChildren('Champion  ', b);
  } else {
    const next = real.find((m) => m.a >= 0 && m.b >= 0 && m.w < 0);
    hero.textContent = next
      ? `Next: ${state.names[next.a] ?? ''} v ${state.names[next.b] ?? ''}`
      : 'Pick the winners';
  }
  $('bracket').replaceChildren(
    ...rounds.map((matches) => {
      const col = document.createElement('div');
      col.className = 'round';
      const h = document.createElement('h3');
      h.textContent = roundName(matches.length);
      const list = document.createElement('div');
      list.className = 'matches';
      for (const match of matches) {
        const box = document.createElement('div');
        box.className = 'match';
        box.setAttribute('role', 'group');
        box.setAttribute('aria-label', `${h.textContent} match ${String(match.m + 1)}`);
        box.append(slotButton(match, 0), slotButton(match, 1));
        list.append(box);
      }
      col.append(h, list);
      return col;
    }),
  );
}

function readNames() {
  return String($('names').value)
    .split('\n')
    .map((n) => n.trim())
    .filter(Boolean);
}

function openSetup() {
  editing = true;
  $('names').value = state.names.join('\n');
  $('error').hidden = true;
  $('cancel').hidden = state.names.length < 2;
  render();
}

// Two clicks within three seconds instead of confirm(), which the sandbox blocks.
function armed(button, label) {
  if (button.dataset.armed) return true;
  const old = button.textContent;
  button.dataset.armed = '1';
  button.textContent = label;
  setTimeout(() => {
    delete button.dataset.armed;
    button.textContent = old;
  }, 3000);
  return false;
}

$('shuffle').addEventListener('click', () => {
  const names = readNames();
  for (let i = names.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [names[i], names[j]] = [names[j], names[i]];
  }
  $('names').value = names.join('\n');
});

$('start').addEventListener('click', () => {
  const names = readNames();
  const bad =
    names.length < 2
      ? 'Type at least 2 entrants'
      : names.length > MAX
        ? `At most ${String(MAX)} entrants`
        : '';
  $('error').textContent = bad;
  $('error').hidden = bad === '';
  if (bad) return;
  // Renaming keeps the results; a different field starts a fresh bracket.
  if (names.length !== state.names.length) state.picks = {};
  state.names = names;
  editing = false;
  save();
  render();
});

$('cancel').addEventListener('click', () => {
  editing = false;
  render();
});
$('edit').addEventListener('click', openSetup);
$('clear').addEventListener('click', (e) => {
  if (!armed(e.currentTarget, 'Click again to clear')) return;
  state.picks = {};
  save();
  render();
});

// Until the bracket is changed here, new entrants in the settings replace the default field.
dash.onProps((props) => {
  if (!touched && !editing) state.names = fromProps(props);
  if (state.names.length < 2) openSetup();
  else render();
});
if (editing) openSetup();
else render();
