// Hash lab: four SHA hashes at once, HMAC signatures with a typed key, and a check of two
// hashes, through the browser's Web Crypto. Nothing is saved or sent, the key included.
const $ = (id) => document.getElementById(id);
const field = (id) => /** @type {HTMLInputElement} */ ($(id));
const ALGOS = ['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512'];
const subtle = globalThis.crypto?.subtle;
const canHash = Boolean(subtle && typeof subtle.digest === 'function');
let format = 'Hex';
let upper = false;
let hashRun = 0;
let macRun = 0;

// ---- bytes in and out ----
function bytesFrom(text, kind) {
  if (kind === 'text') return new TextEncoder().encode(text);
  const clean = text.replace(/[\s:]/gu, '');
  if (kind === 'hex') {
    const body = clean.replace(/^0x/iu, '');
    if (!/^(?:[0-9a-f]{2})*$/iu.test(body))
      throw new Error('Hex bytes need pairs of 0–9 and a–f, such as 48 65 6c 6c 6f');
    return Uint8Array.from(body.match(/../gu) ?? [], (h) => parseInt(h, 16));
  }
  let bin;
  try {
    bin = atob(clean.replace(/-/gu, '+').replace(/_/gu, '/'));
  } catch {
    throw new Error('That is not valid Base64');
  }
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
}

function show(buf) {
  const bytes = new Uint8Array(buf);
  if (format === 'Base64') return btoa(String.fromCharCode(...bytes));
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return upper ? hex.toUpperCase() : hex;
}

const plural = (n, word) => `${n.toLocaleString('en-GB')} ${word}${n === 1 ? '' : 's'}`;

async function copyText(text, button) {
  let ok;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    ok = false;
  }
  button.textContent = ok ? 'Copied' : 'Select it';
  setTimeout(() => {
    button.textContent = 'Copy';
  }, 1500);
}

function smallButton(text, onClick, primary = false) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = primary ? 'small primary' : 'small';
  b.textContent = text;
  b.addEventListener('click', () => onClick(b));
  return b;
}

function row(name, value) {
  const li = document.createElement('li');
  const b = document.createElement('b');
  b.textContent = name;
  const code = document.createElement('code');
  code.textContent = value;
  li.append(
    b,
    code,
    smallButton('Copy', (btn) => void copyText(value, btn), true),
    smallButton('Compare', () => {
      field('a').value = value;
      select('compare');
      compare();
    }),
  );
  return li;
}

function problem(list, text) {
  const li = document.createElement('li');
  li.className = 'bad';
  li.textContent = text;
  list.replaceChildren(li);
}

// ---- hash ----
async function hashAll() {
  const list = $('hashes');
  const kind = /** @type {HTMLSelectElement} */ ($('in-kind')).value;
  let bytes;
  try {
    bytes = bytesFrom(field('in').value, kind);
  } catch (err) {
    $('in-meta').textContent = '';
    problem(list, err instanceof Error ? err.message : 'That input is not valid');
    return;
  }
  $('in-meta').textContent = `${plural(bytes.length, 'byte')} in`;
  if (!canHash) {
    problem(list, 'No Web Crypto in this browser.');
    return;
  }
  const mine = (hashRun += 1);
  try {
    const out = await Promise.all(ALGOS.map((a) => subtle.digest(a, bytes)));
    if (mine !== hashRun) return;
    list.replaceChildren(...out.map((buf, i) => row(ALGOS[i], show(buf))));
  } catch (err) {
    if (mine === hashRun)
      problem(
        list,
        `The browser could not hash this: ${err instanceof Error ? err.message : 'unknown error'}`,
      );
  }
}

// ---- HMAC ----
async function hmac() {
  const list = $('mac');
  const keyText = field('key').value;
  const algo = /** @type {HTMLSelectElement} */ ($('mac-algo')).value;
  if (!canHash || typeof subtle.importKey !== 'function') {
    problem(list, 'No Web Crypto in this browser.');
    return;
  }
  if (keyText === '') {
    problem(list, 'Type a key to sign the message with.');
    return;
  }
  let key;
  try {
    key = bytesFrom(keyText, /** @type {HTMLSelectElement} */ ($('key-kind')).value);
  } catch (err) {
    problem(list, err instanceof Error ? err.message : 'That key is not valid');
    return;
  }
  const mine = (macRun += 1);
  try {
    const k = await subtle.importKey('raw', key, { name: 'HMAC', hash: algo }, false, ['sign']);
    const sig = await subtle.sign('HMAC', k, new TextEncoder().encode(field('msg').value));
    if (mine !== macRun) return;
    list.replaceChildren(row(`HMAC ${algo}`, show(sig)));
  } catch (err) {
    if (mine === macRun)
      problem(
        list,
        `The browser could not sign this: ${err instanceof Error ? err.message : 'unknown error'}`,
      );
  }
}

