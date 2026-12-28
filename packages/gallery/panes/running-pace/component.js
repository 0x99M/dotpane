// Pace calculator: give two of distance, time and pace and it works out the third, in
// kilometres or miles, with the speed. The last entries are kept in dash.storage.
const MILE = 1.609344;
const RACES = [
  ['5K', 5],
  ['10K', 10],
  ['Half', 21.0975],
  ['Marathon', 42.195],
];
const $ = (id) => document.getElementById(id);
const field = (id) => /** @type {HTMLInputElement} */ ($(id));
const fields = { dist: field('dist'), time: field('time'), pace: field('pace') };
const pad = (n) => String(n).padStart(2, '0');

let unit = dash.props.unit === 'mi' ? 'mi' : 'km';
let find = 'pace';
let saveTimer;

// "1:02:30", "25:00" or "25" (minutes) as seconds; null when it is not a time.
function parseClock(text) {
  const s = String(text).trim().replace(',', '.');
  if (!/^\d+(?:\.\d+)?$|^\d+(?::\d{1,2}(?:\.\d+)?){1,2}$/u.test(s)) return null;
  const parts = s.split(':').map(Number);
  const secs = parts.length === 1 ? parts[0] * 60 : parts.reduce((a, p) => a * 60 + p, 0);
  return Number.isFinite(secs) && secs > 0 ? secs : null;
}

function parseDist(text) {
  const s = String(text).trim().replace(',', '.');
  const n = Number(s);
  return s !== '' && Number.isFinite(n) && n > 0 && n < 100000 ? n : null;
}

function clock(secs) {
  const t = Math.round(secs);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  return h > 0 ? `${h}:${pad(m)}:${pad(t % 60)}` : `${m}:${pad(t % 60)}`;
}

const short = (n) => String(Number(n.toFixed(2)));

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const value = {
      unit,
      find,
      dist: fields.dist.value.slice(0, 20),
      time: fields.time.value.slice(0, 20),
      pace: fields.pace.value.slice(0, 20),
    };
    dash.storage.set('last', value).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 800);
}

function compute() {
  let d = find === 'dist' ? null : parseDist(fields.dist.value);
  let t = find === 'time' ? null : parseClock(fields.time.value);
  let p = find === 'pace' ? null : parseClock(fields.pace.value);
  if (find === 'pace' && d && t) p = t / d;
  if (find === 'time' && d && p) t = p * d;
  if (find === 'dist' && t && p) d = t / p;
  const ready = Boolean(d && t && p);
  if (find === 'dist') fields.dist.value = ready ? short(d) : '';
  if (find === 'time') fields.time.value = ready ? clock(t) : '';
  if (find === 'pace') fields.pace.value = ready ? clock(p) : '';
  const big = $('big');
  const sub = $('sub');
  if (!ready) {
    big.textContent = '--';
    sub.textContent = 'Fill in the other two fields.';
    return;
  }
  if (find === 'dist') big.textContent = `${short(d)} ${unit}`;
  else if (find === 'time') big.textContent = clock(t);
  else big.textContent = `${clock(p)} /${unit}`;
  const speed = d / (t / 3600);
  const other = unit === 'km' ? `${clock(p * MILE)} /mi` : `${clock(p / MILE)} /km`;
  sub.textContent = `${speed.toFixed(1)} ${unit === 'km' ? 'km/h' : 'mph'} · ${other}`;
}

function render() {
  $('unitName').textContent = unit === 'km' ? 'Kilometres' : 'Miles';
  $('distLabel').textContent = `Distance (${unit})`;
  $('paceLabel').textContent = `Pace (/${unit})`;
  for (const b of document.querySelectorAll('[data-find]'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-find') === find));
  for (const [key, el] of Object.entries(fields)) el.readOnly = key === find;
  $('races').replaceChildren(
    ...RACES.map(([name, km]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = String(name);
      b.addEventListener('click', () => {
        if (find === 'dist') find = 'pace';
        fields.dist.value = short(unit === 'km' ? Number(km) : Number(km) / MILE);
        render();
        save();
      });
      return b;
    }),
  );
  compute();
}

// A new unit converts what is already typed, so the run stays the same.
function setUnit(next) {
  if (next === unit) return;
  const factor = next === 'mi' ? 1 / MILE : MILE;
  const d = parseDist(fields.dist.value);
  const p = parseClock(fields.pace.value);
  if (d) fields.dist.value = short(d * factor);
  if (p) fields.pace.value = clock(p / factor);
  unit = next;
  render();
  save();
}

for (const b of document.querySelectorAll('[data-find]'))
  b.addEventListener('click', () => {
    find = b.getAttribute('data-find') ?? 'pace';
    render();
    save();
  });
for (const el of Object.values(fields))
  el.addEventListener('input', () => {
    compute();
    save();
  });

try {
  const last = /** @type {any} */ (await dash.storage.get('last'));
  if (last && typeof last === 'object') {
    for (const key of ['dist', 'time', 'pace'])
      if (typeof last[key] === 'string') fields[key].value = last[key].slice(0, 20);
    if (['dist', 'time', 'pace'].includes(last.find)) find = last.find;
    if (last.unit === 'km' || last.unit === 'mi') unit = last.unit;
  } else {
    fields.dist.value = unit === 'km' ? '10' : '6.2';
    fields.time.value = '50:00';
  }
} catch (err) {
  dash.log('could not read the last entries:', err.code ?? err);
}
render();
setUnit(dash.props.unit === 'mi' ? 'mi' : 'km');
dash.onProps((props) => setUnit(props.unit === 'mi' ? 'mi' : 'km'));
