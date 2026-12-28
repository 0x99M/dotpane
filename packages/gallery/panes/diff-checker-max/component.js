// Compares two texts with Myers' diff, side by side or unified, and marks the changed words
// inside changed lines with a second diff. Ignores spaces or case on request, folds unchanged
// lines, and copies a unified patch. Texts and options are kept in dash.storage.

const MAX_D = 1500; // past this many changed lines the middle is shown as replaced
const MAX_LINES = 20000;
const MAX_ROWS = 3000;

function splitLines(text) {
  if (text === '') return [];
  const lines = text.split(/\r\n|\n|\r/u);
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

// Walks the saved rounds back from the end to list the edits of the middle part.
function walkBack(trace, n, m, a0, b0) {
  const ops = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d > 0; d--) {
    const pv = trace[d - 1];
    const get = (k) => pv[k + d - 1];
    const k = x - y;
    const pk = k === -d || (k !== d && get(k - 1) < get(k + 1)) ? k + 1 : k - 1;
    const px = get(pk);
    const py = px - pk;
    while (x > px && y > py) {
      x--;
      y--;
      ops.push(['=', a0 + x, b0 + y]);
    }
    if (pk === k + 1) {
      y--;
      ops.push(['+', -1, b0 + y]);
    } else {
      x--;
      ops.push(['-', a0 + x, -1]);
    }
  }
  while (x > 0 && y > 0) {
    x--;
    y--;
    ops.push(['=', a0 + x, b0 + y]);
  }
  return ops.reverse();
}

// The shortest edit script for a[a0..a1) → b[b0..b1), or null past MAX_D edits. Each round
// keeps only its own slice of V (2d + 1 numbers), so memory grows with the edits, not the text.
function middle(a, b, a0, a1, b0, b1) {
  const n = a1 - a0;
  const m = b1 - b0;
  const max = n + m;
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace = [];
  for (let d = 0; d <= Math.min(max, MAX_D); d++) {
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])
          ? v[off + k + 1]
          : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[a0 + x] === b[b0 + y]) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) {
        trace.push(v.slice(off - d, off + d + 1));
        return walkBack(trace, n, m, a0, b0);
      }
    }
    trace.push(v.slice(off - d, off + d + 1));
  }
  return null;
}

// ops are [op, i, j]: '=' a[i] is b[j], '-' a[i] removed, '+' b[j] added; in each changed run
// the removals come first. The common start and end are matched before the diff runs.
function diffKeys(a, b) {
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length;
  let eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) {
    ea--;
    eb--;
  }
  const mid = middle(a, b, s, ea, s, eb);
  const raw = [];
  for (let i = 0; i < s; i++) raw.push(['=', i, i]);
  if (mid) for (const op of mid) raw.push(op);
  else {
    for (let i = s; i < ea; i++) raw.push(['-', i, -1]);
    for (let j = s; j < eb; j++) raw.push(['+', -1, j]);
  }
  for (let k = 0; k < a.length - ea; k++) raw.push(['=', ea + k, eb + k]);
  const ops = [];
  for (let i = 0; i < raw.length;) {
    if (raw[i][0] === '=') {
      ops.push(raw[i++]);
      continue;
    }
    const run = [];
    while (i < raw.length && raw[i][0] !== '=') run.push(raw[i++]);
    for (const op of run) if (op[0] === '-') ops.push(op);
    for (const op of run) if (op[0] === '+') ops.push(op);
  }
  return { ops, exact: mid !== null };
}

