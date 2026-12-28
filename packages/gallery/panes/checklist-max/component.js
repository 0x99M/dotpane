// Several to-do lists in dash.storage, one value per list: due dates, drag (or arrow keys) to
// reorder, and a history of finished items grouped by the day they were done.
const MAX_LISTS = 8;
const MAX_ITEMS = 100; // 100 items of at most 120 characters is about 20 KB per list
const MAX_HISTORY = 300; // about 35 KB
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const $ = (id) => document.getElementById(id);
const field = (id) => /** @type {HTMLInputElement} */ (document.getElementById(id));

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const parseDay = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const fmtShort = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const fmtLong = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const date = (v) => (typeof v === 'string' && DATE.test(v) ? v : '');
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function cleanLists(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((l) => isObj(l) && Number.isFinite(l.id) && str(l.name, 40) !== '')
    .map((l) => ({ id: l.id, name: str(l.name, 40) }))
    .slice(0, MAX_LISTS);
}
function cleanItems(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((i) => isObj(i) && str(i.text, 120) !== '')
    .map((i, n) => ({
      id: Number.isFinite(i.id) ? i.id : n + 1,
      text: str(i.text, 120),
      due: date(i.due),
      done: i.done === true,
      at: i.done === true ? date(i.at) : '',
    }))
    .slice(0, MAX_ITEMS);
}
function cleanHistory(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((h) => isObj(h) && str(h.text, 120) !== '' && date(h.at) !== '')
    .map((h) => ({ text: str(h.text, 120), list: str(h.list, 40), at: date(h.at) }))
    .slice(0, MAX_HISTORY);
}

async function read(key) {
  try {
    return await dash.storage.get(key);
  } catch (err) {
    dash.log(`could not read ${key}:`, err.code ?? err);
    return undefined;
  }
}

let lists = cleanLists(await read('lists'));
let listsStored = lists.length > 0;
const items = new Map(); // list id -> items
let history = cleanHistory(await read('history'));
if (lists.length === 0) {
  const names = Array.isArray(dash.props.lists) ? dash.props.lists : [];
  lists = [...new Set(names.map((n) => str(String(n), 40)).filter((n) => n !== ''))]
    .slice(0, MAX_LISTS)
    .map((name, i) => ({ id: i + 1, name }));
  if (lists.length === 0) lists = [{ id: 1, name: 'To do' }];
}
for (const l of lists) items.set(l.id, cleanItems(await read(`list:${l.id}`)));
let current = lists[0].id;
let view = 'open';
let confirmDrop = false;
let dragId = null;

// Only the values that changed are written, a second after the last change.
const dirty = new Set();
let timer;
function save(...keys) {
  for (const k of keys) dirty.add(k);
  if (!listsStored) dirty.add('lists'); // lists made from the props are stored on first change
  listsStored = true;
  clearTimeout(timer);
  timer = setTimeout(() => {
    for (const key of dirty) {
      let value;
      if (key === 'lists') value = lists;
      else if (key === 'history') value = history;
      else value = items.get(Number(key.slice(5)));
      const write = value === undefined ? dash.storage.remove(key) : dash.storage.set(key, value);
      write.catch((err) => dash.log('not saved:', err.code ?? err));
    }
    dirty.clear();
  }, 1000);
}

const mine = () => items.get(current) ?? [];
const listName = () => lists.find((l) => l.id === current)?.name ?? '';

function dueLabel(due) {
  if (due === '') return null;
  const days = Math.round((parseDay(due).getTime() - addDays(new Date(), 0).getTime()) / 86400000);
  if (days < 0) return { text: `${-days} d overdue`, late: true };
  if (days === 0) return { text: 'Today', late: false };
  if (days === 1) return { text: 'Tomorrow', late: false };
  return { text: fmtShort.format(parseDay(due)), late: false };
}

