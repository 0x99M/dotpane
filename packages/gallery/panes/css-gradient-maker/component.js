// A linear gradient from two colours and an angle, previewed in the pane with its CSS line to
// copy. Colours are checked as hex before they reach a style. Kept in dash.storage.

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const preview = $('preview');
const state = { from: '#c9f24d', to: '#1a6b5c', angle: 135 };
let saveTimer;

// '#abc', 'abc', '#aabbcc' or 'aabbcc' as '#aabbcc'; anything else is null.
function normHex(value) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/iu.exec(String(value).trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return `#${h.toLowerCase()}`;
}

function hslHex(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return `#${[0, 8, 4]
    .map((n) =>
      Math.round(f(n) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

const gradient = () => `linear-gradient(${state.angle}deg, ${state.from}, ${state.to})`;

function draw() {
  preview.style.backgroundImage = gradient();
  $('css').textContent = `background: ${gradient()};`;
  $('from').value = state.from;
  $('to').value = state.to;
  for (const id of ['from', 'to']) {
    const hex = $(`${id}-hex`);
    if (document.activeElement !== hex) hex.value = state[id];
    hex.classList.remove('bad');
  }
  $('angle').value = String(state.angle);
  $('angle-value').textContent = `${state.angle}°`;
  $('copy').textContent = 'Copy';
}

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage
      .set('gradient', { ...state })
      .catch((err) => dash.log('not saved:', err.code ?? err));
  }, 800);
}

function update(patch) {
  Object.assign(state, patch);
  draw();
  save();
}

for (const id of ['from', 'to']) {
  $(id).addEventListener('input', () => {
    const hex = normHex($(id).value);
    if (hex) update({ [id]: hex });
  });
  $(`${id}-hex`).addEventListener('input', () => {
    const hex = normHex($(`${id}-hex`).value);
    if (hex) update({ [id]: hex });
    else $(`${id}-hex`).classList.add('bad');
  });
  $(`${id}-hex`).addEventListener('blur', draw);
}
$('angle').addEventListener('input', () => update({ angle: Number($('angle').value) }));
$('swap').addEventListener('click', () => update({ from: state.to, to: state.from }));
$('random').addEventListener('click', () => {
  const h = Math.floor(Math.random() * 360);
  const turn = 30 + Math.floor(Math.random() * 120);
  update({
    from: hslHex(h, 0.65 + Math.random() * 0.3, 0.55 + Math.random() * 0.2),
    to: hslHex((h + turn) % 360, 0.55 + Math.random() * 0.35, 0.3 + Math.random() * 0.25),
    angle: Math.floor(Math.random() * 8) * 45,
  });
});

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

$('copy').addEventListener('click', async () => {
  const ok = await copyText($('css').textContent);
  $('copy').textContent = ok ? 'Copied' : 'Select and copy';
  if (!ok) getSelection()?.selectAllChildren($('css'));
});

try {
  const stored = /** @type {any} */ (await dash.storage.get('gradient'));
  if (stored && typeof stored === 'object') {
    const from = normHex(stored.from);
    const to = normHex(stored.to);
    const angle = Number(stored.angle);
    if (from && to && Number.isInteger(angle) && angle >= 0 && angle < 360)
      Object.assign(state, { from, to, angle });
  }
} catch (err) {
  dash.log('could not read the gradient:', err.code ?? err);
}
draw();
