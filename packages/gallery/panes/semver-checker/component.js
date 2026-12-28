// Checks a version against an npm-style semver range, shows the range as plain comparators
// and says why it matches or not. The last pair is kept in dash.storage.

// Semantic Versioning 2.0.0 with npm's range rules (as node-semver reads them).
const NUM = '0|[1-9]\\d*';
const PRE_ID = '(?:0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*)';
const VERSION = new RegExp(
  `^[v=]*\\s*(${NUM})\\.(${NUM})\\.(${NUM})(?:-(${PRE_ID}(?:\\.${PRE_ID})*))?(?:\\+([0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*))?$`,
  'u',
);
const XR = '(?:0|[1-9]\\d*|[xX*])';
const PARTIAL = new RegExp(
  `^[v=]*\\s*(${XR})(?:\\.(${XR})(?:\\.(${XR})(?:-(${PRE_ID}(?:\\.${PRE_ID})*))?(?:\\+[0-9A-Za-z.-]+)?)?)?$`,
  'u',
);

// { major, minor, patch, pre: [ids], build, raw } or null.
function parse(text) {
  const m = VERSION.exec(String(text).trim());
  if (!m) return null;
  const pre = m[4] ? m[4].split('.').map((id) => (/^\d+$/u.test(id) ? Number(id) : id)) : [];
  return { major: +m[1], minor: +m[2], patch: +m[3], pre, build: m[5] ?? '' };
}

function str(v) {
  return `${v.major}.${v.minor}.${v.patch}${v.pre.length ? `-${v.pre.join('.')}` : ''}`;
}

const cmpNum = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
function compareMain(a, b) {
  return cmpNum(a.major, b.major) || cmpNum(a.minor, b.minor) || cmpNum(a.patch, b.patch);
}
// Numbers sort before words; a shorter list of equal ids sorts first; no tag beats any tag.
function comparePre(a, b) {
  if (!a.pre.length || !b.pre.length) return cmpNum(!a.pre.length, !b.pre.length);
  for (let i = 0; ; i++) {
    const x = a.pre[i];
    const y = b.pre[i];
    if (x === undefined || y === undefined) return cmpNum(x !== undefined, y !== undefined);
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return cmpNum(x, y);
    if (typeof x === 'number') return -1;
    if (typeof y === 'number') return 1;
    return x < y ? -1 : 1;
  }
}
function compare(a, b) {
  return compareMain(a, b) || comparePre(a, b);
}

const isX = (p) => p === undefined || p === 'x' || p === 'X' || p === '*';
const V = (major, minor, patch, pre = []) => ({ major, minor, patch, pre, build: '' });
const c = (op, v) => ({ op, v });
const ANY = { op: '', v: null };
// With prereleases included, a lower bound from a short form also takes its prereleases.
let incPre = false;
const lo = (v) => c('>=', incPre && !v.pre.length ? { ...v, pre: [0] } : v);
const isZero = (x) =>
  x.op === '>=' &&
  !x.v.major &&
  !x.v.minor &&
  !x.v.patch &&
  (!x.v.pre.length || x.v.pre.join() === '0');

// One range token (with its operator) into plain comparators.
function desugar(op, text) {
  const m = PARTIAL.exec(text);
  if (!m) throw new Error(`“${op}${text}” is not a version or range`);
  const [, ma, mi, pa, preText] = m;
  const pre = preText ? parse(`${ma}.${mi}.${pa}-${preText}`).pre : [];
  const M = isX(ma) ? 0 : +ma;
  const N = isX(mi) ? 0 : +mi;
  const P = isX(pa) ? 0 : +pa;
  if (op === '~' || op === '~>') {
    if (isX(ma)) return [ANY];
    if (isX(mi)) return [lo(V(M, 0, 0)), c('<', V(M + 1, 0, 0, [0]))];
    return [c('>=', V(M, N, P, pre)), c('<', V(M, N + 1, 0, [0]))];
  }
  if (op === '^') {
    if (isX(ma)) return [ANY];
    if (isX(mi)) return [lo(V(M, 0, 0)), c('<', V(M + 1, 0, 0, [0]))];
    if (isX(pa))
      return M === 0
        ? [lo(V(M, N, 0)), c('<', V(M, N + 1, 0, [0]))]
        : [lo(V(M, N, 0)), c('<', V(M + 1, 0, 0, [0]))];
    const low = c('>=', V(M, N, P, pre));
    if (M > 0) return [low, c('<', V(M + 1, 0, 0, [0]))];
    if (N > 0) return [low, c('<', V(0, N + 1, 0, [0]))];
    return [low, c('<', V(0, 0, P + 1, [0]))];
  }
  const xs = isX(ma) ? 3 : isX(mi) ? 2 : isX(pa) ? 1 : 0;
  if (xs === 0) return [c(op === '=' ? '' : op, V(M, N, P, pre))];
  if (xs === 3) return op === '<' || op === '>' ? [c('<', V(0, 0, 0, [0]))] : [ANY];
  // A partial version: x-range, or a comparator against the first or last version it covers.
  const up = xs === 2 ? V(M + 1, 0, 0, [0]) : V(M, N + 1, 0, [0]);
  if (op === '>') return [lo(xs === 2 ? V(M + 1, 0, 0) : V(M, N + 1, 0))];
  if (op === '>=') return [lo(V(M, N, 0))];
  if (op === '<') return [c('<', V(M, N, 0, [0]))];
  if (op === '<=') return [c('<', up)];
  return [lo(V(M, N, 0)), c('<', up)];
}

