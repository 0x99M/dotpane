// Shows a text one word at a time at a set speed (rapid serial visual presentation), with the
// letter to fix your eye on picked out. Runs in the browser only; the text and your place are
// kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const SAMPLE =
  'It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife. However little known the feelings or views of such a man may be on his first entering a neighbourhood, this truth is so well fixed in the minds of the surrounding families, that he is considered the rightful property of some one or other of their daughters. (Jane Austen, Pride and Prejudice, 1813.)';

let text = SAMPLE;
let words = [];
let at = 0;
let wpm = 300;
let timer = 0;
let playing = false;

const saved = /** @type {any} */ (await dash.storage.get('reader').catch(() => undefined));
if (typeof saved?.text === 'string' && saved.text.trim() !== '') {
  text = saved.text.slice(0, 20000);
  at = Number.isInteger(saved.at) ? saved.at : 0;
}
const savedWpm = Number.isInteger(saved?.wpm) ? saved.wpm : 0;

let saveTimer = 0;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage
      .set('reader', { text, at, wpm })
      .catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1500);
}

function load(t) {
  text = t;
  words = t.split(/\s+/u).filter(Boolean);
  at = Math.min(Math.max(0, at), Math.max(0, words.length - 1));
  show();
}

/** The letter a little left of the middle, where the eye recognises a word fastest. */
function pivot(word) {
  const n = word.replace(/[^\p{L}\p{N}]/gu, '').length;
  return n <= 1 ? 0 : n <= 5 ? 1 : n <= 9 ? 2 : n <= 13 ? 3 : 4;
}

function show() {
  const w = words[at] ?? '';
  const lead = w.search(/[\p{L}\p{N}]/u);
  const p = Math.max(0, lead) + pivot(w);
  $('pre').textContent = w.slice(0, p);
  $('pivot').textContent = w.charAt(p);
  $('post').textContent = w.slice(p + 1);
  $('bar').style.width = `${words.length ? ((at + 1) / words.length) * 100 : 0}%`;
  $('speed').textContent = `${wpm} wpm`;
  const left = Math.ceil((words.length - at) / wpm);
  $('play').textContent = playing ? 'Pause' : at >= words.length - 1 ? 'Again' : 'Play';
  $('play').title = `${words.length - at} words left, about ${left} min`;
}

/** Longer words and the ends of sentences get a little more time. */
function delay(word) {
  let ms = 60000 / wpm;
  if (word.length > 8) ms *= 1.3;
  if (/[.!?]["')\]]*$/u.test(word)) ms *= 2.2;
  else if (/[,;:]$/u.test(word)) ms *= 1.5;
  return ms;
}

function step() {
  if (!playing) return;
  if (at >= words.length - 1) {
    playing = false;
    show();
    return save();
  }
  at += 1;
  show();
  save();
  timer = setTimeout(step, delay(words[at]));
}

function play() {
  if (playing) {
    playing = false;
    clearTimeout(timer);
    return show();
  }
  if (at >= words.length - 1) at = 0;
  playing = true;
  show();
  timer = setTimeout(step, delay(words[at]));
}

/** Back to the start of this sentence, or the one before if already there. */
function back() {
  let i = Math.max(0, at - 1);
  while (i > 0 && !/[.!?]["')\]]*$/u.test(words[i - 1])) i -= 1;
  at = i;
  show();
  save();
}

function speed(delta) {
  wpm = Math.min(1000, Math.max(100, wpm + delta));
  show();
  save();
}

$('play').addEventListener('click', play);
$('back').addEventListener('click', back);
$('slower').addEventListener('click', () => speed(-25));
$('faster').addEventListener('click', () => speed(25));
$('edit').addEventListener('click', () => {
  playing = false;
  clearTimeout(timer);
  $('text').value = text;
  count();
  $('reader').hidden = true;
  $('editor').hidden = false;
});
function count() {
  const n = $('text').value.split(/\s+/u).filter(Boolean).length;
  $('words').textContent = `${n} words`;
}
$('text').addEventListener('input', count);
$('editor').addEventListener('submit', (e) => {
  e.preventDefault();
  const t = $('text').value.trim();
  at = 0;
  load(t || SAMPLE);
  save();
  $('editor').hidden = true;
  $('reader').hidden = false;
});

function apply(props) {
  const n = Math.round(Number(props.wpm));
  wpm = Number.isFinite(n) ? Math.min(1000, Math.max(100, n)) : 300;
  show();
}

load(text);
// The speed you last set in the pane wins over the settings, until the settings change.
apply(savedWpm ? { wpm: savedWpm } : dash.props);
dash.onProps(apply);
