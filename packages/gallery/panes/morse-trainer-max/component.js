// A Morse code school in the browser: Koch-method listening lessons played with Web Audio,
// sending practice on a key timed in the pane, and text to Morse. Lesson progress and
// per-character results are kept in dash.storage; nothing calls out.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const MORSE = {
  A: '.-',
  B: '-...',
  C: '-.-.',
  D: '-..',
  E: '.',
  F: '..-.',
  G: '--.',
  H: '....',
  I: '..',
  J: '.---',
  K: '-.-',
  L: '.-..',
  M: '--',
  N: '-.',
  O: '---',
  P: '.--.',
  Q: '--.-',
  R: '.-.',
  S: '...',
  T: '-',
  U: '..-',
  V: '...-',
  W: '.--',
  X: '-..-',
  Y: '-.--',
  Z: '--..',
  0: '-----',
  1: '.----',
  2: '..---',
  3: '...--',
  4: '....-',
  5: '.....',
  6: '-....',
  7: '--...',
  8: '---..',
  9: '----.',
  '.': '.-.-.-',
  ',': '--..--',
  '?': '..--..',
  '/': '-..-.',
  '=': '-...-',
};
const DECODE = Object.fromEntries(Object.entries(MORSE).map(([c, m]) => [m, c]));
// The order in which the Koch method introduces characters.
const KOCH = 'KMRSUAPTLOWI.NJEF0Y,VG5/Q9ZH38B?427C1D6X'.split('');

let school = { level: 2, recent: [], chars: {} };
const saved = /** @type {any} */ (await dash.storage.get('school').catch(() => undefined));
if (Number.isInteger(saved?.level))
  school = {
    level: Math.min(KOCH.length, Math.max(2, saved.level)),
    recent: Array.isArray(saved.recent) ? saved.recent.filter(Number.isFinite).slice(-5) : [],
    chars: saved.chars && typeof saved.chars === 'object' ? saved.chars : {},
  };
const store = () =>
  dash.storage.set('school', school).catch((err) => dash.log('not saved:', err.code ?? err));

const num = (v, lo, hi, d) => Math.min(hi, Math.max(lo, Math.round(Number(v) || d)));
const speeds = () => {
  const wpm = num(dash.props.wpm, 5, 40, 20);
  return {
    wpm,
    eff: Math.min(wpm, num(dash.props.effectiveWpm, 5, 40, 10)),
    send: num(dash.props.sendWpm, 5, 30, 12),
    tone: num(dash.props.tone, 300, 1000, 650),
  };
};

function say(message, kind = '') {
  $('status').textContent = message;
  $('status').className = `status ${kind}`;
}

// --- sound ---------------------------------------------------------------------------------
/** @type {any} */
let ctx = null;
let voices = [];
function audio() {
  /** @type {any} */
  const w = window;
  const AC = w.AudioContext ?? w.webkitAudioContext;
  if (!AC) return null;
  ctx ??= new AC();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

function stop() {
  for (const v of voices) {
    try {
      v.stop();
    } catch {
      // already stopped
    }
  }
  voices = [];
}

/** Play text as Morse; returns its length in seconds (0 when the browser has no audio). */
function play(text) {
  stop();
  const ac = audio();
  if (!ac) {
    say('This browser cannot play sound here.', 'bad');
    return 0;
  }
  const { wpm, eff, tone } = speeds();
  const unit = 1.2 / wpm;
  // Farnsworth timing: characters at full speed, wider gaps to reach the overall speed.
  const spare = Math.max(0, (60 * wpm - 37.2 * eff) / (eff * wpm));
  const charGap = Math.max(3 * unit, (3 * spare) / 19);
  const wordGap = Math.max(7 * unit, (7 * spare) / 19);
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.frequency.value = tone;
  gain.gain.value = 0;
  osc.connect(gain).connect(ac.destination);
  let t = ac.currentTime + 0.1;
  const start = t;
  for (const ch of text.toUpperCase()) {
    if (ch === ' ') {
      t += wordGap - charGap;
      continue;
    }
    const code = MORSE[ch];
    if (!code) continue;
    for (const s of code) {
      const len = s === '.' ? unit : 3 * unit;
      gain.gain.setTargetAtTime(0.4, t, 0.004);
      gain.gain.setTargetAtTime(0, t + len, 0.004);
      t += len + unit;
    }
    t += charGap - unit;
  }
  osc.start(start);
  osc.stop(t + 0.1);
  voices.push(osc);
  return t - start;
}

/** A tone that sounds while the key is down. */
let keyTone = null;
function toneOn() {
  const ac = audio();
  if (!ac || keyTone) return;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.frequency.value = speeds().tone;
  gain.gain.value = 0;
  gain.gain.setTargetAtTime(0.35, ac.currentTime, 0.004);
  osc.connect(gain).connect(ac.destination);
  osc.start();
  keyTone = { osc, gain };
}
function toneOff() {
  if (!keyTone || !ctx) return;
  keyTone.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.004);
  keyTone.osc.stop(ctx.currentTime + 0.05);
  keyTone = null;
}

