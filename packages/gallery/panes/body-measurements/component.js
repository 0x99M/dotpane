// A daily weight (and optional waist) log in dash.storage: the latest weight, the change since a
// week and a month ago, and a 30-day sparkline. Kept in kg and cm, shown in the chosen units.
const SVG = 'http://www.w3.org/2000/svg';
const KEEP_DAYS = 400;
const LB = 2.20462;
const IN = 1 / 2.54;
const $ = (id) => document.getElementById(id);
const wIn = /** @type {HTMLInputElement} */ ($('wIn'));
const zIn = /** @type {HTMLInputElement} */ ($('zIn'));
const fmtDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });

/** @typedef {{ date: string, weight: number, waist: number | null }} Entry */

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const parseDay = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};

let imperial = dash.props.units === 'lb and in';
/** @type {Entry[]} */
let entries = [];

const massUnit = () => (imperial ? 'lb' : 'kg');
const lenUnit = () => (imperial ? 'in' : 'cm');
const showMass = (kg) => (imperial ? kg * LB : kg);
const showLen = (cm) => (imperial ? cm * IN : cm);
const one = (n) => (Math.round(n * 10) / 10).toFixed(1);
const positive = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

// A stored date is YYYY-MM-DD or a full ISO time (taken as that local day).
function dateOf(v) {
  if (typeof v !== 'string') return null;
  if (/^\d{4}-\d{2}-\d{2}$/u.test(v)) return v;
  const t = Date.parse(v);
  return Number.isFinite(t) ? dayKey(new Date(t)) : null;
}

function clean(raw) {
  const byDay = new Map();
  for (const e of Array.isArray(raw) ? raw : []) {
    const date = dateOf(e?.date);
    const weight = positive(e?.weight);
    if (date && weight !== null) byDay.set(date, { date, weight, waist: positive(e?.waist) });
  }
  return [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function save() {
  const oldest = dayKey(addDays(new Date(), -KEEP_DAYS));
  entries = entries.filter((e) => e.date >= oldest);
  dash.storage.set('entries', entries).catch((err) => dash.log('not saved:', err?.code ?? err));
}

// The change from the last entry on or before `days` ago to the latest entry.
function change(latest, days) {
  const cut = dayKey(addDays(new Date(), -days));
  const then = entries.filter((e) => e.date <= cut).at(-1);
  if (!latest || !then) return '–';
  const diff = showMass(latest.weight) - showMass(then.weight);
  const sign = diff > 0.05 ? '+' : diff < -0.05 ? '−' : '±';
  return `${sign}${one(Math.abs(diff))} ${massUnit()}`;
}

function spark() {
  const svg = $('spark');
  const from = dayKey(addDays(new Date(), -30));
  const recent = entries.filter((e) => e.date >= from);
  if (recent.length < 2) {
    svg.replaceChildren();
    svg.setAttribute('aria-label', 'Not enough entries in the last 30 days for a chart');
    return;
  }
  const values = recent.map((e) => e.weight);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const start = parseDay(from).getTime();
  const x = (e) => ((parseDay(e.date).getTime() - start) / (30 * 86400000)) * 200;
  const y = (v) => 36 - ((v - lo) / span) * 32;
  const points = recent.map((e) => `${x(e).toFixed(1)},${y(e.weight).toFixed(1)}`);
  const area = document.createElementNS(SVG, 'path');
  area.setAttribute(
    'd',
    `M${x(recent[0]).toFixed(1)},40 L${points.join(' L')} L${x(recent.at(-1)).toFixed(1)},40 Z`,
  );
  area.setAttribute('class', 'area');
  const line = document.createElementNS(SVG, 'polyline');
  line.setAttribute('points', points.join(' '));
  line.setAttribute('class', 'line');
  svg.replaceChildren(area, line);
  svg.setAttribute(
    'aria-label',
    `Weight over 30 days, from ${one(showMass(lo))} to ${one(showMass(hi))} ${massUnit()}`,
  );
}

function render() {
  $('wLabel').textContent = `Weight (${massUnit()})`;
  $('zLabel').textContent = `Waist (${lenUnit()})`;
  const latest = entries.at(-1);
  if (latest) {
    $('weight').textContent = `${one(showMass(latest.weight))} ${massUnit()}`;
    const waist = entries.filter((e) => e.waist !== null).at(-1);
    $('waist').textContent = waist ? `Waist ${one(showLen(waist.waist))} ${lenUnit()}` : '';
    const today = dayKey(new Date());
    $('when').textContent =
      latest.date === today ? 'Today' : `Last on ${fmtDay.format(parseDay(latest.date))}`;
  } else {
    $('weight').textContent = '–';
    $('waist').textContent = 'No entries yet';
    $('when').textContent = '';
  }
  $('week').textContent = change(latest, 7);
  $('month').textContent = change(latest, 30);
  spark();
}

// The frame sandbox never fires a form submit, so Enter in a field runs the action instead.
function onEnter(box, action) {
  box.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      action();
    }
  });
}

function logToday() {
  const w = positive(Number(wIn.value));
  if (w === null) return;
  const z = zIn.value.trim() === '' ? null : positive(Number(zIn.value));
  const date = dayKey(new Date());
  const entry = {
    date,
    weight: imperial ? w / LB : w,
    waist: z === null ? null : imperial ? z / IN : z,
  };
  entries = [...entries.filter((e) => e.date !== date), entry];
  wIn.value = '';
  zIn.value = '';
  save();
  render();
}

$('saveBtn').addEventListener('click', logToday);
onEnter($('form'), logToday);

try {
  entries = clean(await dash.storage.get('entries'));
} catch (err) {
  dash.log('could not read entries:', err?.code ?? err);
}

dash.onProps((props) => {
  imperial = props.units === 'lb and in';
  render();
});
render();