function renderLists(focusId) {
  /** @type {HTMLElement | undefined} */
  let focus;
  $('lists').replaceChildren(
    ...lists.map((l) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(l.id === current));
      const name = document.createElement('span');
      name.textContent = l.name;
      name.dataset.dashPrivate = '';
      const n = document.createElement('span');
      n.className = 'n';
      n.textContent = String((items.get(l.id) ?? []).filter((i) => !i.done).length);
      b.append(name, n);
      b.addEventListener('click', () => {
        current = l.id;
        confirmDrop = false;
        render(`list-${l.id}`);
      });
      if (focusId === `list-${l.id}`) focus = b;
      li.append(b);
      return li;
    }),
  );
  $('new-list').hidden = lists.length >= MAX_LISTS;
  return focus;
}

function move(item, to) {
  const arr = mine();
  const from = arr.indexOf(item);
  if (from < 0 || to < 0 || to >= arr.length || to === from) return;
  arr.splice(from, 1);
  arr.splice(to, 0, item);
  save(`list:${current}`);
}

function renderItems(focusId) {
  const arr = mine();
  /** @type {HTMLElement | undefined} */
  let focus;
  $('items').replaceChildren(
    ...arr.map((item, index) => {
      const li = document.createElement('li');
      li.className = item.done ? 'done' : '';
      li.draggable = true;
      li.addEventListener('dragstart', (e) => {
        dragId = item.id;
        e.dataTransfer?.setData('text/plain', item.text);
        li.classList.add('dragging');
      });
      li.addEventListener('dragend', () => {
        dragId = null;
        render();
      });
      li.addEventListener('dragover', (e) => {
        if (dragId === null) return;
        e.preventDefault();
        li.classList.add('over');
      });
      li.addEventListener('dragleave', () => li.classList.remove('over'));
      li.addEventListener('drop', (e) => {
        e.preventDefault();
        const dragged = arr.find((i) => i.id === dragId);
        if (dragged) move(dragged, index);
        dragId = null;
        render();
      });

      const handle = document.createElement('button');
      handle.type = 'button';
      handle.className = 'handle';
      handle.textContent = '⠿';
      handle.setAttribute('aria-label', `Move ${item.text} (arrow keys)`);
      handle.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        move(item, index + (e.key === 'ArrowUp' ? -1 : 1));
        render(`h${item.id}`);
      });
      if (focusId === `h${item.id}`) focus = handle;

      const box = document.createElement('input');
      box.type = 'checkbox';
      box.id = `i${item.id}`;
      box.checked = item.done;
      box.addEventListener('change', () => {
        item.done = box.checked;
        item.at = box.checked ? dayKey(new Date()) : '';
        save(`list:${current}`);
        render(box.id);
      });
      if (focusId === box.id) focus = box;

      const label = document.createElement('label');
      label.htmlFor = box.id;
      label.dataset.dashPrivate = '';
      label.textContent = item.text;

      const due = document.createElement('span');
      const d = item.done ? null : dueLabel(item.due);
      due.className = d?.late ? 'due late' : 'due';
      due.textContent = d?.text ?? '';

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'del';
      del.textContent = '×';
      del.setAttribute('aria-label', `Delete ${item.text}`);
      del.addEventListener('click', () => {
        items.set(
          current,
          arr.filter((i) => i !== item),
        );
        save(`list:${current}`);
        render();
        $('text').focus();
      });
      li.append(handle, box, label, due, del);
      return li;
    }),
  );
  const open = arr.filter((i) => !i.done);
  const late = open.filter((i) => dueLabel(i.due)?.late).length;
  $('score').textContent = `${open.length} open${late > 0 ? ` · ${late} overdue` : ''}`;
  $('empty').hidden = arr.length > 0;
  /** @type {HTMLButtonElement} */ ($('clear')).disabled = !arr.some((i) => i.done);
  $('drop').textContent = confirmDrop ? 'Press again to delete' : 'Delete list';
  $('drop').hidden = lists.length < 2;
  return focus;
}

