// The live cost of a meeting: people × hourly rate, counted up second by second in the browser.
// The running meeting is kept in dash.storage, so a reload carries on where it was.
const costEl = document.getElementById('cost');
const elapsedEl = document.getElementById('elapsed');
const stateEl = document.getElementById('state');
const paceEl = document.getElementById('pace');
const live = /** @type {HTMLElement} */ (document.querySelector('.live'));
const go = /** @type {HTMLButtonElement} */ (document.getElementById('go'));
const peopleInput = /** @type {HTMLInputElement} */ (document.getElementById('people'));
const rateInput = /** @type {HTMLInputElement} */ (document.getElementById('rate'));

const num = (v, lo, hi, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(Math.max(n, lo), hi) : fallback;
};
const propRate = (props) => num(props.rate, 0, 10000, 75);

let currency = typeof dash.props.currency === 'string' ? dash.props.currency : 'USD';
let money = formatter(currency);

function formatter(code) {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency: code });
  } catch {
    return new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });
  }
}

// people, rate, cost and time banked before the running stretch, and when it started (or 0).
let state = { people: 6, rate: propRate(dash.props), cost: 0, ms: 0, since: 0 };
try {
  const saved = /** @type {any} */ (await dash.storage.get('meeting'));
  if (saved && typeof saved === 'object')
    state = {
      people: num(saved.people, 1, 500, 6),
      rate: num(saved.rate, 0, 10000, state.rate),
      cost: num(saved.cost, 0, 1e12, 0),
      ms: num(saved.ms, 0, 1e12, 0),
      since: num(saved.since, 0, Date.now(), 0),
    };
} catch (err) {
  dash.log('could not read the meeting:', err.code ?? err);
}
let lastPropRate = propRate(dash.props);
let timer;
let tickTimer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('meeting', state).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const perMs = () => (state.people * state.rate) / 3_600_000;
const running = () => state.since > 0;

// Fold the running stretch into the banked totals, e.g. before the head count changes.
function bank() {
  if (!running()) return;
  const now = Date.now();
  const span = Math.max(0, now - state.since);
  state.cost += span * perMs();
  state.ms += span;
  state.since = now;
}

function totals() {
  const span = running() ? Math.max(0, Date.now() - state.since) : 0;
  return { cost: state.cost + span * perMs(), ms: state.ms + span };
}

function clock(ms) {
  const s = Math.floor(ms / 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${String(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

function draw() {
  const t = totals();
  costEl.textContent = money.format(t.cost);
  elapsedEl.textContent = clock(t.ms);
  const on = running();
  live.classList.toggle('on', on);
  go.classList.toggle('on', on);
  go.textContent = on ? 'Pause' : t.ms > 0 ? 'Carry on' : 'Start';
  stateEl.textContent = on ? 'Running' : t.ms > 0 ? 'Paused' : 'Not started';
  stateEl.classList.toggle('on', on);
  paceEl.textContent = `${money.format(state.people * state.rate)} an hour · ${money.format(
    (state.people * state.rate) / 60,
  )} a minute`;
}

function loop() {
  clearTimeout(tickTimer);
  draw();
  if (running()) tickTimer = setTimeout(loop, 250);
}

go.addEventListener('click', () => {
  if (running()) {
    bank();
    state.since = 0;
  } else state.since = Date.now();
  save();
  loop();
});

document.getElementById('reset').addEventListener('click', () => {
  state = { ...state, cost: 0, ms: 0, since: 0 };
  save();
  loop();
});

function readFields() {
  bank();
  state.people = Math.round(num(peopleInput.value, 1, 500, state.people));
  state.rate = num(rateInput.value, 0, 10000, state.rate);
  save();
  draw();
}
peopleInput.addEventListener('input', readFields);
rateInput.addEventListener('input', readFields);
peopleInput.addEventListener('change', () => (peopleInput.value = String(state.people)));
rateInput.addEventListener('change', () => (rateInput.value = String(state.rate)));

dash.onProps((props) => {
  currency = typeof props.currency === 'string' ? props.currency : 'USD';
  money = formatter(currency);
  // A new rate in the settings replaces the one typed here; other setting changes keep it.
  const rate = propRate(props);
  if (rate !== lastPropRate) {
    lastPropRate = rate;
    bank();
    state.rate = rate;
    rateInput.value = String(rate);
    save();
  }
  draw();
});

peopleInput.value = String(state.people);
rateInput.value = String(state.rate);
loop();
