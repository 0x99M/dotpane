// Makes up to 1,000 UUIDs (v4, v7), ULIDs, Nano IDs or tokens at once with crypto.getRandomValues,
// formats and wraps them, shows the odds of a repeat, and inspects pasted IDs (version, variant,
// embedded time). Only the settings are kept in dash.storage; IDs are never saved or sent.

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const pane = /** @type {HTMLElement} */ (document.querySelector('.pane'));
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const ALPHABETS = {
  url: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-',
  alnum: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',
  lower: 'abcdefghijklmnopqrstuvwxyz0123456789',
  clear: '346789ABCDEFGHJKLMNPQRTUVWXYabcdefghijkmnpqrtwxyz',
  hex: '0123456789abcdef',
  num: '0123456789',
};
const BASE62 = ALPHABETS.alnum;
const KINDS = ['UUID v4', 'UUID v7', 'ULID', 'Nano ID', 'Hex token', 'Base62 token'];
const DEFAULT_LEN = { 'Nano ID': 21, 'Hex token': 32, 'Base62 token': 22 };
const S = {
  kind: 'UUID v7',
  count: 10,
  len: 21,
  alpha: 'url',
  custom: 'abcdef123456',
  case: 'lower',
  hyphens: true,
  braces: false,
  urn: false,
  wrap: 'lines',
};
let ids = [];
let saveTimer;

// ---- randomness -------------------------------------------------------------------------------

let pool = new Uint8Array(0);
let poolAt = 0;
function byte() {
  if (poolAt >= pool.length) {
    pool = window.crypto.getRandomValues(new Uint8Array(4096));
    poolAt = 0;
  }
  return pool[poolAt++];
}
const bytes = (n) => Uint8Array.from({ length: n }, byte);
// One index below k (k ≤ 256) without bias: draw the bits needed and reject values past k.
function below(k) {
  let mask = 1;
  while (mask < k - 1) mask = (mask << 1) | 1;
  for (;;) {
    const v = byte() & mask;
    if (v < k) return v;
  }
}
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const bigOf = (b) => BigInt(`0x${hex(b) || '0'}`);

// ---- generators -------------------------------------------------------------------------------

