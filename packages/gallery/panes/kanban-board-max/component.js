// A kanban board kept in dash.storage: labels, due dates, limits per column (from settings such
// as "Doing /3"), a card editor, search, and an archive that done cards can be restored from.
const board = document.getElementById('board');
const title = /** @type {HTMLInputElement} */ (document.getElementById('title'));
const find = /** @type {HTMLInputElement} */ (document.getElementById('find'));
const stats = document.getElementById('stats');
const archiveBox = document.getElementById('archive');
const showArchive = document.getElementById('show-archive');
const editor = /** @type {HTMLDialogElement} */ (document.getElementById('editor'));
const fields = {
  title: /** @type {HTMLInputElement} */ (document.getElementById('e-title')),
  notes: /** @type {HTMLTextAreaElement} */ (document.getElementById('e-notes')),
  label: /** @type {HTMLSelectElement} */ (document.getElementById('e-label')),
  due: /** @type {HTMLInputElement} */ (document.getElementById('e-due')),
};
const DATE = /^\d{4}-\d{2}-\d{2}$/u;

let columns = [];
let labels = [];
let cards = [];
let archived = [];
let editing = null;
let timer = 0;

function parseColumns(props) {
  const raw =
    Array.isArray(props.columns) && props.columns.length > 0
      ? props.columns
      : ['To do', 'Doing', 'Done'];
  return raw.slice(0, 8).map((text) => {
    const m = /^(.*?)\s*\/\s*(\d{1,2})\s*$/u.exec(String(text));
    return m
      ? { name: m[1].trim() || 'Column', limit: Number(m[2]) }
      : { name: String(text).trim() || 'Column', limit: 0 };
  });
}

function parseLabels(props) {
  return (Array.isArray(props.labels) ? props.labels : [])
    .map((l) => String(l).trim())
    .filter(Boolean)
    .slice(0, 12);
}

function clean(list) {
  return (Array.isArray(list) ? list : [])
    .filter((c) => c && typeof c.title === 'string')
    .map((c) => ({
      id: Number(c.id) || Date.now() + Math.random(),
      title: c.title.slice(0, 120),
      notes: typeof c.notes === 'string' ? c.notes.slice(0, 2000) : '',
      label: typeof c.label === 'string' ? c.label : '',
      due: typeof c.due === 'string' && DATE.test(c.due) ? c.due : '',
      col: Number.isInteger(c.col) && c.col >= 0 ? c.col : 0,
      done: typeof c.done === 'string' ? c.done : '',
    }));
}

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    Promise.all([
      dash.storage.set('cards', cards),
      dash.storage.set('archive', archived.slice(-300)),
    ]).catch((err) => dash.log('not saved:', err?.code ?? err));
  }, 1000);
}

const todayKey = () => new Date().toLocaleDateString('en-CA');
const lastCol = () => columns.length - 1;
const colOf = (card) => Math.min(card.col, lastCol());

function dueText(due) {
  if (!due) return null;
  const days = Math.round(
    (Date.parse(`${due}T00:00:00`) - Date.parse(`${todayKey()}T00:00:00`)) / 86400000,
  );
  if (!Number.isFinite(days)) return null;
  if (days === 0) return { text: 'Due today', late: false };
  if (days < 0) return { text: `${String(-days)} d late`, late: true };
  return { text: days === 1 ? 'Due tomorrow' : `Due in ${String(days)} d`, late: false };
}

function matches(card, q) {
  if (q === '') return true;
  return `${card.title} ${card.notes} ${card.label}`.toLowerCase().includes(q);
}

function move(card, by, focusSelector) {
  const to = colOf(card) + by;
  if (to < 0 || to > lastCol()) return;
  card.col = to;
  save();
  render(card.id, focusSelector);
}