// --- listen (Koch lessons) -----------------------------------------------------------------
let group = '';
function lessonChars() {
  return KOCH.slice(0, school.level);
}

function renderLesson() {
  const set = lessonChars();
  $('lesson').textContent = `Lesson ${school.level - 1}`;
  $('down').disabled = school.level <= 2;
  $('up').disabled = school.level >= KOCH.length;
  $('set').replaceChildren(
    ...set.map((c) => {
      const s = document.createElement('span');
      const r = school.chars[c];
      s.className = c === set[set.length - 1] ? 'new' : '';
      s.textContent = c;
      s.title = r ? `${c} ${MORSE[c]}: ${r[0]} of ${r[1]} right` : `${c} ${MORSE[c]}`;
      return s;
    }),
  );
  const rec = school.recent;
  $('progress').textContent = rec.length
    ? `Last groups: ${rec.map((p) => `${p}%`).join(' · ')}`
    : '90% in three groups in a row opens the next lesson';
  const weak = set
    .map((c) => ({ c, r: school.chars[c] }))
    .filter((x) => x.r && x.r[1] >= 3 && x.r[0] / x.r[1] < 0.8)
    .map((x) => x.c);
  $('weak').textContent = weak.length ? `Needs work: ${weak.join(' ')}` : '';
  const s = speeds();
  $('speed').textContent = `${s.wpm} wpm characters · ${s.eff} wpm overall`;
}

function makeGroup() {
  const set = lessonChars();
  const newest = set[set.length - 1];
  // About a third of the characters are the newest one, so it gets learned.
  return Array.from({ length: 5 }, () =>
    Math.random() < 0.3 ? newest : set[Math.floor(Math.random() * set.length)],
  ).join('');
}

$('play').addEventListener('click', () => {
  group = makeGroup();
  $('marks').replaceChildren();
  $('heard').value = '';
  $('replay').disabled = false;
  const secs = play(group);
  if (secs) say('Listen, then type the five characters.');
  $('heard').focus({ preventScroll: true });
});
$('replay').addEventListener('click', () => group && play(group));

$('copy').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!group) return say('Press Play first.');
  const heard = $('heard').value.toUpperCase().replace(/\s+/gu, '');
  let right = 0;
  const marks = [...group].map((c, i) => {
    const got = heard[i] ?? '·';
    const ok = got === c;
    if (ok) right += 1;
    const r = school.chars[c] ?? [0, 0];
    school.chars[c] = [r[0] + (ok ? 1 : 0), r[1] + 1];
    const span = document.createElement('span');
    span.className = ok ? 'ok' : 'miss';
    span.textContent = ok ? c : `${got}→${c}`;
    span.title = `${c} is ${MORSE[c]}`;
    return span;
  });
  $('marks').replaceChildren(...marks);
  const pct = Math.round((right / group.length) * 100);
  school.recent = [...school.recent, pct].slice(-3);
  let message = `${right} of ${group.length} right (${pct}%).`;
  if (
    school.recent.length === 3 &&
    school.recent.every((p) => p >= 90) &&
    school.level < KOCH.length
  ) {
    school.level += 1;
    school.recent = [];
    const c = KOCH[school.level - 1];
    message = `Well done! New character: ${c} (${MORSE[c]}).`;
  }
  group = '';
  $('replay').disabled = true;
  say(message, pct >= 90 ? 'good' : '');
  store();
  renderLesson();
});

