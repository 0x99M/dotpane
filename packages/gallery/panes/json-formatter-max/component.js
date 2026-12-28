// A JSON workbench: strict checking with the line and column of any mistake, format, minify and
// sort keys, a collapsible tree with search and paths, and a diff of two documents.

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

// A strict JSON parser that reports where it stopped, keeps keys in order and numbers exactly
// as written (so 12345678901234567890 does not turn into 12345678901234567000).
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const ESCAPES = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };

function parseJson(text) {
  let i = 0;
  const dupes = [];
  const fail = (msg) => {
    const err = new Error(msg);
    err.name = 'JsonError';
    throw Object.assign(err, { pos: i });
  };
  const ws = () => {
    while (i < text.length && ' \t\n\r'.includes(text[i])) i++;
  };
  const here = () =>
    i >= text.length ? 'the end of the text' : `“${text[i] === '\n' ? '↵' : text[i]}”`;

  function string() {
    i++;
    let out = '';
    for (;;) {
      const start = i;
      while (i < text.length && text[i] !== '"' && text[i] !== '\\' && text[i] >= ' ') i++;
      out += text.slice(start, i);
      if (i >= text.length) fail('This string never ends: a closing " is missing');
      const c = text[i];
      if (c === '"') {
        i++;
        return out;
      }
      if (c < ' ') fail('Strings cannot hold line breaks or tabs: write \\n or \\t');
      const e = text[i + 1];
      if (e === 'u') {
        const hex = text.slice(i + 2, i + 6);
        if (!/^[0-9a-fA-F]{4}$/u.test(hex)) fail('\\u needs four hex digits');
        out += String.fromCharCode(parseInt(hex, 16));
        i += 6;
      } else if (e in ESCAPES) {
        out += ESCAPES[e];
        i += 2;
      } else fail(`\\${e ?? ''} is not a valid escape`);
    }
  }

  function value(depth, path) {
    if (depth > 400) fail('Nested more than 400 levels deep');
    ws();
    const c = text[i];
    if (c === '{') {
      i++;
      const entries = [];
      const seen = new Set();
      ws();
      if (text[i] === '}') {
        i++;
        return { t: 'object', v: entries };
      }
      for (;;) {
        ws();
        if (text[i] !== '"')
          fail(
            `Expected a key in double quotes, found ${here()}${text[i] === "'" ? ' (JSON uses " not \')' : ''}`,
          );
        const key = string();
        if (seen.has(key)) dupes.push(`${path}${keyPath(key)}`);
        seen.add(key);
        ws();
        if (text[i] !== ':') fail(`Expected “:” after the key, found ${here()}`);
        i++;
        entries.push([key, value(depth + 1, `${path}${keyPath(key)}`)]);
        ws();
        if (text[i] === ',') {
          i++;
          ws();
          if (text[i] === '}') fail('A comma before “}” is not allowed in JSON');
          continue;
        }
        if (text[i] === '}') {
          i++;
          return { t: 'object', v: entries };
        }
        fail(`Expected “,” or “}”, found ${here()}`);
      }
    }
    if (c === '[') {
      i++;
      const items = [];
      ws();
      if (text[i] === ']') {
        i++;
        return { t: 'array', v: items };
      }
      for (;;) {
        items.push(value(depth + 1, `${path}[${items.length}]`));
        ws();
        if (text[i] === ',') {
          i++;
          ws();
          if (text[i] === ']') fail('A comma before “]” is not allowed in JSON');
          continue;
        }
        if (text[i] === ']') {
          i++;
          return { t: 'array', v: items };
        }
        fail(`Expected “,” or “]”, found ${here()}`);
      }
    }
    if (c === '"') return { t: 'string', v: string() };
    NUMBER.lastIndex = i;
    const num = NUMBER.exec(text);
    if (num) {
      i += num[0].length;
      return { t: 'number', v: num[0] };
    }
    for (const [word, v] of /** @type {[string, boolean | null][]} */ ([
      ['true', true],
      ['false', false],
      ['null', null],
    ]))
      if (text.startsWith(word, i)) {
        i += word.length;
        return { t: v === null ? 'null' : 'boolean', v };
      }
    if (i >= text.length)
      fail(text.trim() === '' ? 'Paste some JSON' : 'The text ends before a value');
    fail(`Expected a value, found ${here()}`);
    return null;
  }

  const root = value(0, '$');
  ws();
  if (i < text.length) fail(`Unexpected ${here()} after the end of the JSON`);
  return { root, dupes };
}