function renderHistory() {
  const all = [
    ...history,
    ...lists.flatMap((l) =>
      (items.get(l.id) ?? [])
        .filter((i) => i.done && i.at !== '')
        .map((i) => ({ text: i.text, list: l.name, at: i.at })),
    ),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const weekAgo = dayKey(addDays(new Date(), -6));
  const week = all.filter((h) => h.at >= weekAgo).length;
  $('history-sum').textContent =
    all.length === 0
      ? 'Finished items show up here.'
      : `${week} done in the last 7 days · ${all.length} in total`;
  const groups = new Map();
  for (const h of all.slice(0, 200)) groups.set(h.at, [...(groups.get(h.at) ?? []), h]);
  $('history').replaceChildren(
    ...[...groups].map(([at, hs]) => {
      const li = document.createElement('li');
      const h = document.createElement('h3');
      h.textContent = `${fmtLong.format(parseDay(at))} · ${hs.length}`;
      const ul = document.createElement('ul');
      for (const entry of hs) {
        const row = document.createElement('li');
        const t = document.createElement('span');
        t.dataset.dashPrivate = '';
        t.textContent = entry.text;
        const l = document.createElement('span');
        l.className = 'from';
        l.dataset.dashPrivate = '';
        l.textContent = entry.list;
        row.append(t, l);
        ul.append(row);
      }
      li.append(h, ul);
      return li;
    }),
  );
}

function render(focusId) {
  if (!lists.some((l) => l.id === current)) current = lists[0].id;
  $('name').textContent = listName();
  $('tab-open').setAttribute('aria-pressed', String(view === 'open'));
  $('tab-history').setAttribute('aria-pressed', String(view === 'history'));
  $('open-view').hidden = view !== 'open';
  $('history-view').hidden = view !== 'history';
  const a = renderLists(focusId);
  const b = renderItems(focusId);
  if (view === 'history') renderHistory();
  (a ?? b)?.focus();
}

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = field('text').value.trim().slice(0, 120);
  if (text === '') return;
  const arr = mine();
  if (arr.length >= MAX_ITEMS) {
    $('score').textContent = `This list is full (${MAX_ITEMS})`;
    return;
  }
  arr.push({ id: Date.now(), text, due: date(field('due').value), done: false, at: '' });
  items.set(current, arr);
  field('text').value = '';
  field('due').value = '';
  save(`list:${current}`);
  render();
  $('items').lastElementChild?.scrollIntoView({ block: 'nearest' });
  $('text').focus();
});

$('new-list').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = field('list-name').value.trim().slice(0, 40);
  if (name === '' || lists.length >= MAX_LISTS) return;
  const id = Math.max(0, ...lists.map((l) => l.id)) + 1;
  lists.push({ id, name });
  items.set(id, []);
  current = id;
  view = 'open';
  field('list-name').value = '';
  save('lists', `list:${id}`);
  render();
  $('text').focus();
});

$('clear').addEventListener('click', () => {
  const arr = mine();
  const name = listName();
  const done = arr.filter((i) => i.done);
  history = [
    ...done.map((i) => ({ text: i.text, list: name, at: i.at || dayKey(new Date()) })),
    ...history,
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, MAX_HISTORY);
  items.set(
    current,
    arr.filter((i) => !i.done),
  );
  save(`list:${current}`, 'history');
  render();
  $('text').focus();
});

$('drop').addEventListener('click', () => {
  if (!confirmDrop) {
    confirmDrop = true;
    render();
    $('drop').focus();
    setTimeout(() => {
      confirmDrop = false;
      render();
    }, 4000);
    return;
  }
  confirmDrop = false;
  const gone = current;
  lists = lists.filter((l) => l.id !== gone);
  items.delete(gone);
  save('lists', `list:${gone}`);
  render(`list-${lists[0].id}`);
});

for (const [id, v] of [
  ['tab-open', 'open'],
  ['tab-history', 'history'],
])
  $(id).addEventListener('click', () => {
    view = v;
    render();
    $(id).focus();
  });

function atMidnight() {
  setTimeout(
    () => {
      render();
      atMidnight();
    },
    addDays(new Date(), 1).getTime() - Date.now() + 1000,
  );
}

render();
atMidnight();