// ---- compare ----
// What a hash of this many characters probably is.
const HEX = {
  40: 'SHA-1 in hex',
  64: 'SHA-256 in hex',
  96: 'SHA-384 in hex',
  128: 'SHA-512 in hex',
};
const B64 = {
  28: 'SHA-1 in Base64',
  44: 'SHA-256 in Base64',
  64: 'SHA-384 in Base64',
  88: 'SHA-512 in Base64',
};

function compare() {
  const verdict = $('verdict');
  let a = field('a').value.replace(/\s/gu, '');
  let b = field('b').value.replace(/\s/gu, '');
  const diff = $('diff');
  if (a === '' || b === '') {
    verdict.className = 'verdict';
    verdict.textContent = 'Paste a hash in each field. Spaces are ignored; hex ignores case.';
    diff.replaceChildren();
    return;
  }
  const hex = /^[0-9a-f]+$/iu.test(a) && /^[0-9a-f]+$/iu.test(b);
  if (hex) {
    a = a.toLowerCase();
    b = b.toLowerCase();
  }
  let first = -1;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1)
    if (a[i] !== b[i]) {
      first = i;
      break;
    }
  const kind = (s) => (hex ? HEX : B64)[s.length] ?? plural(s.length, 'character');
  if (first < 0) {
    verdict.className = 'verdict same';
    verdict.textContent = `Match · ${kind(a)}`;
  } else {
    verdict.className = 'verdict differ';
    verdict.textContent =
      a.length === b.length
        ? `Different from character ${first + 1} on · ${kind(a)}`
        : `Different lengths: ${kind(a)} and ${kind(b)}`;
  }
  diff.replaceChildren(
    ...[a, b].map((s, n) => {
      const other = n === 0 ? b : a;
      const div = document.createElement('div');
      let i = 0;
      while (i < s.length) {
        const same = s[i] === other[i];
        let j = i;
        while (j < s.length && (s[j] === other[j]) === same) j += 1;
        if (same) div.append(s.slice(i, j));
        else {
          const mark = document.createElement('mark');
          mark.textContent = s.slice(i, j);
          div.append(mark);
        }
        i = j;
      }
      return div;
    }),
  );
}

// ---- tabs and settings ----
const tabs = /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]'));
const formats = /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-format]'));
function select(name) {
  for (const t of tabs) t.setAttribute('aria-selected', String(t.dataset.tab === name));
  for (const p of /** @type {NodeListOf<HTMLElement>} */ (
    document.querySelectorAll('[data-panel]')
  ))
    p.hidden = p.dataset.panel !== name;
}

function redraw() {
  for (const f of formats) f.setAttribute('aria-checked', String(f.dataset.format === format));
  void hashAll();
  void hmac();
  compare();
}

for (const t of tabs) t.addEventListener('click', () => select(t.dataset.tab));
for (const f of formats)
  f.addEventListener('click', () => {
    format = f.dataset.format === 'Base64' ? 'Base64' : 'Hex';
    redraw();
  });
for (const id of ['in', 'in-kind']) $(id).addEventListener('input', () => void hashAll());
for (const id of ['key', 'key-kind', 'mac-algo', 'msg'])
  $(id).addEventListener('input', () => void hmac());
for (const id of ['a', 'b']) $(id).addEventListener('input', compare);
field('show-key').addEventListener('change', () => {
  field('key').type = field('show-key').checked ? 'text' : 'password';
});

function readProps(props) {
  format = props.format === 'Base64' ? 'Base64' : 'Hex';
  upper = props.uppercase === true;
}

$('nocrypto').hidden = canHash;
readProps(dash.props);
dash.onProps((props) => {
  readProps(props);
  redraw();
});
field('in').value = 'Hello, world';
field('msg').value = '{"event":"ping"}';
select('hash');
redraw();