function keyPath(key) {
  return /^[A-Za-z_$][\w$]*$/u.test(key) ? `.${key}` : `[${JSON.stringify(key)}]`;
}

function lineCol(text, pos) {
  const before = text.slice(0, pos).split('\n');
  return { line: before.length, col: before[before.length - 1].length + 1 };
}

// Back to text with any indent ('' is minified), optionally with keys sorted.
function stringify(node, indent, sortKeys = false) {
  const parts = [];
  const nl = indent === '' ? '' : '\n';
  const colon = indent === '' ? ':' : ': ';
  const walk = (n, pad) => {
    if (n.t === 'object' || n.t === 'array') {
      const open = n.t === 'object' ? '{' : '[';
      const close = n.t === 'object' ? '}' : ']';
      if (n.v.length === 0) return void parts.push(open, close);
      parts.push(open);
      const inner = pad + indent;
      let list = n.v;
      if (n.t === 'object' && sortKeys)
        list = [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      list.forEach((item, k) => {
        parts.push(k ? `,${nl}${inner}` : `${nl}${inner}`);
        if (n.t === 'object') {
          parts.push(JSON.stringify(item[0]), colon);
          walk(item[1], inner);
        } else walk(item, inner);
      });
      parts.push(nl, pad, close);
    } else if (n.t === 'string') parts.push(JSON.stringify(n.v));
    else parts.push(String(n.v));
  };
  walk(node, '');
  return parts.join('');
}

function stats(node) {
  const s = { keys: 0, values: 0, depth: 0 };
  const walk = (n, d) => {
    s.values++;
    s.depth = Math.max(s.depth, d);
    if (n.t === 'object') {
      s.keys += n.v.length;
      for (const [, c] of n.v) walk(c, d + 1);
    } else if (n.t === 'array') for (const c of n.v) walk(c, d + 1);
  };
  walk(node, 0);
  return s;
}

function sizeText(bytes) {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

function describe(root, text) {
  const s = stats(root);
  const what =
    root.t === 'object'
      ? `object with ${root.v.length} key${root.v.length === 1 ? '' : 's'}`
      : root.t === 'array'
        ? `array of ${root.v.length}`
        : root.t;
  return `Valid JSON · ${what} · ${s.values} values · ${s.depth} level${s.depth === 1 ? '' : 's'} deep · ${sizeText(new TextEncoder().encode(text).length)}`;
}

const $ = (id) => document.getElementById(id);
const area = (id) => /** @type {HTMLTextAreaElement} */ ($(id));
const input = area('input');
const left = area('left');
const right = area('right');
const find = /** @type {HTMLInputElement} */ ($('find'));
const pane = /** @type {HTMLElement} */ (document.querySelector('.pane'));
const SAMPLE =
  '{"name":"dotpane","version":"1.4.0","private":true,"scripts":{"dev":"next dev",' +
  '"build":"next build","test":"vitest"},"keywords":["dashboard","panes"],' +
  '"downloads":12345678901234567890,"maintainers":[{"name":"Ada","email":"ada@example.com"},' +
  '{"name":"Grace","email":"grace@example.org"}],"license":null}';
const SAMPLE_B =
  '{"name":"dotpane","version":"1.5.0","private":true,"scripts":{"dev":"next dev",' +
  '"build":"next build"},"keywords":["dashboard","panes","grid"],' +
  '"downloads":12345678901234567890,"maintainers":[{"name":"Ada","email":"ada@example.com"},' +
  '{"name":"Grace","email":"grace@example.com"}],"license":"MIT"}';
const INDENTS = { '2 spaces': '  ', '4 spaces': '    ', Tab: '\t' };
const MAX_ROWS = 3000;
/** @type {any} */
let parsed = null;
let errorPos = -1;
let expanded = new Set(['$']);
let selected = '$';
let checkTimer;
let saveTimer;
const changed = new Set();

const indent = () => INDENTS[/** @type {HTMLSelectElement} */ ($('indent')).value] ?? '  ';
const pointerPart = (k) => String(k).replaceAll('~', '~0').replaceAll('/', '~1');
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const preview = (n) => clip(stringify(n, ''), 70);

function setStatus(text, cls) {
  $('status').textContent = text;
  $('status').className = `status ${cls}`;
}

function errorText(text, err) {
  const { line, col } = lineCol(text, err.pos);
  return text.trim() === '' ? err.message : `Line ${line}, column ${col}: ${err.message}`;
}

function check() {
  const text = input.value;
  parsed = null;
  errorPos = -1;
  const where = $('where');
  where.replaceChildren();
  where.hidden = true;
  try {
    parsed = parseJson(text);
    const n = parsed.dupes.length;
    setStatus(
      describe(parsed.root, text) +
        (n ? ` · duplicate key${n === 1 ? '' : 's'}: ${parsed.dupes.slice(0, 3).join(', ')}` : ''),
      'ok',
    );
  } catch (err) {
    if (err.name !== 'JsonError') throw err;
    errorPos = err.pos;
    setStatus(errorText(text, err), 'bad');
    if (text.trim() !== '') {
      const { line, col } = lineCol(text, err.pos);
      const from = Math.max(0, col - 40);
      const shown = (text.split('\n')[line - 1] ?? '').slice(from, from + 90).replaceAll('\t', ' ');
      where.hidden = false;
      where.append(
        `${from > 0 ? '…' : ''}${shown}\n${' '.repeat(col - 1 - from + (from > 0 ? 1 : 0))}^`,
      );
    }
  }
  for (const id of ['format', 'minify', 'sort'])
    /** @type {HTMLButtonElement} */ ($(id)).disabled = parsed === null;
  if (pane.dataset.tab === 'tree') drawTree();
}

function rewrite(ind, sort = false) {
  if (parsed === null) return;
  input.value = stringify(parsed.root, ind, sort);
  changed.add('json');
  check();
  save();
}

// Everything you change is saved a second after the last edit, a few writes a minute.
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    for (const key of [...changed]) {
      changed.delete(key);
      const value = area(key === 'json' ? 'input' : key).value;
      if (value.length <= 50000)
        dash.storage.set(key, value).catch((err) => dash.log('not saved:', err.code ?? err));
    }
  }, 1000);
}

