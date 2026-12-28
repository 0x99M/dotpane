// Many notes in colours, with pins and search, each its own dash.storage value. Notes are
// written in a small Markdown subset that is drawn with DOM nodes, never as HTML.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const COLOURS = ['yellow', 'lime', 'blue', 'pink', 'grey'];
const MAX_NOTES = 60;
const KEY = /^n:([a-z0-9]{1,16})$/u;
const list = document.getElementById('list');
const text = /** @type {HTMLTextAreaElement} */ (document.getElementById('text'));
const view = document.getElementById('view');
const status = document.getElementById('status');
const search = /** @type {HTMLInputElement} */ (document.getElementById('search'));

function clean(id, v) {
  if (v === null || typeof v !== 'object' || typeof v.t !== 'string') return null;
  return {
    id,
    t: v.t.slice(0, 8000),
    c: COLOURS.includes(v.c) ? v.c : 'yellow',
    p: v.p === true,
    u: Number.isFinite(v.u) ? v.u : 0,
  };
}

let notes = [];
try {
  for (const key of await dash.storage.keys()) {
    const m = KEY.exec(key);
    const note = m ? clean(m[1], await dash.storage.get(key)) : null;
    if (note) notes.push(note);
  }
} catch (err) {
  dash.log('could not read notes:', err.code ?? err);
}
const dirty = new Set();
const gone = new Set();
let timer;
let editing = false;
let current = '';

function newId() {
  return (Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36)).slice(0, 16);
}

// Writes go out 1.5 s after the last change: one per changed note, well under 60 a minute.
function save() {
  clearTimeout(timer);
  status.textContent = 'Saving…';
  timer = setTimeout(async () => {
    try {
      for (const id of [...gone]) {
        gone.delete(id);
        await dash.storage.remove(`n:${id}`);
      }
      for (const id of [...dirty]) {
        dirty.delete(id);
        const n = notes.find((x) => x.id === id);
        if (n) await dash.storage.set(`n:${id}`, { t: n.t, c: n.c, p: n.p, u: n.u });
      }
      status.textContent = 'Saved';
    } catch (err) {
      status.textContent = err.code === 'LIMIT_REACHED' ? 'Storage full, not saved' : 'Not saved';
      dash.log('not saved:', err.code ?? err);
    }
  }, 1500);
}

function touch(note) {
  note.u = Date.now();
  dirty.add(note.id);
  save();
}

if (notes.length === 0) {
  const welcome = {
    id: newId(),
    t: '# Welcome\nNotes take **bold**, *italics* and lists:\n- pin a note to keep it on top\n- pick a colour\n\nLinks work too: [example.com](https://example.com)',
    c: 'lime',
    p: true,
    u: Date.now(),
  };
  notes.push(welcome);
  touch(welcome);
}
current = notes[0].id;

// --- Markdown subset: headings, lists, paragraphs; **bold**, *italic*, `code`, links. ---
const INLINE =
  /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])|\*([^*\s][^*]*)\*|_([^_\s][^_]*)_/gu;

