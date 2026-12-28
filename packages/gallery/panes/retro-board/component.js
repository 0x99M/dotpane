// A three-column retro board kept in dash.storage (start, stop, continue or another set): type
// cards into a column, remove them, and clear the board for the next retro after a second press.
const board = document.getElementById('board');
const resetButton = document.getElementById('reset');
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const MAX_CARDS = 90;
const FORMATS = {
  'Start, stop, continue': ['Start', 'Stop', 'Continue'],
  'Went well, to improve, ideas': ['Went well', 'To improve', 'Ideas'],
  'Mad, sad, glad': ['Mad', 'Sad', 'Glad'],
};

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const columnsFrom = (props) => FORMATS[String(props.format)] ?? FORMATS['Start, stop, continue'];

function clean(value) {
  const v = value !== null && typeof value === 'object' ? value : {};
  return {
    started: typeof v.started === 'string' && DATE.test(v.started) ? v.started : dayKey(new Date()),
    cards: (Array.isArray(v.cards) ? v.cards : [])
      .filter((c) => c && typeof c.text === 'string' && [0, 1, 2].includes(c.col))
      .slice(0, MAX_CARDS)
      .map((c, i) => ({
        id: Number.isFinite(c.id) ? c.id : i + 1,
        col: c.col,
        text: c.text.slice(0, 140),
      })),
  };
}

// A first run shows a few example cards.
const EXAMPLE = {
  cards: [
    { id: 1, col: 0, text: 'Pair on the tricky reviews' },
    { id: 2, col: 1, text: 'Meetings without an agenda' },
    { id: 3, col: 2, text: 'Friday demos' },
    { id: 4, col: 2, text: 'Writing down decisions' },
  ],
};

let retro = clean(null);
try {
  const saved = await dash.storage.get('retro');
  retro = clean(saved === undefined ? EXAMPLE : saved);
} catch (err) {
  dash.log('could not read the retro:', err.code ?? err);
}
let columns = columnsFrom(dash.props);
let nextId = 1 + Math.max(0, ...retro.cards.map((c) => c.id));
let armed = false;
let disarm = 0;
let timer;
/** @type {HTMLUListElement[]} */
let lists = [];
/** @type {HTMLElement[]} */
let counts = [];
/** @type {HTMLInputElement[]} */
let inputs = [];

// Save a second after the last change, which keeps well under 60 writes a minute.
function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('retro', retro).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function renderCards(col) {
  const mine = retro.cards.filter((c) => c.col === col);
  counts[col].textContent = String(mine.length);
  lists[col].replaceChildren(
    ...mine.map((card) => {
      const li = document.createElement('li');
      const text = document.createElement('span');
      text.dataset.dashPrivate = '';
      text.textContent = card.text;
      const del = document.createElement('button');
      del.type = 'button';
      del.textContent = '×';
      del.setAttribute('aria-label', `Remove card: ${card.text}`);
      del.addEventListener('click', () => {
        retro.cards = retro.cards.filter((c) => c !== card);
        save();
        renderCards(col);
        renderHeader();
        inputs[col].focus();
      });
      li.append(text, del);
      return li;
    }),
  );
}

function renderHeader() {
  document.getElementById('title').textContent =
    `Retro · ${fmt.format(new Date(`${retro.started}T12:00:00`))}`;
  const n = retro.cards.length;
  document.getElementById('count').textContent = `${String(n)} card${n === 1 ? '' : 's'}`;
  resetButton.textContent = armed ? `Clear ${String(n)} card${n === 1 ? '' : 's'}?` : 'New retro';
  resetButton.className = armed ? 'danger' : '';
}

// The columns and their inputs are built once per format, so typing is never interrupted.
function build() {
  lists = [];
  counts = [];
  inputs = [];
  board.replaceChildren(
    ...columns.map((name, col) => {
      const section = document.createElement('section');
      section.className = `col c${String(col)}`;
      section.setAttribute('aria-label', name);
      const head = document.createElement('h2');
      const title = document.createElement('span');
      title.textContent = name;
      const count = document.createElement('span');
      count.className = 'n';
      head.append(title, count);
      const ul = document.createElement('ul');
      const form = document.createElement('form');
      const input = document.createElement('input');
      input.maxLength = 140;
      input.autocomplete = 'off';
      input.placeholder = `Add to ${name.toLowerCase()}`;
      input.setAttribute('aria-label', `New card for ${name}`);
      form.append(input);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (text === '' || retro.cards.length >= MAX_CARDS) return;
        retro.cards.push({ id: nextId++, col, text: text.slice(0, 140) });
        input.value = '';
        save();
        renderCards(col);
        renderHeader();
        ul.scrollTop = ul.scrollHeight;
      });
      lists.push(ul);
      inputs.push(input);
      counts.push(count);
      section.append(head, ul, form);
      return section;
    }),
  );
  columns.forEach((_, col) => renderCards(col));
  renderHeader();
}

resetButton.addEventListener('click', () => {
  clearTimeout(disarm);
  if (!armed && retro.cards.length > 0) {
    armed = true;
    renderHeader();
    disarm = setTimeout(() => {
      armed = false;
      renderHeader();
    }, 4000);
    return;
  }
  armed = false;
  retro = { started: dayKey(new Date()), cards: [] };
  save();
  build();
});

dash.onProps((props) => {
  columns = columnsFrom(props);
  build();
});
build();
