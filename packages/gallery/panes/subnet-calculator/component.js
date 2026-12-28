// Works out an IPv4 subnet from an address and a prefix or netmask: network, broadcast, masks,
// host range and count, the kind of range, and the bits. The last input is kept in dash.storage.

// Special ranges, most specific first (IANA IPv4 Special-Purpose Address Registry).
const RANGES = [
  ['255.255.255.255', 32, 'Limited broadcast'],
  ['0.0.0.0', 8, '“This network” (not routable)'],
  ['10.0.0.0', 8, 'Private (RFC 1918)'],
  ['100.64.0.0', 10, 'Shared carrier-grade NAT (RFC 6598)'],
  ['127.0.0.0', 8, 'Loopback'],
  ['169.254.0.0', 16, 'Link-local'],
  ['172.16.0.0', 12, 'Private (RFC 1918)'],
  ['192.0.0.0', 24, 'IETF protocol assignments'],
  ['192.0.2.0', 24, 'Documentation (TEST-NET-1)'],
  ['192.88.99.0', 24, '6to4 relay anycast (deprecated)'],
  ['192.168.0.0', 16, 'Private (RFC 1918)'],
  ['198.18.0.0', 15, 'Benchmark testing (RFC 2544)'],
  ['198.51.100.0', 24, 'Documentation (TEST-NET-2)'],
  ['203.0.113.0', 24, 'Documentation (TEST-NET-3)'],
  ['224.0.0.0', 4, 'Multicast'],
  ['240.0.0.0', 4, 'Reserved for future use'],
];

const maskOf = (p) => (p === 0 ? 0 : (0xffffffff << (32 - p)) >>> 0);
const dotted = (n) => [24, 16, 8, 0].map((s) => (n >>> s) & 255).join('.');

// A dotted quad as an unsigned 32-bit number, or a message saying what is wrong.
function parseIp(s) {
  const parts = s.split('.');
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/u.test(p)))
    return { error: `“${s}” is not an IPv4 address like 192.168.1.10` };
  if (parts.some((p) => p.length > 1 && p.startsWith('0')))
    return { error: 'Leading zeros are ambiguous (some tools read them as octal)' };
  if (parts.some((p) => Number(p) > 255)) return { error: 'Each part of an address is 0 to 255' };
  return { n: parts.reduce((acc, p) => acc * 256 + Number(p), 0) };
}

// The prefix length of a netmask like 255.255.252.0, or -1 when the ones are not contiguous.
function maskPrefix(n) {
  const inv = ~n >>> 0;
  if ((inv & (inv + 1)) !== 0) return -1;
  let p = 32;
  for (let v = inv; v > 0; v >>>= 1) p--;
  return p;
}

// "a.b.c.d/nn", "a.b.c.d/m.m.m.m", "a.b.c.d m.m.m.m" or a bare address (then `fallback`).
function parseInput(text, fallback) {
  const [addr, rest, extra] = text
    .trim()
    .split(/\s*\/\s*|\s+/u)
    .filter((s) => s !== '');
  if (addr === undefined) return { error: 'Type an address like 192.168.1.10/24' };
  if (extra !== undefined) return { error: 'Use the form address/prefix, like 10.0.0.0/8' };
  const ip = parseIp(addr);
  if (ip.error) return ip;
  let p = fallback;
  if (rest !== undefined) {
    if (/^\d{1,2}$/u.test(rest)) p = Number(rest);
    else {
      const mask = parseIp(rest);
      if (mask.error) return { error: `“${rest}” is not a prefix (0–32) or a netmask` };
      p = maskPrefix(mask.n);
      if (p < 0) return { error: `${rest} is not a valid netmask: its 1 bits must come first` };
    }
    if (p > 32) return { error: 'The prefix is 0 to 32' };
  }
  return { n: ip.n, p };
}

function describe(n, p) {
  const mask = maskOf(p);
  const net = (n & mask) >>> 0;
  const bcast = (net | ~mask) >>> 0;
  const total = 2 ** (32 - p);
  const usable = p === 32 ? 1 : p === 31 ? 2 : total - 2;
  const first = p >= 31 ? net : net + 1;
  const last = p >= 31 ? bcast : bcast - 1;
  const kind =
    RANGES.find(([base, bits]) => (n & maskOf(bits)) >>> 0 === parseIp(base).n)?.[2] ?? 'Public';
  return { mask, net, bcast, total, usable, first, last, kind };
}

