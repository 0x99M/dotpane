// Daily standup notes kept in dash.storage: yesterday, today and blockers, one page per day.
// "Use last plan" fills Yesterday with the Today box of the most recent earlier standup.
const FIELDS = ['yesterday', 'today', 'blockers'];
const KEEP_DAYS = 30;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const boxes = Object.fromEntries(
  FIELDS.map((f) => [f, /** @type {HTMLTextAreaElement} */ (document.getElementById(f))]),
);
const carry = /** @type {HTMLButtonElement} */ (document.getElementById('carry'));
const status = document.getElementById('status');

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const blank = () => ({ yesterday: '', today: '', blockers: '' });

function clean(value) {
  const out = {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [k, v] of Object.entries(value)) {
    if (!DATE.test(k) || v === null || typeof v !== 'object') continue;
    const page = blank();
    for (const f of FIELDS) if (typeof v[f] === 'string') page[f] = v[f].slice(0, 1500);
    out[k] = page;
  }
  return out;
}

let notes = {};
try {
  notes = clean(await dash.storage.get('notes'));
} catch (err) {
  dash.log('could not read notes:', err.code ?? err);
}
let key = dayKey(new Date());
let timer;

const page = () => (notes[key] ??= blank());
const isEmpty = (p) => FIELDS.every((f) => p[f].trim() === '');

// The plan from the latest standup before today, if there is one.
function lastPlan() {
  const earlier = Object.keys(notes)
    .filter((k) => k < key && notes[k].today.trim() !== '')
    .sort();
  return earlier.length > 0 ? notes[earlier[earlier.length - 1]].today : '';
}

// Save a second after the last keystroke, which keeps well under 60 writes a minute.
function save() {
  clearTimeout(timer);
  status.textContent = 'Saving…';
  timer = setTimeout(() => {
    const oldest = dayKey(addDays(new Date(), -KEEP_DAYS));
    notes = Object.fromEntries(
      Object.entries(notes).filter(([k, p]) => k === key || (k >= oldest && !isEmpty(p))),
    );
    dash.storage
      .set('notes', notes)
      .then(() => drawStatus())
      .catch((err) => {
        status.textContent = 'Not saved';
        dash.log('not saved:', err.code ?? err);
      });
  }, 1000);
}

function drawStatus() {
  const blocked = page().blockers.trim() !== '';
  status.classList.toggle('blocked', blocked);
  status.textContent = blocked ? 'Blocked' : isEmpty(page()) ? '' : 'Saved';
  carry.hidden = page().yesterday.trim() !== '' || lastPlan() === '';
}

function draw() {
  key = dayKey(new Date());
  document.getElementById('day').textContent = `Standup · ${new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date())}`;
  for (const f of FIELDS) boxes[f].value = page()[f];
  drawStatus();
}

for (const f of FIELDS)
  boxes[f].addEventListener('input', () => {
    page()[f] = boxes[f].value.slice(0, 1500);
    save();
    carry.hidden = page().yesterday.trim() !== '' || lastPlan() === '';
  });

carry.addEventListener('click', () => {
  page().yesterday = lastPlan();
  boxes.yesterday.value = page().yesterday;
  save();
  drawStatus();
  boxes.yesterday.focus();
});

// Start a new page just after midnight for a pane left open.
function atMidnight() {
  const next = addDays(new Date(), 1);
  setTimeout(
    () => {
      draw();
      atMidnight();
    },
    next.getTime() - Date.now() + 1000,
  );
}

draw();
atMidnight();
