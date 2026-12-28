// Today's mood on a five-face scale with a short note, and the last seven days in a row of
// small faces. Entries are kept in dash.storage for 30 days.
const SVG = 'http://www.w3.org/2000/svg';
const MOODS = ['Awful', 'Bad', 'Okay', 'Good', 'Great'];
const KEEP_DAYS = 30;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const note = /** @type {HTMLTextAreaElement} */ (document.getElementById('note'));
const status = document.getElementById('status');

// A face for mood 1–5: the mouth bends from a frown to a smile.
function face(mood) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 36 36');
  svg.setAttribute('aria-hidden', 'true');
  const bend = (mood - 3) * 4;
  /** @type {[string, Record<string, string | number>][]} */
  const parts = [
    ['circle', { cx: 18, cy: 18, r: 16, class: 'head' }],
    ['circle', { cx: 12.5, cy: 14, r: 2, class: 'eye' }],
    ['circle', { cx: 23.5, cy: 14, r: 2, class: 'eye' }],
    ['path', { d: `M11 ${24 - bend / 2} Q18 ${24 + bend} 25 ${24 - bend / 2}`, class: 'mouth' }],
  ];
  for (const [tag, attrs] of parts) {
    const el = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    svg.append(el);
  }
  return svg;
}

function clean(value) {
  const out = {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [d, e] of Object.entries(value)) {
    if (!DATE.test(d) || e === null || typeof e !== 'object') continue;
    const m = Number.isInteger(e.m) && e.m >= 1 && e.m <= 5 ? e.m : 0;
    const n = typeof e.n === 'string' ? e.n.slice(0, 200) : '';
    if (m > 0 || n !== '') out[d] = { m, n };
  }
  return out;
}

let entries = {};
try {
  entries = clean(await dash.storage.get('entries'));
} catch (err) {
  dash.log('could not read the log:', err.code ?? err);
}
let timer;

function save() {
  clearTimeout(timer);
  status.textContent = '· saving';
  timer = setTimeout(() => {
    const oldest = dayKey(addDays(new Date(), -KEEP_DAYS));
    entries = Object.fromEntries(
      Object.entries(entries).filter(([d, e]) => d >= oldest && (e.m > 0 || e.n !== '')),
    );
    dash.storage
      .set('entries', entries)
      .then(() => {
        status.textContent = '· saved';
      })
      .catch((err) => {
        status.textContent = '· not saved';
        dash.log('not saved:', err.code ?? err);
      });
  }, 1000);
}

function today() {
  const key = dayKey(new Date());
  entries[key] ??= { m: 0, n: '' };
  return entries[key];
}

function render(focusMood) {
  const now = new Date();
  const entry = entries[dayKey(now)] ?? { m: 0, n: '' };
  const fmt = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  document.getElementById('day').textContent = fmt.format(now);

  const faces = document.getElementById('faces');
  faces.replaceChildren(
    ...MOODS.map((name, i) => {
      const mood = i + 1;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `face m${mood}`;
      b.setAttribute('aria-pressed', String(entry.m === mood));
      b.setAttribute('aria-label', name);
      b.title = name;
      b.append(face(mood));
      b.addEventListener('click', () => {
        const e = today();
        e.m = e.m === mood ? 0 : mood;
        save();
        render(mood);
      });
      return b;
    }),
  );
  if (focusMood) /** @type {HTMLElement | undefined} */ (faces.children[focusMood - 1])?.focus();
  if (document.activeElement !== note) note.value = entry.n;

  const short = new Intl.DateTimeFormat('en-GB', { weekday: 'narrow' });
  const long = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  document.getElementById('week').replaceChildren(
    ...Array.from({ length: 7 }, (_, i) => {
      const d = addDays(now, i - 6);
      const e = entries[dayKey(d)];
      const cell = document.createElement('span');
      cell.className = 'cell';
      const pic = e?.m ? face(e.m) : document.createElement('span');
      if (e?.m) pic.setAttribute('class', `small m${e.m}`);
      else pic.setAttribute('class', 'blank');
      const letter = document.createElement('span');
      letter.textContent = short.format(d);
      cell.append(pic, letter);
      cell.title = `${long.format(d)}: ${e?.m ? MOODS[e.m - 1] : 'no entry'}${e?.n ? ` · ${e.n}` : ''}`;
      return cell;
    }),
  );
}

note.addEventListener('input', () => {
  today().n = note.value.slice(0, 200);
  save();
});

function atMidnight() {
  const now = new Date();
  setTimeout(
    () => {
      note.value = '';
      note.blur();
      render();
      atMidnight();
    },
    addDays(now, 1).getTime() - now.getTime() + 1000,
  );
}

render();
atMidnight();
