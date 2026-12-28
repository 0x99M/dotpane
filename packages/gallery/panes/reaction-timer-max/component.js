// Reaction-test sessions of 5 or 10 rounds, cued by a colour change, a shape, or both (never a
// sound). Times come from performance.now(); sessions are kept in dash.storage and charted.
// Elements by id, typed loosely: each id is a known button, select or SVG node.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const ROUNDS = ['5', '10'];
const CUES = ['Colour and shape', 'Colour only', 'Shape only'];
const ns = 'http://www.w3.org/2000/svg';
const ok = (v) => Number.isFinite(v) && v > 0 && v < 10000;
const storedSessions = await dash.storage.get('sessions').catch(() => undefined);
let sessions = Array.isArray(storedSessions)
  ? storedSessions
      .filter((s) => ok(s?.avg) && ok(s.med) && ok(s.best) && Number.isFinite(s.at))
      .map((s) => ({ ...s, n: Number(s.n) || 0, fs: Number(s.fs) || 0 }))
      .slice(0, 60)
  : [];
const storedBest = await dash.storage.get('best').catch(() => undefined);
let allBest = typeof storedBest === 'number' && ok(storedBest) ? storedBest : null;

let rounds = 5;
let cue = CUES[0];
let state = 'idle'; // idle | wait | go | early | pause | done
let results = [];
let falseStarts = 0;
let timer;
let shownAt = 0;
let lastAct = -1000;
const frame = (fn) =>
  typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : setTimeout(fn, 0);

const ms = (v) => `${Math.round(v)} ms`;
const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;

function show(cls, head, text, shape = false) {
  $('pad').className = `pad ${cls}`;
  $('shape').classList.toggle('on', shape);
  $('big').textContent = head;
  $('small').textContent = text;
}

function say(text) {
  $('live').textContent = text;
}

