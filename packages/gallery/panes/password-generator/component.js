// Makes random passwords with crypto.getRandomValues, without bias, from the character sets you
// tick. At least one character of each set is used. Passwords are never saved or sent.
// Elements by id, typed loosely: each id is a known input, select, button or SVG node.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const SETS = {
  lower: 'abcdefghijklmnopqrstuvwxyz',
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  digits: '0123456789',
  symbols: '!@#$%^&*()-_=+[]{};:,.?/~',
};
const SIMILAR = /[Il1O0o|]/g;
const pw = $('pw');
const len = $('len');
let password = '';

// A whole number from 0 to n − 1. Values past the last full multiple of n are drawn again, so
// every result is equally likely.
function randomInt(n) {
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  do
    window.crypto.getRandomValues(buf); // Web Crypto, the browser's own
  while (buf[0] >= limit);
  return buf[0] % n;
}

function generate() {
  const sets = Object.keys(SETS)
    .filter((k) => $(k).checked)
    .map((k) => ($('similar').checked ? SETS[k].replace(SIMILAR, '') : SETS[k]));
  if (sets.length === 0) {
    $('lower').checked = true;
    return generate();
  }
  const pool = sets.join('');
  const n = Number(len.value);
  const chars = sets.map((set) => set[randomInt(set.length)]);
  while (chars.length < n) chars.push(pool[randomInt(pool.length)]);
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  password = chars.join('');
  // Digits and symbols get their own colour, so the password is easier to read out.
  pw.replaceChildren(
    ...chars.map((c) => {
      const span = document.createElement('span');
      span.textContent = c;
      if (/\d/.test(c)) span.className = 'd';
      else if (!/[a-z]/i.test(c)) span.className = 's';
      return span;
    }),
  );
  $('len-value').textContent = String(n);
  $('copy').textContent = 'Copy';
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // The clipboard API can be blocked in a frame; the older copy command often still works.
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.className = 'offscreen';
    document.body.append(area);
    area.select();
    let ok;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

function applyProps(props) {
  const n = Number(props.length);
  len.value = String(Number.isFinite(n) ? Math.min(Math.max(Math.round(n), 6), 64) : 16);
  $('symbols').checked = props.symbols !== false;
  generate();
}

$('copy').addEventListener('click', async () => {
  const ok = await copyText(password);
  $('copy').textContent = ok ? 'Copied' : 'Select and copy';
  if (!ok) getSelection()?.selectAllChildren(pw);
});
$('again').addEventListener('click', generate);
len.addEventListener('input', generate);
for (const id of [...Object.keys(SETS), 'similar']) $(id).addEventListener('change', generate);
dash.onProps(applyProps);
applyProps(dash.props);
