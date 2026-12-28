// A guided stretch break: each step in the settings ("Neck tilt 30" is a name and its seconds)
// runs on a local countdown with start, pause, back and skip. No network: the timing uses
// setTimeout checked against Date.now(), since dash.refresh is far too slow for a countdown.
const HOW = new Map([
  ['neck tilt', 'Lower one ear towards the shoulder, slowly. Switch sides halfway.'],
  ['shoulder rolls', 'Roll both shoulders up, back and down in slow circles.'],
  ['chest opener', 'Clasp your hands behind your back and lift the chest a little.'],
  ['seated twist', 'Sit tall and turn from the waist, a hand on the chair back. Switch halfway.'],
  ['side reach', 'Reach one arm overhead and lean the other way. Switch halfway.'],
  ['wrist stretch', 'Arm out, palm up; ease the fingers back with the other hand. Switch halfway.'],
  ['forward fold', 'Stand with soft knees and let the head and arms hang down.'],
  ['calf stretch', 'Hands on a wall, one leg back with the heel down. Switch halfway.'],
  ['arm circles', 'Arms out to the sides; draw small circles, then larger ones.'],
]);
const LINE = /^(.*?)(?:\s+(\d{1,3})\s*(?:s|sec|secs|seconds)?)?$/iu;
const $ = (id) => document.getElementById(id);
const playBtn = /** @type {HTMLButtonElement} */ ($('play'));
const backBtn = /** @type {HTMLButtonElement} */ ($('back'));
const skipBtn = /** @type {HTMLButtonElement} */ ($('skip'));

function stepsFrom(props) {
  const raw = Array.isArray(props.steps) ? props.steps : [];
  const out = [];
  for (const item of raw) {
    const m = LINE.exec(String(item).trim().slice(0, 80));
    const name = (m?.[1] ?? '').trim();
    if (name === '') continue;
    const secs = Math.min(Math.max(Number(m[2] ?? 30) || 30, 5), 600);
    out.push({ name, secs, how: HOW.get(name.toLowerCase()) ?? '' });
  }
  return out.slice(0, 20);
}

let steps = stepsFrom(dash.props);
let index = 0;
let state = 'ready'; // ready | running | paused | done
let endAt = 0;
let left = (steps[0]?.secs ?? 0) * 1000;
let timer;

const clock = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const msLeft = () => (state === 'running' ? Math.max(0, endAt - Date.now()) : left);

// Steps that ended while the pane was hidden are caught up on in one go.
function advance() {
  while (state === 'running' && Date.now() >= endAt) {
    if (index + 1 >= steps.length) {
      state = 'done';
      left = 0;
      break;
    }
    index += 1;
    endAt += steps[index].secs * 1000;
  }
}

function loop() {
  clearTimeout(timer);
  advance();
  render();
  if (state === 'running') timer = setTimeout(loop, 250);
}

function goTo(i) {
  index = i;
  left = steps[i].secs * 1000;
  if (state === 'running') endAt = Date.now() + left;
  else if (state === 'done') state = 'paused';
  loop();
}

const LABEL = { ready: 'Start', running: 'Pause', paused: 'Resume', done: 'Again' };

function render() {
  const empty = steps.length === 0;
  $('empty').hidden = !empty;
  $('player').hidden = empty;
  if (empty) {
    $('count').textContent = 'Stretch break';
    $('total').textContent = '';
    return;
  }
  const step = steps[index];
  const ms = msLeft();
  const later = steps.slice(index + 1).reduce((sum, s) => sum + s.secs * 1000, 0);
  const all = steps.reduce((sum, s) => sum + s.secs, 0) * 1000;
  const done = state === 'done';
  document.querySelector('.pane').classList.toggle('done', done);
  $('count').textContent = done ? 'All done' : `Step ${index + 1} of ${steps.length}`;
  $('total').textContent = done ? clock(all) : `${clock(ms + later)} left`;
  $('name').textContent = done ? 'Routine done' : step.name;
  $('how').textContent = done
    ? `${steps.length} stretches in ${clock(all)}. Press Again to go once more.`
    : step.how;
  $('time').textContent = clock(ms);
  const share = done ? 100 : Math.round((1 - ms / (step.secs * 1000)) * 100);
  $('fill').style.width = `${share}%`;
  $('bar').setAttribute('aria-valuenow', String(share));
  const next = steps[index + 1];
  $('next').textContent = done ? '' : next ? `Next: ${next.name} · ${next.secs} s` : 'Last step';
  playBtn.textContent = LABEL[state];
  backBtn.disabled = !done && index === 0 && ms >= step.secs * 1000;
  skipBtn.disabled = done;
}

playBtn.addEventListener('click', () => {
  if (steps.length === 0) return;
  if (state === 'running') {
    left = msLeft();
    state = 'paused';
  } else {
    if (state === 'done') {
      index = 0;
      left = steps[0].secs * 1000;
    }
    endAt = Date.now() + left;
    state = 'running';
  }
  loop();
});

// Back restarts the step after its first three seconds, and goes to the step before otherwise.
backBtn.addEventListener('click', () => {
  if (steps.length === 0) return;
  if (state === 'done') return goTo(steps.length - 1);
  const into = steps[index].secs * 1000 - msLeft();
  goTo(into > 3000 || index === 0 ? index : index - 1);
});

skipBtn.addEventListener('click', () => {
  if (steps.length === 0 || state === 'done') return;
  if (index + 1 < steps.length) return goTo(index + 1);
  state = 'done';
  left = 0;
  loop();
});

dash.onProps((props) => {
  steps = stepsFrom(props);
  index = 0;
  state = 'ready';
  left = (steps[0]?.secs ?? 0) * 1000;
  loop();
});
loop();
