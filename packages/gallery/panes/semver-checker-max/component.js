// Semver workbench: sorts a list of versions and marks which satisfy a range, previews
// every bump, and compares two versions. Rules follow node-semver; state in dash.storage.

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

// npm's `semver inc`.
function inc(v, kind, preid) {
  const n = { ...v, pre: [...v.pre] };
  const base = preid ? [preid, 0] : [0];
  if (kind === 'major') {
    if (!(n.pre.length && n.minor === 0 && n.patch === 0)) n.major++;
    return V(n.major, 0, 0);
  }
  if (kind === 'minor') {
    if (!(n.pre.length && n.patch === 0)) n.minor++;
    return V(n.major, n.minor, 0);
  }
  if (kind === 'patch') return V(n.major, n.minor, n.pre.length ? n.patch : n.patch + 1);
  if (kind === 'premajor') return V(n.major + 1, 0, 0, base);
  if (kind === 'preminor') return V(n.major, n.minor + 1, 0, base);
  if (kind === 'prepatch') return V(n.major, n.minor, n.patch + 1, base);
  // prerelease
  if (!n.pre.length) return V(n.major, n.minor, n.patch + 1, base);
  let pre = n.pre;
  let i = pre.length - 1;
  while (i >= 0 && typeof pre[i] !== 'number') i--;
  if (i >= 0) pre[i] = /** @type {number} */ (pre[i]) + 1;
  else pre.push(0);
  if (preid && (pre[0] !== preid || typeof pre[1] !== 'number')) pre = base;
  return V(n.major, n.minor, n.patch, pre);
}

