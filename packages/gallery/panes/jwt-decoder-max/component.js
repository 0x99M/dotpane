// Decodes a JSON Web Token with a live expiry countdown and a table of claims, checks its
// signature with Web Crypto (HMAC secret, PEM or JWK public key), and keeps the claims of decoded
// tokens in dash.storage. The token, its signature, secrets and keys are never stored or sent.

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const pane = /** @type {HTMLElement} */ (document.querySelector('.pane'));
const input = $('token');
const SAMPLE_SECRET = 'dotpane-demo';
const MAX_HISTORY = 20;
// Web Crypto, the browser's own (window.crypto, not Node's).
const subtle = () => window.crypto.subtle;
let keepHistory = dash.props.history !== false;
/** @type {{ header: any, payload: any, parts: string[] } | null} */
let current = null;
let sampleToken = '';
let tick;
let typing;
let historySave;
/** @type {any[]} */
let history = [];
let clearArmed = false;

const MEANING = {
  alg: 'Signing algorithm',
  typ: 'Token type',
  kid: 'Key ID: which key signed it',
  cty: 'Content type of the payload',
  jku: 'URL of the signing key set',
  x5t: 'Certificate thumbprint',
  iss: 'Issuer: who made the token',
  sub: 'Subject: who the token is about',
  aud: 'Audience: who should accept it',
  exp: 'Expires at',
  nbf: 'Not valid before',
  iat: 'Issued at',
  jti: 'Token ID, unique per token',
  azp: 'Authorized party: the client it was issued to',
  client_id: 'Client the token was issued to',
  scope: 'Scopes granted',
  scp: 'Scopes granted',
  roles: 'Roles of the subject',
  groups: 'Groups of the subject',
  nonce: 'Value tying the token to a sign-in request',
  auth_time: 'When the user signed in',
  sid: 'Session ID',
  amr: 'How the user signed in',
  acr: 'Strength of the sign-in',
  at_hash: 'Hash of the access token',
  c_hash: 'Hash of the authorization code',
  email: 'Email address',
  email_verified: 'Whether the email was verified',
  name: 'Full name',
  given_name: 'First name',
  family_name: 'Last name',
  preferred_username: 'Username',
  picture: 'Profile picture URL',
  locale: 'Language and region',
  updated_at: 'Profile last changed',
  tid: 'Tenant ID',
  oid: 'Object ID of the user',
  org_id: 'Organization ID',
};
const TIME_CLAIMS = new Set(['exp', 'nbf', 'iat', 'auth_time', 'updated_at']);
const ALGS = {
  HS256: { kind: 'hmac', hash: 'SHA-256' },
  HS384: { kind: 'hmac', hash: 'SHA-384' },
  HS512: { kind: 'hmac', hash: 'SHA-512' },
  RS256: { kind: 'key', name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
  RS384: { kind: 'key', name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-384' },
  RS512: { kind: 'key', name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-512' },
  PS256: { kind: 'key', name: 'RSA-PSS', hash: 'SHA-256', salt: 32 },
  PS384: { kind: 'key', name: 'RSA-PSS', hash: 'SHA-384', salt: 48 },
  PS512: { kind: 'key', name: 'RSA-PSS', hash: 'SHA-512', salt: 64 },
  ES256: { kind: 'key', name: 'ECDSA', hash: 'SHA-256', curve: 'P-256' },
  ES384: { kind: 'key', name: 'ECDSA', hash: 'SHA-384', curve: 'P-384' },
  ES512: { kind: 'key', name: 'ECDSA', hash: 'SHA-512', curve: 'P-521' },
  EdDSA: { kind: 'key', name: 'Ed25519' },
  Ed25519: { kind: 'key', name: 'Ed25519' },
};

const el = (tag, cls = '', text = '') => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
};

function bytesToB64url(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

function b64ToBytes(text) {
  const b64 = text.replace(/\s+/gu, '').replaceAll('-', '+').replaceAll('_', '/');
  if (!/^[A-Za-z0-9+/]*=*$/u.test(b64)) throw new Error('not Base64');
  const bin = atob(
    b64.replace(/=+$/u, '') + '='.repeat((4 - (b64.replace(/=+$/u, '').length % 4)) % 4),
  );
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function sign(secret, data) {
  const key = await subtle().importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return new Uint8Array(await subtle().sign('HMAC', key, new TextEncoder().encode(data)));
}

// A sample token signed with SAMPLE_SECRET, so the Verify tab has something to check.
async function makeSample() {
  const now = Math.floor(Date.now() / 1000);
  const enc = (o) => bytesToB64url(new TextEncoder().encode(JSON.stringify(o)));
  const head = enc({ alg: 'HS256', typ: 'JWT', kid: 'demo-1' });
  const body = enc({
    iss: 'https://auth.example.com/',
    sub: 'user_8f2c',
    aud: ['dotpane-demo', 'https://api.example.com'],
    azp: 'dotpane-web',
    scope: 'openid profile email',
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    email_verified: true,
    auth_time: now - 5400,
    iat: now - 3600,
    nbf: now - 3600,
    exp: now + 3 * 3600,
    jti: 'a8c1e0d2-5b7f-4e3a-9c61-0f2d4b8e7a15',
  });
  let sig = 'c2FtcGxl';
  try {
    sig = bytesToB64url(await sign(SAMPLE_SECRET, `${head}.${body}`));
  } catch {
    // Without Web Crypto the sample still decodes; it just does not verify.
  }
  return `${head}.${body}.${sig}`;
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
      if (!/^[A-Za-z0-9_-]*$/u.test(part)) throw new Error('bad');
      text = new TextDecoder('utf-8', { fatal: true }).decode(b64ToBytes(part));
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
  return {
    header,
    payload:
      payload !== null && typeof payload === 'object' && !Array.isArray(payload)
        ? payload
        : { value: payload },
    parts,
  };
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function dur(seconds, exact = false) {
  let s = Math.max(0, Math.floor(Math.abs(seconds)));
  const d = Math.floor(s / 86400);
  s -= d * 86400;
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  s -= m * 60;
  if (exact) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${d > 0 ? `${d}d ` : ''}${pad(h)}:${pad(m)}:${pad(s)}`;
  }
  if (d >= 2) return `${d} d`;
  if (d === 1) return `${24 + h} h`;
  if (h > 0) return m > 0 ? `${h} h ${m} min` : `${h} h`;
  if (m > 0) return `${m} min`;
  return `${s} s`;
}

const rel = (epoch) => {
  const diff = epoch - Date.now() / 1000;
  return diff >= 0 ? `in ${dur(diff)}` : `${dur(diff)} ago`;
};
const dateText = (epoch) => new Date(epoch * 1000).toLocaleString();

// The countdown, the lifetime bar and the status line, redrawn every second.
function drawLife() {
  clearTimeout(tick);
  const status = $('status');
  if (!current) {
    $('countdown').textContent = '';
    $('span').textContent = '';
    $('fill').style.width = '0';
    return;
  }
  const { header, payload } = current;
  const now = Date.now() / 1000;
  const alg = typeof header.alg === 'string' ? header.alg : 'no alg';
  let text;
  let cls;
  if (isNum(payload.nbf) && payload.nbf > now) {
    text = `Valid in ${dur(payload.nbf - now, true)}`;
    cls = 'warn';
  } else if (isNum(payload.exp)) {
    text =
      payload.exp > now
        ? `Expires in ${dur(payload.exp - now, true)}`
        : `Expired ${dur(now - payload.exp)} ago`;
    cls = payload.exp > now ? (payload.exp - now < 300 ? 'warn' : 'ok') : 'bad';
  } else {
    text = 'No expiry';
    cls = 'warn';
  }
  $('countdown').textContent = text;
  $('countdown').className = `countdown ${cls}`;
  status.className = 'status';
  status.textContent = `${alg}${typeof header.typ === 'string' ? ` · ${header.typ}` : ''}${typeof payload.iss === 'string' ? ` · ${payload.iss}` : ''}`;
  const start = isNum(payload.nbf) ? payload.nbf : payload.iat;
  if (isNum(start) && isNum(payload.exp) && payload.exp > start) {
    const used = Math.min(1, Math.max(0, (now - start) / (payload.exp - start)));
    $('fill').style.width = `${(used * 100).toFixed(1)}%`;
    $('fill').className = cls;
    $('span').textContent =
      `${Math.round(used * 100)}% of a ${dur(payload.exp - start)} lifetime used`;
  } else {
    $('fill').style.width = '0';
    $('span').textContent = isNum(payload.exp) ? 'No issue time, so no lifetime bar' : '';
  }
  tick = setTimeout(drawLife, 1000 - (Date.now() % 1000) + 5);
}

function valueText(key, v) {
  if (v === null) return 'null';
  if (Array.isArray(v) && v.every((x) => typeof x !== 'object')) return v.map(String).join(', ');
  if (typeof v === 'object') {
    const s = JSON.stringify(v);
    return s.length > 200 ? `${s.slice(0, 199)}…` : s;
  }
  return String(v);
}

function claimRow(key, v, now) {
  const tr = document.createElement('tr');
  const k = el('td');
  k.append(el('code', '', key));
  const val = el('td', 'val');
  if (TIME_CLAIMS.has(key) && isNum(v)) {
    val.append(
      el('span', '', dateText(v)),
      el('small', `rel ${key === 'exp' && v < now ? 'bad' : ''}`, rel(v)),
    );
  } else val.textContent = valueText(key, v);
  val.title = val.textContent;
  tr.append(k, val, el('td', 'muted', MEANING[key] ?? ''));
  return tr;
}

function drawClaims() {
  const rows = $('rows');
  rows.replaceChildren();
  if (!current) return;
  const now = Date.now() / 1000;
  const group = (label) => {
    const tr = el('tr', 'group');
    const th = el('th', '', label);
    th.colSpan = 3;
    tr.append(th);
    rows.append(tr);
  };
  group('Header');
  for (const [k, v] of Object.entries(current.header)) rows.append(claimRow(k, v, now));
  group('Payload');
  const entries = Object.entries(current.payload);
  if (entries.length === 0) rows.append(claimRow('(none)', 'The payload is an empty object', now));
  for (const [k, v] of entries) rows.append(claimRow(k, v, now));
}

function jsonView(pre, value) {
  const text = JSON.stringify(value, null, 2) ?? String(value);
  const re =
    /("(?:[^"\\]|\\.)*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b/gu;
  const nodes = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    nodes.push(el('span', m[1] ? (m[2] ? 'k' : 's') : m[3] ? 'n' : 'b', m[1] ?? m[0]));
    if (m[2]) nodes.push(m[2]);
    last = m.index + m[0].length;
  }
  nodes.push(text.slice(last));
  pre.replaceChildren(...nodes);
}

function drawJson() {
  if (!current) {
    $('header').replaceChildren();
    $('payload').replaceChildren();
    $('sig').textContent = '';
    return;
  }
  jsonView($('header'), current.header);
  jsonView($('payload'), current.payload);
  let n;
  try {
    n = b64ToBytes(current.parts[2]).length;
  } catch {
    n = -1;
  }
  $('sig').textContent =
    n < 0 ? 'Signature is not valid Base64url' : n === 0 ? 'No signature' : `Signature: ${n} bytes`;
}

function drawVerifyForm() {
  const alg = current && typeof current.header.alg === 'string' ? current.header.alg : '';
  const spec = ALGS[alg];
  $('v-hmac').hidden = !spec || spec.kind !== 'hmac';
  $('pubkey').hidden = !spec || spec.kind !== 'key';
  $('verify').disabled = !spec;
  $('v-result').textContent = '';
  $('v-result').className = 'result';
  if (!current) $('v-alg').textContent = 'Paste a token to check its signature.';
  else if (alg === 'none')
    $('v-alg').textContent =
      'This token says alg “none”: it is not signed, so anyone could have written it.';
  else if (!spec)
    $('v-alg').textContent = `“${alg || 'no alg'}” is not an algorithm this pane can check.`;
  else
    $('v-alg').textContent =
      spec.kind === 'hmac'
        ? `${alg}: HMAC with ${spec.hash}. Enter the shared secret.${input.value.trim() === sampleToken ? ` The sample is signed with “${SAMPLE_SECRET}”.` : ''}`
        : `${alg}: paste the issuer's public key.${typeof current.header.kid === 'string' ? ` The token names key “${current.header.kid}”.` : ''}`;
}

async function importKey(spec, text, kid) {
  const params =
    spec.name === 'ECDSA'
      ? { name: 'ECDSA', namedCurve: spec.curve }
      : spec.name === 'Ed25519'
        ? { name: 'Ed25519' }
        : { name: spec.name, hash: spec.hash };
  const trimmed = text.trim();
  if (trimmed.startsWith('{')) {
    let jwk;
    try {
      jwk = JSON.parse(trimmed);
    } catch {
      throw new Error('The key looks like JSON but does not parse');
    }
    if (Array.isArray(jwk.keys)) {
      const found =
        jwk.keys.find((k) => k && k.kid === kid) ?? (jwk.keys.length === 1 ? jwk.keys[0] : null);
      if (!found)
        throw new Error(
          kid
            ? `No key in the set has kid “${kid}”`
            : 'The set has several keys and the token names none',
        );
      jwk = found;
    }
    const clean = { ...jwk };
    delete clean.alg;
    delete clean.use;
    delete clean.key_ops;
    return subtle().importKey('jwk', clean, params, false, ['verify']);
  }
  const pem = /-----BEGIN PUBLIC KEY-----([\s\S]+?)-----END PUBLIC KEY-----/u.exec(trimmed);
  if (!pem) {
    if (/BEGIN (RSA PUBLIC KEY|CERTIFICATE)/u.test(trimmed))
      throw new Error(
        'Paste a “BEGIN PUBLIC KEY” PEM or a JWK; certificates and PKCS#1 keys are not read',
      );
    throw new Error('Paste a PEM public key or a JWK');
  }
  return subtle().importKey('spki', b64ToBytes(pem[1]), params, false, ['verify']);
}

async function verify() {
  if (!current) return;
  const result = $('v-result');
  const spec = ALGS[current.header.alg];
  if (!spec) return;
  result.className = 'result';
  result.textContent = 'Checking…';
  try {
    const data = new TextEncoder().encode(`${current.parts[0]}.${current.parts[1]}`);
    const sig = b64ToBytes(current.parts[2]);
    let ok;
    if (spec.kind === 'hmac') {
      const raw = $('secret').value;
      if (raw === '') throw new Error('Enter the shared secret');
      const bytes = $('b64').checked ? b64ToBytes(raw) : new TextEncoder().encode(raw);
      const key = await subtle().importKey('raw', bytes, { name: 'HMAC', hash: spec.hash }, false, [
        'verify',
      ]);
      ok = await subtle().verify('HMAC', key, sig, data);
    } else {
      if ($('pubkey').value.trim() === '') throw new Error('Paste the public key');
      const key = await importKey(spec, $('pubkey').value, current.header.kid);
      const algo =
        spec.name === 'RSA-PSS'
          ? { name: 'RSA-PSS', saltLength: spec.salt }
          : spec.name === 'ECDSA'
            ? { name: 'ECDSA', hash: spec.hash }
            : { name: spec.name };
      ok = await subtle().verify(algo, key, sig, data);
    }
    result.className = `result ${ok ? 'ok' : 'bad'}`;
    result.textContent = ok ? 'Signature is valid' : 'Signature does not match this key';
  } catch (err) {
    result.className = 'result bad';
    result.textContent =
      err instanceof Error && err.message && !/^[A-Z][a-z]+Error$/u.test(err.name)
        ? err.message
        : `The key could not be used (${err?.name ?? 'error'})`;
    if (err?.name === 'NotSupportedError')
      result.textContent = 'This browser cannot check this algorithm';
  }
}

// History: claims of tokens you paste, keyed by a SHA-256 of the token so each is kept once.
async function remember() {
  if (!keepHistory || !current || input.value.trim() === sampleToken) return;
  let id;
  try {
    const digest = await subtle().digest('SHA-256', new TextEncoder().encode(input.value.trim()));
    id = [...new Uint8Array(digest).slice(0, 8)]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return;
  }
  let claims = JSON.stringify(current.payload);
  if (claims.length > 4000) claims = JSON.stringify({ note: 'Claims too long to keep' });
  const entry = { id, at: Date.now(), alg: String(current.header.alg ?? ''), claims };
  history = [entry, ...history.filter((h) => h.id !== id)].slice(0, MAX_HISTORY);
  try {
    await dash.storage.set('history', history);
  } catch (err) {
    dash.log('history not saved:', err.code ?? err);
  }
  drawHistory();
}

function drawHistory() {
  const list = $('history');
  list.replaceChildren();
  $('h-sum').textContent = !keepHistory
    ? 'History is off in this pane’s settings.'
    : history.length === 0
      ? 'Tokens you paste are listed here (claims only).'
      : `${history.length} token${history.length === 1 ? '' : 's'}, newest first`;
  $('clear').hidden = history.length === 0;
  const now = Date.now() / 1000;
  for (const h of history) {
    let claims = {};
    try {
      claims = JSON.parse(h.claims) ?? {};
    } catch {
      claims = {};
    }
    const li = el('li');
    const head = el('div', 'h-head');
    const who =
      [claims.sub, claims.email, claims.iss].filter((x) => typeof x === 'string')[0] ??
      'Token without a subject';
    head.append(el('b', '', who));
    const state = isNum(claims.exp)
      ? claims.exp > now
        ? `expires ${rel(claims.exp)}`
        : `expired ${rel(claims.exp)}`
      : 'no expiry';
    head.append(
      el(
        'span',
        `muted ${isNum(claims.exp) && claims.exp <= now ? 'bad' : ''}`,
        `${h.alg || 'no alg'} · ${state}`,
      ),
    );
    const show = el('button', 'quiet small', 'Claims');
    show.type = 'button';
    const remove = el('button', 'quiet small', 'Remove');
    remove.type = 'button';
    remove.setAttribute('aria-label', `Remove ${who}`);
    head.append(show, remove);
    const pre = el('pre', 'json');
    pre.hidden = true;
    show.addEventListener('click', () => {
      if (pre.hidden) jsonView(pre, claims);
      pre.hidden = !pre.hidden;
    });
    remove.addEventListener('click', async () => {
      history = history.filter((x) => x.id !== h.id);
      await dash.storage
        .set('history', history)
        .catch((err) => dash.log('not saved:', err.code ?? err));
      drawHistory();
    });
    li.append(head, el('small', 'muted', `Decoded ${new Date(h.at).toLocaleString()}`), pre);
    list.append(li);
  }
}

function render() {
  try {
    current = decode(input.value);
  } catch (err) {
    current = null;
    $('status').className = 'status bad';
    $('status').textContent = err.message;
  }
  drawLife();
  drawClaims();
  drawJson();
  drawVerifyForm();
  clearTimeout(historySave);
  if (current) historySave = setTimeout(remember, 1500);
}

function setTab(tab) {
  pane.dataset.tab = tab;
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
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

for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => setTab(t.dataset.tab));
input.addEventListener('input', () => {
  clearTimeout(typing);
  typing = setTimeout(render, 150);
});
$('verify').addEventListener('click', verify);
$('secret').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') verify();
});
$('copy-payload').addEventListener('click', async () => {
  if (!current) return;
  const ok = await copyText(JSON.stringify(current.payload, null, 2));
  $('copy-payload').textContent = ok ? 'Copied' : 'Copy failed';
  setTimeout(() => ($('copy-payload').textContent = 'Copy payload'), 1500);
});
$('clear').addEventListener('click', async () => {
  if (!clearArmed) {
    clearArmed = true;
    $('clear').textContent = 'Sure? Clear all';
    setTimeout(() => {
      clearArmed = false;
      $('clear').textContent = 'Clear history';
    }, 3000);
    return;
  }
  clearArmed = false;
  $('clear').textContent = 'Clear history';
  history = [];
  await dash.storage.remove('history').catch((err) => dash.log('not cleared:', err.code ?? err));
  drawHistory();
});
dash.onProps((props) => {
  keepHistory = props.history !== false;
  drawHistory();
});

try {
  const stored = await dash.storage.get('history');
  if (Array.isArray(stored))
    history = stored.filter((h) => h && typeof h.id === 'string' && typeof h.claims === 'string');
} catch (err) {
  dash.log('could not read the history:', err.code ?? err);
}
setTab(String(dash.props.tab ?? 'Claims').toLowerCase());
sampleToken = await makeSample();
input.value = sampleToken;
render();
drawHistory();
