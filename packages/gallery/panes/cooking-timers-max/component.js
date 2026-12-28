// Recipes as timer sequences, kept in dash.storage: each step counts down in turn, several
// recipes and quick timers run at once, with a sound between steps and a ready-at time.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const MAX_RUNS = 8;
const MAX_RECIPES = 30;
const MAX_STEPS = 20;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const pad = (n) => String(n).padStart(2, '0');
const iso = (t) => new Date(t).toISOString();
const fmtTime = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const STATES = ['run', 'pause', 'wait', 'done'];

function clock(secs) {
  const s = Math.max(0, Math.ceil(secs));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}
const total = (steps) => steps.reduce((s, x) => s + x.secs, 0);
const minsText = (secs) => {
  const m = Math.round(secs / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${pad(m % 60)} min` : `${m} min`;
};

// "9" is nine minutes, "4:30" four and a half; up to ten hours.
function parseTime(text) {
  const m = /^\s*(\d{1,3})(?::(\d{1,2}))?\s*$/u.exec(text);
  if (!m || Number(m[2] ?? 0) >= 60) return 0;
  const secs = Number(m[1]) * 60 + Number(m[2] ?? 0);
  return secs >= 1 && secs <= 36000 ? secs : 0;
}
// One step per line: "10:00 Boil water", "9 Cook pasta" or "9 min Cook pasta".
function parseSteps(text) {
  const steps = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    const m = /^\s*(\d{1,3}(?::\d{1,2})?)\s*(?:min|m\b)?\s+(.+?)\s*$/iu.exec(line);
    const secs = m ? parseTime(m[1]) : 0;
    if (!m || secs === 0) return { steps, bad: line.trim().slice(0, 40) };
    steps.push({ name: m[2].slice(0, 30), secs });
  }
  return { steps: steps.slice(0, MAX_STEPS), bad: '' };
}
const stepsText = (steps) => steps.map((s) => `${clock(s.secs)} ${s.name}`).join('\n');

function cleanSteps(v) {
  if (!Array.isArray(v)) return [];
  return v
    .filter((s) => isObj(s) && str(s.name, 30) !== '' && Number.isFinite(s.secs))
    .map((s) => ({ name: str(s.name, 30), secs: Math.min(36000, Math.max(1, Math.round(s.secs))) }))
    .slice(0, MAX_STEPS);
}
function cleanRecipes(v) {
  if (!Array.isArray(v)) return [];
  return v
    .filter((r) => isObj(r) && str(r.name, 30) !== '')
    .map((r, i) => ({
      id: Number.isFinite(r.id) ? r.id : i + 1,
      name: str(r.name, 30),
      steps: cleanSteps(r.steps),
    }))
    .filter((r) => r.steps.length > 0)
    .slice(0, MAX_RECIPES);
}
function cleanRuns(v) {
  if (!Array.isArray(v)) return [];
  return v
    .filter((r) => isObj(r) && STATES.includes(r.state))
    .map((r, k) => {
      const steps = cleanSteps(r.steps);
      const i = Number.isInteger(r.i) ? Math.min(Math.max(0, r.i), steps.length - 1) : 0;
      const ends = typeof r.ends === 'string' && Number.isFinite(Date.parse(r.ends)) ? r.ends : '';
      const left = Number.isFinite(r.left) ? Math.max(0, r.left) : (steps[i]?.secs ?? 0);
      const state = r.state === 'run' && !ends ? 'pause' : r.state;
      return {
        id: Number.isFinite(r.id) ? r.id : k + 1,
        name: str(r.name, 30) || 'Timer',
        steps,
        i,
        state,
        ends,
        left,
      };
    })
    .filter((r) => r.steps.length > 0)
    .slice(0, MAX_RUNS);
}

/** @type {[string, [string, number][]][]} */
const START = [
  [
    'Pasta',
    [
      ['Boil water', 600],
      ['Cook pasta', 540],
      ['Toss in the sauce', 120],
    ],
  ],
  [
    'Roast chicken',
    [
      ['Heat the oven', 900],
      ['Roast', 4500],
      ['Rest', 900],
    ],
  ],
  [
    'Rice',
    [
      ['Rinse and soak', 1200],
      ['Simmer', 720],
      ['Steam off the heat', 600],
    ],
  ],
  [
    'Soft-boiled eggs',
    [
      ['Bring water to the boil', 360],
      ['Boil the eggs', 390],
      ['Cold water', 120],
    ],
  ],
];

let sound = String(dash.props.sound ?? 'Bell');
let autoNext = dash.props.autoNext !== false;
let recipes = [];
let runs = [];
try {
  const stored = await dash.storage.get('recipes');
  recipes =
    stored === undefined
      ? START.map(([name, steps], i) => ({
          id: i + 1,
          name,
          steps: steps.map(([n, secs]) => ({ name: n, secs })),
        }))
      : cleanRecipes(stored);
  runs = cleanRuns(await dash.storage.get('runs'));
} catch (err) {
  dash.log('could not read the timers:', err.code ?? err);
}
let editing = 0;
/** @type {Map<number, { card: HTMLElement, time: HTMLElement, fill: HTMLElement, meta: HTMLElement }>} */
const cards = new Map();
const saving = {};

function save(key) {
  clearTimeout(saving[key]);
  saving[key] = setTimeout(() => {
    dash.storage
      .set(key, key === 'runs' ? runs : recipes)
      .catch((err) => dash.log('not saved:', err.code ?? err));
  }, 600);
}

/** @type {AudioContext | null | undefined} */
let audio;
function unlock() {
  if (audio !== undefined) return;
  try {
    audio = new AudioContext();
  } catch (err) {
    audio = null;
    dash.log('no sound in this browser:', String(err));
  }
}
function tone(freq, type, at, len, vol) {
  if (!audio) return;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(vol, at + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + len);
  osc.connect(gain).connect(audio.destination);
  osc.start(at);
  osc.stop(at + len + 0.05);
}
// A short sound between steps, a longer one when a dish is ready.
function play(kind) {
  if (!audio || sound === 'Silent') return;
  try {
    const t = audio.currentTime + 0.02;
    const times = kind === 'done' ? 3 : 1;
    for (let k = 0; k < times; k += 1) {
      const at = t + k * (sound === 'Chime' ? 0.9 : 0.6);
      if (sound === 'Beep') tone(880, 'square', at, 0.18, 0.12);
      else if (sound === 'Chime')
        [523.25, 659.25, 783.99].forEach((f, n) => tone(f, 'sine', at + n * 0.18, 0.5, 0.25));
      else {
        tone(660, 'sine', at, 1.4, 0.3);
        tone(1320, 'sine', at, 0.8, 0.1);
      }
    }
  } catch (err) {
    dash.log('could not play a sound:', String(err));
  }
}

const stepLeft = (r) =>
  r.state === 'run'
    ? Math.max(0, (Date.parse(r.ends) - Date.now()) / 1000)
    : r.state === 'pause'
      ? r.left
      : 0;
const totalLeft = (r) =>
  r.state === 'done' ? 0 : (r.state === 'wait' ? 0 : stepLeft(r)) + total(r.steps.slice(r.i + 1));

// Move a running timer on when its step has ended; true if something changed.
function advance(r, live) {
  let sounded = '';
  while (r.state === 'run' && Date.parse(r.ends) <= Date.now()) {
    const endAt = Date.parse(r.ends);
    if (r.i >= r.steps.length - 1) {
      Object.assign(r, { state: 'done', ends: '', left: 0 });
      sounded = 'done';
    } else if (autoNext) {
      r.i += 1;
      r.ends = iso(endAt + r.steps[r.i].secs * 1000);
      sounded ||= 'step';
    } else {
      Object.assign(r, { state: 'wait', ends: '', left: 0 });
      sounded ||= 'step';
    }
  }
  if (sounded && live) play(sounded);
  return sounded !== '';
}

function startRun(name, steps) {
  unlock();
  if (runs.length >= MAX_RUNS) return false;
  const id = Math.max(0, ...runs.map((r) => r.id)) + 1;
  runs.push({
    id,
    name,
    steps,
    i: 0,
    state: 'run',
    ends: iso(Date.now() + steps[0].secs * 1000),
    left: steps[0].secs,
  });
  save('runs');
  render();
  return true;
}
function resume(r) {
  unlock();
  if (r.state === 'wait') {
    r.i = Math.min(r.i + 1, r.steps.length - 1);
    r.left = r.steps[r.i].secs;
  }
  r.state = 'run';
  r.ends = iso(Date.now() + r.left * 1000);
}
function next(r) {
  if (r.i >= r.steps.length - 1) Object.assign(r, { state: 'done', ends: '', left: 0 });
  else {
    r.i += 1;
    r.left = r.steps[r.i].secs;
    if (r.state === 'run' || r.state === 'wait') {
      r.state = 'run';
      r.ends = iso(Date.now() + r.left * 1000);
    }
  }
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (['name'].includes(cls)) e.dataset.dashPrivate = '';
  if (text !== undefined) e.textContent = text;
  return e;
}
function btn(text, cls, label, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = text;
  b.setAttribute('aria-label', label);
  b.addEventListener('click', () => onClick(b));
  return b;
}
function armed(b, label, done) {
  if (b.dataset.armed !== '1') {
    b.dataset.armed = '1';
    b.textContent = 'Sure?';
    setTimeout(() => {
      b.dataset.armed = '';
      b.textContent = label;
    }, 3000);
    return;
  }
  done();
}

function act(r, fn, focus) {
  fn();
  save('runs');
  render(focus);
}

function runCard(r) {
  const li = el('li', 'card');
  const top = el('div', 'top');
  top.append(
    el('strong', 'name', r.name),
    btn('×', 'del', `Stop ${r.name}`, (b) =>
      armed(b, '×', () => {
        runs = runs.filter((x) => x.id !== r.id);
        save('runs');
        render();
      }),
    ),
  );
  const step = r.steps[r.i];
  const last = r.i >= r.steps.length - 1;
  const stepLine =
    r.state === 'done'
      ? 'Time is up'
      : r.state === 'wait'
        ? `Step ${r.i + 1} done · next: ${r.steps[r.i + 1]?.name ?? ''}`
        : r.steps.length > 1
          ? `Step ${r.i + 1} of ${r.steps.length} · ${step.name}`
          : step.name;
  const time = el('span', 'time');
  time.setAttribute('role', 'timer');
  const track = el('div', 'track');
  const fill = el('div', 'fill');
  track.append(fill);
  const seq = el('div', 'seq');
  if (r.steps.length > 1) {
    const all = total(r.steps);
    r.steps.forEach((s, k) => {
      const part = el(
        'span',
        k < r.i || r.state === 'done' || (k === r.i && r.state === 'wait')
          ? 'past'
          : k === r.i
            ? 'now'
            : '',
      );
      part.style.flexGrow = String(s.secs / all);
      part.title = `${clock(s.secs)} ${s.name}`;
      seq.append(part);
    });
    seq.setAttribute('role', 'img');
    seq.setAttribute('aria-label', `Step ${r.i + 1} of ${r.steps.length}`);
  }
  const meta = el('span', 'meta');
  const btns = el('div', 'btns');
  const f = `g${r.id}`;
  if (r.state === 'done')
    btns.append(
      btn('Clear', 'start', `Clear ${r.name}`, () =>
        act(r, () => {
          runs = runs.filter((x) => x.id !== r.id);
        }),
      ),
    );
  else {
    const main = btn(
      r.state === 'run' ? 'Pause' : r.state === 'wait' ? 'Start next' : 'Resume',
      'start',
      `${r.state === 'run' ? 'Pause' : 'Start'} ${r.name}`,
      () =>
        act(
          r,
          () => {
            if (r.state === 'run')
              Object.assign(r, { left: stepLeft(r), state: 'pause', ends: '' });
            else resume(r);
          },
          f,
        ),
    );
    main.id = f;
    btns.append(main);
    if (r.state !== 'wait')
      btns.append(
        btn('+1 min', '', `Add a minute to ${r.name}`, () =>
          act(r, () => {
            if (r.state === 'run') r.ends = iso(Date.parse(r.ends) + 60000);
            else r.left += 60;
          }),
        ),
      );
    if (!last && r.state !== 'wait')
      btns.append(
        btn('Next', '', `Skip to the next step of ${r.name}`, () => act(r, () => next(r))),
      );
  }
  li.append(top, el('span', 'step', stepLine), time, track);
  if (r.steps.length > 1) li.append(seq);
  li.append(meta, btns);
  cards.set(r.id, { card: li, time, fill, meta });
  return li;
}

function renderRecipes() {
  $('recipes').replaceChildren(
    ...recipes.map((rc) => {
      const li = el('li', rc.id === editing ? 'editing' : '');
      const pick = btn(rc.name, 'pick', `Edit ${rc.name}`, () => {
        editing = rc.id;
        $('rname').value = rc.name;
        $('steps').value = stepsText(rc.steps);
        render();
        $('rname').focus();
      });
      const go = btn('Start', 'go', `Start ${rc.name}`, () => {
        if (
          !startRun(
            rc.name,
            rc.steps.map((s) => ({ ...s })),
          )
        )
          $('err').textContent = `Up to ${MAX_RUNS} timers at once.`;
      });
      pick.dataset.dashPrivate = '';
      li.append(
        pick,
        go,
        el(
          'span',
          'sub',
          `${minsText(total(rc.steps))} · ${rc.steps.length} step${rc.steps.length === 1 ? '' : 's'}`,
        ),
      );
      return li;
    }),
  );
  if (recipes.length === 0) $('recipes').append(el('li', 'sub', 'No recipes yet.'));
}

function render(focus) {
  cards.clear();
  $('runs').replaceChildren(...runs.map(runCard));
  $('idle').hidden = runs.length > 0;
  renderRecipes();
  const r = recipes.find((x) => x.id === editing);
  if (!r) editing = 0;
  $('ftitle').textContent = r ? `Edit ${r.name}` : 'New recipe';
  $('cancel').hidden = !r;
  $('del').hidden = !r;
  $('test').hidden = sound === 'Silent';
  update();
  if (focus) $(focus)?.focus();
}

// Called often: moves the numbers and bars on, and steps timers along.
function update() {
  let changed = false;
  for (const r of runs) if (advance(r, true)) changed = true;
  if (changed) {
    save('runs');
    render();
    return;
  }
  for (const r of runs) {
    const c = cards.get(r.id);
    if (!c) continue;
    const step = r.steps[r.i];
    const left = stepLeft(r);
    c.time.textContent = r.state === 'done' ? 'Ready' : clock(left);
    c.fill.style.width = `${r.state === 'done' || r.state === 'wait' ? 0 : Math.round((left / step.secs) * 1000) / 10}%`;
    c.card.className = `card ${r.state}`;
    const rest = totalLeft(r);
    c.meta.textContent =
      r.state === 'done'
        ? r.steps.length > 1
          ? `All ${r.steps.length} steps done`
          : `${clock(r.steps[0].secs)} timer`
        : r.state === 'run'
          ? `${clock(rest)} in all · ready at ${fmtTime.format(Date.now() + rest * 1000)}`
          : `${clock(rest)} in all · paused`;
  }
  const running = runs.filter((r) => r.state === 'run').length;
  const ready = runs.filter((r) => r.state === 'done' || r.state === 'wait').length;
  $('status').textContent = [running ? `${running} running` : '', ready ? `${ready} need you` : '']
    .filter(Boolean)
    .join(' · ');
}

function loop() {
  update();
  setTimeout(loop, 250);
}

$('quick').addEventListener('submit', (e) => {
  e.preventDefault();
  const secs = parseTime(String($('qtime').value));
  if (secs === 0) {
    $('err').textContent = 'Give minutes, such as 9, or minutes and seconds, such as 4:30.';
    return;
  }
  const name = str($('qname').value, 24) || `${clock(secs)} timer`;
  if (!startRun(name, [{ name, secs }])) {
    $('err').textContent = `Up to ${MAX_RUNS} timers at once.`;
    return;
  }
  $('err').textContent = '';
  $('qname').value = '';
  $('qtime').value = '';
});

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = str($('rname').value, 30);
  const { steps, bad } = parseSteps(String($('steps').value));
  $('err').textContent = '';
  if (name === '') return;
  if (bad) {
    $('err').textContent =
      `Could not read "${bad}". Write a time, then the step: 10:00 Boil water.`;
    return;
  }
  if (steps.length === 0) {
    $('err').textContent = 'Add at least one step.';
    return;
  }
  const r = recipes.find((x) => x.id === editing);
  if (r) Object.assign(r, { name, steps });
  else if (recipes.length < MAX_RECIPES)
    recipes.push({ id: Math.max(0, ...recipes.map((x) => x.id)) + 1, name, steps });
  else {
    $('err').textContent = `Up to ${MAX_RECIPES} recipes.`;
    return;
  }
  editing = 0;
  $('rname').value = '';
  $('steps').value = '';
  save('recipes');
  render();
});
$('cancel').addEventListener('click', () => {
  editing = 0;
  $('rname').value = '';
  $('steps').value = '';
  $('err').textContent = '';
  render();
});
$('del').addEventListener('click', () =>
  armed($('del'), 'Delete', () => {
    $('del').dataset.armed = '';
    $('del').textContent = 'Delete';
    recipes = recipes.filter((x) => x.id !== editing);
    editing = 0;
    $('rname').value = '';
    $('steps').value = '';
    save('recipes');
    render();
  }),
);
$('test').addEventListener('click', () => {
  unlock();
  play('done');
});

dash.onProps((props) => {
  sound = String(props.sound ?? 'Bell');
  autoNext = props.autoNext !== false;
  render();
});
// Steps that ended while the pane was closed are caught up quietly.
let caught = false;
for (const r of runs) if (advance(r, false)) caught = true;
if (caught) save('runs');
render();
setTimeout(loop, 250);
