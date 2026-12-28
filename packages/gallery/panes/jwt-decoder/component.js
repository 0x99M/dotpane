// Decodes a JSON Web Token in the browser: the Base64url header and payload become indented JSON,
// and the iat, nbf and exp claims become readable times. The token is never saved or sent.

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const input = $('token');
const status = $('status');
let timesAs = String(dash.props.times ?? 'Relative');
let timer;

function b64urlEncode(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

function b64urlDecode(part) {
  if (!/^[A-Za-z0-9_-]*$/u.test(part)) throw new Error('not Base64url');
  const b64 = part.replaceAll('-', '+').replaceAll('_', '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

// A sample token, built here so the pane shows something before you paste one.
function sample() {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'HS256', typ: 'JWT' };
  const payload = {
    sub: 'user_8f2c',
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    iss: 'https://auth.example.com/',
    aud: 'dotpane-demo',
    iat: now - 3600,
    exp: now + 3600 * 5,
  };
  return [
    b64urlEncode(JSON.stringify(header)),
    b64urlEncode(JSON.stringify(payload)),
    'c2FtcGxl',
  ].join('.');
}

/** @returns {{ header: any, payload: any, parts: string[] }} */
function decode(raw) {
  const token = raw.trim().replace(/^bearer\s+/iu, '');
  if (token === '') throw new Error('Paste a JWT to decode it');
  const parts = token.split('.');
  if (parts.length === 5)
    throw new Error('This is an encrypted token (JWE): its claims cannot be read without the key');
  if (parts.length !== 3)
    throw new Error(`A JWT has 3 parts separated by dots; this one has ${parts.length}`);
  const read = (part, what) => {
    let text;
    try {
      text = b64urlDecode(part);
    } catch {
      throw new Error(`The ${what} is not valid Base64url`);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`The ${what} decodes, but it is not JSON`);
    }
  };
  const header = read(parts[0], 'header');
  const payload = read(parts[1], 'payload');
  if (header === null || typeof header !== 'object' || Array.isArray(header))
    throw new Error('The header must be a JSON object');
  return { header, payload, parts };
}

function ago(seconds) {
  const s = Math.abs(seconds);
  const [n, unit] =
    s < 60
      ? [Math.round(s), 's']
      : s < 3600
        ? [Math.round(s / 60), 'min']
        : s < 86400 * 2
          ? [Math.round(s / 3600), 'h']
          : [Math.round(s / 86400), 'd'];
  return `${n} ${unit}`;
}

function when(epoch) {
  if (timesAs === 'UTC') return new Date(epoch * 1000).toISOString().replace('.000Z', 'Z');
  if (timesAs === 'Local date') return new Date(epoch * 1000).toLocaleString();
  const diff = epoch - Date.now() / 1000;
  return diff >= 0 ? `in ${ago(diff)}` : `${ago(diff)} ago`;
}

// Indented JSON with keys, strings and numbers in their own colours, built as DOM nodes.
function jsonView(pre, value) {
  const text = JSON.stringify(value, null, 2) ?? String(value);
  const token =
    /("(?:[^"\\]|\\.)*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b/gu;
  const nodes = [];
  let last = 0;
  for (const m of text.matchAll(token)) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    const span = document.createElement('span');
    span.className = m[1] ? (m[2] ? 'k' : 's') : m[3] ? 'n' : 'b';
    span.textContent = m[1] ?? m[0];
    nodes.push(span);
    if (m[2]) nodes.push(m[2]);
    last = m.index + m[0].length;
  }
  nodes.push(text.slice(last));
  pre.replaceChildren(...nodes);
}

function timeRow(label, value, cls = '') {
  const li = document.createElement('li');
  if (cls) li.className = cls;
  const b = document.createElement('b');
  b.textContent = label;
  li.append(b, ` ${value}`);
  return li;
}

function render() {
  const times = $('times');
  times.replaceChildren();
  let decoded;
  try {
    decoded = decode(input.value);
  } catch (err) {
    status.className = 'status bad';
    status.textContent = err.message;
    $('header').replaceChildren();
    $('payload').replaceChildren();
    return;
  }
  const { header, payload } = decoded;
  jsonView($('header'), header);
  jsonView($('payload'), payload);
  const now = Date.now() / 1000;
  const p = payload !== null && typeof payload === 'object' ? payload : {};
  const num = (v) => typeof v === 'number' && Number.isFinite(v);
  if (num(p.iat)) times.append(timeRow('Issued', when(p.iat)));
  if (num(p.nbf)) times.append(timeRow('Valid from', when(p.nbf), p.nbf > now ? 'warn' : ''));
  if (num(p.exp))
    times.append(
      timeRow(p.exp < now ? 'Expired' : 'Expires', when(p.exp), p.exp < now ? 'bad' : 'ok'),
    );
  const alg = typeof header.alg === 'string' ? header.alg : 'no alg';
  let state = 'no expiry';
  if (num(p.exp)) state = p.exp < now ? 'expired' : 'not expired';
  if (num(p.nbf) && p.nbf > now) state = 'not valid yet';
  status.className = `status ${state === 'expired' || state === 'not valid yet' ? 'bad' : 'ok'}`;
  status.textContent = `${alg}${header.typ ? ` · ${header.typ}` : ''} · ${state} · signature not checked`;
}

input.addEventListener('input', () => {
  clearTimeout(timer);
  timer = setTimeout(render, 150);
});
dash.onProps((props) => {
  timesAs = String(props.times ?? 'Relative');
  render();
});
input.value = sample();
render();
