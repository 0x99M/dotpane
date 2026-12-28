// Glasses of water drunk today against a goal from the props. The count per day is kept in
// dash.storage (the last 30 days), and a new day starts at zero after midnight.
const KEEP_DAYS = 30;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

const num = (v, fallback, min, max) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(Math.max(Math.round(n), min), max) : fallback;
};
let goal = num(dash.props.goal, 8, 1, 30);
let glassMl = num(dash.props.glassMl, 250, 50, 2000);

function clean(value) {
  const out = {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [day, n] of Object.entries(value))
    if (DATE.test(day) && Number.isInteger(n) && n > 0) out[day] = Math.min(n, 99);
  return out;
}

let days = {};
try {
  days = clean(await dash.storage.get('days'));
} catch (err) {
  dash.log('could not read the count:', err.code ?? err);
}
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const oldest = dayKey(addDays(new Date(), -KEEP_DAYS));
    days = Object.fromEntries(Object.entries(days).filter(([d, n]) => d >= oldest && n > 0));
    dash.storage.set('days', days).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const litres = (ml) => `${(ml / 1000).toLocaleString('en-GB', { maximumFractionDigits: 2 })} L`;

function render() {
  const n = days[dayKey(new Date())] ?? 0;
  document.getElementById('done').textContent = String(n);
  document.getElementById('goal').textContent = `of ${goal} glass${goal === 1 ? '' : 'es'}`;
  document.getElementById('litres').textContent =
    `${litres(n * glassMl)} / ${litres(goal * glassMl)}`;
  document.querySelector('.count').classList.toggle('met', n >= goal);
  const row = document.getElementById('glasses');
  row.setAttribute('aria-label', `${n} of ${goal} glasses`);
  const shown = Math.max(goal, n);
  row.replaceChildren(
    ...Array.from({ length: shown }, (_, i) => {
      const g = document.createElement('span');
      g.className = i < n ? (i < goal ? 'glass full' : 'glass full extra') : 'glass';
      return g;
    }),
  );
  /** @type {HTMLButtonElement} */ (document.getElementById('minus')).disabled = n === 0;
}

function change(by) {
  const key = dayKey(new Date());
  days[key] = Math.min(Math.max((days[key] ?? 0) + by, 0), 99);
  save();
  render();
}

document.getElementById('plus').addEventListener('click', () => change(1));
document.getElementById('minus').addEventListener('click', () => change(-1));

function atMidnight() {
  const now = new Date();
  setTimeout(
    () => {
      render();
      atMidnight();
    },
    addDays(now, 1).getTime() - now.getTime() + 1000,
  );
}

dash.onProps((props) => {
  goal = num(props.goal, 8, 1, 30);
  glassMl = num(props.glassMl, 250, 50, 2000);
  render();
});
render();
atMidnight();