function uuid4() {
  const b = bytes(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  return hex(b);
}

// RFC 9562 method 1: a 12-bit counter in rand_a keeps IDs made in the same millisecond in order.
let v7ms = 0;
let v7count = 0;
function uuid7() {
  const now = Date.now();
  if (now > v7ms) {
    v7ms = now;
    v7count = below(256) * 8 + below(8); // starts below 2048, so there is room to count up
  } else if (++v7count > 0xfff) {
    v7ms += 1;
    v7count = below(256) * 8;
  }
  const b = bytes(16);
  let ms = v7ms;
  for (let i = 5; i >= 0; i -= 1) {
    b[i] = ms % 256;
    ms = Math.floor(ms / 256);
  }
  b[6] = 0x70 | (v7count >> 8);
  b[7] = v7count & 0xff;
  b[8] = (b[8] & 0x3f) | 0x80;
  return hex(b);
}

function base32(n, chars) {
  let out = '';
  let v = BigInt(n);
  for (let i = 0; i < chars; i += 1) {
    out = CROCKFORD[Number(v & 31n)] + out;
    v >>= 5n;
  }
  return out;
}

// Monotonic ULID: within one millisecond the random part counts up by one.
let ulidMs = 0;
let ulidRand = 0n;
const MAX80 = (1n << 80n) - 1n;
function ulid() {
  const now = Date.now();
  if (now > ulidMs) {
    ulidMs = now;
    ulidRand = bigOf(bytes(10));
  } else if (ulidRand >= MAX80) {
    ulidMs += 1;
    ulidRand = bigOf(bytes(10));
  } else ulidRand += 1n;
  return base32(ulidMs, 10) + base32(ulidRand, 16);
}

function alphabet() {
  const raw = S.alpha === 'custom' ? S.custom : (ALPHABETS[S.alpha] ?? ALPHABETS.url);
  return [...new Set(Array.from(raw))].slice(0, 256);
}

const fromAlphabet = (chars, n) =>
  Array.from({ length: n }, () => chars[below(chars.length)]).join('');

function formatUuid(h) {
  let s = S.hyphens
    ? `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
    : h;
  if (S.case === 'upper') s = s.toUpperCase();
  if (S.urn) return `urn:uuid:${s}`;
  return S.braces ? `{${s}}` : s;
}

function one() {
  const len = Math.min(Math.max(Math.round(S.len) || 21, 4), 128);
  switch (S.kind) {
    case 'UUID v4':
      return formatUuid(uuid4());
    case 'UUID v7':
      return formatUuid(uuid7());
    case 'ULID':
      return ulid();
    case 'Hex token': {
      const t = hex(bytes(Math.ceil(len / 2))).slice(0, len);
      return S.case === 'upper' ? t.toUpperCase() : t;
    }
    case 'Base62 token':
      return fromAlphabet(Array.from(BASE62), len);
    default:
      return fromAlphabet(alphabet(), len);
  }
}

// Random bits per ID, and whether a time part comes on top.
function entropy() {
  const len = Math.min(Math.max(Math.round(S.len) || 21, 4), 128);
  if (S.kind === 'UUID v4') return { bits: 122, timed: false };
  if (S.kind === 'UUID v7') return { bits: 62, timed: true };
  if (S.kind === 'ULID') return { bits: 80, timed: true };
  if (S.kind === 'Hex token') return { bits: len * 4, timed: false };
  if (S.kind === 'Base62 token') return { bits: len * Math.log2(62), timed: false };
  return { bits: len * Math.log2(Math.max(alphabet().length, 1)), timed: false };
}

const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
function bigNumber(n) {
  if (!Number.isFinite(n)) return 'more than 10³⁰⁰';
  if (n < 1e6) return Math.max(1, Math.round(n)).toLocaleString('en-US');
  const [m, e] = n.toExponential(1).split('e');
  const exp = String(Number(e))
    .split('')
    .map((d) => SUP[Number(d)])
    .join('');
  return `${m} × 10${exp}`;
}

function drawOdds() {
  const { bits, timed } = entropy();
  if (S.kind === 'Nano ID' && alphabet().length < 2) {
    $('odds').textContent = 'The alphabet needs at least two different characters.';
    return;
  }
  // Birthday bound: about sqrt(2 ln(1/0.99)) · 2^(bits/2) IDs give a 1% chance of a repeat.
  const n = Math.sqrt(2 * Math.log(1 / 0.99)) * 2 ** (bits / 2);
  $('odds').textContent =
    `${Math.round(bits)} random bits per ID${S.kind === 'UUID v7' ? ' plus a 12-bit counter' : ''} · a 1% chance of a repeat after about ${bigNumber(n)} IDs${timed ? ' made in the same millisecond' : ''}`;
}

function wrap(list) {
  switch (S.wrap) {
    case 'comma':
      return list.join(', ');
    case 'json':
      return JSON.stringify(list, null, 2);
    case 'sql':
      return `(\n${list.map((x) => `  '${x.replaceAll("'", "''")}'`).join(',\n')}\n)`;
    case 'csv':
      return [
        'id',
        ...list.map((x) => (/[",\n]/u.test(x) ? `"${x.replaceAll('"', '""')}"` : x)),
      ].join('\n');
    default:
      return list.join('\n');
  }
}

function generate() {
  if (S.kind === 'Nano ID' && alphabet().length < 2) {
    ids = [];
    $('out').value = '';
    $('sum').textContent = '';
    drawOdds();
    return;
  }
  const n = Math.min(Math.max(Math.round(S.count) || 1, 1), 1000);
  ids = Array.from({ length: n }, one);
  $('out').value = wrap(ids);
  $('sum').textContent = `${n} ${S.kind}${n === 1 ? '' : 's'}`;
  $('copy').textContent = 'Copy all';
  drawOdds();
}

// ---- settings -----------------------------------------------------------------------------------

function showFields() {
  const k = S.kind;
  const show = {
    len: ['Nano ID', 'Hex token', 'Base62 token'].includes(k),
    alpha: k === 'Nano ID',
    custom: k === 'Nano ID' && S.alpha === 'custom',
    case: k.startsWith('UUID') || k === 'Hex token',
    uuid: k.startsWith('UUID'),
  };
  for (const label of /** @type {NodeListOf<HTMLElement>} */ (
    document.querySelectorAll('[data-for]')
  ))
    label.hidden = !show[label.dataset.for];
}

function toForm() {
  $('kind').value = S.kind;
  $('count').value = String(S.count);
  $('len').value = String(S.len);
  $('alpha').value = S.alpha;
  $('custom').value = S.custom;
  $('case').value = S.case;
  $('hyphens').checked = S.hyphens;
  $('braces').checked = S.braces;
  $('urn').checked = S.urn;
  $('wrap').value = S.wrap;
  showFields();
}