// A whole range: sets joined by ||, each set a list of comparators that must all hold.
function parseRange(text, includePre = false) {
  incPre = includePre;
  return String(text)
    .split('||')
    .map((part) => {
      const s = part.trim().replace(/(<=|>=|~>|[<>=~^])\s+/gu, '$1');
      const hyphen = /^(\S+)\s+-\s+(\S+)$/u.exec(s);
      const out = [];
      if (hyphen) {
        const from = desugar('>=', hyphen[1]).map((x) => (x.v ? lo(x.v) : x));
        const to = PARTIAL.exec(hyphen[2]);
        if (!to) throw new Error(`“${hyphen[2]}” is not a version`);
        out.push(...from, ...(isX(to[1]) ? [] : desugar('<=', hyphen[2])));
      } else
        for (const tok of s.split(/\s+/u).filter(Boolean)) {
          const m = /^(<=|>=|~>|[<>=~^])?(.*)$/u.exec(tok);
          out.push(...desugar(m[1] ?? '', m[2]));
        }
      return out.filter((x) => x.v && !isZero(x));
    });
}

function rangeStr(sets) {
  return sets
    .map((set) => (set.length === 0 ? '*' : set.map((x) => `${x.op}${str(x.v)}`).join(' ')))
    .join(' || ');
}

function test(cmp, v) {
  const r = compare(v, cmp.v);
  if (cmp.op === '' || cmp.op === '=') return r === 0;
  return { '<': r < 0, '<=': r <= 0, '>': r > 0, '>=': r >= 0 }[cmp.op];
}

// Whether v is in one set, and if not, why: { ok, failed?: comparator, preBlocked?: true }.
function testSet(set, v, includePre) {
  for (const cmp of set) if (!test(cmp, v)) return { ok: false, failed: cmp };
  if (v.pre.length && !includePre) {
    const allowed = set.some((x) => x.v.pre.length && compareMain(x.v, v) === 0);
    if (!allowed) return { ok: false, preBlocked: true };
  }
  return { ok: true };
}

function satisfies(v, sets, includePre = false) {
  return sets.map((set) => testSet(set, v, includePre));
}

// Plain words for one comparator, e.g. “below 2.0.0-0 (before any 2.0.0 prerelease)”.
function words(cmp) {
  const v = str(cmp.v);
  if (cmp.op === '<' && cmp.v.pre.join() === '0')
    return `below ${v} (before any ${cmp.v.major}.${cmp.v.minor}.${cmp.v.patch} prerelease)`;
  return (
    { '>=': `at least ${v}`, '>': `above ${v}`, '<': `below ${v}`, '<=': `at most ${v}` }[cmp.op] ??
    `exactly ${v}`
  );
}

// Why a version is out of one set of the range.
function reason(v, r) {
  if (r.preBlocked)
    return `${str(v)} is a prerelease; prereleases only match when the range names a prerelease of ${v.major}.${v.minor}.${v.patch} itself.`;
  return `${str(v)} is not ${words(r.failed)}.`;
}

const versionIn = /** @type {HTMLInputElement} */ (document.getElementById('version'));
const rangeIn = /** @type {HTMLInputElement} */ (document.getElementById('range'));
const verdict = document.getElementById('verdict');
const means = document.getElementById('means');
const why = document.getElementById('why');
let saveTimer;

function show(kind, head, meaning, text) {
  verdict.className = `verdict ${kind}`;
  verdict.textContent = head;
  means.textContent = meaning;
  why.textContent = text;
}

function check() {
  const vText = versionIn.value.trim();
  let sets;
  try {
    sets = parseRange(rangeIn.value);
  } catch (err) {
    return show(
      'bad',
      'Not a valid range',
      '–',
      `${err.message}. Try ^1.2.3, ~1.2, 1.x or >=1.0.0 <2.0.0.`,
    );
  }
  const meaning = rangeStr(sets);
  const v = parse(vText);
  if (!v)
    return show(
      'bad',
      vText ? 'Not a valid version' : 'Type a version',
      meaning,
      'A version has three numbers, like 1.4.2, with an optional tag such as -beta.1.',
    );
  const results = satisfies(v, sets);
  const hit = results.findIndex((r) => r.ok);
  if (hit >= 0) {
    const set = sets[hit];
    return show(
      'ok',
      `${str(v)} satisfies it`,
      meaning,
      set.length === 0
        ? 'The range allows any stable version.'
        : `It is ${set.map(words).join(' and ')}.`,
    );
  }
  const lead = sets.length > 1 ? `None of the ${sets.length} alternatives match. ` : '';
  show('no', `${str(v)} does not satisfy it`, meaning, lead + reason(v, results[0]));
}

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage
      .set('pair', { version: versionIn.value, range: rangeIn.value })
      .catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

for (const el of [versionIn, rangeIn])
  el.addEventListener('input', () => {
    check();
    save();
  });

/** @type {any} */
let stored;
try {
  stored = await dash.storage.get('pair');
} catch (err) {
  dash.log('could not read the saved pair:', err.code ?? err);
}
versionIn.value = String(stored?.version ?? dash.props.version ?? '1.4.2');
rangeIn.value = String(stored?.range ?? dash.props.range ?? '^1.2.0');
dash.onProps((props) => {
  versionIn.value = String(props.version ?? '');
  rangeIn.value = String(props.range ?? '');
  check();
});
check();