$('down').addEventListener('click', () => {
  school.level = Math.max(2, school.level - 1);
  school.recent = [];
  store();
  renderLesson();
});
$('up').addEventListener('click', () => {
  school.level = Math.min(KOCH.length, school.level + 1);
  school.recent = [];
  store();
  renderLesson();
});

// --- send (keying practice) ----------------------------------------------------------------
let target = '';
let keyed = '';
let downAt = 0;
let gapTimer = 0;

function newTarget() {
  const set = lessonChars();
  target = set[Math.floor(Math.random() * set.length)];
  $('target').textContent = target;
  drawCode($('target-code'), MORSE[target]);
  keyed = '';
  drawCode($('keyed'), '');
  $('decoded').textContent = '';
}

function drawCode(box, code) {
  box.replaceChildren(
    ...[...code].map((s) => {
      const i = document.createElement('i');
      i.className = s === '.' ? 'dot' : 'dash';
      return i;
    }),
  );
}

function keyDown() {
  if (downAt) return;
  clearTimeout(gapTimer);
  downAt = performance.now();
  $('key').classList.add('down');
  toneOn();
}

function keyUp() {
  if (!downAt) return;
  const unit = 1200 / speeds().send;
  const held = performance.now() - downAt;
  downAt = 0;
  $('key').classList.remove('down');
  toneOff();
  keyed += held < 2 * unit ? '.' : '-';
  drawCode($('keyed'), keyed);
  // Three units of silence end the character.
  gapTimer = setTimeout(finish, 3 * unit);
}

function finish() {
  const got = DECODE[keyed];
  const ok = got === target;
  $('decoded').textContent = got ? `= ${got}` : '= ?';
  $('send-status').textContent = ok
    ? 'Right! Next one…'
    : `You keyed ${keyed.replaceAll('.', '·').replaceAll('-', '–')}; ${target} is ${MORSE[target].replaceAll('.', '·').replaceAll('-', '–')}.`;
  $('send-status').className = ok ? 'status good' : 'status bad';
  setTimeout(newTarget, ok ? 900 : 2200);
}

$('key').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  keyDown();
});
$('key').addEventListener('pointerup', keyUp);
$('key').addEventListener('pointerleave', keyUp);
$('key').addEventListener('keydown', (e) => {
  if (e.key === ' ' && !e.repeat) {
    e.preventDefault();
    keyDown();
  }
});
$('key').addEventListener('keyup', (e) => {
  if (e.key === ' ') keyUp();
});

// --- text to Morse -------------------------------------------------------------------------
function showMorse() {
  const text = $('text').value.toUpperCase();
  $('morse').textContent = text
    .split(/\s+/u)
    .filter(Boolean)
    .map((w) =>
      [...w]
        .map((c) => MORSE[c])
        .filter(Boolean)
        .join(' '),
    )
    .join(' / ')
    .replaceAll('.', '·')
    .replaceAll('-', '–');
}
$('text').value = 'CQ DE DOTPANE';
$('text').addEventListener('input', showMorse);
$('speak').addEventListener('click', () => {
  const secs = play($('text').value);
  if (secs) say(`Playing, ${Math.round(secs)} s.`);
});
$('stop').addEventListener('click', () => {
  stop();
  say('Stopped.');
});

function tab(which) {
  for (const v of ['listen', 'send', 'text']) {
    $(`tab-${v}`).setAttribute('aria-selected', String(v === which));
    $(`view-${v}`).hidden = v !== which;
  }
  say('');
  if (which === 'send') newTarget();
}
for (const v of ['listen', 'send', 'text']) $(`tab-${v}`).addEventListener('click', () => tab(v));

renderLesson();
showMorse();
say('Press Play, listen, and type what you hear.');
dash.onProps(renderLesson);