function fromForm(changed) {
  const kind = $('kind').value;
  if (changed === 'kind' && DEFAULT_LEN[kind]) S.len = DEFAULT_LEN[kind];
  else S.len = Math.min(Math.max(Math.round(Number($('len').value)) || 21, 4), 128);
  S.kind = kind;
  S.count = Math.min(Math.max(Math.round(Number($('count').value)) || 1, 1), 1000);
  S.alpha = $('alpha').value;
  S.custom = $('custom').value;
  S.case = $('case').value;
  S.hyphens = $('hyphens').checked;
  S.braces = $('braces').checked;
  S.urn = $('urn').checked;
  if (changed === 'urn' && S.urn) S.braces = false;
  if (changed === 'braces' && S.braces) S.urn = false;
  S.wrap = $('wrap').value;
  toForm();
  generate();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage
      .set('settings', { ...S, props: propsSeen })
      .catch((err) => dash.log('settings not saved:', err.code ?? err));
  }, 800);
}

// ---- inspector ----------------------------------------------------------------------------------

function when(ms) {
  if (!Number.isFinite(ms)) return 'not a valid time';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return 'not a valid time';
  const diff = (Date.now() - ms) / 1000;
  const abs = Math.abs(diff);
  const rel =
    abs < 90
      ? `${Math.round(abs)} s`
      : abs < 5400
        ? `${Math.round(abs / 60)} min`
        : abs < 172800
          ? `${Math.round(abs / 3600)} h`
          : `${Math.round(abs / 86400).toLocaleString('en-US')} days`;
  return `${d.toISOString()} (${diff >= 0 ? `${rel} ago` : `in ${rel}`})`;
}

function inspect(raw) {
  const text = raw.trim();
  if (text === '') return { verdict: 'Paste an ID to see what it is.', facts: [] };
  const plain = text.replace(/^urn:uuid:/iu, '').replace(/^\{(.*)\}$/u, '$1');
  const h = plain.replaceAll('-', '').toLowerCase();
  if (
    /^[0-9a-f]{32}$/u.test(h) &&
    (plain.length === 32 ||
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(plain))
  ) {
    if (/^0+$/u.test(h))
      return {
        verdict: 'The nil UUID (all zeros)',
        facts: [['Use', 'A placeholder for “no UUID”']],
      };
    if (/^f+$/u.test(h))
      return {
        verdict: 'The max UUID (all ones)',
        facts: [['Use', 'A sentinel defined in RFC 9562']],
      };
    const version = parseInt(h[12], 16);
    const vn = parseInt(h[16], 16);
    const variant =
      vn < 8
        ? 'NCS (old, reserved)'
        : vn < 12
          ? 'RFC 9562 (standard)'
          : vn < 14
            ? 'Microsoft GUID (reserved)'
            : 'Reserved for the future';
    const facts = [
      [
        'Canonical',
        `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`,
      ],
      ['Variant', variant],
    ];
    const names = {
      1: 'version 1: time and node (MAC address)',
      2: 'version 2: DCE security',
      3: 'version 3: name-based, MD5',
      4: 'version 4: random',
      5: 'version 5: name-based, SHA-1',
      6: 'version 6: reordered time, sorts by creation',
      7: 'version 7: Unix time in ms, then random',
      8: 'version 8: custom layout',
    };
    facts.push(['Version', names[version] ?? `${version}: not a defined version`]);
    const greg = (t) => Number(t / 10000n) - 12219292800000;
    if (vn >= 8 && vn < 12) {
      if (version === 1) {
        const t =
          (BigInt(`0x${h.slice(13, 16)}`) << 48n) |
          (BigInt(`0x${h.slice(8, 12)}`) << 32n) |
          BigInt(`0x${h.slice(0, 8)}`);
        facts.push(['Created', when(greg(t))]);
        const node = h.slice(20).match(/../gu).join(':');
        facts.push([
          'Node',
          `${node}${parseInt(h[21], 16) & 1 ? ' (random, multicast bit set)' : ' (may be a MAC address)'}`,
        ]);
      } else if (version === 6) {
        const t = (BigInt(`0x${h.slice(0, 12)}`) << 12n) | BigInt(`0x${h.slice(13, 16)}`);
        facts.push(['Created', when(greg(t))]);
      } else if (version === 7) facts.push(['Created', when(parseInt(h.slice(0, 12), 16))]);
      if (version === 4) facts.push(['Random bits', '122']);
      if (version === 7) facts.push(['Random bits', '74 (12 may be a counter)']);
    }
    return { verdict: `UUID, ${(names[version] ?? `version ${version}`).split(':')[0]}`, facts };
  }
  if (/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/iu.test(text)) {
    const up = text.toUpperCase();
    let ms = 0;
    for (const c of up.slice(0, 10)) ms = ms * 32 + CROCKFORD.indexOf(c);
    return {
      verdict: 'ULID',
      facts: [
        ['Created', when(ms)],
        ['Time part', up.slice(0, 10)],
        ['Random part', `${up.slice(10)} (80 bits)`],
      ],
    };
  }
  const chars = Array.from(text);
  const sets = [
    [/[0-9]/u, '0-9', 10],
    [/[a-z]/u, 'a-z', 26],
    [/[A-Z]/u, 'A-Z', 26],
    [/[_-]/u, '_ and -', 2],
  ];
  let size = 0;
  const seen = [];
  for (const [re, name, n] of sets)
    if (chars.some((c) => /** @type {RegExp} */ (re).test(c))) {
      size += /** @type {number} */ (n);
      seen.push(name);
    }
  const other = chars.filter((c) => !/[0-9A-Za-z_-]/u.test(c));
  if (other.length > 0) {
    size += new Set(other).size;
    seen.push(`${new Set(other).size} other`);
  }
  const hexOnly = /^[0-9a-f]+$/iu.test(text);
  if (hexOnly) size = 16;
  const bits = chars.length * Math.log2(Math.max(size, 2));
  return {
    verdict: hexOnly
      ? `Hex string, ${chars.length} characters`
      : `Token, ${chars.length} characters`,
    facts: [
      ['Characters', hexOnly ? '0-9 and a-f' : seen.join(', ')],
      ['Alphabet', `about ${size} symbols`],
      ['Entropy', `up to ${Math.round(bits)} bits, if every character is random`],
      [
        'Looks like',
        chars.length === 21 && size <= 64 && !hexOnly
          ? 'a Nano ID (21 URL-safe characters)'
          : hexOnly && chars.length === 40
            ? 'a SHA-1 hash or Git commit'
            : hexOnly && chars.length === 64
              ? 'a SHA-256 hash or a 32-byte key'
              : hexOnly && chars.length === 24
                ? 'a MongoDB ObjectId'
                : 'no known format',
      ],
    ],
  };
}