// ---- Tree ----
function matches(n, key, q) {
  if (key !== null && String(key).toLowerCase().includes(q)) return true;
  return n.t !== 'object' && n.t !== 'array' && String(n.v).toLowerCase().includes(q);
}

// Paths that match the search, with every parent on the way to them.
function keepFor(root, q) {
  const keep = new Set();
  const walk = (n, key, path) => {
    let hit = matches(n, key, q);
    if (n.t === 'object') for (const [k, c] of n.v) hit = walk(c, k, path + keyPath(k)) || hit;
    if (n.t === 'array') n.v.forEach((c, i) => (hit = walk(c, i, `${path}[${i}]`) || hit));
    if (hit) keep.add(path);
    return hit;
  };
  walk(root, null, '$');
  return keep;
}

function drawTree() {
  const tree = $('tree');
  if (parsed === null) {
    tree.replaceChildren(el('p', 'muted', 'Fix the JSON on the Edit tab to see its tree.'));
    return;
  }
  const q = find.value.trim().toLowerCase();
  const keep = q ? keepFor(parsed.root, q) : null;
  const rows = [];
  const walk = (n, key, path, ptr, depth) => {
    if ((keep && !keep.has(path)) || rows.length >= MAX_ROWS) return;
    const box = n.t === 'object' || n.t === 'array';
    const isOpen = box && (keep !== null || expanded.has(path));
    const row = el('div', `row${path === selected ? ' sel' : ''}`);
    row.setAttribute('role', 'treeitem');
    row.style.paddingLeft = `${depth * 14 + 4}px`;
    if (box) row.setAttribute('aria-expanded', String(isOpen));
    const tog = el('button', 'tog', box ? (isOpen ? '▾' : '▸') : '');
    tog.type = 'button';
    tog.tabIndex = -1;
    tog.setAttribute('aria-hidden', 'true');
    if (box)
      tog.addEventListener('click', (e) => {
        e.stopPropagation();
        if (expanded.has(path)) expanded.delete(path);
        else expanded.add(path);
        drawTree();
      });
    row.append(tog);
    if (key !== null)
      row.append(el('span', 'key', typeof key === 'number' ? String(key) : key), ': ');
    const count = box ? n.v.length : 0;
    const val = box
      ? `${n.t === 'object' ? '{' : '['}${count}${n.t === 'object' ? '}' : ']'}${isOpen ? '' : ` ${preview(n)}`}`
      : n.t === 'string'
        ? clip(JSON.stringify(n.v), 200)
        : String(n.v);
    row.append(el('span', `v ${n.t}`, val));
    row.tabIndex = 0;
    const pick = () => {
      selected = path;
      $('path').textContent = path;
      $('pointer').textContent = ptr === '' ? '(whole document)' : ptr;
      $('kind').textContent = box ? `${n.t}, ${count} item${count === 1 ? '' : 's'}` : n.t;
      for (const r of tree.querySelectorAll('.sel')) r.classList.remove('sel');
      row.classList.add('sel');
    };
    row.addEventListener('click', pick);
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        pick();
        if (box) tog.click();
      }
    });
    if (path === selected) queueMicrotask(pick);
    rows.push(row);
    if (!isOpen) return;
    if (n.t === 'object')
      for (const [k, c] of n.v)
        walk(c, k, path + keyPath(k), `${ptr}/${pointerPart(k)}`, depth + 1);
    else n.v.forEach((c, i) => walk(c, i, `${path}[${i}]`, `${ptr}/${i}`, depth + 1));
  };
  walk(parsed.root, null, '$', '', 0);
  if (rows.length >= MAX_ROWS) rows.push(el('p', 'muted', `Showing the first ${MAX_ROWS} rows.`));
  if (keep && keep.size === 0) rows.push(el('p', 'muted', 'Nothing matches.'));
  tree.replaceChildren(...rows);
}

