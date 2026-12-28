// Shows pictures from https links one after another, fading each new one in once it has loaded.
// It needs no network of its own: the browser loads the images (img-src https is allowed).
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const layers = [$('a'), $('b')];

let photos = [];
let index = 0;
let front = 0; // which layer is showing
let timer;
let paused = false;
let failures = 0;

function links(props) {
  const list = Array.isArray(props.photos) ? props.photos : [];
  return list
    .map((value) => {
      try {
        const url = new URL(String(value).trim());
        return url.protocol === 'https:' ? url.href : '';
      } catch {
        return '';
      }
    })
    .filter(Boolean);
}

function seconds() {
  const n = Number(dash.props.interval);
  return Math.min(3600, Math.max(3, Number.isFinite(n) ? n : 12));
}

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function schedule() {
  clearTimeout(timer);
  if (!paused && photos.length > 1) timer = setTimeout(() => go(1), seconds() * 1000);
}

// Load the picture behind the one on show, and fade it in when it is ready.
async function go(step) {
  if (photos.length === 0) return;
  index = (index + step + photos.length) % photos.length;
  const back = layers[1 - front];
  back.src = photos[index];
  $('count').textContent = `${index + 1} / ${photos.length}`;
  try {
    if (typeof back.decode === 'function') await back.decode();
    failures = 0;
    back.classList.add('on');
    layers[front].classList.remove('on');
    front = 1 - front;
    say('');
  } catch {
    failures += 1;
    if (failures >= photos.length) {
      say('None of the pictures could be loaded. Check the links in settings.');
      return;
    }
    return go(step || 1);
  }
  schedule();
}

function start(props) {
  photos = links(props);
  document.querySelector('.pane').classList.toggle('contain', props.fit === 'show whole picture');
  failures = 0;
  index = 0;
  clearTimeout(timer);
  if (photos.length === 0) {
    layers.forEach((l) => l.removeAttribute('src'));
    $('count').textContent = '';
    return say('Add https links to pictures in settings.');
  }
  say('');
  // The first picture goes straight onto the front layer.
  layers[front].src = photos[0];
  layers[1 - front].classList.remove('on');
  layers[front].classList.add('on');
  $('count').textContent = `1 / ${photos.length}`;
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

start(dash.props);
dash.onProps(start);
