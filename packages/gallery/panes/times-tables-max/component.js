// Times tables in the browser: adaptive practice that favours slow or missed facts, timed rounds
// with best scores, and a progress grid of every fact. Facts and rounds are kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';

/** facts["3x7"] = [right, wrong, average ms of right answers]; 3 × 7 and 7 × 3 share one. */
let facts = {};
/** rounds = [{ at, secs, score, wrong }] */
let rounds = [];
let mode = 'practice';
let focus = 0;
let q = null;
let askedAt = 0;
let locked = false;
let round = null;
let tick = 0;

const f = /** @type {any} */ (await dash.storage.get('facts').catch(() => undefined));
if (f && typeof f === 'object')
  for (const [k, v] of Object.entries(f))
    if (/^\d+x\d+$/u.test(k) && Array.isArray(v) && v.length === 3 && v.every(Number.isFinite))
      facts[k] = v;
const r = /** @type {any} */ (await dash.storage.get('rounds').catch(() => undefined));
rounds = (Array.isArray(r) ? r : [])
  .filter((x) => Number.isFinite(x?.score) && Number.isFinite(x?.secs))
  .slice(-30);

let saveTimer = 0;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    Promise.all([dash.storage.set('facts', facts), dash.storage.set('rounds', rounds)]).catch(
      (err) => dash.log('not saved:', err.code ?? err),
    );
  }, 1000);
}

const top = () => (dash.props.upTo === '10' ? 10 : 12);
const seconds = () => Number(String(dash.props.roundSeconds ?? '60').split(' ')[0]) || 60;
const key = (a, b) => (a <= b ? `${a}x${b}` : `${b}x${a}`);

/** 0 not seen, 1 needs work, 2 getting there, 3 quick, 4 mastered. */
function level(a, b) {
  const x = facts[key(a, b)];
  if (!x) return 0;
  const [right, wrong, ms] = x;
  const acc = right / Math.max(1, right + wrong);
  if (acc < 0.75) return 1;
  if (right >= 5 && acc >= 0.95 && ms < 2500) return 4;
  if (ms < 4000) return 3;
  return 2;
}

/** Weak or unseen facts are picked more often. */
function pick() {
  const n = top();
  const list = [];
  for (let a = 2; a <= n; a += 1)
    for (let b = 1; b <= n; b += 1) {
      if (focus && a !== focus) continue;
      const weight = [3, 6, 3, 1.5, 0.6][level(a, b)];
      list.push({ a, b, weight });
    }
  let roll = Math.random() * list.reduce((s, x) => s + x.weight, 0);
  for (const x of list) {
    roll -= x.weight;
    if (roll <= 0 && !(q && x.a === q[0] && x.b === q[1])) return x;
  }
  return list[0];
}

function ask() {
  locked = false;
  const p = pick();
  q = Math.random() < 0.5 ? [p.a, p.b] : [p.b, p.a];
  $('question').textContent = `${q[0]} × ${q[1]}`;
  $('answer').value = '';
  askedAt = performance.now();
}

function say(message, kind = '') {
  $('status').textContent = message;
  $('status').className = `status ${kind}`;
}

function check(e) {
  e.preventDefault();
  const raw = $('answer').value.trim();
  if (locked || !q || !/^\d+$/u.test(raw)) return;
  if (mode === 'timed' && !round) return;
  const ms = performance.now() - askedAt;
  const want = q[0] * q[1];
  const ok = Number(raw) === want;
  const k = key(q[0], q[1]);
  const x = facts[k] ?? [0, 0, 0];
  if (ok) {
    // A running average that ignores long pauses away from the pane.
    const t = Math.min(ms, 15000);
    x[2] = x[0]
      ? Math.round((x[2] * Math.min(x[0], 9) + t) / (Math.min(x[0], 9) + 1))
      : Math.round(t);
    x[0] += 1;
  } else x[1] += 1;
  facts[k] = x;
  save();
  if (round) {
    if (ok) round.score += 1;
    else round.wrong += 1;
    say(ok ? `${round.score} right` : `${q[0]} × ${q[1]} = ${want}`, ok ? 'good' : 'bad');
    ask();
  } else {
    locked = true;
    say(
      ok ? `Right, in ${(ms / 1000).toFixed(1)} s.` : `${q[0]} × ${q[1]} = ${want}`,
      ok ? 'good' : 'bad',
    );
    setTimeout(ask, ok ? 450 : 1600);
  }
  summary();
}

function startRound() {
  const secs = seconds();
  round = { score: 0, wrong: 0, end: Date.now() + secs * 1000, secs };
  $('start').hidden = true;
  $('answer').disabled = false;
  say('Go!');
  ask();
  $('answer').focus({ preventScroll: true });
  clearInterval(tick);
  tick = setInterval(timer, 200);
  timer();
}