function expandAll() {
  if (parsed === null) return;
  const walk = (n, path) => {
    if (expanded.size > MAX_ROWS) return;
    if (n.t === 'object') {
      expanded.add(path);
      for (const [k, c] of n.v) walk(c, path + keyPath(k));
    } else if (n.t === 'array') {
      expanded.add(path);
      n.v.forEach((c, i) => walk(c, `${path}[${i}]`));
    }
  };
  walk(parsed.root, '$');
  drawTree();
}

// ---- Diff ----
function diff(a, b, path, out) {
  if (out.length >= 500) return;
  if (a.t !== b.t) out.push(['~', path, `${preview(a)} → ${preview(b)}`]);
  else if (a.t === 'object') {
    const am = new Map(a.v);
    const bm = new Map(b.v);
    for (const [k, v] of am)
      if (!bm.has(k)) out.push(['-', path + keyPath(k), preview(v)]);
      else diff(v, bm.get(k), path + keyPath(k), out);
    for (const [k, v] of bm) if (!am.has(k)) out.push(['+', path + keyPath(k), preview(v)]);
  } else if (a.t === 'array') {
    for (let i = 0; i < Math.max(a.v.length, b.v.length); i++)
      if (i >= a.v.length) out.push(['+', `${path}[${i}]`, preview(b.v[i])]);
      else if (i >= b.v.length) out.push(['-', `${path}[${i}]`, preview(a.v[i])]);
      else diff(a.v[i], b.v[i], `${path}[${i}]`, out);
  } else {
    const same = a.t === 'number' ? a.v === b.v || Number(a.v) === Number(b.v) : a.v === b.v;
    if (!same) out.push(['~', path, `${preview(a)} → ${preview(b)}`]);
  }
}