function el(tag, attrs, text) {
  const node = document.createElementNS(ns, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

function drawTiles() {
  const done = results.length;
  $('round').textContent =
    state === 'idle' || state === 'done'
      ? done
        ? `${done}/${rounds}`
        : '–'
      : `${Math.min(done + 1, rounds)}/${rounds}`;
  $('avg').textContent = done ? ms(mean(results)) : '–';
  $('med').textContent = done ? ms(median(results)) : '–';
  $('best').textContent = done ? ms(Math.min(...results)) : '–';
  $('fs').textContent = falseStarts
    ? `· ${falseStarts} false start${falseStarts === 1 ? '' : 's'}`
    : '';
}

// One bar per round of this session, with the average as a dashed line and the best in lime.
function drawBars() {
  const top = Math.max(500, ...results) * 1.1;
  const w = 280 / rounds;
  const y = (v) => 76 - (v / top) * 64;
  const nodes = [el('line', { x1: 10, x2: 290, y1: 76, y2: 76, class: 'axis' })];
  const fastest = results.length ? Math.min(...results) : null;
  for (let i = 0; i < rounds; i += 1) {
    const x = 10 + i * w + w * 0.15;
    const v = results[i];
    if (v === undefined) {
      nodes.push(
        el('rect', {
          x: x.toFixed(1),
          y: 72,
          width: (w * 0.7).toFixed(1),
          height: 4,
          class: 'slot',
        }),
      );
    } else {
      const yy = y(v);
      nodes.push(
        el('rect', {
          x: x.toFixed(1),
          y: yy.toFixed(1),
          width: (w * 0.7).toFixed(1),
          height: (76 - yy).toFixed(1),
          class: v === fastest ? 'bar top' : 'bar',
        }),
        el(
          'text',
          { x: (x + w * 0.35).toFixed(1), y: (yy - 3).toFixed(1), 'text-anchor': 'middle' },
          String(Math.round(v)),
        ),
      );
    }
    nodes.push(
      el('text', { x: (x + w * 0.35).toFixed(1), y: 88, 'text-anchor': 'middle' }, String(i + 1)),
    );
  }
  if (results.length > 1) {
    const yy = y(mean(results)).toFixed(1);
    nodes.push(el('line', { x1: 10, x2: 290, y1: yy, y2: yy, class: 'mean' }));
  }
  $('bars').replaceChildren(...nodes);
  $('bars').setAttribute(
    'aria-label',
    results.length
      ? `This session: ${results.map((v) => ms(v)).join(', ')}`
      : 'No attempts yet in this session',
  );
}

// Past sessions, oldest on the left: the average as a line, the best of each as a dot.
function drawHistory() {
  const list = [...sessions].reverse();
  $('clear').hidden = list.length === 0;
  $('alltime').textContent = allBest === null ? '' : `· all-time best ${ms(allBest)}`;
  if (list.length === 0) {
    $('history').replaceChildren(
      el(
        'text',
        { x: 150, y: 48, 'text-anchor': 'middle' },
        'Finish a session to start your history',
      ),
    );
    $('history').setAttribute('aria-label', 'No sessions yet');
    return;
  }
  const values = list.flatMap((s) => [s.avg, s.best]);
  const lo = Math.max(0, Math.min(...values) - 20);
  const hi = Math.max(...values) + 20;
  const x = (i) => (list.length === 1 ? 165 : 40 + (i / (list.length - 1)) * 250);
  const y = (v) => 80 - ((v - lo) / (hi - lo)) * 70;
  const nodes = [
    el('line', { x1: 36, x2: 292, y1: 80, y2: 80, class: 'axis' }),
    el('text', { x: 32, y: 14, 'text-anchor': 'end' }, String(Math.round(hi))),
    el('text', { x: 32, y: 82, 'text-anchor': 'end' }, String(Math.round(lo))),
  ];
  const points = list.map((s, i) => `${x(i).toFixed(1)},${y(s.avg).toFixed(1)}`).join(' ');
  nodes.push(el('polyline', { points, class: 'line' }));
  list.forEach((s, i) => {
    const dot = el('circle', { cx: x(i).toFixed(1), cy: y(s.best).toFixed(1), r: 3, class: 'dot' });
    const when = new Date(s.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    dot.append(el('title', {}, `${when}: average ${ms(s.avg)}, best ${ms(s.best)}`));
    nodes.push(dot);
  });
  $('history').replaceChildren(...nodes);
  const last = list[list.length - 1];
  $('history').setAttribute(
    'aria-label',
    `${list.length} past session${list.length === 1 ? '' : 's'}; the latest averaged ${ms(last.avg)} with a best of ${ms(last.best)}`,
  );
}

function wait() {
  state = 'wait';
  show('wait', 'Wait…', 'Press when you see the cue');
  say(`Round ${results.length + 1}. Wait for the cue.`);
  drawTiles();
  timer = setTimeout(
    () => {
      state = 'go';
      const colour = cue !== 'Shape only';
      const shape = cue !== 'Colour only';
      show(colour ? 'go' : 'wait', 'Wait…', 'Press when you see the cue', shape);
      frame(() => {
        shownAt = performance.now();
      });
      shownAt = performance.now();
    },
    1500 + Math.random() * 3000,
  );
}

function start() {
  clearTimeout(timer);
  results = [];
  falseStarts = 0;
  drawBars();
  wait();
}

function finish() {
  state = 'done';
  const s = {
    at: Date.now(),
    n: results.length,
    avg: Math.round(mean(results)),
    med: Math.round(median(results)),
    best: Math.round(Math.min(...results)),
    fs: falseStarts,
  };
  const record = allBest === null || s.best < allBest;
  if (record) allBest = s.best;
  sessions = [s, ...sessions].slice(0, 60);
  const fail = (err) => dash.log('not saved:', err.code ?? err);
  dash.storage.set('sessions', sessions).catch(fail);
  if (record) dash.storage.set('best', allBest).catch(fail);
  show(
    'done',
    `Average ${ms(s.avg)}`,
    record ? 'New all-time best! Press for a new session' : 'Press for a new session',
  );
  say(`Session done. Average ${ms(s.avg)}, median ${ms(s.med)}, best ${ms(s.best)}.`);
  drawTiles();
  drawHistory();
}

function act() {
  const now = performance.now();
  if (now - lastAct < 120) return; // one press, not its echo as a click
  lastAct = now;
  if (state === 'wait') {
    clearTimeout(timer);
    falseStarts += 1;
    state = 'early';
    show('early', 'Too soon', 'That round runs again');
    say('Too soon. That round runs again.');
    drawTiles();
    timer = setTimeout(wait, 1200);
    return;
  }
  if (state === 'go') {
    const v = Math.max(1, now - shownAt);
    results.push(v);
    drawBars();
    if (results.length >= rounds) {
      finish();
      return;
    }
    state = 'pause';
    show('done', ms(v), `Round ${results.length} of ${rounds}`);
    say(ms(v));
    drawTiles();
    timer = setTimeout(wait, 1100);
    return;
  }
  if (state === 'idle' || state === 'done') start();
}

function stop(message) {
  clearTimeout(timer);
  state = 'idle';
  results = [];
  falseStarts = 0;
  show('idle', 'Start', message);
  drawTiles();
  drawBars();
}

$('pad').addEventListener('pointerdown', (e) => {
  if (e.button === 0) act();
});
// Keyboard and assistive-technology clicks (a mouse click already counted on pointerdown).
$('pad').addEventListener('click', (e) => {
  if (e.detail === 0) act();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state !== 'idle' && state !== 'done') {
    stop('Session stopped. Click or press Space to start');
    return;
  }
  if ((e.key !== ' ' && e.key !== 'Enter') || e.repeat) return;
  const target = /** @type {Element} */ (e.target);
  if (target !== $('pad') && target.closest?.('button, input, select')) return;
  e.preventDefault();
  act();
});

let armed;
$('clear').addEventListener('click', () => {
  if (!armed) {
    $('clear').textContent = 'Sure? Clear all';
    armed = setTimeout(() => {
      armed = undefined;
      $('clear').textContent = 'Clear';
    }, 4000);
    return;
  }
  clearTimeout(armed);
  armed = undefined;
  $('clear').textContent = 'Clear';
  sessions = [];
  allBest = null;
  const fail = (err) => dash.log('not removed:', err.code ?? err);
  dash.storage.remove('sessions').catch(fail);
  dash.storage.remove('best').catch(fail);
  drawHistory();
});

function fill(select, options) {
  select.replaceChildren(
    ...options.map((label) => {
      const o = document.createElement('option');
      o.textContent = label;
      return o;
    }),
  );
}
fill($('rounds'), ROUNDS);
fill($('cue'), CUES);
function readControls() {
  rounds = Number($('rounds').value) || 5;
  cue = $('cue').value;
  stop('Click or press Space');
}
$('rounds').addEventListener('change', readControls);
$('cue').addEventListener('change', readControls);

function applyProps(props) {
  $('rounds').value = ROUNDS.includes(String(props.rounds)) ? String(props.rounds) : '5';
  $('cue').value = CUES.includes(String(props.cue)) ? String(props.cue) : CUES[0];
  readControls();
}
dash.onProps(applyProps);
applyProps(dash.props);
drawHistory();
