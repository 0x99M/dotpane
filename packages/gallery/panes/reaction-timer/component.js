// A reaction test: after a random wait the pad turns lime, and the time to your click or key press
// is measured with performance.now(). A press before the change doesn't count. Best kept in storage.
const pad = document.getElementById('pad');
const big = document.getElementById('big');
const small = document.getElementById('small');
const live = document.getElementById('live');
const bestEl = document.getElementById('best');
const reset = document.getElementById('reset');
const stored = await dash.storage.get('best').catch(() => undefined);
let best = typeof stored === 'number' && stored > 50 && stored < 10000 ? stored : null;
let state = 'idle'; // idle → wait → go → done (or early) → wait …
let timer;
let shownAt = 0;
let lastAct = -1000;
const frame = (fn) =>
  typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : setTimeout(fn, 0);

function show(cls, head, text, announce) {
  pad.className = `pad ${cls}`;
  big.textContent = head;
  small.textContent = text;
  if (announce) live.textContent = announce;
}

function rating(ms) {
  if (ms < 200) return 'Lightning fast';
  if (ms < 250) return 'Very quick';
  if (ms < 320) return 'Good';
  return 'Keep practising';
}

function drawBest() {
  bestEl.replaceChildren();
  if (best === null) bestEl.textContent = 'No best time yet';
  else {
    const b = document.createElement('b');
    b.textContent = `${Math.round(best)} ms`;
    bestEl.append('Best ', b);
  }
  reset.hidden = best === null;
}

function begin() {
  state = 'wait';
  show('wait', 'Wait…', 'Press when the pad turns lime', 'Wait for it');
  timer = setTimeout(
    () => {
      state = 'go';
      show('go', 'Now!', 'Click or press Space');
      // Time from the frame that shows the change, not from the timer.
      frame(() => {
        shownAt = performance.now();
      });
      shownAt = performance.now();
    },
    1500 + Math.random() * 3000,
  );
}

function act() {
  const now = performance.now();
  if (now - lastAct < 120) return; // one press, not its echo as a click
  lastAct = now;
  if (state === 'wait') {
    clearTimeout(timer);
    state = 'early';
    show('early', 'Too soon', 'Wait for lime. Press to try again', 'Too soon');
    return;
  }
  if (state === 'go') {
    const ms = Math.max(0, now - shownAt);
    state = 'done';
    show(
      'done',
      `${Math.round(ms)} ms`,
      `${rating(ms)}. Press to go again`,
      `${Math.round(ms)} milliseconds`,
    );
    if (best === null || ms < best) {
      best = ms;
      small.textContent = `New best! Press to go again`;
      dash.storage
        .set('best', Math.round(best))
        .catch((err) => dash.log('not saved:', err.code ?? err));
      drawBest();
    }
    return;
  }
  begin();
}

pad.addEventListener('pointerdown', (e) => {
  if (e.button === 0) act();
});
// Keyboard and assistive-technology clicks (a mouse click already counted on pointerdown).
pad.addEventListener('click', (e) => {
  if (e.detail === 0) act();
});
document.addEventListener('keydown', (e) => {
  if ((e.key !== ' ' && e.key !== 'Enter') || e.repeat) return;
  const target = /** @type {Element} */ (e.target);
  if (target !== pad && target.closest?.('button, input, select')) return;
  e.preventDefault();
  act();
});
pad.addEventListener('keyup', (e) => {
  if (e.key === ' ') e.preventDefault();
});

let armed = false;
reset.addEventListener('click', () => {
  if (!armed) {
    armed = true;
    reset.textContent = 'Sure?';
    setTimeout(() => {
      armed = false;
      reset.textContent = 'Reset';
    }, 3000);
    return;
  }
  armed = false;
  reset.textContent = 'Reset';
  best = null;
  dash.storage.remove('best').catch((err) => dash.log('not removed:', err.code ?? err));
  drawBest();
});

drawBest();
