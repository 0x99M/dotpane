// A fasting window timer: Start saves the start time in dash.storage, a progress ring fills
// towards the window length, and End stops it. Ticks every second with a local timer.
const $ = (id) => document.getElementById(id);
const arc = $('arc');
const toggle = /** @type {HTMLButtonElement} */ ($('toggle'));
const CIRCUMFERENCE = 2 * Math.PI * 52;
const fmtTime = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

let hours = hoursFrom(dash.props);
/** @type {number | null} */
let start = null;
/** @type {{ start: number, end: number } | null} */
let last = null;
let timer;

function hoursFrom(props) {
  const n = Number(props.hours);
  return Number.isFinite(n) && n >= 1 && n <= 72 ? n : 16;
}

// Times are kept as ISO strings; anything else, or a time in the future, is ignored.
function timeOf(v) {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) && t <= Date.now() + 60000 ? t : null;
}
const iso = (t) => new Date(t).toISOString();

function clock(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function short(ms) {
  const mins = Math.max(0, Math.round(ms / 60000));
  return `${Math.floor(mins / 60)} h ${String(mins % 60).padStart(2, '0')} min`;
}

function setRing(share) {
  arc.setAttribute('stroke-dasharray', String(CIRCUMFERENCE));
  arc.setAttribute('stroke-dashoffset', String(CIRCUMFERENCE * (1 - share)));
  arc.classList.toggle('done', share >= 1);
}

function draw() {
  const goal = hours * 3600000;
  $('goal').textContent = `${hours} h window`;
  if (start === null) {
    const lasted = last ? last.end - last.start : 0;
    $('elapsed').textContent = last ? short(lasted) : '0:00:00';
    $('state').textContent = last ? 'Last fast' : 'Not fasting';
    $('leftLabel').textContent = 'Window';
    $('left').textContent = `${hours} h`;
    $('ends').textContent = '–';
    setRing(last ? Math.min(lasted / goal, 1) : 0);
    toggle.textContent = 'Start fast';
    toggle.classList.remove('stop');
    $('ring').setAttribute(
      'aria-label',
      last ? `Last fast lasted ${short(lasted)}` : 'Not fasting at the moment',
    );
    return;
  }
  const elapsed = Math.max(0, Date.now() - start);
  const share = Math.min(elapsed / goal, 1);
  $('elapsed').textContent = clock(elapsed);
  $('state').textContent = share >= 1 ? 'Window reached' : `${Math.floor(share * 100)}% done`;
  $('leftLabel').textContent = share >= 1 ? 'Over by' : 'Left';
  $('left').textContent = short(Math.abs(goal - elapsed));
  $('ends').textContent = fmtTime.format(new Date(start + goal));
  setRing(share);
  toggle.textContent = 'End fast';
  toggle.classList.add('stop');
  $('ring').setAttribute(
    'aria-label',
    `Fasting for ${short(elapsed)} of a ${hours} hour window, ${Math.floor(share * 100)}% done`,
  );
}

// Redraw at the start of each second, so the clock does not drift.
function tick() {
  draw();
  clearTimeout(timer);
  timer = setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
}

function save() {
  Promise.all([
    dash.storage.set('start', start === null ? null : iso(start)),
    dash.storage.set('last', last ? { start: iso(last.start), end: iso(last.end) } : null),
  ]).catch((err) => dash.log('not saved:', err?.code ?? err));
}

toggle.addEventListener('click', () => {
  if (start === null) start = Date.now();
  else {
    last = { start, end: Date.now() };
    start = null;
  }
  save();
  tick();
});

try {
  start = timeOf(await dash.storage.get('start'));
  const savedLast = /** @type {any} */ (await dash.storage.get('last'));
  const a = timeOf(savedLast?.start);
  const b = timeOf(savedLast?.end);
  last = a !== null && b !== null && b >= a ? { start: a, end: b } : null;
} catch (err) {
  dash.log('could not read storage:', err?.code ?? err);
}

dash.onProps((props) => {
  hours = hoursFrom(props);
  draw();
});
tick();
