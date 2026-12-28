// A scoreboard for your own game: players with plus/minus buttons, the leader highlighted and a
// winner once someone reaches the target. Saved in dash.storage a moment after the last change.
const list = document.getElementById('players');
const banner = document.getElementById('banner');
const form = /** @type {HTMLFormElement} */ (document.getElementById('add'));
const nameInput = /** @type {HTMLInputElement} */ (document.getElementById('name'));
const reset = /** @type {HTMLButtonElement} */ (document.getElementById('reset'));
const MAX_PLAYERS = 12;
const LIMIT = 1e9;

/** @type {{ name: string, score: number }[]} */
let players = [];
let saveTimer = 0;
let armTimer = 0;

const settings = () => ({
  step: Math.min(Math.max(Math.round(Number(dash.props.step)) || 1, 1), 1000),
  target: Math.max(Number(dash.props.target) || 0, 0),
  lowWins: dash.props.lowWins === true,
});

const clamp = (n) => Math.min(Math.max(Math.round(n), -LIMIT), LIMIT);
const fmt = (n) => n.toLocaleString('en');

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage
      .set('board', { players })
      .catch((err) => dash.log('save failed', err?.code ?? err));
  }, 800);
}

/** Indexes of the players in the lead (ties share it); none while every score is 0. */
function leaders() {
  if (players.length < 2 || players.every((p) => p.score === 0)) return new Set();
  const { lowWins } = settings();
  const best = lowWins
    ? Math.min(...players.map((p) => p.score))
    : Math.max(...players.map((p) => p.score));
  return new Set(players.flatMap((p, i) => (p.score === best ? [i] : [])));
}

function winner() {
  const { target, lowWins } = settings();
  if (!(target > 0) || players.length === 0) return null;
  // High scores win on reaching the target; with lowest-leads, the game ends when someone hits it.
  const reached = players.filter((p) => p.score >= target);
  if (reached.length === 0) return null;
  const sorted = [...players].sort((a, b) => (lowWins ? a.score - b.score : b.score - a.score));
  return sorted[0];
}

function paint() {
  const lead = leaders();
  [...list.children].forEach((li, i) => {
    li.classList.toggle('lead', lead.has(i));
    const score = /** @type {HTMLInputElement} */ (li.querySelector('.score'));
    if (document.activeElement !== score) score.value = String(players[i]?.score ?? 0);
  });
  const w = winner();
  banner.hidden = w === null;
  if (w) {
    const b = document.createElement('b');
    b.textContent = w.name;
    banner.replaceChildren(b, ` wins with ${fmt(w.score)}`);
  }
}

function button(text, className, label, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.textContent = text;
  b.setAttribute('aria-label', label);
  b.addEventListener('click', onClick);
  return b;
}

function build() {
  list.replaceChildren(
    ...players.map((p, i) => {
      const li = document.createElement('li');
      const who = document.createElement('input');
      who.className = 'who';
      who.value = p.name;
      who.maxLength = 24;
      who.setAttribute('aria-label', `Name of player ${String(i + 1)}`);
      who.addEventListener('change', () => {
        p.name = who.value.trim().slice(0, 24) || `Player ${String(i + 1)}`;
        who.value = p.name;
        paint();
        save();
      });
      const score = document.createElement('input');
      score.className = 'score';
      score.inputMode = 'numeric';
      score.setAttribute('aria-label', `Score of ${p.name}`);
      score.addEventListener('change', () => {
        const n = Number(score.value.replace(/[^\d.-]/gu, ''));
        if (Number.isFinite(n)) p.score = clamp(n);
        score.blur();
        paint();
        save();
      });
      const bump = (sign) => () => {
        p.score = clamp(p.score + sign * settings().step);
        paint();
        save();
      };
      li.append(
        who,
        button('−', 'step', `Take points from ${p.name}`, bump(-1)),
        score,
        button('+', 'step', `Give points to ${p.name}`, bump(1)),
        button('×', 'x', `Remove ${p.name}`, () => {
          players.splice(i, 1);
          build();
          save();
        }),
      );
      return li;
    }),
  );
  nameInput.disabled = players.length >= MAX_PLAYERS;
  nameInput.placeholder = players.length >= MAX_PLAYERS ? '12 players at most' : 'Add a player';
  paint();
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = nameInput.value.trim().slice(0, 24);
  if (!name || players.length >= MAX_PLAYERS) return;
  players.push({ name, score: 0 });
  nameInput.value = '';
  build();
  save();
});

// New game needs a second click within three seconds, since the sandbox has no confirm().
reset.addEventListener('click', () => {
  if (!reset.classList.contains('armed')) {
    reset.classList.add('armed');
    reset.textContent = 'Sure? Click again';
    armTimer = setTimeout(() => {
      reset.classList.remove('armed');
      reset.textContent = 'New game';
    }, 3000);
    return;
  }
  clearTimeout(armTimer);
  reset.classList.remove('armed');
  reset.textContent = 'New game';
  for (const p of players) p.score = 0;
  paint();
  save();
});

function fromProps() {
  const names = Array.isArray(dash.props.players) ? dash.props.players : [];
  return names
    .map((n) => String(n).trim().slice(0, 24))
    .filter(Boolean)
    .slice(0, MAX_PLAYERS)
    .map((name) => ({ name, score: 0 }));
}

async function start() {
  /** @type {any} */
  let saved;
  try {
    saved = await dash.storage.get('board');
  } catch (err) {
    dash.log('load failed', err?.code ?? err);
  }
  const rows = Array.isArray(saved?.players) ? saved.players : [];
  players = rows
    .filter((p) => p && typeof p.name === 'string')
    .slice(0, MAX_PLAYERS)
    .map((p) => ({ name: p.name.slice(0, 24), score: clamp(Number(p.score) || 0) }));
  if (players.length === 0) players = fromProps();
  build();
}

dash.onProps(() => {
  if (players.length === 0) players = fromProps();
  build();
});
void start();
