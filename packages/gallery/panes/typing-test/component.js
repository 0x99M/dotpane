// A short typing test: type one sentence and see words per minute and accuracy live. The timer
// starts at the first key; the best score is kept in dash.storage.
const TEXTS = [
  'A quiet river runs past the old mill, and the morning light turns the water to gold.',
  'Pack a warm coat, a flask of tea and a map; the hill path is longer than it looks.',
  'The baker on the corner sells bread until noon, then closes the shop and goes fishing.',
  'Seven small boats left the harbour at dawn and came back before the storm reached the coast.',
  'Good notes are short and clear, so that you can read them again a month from now.',
  'She planted beans, peas and tall sunflowers along the fence at the back of the garden.',
  'Every clock in the house showed a different time, so nobody was ever quite late.',
  'The library opens at nine, and the best seats by the window go within minutes.',
];

const text = document.getElementById('text');
const box = /** @type {HTMLInputElement} */ (document.getElementById('type'));
const msg = document.getElementById('msg');
/** @type {HTMLSpanElement[]} */
let spans = [];
let target = '';
let start = 0;
let end = 0;
let pressed = 0;
let wrong = 0;
let lastLength = 0;
let loop = 0;
/** @type {{ wpm: number, acc: number } | null} */
let best = null;

function pick() {
  const others = TEXTS.filter((t) => t !== target);
  return others[Math.floor(Math.random() * others.length)];
}

function reset() {
  target = pick();
  spans = [...target].map((ch) => {
    const s = document.createElement('span');
    s.textContent = ch;
    return s;
  });
  text.replaceChildren(...spans);
  box.value = '';
  box.maxLength = target.length;
  box.disabled = false;
  start = 0;
  end = 0;
  pressed = 0;
  wrong = 0;
  lastLength = 0;
  clearInterval(loop);
  msg.textContent = 'The timer starts at your first key.';
  msg.className = 'msg';
  paint();
  stats();
}

function correct() {
  let n = 0;
  for (let i = 0; i < box.value.length; i += 1) if (box.value[i] === target[i]) n += 1;
  return n;
}

// Words per minute: five correct characters make a word. Under a second it would jump about.
function result() {
  const ms = (end || performance.now()) - start;
  const minutes = Math.max(ms, 1000) / 60_000;
  return {
    seconds: start ? ms / 1000 : 0,
    wpm: start ? Math.round(correct() / 5 / minutes) : 0,
    acc: pressed ? Math.round(((pressed - wrong) / pressed) * 100) : 100,
  };
}

function stats() {
  const r = result();
  document.getElementById('wpm').textContent = String(r.wpm);
  document.getElementById('acc').textContent = `${r.acc}%`;
  document.getElementById('time').textContent = r.seconds.toFixed(1);
}

function showBest() {
  document.getElementById('best').textContent = best
    ? `Best ${best.wpm} WPM · ${best.acc}%`
    : 'No best yet';
}

function paint() {
  const typed = box.value;
  for (const [i, s] of spans.entries()) {
    s.className =
      i < typed.length ? (typed[i] === target[i] ? 'ok' : 'bad') : i === typed.length ? 'cur' : '';
  }
}

function finish() {
  end = performance.now();
  clearInterval(loop);
  box.disabled = true;
  const r = result();
  stats();
  const isBest = !best || r.wpm > best.wpm;
  msg.textContent = `Done: ${r.wpm} WPM, ${r.acc}% accuracy${isBest ? '. New best!' : '.'}`;
  msg.className = 'msg done';
  if (isBest) {
    best = { wpm: r.wpm, acc: r.acc };
    showBest();
    dash.storage.set('best', best).catch((err) => dash.log('not saved:', err.code ?? err));
  }
}

box.addEventListener('input', () => {
  const typed = box.value;
  if (!start && typed.length > 0) {
    start = performance.now();
    msg.textContent = 'Keep going…';
    loop = setInterval(stats, 200);
  }
  // Count each new key once, right or wrong; going back does not undo a mistake.
  for (let i = lastLength; i < typed.length; i += 1) {
    pressed += 1;
    if (typed[i] !== target[i]) wrong += 1;
  }
  lastLength = typed.length;
  paint();
  stats();
  if (typed === target) finish();
  else if (typed.length === target.length) msg.textContent = 'Fix the red letters to finish.';
});
box.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    reset();
    box.focus();
  }
});
text.addEventListener('click', () => box.focus());
document.getElementById('restart').addEventListener('click', () => {
  reset();
  box.focus();
});

try {
  /** @type {any} */
  const saved = await dash.storage.get('best');
  if (saved && Number.isFinite(saved.wpm) && Number.isFinite(saved.acc))
    best = { wpm: Number(saved.wpm), acc: Number(saved.acc) };
} catch (err) {
  dash.log('could not read the best score:', err.code ?? err);
}
showBest();
reset();
