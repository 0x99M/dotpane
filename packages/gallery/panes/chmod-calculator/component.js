// A chmod calculator: nine read/write/run boxes and an octal mode kept in step, the rwx string
// ls -l shows, and the chmod command to copy. The last mode is kept in dash.storage.

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const WHO = [
  ['Owner', 6],
  ['Group', 3],
  ['Others', 0],
];
const BITS = [
  [4, 'r', 'read'],
  [2, 'w', 'write'],
  [1, 'x', 'run'],
];
let mode = 0o644;
let path = 'file.txt';
// The mode prop the stored mode was made under: when the prop changes, the prop wins.
let propMode = String(dash.props.mode ?? '');
let saveTimer;

// The table of boxes, built once.
for (const [who, shift] of WHO) {
  const tr = document.createElement('tr');
  const th = document.createElement('th');
  th.scope = 'row';
  th.textContent = String(who);
  tr.append(th);
  for (const [bit, , word] of BITS) {
    const td = document.createElement('td');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.dataset.bit = String(Number(bit) << Number(shift));
    box.setAttribute('aria-label', `${who} can ${word}`);
    box.addEventListener('change', () => {
      const b = Number(box.dataset.bit);
      mode = box.checked ? mode | b : mode & ~b;
      draw(true);
      save();
    });
    td.append(box);
    tr.append(td);
  }
  $('rows').append(tr);
}

const octal = (m) => m.toString(8).padStart(3, '0');
const symbolic = (m) =>
  WHO.map(([, shift]) =>
    BITS.map(([bit, ch]) => (m & (Number(bit) << Number(shift)) ? ch : '-')).join(''),
  ).join('');

function quote(p) {
  return /^[\w./-]+$/u.test(p) ? p : `'${p.replaceAll("'", "'\\''")}'`;
}

function draw(updateInput) {
  for (const box of /** @type {NodeListOf<HTMLInputElement>} */ (
    document.querySelectorAll('[data-bit]')
  ))
    box.checked = (mode & Number(box.dataset.bit)) !== 0;
  if (updateInput) $('octal').value = octal(mode);
  $('symbolic').textContent = `-${symbolic(mode)}`;
  $('command').textContent = `chmod ${octal(mode)} ${quote(path || 'file.txt')}`;
  $('copy').textContent = 'Copy';
}

function parse(text) {
  const t = text.trim().replace(/^0(?=[0-7]{3}$)/u, '');
  if (!/^[0-7]{1,3}$/u.test(t)) return null;
  return parseInt(t, 8);
}

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage
      .set('mode', { mode: octal(mode), prop: propMode })
      .catch((err) => dash.log('not saved:', err.code ?? err));
  }, 600);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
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

$('octal').addEventListener('input', () => {
  const m = parse($('octal').value);
  if (m === null) {
    $('error').textContent = 'Type up to three digits from 0 to 7, like 755.';
    return;
  }
  $('error').textContent = '';
  mode = m;
  draw(false);
  save();
});
$('octal').addEventListener('blur', () => draw(true));
$('copy').addEventListener('click', async () => {
  const ok = await copyText($('command').textContent);
  $('copy').textContent = ok ? 'Copied' : 'Select and copy';
  if (!ok) getSelection()?.selectAllChildren($('command'));
});
dash.onProps((props) => {
  path = String(props.path ?? '');
  propMode = String(props.mode ?? '');
  const m = parse(String(props.mode ?? ''));
  if (m !== null) mode = m;
  draw(true);
});

path = String(dash.props.path ?? 'file.txt');
mode = parse(String(dash.props.mode ?? '')) ?? 0o644;
try {
  /** @type {any} */
  const stored = await dash.storage.get('mode');
  const m = stored && stored.prop === propMode ? parse(String(stored.mode)) : null;
  if (m !== null) mode = m;
} catch (err) {
  dash.log('could not read the mode:', err.code ?? err);
}
draw(true);