function drawDiff() {
  const list = $('diff');
  const sum = $('diff-sum');
  let a;
  let b;
  try {
    a = parseJson(left.value).root;
  } catch (err) {
    sum.textContent = `Left: ${errorText(left.value, err)}`;
    sum.className = 'sum bad';
    list.replaceChildren();
    return;
  }
  try {
    b = parseJson(right.value).root;
  } catch (err) {
    sum.textContent = `Right: ${errorText(right.value, err)}`;
    sum.className = 'sum bad';
    list.replaceChildren();
    return;
  }
  const out = [];
  diff(a, b, '$', out);
  const n = { '+': 0, '-': 0, '~': 0 };
  for (const [s] of out) n[s]++;
  sum.className = 'sum';
  sum.textContent =
    out.length === 0
      ? 'The two documents hold the same data.'
      : `${n['+']} added · ${n['-']} removed · ${n['~']} changed${out.length >= 500 ? ' (first 500)' : ''}`;
  list.replaceChildren(
    ...out.map(([sign, path, text]) => {
      const li = el('li', { '+': 'add', '-': 'del', '~': 'chg' }[sign]);
      li.append(el('b', '', sign === '-' ? '−' : sign), el('code', '', path), el('span', '', text));
      return li;
    }),
  );
}

async function copy(text, done) {
  try {
    await navigator.clipboard.writeText(text);
    setStatus(done, 'ok');
  } catch {
    setStatus('The browser blocked copying here.', 'bad');
  }
}

function setTab(tab) {
  pane.dataset.tab = tab;
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
  if (tab === 'tree') drawTree();
  if (tab === 'diff') drawDiff();
}

for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => setTab(t.dataset.tab));
input.addEventListener('input', () => {
  clearTimeout(checkTimer);
  checkTimer = setTimeout(check, 200);
  changed.add('json');
  save();
});
for (const key of ['left', 'right'])
  area(key).addEventListener('input', () => {
    clearTimeout(checkTimer);
    checkTimer = setTimeout(drawDiff, 250);
    changed.add(key);
    save();
  });
$('format').addEventListener('click', () => rewrite(indent()));
$('minify').addEventListener('click', () => rewrite(''));
$('sort').addEventListener('click', () => rewrite(indent(), true));
$('copy').addEventListener('click', () => void copy(input.value, 'JSON copied.'));
$('where').addEventListener('click', () => {
  if (errorPos < 0) return;
  input.focus();
  input.setSelectionRange(errorPos, errorPos + 1);
});
find.addEventListener('input', () => drawTree());
$('expand').addEventListener('click', expandAll);
$('collapse').addEventListener('click', () => {
  expanded = new Set(['$']);
  drawTree();
});
$('copy-path').addEventListener('click', () => void copy($('path').textContent, 'Path copied.'));
$('use-doc').addEventListener('click', () => {
  left.value = input.value;
  changed.add('left');
  save();
  drawDiff();
});
$('swap').addEventListener('click', () => {
  [left.value, right.value] = [right.value, left.value];
  changed.add('left');
  changed.add('right');
  save();
  drawDiff();
});

const stored = {};
try {
  for (const key of ['json', 'left', 'right']) stored[key] = await dash.storage.get(key);
} catch (err) {
  dash.log('could not read storage:', err.code ?? err);
}
/** @type {HTMLSelectElement} */ ($('indent')).value = String(dash.props.indent ?? '2 spaces');
input.value =
  typeof stored.json === 'string' ? stored.json : stringify(parseJson(SAMPLE).root, '  ');
left.value =
  typeof stored.left === 'string' ? stored.left : stringify(parseJson(SAMPLE).root, '  ');
right.value =
  typeof stored.right === 'string' ? stored.right : stringify(parseJson(SAMPLE_B).root, '  ');
dash.onProps((p) => {
  /** @type {HTMLSelectElement} */ ($('indent')).value = String(p.indent ?? '2 spaces');
});
check();
// Open the top level, and the first level below it.
if (parsed?.root.t === 'object')
  for (const [k, c] of parsed.root.v)
    if (c.t === 'object' || c.t === 'array') expanded.add(`$${keyPath(k)}`);
setTab(dash.props.tab === 'Edit' ? 'edit' : dash.props.tab === 'Diff' ? 'diff' : 'tree');