function safeHref(url) {
  try {
    const u = new URL(url);
    return ['http:', 'https:', 'mailto:'].includes(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
}

function inline(parent, source) {
  let last = 0;
  for (const m of source.matchAll(INLINE)) {
    if (m.index > last) parent.append(source.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[1] !== undefined) {
      const b = document.createElement('strong');
      inline(b, m[1]);
      parent.append(b);
    } else if (m[2] !== undefined) {
      const c = document.createElement('code');
      c.textContent = m[2];
      parent.append(c);
    } else if (m[3] !== undefined || m[5] !== undefined) {
      const label = m[3] ?? m[5];
      const href = safeHref(m[4] ?? m[5]);
      if (href === null) {
        parent.append(m[0]);
        continue;
      }
      const a = document.createElement('a');
      a.href = href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = label;
      parent.append(a);
    } else {
      const i = document.createElement('em');
      inline(i, m[6] ?? m[7]);
      parent.append(i);
    }
  }
  if (last < source.length) parent.append(source.slice(last));
}

function markdown(source) {
  const out = [];
  /** @type {HTMLElement | null} */
  let listEl = null;
  let para = null;
  for (const line of source.split('\n')) {
    const heading = /^(#{1,3})\s+(.*)$/u.exec(line);
    const bullet = /^\s*[-*+]\s+(.*)$/u.exec(line);
    const numbered = /^\s*\d{1,3}[.)]\s+(.*)$/u.exec(line);
    if (bullet || numbered) {
      const tag = bullet ? 'UL' : 'OL';
      if (listEl?.tagName !== tag) {
        listEl = document.createElement(tag.toLowerCase());
        out.push(listEl);
      }
      const li = document.createElement('li');
      inline(li, (bullet ?? numbered)[1]);
      listEl.append(li);
      para = null;
      continue;
    }
    listEl = null;
    if (heading) {
      const h = document.createElement(`h${heading[1].length + 2}`);
      inline(h, heading[2]);
      out.push(h);
      para = null;
    } else if (line.trim() === '') {
      para = null;
    } else {
      if (para) para.append(document.createElement('br'));
      else {
        para = document.createElement('p');
        out.push(para);
      }
      inline(para, line);
    }
  }
  return out;
}

const titleOf = (n) =>
  n.t
    .split('\n')
    .map((l) => l.replace(/^[#>\-*+\s]+|[*_`]/gu, '').trim())
    .find((l) => l !== '') ?? 'Empty note';

function renderList(focusId) {
  const q = search.value.trim().toLowerCase();
  const shown = notes
    .filter((n) => q === '' || n.t.toLowerCase().includes(q))
    .sort((a, b) => Number(b.p) - Number(a.p) || b.u - a.u);
  /** @type {HTMLButtonElement | undefined} */
  let focus;
  list.replaceChildren(
    ...shown.map((n) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `item ${n.c}`;
      b.setAttribute('aria-current', String(n.id === current));
      const title = document.createElement('span');
      title.className = 'title';
      title.textContent = `${n.p ? '📌 ' : ''}${titleOf(n)}`;
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = n.u
        ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(n.u)
        : '';
      b.append(title, when);
      b.addEventListener('click', () => {
        current = n.id;
        editing = n.t.trim() === '';
        render(`item:${n.id}`);
      });
      if (focusId === `item:${n.id}`) focus = b;
      li.append(b);
      return li;
    }),
  );
  document.getElementById('count').textContent =
    shown.length === notes.length
      ? `${notes.length} note${notes.length === 1 ? '' : 's'}`
      : `${shown.length} of ${notes.length} match`;
  /** @type {HTMLButtonElement} */ (document.getElementById('new')).disabled =
    notes.length >= MAX_NOTES;
  return focus;
}

function renderSheet() {
  const note = notes.find((n) => n.id === current);
  const sheet = document.getElementById('sheet');
  const tools = /** @type {NodeListOf<HTMLButtonElement>} */ (
    document.querySelectorAll('.tools button')
  );
  if (!note) {
    sheet.className = 'sheet grey';
    text.hidden = true;
    view.hidden = false;
    view.replaceChildren('Pick a note or make a new one.');
    for (const b of tools) b.disabled = true;
    return;
  }
  for (const b of tools) b.disabled = false;
  sheet.className = `sheet ${note.c}`;
  document.getElementById('mode').textContent = editing ? 'Done' : 'Edit';
  const pin = document.getElementById('pin');
  pin.setAttribute('aria-pressed', String(note.p));
  pin.textContent = note.p ? 'Pinned' : 'Pin';
  document.getElementById('colours').replaceChildren(
    ...COLOURS.map((c) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `swatch ${c}`;
      b.setAttribute('aria-label', c);
      b.setAttribute('aria-pressed', String(note.c === c));
      b.addEventListener('click', () => {
        note.c = c;
        touch(note);
        render();
        /** @type {HTMLButtonElement | null} */ (document.querySelector(`.swatch.${c}`))?.focus();
      });
      return b;
    }),
  );
  text.hidden = !editing;
  view.hidden = editing;
  if (editing) {
    if (document.activeElement !== text) text.value = note.t;
  } else {
    const nodes = markdown(note.t);
    if (nodes.length === 0) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = 'Empty note. Press Edit to write.';
      nodes.push(p);
    }
    view.replaceChildren(...nodes);
  }
}

function render(focusId) {
  const focus = renderList(focusId);
  renderSheet();
  focus?.focus();
}

text.addEventListener('input', () => {
  const note = notes.find((n) => n.id === current);
  if (!note) return;
  note.t = text.value.slice(0, 8000);
  touch(note);
  renderList();
});
search.addEventListener('input', () => renderList());
document.getElementById('new').addEventListener('click', () => {
  if (notes.length >= MAX_NOTES) return;
  const note = { id: newId(), t: '', c: 'yellow', p: false, u: Date.now() };
  notes.push(note);
  current = note.id;
  editing = true;
  search.value = '';
  touch(note);
  render();
  text.focus();
});
document.getElementById('mode').addEventListener('click', () => {
  editing = !editing;
  render();
  if (editing) text.focus();
  else document.getElementById('mode').focus();
});
document.getElementById('pin').addEventListener('click', () => {
  const note = notes.find((n) => n.id === current);
  if (!note) return;
  note.p = !note.p;
  touch(note);
  render();
  document.getElementById('pin').focus();
});

// Delete asks once: the first press turns the button into a confirm for three seconds.
let armed;
const del = document.getElementById('delete');
del.addEventListener('click', () => {
  if (armed === undefined) {
    del.textContent = 'Sure?';
    del.classList.add('armed');
    armed = setTimeout(() => {
      armed = undefined;
      del.textContent = 'Delete';
      del.classList.remove('armed');
    }, 3000);
    return;
  }
  clearTimeout(armed);
  armed = undefined;
  del.textContent = 'Delete';
  del.classList.remove('armed');
  notes = notes.filter((n) => n.id !== current);
  dirty.delete(current);
  gone.add(current);
  current = notes[0]?.id ?? '';
  editing = false;
  save();
  render();
});

render();