// npm's `semver diff`: the kind of change between two versions, or '' when equal.
function diff(a, b) {
  const r = compare(a, b);
  if (r === 0) return '';
  const [low, high] = r < 0 ? [a, b] : [b, a];
  if (low.pre.length && !high.pre.length) {
    if (!low.patch && !low.minor) return 'major';
    if (compareMain(low, high) === 0) return low.minor && !low.patch ? 'minor' : 'patch';
  }
  const prefix = high.pre.length ? 'pre' : '';
  if (a.major !== b.major) return `${prefix}major`;
  if (a.minor !== b.minor) return `${prefix}minor`;
  if (a.patch !== b.patch) return `${prefix}patch`;
  return 'prerelease';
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

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const pane = /** @type {HTMLElement} */ (document.querySelector('.pane'));
const DEFAULT_VERSIONS =
  '1.9.4\n2.0.0-rc.1\n2.0.0\n2.1.3\n2.2.10\n2.4.0-beta.2\n2.4.0\n2.10.1\n3.0.0\nv2.3.0\n2.5';
const KINDS = ['major', 'minor', 'patch', 'premajor', 'preminor', 'prepatch', 'prerelease'];
const INPUTS = ['range', 'versions', 'bump-version', 'preid', 'a', 'b'];
let tab = 'match';
let matches = [];
let saveTimer;

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const status = (text, bad = false) => {
  $('status').textContent = text;
  $('status').className = bad ? 'status bad' : 'status';
};

// Match: every listed version against the range, sorted, with the reason for each miss.
function drawMatch() {
  const includePre = $('pre').checked;
  let sets;
  try {
    sets = parseRange($('range').value, includePre);
  } catch (err) {
    $('explain').replaceChildren(el('p', 'bad', `${err.message}.`));
    $('list').replaceChildren();
    $('best').textContent = '';
    matches = [];
    return status('Not a valid range', true);
  }
  const lines = [];
  lines.push(el('code', 'means', rangeStr(sets)));
  sets.forEach((set, k) => {
    const pres = set.filter((c) => c.v.pre.length && c.v.pre.join() !== '0').map((c) => c.v);
    const text = set.length === 0 ? 'any version' : set.map(words).join(' and ');
    const note =
      !includePre && pres.length
        ? ` Prereleases only of ${[...new Set(pres.map((v) => `${v.major}.${v.minor}.${v.patch}`))].join(', ')}.`
        : !includePre
          ? ' No prereleases.'
          : '';
    lines.push(el('p', '', `${sets.length > 1 ? `Or ${k + 1}: ` : ''}${text}.${note}`));
  });
  $('explain').replaceChildren(...lines);

  const raw = $('versions')
    .value.split(/[\s,]+/u)
    .filter(Boolean);
  const valid = [];
  const invalid = [];
  for (const r of raw) {
    const v = parse(r);
    if (v) valid.push(v);
    else invalid.push(r);
  }
  const seen = new Set();
  const uniq = valid.filter((v) => !seen.has(str(v)) && seen.add(str(v)));
  uniq.sort(compare);
  if ($('order').value === 'desc') uniq.reverse();
  matches = [];
  const rows = uniq.map((v) => {
    const results = satisfies(v, sets, includePre);
    const ok = results.some((r) => r.ok);
    if (ok) matches.push(v);
    const li = el('li', ok ? 'hit' : 'miss');
    li.append(el('span', 'mark', ok ? '✓' : '✗'), el('code', '', str(v)));
    li.title = ok ? 'In the range' : results.map((r) => reason(v, r)).join(' ');
    if (!ok)
      li.append(
        el(
          'small',
          '',
          results.length > 1
            ? 'no alternative matches'
            : reason(v, results[0]).replace(`${str(v)} `, ''),
        ),
      );
    return li;
  });
  for (const r of invalid) {
    const li = el('li', 'miss bad');
    li.append(el('span', 'mark', '?'), el('code', '', r), el('small', '', 'not a version'));
    rows.push(li);
  }
  $('list').replaceChildren(...rows);
  const sorted = [...matches].sort(compare);
  $('best').textContent = sorted.length
    ? `Highest ${str(sorted.at(-1))} · lowest ${str(sorted[0])}`
    : uniq.length
      ? 'Nothing in the list matches'
      : 'Add some versions';
  status(`${matches.length} of ${uniq.length} match`);
}

// Bump: what npm version / semver inc gives for each kind of release.
function drawBump() {
  const v = parse($('bump-version').value);
  const preid = $('preid').value.trim();
  const preOk = preid === '' || /^[0-9A-Za-z-]+$/u.test(preid);
  if (!v || !preOk) {
    $('bumps').replaceChildren();
    return status(
      !v ? 'Type a valid version, like 1.4.2' : 'The preid may use letters, digits and -',
      true,
    );
  }
  $('bumps').replaceChildren(
    ...KINDS.map((kind) => {
      const next = str(inc(v, kind, kind.startsWith('pre') ? preid : ''));
      const tr = el('tr');
      const btn = el('button', 'copy', next);
      btn.type = 'button';
      btn.title = 'Copy';
      btn.addEventListener('click', async () => {
        btn.textContent = (await copyText(next)) ? 'Copied' : next;
        setTimeout(() => (btn.textContent = next), 1200);
      });
      const cell = el('td');
      cell.append(btn);
      const cmd = `npm version ${kind}${kind.startsWith('pre') && preid ? ` --preid=${preid}` : ''}`;
      tr.append(el('th', '', kind), cell, el('td', 'cmd', cmd));
      tr.querySelector('th').setAttribute('scope', 'row');
      return tr;
    }),
  );
  status(`From ${str(v)}${v.build ? ` (build ${v.build} is dropped)` : ''}`);
}

// Compare: order, kind of change, and the rule that decided it.
function drawCompare() {
  const a = parse($('a').value);
  const b = parse($('b').value);
  if (!a || !b) {
    $('order-result').textContent = '';
    $('parts').replaceChildren();
    $('rule').textContent = '';
    return status(`Version ${!a ? 'A' : 'B'} is not valid`, true);
  }
  const r = compare(a, b);
  $('order-result').textContent = `${str(a)} ${r < 0 ? '<' : r > 0 ? '>' : '='} ${str(b)}`;
  const kind = diff(a, b);
  status(kind ? `A ${kind} change` : 'Same precedence');
  const parts = [
    ['major', a.major, b.major],
    ['minor', a.minor, b.minor],
    ['patch', a.patch, b.patch],
    ['prerelease', a.pre.join('.') || '–', b.pre.join('.') || '–'],
    ['build', a.build || '–', b.build || '–'],
  ];
  const first = parts.findIndex(([, x, y], i) => i < 4 && x !== y);
  $('parts').replaceChildren(
    ...parts.map(([name, x, y], i) => {
      const tr = el('tr', i === first ? 'first' : '');
      tr.append(el('th', '', String(name)), el('td', '', String(x)), el('td', '', String(y)));
      return tr;
    }),
  );
  $('rule').textContent = rule(a, b, first, r);
}

function rule(a, b, first, r) {
  if (r === 0)
    return a.build !== b.build
      ? 'Build metadata (after +) is ignored when ordering, so these two rank the same.'
      : 'The same version.';
  const [lo, hi] = r < 0 ? ['A', 'B'] : ['B', 'A'];
  if (first < 3) return `${hi} has the higher ${['major', 'minor', 'patch'][first]} number.`;
  if (!a.pre.length || !b.pre.length)
    return `Same numbers; ${hi} has no prerelease tag, and a release ranks above its prereleases.`;
  const i = a.pre.findIndex((x, k) => x !== b.pre[k]);
  const x = a.pre[i];
  const y = b.pre[i];
  if (x === undefined || y === undefined)
    return `The tags agree as far as ${lo}'s goes; the longer tag (${hi}) ranks higher.`;
  if (typeof x === 'number' && typeof y === 'number')
    return `Tag part ${i + 1} differs: ${x} and ${y} are numbers and compare as numbers.`;
  if (typeof x === 'number' || typeof y === 'number')
    return `Tag part ${i + 1} differs: a number ranks below a word, so ${hi} is higher.`;
  return `Tag part ${i + 1} differs: “${x}” and “${y}” compare as text, in ASCII order.`;
}

function draw() {
  if (tab === 'bump') drawBump();
  else if (tab === 'compare') drawCompare();
  else drawMatch();
}

function setTab(t) {
  tab = ['match', 'bump', 'compare'].includes(t) ? t : 'match';
  pane.dataset.tab = tab;
  for (const b of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  draw();
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // The clipboard API can be blocked in a frame; the older copy command often still works.
    const area = el('textarea', 'offscreen');
    area.value = text;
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

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const state = Object.fromEntries(INPUTS.map((id) => [id, $(id).value.slice(0, 20000)]));
    Object.assign(state, { pre: $('pre').checked, order: $('order').value, tab });
    dash.storage.set('state', state).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

for (const id of INPUTS)
  $(id).addEventListener('input', () => {
    draw();
    save();
  });
for (const id of ['pre', 'order'])
  $(id).addEventListener('change', () => {
    draw();
    save();
  });
for (const b of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  b.addEventListener('click', () => {
    setTab(b.dataset.tab);
    save();
  });
$('swap').addEventListener('click', () => {
  [$('a').value, $('b').value] = [$('b').value, $('a').value];
  draw();
  save();
});
$('copy-matches').addEventListener('click', async () => {
  const text = [...matches].sort(compare).reverse().map(str).join('\n');
  $('copy-matches').textContent = (await copyText(text)) ? 'Copied' : 'Could not copy';
  setTimeout(() => ($('copy-matches').textContent = 'Copy matches'), 1500);
});

/** @type {any} */
let stored;
try {
  stored = await dash.storage.get('state');
} catch (err) {
  dash.log('could not read the saved state:', err.code ?? err);
}
const s = stored && typeof stored === 'object' ? stored : {};
const fromProps = (props) => {
  $('range').value = String(props.range ?? '^2.1.0');
  $('bump-version').value = String(props.version ?? '2.4.0');
  $('a').value = String(props.version ?? '2.4.0');
};
fromProps(dash.props);
$('versions').value = DEFAULT_VERSIONS;
$('preid').value = 'beta';
$('b').value = '2.4.0-beta.2';
for (const id of INPUTS) if (typeof s[id] === 'string') $(id).value = s[id];
$('pre').checked = s.pre === true;
$('order').value = s.order === 'asc' ? 'asc' : 'desc';
dash.onProps((props) => {
  fromProps(props);
  draw();
});
setTab(typeof s.tab === 'string' ? s.tab : String(dash.props.tab ?? 'Match').toLowerCase());
