// Synth studio: two octaves of keys (also on the computer keyboard), four waves, attack and
// release, and a 16-step sequencer on the Web Audio clock. The pattern is kept in dash.storage.
const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
/** Sequencer rows, lowest first: a pentatonic scale over an octave and a half, in semitones. */
const ROWS = [0, 2, 4, 7, 9, 12, 14, 16];
const STEPS = 16;
const WAVES = ['sine', 'triangle', 'square', 'sawtooth'];
const PEAK = { sine: 0.3, triangle: 0.3, square: 0.1, sawtooth: 0.12 };
/** Physical keys: Z row for the lower octave, Q row for the upper one, as in trackers. */
const CODES = {
  KeyZ: 0,
  KeyS: 1,
  KeyX: 2,
  KeyD: 3,
  KeyC: 4,
  KeyV: 5,
  KeyG: 6,
  KeyB: 7,
  KeyH: 8,
  KeyN: 9,
  KeyJ: 10,
  KeyM: 11,
  Comma: 12,
  KeyQ: 12,
  Digit2: 13,
  KeyW: 14,
  Digit3: 15,
  KeyE: 16,
  KeyR: 17,
  Digit5: 18,
  KeyT: 19,
  Digit6: 20,
  KeyY: 21,
  Digit7: 22,
  KeyU: 23,
  KeyI: 24,
};
const DEFAULT_ROWS = [
  '1000001000100000',
  '0000000000000010',
  '0010000010000000',
  '0000100000001000',
  '0000000000000000',
  '0000000100000001',
  '0000000000000000',
  '0000000000000000',
];

const $ = (id) => document.getElementById(id);
const steps = $('steps');
const keys = $('keys');
const note = $('note');
const hz = $('hz');
const playButton = $('play');
const attackInput = /** @type {HTMLInputElement} */ ($('attack'));
const releaseInput = /** @type {HTMLInputElement} */ ($('release'));
const tempoInput = /** @type {HTMLInputElement} */ ($('tempo'));

const clamp = (v, lo, hi, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(Math.max(n, lo), hi) : fallback;
};

let state = { rows: DEFAULT_ROWS.slice(), wave: 'sine', attack: 20, release: 400, tempo: 112 };
try {
  /** @type {any} */
  const saved = await dash.storage.get('pattern');
  if (saved && typeof saved === 'object') {
    const rows = Array.isArray(saved.rows) ? saved.rows : [];
    state = {
      rows: ROWS.map((_, r) =>
        typeof rows[r] === 'string' && /^[01]{16}$/u.test(rows[r]) ? rows[r] : '0'.repeat(STEPS),
      ),
      wave: WAVES.includes(saved.wave) ? saved.wave : 'sine',
      attack: clamp(saved.attack, 0, 1000, 20),
      release: clamp(saved.release, 20, 2000, 400),
      tempo: clamp(saved.tempo, 60, 200, 112),
    };
  }
} catch (err) {
  dash.log('storage:', err?.code ?? err);
}
/** @type {boolean[][]} */
const pattern = state.rows.map((row) => [...row].map((c) => c === '1'));

let timer = 0;
function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    state.rows = pattern.map((row) => row.map((on) => (on ? '1' : '0')).join(''));
    dash.storage.set('pattern', state).catch((err) => dash.log('not saved:', err?.code ?? err));
  }, 1500);
}

// --- Sound ---
/** @type {AudioContext | null} */
let audio = null; // made on the first key or Play: browsers start sound only after a user action
/** @type {GainNode | null} */
let master = null;

function ctx() {
  if (!audio) {
    audio = new AudioContext();
    master = audio.createGain();
    master.gain.value = 0.6;
    master.connect(audio.destination);
  }
  if (audio.state === 'suspended') audio.resume().catch(() => undefined);
  return audio;
}

const octave = () => Math.round(clamp(dash.props.octave, 1, 6, 3));
const freqOf = (semi) => 440 * 2 ** ((semi + (octave() + 1) * 12 - 69) / 12);
const nameOf = (semi) => `${NAMES[semi % 12]}${octave() + Math.floor(semi / 12)}`;

