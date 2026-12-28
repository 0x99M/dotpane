// A slideshow with captions and dates, a different album for each time of day, shuffle and a
// slow Ken Burns zoom. No network of its own: the browser loads the https images directly.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const layers = [$('a'), $('b')];
const ORIGINS = ['0% 0%', '100% 0%', '0% 100%', '100% 100%', '50% 50%', '50% 0%', '50% 100%'];
/** @type {[string, number, number][]} */
const PARTS = [
  ['night', 0, 5],
  ['morning', 5, 12],
  ['afternoon', 12, 17],
  ['evening', 17, 21],
  ['night', 21, 24],
];

let photos = []; // [{ url, caption, date }]
let order = [];
let pos = 0;
let front = 0;
let timer;
let paused = false;
let failures = 0;
let album = '';

// "https://… | caption | date" → { url, caption, date }; anything not https is left out.
function parse(list) {
  return (Array.isArray(list) ? list : [])
    .map((line) => {
      const [link = '', caption = '', date = ''] = String(line)
        .split('|')
        .map((s) => s.trim());
      try {
        const url = new URL(link);
        if (url.protocol !== 'https:') return null;
        return { url: url.href, caption: caption.slice(0, 120), date: date.slice(0, 40) };
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

function partOfDay() {
  const h = new Date().getHours();
  return PARTS.find(([, from, to]) => h >= from && h < to)?.[0] ?? 'night';
}

function pick() {
  const part = partOfDay();
  const own = parse(dash.props[part]);
  return own.length ? { name: part, list: own } : { name: '', list: parse(dash.props.photos) };
}

function shuffled(n) {
  const a = Array.from({ length: n }, (_, i) => i);
  if (dash.props.shuffle === true)
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
  return a;
}

const seconds = () => {
  const n = Number(dash.props.interval);
  return Math.min(3600, Math.max(3, Number.isFinite(n) ? n : 12));
};

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function dateText(value) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const d = new Date(`${value}T12:00:00`);
    if (!Number.isNaN(d.getTime()))
      return d.toLocaleDateString('en', { day: 'numeric', month: 'long', year: 'numeric' });
  }
  return value;
}

function label(photo) {
  const show = dash.props.captions !== false && (photo.caption || photo.date);
  $('caption').hidden = !show;
  $('title').textContent = photo.caption;
  $('date').textContent = dateText(photo.date);
  $('count').textContent = `${pos + 1} / ${order.length}`;
}

function kenBurns(layer) {
  layer.classList.remove('kb');
  if (dash.props.kenBurns === false) return;
  layer.style.setProperty('--kb-origin', ORIGINS[Math.floor(Math.random() * ORIGINS.length)]);
  layer.style.setProperty('--kb-time', `${seconds() + 1.5}s`);
  void layer.offsetWidth; // restart the animation
  layer.classList.add('kb');
}

function schedule() {
  clearTimeout(timer);
  if (!paused && order.length > 1) timer = setTimeout(() => void go(1), seconds() * 1000);
}

async function go(step) {
  if (order.length === 0) return;
  pos += step;
  if (pos >= order.length) {
    order = shuffled(photos.length); // a new mix each round
    pos = 0;
  } else if (pos < 0) pos = order.length - 1;
  const photo = photos[order[pos]];
  const back = layers[1 - front];
  back.src = photo.url;
  back.alt = photo.caption;
  try {
    if (typeof back.decode === 'function') await back.decode();
    failures = 0;
    kenBurns(back);
    back.classList.add('on');
    layers[front].classList.remove('on');
    front = 1 - front;
    label(photo);
    say('');
  } catch {
    failures += 1;
    if (failures >= photos.length)
      return say('None of the pictures could be loaded. Check the links in settings.');
    return go(step || 1);
  }
  schedule();
}

function start() {
  const chosen = pick();
  album = chosen.name;
  photos = chosen.list;
  document
    .querySelector('.pane')
    .classList.toggle('contain', dash.props.fit === 'show whole picture');
  $('album').textContent = album ? `${album[0].toUpperCase()}${album.slice(1)} album` : '';
  clearTimeout(timer);
  failures = 0;
  if (photos.length === 0) {
    layers.forEach((l) => l.removeAttribute('src'));
    $('caption').hidden = true;
    $('count').textContent = '';
    return say('Add https links to pictures in settings.');
  }
  say('');
  order = shuffled(photos.length);
  pos = 0;
  const first = photos[order[0]];
  layers[front].src = first.url;
  layers[front].alt = first.caption;
  layers[1 - front].classList.remove('on');
  layers[front].classList.add('on');
  kenBurns(layers[front]);
  label(first);
  schedule();
}

$('prev').addEventListener('click', () => void go(-1));
$('next').addEventListener('click', () => void go(1));
$('pause').addEventListener('click', () => {
  paused = !paused;
  $('pause').setAttribute('aria-pressed', String(paused));
  $('pause').setAttribute('aria-label', paused ? 'Play' : 'Pause');
  $('pause').textContent = paused ? '▶' : '❚❚';
  schedule();
});

// Once a minute: switch album when the time of day moves into another part.
setInterval(() => {
  const next = pick().name;
  if (next !== album) start();
}, 60_000);

start();
dash.onProps(start);
