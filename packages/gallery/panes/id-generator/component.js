// Makes UUID v4, UUID v7 (RFC 9562), ULID and Nano ID values with crypto.getRandomValues, with a
// copy button and the last five shown. Nothing is saved or sent.

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const NANO = 'useandom-26T198340PX75pxJACKVERYMINDBUSHWOLF_GQZbfghjklqvwyzrict';
const ABOUT = {
  'UUID v4': '122 random bits',
  'UUID v7': 'Time first, then random: sorts by creation',
  ULID: 'Time first, Crockford Base32, sorts by creation',
  'Nano ID': '21 URL-safe characters, 126 random bits',
};
let kind = 'UUID v4';
let upper = false;
let current = '';
/** @type {string[]} */
const recent = [];

const random = (n) => window.crypto.getRandomValues(new Uint8Array(n));
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const dashed = (h) =>
  `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;

function uuid4() {
  const b = random(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  return dashed(hex(b));
}

function uuid7() {
  const b = random(16);
  let ms = Date.now();
  for (let i = 5; i >= 0; i -= 1) {
    b[i] = ms % 256;
    ms = Math.floor(ms / 256);
  }
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  return dashed(hex(b));
}

function ulid() {
  let ms = Date.now();
  let time = '';
  for (let i = 0; i < 10; i += 1) {
    time = CROCKFORD[ms % 32] + time;
    ms = Math.floor(ms / 32);
  }
  // 80 random bits as 16 characters of 5 bits each.
  const bytes = random(10);
  let bits = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  let rand = '';
  for (let i = 0; i < 80; i += 5) rand += CROCKFORD[parseInt(bits.slice(i, i + 5), 2)];
  return time + rand;
}

function nano() {
  // 64 characters, so the low 6 bits of a byte pick one without bias.
  return [...random(21)].map((b) => NANO[b & 63]).join('');
}

function make() {
  const id =
    kind === 'UUID v7' ? uuid7() : kind === 'ULID' ? ulid() : kind === 'Nano ID' ? nano() : uuid4();
  return upper && kind.startsWith('UUID') ? id.toUpperCase() : id;
}

function generate() {
  if (current) recent.unshift(current);
  recent.length = Math.min(recent.length, 5);
  current = make();
  $('id').textContent = current;
  $('copy').textContent = 'Copy';
  $('recent').replaceChildren(
    ...recent.map((r) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = r;
      b.title = 'Copy';
      b.addEventListener('click', async () => {
        const ok = await copyText(r);
        b.classList.toggle('done', ok);
      });
      li.append(b);
      return li;
    }),
  );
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

function apply(props) {
  kind = Object.hasOwn(ABOUT, String(props.kind)) ? String(props.kind) : 'UUID v4';
  upper = props.upper === true;
  $('kind').value = kind;
  $('about').textContent = ABOUT[kind];
  recent.length = 0;
  current = '';
  generate();
}

$('new').addEventListener('click', generate);
$('copy').addEventListener('click', async () => {
  const ok = await copyText(current);
  $('copy').textContent = ok ? 'Copied' : 'Select and copy';
  if (!ok) getSelection()?.selectAllChildren($('id'));
});
$('kind').addEventListener('change', () => {
  kind = $('kind').value;
  $('about').textContent = ABOUT[kind];
  generate();
});
dash.onProps(apply);
apply(dash.props);
