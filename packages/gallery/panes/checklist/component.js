// A to-do list kept in dash.storage: add items, tick them off, delete them, clear the done ones.
const list = document.getElementById('list');
const input = /** @type {HTMLInputElement} */ (document.getElementById('text'));
const clear = document.getElementById('clear');
const MAX_ITEMS = 150; // 150 items of at most 120 characters stay far below 64 KB

function clean(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((i) => i !== null && typeof i === 'object' && typeof i.text === 'string')
    .map((i, n) => ({
      id: Number.isFinite(i.id) ? i.id : n + 1,
      text: i.text.slice(0, 120),
      done: i.done === true,
    }))
    .slice(0, MAX_ITEMS);
}

let items = [];
try {
  items = clean(await dash.storage.get('items'));
} catch (err) {
  dash.log('could not read the list:', err.code ?? err);
}
let timer;

// Save a second after the last change, which keeps well under 60 writes a minute.
function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('items', items).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function render(focusId) {
  const done = items.filter((i) => i.done).length;
  document.getElementById('score').textContent =
    items.length > 0 ? `${done} of ${items.length} done` : '';
  document.getElementById('empty').hidden = items.length > 0;
  clear.hidden = done === 0;
  /** @type {HTMLElement | undefined} */
  let focus;
  list.replaceChildren(
    ...items.map((item) => {
      const li = document.createElement('li');
      li.className = item.done ? 'done' : '';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.id = `i${item.id}`;
      box.checked = item.done;
      box.addEventListener('change', () => {
        item.done = box.checked;
        save();
        render(box.id);
      });
      const label = document.createElement('label');
      label.htmlFor = box.id;
      label.dataset.dashPrivate = '';
      label.textContent = item.text;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'del';
      del.textContent = '×';
      del.setAttribute('aria-label', `Delete ${item.text}`);
      del.addEventListener('click', () => {
        items = items.filter((i) => i !== item);
        save();
        render();
        input.focus();
      });
      if (focusId === box.id) focus = box;
      li.append(box, label, del);
      return li;
    }),
  );
  focus?.focus();
}

document.getElementById('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (text === '') return;
  if (items.length >= MAX_ITEMS) {
    document.getElementById('score').textContent = `The list is full (${MAX_ITEMS})`;
    return;
  }
  items.push({ id: Date.now(), text: text.slice(0, 120), done: false });
  input.value = '';
  save();
  render();
  list.lastElementChild?.scrollIntoView({ block: 'nearest' });
});

clear.addEventListener('click', () => {
  items = items.filter((i) => !i.done);
  save();
  render();
  input.focus();
});

function setTitle(props) {
  document.getElementById('title').textContent = String(props.title ?? '').trim() || 'To do';
}

dash.onProps(setTitle);
setTitle(dash.props);
render();
