// Shows a letter in Morse code as dots and dashes; you type the letter. Runs in the browser only;
// the score and the letters you miss most are kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const MORSE = {
  A: '.-',
  B: '-...',
  C: '-.-.',
  D: '-..',
  E: '.',
  F: '..-.',
  G: '--.',
  H: '....',
  I: '..',
  J: '.---',
  K: '-.-',
  L: '.-..',
  M: '--',
  N: '-.',
  O: '---',
  P: '.--.',
  Q: '--.-',
  R: '.-.',
  S: '...',
  T: '-',
  U: '..-',
  V: '...-',
  W: '.--',
  X: '-..-',
  Y: '-.--',
  Z: '--..',
  0: '-----',
  1: '.----',
  2: '..---',
  3: '...--',
  4: '....-',
  5: '.....',
  6: '-....',
  7: '--...',
  8: '---..',
  9: '----.',
};
let chars = [];
let current = '';
let locked = false;
let stats = { right: 0, total: 0, missed: {} };

const saved = /** @type {any} */ (await dash.storage.get('stats').catch(() => undefined));
if (Number.isInteger(saved?.right) && Number.isInteger(saved?.total))
  stats = {
    right: saved.right,
    total: saved.total,
    missed: saved.missed && typeof saved.missed === 'object' ? saved.missed : {},
  };

function draw(box, code) {
  box.replaceChildren(
    ...[...code].map((s) => {
      const el = document.createElement('i');
      el.className = s === '.' ? 'dot' : 'dash';
      return el;
    }),
  );
  box.setAttribute(
    'aria-label',
    `Morse code ${code.replaceAll('.', 'dot ').replaceAll('-', 'dash ')}`,
  );
}

function next() {
  locked = false;
  // Letters you have missed come up a little more often.
  const weighted = chars.flatMap((c) =>
    Array(1 + Math.min(3, Number(stats.missed[c]) || 0)).fill(c),
  );
  let c = weighted[Math.floor(Math.random() * weighted.length)];
  if (c === current) c = weighted[Math.floor(Math.random() * weighted.length)];
  current = c;
  draw($('code'), MORSE[c]);
  $('guess').value = '';
  $('status').textContent = 'Type the letter.';
  $('status').className = 'status';
  $('score').textContent = `${stats.right} / ${stats.total}`;
}

$('guess').addEventListener('input', () => {
  const got = $('guess').value.toUpperCase();
  if (locked || got === '') return;
  locked = true;
  const ok = got === current;
  stats.total += 1;
  if (ok) stats.right += 1;
  else stats.missed[current] = (Number(stats.missed[current]) || 0) + 1;
  if (ok && stats.missed[current]) stats.missed[current] -= 1;
  $('status').textContent = ok ? 'Right!' : `That was ${current} (${MORSE[current]}).`;
  $('status').className = ok ? 'status good' : 'status bad';
  $('score').textContent = `${stats.right} / ${stats.total}`;
  dash.storage.set('stats', stats).catch((err) => dash.log('not saved:', err.code ?? err));
  setTimeout(next, ok ? 600 : 1800);
});

$('toggle').addEventListener('click', () => {
  const show = $('chart').hidden;
  $('chart').hidden = !show;
  $('quiz').hidden = show;
  $('toggle').setAttribute('aria-pressed', String(show));
  $('toggle').textContent = show ? 'Quiz' : 'Chart';
});

function build(props) {
  chars = Object.keys(MORSE).filter((c) => props.digits === true || /[A-Z]/u.test(c));
  $('chart').replaceChildren(
    ...chars.map((c) => {
      const row = document.createElement('span');
      const b = document.createElement('b');
      b.textContent = c;
      const code = document.createElement('span');
      code.className = 'mini';
      draw(code, MORSE[c]);
      row.append(b, code);
      return row;
    }),
  );
  next();
}

build(dash.props);
dash.onProps(build);
