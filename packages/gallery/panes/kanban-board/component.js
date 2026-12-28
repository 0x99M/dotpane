// A board whose cards are kept in dash.storage, so they are still there after a reload.
// Clicking a card moves it to the next column; from the last column it goes back to the first.
const board = document.getElementById('board');
const input = document.querySelector('input');
const columnsFrom = (props) =>
  Array.isArray(props.columns) && props.columns.length > 0
    ? props.columns.map(String)
    : ['To do', 'Doing', 'Done'];

let columns = columnsFrom(dash.props);
const saved = await dash.storage.get('cards').catch(() => undefined);
let cards = Array.isArray(saved) ? saved : []; // [{ id, title, col }]
let timer;

// Save a second after the last change, which keeps well under 60 writes a minute.
function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('cards', cards).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function render(focusId) {
  const last = columns.length - 1;
  /** @type {HTMLButtonElement | undefined} */
  let focus; // the card that just moved keeps keyboard focus
  board.replaceChildren(
    ...columns.map((name, c) => {
      const column = document.createElement('section');
      const mine = cards.filter((card) => Math.min(card.col, last) === c);
      const head = document.createElement('h2');
      head.textContent = `${name} · ${mine.length}`;
      column.setAttribute('aria-label', name);
      column.append(head);
      for (const card of mine) {
        const to = c === last ? 0 : c + 1;
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = card.title;
        button.setAttribute('aria-label', `${card.title}, move to ${columns[to]}`);
        button.addEventListener('click', () => {
          card.col = to;
          save();
          render(card.id);
        });
        column.append(button);
        if (card.id === focusId) focus = button;
      }
      return column;
    }),
  );
  focus?.focus();
}

function add() {
  const title = input.value.trim();
  if (title === '') return;
  cards.push({ id: Date.now(), title, col: 0 });
  input.value = '';
  save();
  render();
}

document.getElementById('add').addEventListener('click', add);
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') add();
});
document.getElementById('clear').addEventListener('click', () => {
  const last = columns.length - 1;
  cards = cards.filter((card) => Math.min(card.col, last) < last);
  save();
  render();
});
dash.onProps((props) => {
  columns = columnsFrom(props);
  render();
});

render();