function drawInspect() {
  const { verdict, facts } = inspect($('probe').value);
  $('verdict').textContent = verdict;
  $('facts').replaceChildren(
    ...facts.flatMap(([k, v]) => {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      return [dt, dd];
    }),
  );
}

// ---- wiring -------------------------------------------------------------------------------------

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    $('out').select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    }
  }
}

function setTab(tab) {
  pane.dataset.tab = tab;
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
}

for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => setTab(t.dataset.tab));
for (const id of ['kind', 'alpha', 'case', 'hyphens', 'braces', 'urn', 'wrap'])
  $(id).addEventListener('change', () => fromForm(id));
for (const id of ['count', 'len', 'custom']) $(id).addEventListener('change', () => fromForm(id));
$('custom').addEventListener('input', () => {
  S.custom = $('custom').value;
  drawOdds();
});
$('gen').addEventListener('click', generate);
$('copy').addEventListener('click', async () => {
  const ok = await copyText($('out').value);
  $('copy').textContent = ok ? 'Copied' : 'Select and copy';
});
$('probe').addEventListener('input', drawInspect);

function applyProps(props) {
  if (KINDS.includes(String(props.kind))) S.kind = String(props.kind);
  const n = Number(props.count);
  if (Number.isFinite(n)) S.count = Math.min(Math.max(Math.round(n), 1), 1000);
  if (DEFAULT_LEN[S.kind]) S.len = DEFAULT_LEN[S.kind];
}

// Settings from the form are kept with the props they were made under; changed props win.
let propsSeen = `${dash.props.kind}|${dash.props.count}`;
applyProps(dash.props);
try {
  /** @type {any} */
  const saved = await dash.storage.get('settings');
  if (saved && typeof saved === 'object') {
    for (const key of Object.keys(S)) if (typeof saved[key] === typeof S[key]) S[key] = saved[key];
    if (!KINDS.includes(S.kind)) S.kind = 'UUID v7';
    if (saved.props !== propsSeen) applyProps(dash.props);
  }
} catch (err) {
  dash.log('could not read the settings:', err.code ?? err);
}
dash.onProps((props) => {
  propsSeen = `${props.kind}|${props.count}`;
  applyProps(props);
  toForm();
  generate();
});
toForm();
generate();
setTab('make');
$('probe').value = ids[0] ?? '';
drawInspect();