// One oscillator through a gain envelope: up over the attack, down over the release.
function voice(semi, start) {
  const a = ctx();
  const osc = a.createOscillator();
  const gain = a.createGain();
  osc.type = /** @type {OscillatorType} */ (state.wave);
  osc.frequency.value = freqOf(semi);
  const attack = Math.max(state.attack / 1000, 0.005);
  const peak = PEAK[state.wave] ?? 0.2;
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(peak, start + attack);
  osc.connect(gain).connect(master);
  osc.start(start);
  return { osc, gain, start, attack, peak };
}

// The fade starts when the key is let go, or when the attack ends if that is later, so the
// envelope events only ever move forward in time.
function release(v, at) {
  const r = Math.max(state.release / 1000, 0.02);
  const end = Math.max(at, v.start + v.attack);
  v.gain.gain.setValueAtTime(v.peak, end);
  v.gain.gain.linearRampToValueAtTime(0, end + r);
  v.osc.stop(end + r + 0.02);
}

function show(semi) {
  note.textContent = nameOf(semi);
  hz.textContent = `${freqOf(semi).toFixed(1)} Hz · ${state.wave}`;
}

// --- Keys ---
/** @type {Map<number, ReturnType<typeof voice>>} */
const held = new Map();
/** @type {HTMLButtonElement[]} */
const keyButtons = [];

function down(semi) {
  if (held.has(semi)) return;
  held.set(semi, voice(semi, ctx().currentTime));
  keyButtons[semi]?.classList.add('on');
  show(semi);
}

function up(semi) {
  const v = held.get(semi);
  if (!v || !audio) return;
  held.delete(semi);
  release(v, audio.currentTime);
  keyButtons[semi]?.classList.remove('on');
}

function allUp() {
  for (const semi of [...held.keys()]) up(semi);
}

function buildKeys() {
  let white = 0;
  keyButtons.length = 0;
  const made = [];
  for (let semi = 0; semi <= 24; semi += 1) {
    const isBlack = NAMES[semi % 12].length > 1;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = isBlack ? 'black' : 'white';
    b.setAttribute('aria-label', nameOf(semi));
    if (isBlack) b.style.left = `calc(${(white / 15) * 100}% - ${(100 / 15) * 0.31}%)`;
    else {
      white += 1;
      if (semi % 12 === 0) b.textContent = nameOf(semi);
    }
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      b.setPointerCapture?.(e.pointerId);
      down(semi);
    });
    for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      b.addEventListener(end, () => up(semi));
    }
    // Enter or Space on a focused key plays a short note.
    b.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
        e.preventDefault();
        down(semi);
        setTimeout(() => up(semi), 250);
      }
    });
    keyButtons[semi] = b;
    made.push(b);
  }
  keys.replaceChildren(...made.filter((b) => b.className === 'white'));
  keys.append(...made.filter((b) => b.className === 'black'));
}