const TOKEN = /[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu;

function addSeg(segs, text, hit) {
  const last = segs[segs.length - 1];
  if (last && last[1] === hit) last[0] += text;
  else segs.push([text, hit]);
}

// Marks the words that differ between two lines, as [text, changed] pieces for each side.
// null when the lines share too little for word marks to help.
function wordDiff(sa, sb, tokenKey) {
  const ta = sa.match(TOKEN) ?? [];
  const tb = sb.match(TOKEN) ?? [];
  if (ta.length + tb.length > 1500) return null;
  const { ops, exact } = diffKeys(ta.map(tokenKey), tb.map(tokenKey));
  if (!exact) return null;
  const la = [];
  const lb = [];
  let same = 0;
  for (const [op, i, j] of ops) {
    if (op === '=') {
      addSeg(la, ta[i], false);
      addSeg(lb, tb[j], false);
      if (/\S/u.test(ta[i])) same += ta[i].length;
    } else if (op === '-') addSeg(la, ta[i], true);
    else addSeg(lb, tb[j], true);
  }
  const total = Math.max(sa.replace(/\s/gu, '').length, sb.replace(/\s/gu, '').length);
  if (total > 0 && same / total < 0.35) return null;
  return [la, lb];
}

// A unified diff (--- old, +++ new, @@ hunks) with `ctx` lines of context.
function unifiedPatch(a, b, ops, ctx) {
  const changes = [];
  ops.forEach(([op], i) => {
    if (op !== '=') changes.push(i);
  });
  if (changes.length === 0) return '';
  const aBefore = new Int32Array(ops.length + 1);
  const bBefore = new Int32Array(ops.length + 1);
  ops.forEach(([op], i) => {
    aBefore[i + 1] = aBefore[i] + (op === '+' ? 0 : 1);
    bBefore[i + 1] = bBefore[i] + (op === '-' ? 0 : 1);
  });
  const range = (s, n) => (n === 1 ? String(s) : `${s},${n}`);
  const lines = ['--- old', '+++ new'];
  for (let c = 0; c < changes.length;) {
    let d = c;
    while (d + 1 < changes.length && changes[d + 1] - changes[d] <= 2 * ctx + 1) d++;
    const from = Math.max(0, changes[c] - ctx);
    const to = Math.min(ops.length - 1, changes[d] + ctx);
    const body = [];
    let na = 0;
    let nb = 0;
    for (let k = from; k <= to; k++) {
      const [op, ia, jb] = ops[k];
      if (op === '=') {
        body.push(` ${a[ia]}`);
        na++;
        nb++;
      } else if (op === '-') {
        body.push(`-${a[ia]}`);
        na++;
      } else {
        body.push(`+${b[jb]}`);
        nb++;
      }
    }
    const sa = aBefore[from] + (na ? 1 : 0);
    const sb = bBefore[from] + (nb ? 1 : 0);
    lines.push(`@@ -${range(sa, na)} +${range(sb, nb)} @@`, ...body);
    c = d + 1;
  }
  return `${lines.join('\n')}\n`;
}

// The pane.
// Elements by id, typed loosely: each id is a known textarea, input, select, button or div.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const pane = /** @type {HTMLElement} */ (document.querySelector('.pane'));
const left = $('left');
const right = $('right');
const out = $('out');
const SAMPLE_OLD = `import { readFile } from 'node:fs/promises';

export async function loadConfig(path) {
  const text = await readFile(path, 'utf8');
  const config = JSON.parse(text);
  if (!config.port) config.port = 8080;
  return config;
}

export function describe(config) {
  return \`Listening on port \${config.port}\`;
}`;
const SAMPLE_NEW = `import { readFile } from 'node:fs/promises';

export async function loadConfig(path, fallback = {}) {
  const text = await readFile(path, 'utf8').catch(() => '{}');
  const config = { ...fallback, ...JSON.parse(text) };
  config.port ??= 8443;
  return config;
}

export function describe(config) {
  return \`Listening on port \${config.port}\`;
}

export const DEFAULT_PORT = 8443;`;

let opts = { ws: false, case: false, ctx: '3' };
/** @type {any} */
let result = null;
let opened = new Set();
let at = -1;
let timer;
let saveTimer;

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

const ctxLines = () => (opts.ctx === 'all' ? Infinity : Number(opts.ctx) || 0);

function lineKey(s) {
  const k = opts.ws ? s.replace(/\s+/gu, ' ').trim() : s;
  return opts.case ? k.toLowerCase() : k;
}

function tokenKey(t) {
  if (opts.ws && /^\s/u.test(t)) return ' ';
  return opts.case ? t.toLowerCase() : t;
}

function compute() {
  const a = splitLines(left.value);
  const b = splitLines(right.value);
  opened = new Set();
  at = -1;
  $('old-info').textContent = `${a.length} line${a.length === 1 ? '' : 's'}`;
  $('new-info').textContent = `${b.length} line${b.length === 1 ? '' : 's'}`;
  if (a.length > MAX_LINES || b.length > MAX_LINES) {
    result = { a, b, ops: [], exact: true, error: `Too long: up to ${MAX_LINES} lines a side` };
    return;
  }
  result = { a, b, ...diffKeys(a.map(lineKey), b.map(lineKey)) };
}

function setSum() {
  const sum = $('sum');
  const { a, b, ops, exact, error } = result;
  const span = (cls, text) => el('span', cls, text);
  if (error) return sum.replaceChildren(span('minus', error));
  if (a.length === 0 && b.length === 0)
    return sum.replaceChildren(span('same', 'Paste two texts on the Texts tab'));
  let added = 0;
  let removed = 0;
  let blocks = 0;
  ops.forEach(([op], i) => {
    if (op === '+') added++;
    if (op === '-') removed++;
    if (op !== '=' && (i === 0 || ops[i - 1][0] === '=')) blocks++;
  });
  if (blocks === 0)
    return sum.replaceChildren(
      span('plus', 'The texts are the same'),
      span('same', opts.ws || opts.case ? ' (ignoring spaces or case)' : ''),
    );
  const alike = Math.round((200 * (ops.length - added - removed)) / (a.length + b.length));
  sum.replaceChildren(
    span('plus', `+${added} `),
    span('minus', `−${removed} `),
    span(
      'same',
      `· ${blocks} change${blocks === 1 ? '' : 's'} · ${alike}% alike${exact ? '' : ' · too different to match closely'}`,
    ),
  );
}

// Lines become eq rows, change blocks (removed lines, then added) and folded gaps.
function pieces(ops) {
  const ctx = ctxLines();
  const keep = new Uint8Array(ops.length);
  ops.forEach(([op], i) => {
    if (op === '=' && ctx !== Infinity) return;
    for (let k = Math.max(0, i - ctx); k <= Math.min(ops.length - 1, i + ctx); k++) keep[k] = 1;
  });
  const list = [];
  for (let i = 0; i < ops.length;) {
    if (ops[i][0] !== '=') {
      const dels = [];
      const adds = [];
      while (i < ops.length && ops[i][0] === '-') dels.push(ops[i++][1]);
      while (i < ops.length && ops[i][0] === '+') adds.push(ops[i++][2]);
      list.push({ kind: 'chg', dels, adds });
    } else if (!keep[i] && !opened.has(i) && i + 1 < ops.length && !keep[i + 1]) {
      const start = i;
      while (i < ops.length && !keep[i]) i++;
      list.push({ kind: 'gap', start, n: i - start });
    } else {
      list.push({ kind: 'eq', ia: ops[i][1], jb: ops[i][2] });
      i++;
    }
  }
  return list;
}

function num(i, cls = '') {
  return el('span', `n ${cls}`.trim(), i === undefined ? '' : String(i + 1));
}

function text(content, cls = '') {
  const span = el('span', `t ${cls}`.trim());
  if (typeof content === 'string') span.textContent = content;
  else
    for (const [t, hit] of content)
      span.append(hit ? el('mark', '', t) : document.createTextNode(t));
  return span;
}

function gapButton(item) {
  const btn = el('button', 'gap', `⋯ ${item.n} unchanged lines`);
  btn.type = 'button';
  btn.addEventListener('click', () => {
    for (let k = item.start; k < item.start + item.n; k++) opened.add(k);
    draw();
  });
  return btn;
}

function draw() {
  out.replaceChildren();
  at = -1;
  if (pane.dataset.tab === 'texts') return;
  const { a, b, ops, error } = result;
  const unified = pane.dataset.tab === 'unified';
  out.className = `out ${unified ? 'unified' : 'split'}`;
  if (error) return out.append(el('p', 'note', error));
  if (ops.length === 0) return out.append(el('p', 'note', 'Paste two texts on the Texts tab.'));
  const rows = [];
  const line = (cls, ...cells) => {
    const r = el('div', `r ${cls}`.trim());
    r.append(...cells);
    rows.push(r);
    return r;
  };
  for (const item of pieces(ops)) {
    if (rows.length >= MAX_ROWS) break;
    if (item.kind === 'gap') {
      rows.push(gapButton(item));
      continue;
    }
    if (item.kind === 'eq') {
      if (unified) line('', num(item.ia), num(item.jb), el('span', 'm', ' '), text(a[item.ia]));
      else line('', num(item.ia), text(a[item.ia]), num(item.jb), text(b[item.jb]));
      continue;
    }
    const { dels, adds } = item;
    const words = [];
    for (let p = 0; p < Math.min(dels.length, adds.length); p++)
      words.push(wordDiff(a[dels[p]], b[adds[p]], tokenKey));
    const first = rows.length;
    if (unified) {
      dels.forEach((ia, p) =>
        line('del', num(ia), num(undefined), el('span', 'm', '−'), text(words[p]?.[0] ?? a[ia])),
      );
      adds.forEach((jb, p) =>
        line('add', num(undefined), num(jb), el('span', 'm', '+'), text(words[p]?.[1] ?? b[jb])),
      );
    } else {
      for (let p = 0; p < Math.max(dels.length, adds.length); p++) {
        const ia = dels[p];
        const jb = adds[p];
        const l = ia === undefined ? 'none' : 'del';
        const r = jb === undefined ? 'none' : 'add';
        line(
          '',
          num(ia, l),
          text(ia === undefined ? '' : (words[p]?.[0] ?? a[ia]), l),
          num(jb, r),
          text(jb === undefined ? '' : (words[p]?.[1] ?? b[jb]), r),
        );
      }
    }
    rows[first].dataset.change = '';
  }
  if (rows.length >= MAX_ROWS) rows.push(el('p', 'note', `Showing the first ${MAX_ROWS} rows.`));
  out.append(...rows);
}

function jump(step) {
  const marks = /** @type {NodeListOf<HTMLElement>} */ (out.querySelectorAll('[data-change]'));
  if (marks.length === 0) return;
  marks[at]?.classList.remove('here');
  at = at < 0 ? (step > 0 ? 0 : marks.length - 1) : (at + step + marks.length) % marks.length;
  marks[at].classList.add('here');
  marks[at].scrollIntoView({ block: 'center' });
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

function refresh() {
  compute();
  setSum();
  draw();
}

function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const put = (key, value) =>
      dash.storage.set(key, value).catch((err) => dash.log('not saved:', err.code ?? err));
    if (left.value.length <= 30000) put('left', left.value);
    if (right.value.length <= 30000) put('right', right.value);
    put('opts', opts);
  }, 1000);
}

