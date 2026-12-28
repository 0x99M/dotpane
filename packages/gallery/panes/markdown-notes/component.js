// One Markdown note with a live preview. The preview is built from DOM nodes (text nodes only,
// safe links), never from HTML strings. The note is kept in dash.storage.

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

const pane = /** @type {HTMLElement} */ (document.querySelector('.pane'));
const src = /** @type {HTMLTextAreaElement} */ (document.getElementById('src'));
const out = document.getElementById('out');
const status = document.getElementById('status');
const SAMPLE = [
  '# Notes',
  '',
  'Write in **Markdown**; the preview follows as you type.',
  '',
  '## This week',
  '- [x] Sketch the new pane',
  '- [ ] Write the *tests*',
  '- [ ] Send the update',
  '',
  '> Small steps, every day.',
  '',
  'Use `code`, [links](https://example.com) and',
  '```',
  'code blocks',
  '```',
].join('\n');
let timer;

function setView(view) {
  pane.dataset.view = view;
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.view === view));
}

function words(text) {
  return (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length;
}

function render() {
  out.replaceChildren(renderMarkdown(src.value));
  if (src.value.trim() === '') out.append(el('p', 'muted', 'Nothing written yet.'));
  status.textContent = `${words(src.value)} words`;
}

// Saved a second after the last key, which keeps well under 60 writes a minute.
function save() {
  clearTimeout(timer);
  status.textContent = 'Saving…';
  timer = setTimeout(() => {
    dash.storage
      .set('note', src.value)
      .then(() => {
        status.textContent = `${words(src.value)} words · saved`;
      })
      .catch((err) => {
        status.textContent = `Not saved (${err.code ?? 'error'})`;
      });
  }, 1000);
}

for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => setView(t.dataset.view));
src.addEventListener('input', () => {
  render();
  save();
});

let stored;
try {
  stored = await dash.storage.get('note');
} catch (err) {
  dash.log('could not read the note:', err.code ?? err);
}
src.value = typeof stored === 'string' ? stored : SAMPLE;
setView(dash.props.open === 'Write' ? 'write' : 'preview');
dash.onProps((props) => setView(props.open === 'Write' ? 'write' : 'preview'));
render();
