// A stopwatch with laps: start, stop, lap and reset, the fastest and slowest laps marked.
// It needs no network; it measures against the clock, so a busy tab does not slow it down.
const display = document.getElementById('display');
const startBtn = document.getElementById('start');
const lapBtn = /** @type {HTMLButtonElement} */ (document.getElementById('lap'));
const list = document.getElementById('laps');
let hundredths = true;
let base = 0; // ms counted before the current run
let runFrom = 0; // when the current run started, 0 when stopped
let laps = []; // lap lengths in ms
let timer;

const elapsed = () => base + (runFrom ? Date.now() - runFrom : 0);

function format(ms, cs = hundredths) {
  const total = Math.floor(ms / 10);
  const h = Math.floor(total / 360000);
  const m = Math.floor((total % 360000) / 6000);
  const s = Math.floor((total % 6000) / 100);
  const tail = cs ? `.${String(total % 100).padStart(2, '0')}` : '';
  const mm = String(m).padStart(2, '0');
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}${tail}`;
}

function renderLaps() {
  const fastest = Math.min(...laps);
  const slowest = Math.max(...laps);
  let sum = 0;
  const rows = laps.map((ms, i) => {
    sum += ms;
    const li = document.createElement('li');
    li.innerHTML = '<span class="n"></span><span class="lap"></span><span class="total"></span>';
    const [n, lap, total] = li.children;
    n.textContent = `Lap ${i + 1}`;
    lap.textContent = format(ms, true);
    total.textContent = format(sum, true);
    if (laps.length >= 3 && ms === fastest) li.className = 'fast';
    if (laps.length >= 3 && ms === slowest) li.className = 'slow';
    return li;
  });
  list.replaceChildren(...rows.reverse());
  document.getElementById('nolaps').hidden = laps.length > 0;
}

function tick() {
  clearTimeout(timer);
  display.textContent = format(elapsed());
  startBtn.textContent = runFrom ? 'Stop' : elapsed() > 0 ? 'Resume' : 'Start';
  startBtn.classList.toggle('stop', runFrom > 0);
  lapBtn.textContent = runFrom || elapsed() === 0 ? 'Lap' : 'Reset';
  lapBtn.disabled = !runFrom && elapsed() === 0;
  if (runFrom) timer = setTimeout(tick, hundredths ? 47 : 250);
}

startBtn.addEventListener('click', () => {
  if (runFrom) {
    base += Date.now() - runFrom;
    runFrom = 0;
  } else runFrom = Date.now();
  tick();
});

lapBtn.addEventListener('click', () => {
  if (runFrom) {
    laps.push(elapsed() - laps.reduce((a, b) => a + b, 0));
    laps = laps.slice(-200);
  } else {
    base = 0;
    laps = [];
  }
  renderLaps();
  tick();
});

function settings(props) {
  hundredths = props.hundredths !== false;
}

settings(dash.props);
dash.onProps((props) => {
  settings(props);
  tick();
});
renderLaps();
tick();
