// WCAG 2 contrast of a text colour on a background: the ratio, AA and AAA results for normal
// text, large text and interface parts, and a live sample. The last pair is kept in storage.
const field = (id) => /** @type {HTMLInputElement} */ (document.getElementById(id));
const fg = field('fg');
const bg = field('bg');
const fgPick = field('fg-pick');
const bgPick = field('bg-pick');
const sample = document.getElementById('sample');
let timer;

const CHECKS = [
  ['AA text', 4.5],
  ['AA large', 3],
  ['AAA text', 7],
  ['AAA large', 4.5],
  ['UI parts', 3],
];

// "#abc", "abc" or "#aabbcc" to "#aabbcc"; anything else to null.
function hex(value) {
  const s = String(value ?? '')
    .trim()
    .replace(/^#/u, '')
    .toLowerCase();
  if (/^[0-9a-f]{3}$/u.test(s)) return `#${[...s].map((c) => c + c).join('')}`;
  if (/^[0-9a-f]{6}$/u.test(s)) return `#${s}`;
  return null;
}

function luminance(h) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// WCAG says a ratio must not be rounded up to pass, so show it cut to two decimals.
const show = (r) => `${(Math.floor(r * 100) / 100).toFixed(2)}:1`;

function render() {
  const a = hex(fg.value);
  const b = hex(bg.value);
  fg.setAttribute('aria-invalid', String(a === null));
  bg.setAttribute('aria-invalid', String(b === null));
  const checks = document.getElementById('checks');
  if (a === null || b === null) {
    document.getElementById('ratio').textContent = '-';
    document.getElementById('verdict').textContent = 'Type a hex colour such as #1a1c1f';
    checks.replaceChildren();
    return;
  }
  fgPick.value = a;
  bgPick.value = b;
  sample.style.color = a;
  sample.style.background = b;
  const r = ratio(a, b);
  document.getElementById('ratio').textContent = show(r);
  document.getElementById('verdict').textContent =
    r >= 7 ? 'Passes AAA' : r >= 4.5 ? 'Passes AA' : r >= 3 ? 'Large text only' : 'Too low';
  checks.replaceChildren(
    ...CHECKS.map(([label, need]) => {
      const li = document.createElement('li');
      const pass = r >= Number(need);
      li.className = pass ? 'pass' : 'fail';
      li.textContent = `${pass ? '✓' : '✗'} ${label} ${need}:1`;
      li.title = `${label} needs ${need}:1 — ${pass ? 'passes' : 'fails'}`;
      return li;
    }),
  );
}

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const a = hex(fg.value);
    const b = hex(bg.value);
    if (a && b)
      dash.storage
        .set('pair', { text: a, background: b })
        .catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function changed() {
  render();
  save();
}

fg.addEventListener('input', changed);
bg.addEventListener('input', changed);
fgPick.addEventListener('input', () => {
  fg.value = fgPick.value;
  changed();
});
bgPick.addEventListener('input', () => {
  bg.value = bgPick.value;
  changed();
});
document.getElementById('swap').addEventListener('click', () => {
  [fg.value, bg.value] = [bg.value, fg.value];
  changed();
});

function fromProps(props) {
  fg.value = hex(props.text) ?? '#3f5800';
  bg.value = hex(props.background) ?? '#e3f7a8';
}

dash.onProps((props) => {
  fromProps(props);
  changed();
});

fromProps(dash.props);
try {
  /** @type {any} */
  const saved = await dash.storage.get('pair');
  if (saved && hex(saved.text) && hex(saved.background)) {
    fg.value = hex(saved.text);
    bg.value = hex(saved.background);
  }
} catch (err) {
  dash.log('could not read the pair:', err.code ?? err);
}
render();
