// A multiplication drill from the tables in the settings. Runs in the browser only; the score
// and best streak are kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
let pairs = [];
let q = null;
let locked = false;
let stats = { right: 0, total: 0, streak: 0, best: 0 };

const saved = /** @type {any} */ (await dash.storage.get('stats').catch(() => undefined));
if (saved && ['right', 'total', 'streak', 'best'].every((k) => Number.isInteger(saved[k])))
  stats = { right: saved.right, total: saved.total, streak: saved.streak, best: saved.best };

function build(props) {
  const choice = String(props.table ?? 'All up to 10');
  const only = /^\d+$/u.test(choice) ? Number(choice) : 0;
  // One table runs from × 1 to × 12; "All" mixes every table from 2 up to the limit.
  const top = only || choice.endsWith('12') ? 12 : 10;
  const tables = only ? [only] : Array.from({ length: top - 1 }, (_, i) => i + 2);
  pairs = tables.flatMap((a) => Array.from({ length: top }, (_, i) => [a, i + 1]));
  next();
}

function next() {
  locked = false;
  let pick = pairs[Math.floor(Math.random() * pairs.length)];
  if (q && pairs.length > 1)
    while (pick[0] === q[0] && pick[1] === q[1])
      pick = pairs[Math.floor(Math.random() * pairs.length)];
  // Either order: 7 × 3 and 3 × 7.
  q = Math.random() < 0.5 ? pick : [pick[1], pick[0]];
  $('question').textContent = `${q[0]} × ${q[1]}`;
  $('answer').value = '';
  $('status').textContent = 'Type the answer and press Enter.';
  $('status').className = 'status';
  show();
}

function show() {
  $('score').textContent = `${stats.right} / ${stats.total}`;
  $('streak').textContent = `Streak ${stats.streak} · best ${stats.best}`;
}

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const raw = $('answer').value.trim();
  if (locked || !/^\d+$/u.test(raw)) return;
  locked = true;
  const want = q[0] * q[1];
  const ok = Number(raw) === want;
  stats.total += 1;
  if (ok) {
    stats.right += 1;
    stats.streak += 1;
    stats.best = Math.max(stats.best, stats.streak);
  } else stats.streak = 0;
  $('status').textContent = ok ? 'Right!' : `${q[0]} × ${q[1]} = ${want}`;
  $('status').className = ok ? 'status good' : 'status bad';
  show();
  dash.storage.set('stats', stats).catch((err) => dash.log('not saved:', err.code ?? err));
  setTimeout(next, ok ? 500 : 1600);
});

build(dash.props);
dash.onProps(build);
