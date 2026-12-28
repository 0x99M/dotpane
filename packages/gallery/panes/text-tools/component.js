// Counts words, characters, sentences and paragraphs as you type, with a reading time. Words and
// characters are counted with Intl.Segmenter, so emoji and accents count once. Text stays in storage.
// Elements by id, typed loosely: each id is a known input, select, button or SVG node.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const MAX_SAVE = 60000; // characters; one storage value holds at most 64 KB
const seg = (granularity) =>
  typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('en', { granularity }) : null;
const graphemes = seg('grapheme');
const wordSeg = seg('word');
const sentenceSeg = seg('sentence');
const number = new Intl.NumberFormat('en');
let wpm = 238;

function count(text) {
  const words = wordSeg
    ? [...wordSeg.segment(text)].filter((s) => s.isWordLike).length
    : (text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).length;
  const chars = graphemes ? [...graphemes.segment(text)].length : [...text].length;
  const nospace = graphemes
    ? [...graphemes.segment(text.replace(/\s+/g, ''))].length
    : [...text.replace(/\s+/g, '')].length;
  const sentences = sentenceSeg
    ? [...sentenceSeg.segment(text)].filter((s) => /[\p{L}\p{N}]/u.test(s.segment)).length
    : text.split(/[.!?]+\s/).filter((s) => /[\p{L}\p{N}]/u.test(s)).length;
  const paragraphs = text.split(/\n\s*\n/).filter((p) => p.trim() !== '').length;
  return { words, chars, nospace, sentences, paragraphs };
}

function duration(minutes) {
  const s = Math.round(minutes * 60);
  if (s < 60) return `${s} sec`;
  const m = Math.round(minutes);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

function update() {
  const text = $('text').value;
  const c = count(text);
  $('words').textContent = number.format(c.words);
  $('chars').textContent = number.format(c.chars);
  $('nospace').textContent = number.format(c.nospace);
  $('sentences').textContent = number.format(c.sentences);
  $('paragraphs').textContent = number.format(c.paragraphs);
  $('reading').textContent = duration(c.words / wpm);
  $('reading').title = `At ${wpm} words a minute`;
}

let timer;
function save() {
  clearTimeout(timer);
  const text = $('text').value;
  const tooLong = text.length > MAX_SAVE;
  $('note').hidden = !tooLong;
  $('note').textContent = tooLong
    ? 'This text is too long to keep, so it will not be here after a reload.'
    : '';
  if (tooLong) return;
  timer = setTimeout(() => {
    dash.storage.set('text', text).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1500);
}

const stored = await dash.storage.get('text').catch(() => undefined);
if (typeof stored === 'string') $('text').value = stored;
$('text').addEventListener('input', () => {
  update();
  save();
});
dash.onProps((props) => {
  const n = Number(props.wpm);
  wpm = Number.isFinite(n) && n >= 50 ? Math.min(n, 1000) : 238;
  update();
});
const n = Number(dash.props.wpm);
wpm = Number.isFinite(n) && n >= 50 ? Math.min(n, 1000) : 238;
update();
