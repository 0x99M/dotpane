// Hashes the typed text with SHA-1, SHA-256 or SHA-512 through the browser's Web Crypto and
// shows it in hex. Runs in the browser only; the text is never saved or sent.
const text = /** @type {HTMLTextAreaElement} */ (document.getElementById('text'));
const out = document.getElementById('out');
const meta = document.getElementById('meta');
const copy = /** @type {HTMLButtonElement} */ (document.getElementById('copy'));
const radios = /** @type {NodeListOf<HTMLButtonElement>} */ (
  document.querySelectorAll('[data-algo]')
);
const ALGOS = ['SHA-1', 'SHA-256', 'SHA-512'];
const subtle = globalThis.crypto?.subtle;
let algo = 'SHA-256';
let upper = false;
let run = 0;

function readProps(props) {
  algo = ALGOS.includes(String(props.algorithm)) ? String(props.algorithm) : 'SHA-256';
  upper = props.uppercase === true;
}

const hex = (buf) =>
  Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

async function update() {
  for (const r of radios) r.setAttribute('aria-checked', String(r.dataset.algo === algo));
  const bytes = new TextEncoder().encode(text.value);
  const size = `${bytes.length.toLocaleString('en-GB')} byte${bytes.length === 1 ? '' : 's'} in`;
  if (!subtle || typeof subtle.digest !== 'function') {
    out.className = 'out bad';
    out.textContent = 'This browser has no Web Crypto here, so the pane cannot work out hashes.';
    meta.textContent = size;
    copy.disabled = true;
    return;
  }
  const mine = (run += 1);
  let value;
  try {
    value = hex(await subtle.digest(algo, bytes));
  } catch (err) {
    if (mine !== run) return;
    out.className = 'out bad';
    out.textContent = `The browser could not hash this: ${err instanceof Error ? err.message : 'unknown error'}`;
    copy.disabled = true;
    return;
  }
  if (mine !== run) return; // a newer keystroke has already started its own hash
  out.className = 'out';
  out.textContent = upper ? value.toUpperCase() : value;
  meta.textContent = `${size} · ${value.length / 2} bytes out${text.value === '' ? ' · empty text' : ''}${algo === 'SHA-1' ? ' · SHA-1 is broken for signatures' : ''}`;
  copy.disabled = false;
}

copy.addEventListener('click', async () => {
  const value = out.textContent ?? '';
  let ok;
  try {
    await navigator.clipboard.writeText(value);
    ok = true;
  } catch {
    const range = document.createRange();
    range.selectNodeContents(out);
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(range);
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
  }
  copy.textContent = ok ? 'Copied' : 'Select and copy';
  setTimeout(() => {
    copy.textContent = 'Copy';
  }, 1500);
});

for (const r of radios)
  r.addEventListener('click', () => {
    algo = r.dataset.algo ?? 'SHA-256';
    void update();
  });
text.addEventListener('input', () => void update());
dash.onProps((props) => {
  readProps(props);
  void update();
});
readProps(dash.props);
void update();
