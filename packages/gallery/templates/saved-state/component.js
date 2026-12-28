// Template: saved state. What the user enters is kept with dash.storage, per placement, as JSON
// (small: see the guide's limits). Read it once at start, write after each change. Storage writes
// are limited per minute, so save after a change, not on every keystroke.
const KEY = 'items';
const MAX_ITEMS = 50;
const list = document.getElementById('list');
const input = /** @type {HTMLInputElement} */ (document.getElementById('text'));
/** @type {{ text: string, done: boolean }[]} */
let items = [];

function save() {
  void dash.storage.set(KEY, items);
}

function render() {
  const done = items.filter((i) => i.done).length;
  document.getElementById('done').textContent = items.length
    ? `${String(done)} of ${String(items.length)}`
    : '';
  list.replaceChildren(
    ...items.map((item, index) => {
      const li = document.createElement('li');
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = item.done;
      box.addEventListener('change', () => {
        item.done = box.checked;
        save();
        render();
      });
      const text = document.createElement('span');
      text.textContent = item.text;
      label.append(box, ' ', text);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', `Remove ${item.text}`);
      remove.addEventListener('click', () => {
        items.splice(index, 1);
        save();
        render();
      });
      li.append(label, remove);
      return li;
    }),
  );
}

document.getElementById('add').addEventListener('submit', (event) => {
  event.preventDefault();
  const text = input.value.trim();
  if (text === '' || items.length >= MAX_ITEMS) return;
  items.push({ text, done: false });
  input.value = '';
  save();
  render();
});

const stored = await dash.storage.get(KEY);
items = (Array.isArray(stored) ? stored : [])
  .filter((i) => i && typeof i.text === 'string')
  .map((i) => ({ text: String(i.text).slice(0, 120), done: i.done === true }));
render();
