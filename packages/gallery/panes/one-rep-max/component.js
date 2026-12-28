// An estimated one-rep max from the weight and reps of one set: the Epley formula, with the
// Brzycki formula alongside. The last numbers typed are kept in dash.storage.
const $ = (id) => document.getElementById(id);
const weightIn = /** @type {HTMLInputElement} */ ($('weight'));
const repsIn = /** @type {HTMLInputElement} */ ($('reps'));

const epley = (w, r) => (r === 1 ? w : w * (1 + r / 30));
const brzycki = (w, r) => (w * 36) / (37 - r);
const clamp = (v, min, max) => Math.min(Math.max(v, min), max);

let unit = dash.props.unit === 'lb' ? 'lb' : 'kg';
let timer;

const fmt = (v) => `${Math.round(v * 10) / 10} ${unit}`;

function read() {
  const w = Number(weightIn.value);
  const r = Number(repsIn.value);
  if (weightIn.value === '' || !Number.isFinite(w) || w <= 0 || w > 2000) return null;
  if (repsIn.value === '' || !Number.isInteger(r) || r < 1 || r > 12) return null;
  return { w, r };
}

function render() {
  $('unitLabel').textContent = unit;
  const set = read();
  if (set === null) {
    $('max').textContent = '--';
    $('other').textContent = 'Type a weight and 1 to 12 reps.';
    return;
  }
  $('max').textContent = fmt(epley(set.w, set.r));
  $('other').textContent =
    set.r === 1 ? 'One rep: that is the lift itself.' : `Brzycki: ${fmt(brzycki(set.w, set.r))}`;
}

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const set = read();
    if (set) dash.storage.set('last', set).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 800);
}

function start(props) {
  const w = Number(props.weight);
  const r = Number(props.reps);
  weightIn.value = String(Number.isFinite(w) && w > 0 ? clamp(w, 1, 2000) : 100);
  repsIn.value = String(Number.isFinite(r) ? clamp(Math.round(r), 1, 12) : 5);
}

start(dash.props);
try {
  const last = /** @type {any} */ (await dash.storage.get('last'));
  if (last && Number.isFinite(last.w) && Number.isFinite(last.r)) {
    weightIn.value = String(clamp(last.w, 1, 2000));
    repsIn.value = String(clamp(Math.round(last.r), 1, 12));
  }
} catch (err) {
  dash.log('could not read the last set:', err.code ?? err);
}

for (const input of [weightIn, repsIn])
  input.addEventListener('input', () => {
    render();
    save();
  });

dash.onProps((props) => {
  unit = props.unit === 'lb' ? 'lb' : 'kg';
  render();
});
render();