addEventListener('keydown', (e) => {
  const semi = CODES[e.code];
  if (semi === undefined || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  e.preventDefault();
  down(semi);
});
addEventListener('keyup', (e) => {
  const semi = CODES[e.code];
  if (semi !== undefined) up(semi);
});
addEventListener('blur', allUp);

// --- Sequencer ---
/** @type {HTMLButtonElement[][]} */
const cells = [];
let focusAt = [ROWS.length - 1, 0];
let playing = false;
let step = 0;
let nextTime = 0;
let loop = 0;

function buildSteps() {
  const children = [];
  for (let vis = ROWS.length - 1; vis >= 0; vis -= 1) {
    const name = document.createElement('span');
    name.className = 'row-name';
    name.textContent = nameOf(ROWS[vis]);
    children.push(name);
    cells[vis] = [];
    for (let s = 0; s < STEPS; s += 1) {
      const b = document.createElement('button');
      b.type = 'button';
      if (s % 4 === 0) b.className = 'beat';
      b.setAttribute('aria-label', `${nameOf(ROWS[vis])}, step ${s + 1}`);
      b.setAttribute('aria-pressed', String(pattern[vis][s]));
      b.tabIndex = vis === focusAt[0] && s === focusAt[1] ? 0 : -1;
      b.addEventListener('click', () => {
        pattern[vis][s] = !pattern[vis][s];
        b.setAttribute('aria-pressed', String(pattern[vis][s]));
        if (pattern[vis][s] && !playing) {
          const v = voice(ROWS[vis], ctx().currentTime);
          release(v, ctx().currentTime + 0.12);
          show(ROWS[vis]);
        }
        save();
      });
      b.addEventListener('focus', () => {
        focusAt = [vis, s];
      });
      cells[vis][s] = b;
      children.push(b);
    }
  }
  steps.replaceChildren(...children);
}

steps.addEventListener('keydown', (e) => {
  const [r, s] = focusAt;
  const moves = {
    ArrowLeft: [r, (s + STEPS - 1) % STEPS],
    ArrowRight: [r, (s + 1) % STEPS],
    ArrowUp: [Math.min(r + 1, ROWS.length - 1), s],
    ArrowDown: [Math.max(r - 1, 0), s],
  };
  const to = moves[e.key];
  if (!to) return;
  e.preventDefault();
  e.stopPropagation();
  cells[r][s].tabIndex = -1;
  cells[to[0]][to[1]].tabIndex = 0;
  cells[to[0]][to[1]].focus();
});

function mark(s) {
  for (const row of cells) row.forEach((b, i) => b.classList.toggle('now', playing && i === s));
}

// Schedules notes a little ahead on the audio clock, so timers that run late don't drift.
function tick() {
  const a = ctx();
  const length = 60 / state.tempo / 4;
  while (nextTime < a.currentTime + 0.12) {
    const at = nextTime;
    const s = step;
    ROWS.forEach((semi, r) => {
      if (pattern[r][s]) release(voice(semi, at), at + length * 0.9);
    });
    setTimeout(() => mark(s), Math.max((at - a.currentTime) * 1000, 0));
    nextTime += length;
    step = (step + 1) % STEPS;
  }
  loop = setTimeout(tick, 25);
}

function setPlaying(on) {
  playing = on;
  playButton.setAttribute('aria-pressed', String(on));
  playButton.textContent = on ? 'Stop' : 'Play';
  clearTimeout(loop);
  if (on) {
    step = 0;
    nextTime = ctx().currentTime + 0.05;
    tick();
  } else mark(-1);
}

playButton.addEventListener('click', () => setPlaying(!playing));
$('clear').addEventListener('click', () => {
  for (const row of pattern) row.fill(false);
  for (const row of cells) for (const b of row) b.setAttribute('aria-pressed', 'false');
  save();
});

// --- Sound controls ---
function syncControls() {
  attackInput.value = String(state.attack);
  releaseInput.value = String(state.release);
  tempoInput.value = String(state.tempo);
  $('attack-out').textContent = `${state.attack} ms`;
  $('release-out').textContent = `${state.release} ms`;
  $('tempo-out').textContent = `${state.tempo} BPM`;
  for (const b of document.querySelectorAll('[data-wave]')) {
    b.setAttribute('aria-pressed', String(b.getAttribute('data-wave') === state.wave));
  }
}

for (const [input, field] of /** @type {[HTMLInputElement, string][]} */ ([
  [attackInput, 'attack'],
  [releaseInput, 'release'],
  [tempoInput, 'tempo'],
])) {
  input.addEventListener('input', () => {
    state[field] = Number(input.value);
    syncControls();
    save();
  });
}
for (const b of document.querySelectorAll('[data-wave]')) {
  b.addEventListener('click', () => {
    state.wave = b.getAttribute('data-wave') ?? 'sine';
    syncControls();
    save();
  });
}

dash.onProps(() => {
  allUp();
  buildKeys();
  buildSteps();
});
syncControls();
buildKeys();
buildSteps();