function timer() {
  if (!round) return;
  const left = Math.max(0, round.end - Date.now());
  $('clock').textContent = `${Math.ceil(left / 1000)} s`;
  if (left > 0) return;
  clearInterval(tick);
  const done = round;
  round = null;
  rounds = [
    ...rounds,
    { at: Date.now(), secs: done.secs, score: done.score, wrong: done.wrong },
  ].slice(-30);
  save();
  const best = Math.max(0, ...rounds.filter((x) => x.secs === done.secs).map((x) => x.score));
  say(
    `Time! ${done.score} right, ${done.wrong} wrong${done.score >= best && done.score > 0 ? ' · new best' : ''}.`,
    'good',
  );
  $('question').textContent = '—';
  $('answer').disabled = true;
  $('start').hidden = false;
  $('start').textContent = 'Play again';
  drawRounds();
}

function drawRounds() {
  const secs = seconds();
  const list = rounds.filter((x) => x.secs === secs).slice(-12);
  const svg = $('rounds');
  svg.replaceChildren();
  const max = Math.max(5, ...list.map((x) => x.score));
  list.forEach((x, i) => {
    const h = (x.score / max) * 44;
    const rect = /** @type {SVGElement} */ (document.createElementNS(NS, 'rect'));
    rect.setAttribute('x', String(i * 20 + 2));
    rect.setAttribute('y', String(48 - h));
    rect.setAttribute('width', '16');
    rect.setAttribute('height', String(Math.max(1, h)));
    rect.setAttribute('class', x.score === max ? 'top' : 'bar');
    const title = document.createElementNS(NS, 'title');
    title.textContent = `${x.score} right, ${x.wrong} wrong`;
    rect.append(title);
    svg.append(rect);
  });
  svg.setAttribute(
    'aria-label',
    list.length
      ? `Last ${list.length} rounds: ${list.map((x) => x.score).join(', ')}`
      : 'No rounds yet',
  );
  $('best').textContent = list.length ? String(Math.max(...list.map((x) => x.score))) : '–';
}

function grid() {
  const n = top();
  const box = $('grid');
  box.style.gridTemplateColumns = `repeat(${n + 1}, minmax(0, 1fr))`;
  const cells = [document.createElement('span')];
  cells[0].textContent = '×';
  cells[0].className = 'head';
  for (let b = 1; b <= n; b += 1) {
    const h = document.createElement('span');
    h.className = 'head';
    h.textContent = String(b);
    cells.push(h);
  }
  for (let a = 1; a <= n; a += 1) {
    const h = document.createElement('button');
    h.type = 'button';
    h.className = 'head row';
    h.textContent = String(a);
    h.disabled = a < 2;
    h.title = `Practise the ${a} times table`;
    h.addEventListener('click', () => {
      focus = a;
      tab('practice');
    });
    cells.push(h);
    for (let b = 1; b <= n; b += 1) {
      const c = document.createElement('span');
      c.className = `cell c${level(a, b)}`;
      c.textContent = String(a * b);
      const x = facts[key(a, b)];
      c.title = x
        ? `${a} × ${b}: ${x[0]} right, ${x[1]} wrong${x[0] ? `, ${(x[2] / 1000).toFixed(1)} s` : ''}`
        : `${a} × ${b}`;
      cells.push(c);
    }
  }
  box.replaceChildren(...cells);
}

function summary() {
  const n = top();
  let mastered = 0;
  let total = 0;
  for (let a = 2; a <= n; a += 1)
    for (let b = a; b <= n; b += 1) {
      total += 1;
      if (level(a, b) >= 3) mastered += 1;
    }
  $('summary').textContent = `${mastered} of ${total} facts quick`;
}

function tab(which) {
  mode = which === 'timed' ? 'timed' : 'practice';
  for (const v of ['practice', 'timed', 'grid'])
    $(`tab-${v}`).setAttribute('aria-selected', String(v === which));
  $('view-grid').hidden = which !== 'grid';
  $('view-drill').hidden = which === 'grid';
  clearInterval(tick);
  round = null;
  $('clock').textContent = '';
  if (which === 'grid') return grid();
  $('rounds-box').hidden = mode !== 'timed';
  $('start').hidden = mode !== 'timed';
  $('start').textContent = 'Start round';
  $('answer').disabled = mode === 'timed';
  if (mode === 'timed') {
    focus = 0;
    $('focus').textContent = `${seconds()} s round, tables up to ${top()}`;
    $('question').textContent = '—';
    say('Answer as many as you can before the time runs out.');
    drawRounds();
  } else {
    $('focus').textContent = focus ? `The ${focus} times table · ` : 'All tables, weakest first';
    if (focus) {
      const all = document.createElement('button');
      all.type = 'button';
      all.className = 'link';
      all.textContent = 'all tables';
      all.addEventListener('click', () => {
        focus = 0;
        tab('practice');
      });
      $('focus').append(all);
    }
    say('Type the answer and press Enter.');
    ask();
  }
}

$('form').addEventListener('submit', check);
$('start').addEventListener('click', startRound);
for (const v of ['practice', 'timed', 'grid'])
  $(`tab-${v}`).addEventListener('click', () => tab(v));

function start() {
  summary();
  tab(mode === 'timed' ? 'timed' : 'practice');
}
start();
dash.onProps(start);
