// A Markdown notebook: up to 60 notes with search, #tags, tables and task boxes ticked in the
// preview. The preview is built from DOM nodes only; each note is its own dash.storage value.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

// Markdown to DOM nodes. Text only ever goes into text nodes; links and images keep only
// http(s) and mailto addresses, so nothing typed can run as code.
const INLINE = new RegExp(
  [
    '`([^`]+)`',
    '!\\[([^\\]]*)\\]\\((https:[^)\\s]+)\\)',
    '\\[([^\\]]+)\\]\\(([^)\\s]+)\\)',
    '\\*\\*(.+?)\\*\\*',
    '__(.+?)__',
    '~~(.+?)~~',
    '\\*([^*\\s](?:[^*]*[^*\\s])?)\\*',
    '(?<![\\w])_([^_\\s](?:[^_]*[^_\\s])?)_(?![\\w])',
    '(https?://[^\\s<]*[^\\s<.,:;"\')\\]])',
  ].join('|'),
  'u',
);
const SAFE_URL = /^(https?:\/\/|mailto:)/iu;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/u;
const TASK = /^\[( |x|X)\]\s+/u;
const FENCE = /^\s*(```|~~~)/u;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/u;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)(\s+#+)?\s*$/u;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function link(href, children) {
  if (!SAFE_URL.test(href)) return null;
  const a = el('a');
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.append(...children);
  return a;
}

function inline(text, parent, depth = 0) {
  let rest = text;
  while (rest !== '') {
    const m = depth > 6 ? null : INLINE.exec(rest);
    if (m === null) {
      parent.append(rest);
      return;
    }
    if (m.index > 0) parent.append(rest.slice(0, m.index));
    rest = rest.slice(m.index + m[0].length);
    let node;
    if (m[1] !== undefined) node = el('code', '', m[1]);
    else if (m[3] !== undefined) {
      node = el('img');
      node.src = m[3];
      node.alt = m[2];
      node.loading = 'lazy';
    } else if (m[5] !== undefined) {
      const span = el('span');
      inline(m[4], span, depth + 1);
      node = link(m[5], [...span.childNodes]);
    } else if (m[11] !== undefined) node = link(m[11], [m[11]]);
    else {
      const [tag, inner] =
        m[6] !== undefined || m[7] !== undefined
          ? ['strong', m[6] ?? m[7]]
          : m[8] !== undefined
            ? ['del', m[8]]
            : ['em', m[9] ?? m[10]];
      node = el(tag);
      inline(inner, node, depth + 1);
    }
    parent.append(node ?? m[0]);
  }
}

function isBlockStart(line, next, tables) {
  return (
    FENCE.test(line) ||
    HEADING.test(line) ||
    RULE.test(line) ||
    /^\s{0,3}>/u.test(line) ||
    ITEM.test(line) ||
    (tables && isTable(line, next))
  );
}

const SPLIT_ROW = (line) =>
  line
    .trim()
    .replace(/^\||\|$/gu, '')
    .split(/(?<!\\)\|/u)
    .map((c) => c.trim().replace(/\\\|/gu, '|'));
const isTable = (line, next) =>
  line.includes('|') && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/u.test(next ?? '');

/**
 * @param {string} src
 * @param {{ tables?: boolean, tasks?: (n: number, done: boolean) => void }} [opts]
 * @param {{ n: number }} [count] task boxes seen so far, in source order
 */
function renderMarkdown(src, opts = {}, count = { n: 0 }, depth = 0) {
  const out = document.createDocumentFragment();
  const lines = src.replace(/\r\n?/gu, '\n').split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === '') {
      i++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const body = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
      i++;
      const pre = el('pre');
      pre.append(el('code', '', body.join('\n')));
      out.append(pre);
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      const node = el(`h${h[1].length}`);
      inline(h[2], node);
      out.append(node);
      i++;
      continue;
    }
    if (RULE.test(line)) {
      out.append(el('hr'));
      i++;
      continue;
    }
    if (/^\s{0,3}>/u.test(line)) {
      const body = [];
      while (i < lines.length && /^\s{0,3}>/u.test(lines[i]))
        body.push(lines[i++].replace(/^\s{0,3}>\s?/u, ''));
      const q = el('blockquote');
      q.append(
        depth < 8 ? renderMarkdown(body.join('\n'), opts, count, depth + 1) : body.join(' '),
      );
      out.append(q);
      continue;
    }
    if (opts.tables && isTable(line, lines[i + 1])) {
      const align = SPLIT_ROW(lines[i + 1]).map((c) =>
        c.endsWith(':') ? (c.startsWith(':') ? 'center' : 'right') : 'left',
      );
      const table = el('table');
      const head = el('tr');
      SPLIT_ROW(line).forEach((c, k) => {
        const th = el('th');
        th.style.textAlign = align[k] ?? 'left';
        inline(c, th);
        head.append(th);
      });
      const thead = el('thead');
      thead.append(head);
      const tbody = el('tbody');
      i += 2;
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
        const tr = el('tr');
        SPLIT_ROW(lines[i++]).forEach((c, k) => {
          const td = el('td');
          td.style.textAlign = align[k] ?? 'left';
          inline(c, td);
          tr.append(td);
        });
        tbody.append(tr);
      }
      table.append(thead, tbody);
      const wrap = el('div', 'table');
      wrap.append(table);
      out.append(wrap);
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      const indent = item[1].length;
      const ordered = /\d/u.test(item[2]);
      const list = el(ordered ? 'ol' : 'ul');
      if (ordered && parseInt(item[2], 10) !== 1)
        list.setAttribute('start', String(parseInt(item[2], 10)));
      while (i < lines.length) {
        const m = ITEM.exec(lines[i]);
        if (!m || m[1].length !== indent || /\d/u.test(m[2]) !== ordered) break;
        const body = [m[3]];
        i++;
        while (i < lines.length) {
          const l = lines[i];
          const sub = ITEM.exec(l);
          if (l.trim() === '') {
            const nextIndent = /^\s*/u.exec(lines[i + 1] ?? '')[0].length;
            if (nextIndent <= indent) break;
          } else if (sub && sub[1].length <= indent) break;
          else if (
            !sub &&
            /^\s*/u.exec(l)[0].length <= indent &&
            isBlockStart(l, lines[i + 1], opts.tables)
          )
            break;
          body.push(l.slice(Math.min(indent + 2, /^\s*/u.exec(l)[0].length)));
          i++;
        }
        const li = el('li');
        let first = body[0];
        const task = TASK.exec(first);
        if (task) {
          const box = /** @type {HTMLInputElement} */ (el('input'));
          box.type = 'checkbox';
          box.checked = task[1] !== ' ';
          const n = count.n++;
          if (opts.tasks) box.addEventListener('change', () => opts.tasks(n, box.checked));
          else box.disabled = true;
          li.className = 'task';
          li.append(box);
          first = first.slice(task[0].length);
        }
        const rest = body.slice(1).join('\n');
        if (rest.trim() === '') inline(first, li);
        else {
          const p = el('span');
          inline(first, p);
          li.append(p, depth < 8 ? renderMarkdown(rest, opts, count, depth + 1) : rest);
        }
        list.append(li);
      }
      out.append(list);
      continue;
    }
    const para = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      (para.length === 0 || !isBlockStart(lines[i], lines[i + 1], opts.tables))
    )
      para.push(lines[i++].trim());
    const p = el('p');
    para.forEach((l, k) => {
      if (k > 0) p.append(el('br'));
      inline(l, p);
    });
    out.append(p);
  }
  return out;
}

const $ = (id) => document.getElementById(id);
const pane = /** @type {HTMLElement} */ (document.querySelector('.pane'));
const src = /** @type {HTMLTextAreaElement} */ ($('src'));
const search = /** @type {HTMLInputElement} */ ($('search'));
const MAX_NOTES = 60;
const TAG = /(?:^|\s)#([\p{L}\p{N}_-]{1,30})/gu;
/** @type {{ id: string, text: string, updated: number }[]} */
let notes = [];
let current = '';
let tag = '';
const dirty = new Set();
let timer;

const SAMPLES = [
  [
    '# Welcome',
    '',
    'This notebook keeps **several notes** in the pane. Write tags like `#ideas` in a note to',
    'group it, and use the search box to find words across all notes.',
    '',
    '- [x] Tick task boxes right in the preview',
    '- [ ] Add a table',
    '',
    '| Shortcut | Does |',
    '| --- | --- |',
    '| `**bold**` | **bold** |',
    '| `~~gone~~` | ~~gone~~ |',
  ].join('\n'),
  [
    '# Planning call',
    '#work',
    '',
    '1. Agree the release date',
    '2. Split the tasks',
    '',
    '> Ship the small version first.',
  ].join('\n'),
  [
    '# Reading list',
    '#personal',
    '',
    '- [ ] The Pragmatic Programmer',
    '- [ ] A book on design',
  ].join('\n'),
];

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function titleOf(text) {
  const line = text.split('\n').find((l) => l.trim() !== '' && !/^\s*#[^\s#]/u.test(l)) ?? '';
  const t = line.replace(/^\s*(#{1,6}\s+|[-*+]\s+(\[[ xX]\]\s+)?|>\s*|\d+[.)]\s+)/u, '').trim();
  return t.replace(/[*_`~]/gu, '').slice(0, 60) || 'Untitled';
}

function tagsOf(text) {
  const out = new Set();
  for (const m of text.matchAll(TAG)) out.add(m[1].toLowerCase());
  return [...out];
}

const words = (text) => (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length;

function ago(t) {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

const note = () => notes.find((n) => n.id === current);

function visible() {
  const terms = search.value.toLowerCase().split(/\s+/u).filter(Boolean);
  return [...notes]
    .sort((a, b) => b.updated - a.updated)
    .filter(
      (n) =>
        (tag === '' || tagsOf(n.text).includes(tag)) &&
        terms.every((t) => n.text.toLowerCase().includes(t)),
    );
}

function drawList() {
  const all = new Map();
  for (const n of notes) for (const t of tagsOf(n.text)) all.set(t, (all.get(t) ?? 0) + 1);
  if (tag !== '' && !all.has(tag)) tag = '';
  const chips = [...all.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  $('tags').replaceChildren(
    ...chips.slice(0, 20).map(([t, n]) => {
      const b = el('button', 'chip', `#${t} ${n}`);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(t === tag));
      b.addEventListener('click', () => {
        tag = tag === t ? '' : t;
        drawList();
      });
      return b;
    }),
  );
  const list = visible();
  $('list').replaceChildren(
    ...list.map((n) => {
      const li = el('li');
      const b = el('button');
      b.type = 'button';
      b.setAttribute('aria-current', String(n.id === current));
      const tags = tagsOf(n.text)
        .map((t) => `#${t}`)
        .join(' ');
      b.append(
        el('b', '', titleOf(n.text)),
        el('small', '', `${ago(n.updated)}${tags ? ` · ${tags}` : ''}`),
      );
      b.addEventListener('click', () => open(n.id));
      li.append(b);
      return li;
    }),
  );
  if (list.length === 0)
    $('list').append(el('li', 'none', notes.length ? 'No note matches.' : 'No notes yet.'));
  $('count').textContent = `${notes.length} of ${MAX_NOTES}`;
  /** @type {HTMLButtonElement} */ ($('new')).disabled = notes.length >= MAX_NOTES;
}

// Flip the n-th task box in the source, skipping fenced code like the renderer does.
function toggleTask(n, done) {
  const n0 = note();
  if (!n0) return;
  const lines = n0.text.split('\n');
  let fence = '';
  let k = 0;
  for (let i = 0; i < lines.length; i++) {
    const f = FENCE.exec(lines[i]);
    if (f && (fence === '' || lines[i].trim().startsWith(fence))) {
      fence = fence === '' ? f[1] : '';
      continue;
    }
    if (fence !== '') continue;
    const m = /^((?:\s*>)*\s*(?:[-*+]|\d{1,9}[.)])\s+)\[( |x|X)\]/u.exec(lines[i]);
    if (m && k++ === n) {
      lines[i] = `${m[1]}[${done ? 'x' : ' '}]${lines[i].slice(m[0].length)}`;
      break;
    }
  }
  change(lines.join('\n'));
}

function drawNote() {
  const n = note();
  $('editor').hidden = !n;
  $('empty').hidden = Boolean(n);
  if (!n) return;
  if (src.value !== n.text) src.value = n.text;
  $('out').replaceChildren(renderMarkdown(n.text, { tables: true, tasks: toggleTask }));
  if (n.text.trim() === '') $('out').append(el('p', 'muted', 'Nothing written yet.'));
  const open = (n.text.match(/^\s*(?:[-*+]|\d+[.)])\s+\[ \]/gmu) ?? []).length;
  $('status').textContent =
    `${words(n.text)} words · ${open} open task${open === 1 ? '' : 's'} · edited ${ago(n.updated)}`;
}

