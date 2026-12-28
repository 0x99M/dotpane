// Compares two texts line by line with Myers' diff as you type: removed and added lines with
// their line numbers, unchanged stretches folded. Both texts are kept in dash.storage.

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

// Elements by id, typed loosely: each id is a known textarea, span, button or list.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const left = $('left');
const right = $('right');
const list = $('diff');
const SAMPLE_OLD = `# Server settings
host = "0.0.0.0"
port = 8080
workers = 4
log_level = "info"

[database]
url = "postgres://db.example.com/app"
pool = 10
timeout = 30`;
const SAMPLE_NEW = `# Server settings
host = "0.0.0.0"
port = 8443
workers = 8
log_level = "info"
tls = true

[database]
url = "postgres://db.example.com/app"
pool = 20`;

let context = 3;
let opened = new Set();
let timer;
let saveTimer;

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function row(kind, oldNo, newNo, mark, text) {
  const li = el('li', kind);
  li.append(
    el('span', 'n', oldNo < 0 ? '' : String(oldNo + 1)),
    el('span', 'n', newNo < 0 ? '' : String(newNo + 1)),
    el('span', 'm', mark),
    el('span', 't', text),
  );
  return li;
}

function setSum(parts) {
  $('sum').replaceChildren(...parts.map(([cls, text]) => el('span', cls, text)));
}

function render() {
  const a = splitLines(left.value);
  const b = splitLines(right.value);
  list.replaceChildren();
  if (a.length === 0 && b.length === 0) {
    setSum([['same', 'Paste two texts to compare']]);
    list.append(el('li', 'note', 'The differences show here.'));
    return;
  }
  if (a.length > MAX_LINES || b.length > MAX_LINES) {
    setSum([['minus', `Too long: up to ${MAX_LINES.toLocaleString()} lines a side`]]);
    return;
  }
  const { ops, exact } = diffKeys(a, b);
  let added = 0;
  let removed = 0;
  for (const [op] of ops) {
    if (op === '+') added++;
    else if (op === '-') removed++;
  }
  const same = ops.length - added - removed;
  if (added + removed === 0) setSum([['plus', 'The texts are the same']]);
  else
    setSum([
      ['plus', `+${added} `],
      ['minus', `−${removed} `],
      ['same', `· ${same} unchanged${exact ? '' : ' · too different to match closely'}`],
    ]);

  // Rows within `context` of a change stay; the rest fold into one row per stretch.
  const keep = new Uint8Array(ops.length);
  ops.forEach(([op], i) => {
    if (op === '=' && context !== Infinity) return;
    const from = Math.max(0, i - context);
    const to = Math.min(ops.length - 1, i + context);
    for (let k = from; k <= to; k++) keep[k] = 1;
  });
  const out = [];
  for (let i = 0; i < ops.length && out.length < MAX_ROWS;) {
    if (!keep[i] && !opened.has(i) && !keep[i + 1] && i + 1 < ops.length) {
      const start = i;
      while (i < ops.length && !keep[i]) i++;
      const n = i - start;
      const li = el('li', 'gap');
      const btn = el('button', '', `⋯ ${n} unchanged lines`);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        for (let k = start; k < start + n; k++) opened.add(k);
        render();
      });
      li.append(btn);
      out.push(li);
      continue;
    }
    const [op, ia, jb] = ops[i];
    if (op === '=') out.push(row('', ia, jb, ' ', a[ia]));
    else if (op === '-') out.push(row('del', ia, -1, '−', a[ia]));
    else out.push(row('add', -1, jb, '+', b[jb]));
    i++;
  }
  if (out.length >= MAX_ROWS) out.push(el('li', 'note', `Showing the first ${MAX_ROWS} rows.`));
  list.append(...out);
}

// Saved a second after the last change; very long texts are compared but not kept.
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    for (const [key, area] of [
      ['left', left],
      ['right', right],
    ]) {
      if (area.value.length > 30000) continue;
      dash.storage.set(key, area.value).catch((err) => dash.log('not saved:', err.code ?? err));
    }
  }, 1000);
}

function changed() {
  opened = new Set();
  clearTimeout(timer);
  timer = setTimeout(render, 200);
  save();
}

left.addEventListener('input', changed);
right.addEventListener('input', changed);
$('swap').addEventListener('click', () => {
  [left.value, right.value] = [right.value, left.value];
  opened = new Set();
  render();
  save();
});

function applyProps(props) {
  context = String(props.show).startsWith('The whole') ? Infinity : 3;
  render();
}

let stored = [undefined, undefined];
try {
  stored = await Promise.all([dash.storage.get('left'), dash.storage.get('right')]);
} catch (err) {
  dash.log('could not read the texts:', err.code ?? err);
}
const fresh = stored[0] === undefined && stored[1] === undefined;
left.value = typeof stored[0] === 'string' ? stored[0] : fresh ? SAMPLE_OLD : '';
right.value = typeof stored[1] === 'string' ? stored[1] : fresh ? SAMPLE_NEW : '';
dash.onProps(applyProps);
applyProps(dash.props);
