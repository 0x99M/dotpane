// IPv4 and IPv6 subnet maths with 128-bit BigInts: facts for one CIDR, a split into equal
// subnets, and overlap, merge and longest-match lookup for a list. Inputs are kept in
// dash.storage.

const BITS = { 4: 32, 6: 128 };
const MAX_SPLIT_ROWS = 256;
const MAX_CSV_ROWS = 4096;
const MAX_LIST = 500;

const big = (n) => BigInt(n);
const ones = (bits) => (1n << big(bits)) - 1n;
const maskOf = (v, p) => ones(BITS[v]) ^ ones(BITS[v] - p);

function parseV4(s) {
  const parts = s.split('.');
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/u.test(p))) return null;
  if (parts.some((p) => Number(p) > 255 || (p.length > 1 && p.startsWith('0')))) return null;
  return parts.reduce((acc, p) => (acc << 8n) | big(p), 0n);
}

function parseV6(text) {
  let s = text.toLowerCase();
  if (!/^[0-9a-f:.]+$/u.test(s) || !s.includes(':')) return null;
  if (s.includes('.')) {
    const cut = s.lastIndexOf(':');
    const v4 = parseV4(s.slice(cut + 1));
    if (v4 === null) return null;
    s = `${s.slice(0, cut + 1)}${(v4 >> 16n).toString(16)}:${(v4 & 0xffffn).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const groups = (h) => (h === '' ? [] : h.split(':'));
  const head = groups(halves[0]);
  const tail = halves.length === 2 ? groups(halves[1]) : [];
  if ([...head, ...tail].some((g) => !/^[0-9a-f]{1,4}$/u.test(g))) return null;
  if (halves.length === 1 ? head.length !== 8 : head.length + tail.length > 7) return null;
  const all = [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail];
  return all.reduce((acc, g) => (acc << 16n) | big(`0x${g}`), 0n);
}

function parseAddr(s) {
  const v4 = parseV4(s);
  if (v4 !== null) return { v: 4, n: v4 };
  const v6 = parseV6(s);
  if (v6 !== null) return { v: 6, n: v6 };
  if (/^\d+\.\d+\.\d+\.\d+$/u.test(s) && /(^|\.)0\d/u.test(s))
    return { error: 'Leading zeros are ambiguous in IPv4 (some tools read them as octal)' };
  return { error: `“${s}” is not an IPv4 or IPv6 address` };
}

// The prefix of a contiguous IPv4 netmask, or -1.
function maskPrefix(n) {
  for (let p = 0; p <= 32; p++) if (maskOf(4, p) === n) return p;
  return -1;
}

// "addr/nn", "v4/netmask", "v4 netmask" or a bare address (then `fallback`, or a single host).
function parseCidr(text, fallback) {
  const [a, rest, extra] = text
    .trim()
    .split(/\s*\/\s*|\s+/u)
    .filter((s) => s !== '');
  if (a === undefined) return { error: 'Type a network like 10.0.0.0/16 or 2001:db8::/48' };
  if (extra !== undefined) return { error: 'Use the form address/prefix' };
  const addr = parseAddr(a);
  if (addr.error) return addr;
  const bits = BITS[addr.v];
  let p = fallback === undefined ? bits : Math.min(fallback, bits);
  if (rest !== undefined) {
    if (/^\d{1,3}$/u.test(rest)) p = Number(rest);
    else {
      const m = addr.v === 4 ? parseV4(rest) : null;
      p = m === null ? -1 : maskPrefix(m);
      if (p < 0) return { error: `“${rest}” is not a prefix length or a netmask` };
    }
    if (p > bits) return { error: `The prefix is 0 to ${bits} for IPv${addr.v}` };
  }
  return { v: addr.v, n: addr.n, p, bare: rest === undefined };
}

const netOf = (c) => c.n & maskOf(c.v, c.p);
const lastOf = (c) => netOf(c) | ones(BITS[c.v] - c.p);
const holds = (c, v, n) => c.v === v && (n & maskOf(c.v, c.p)) === netOf(c);

function dotted(n) {
  return [24n, 16n, 8n, 0n].map((s) => String((n >> s) & 255n)).join('.');
}

function groupsOf(n) {
  return Array.from({ length: 8 }, (_, i) => Number((n >> big(112 - 16 * i)) & 0xffffn));
}

// RFC 5952 text: lower case, no leading zeros, the longest run of zero groups as "::".
function compress6(n) {
  if (n >> 32n === 0xffffn) return `::ffff:${dotted(n & 0xffffffffn)}`;
  const g = groupsOf(n);
  let best = -1;
  let len = 1;
  for (let i = 0; i < 8;) {
    let j = i;
    while (j < 8 && g[j] === 0) j++;
    if (j - i > len) [best, len] = [i, j - i];
    i = j === i ? i + 1 : j;
  }
  const hex = g.map((x) => x.toString(16));
  if (best < 0) return hex.join(':');
  return `${hex.slice(0, best).join(':')}::${hex.slice(best + len).join(':')}`;
}

const expand6 = (n) =>
  groupsOf(n)
    .map((x) => x.toString(16).padStart(4, '0'))
    .join(':');
const fmt = (v, n) => (v === 4 ? dotted(n) : compress6(n));
const cidrText = (c) => `${fmt(c.v, netOf(c))}/${c.p}`;

// Special ranges, most specific first (IANA special-purpose address registries).
const KINDS = [
  ['255.255.255.255/32', 'Limited broadcast'],
  ['0.0.0.0/8', '“This network” (not routable)'],
  ['10.0.0.0/8', 'Private (RFC 1918)'],
  ['100.64.0.0/10', 'Shared carrier-grade NAT (RFC 6598)'],
  ['127.0.0.0/8', 'Loopback'],
  ['169.254.0.0/16', 'Link-local'],
  ['172.16.0.0/12', 'Private (RFC 1918)'],
  ['192.0.2.0/24', 'Documentation (TEST-NET-1)'],
  ['192.0.0.0/24', 'IETF protocol assignments'],
  ['192.168.0.0/16', 'Private (RFC 1918)'],
  ['198.18.0.0/15', 'Benchmark testing (RFC 2544)'],
  ['198.51.100.0/24', 'Documentation (TEST-NET-2)'],
  ['203.0.113.0/24', 'Documentation (TEST-NET-3)'],
  ['224.0.0.0/4', 'Multicast'],
  ['240.0.0.0/4', 'Reserved for future use'],
  ['::/128', 'Unspecified address'],
  ['::1/128', 'Loopback'],
  ['::ffff:0:0/96', 'IPv4-mapped address'],
  ['64:ff9b::/96', 'IPv4/IPv6 translation (NAT64)'],
  ['100::/64', 'Discard-only'],
  ['2001:db8::/32', 'Documentation'],
  ['2001::/32', 'Teredo tunnelling'],
  ['2002::/16', '6to4'],
  ['fc00::/7', 'Unique local (private)'],
  ['fe80::/10', 'Link-local'],
  ['ff00::/8', 'Multicast'],
  ['2000::/3', 'Global unicast (public)'],
].map(([c, label]) => [parseCidr(c), label]);

function kindOf(v, n) {
  const hit = KINDS.find(([c]) => holds(c, v, n));
  return hit ? hit[1] : v === 4 ? 'Public' : 'Reserved by IETF';
}

// The reverse DNS zone that covers the network (whole octets or nibbles).
function reverseZone(c) {
  const net = netOf(c);
  if (c.v === 4) {
    const k = Math.floor(c.p / 8);
    const octets = dotted(net).split('.').slice(0, k).reverse();
    return [...octets, 'in-addr.arpa'].join('.');
  }
  const nibbles = expand6(net)
    .replaceAll(':', '')
    .slice(0, Math.floor(c.p / 4));
  return [...[...nibbles].reverse(), 'ip6.arpa'].join('.');
}

const count = (n) => n.toLocaleString('en-US');
const power = (bits) =>
  bits > 40 ? `2^${bits} = ${count(1n << big(bits))}` : count(1n << big(bits));

function usable(v, p) {
  const total = 1n << big(BITS[v] - p);
  return v === 6 || p >= 31 ? total : total - 2n;
}

function hostRange(c) {
  const net = netOf(c);
  const last = lastOf(c);
  if (c.v === 6 || c.p >= 31) return [net, last];
  return [net + 1n, last - 1n];
}

// The fewest CIDRs that cover the addresses from `start` to `end`.
function rangeToCidrs(v, start, end) {
  const bits = BITS[v];
  const out = [];
  while (start <= end && out.length < MAX_LIST) {
    let h = 0;
    while (h < bits && ((start >> big(h)) & 1n) === 0n && start + (1n << big(h + 1)) - 1n <= end)
      h++;
    out.push({ v, n: start, p: bits - h });
    start += 1n << big(h);
  }
  return out;
}

function mergeAll(entries) {
  const out = [];
  for (const v of [4, 6]) {
    const spans = entries
      .filter((e) => e.v === v)
      .map((e) => [netOf(e), lastOf(e)])
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    const merged = [];
    for (const s of spans) {
      const top = merged[merged.length - 1];
      if (top && s[0] <= top[1] + 1n) {
        if (s[1] > top[1]) top[1] = s[1];
      } else merged.push([...s]);
    }
    for (const [a, b] of merged) out.push(...rangeToCidrs(v, a, b));
  }
  return out;
}

// The pane.
// Elements by id, typed loosely: each id is a known input, list, table body or div.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const pane = /** @type {HTMLElement} */ (document.querySelector('.pane'));
const SAMPLE_LIST = `10.0.0.0/16 vpc-main
10.0.0.0/24 public-a
10.0.1.0/24 public-b
10.0.1.128/25 load-balancers
10.1.0.0/16 vpc-staging
10.0.4.0/22 private-a
192.168.10.0/24 office
192.168.11.0/24 office-wifi
2001:db8:1::/48 v6-main
2001:db8:1:20::/64 v6-app`;
let state = { info: '', base: '', sub: 24, list: SAMPLE_LIST, find: '10.0.1.200' };
let saveTimer;

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function sum(text, cls = 'ok') {
  const s = $('sum');
  s.className = `sum ${cls}`;
  s.textContent = text;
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

function fact(label, value, note = '') {
  const dd = el('dd');
  const btn = el('button', 'val', value);
  btn.type = 'button';
  btn.title = `Copy ${value}`;
  btn.addEventListener('click', async () => {
    const ok = await copyText(value);
    sum(ok ? `Copied ${value}` : 'The browser blocked copying here.', ok ? 'ok' : 'bad');
  });
  dd.append(btn);
  if (note) dd.append(el('small', '', note));
  return [el('dt', '', label), dd];
}

function bitsView(c) {
  const box = $('bits');
  box.replaceChildren();
  const row = (label, chars, netCount, sep) => {
    const r = el('div', 'brow');
    const code = el('code');
    chars.forEach((ch, i) => {
      if (i && i % sep === 0) code.append(c.v === 4 ? '.' : ':');
      code.append(el('span', i < netCount ? 'net' : 'host', ch));
    });
    r.append(el('span', 'blabel', label), code);
    box.append(r);
  };
  if (c.v === 4) {
    row('Address', [...c.n.toString(2).padStart(32, '0')], c.p, 8);
    row('Netmask', [...maskOf(4, c.p).toString(2).padStart(32, '0')], c.p, 8);
  } else {
    row('Address', [...expand6(c.n).replaceAll(':', '')], Math.floor(c.p / 4), 4);
    row('Network', [...expand6(netOf(c)).replaceAll(':', '')], Math.floor(c.p / 4), 4);
  }
}

function drawInfo() {
  const input = $('cidr');
  const slider = $('prefix');
  const c = parseCidr(input.value, Number(slider.value));
  if (c.error) {
    sum(c.error, 'bad');
    $('facts').replaceChildren();
    $('bits').replaceChildren();
    return;
  }
  const bits = BITS[c.v];
  // A bare address takes the slider's prefix, or a usual one when the family just changed.
  if (c.bare) c.p = Number(slider.max) === bits ? Number(slider.value) : c.v === 6 ? 64 : 24;
  slider.max = String(bits);
  slider.value = String(c.p);
  $('plen').textContent = `/${c.p}`;
  const kind = kindOf(c.v, c.n);
  const net = netOf(c);
  sum(net === c.n ? `${cidrText(c)} · ${kind}` : `${fmt(c.v, c.n)} is in ${cidrText(c)} · ${kind}`);
  const [first, last] = hostRange(c);
  const rows = [...fact('Network', cidrText(c))];
  if (c.v === 4) {
    const mask = maskOf(4, c.p);
    rows.push(
      ...fact('Netmask', dotted(mask)),
      ...fact('Wildcard', dotted(ones(32) ^ mask)),
      ...(c.p >= 31
        ? fact('Broadcast', 'none', c.p === 31 ? 'point-to-point (RFC 3021)' : 'one address')
        : fact('Broadcast', dotted(lastOf(c)))),
      ...fact('First host', dotted(first)),
      ...fact('Last host', dotted(last)),
      ...fact('Usable hosts', count(usable(4, c.p)), `of ${power(32 - c.p)} addresses`),
      ...fact('As integer', String(c.n), `0x${c.n.toString(16).padStart(8, '0')}`),
      ...fact('IPv4-mapped', `::ffff:${dotted(c.n)}`),
    );
  } else {
    rows.push(
      ...fact('Address', compress6(c.n)),
      ...fact('Expanded', expand6(c.n)),
      ...fact('First', compress6(first)),
      ...fact('Last', compress6(last)),
      ...fact('Addresses', power(128 - c.p)),
    );
    if (c.p <= 64) rows.push(...fact('/64 networks', power(64 - c.p), 'the usual LAN size'));
  }
  rows.push(...fact('Type', kind), ...fact('Reverse zone', reverseZone(c)));
  $('facts').replaceChildren(...rows);
  bitsView(c);
}

function needToPrefix(v, need) {
  if (v === 4) {
    if (need <= 1) return 32;
    if (need === 2) return 31;
    return 32 - Math.ceil(Math.log2(need + 2));
  }
  return 128 - Math.ceil(Math.log2(Math.max(need, 1)));
}

let splitRows = [];
function drawSplit() {
  const note = $('split-note');
  const body = $('split-rows');
  body.replaceChildren();
  splitRows = [];
  note.className = 'note';
  const c = parseCidr($('base').value);
  if (c.error) {
    note.className = 'note bad';
    note.textContent = c.error;
    return sum('Split a network into equal subnets');
  }
  const bits = BITS[c.v];
  const q = Math.round(Number($('sub').value));
  if (!Number.isFinite(q) || q < c.p || q > bits) {
    note.className = 'note bad';
    note.textContent = `Pick a new prefix from /${c.p} to /${bits}.`;
    return sum(`${cidrText(c)} · ${power(bits - c.p)} addresses`);
  }
  const total = 1n << big(q - c.p);
  const each = usable(c.v, q);
  const kindText =
    c.v === 4 ? `${count(each)} usable hosts each` : `${power(bits - q)} addresses each`;
  sum(`${cidrText(c)} → ${count(total)} × /${q}`);
  note.textContent = `${count(total)} subnet${total === 1n ? '' : 's'} of /${q} · ${kindText}${total > big(MAX_SPLIT_ROWS) ? ` · showing the first ${MAX_SPLIT_ROWS}` : ''}${netOf(c) === c.n ? '' : ` · host bits ignored`}`;
  pane.classList.toggle('v6', c.v === 6);
  const step = 1n << big(bits - q);
  const shown = total < big(MAX_CSV_ROWS) ? Number(total) : MAX_CSV_ROWS;
  for (let i = 0; i < shown; i++) {
    const sub = { v: c.v, n: netOf(c) + big(i) * step, p: q };
    const [first, last] = hostRange(sub);
    const row = [cidrText(sub), fmt(c.v, first), fmt(c.v, last)];
    if (c.v === 4) row.push(q >= 31 ? '' : dotted(lastOf(sub)));
    splitRows.push(row);
    if (i >= MAX_SPLIT_ROWS) continue;
    const tr = el('tr');
    tr.append(el('td', 'num', String(i + 1)), ...row.map((t) => el('td', '', t || '—')));
    body.append(tr);
  }
}

function parseList(text) {
  const entries = [];
  const problems = [];
  text.split('\n').forEach((raw, i) => {
    const line = raw.replace(/#.*/u, '').trim();
    if (line === '' || entries.length >= MAX_LIST) return;
    const [cidr, ...name] = line.split(/\s+/u);
    const c = parseCidr(cidr);
    if (c.error) return void problems.push(`Line ${i + 1}: ${c.error}`);
    if (netOf(c) !== c.n)
      problems.push(`Line ${i + 1}: ${cidr} has host bits set; read as ${cidrText(c)}`);
    entries.push({ ...c, name: name.join(' '), line: i + 1 });
  });
  return { entries, problems };
}

function section(report, title, items, cls = '') {
  report.append(el('h3', '', title));
  const ul = el('ul', cls);
  for (const item of items) ul.append(typeof item === 'string' ? el('li', '', item) : item);
  if (items.length) report.append(ul);
}

function drawLists() {
  const report = $('report');
  report.replaceChildren();
  const { entries, problems } = parseList($('list').value);
  const label = (e) => `${cidrText(e)}${e.name ? ` (${e.name})` : ''}`;
  if (problems.length) section(report, `Check ${problems.length}`, problems, 'warn');

  const overlaps = [];
  for (let i = 0; i < entries.length; i++)
    for (let j = i + 1; j < entries.length; j++) {
      const [a, b] = [entries[i], entries[j]];
      if (a.v !== b.v) continue;
      if (a.p === b.p && netOf(a) === netOf(b))
        overlaps.push(`${label(a)} is listed again on line ${b.line}`);
      else if (a.p <= b.p && holds(a, b.v, netOf(b)))
        overlaps.push(`${label(a)} contains ${label(b)}`);
      else if (b.p < a.p && holds(b, a.v, netOf(a)))
        overlaps.push(`${label(b)} contains ${label(a)}`);
    }
  section(
    report,
    overlaps.length
      ? `${overlaps.length} overlap${overlaps.length === 1 ? '' : 's'}`
      : `No overlaps among ${entries.length} network${entries.length === 1 ? '' : 's'}`,
    overlaps.slice(0, 200),
  );

  const merged = mergeAll(entries);
  section(
    report,
    `Merged: ${merged.length} CIDR${merged.length === 1 ? '' : 's'} cover the same addresses`,
    merged.map(cidrText),
    'mono',
  );

  const findText = $('find').value.trim();
  if (findText !== '') {
    const addr = parseAddr(findText);
    if (addr.error) section(report, addr.error, []);
    else {
      const hits = entries.filter((e) => holds(e, addr.v, addr.n)).sort((a, b) => b.p - a.p);
      const items = hits.map((e, i) => {
        const li = el('li', i === 0 ? 'best' : '', label(e));
        if (i === 0) li.append(el('small', '', ' longest match'));
        return li;
      });
      section(
        report,
        hits.length
          ? `${fmt(addr.v, addr.n)} is in ${hits.length} network${hits.length === 1 ? '' : 's'}`
          : `${fmt(addr.v, addr.n)} is in none of them`,
        items,
      );
    }
  }
  sum(
    `${entries.length} network${entries.length === 1 ? '' : 's'} · ${overlaps.length} overlap${overlaps.length === 1 ? '' : 's'}`,
    overlaps.length || problems.length ? 'bad' : 'ok',
  );
}

function draw() {
  const tab = pane.dataset.tab;
  if (tab === 'info') drawInfo();
  else if (tab === 'split') drawSplit();
  else drawLists();
}

function setTab(tab) {
  pane.dataset.tab = tab;
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
  draw();
}

function saveSoon() {
  state = {
    info: $('cidr').value.slice(0, 200),
    base: $('base').value.slice(0, 200),
    sub: Number($('sub').value) || 24,
    list: $('list').value.slice(0, 20000),
    find: $('find').value.slice(0, 200),
  };
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage.set('state', state).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function changed() {
  draw();
  saveSoon();
}

for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => setTab(t.dataset.tab));
$('prefix').addEventListener('input', () => {
  const addr =
    $('cidr')
      .value.trim()
      .split(/\s*\/\s*|\s+/u)[0] || '10.0.0.0';
  $('cidr').value = `${addr}/${$('prefix').value}`;
  changed();
});
for (const id of ['cidr', 'base', 'sub', 'list', 'find']) $(id).addEventListener('input', changed);
$('need').addEventListener('input', () => {
  const c = parseCidr($('base').value);
  const need = Math.round(Number($('need').value));
  if (c.error || !(need >= 1)) return;
  const q = needToPrefix(c.v, need);
  if (q < c.p) {
    $('split-note').className = 'note bad';
    $('split-note').textContent = `A /${c.p} holds at most ${count(usable(c.v, c.p))} hosts.`;
    return;
  }
  $('sub').value = String(q);
  changed();
});
$('copy-split').addEventListener('click', async () => {
  if (splitRows.length === 0) return;
  const v6 = splitRows[0].length === 3;
  const head = v6 ? 'subnet,first,last' : 'subnet,first_host,last_host,broadcast';
  const ok = await copyText([head, ...splitRows.map((r) => r.join(','))].join('\n'));
  sum(
    ok ? `Copied ${splitRows.length} rows as CSV` : 'The browser blocked copying here.',
    ok ? 'ok' : 'bad',
  );
});

function fill(props) {
  const net = String(props.network ?? '').trim() || '10.0.0.0/16';
  $('cidr').value = state.info || net;
  $('base').value = state.base || net;
  $('sub').value = String(state.sub);
  $('list').value = state.list;
  $('find').value = state.find;
}

/** @type {any} */
let stored;
try {
  stored = await dash.storage.get('state');
} catch (err) {
  dash.log('could not read the inputs:', err.code ?? err);
}
if (stored && typeof stored === 'object')
  for (const k of Object.keys(state))
    if (typeof stored[k] === typeof state[k]) state[k] = stored[k];
fill(dash.props);
const TABS = { Info: 'info', Split: 'split', Lists: 'lists' };
setTab(TABS[String(dash.props.tab)] ?? 'info');
dash.onProps((props) => {
  state.info = '';
  state.base = '';
  fill(props);
  setTab(TABS[String(props.tab)] ?? 'info');
});
