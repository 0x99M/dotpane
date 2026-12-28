// Several named kitchen countdown timers kept in dash.storage with the time each one ends, so a
// running timer survives a reload. A finished timer flashes and beeps (Web Audio, after a click).
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const MAX = 12;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const pad = (n) => String(n).padStart(2, '0');

function clock(secs) {
  const s = Math.max(0, Math.ceil(secs));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

// "9" is nine minutes, "4:30" four and a half; up to ten hours.
function parseTime(text) {
  const m = /^\s*(\d{1,3})(?::(\d{1,2}))?\s*$/u.exec(text);
  if (!m) return 0;
  const secs = Number(m[1]) * 60 + Number(m[2] ?? 0);
  return secs >= 1 && secs <= 36000 && Number(m[2] ?? 0) < 60 ? secs : 0;
}

function clean(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((t) => isObj(t) && str(t.name, 24) !== '' && Number.isFinite(t.secs))
    .map((t, i) => {
      const secs = Math.min(36000, Math.max(1, Math.round(t.secs)));
      const ends = typeof t.ends === 'string' && Number.isFinite(Date.parse(t.ends)) ? t.ends : '';
      const left = Number.isFinite(t.left) ? Math.min(secs, Math.max(0, t.left)) : secs;
      return { id: Number.isFinite(t.id) ? t.id : i + 1, name: str(t.name, 24), secs, ends, left };
    })
    .slice(0, MAX);
}

const START = [
  ['Pasta', 540],
  ['Eggs', 420],
  ['Oven', 1500],
  ['Tea', 240],
];

let sound = dash.props.sound !== false;
let timers = [];
try {
  const stored = await dash.storage.get('timers');
  timers =
    stored === undefined
      ? START.map(([name, secs], i) => ({ id: i + 1, name, secs, ends: '', left: secs }))
      : clean(stored);
} catch (err) {
  dash.log('could not read timers:', err.code ?? err);
}
// Timers that had already ended before this load are shown as done, without a sound.
const rung = new Set(
  timers.filter((t) => t.ends && Date.parse(t.ends) <= Date.now()).map((t) => t.id),
);
/** @type {Map<number, { card: HTMLElement, time: HTMLElement, fill: HTMLElement }>} */
const cards = new Map();
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('timers', timers).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 600);
}

// Sound needs a user gesture first, so the audio context is made on the first click.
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
function beep() {
  if (!sound || !audio) return;
  try {
    const t0 = audio.currentTime;
    for (let i = 0; i < 3; i += 1) {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = 'square';
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, t0 + i * 0.3);
      gain.gain.exponentialRampToValueAtTime(0.15, t0 + i * 0.3 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.3 + 0.2);
      osc.connect(gain).connect(audio.destination);
      osc.start(t0 + i * 0.3);
      osc.stop(t0 + i * 0.3 + 0.22);
    }
  } catch (err) {
    dash.log('could not play a sound:', String(err));
  }
}

const leftOf = (t) => (t.ends ? Math.max(0, (Date.parse(t.ends) - Date.now()) / 1000) : t.left);
const isDone = (t) => Boolean(t.ends) && leftOf(t) <= 0;

function start(t) {
  unlock();
  if (isDone(t) || t.left <= 0) t.left = t.secs;
  t.ends = new Date(Date.now() + t.left * 1000).toISOString();
  rung.delete(t.id);
}
function pause(t) {
  t.left = leftOf(t);
  t.ends = '';
}
function reset(t) {
  t.ends = '';
  t.left = t.secs;
  rung.delete(t.id);
}

function button(text, cls, label, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = text;
  b.setAttribute('aria-label', label);
  b.addEventListener('click', () => {
    onClick(b);
  });
  return b;
}

function render(focus) {
  cards.clear();
  $('empty').hidden = timers.length > 0;
  $('grid').replaceChildren(
    ...timers.map((t) => {
      const card = document.createElement('li');
      const top = document.createElement('div');
      top.className = 'top';
      const name = document.createElement('span');
      name.dataset.dashPrivate = '';
      name.className = 'name';
      name.textContent = t.name;
      name.title = `${t.name} · ${clock(t.secs)}`;
      const del = button('×', 'del', `Delete ${t.name}`, (b) => {
        if (b.dataset.armed !== '1') {
          b.dataset.armed = '1';
          b.textContent = 'Sure?';
          setTimeout(() => {
            b.dataset.armed = '';
            b.textContent = '×';
          }, 3000);
          return;
        }
        timers = timers.filter((x) => x.id !== t.id);
        save();
        render();
      });
      top.append(name, del);
      const time = document.createElement('span');
      time.className = 'time';
      time.setAttribute('role', 'timer');
      const track = document.createElement('div');
      track.className = 'track';
      const fill = document.createElement('div');
      fill.className = 'fill';
      track.append(fill);
      const running = Boolean(t.ends) && !isDone(t);
      const done = isDone(t);
      const go = button(
        done ? 'Stop' : running ? 'Pause' : t.left < t.secs ? 'Resume' : 'Start',
        'start',
        `${done ? 'Stop' : running ? 'Pause' : 'Start'} ${t.name}`,
        () => {
          if (done) reset(t);
          else if (running) pause(t);
          else start(t);
          save();
          render(`go${t.id}`);
        },
      );
      go.id = `go${t.id}`;
      const btns = document.createElement('div');
      btns.className = 'btns';
      btns.append(go);
      if (!done && (running || t.left < t.secs))
        btns.append(
          button('Reset', '', `Reset ${t.name}`, () => {
            reset(t);
            save();
            render(`go${t.id}`);
          }),
        );
      card.append(top, time, track, btns);
      cards.set(t.id, { card, time, fill });
      return card;
    }),
  );
  update();
  if (focus) $(focus)?.focus();
}

// Called often: moves the numbers and bars, and notices timers that just ended.
function update() {
  let running = 0;
  let changed = false;
  for (const t of timers) {
    const c = cards.get(t.id);
    const left = leftOf(t);
    const done = isDone(t);
    if (t.ends && !done) running += 1;
    if (done && !rung.has(t.id)) {
      rung.add(t.id);
      beep();
      changed = true;
    }
    if (!c) continue;
    c.time.textContent = done ? 'Done' : clock(left);
    c.fill.style.width = `${Math.round((left / t.secs) * 1000) / 10}%`;
    c.card.className = `card${done ? ' done' : t.ends ? ' running' : ''}`;
  }
  const done = timers.filter(isDone).length;
  $('status').textContent = [
    running > 0 ? `${running} running` : '',
    done > 0 ? `${done} done` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (changed) render();
}

function loop() {
  update();
  setTimeout(loop, 250);
}

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  unlock();
  const name = str($('name').value, 24);
  const secs = parseTime(String($('time').value));
  $('err').textContent = '';
  if (name === '') return;
  if (secs === 0) {
    $('err').textContent = 'Give minutes, such as 9, or minutes and seconds, such as 4:30.';
    return;
  }
  if (timers.length >= MAX) {
    $('err').textContent = `Up to ${MAX} timers. Delete one first.`;
    return;
  }
  const id = Math.max(0, ...timers.map((t) => t.id)) + 1;
  timers.push({ id, name, secs, ends: '', left: secs });
  $('name').value = '';
  $('time').value = '';
  save();
  render(`go${id}`);
});

dash.onProps((props) => {
  sound = props.sound !== false;
});
render();
setTimeout(loop, 250);