function open(id) {
  current = id;
  drawList();
  drawNote();
}

function setView(view) {
  pane.dataset.view = view;
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.view === view));
}

function change(text) {
  const n = note();
  if (!n) return;
  n.text = text;
  n.updated = Date.now();
  dirty.add(n.id);
  drawNote();
  drawList();
  save();
}

const index = () => notes.map((n) => ({ id: n.id, updated: n.updated }));

// Changed notes and the index are written 1.5 s after the last edit: a few writes a minute.
function save() {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    try {
      for (const id of [...dirty]) {
        const n = notes.find((x) => x.id === id);
        dirty.delete(id);
        if (n) await dash.storage.set(`n:${id}`, n.text);
      }
      await dash.storage.set('index', index());
    } catch (err) {
      $('status').textContent = `Not saved (${err.code ?? 'error'}). Pane storage holds 256 KB.`;
    }
  }, 1500);
}

function create(text) {
  if (notes.length >= MAX_NOTES) return;
  const n = { id: newId(), text, updated: Date.now() };
  notes.push(n);
  dirty.add(n.id);
  search.value = '';
  tag = '';
  open(n.id);
  save();
}

let armed;
$('delete').addEventListener('click', () => {
  const b = $('delete');
  if (!armed) {
    b.textContent = 'Delete this note?';
    b.classList.add('armed');
    armed = setTimeout(() => {
      armed = undefined;
      b.textContent = 'Delete';
      b.classList.remove('armed');
    }, 3000);
    return;
  }
  clearTimeout(armed);
  armed = undefined;
  b.textContent = 'Delete';
  b.classList.remove('armed');
  const id = current;
  notes = notes.filter((n) => n.id !== id);
  dirty.delete(id);
  dash.storage.remove(`n:${id}`).catch((err) => dash.log('not removed:', err.code ?? err));
  save();
  current = visible()[0]?.id ?? '';
  drawList();
  drawNote();
});
$('new').addEventListener('click', () => {
  create(tag ? `# New note\n#${tag}\n\n` : '# New note\n\n');
  setView(pane.dataset.view === 'preview' ? 'write' : pane.dataset.view);
  src.focus();
});
$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(src.value);
    $('status').textContent = 'Markdown copied.';
  } catch {
    setView('write');
    src.select();
    $('status').textContent = 'Press Ctrl+C or ⌘C to copy.';
  }
});
search.addEventListener('input', drawList);
src.addEventListener('input', () => change(src.value));
for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => setView(t.dataset.view));

/** @type {any} */
let stored;
try {
  stored = await dash.storage.get('index');
  if (Array.isArray(stored))
    for (const entry of stored.slice(0, MAX_NOTES)) {
      if (typeof entry?.id !== 'string' || !/^[a-z0-9]{1,24}$/u.test(entry.id)) continue;
      const text = await dash.storage.get(`n:${entry.id}`);
      if (typeof text === 'string')
        notes.push({ id: entry.id, text, updated: Number(entry.updated) || Date.now() });
    }
} catch (err) {
  dash.log('could not read notes:', err.code ?? err);
}
if (!Array.isArray(stored)) {
  const now = Date.now();
  notes = SAMPLES.map((text, i) => ({ id: `s${i}`, text, updated: now - i * 3_600_000 }));
  // The samples are stored with the first change, so an untouched pane writes nothing.
  for (const n of notes) dirty.add(n.id);
}
setView(
  dash.props.view === 'Write' ? 'write' : dash.props.view === 'Preview' ? 'preview' : 'split',
);
dash.onProps((p) =>
  setView(p.view === 'Write' ? 'write' : p.view === 'Preview' ? 'preview' : 'split'),
);
open(visible()[0]?.id ?? '');