function render(focusId, focusSelector = '.open') {
  const q = find.value.trim().toLowerCase();
  /** @type {HTMLElement | null} */
  let focus = null;
  let late = 0;
  board.replaceChildren(
    ...columns.map((column, c) => {
      const section = document.createElement('section');
      section.className = 'column';
      section.setAttribute('aria-label', column.name);
      const mine = cards.filter((card) => colOf(card) === c);
      const over = column.limit > 0 && mine.length > column.limit;
      section.classList.toggle('over', over);
      const head = document.createElement('h2');
      const name = document.createElement('span');
      name.textContent = column.name;
      const count = document.createElement('span');
      count.className = 'count';
      count.textContent =
        column.limit > 0 ? `${String(mine.length)}/${String(column.limit)}` : String(mine.length);
      if (over)
        count.setAttribute(
          'aria-label',
          `${String(mine.length)} cards, over the limit of ${String(column.limit)}`,
        );
      head.append(name, count);
      section.append(head);
      for (const card of mine) {
        const due = dueText(card.due);
        if (due?.late && c < lastCol()) late += 1;
        if (!matches(card, q)) continue;
        const el = document.createElement('article');
        el.className = 'card';
        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'open';
        open.textContent = card.title;
        open.dataset.dashPrivate = '';
        open.setAttribute('aria-label', `Edit ${card.title}`);
        open.addEventListener('click', () => {
          edit(card);
        });
        const meta = document.createElement('div');
        meta.className = 'meta';
        if (card.label) {
          const chip = document.createElement('span');
          chip.className = 'chip';
          chip.textContent = card.label;
          meta.append(chip);
        }
        if (due && c < lastCol()) {
          const d = document.createElement('span');
          d.textContent = due.text;
          if (due.late) d.className = 'late';
          meta.append(d);
        }
        if (card.notes) {
          const n = document.createElement('span');
          n.textContent = 'Notes';
          meta.append(n);
        }
        const moves = document.createElement('span');
        moves.className = 'moves';
        /** @type {[number, string, string][]} */
        const arrows = [
          [-1, '←', 'left'],
          [1, '→', 'right'],
        ];
        for (const [by, text, cls] of arrows) {
          const target = columns[c + by];
          if (!target) continue;
          const b = document.createElement('button');
          b.type = 'button';
          b.className = cls;
          b.textContent = text;
          b.setAttribute('aria-label', `Move ${card.title} to ${target.name}`);
          b.addEventListener('click', () => {
            move(card, by, `.${cls}`);
          });
          moves.append(b);
        }
        meta.append(moves);
        el.append(open, meta);
        section.append(el);
        if (card.id === focusId) focus = el.querySelector(focusSelector) ?? open;
      }
      return section;
    }),
  );
  const open = cards.filter((card) => colOf(card) < lastCol()).length;
  stats.textContent = `${String(open)} open · ${String(cards.length - open)} done · ${String(archived.length)} archived${late > 0 ? ` · ${String(late)} late` : ''}`;
  renderArchive(q);
  focus?.focus();
}

function renderArchive(q) {
  if (archiveBox.hidden) return;
  const shown = archived
    .filter((card) => matches(card, q))
    .slice()
    .reverse();
  const list = document.createElement('ol');
  for (const card of shown) {
    const li = document.createElement('li');
    const t = document.createElement('span');
    t.textContent = `${card.title}${card.done ? ` · done ${card.done}` : ''}`;
    t.dataset.dashPrivate = '';
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = 'Restore';
    b.setAttribute('aria-label', `Restore ${card.title}`);
    b.addEventListener('click', () => {
      archived = archived.filter((a) => a !== card);
      cards.push({ ...card, col: 0, done: '' });
      save();
      render();
    });
    li.append(t, b);
    list.append(li);
  }
  const head = document.createElement('p');
  head.className = 'stats';
  head.textContent =
    shown.length === 0 ? 'Nothing in the archive matches.' : `Archive · ${String(shown.length)}`;
  archiveBox.replaceChildren(head, list);
}

function edit(card) {
  editing = card;
  fields.title.value = card.title;
  fields.notes.value = card.notes;
  fields.label.replaceChildren(
    ...['', ...labels].map((l) => {
      const o = document.createElement('option');
      o.value = l;
      o.textContent = l || 'No label';
      return o;
    }),
  );
  fields.label.value = labels.includes(card.label) ? card.label : '';
  fields.due.value = card.due;
  if (typeof editor.showModal === 'function') editor.showModal();
  else editor.setAttribute('open', '');
  fields.title.focus();
}

function closeEditor() {
  if (typeof editor.close === 'function') editor.close();
  else editor.removeAttribute('open');
  const id = editing?.id;
  editing = null;
  render(id);
}

document.getElementById('form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!editing) return;
  const t = fields.title.value.trim();
  if (t === '') return;
  editing.title = t.slice(0, 120);
  editing.notes = fields.notes.value.slice(0, 2000);
  editing.label = fields.label.value;
  editing.due = DATE.test(fields.due.value) ? fields.due.value : '';
  save();
  closeEditor();
});
document.getElementById('e-cancel').addEventListener('click', closeEditor);
document.getElementById('e-delete').addEventListener('click', () => {
  if (!editing) return;
  cards = cards.filter((c) => c !== editing);
  save();
  closeEditor();
});

function add() {
  const t = title.value.trim();
  if (t === '') return;
  cards.push({
    id: Date.now(),
    title: t.slice(0, 120),
    notes: '',
    label: '',
    due: '',
    col: 0,
    done: '',
  });
  title.value = '';
  save();
  render();
}

document.getElementById('add').addEventListener('click', add);
title.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') add();
});
find.addEventListener('input', () => {
  render();
});
document.getElementById('archive-done').addEventListener('click', () => {
  const done = cards.filter((c) => colOf(c) === lastCol());
  archived.push(...done.map((c) => ({ ...c, done: todayKey() })));
  cards = cards.filter((c) => colOf(c) < lastCol());
  save();
  render();
});
showArchive.addEventListener('click', () => {
  archiveBox.hidden = !archiveBox.hidden;
  showArchive.setAttribute('aria-pressed', String(!archiveBox.hidden));
  render();
});

columns = parseColumns(dash.props);
labels = parseLabels(dash.props);
cards = clean(await dash.storage.get('cards').catch(() => undefined));
archived = clean(await dash.storage.get('archive').catch(() => undefined));
dash.onProps((props) => {
  columns = parseColumns(props);
  labels = parseLabels(props);
  render();
});
render();