// Elements by id, typed loosely: each id is a known input, output, list or div.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const input = $('cidr');
const slider = $('prefix');
let saveTimer;
let msgTimer;

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function copyText(value) {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    // The clipboard API can be blocked in a frame; the older copy command often still works.
    const area = document.createElement('textarea');
    area.value = value;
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

function say(text, cls = '') {
  const msg = $('msg');
  msg.className = `msg ${cls}`.trim();
  msg.textContent = text;
}

function fact(label, value, note = '') {
  const dt = el('dt', '', label);
  const dd = el('dd');
  const btn = el('button', 'val', value);
  btn.type = 'button';
  btn.title = 'Copy';
  btn.addEventListener('click', async () => {
    const ok = await copyText(value);
    clearTimeout(msgTimer);
    say(ok ? `Copied ${value}` : 'The browser blocked copying here.', ok ? 'ok' : 'bad');
    msgTimer = setTimeout(update, 1500);
  });
  dd.append(btn);
  if (note) dd.append(el('small', '', note));
  return [dt, dd];
}

function bitsRow(label, n, p) {
  const row = el('div', 'brow');
  row.append(el('span', 'blabel', label));
  const code = el('code');
  const bin = n.toString(2).padStart(32, '0');
  for (let o = 0; o < 4; o++) {
    if (o) code.append('.');
    for (let i = o * 8; i < o * 8 + 8; i++) code.append(el('span', i < p ? 'net' : 'host', bin[i]));
  }
  row.append(code);
  return row;
}

function update() {
  const parsed = parseInput(input.value, Number(slider.value));
  const facts = $('facts');
  const bits = $('bits');
  if (parsed.error) {
    say(parsed.error, 'bad');
    facts.replaceChildren();
    bits.replaceChildren();
    return;
  }
  const { n, p } = parsed;
  slider.value = String(p);
  $('plen').textContent = `/${p}`;
  const d = describe(n, p);
  const count = (v) => v.toLocaleString('en-US');
  say(
    n === d.net || p >= 31
      ? `${dotted(d.net)}/${p} · ${d.kind}`
      : `${dotted(n)} is a host in ${dotted(d.net)}/${p} · ${d.kind}`,
    'ok',
  );
  facts.replaceChildren(
    ...fact('Network', `${dotted(d.net)}/${p}`),
    ...fact('Netmask', dotted(d.mask)),
    ...fact('Wildcard', dotted(~d.mask >>> 0)),
    ...(p >= 31
      ? fact('Broadcast', 'none', p === 31 ? 'point-to-point link (RFC 3021)' : 'a single address')
      : fact('Broadcast', dotted(d.bcast))),
    ...fact('First host', dotted(d.first)),
    ...fact('Last host', dotted(d.last)),
    ...fact('Usable hosts', count(d.usable), `of ${count(d.total)} addresses`),
  );
  bits.replaceChildren(bitsRow('Address', n, p), bitsRow('Netmask', d.mask, p));
}

// Moving the slider rewrites the prefix in the text.
slider.addEventListener('input', () => {
  const addr = input.value.trim().split(/\s*\/\s*|\s+/u)[0] || '192.168.1.10';
  input.value = `${addr}/${slider.value}`;
  update();
  save();
});
input.addEventListener('input', () => {
  update();
  save();
});

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage.set('cidr', input.value.slice(0, 200)).catch((err) => {
      dash.log('not saved:', err.code ?? err);
    });
  }, 1000);
}

let stored;
try {
  stored = await dash.storage.get('cidr');
} catch (err) {
  dash.log('could not read the address:', err.code ?? err);
}
const fromProps = (props) => String(props.network ?? '').trim() || '192.168.1.10/24';
input.value = typeof stored === 'string' && stored.trim() !== '' ? stored : fromProps(dash.props);
dash.onProps((props) => {
  input.value = fromProps(props);
  update();
});
update();