function setTab(tab) {
  pane.dataset.tab = tab;
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
  draw();
}

function showOpts() {
  $('ws').checked = opts.ws;
  $('case').checked = opts.case;
  $('ctx').value = opts.ctx;
}

for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => setTab(t.dataset.tab));
for (const area of [left, right])
  area.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(refresh, 250);
    saveSoon();
  });
for (const id of ['ws', 'case', 'ctx'])
  $(id).addEventListener('change', () => {
    opts = { ws: $('ws').checked, case: $('case').checked, ctx: $('ctx').value };
    refresh();
    saveSoon();
  });
$('compare').addEventListener('click', () => {
  refresh();
  setTab('split');
});
$('swap').addEventListener('click', () => {
  [left.value, right.value] = [right.value, left.value];
  refresh();
  saveSoon();
});
$('clear').addEventListener('click', () => {
  left.value = '';
  right.value = '';
  refresh();
  saveSoon();
  left.focus();
});
$('prev').addEventListener('click', () => jump(-1));
$('next').addEventListener('click', () => jump(1));
$('copy').addEventListener('click', async () => {
  const btn = $('copy');
  const { a, b, ops } = result;
  const text = unifiedPatch(a, b, ops, ctxLines());
  if (text === '') {
    btn.textContent = 'No changes';
  } else btn.textContent = (await copyText(text)) ? 'Copied' : 'Copy blocked';
  setTimeout(() => (btn.textContent = 'Copy patch'), 1500);
});

let stored = [undefined, undefined, undefined];
try {
  stored = await Promise.all(['left', 'right', 'opts'].map((k) => dash.storage.get(k)));
} catch (err) {
  dash.log('could not read the texts:', err.code ?? err);
}
const fresh = stored[0] === undefined && stored[1] === undefined;
left.value = typeof stored[0] === 'string' ? stored[0] : fresh ? SAMPLE_OLD : '';
right.value = typeof stored[1] === 'string' ? stored[1] : fresh ? SAMPLE_NEW : '';
/** @type {any} */
const so = stored[2];
if (so && typeof so === 'object')
  opts = {
    ws: so.ws === true,
    case: so.case === true,
    ctx: ['0', '3', '10', 'all'].includes(so.ctx) ? so.ctx : '3',
  };
showOpts();
compute();
setSum();
const VIEWS = { 'Side by side': 'split', Unified: 'unified', Texts: 'texts' };
setTab(VIEWS[String(dash.props.view)] ?? 'split');
dash.onProps((props) => setTab(VIEWS[String(props.view)] ?? 'split'));
