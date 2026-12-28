// A team retro kept in dash.storage: cards in three columns with votes, cards turned into action
// items with owners (open ones carry over between retros), and finished retros kept with their
// top cards and a chart of cards per retro.
const SVG = 'http://www.w3.org/2000/svg';
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const MAX_CARDS = 90;
const MAX_ACTIONS = 60;
const KEEP_PAST = 12;
const FORMATS = {
  'Start, stop, continue': ['Start', 'Stop', 'Continue'],
  'Went well, to improve, ideas': ['Went well', 'To improve', 'Ideas'],
  'Mad, sad, glad': ['Mad', 'Sad', 'Glad'],
};

const $ = (id) => document.getElementById(id);
const boardEl = $('board');
const sortButton = $('sort');
const finishButton = $('finish');
const aText = /** @type {HTMLInputElement} */ ($('a-text'));
const aOwner = /** @type {HTMLInputElement} */ ($('a-owner'));

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const showDay = (k) => fmt.format(new Date(`${k}T12:00:00`));
const plural = (n, word) => `${String(n)} ${word}${n === 1 ? '' : 's'}`;
const columnsFrom = (props) => FORMATS[String(props.format)] ?? FORMATS['Start, stop, continue'];
const int = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v)) || 0));
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const day = (v) => (typeof v === 'string' && DATE.test(v) ? v : dayKey(new Date()));
const asList = (v) => (Array.isArray(v) ? v : []);

function cleanBoard(v) {
  const b = v !== null && typeof v === 'object' ? v : {};
  return {
    started: day(b.started),
    cards: asList(b.cards)
      .filter((c) => c && typeof c.text === 'string' && [0, 1, 2].includes(c.col))
      .slice(0, MAX_CARDS)
      .map((c, i) => ({
        id: Number.isFinite(c.id) ? c.id : i + 1,
        col: c.col,
        text: c.text.slice(0, 140),
        votes: int(c.votes, 0, 99),
        acted: c.acted === true,
      })),
  };
}
const cleanActions = (v) =>
  asList(v)
    .filter((a) => a && typeof a.text === 'string')
    .slice(-MAX_ACTIONS)
    .map((a, i) => ({
      id: Number.isFinite(a.id) ? a.id : 10_000 + i,
      text: a.text.slice(0, 140),
      owner: str(a.owner, 40),
      done: a.done === true,
      from: day(a.from),
    }));
const cleanPast = (v) =>
  asList(v)
    .filter((r) => r && typeof r.date === 'string' && DATE.test(r.date))
    .slice(-KEEP_PAST)
    .map((r) => ({
      date: r.date,
      columns: asList(r.columns)
        .map((c) => str(c, 20))
        .slice(0, 3),
      counts: [0, 1, 2].map((i) => int(asList(r.counts)[i], 0, MAX_CARDS)),
      top: asList(r.top)
        .filter((c) => c && typeof c.text === 'string')
        .slice(0, 9)
        .map((c) => ({
          col: int(c.col, 0, 2),
          text: c.text.slice(0, 140),
          votes: int(c.votes, 0, 99),
        })),
      actions: int(r.actions, 0, MAX_ACTIONS),
    }));

let board = cleanBoard(null);
let actions = [];
let past = [];
try {
  const [b, a, p] = await Promise.all(['board', 'actions', 'past'].map((k) => dash.storage.get(k)));
  // A first run shows a few example cards and one action.
  board = cleanBoard(
    b === undefined
      ? {
          cards: [
            { id: 1, col: 0, text: 'Pair on the tricky reviews', votes: 3 },
            { id: 2, col: 1, text: 'Meetings without an agenda', votes: 4, acted: true },
            { id: 3, col: 1, text: 'Merging on Friday evening', votes: 1 },
            { id: 4, col: 2, text: 'Friday demos', votes: 2 },
          ],
        }
      : b,
  );
  actions = cleanActions(
    a === undefined ? [{ id: 5, text: 'Share an agenda before every meeting', owner: 'Sam' }] : a,
  );
  past = cleanPast(p);
} catch (err) {
  dash.log('could not read the retro:', err.code ?? err);
}
let columns = columnsFrom(dash.props);
let nextId = 1 + Math.max(0, ...board.cards.map((c) => c.id), ...actions.map((a) => a.id));
let tab = 'board';
let sorted = false;
let armed = false;
let disarm = 0;
let timer;
const dirty = new Set();
/** @type {HTMLInputElement[]} */
let inputs = [];
/** @type {HTMLUListElement[]} */
let lists = [];

function save(...keys) {
  for (const k of keys) dirty.add(k);
  clearTimeout(timer);
  timer = setTimeout(() => {
    const values = { board, actions, past };
    Promise.all([...dirty].map((k) => dash.storage.set(k, values[k]))).catch((err) =>
      dash.log('not saved:', err.code ?? err),
    );
    dirty.clear();
  }, 1000);
}

function button(text, label, onClick, className = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  if (label) b.setAttribute('aria-label', label);
  if (className) b.className = className;
  b.addEventListener('click', onClick);
  return b;
}

function renderCards(col, focusId) {
  let mine = board.cards.filter((c) => c.col === col);
  if (sorted) mine = [...mine].sort((a, b) => b.votes - a.votes || a.id - b.id);
  lists[col].replaceChildren(
    ...mine.map((card) => {
      const li = document.createElement('li');
      const vote = button(
        card.votes ? `+${String(card.votes)}` : '+',
        `Vote for: ${card.text}, ${plural(card.votes, 'vote')}`,
        () => {
          card.votes = Math.min(99, card.votes + 1);
          save('board');
          renderCards(col, vote.id);
        },
        card.votes ? 'vote on' : 'vote',
      );
      vote.id = `v${String(card.id)}`;
      const text = document.createElement('span');
      text.className = 'text';
      text.dataset.dashPrivate = '';
      text.textContent = card.text;
      const tools = document.createElement('span');
      tools.className = 'tools';
      if (card.votes > 0) {
        const down = button('−', `Take a vote back from: ${card.text}`, () => {
          card.votes = Math.max(0, card.votes - 1);
          save('board');
          renderCards(col, card.votes ? `d${String(card.id)}` : vote.id);
        });
        down.id = `d${String(card.id)}`;
        tools.append(down);
      }
      const act = button(
        card.acted ? '✓' : '→',
        card.acted ? `Action made from: ${card.text}` : `Make an action from: ${card.text}`,
        () => {
          if (card.acted || actions.length >= MAX_ACTIONS) return;
          card.acted = true;
          actions.push({
            id: nextId++,
            text: card.text,
            owner: '',
            done: false,
            from: board.started,
          });
          save('board', 'actions');
          renderCards(col, act.id);
          renderMeta();
        },
        card.acted ? 'acted' : '',
      );
      act.id = `a${String(card.id)}`;
      act.title = card.acted ? 'Already an action' : 'Make an action';
      const del = button('×', `Remove card: ${card.text}`, () => {
        board.cards = board.cards.filter((c) => c !== card);
        save('board');
        renderCards(col);
        renderMeta();
        inputs[col].focus();
      });
      tools.append(act, del);
      li.append(vote, text, tools);
      return li;
    }),
  );
  if (focusId) $(focusId)?.focus();
}

function renderMeta() {
  const n = board.cards.length;
  const votes = board.cards.reduce((s, c) => s + c.votes, 0);
  const open = actions.filter((a) => !a.done).length;
  $('title').textContent = `Retro · ${showDay(board.started)}`;
  $('meta').textContent =
    `${plural(n, 'card')} · ${plural(votes, 'vote')} · ${String(open)} open action${open === 1 ? '' : 's'}`;
  finishButton.textContent = armed ? `Save and clear ${plural(n, 'card')}?` : 'Finish retro';
  finishButton.className = armed ? 'danger' : '';
  sortButton.setAttribute('aria-pressed', String(sorted));
  const tabButton = document.querySelector('[data-tab="actions"]');
  tabButton.textContent = open ? `Actions ${String(open)}` : 'Actions';
}

function buildBoard() {
  inputs = [];
  lists = [];
  boardEl.replaceChildren(
    ...columns.map((name, col) => {
      const section = document.createElement('section');
      section.className = `col c${String(col)}`;
      section.setAttribute('aria-label', name);
      const head = document.createElement('h2');
      head.textContent = name;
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
        if (text === '' || board.cards.length >= MAX_CARDS) return;
        board.cards.push({ id: nextId++, col, text: text.slice(0, 140), votes: 0, acted: false });
        input.value = '';
        save('board');
        renderCards(col);
        renderMeta();
        if (!sorted) ul.scrollTop = ul.scrollHeight;
      });
      inputs.push(input);
      lists.push(ul);
      section.append(head, ul, form);
      return section;
    }),
  );
  columns.forEach((_, col) => renderCards(col));
  renderMeta();
}

function renderActions(focusId) {
  const ordered = [...actions].sort((a, b) => Number(a.done) - Number(b.done) || a.id - b.id);
  $('a-empty').hidden = actions.length > 0;
  $('actions').replaceChildren(
    ...ordered.map((a) => {
      const li = document.createElement('li');
      li.className = a.done ? 'done' : '';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.id = `ad${String(a.id)}`;
      box.checked = a.done;
      box.addEventListener('change', () => {
        a.done = box.checked;
        save('actions');
        renderActions(box.id);
        renderMeta();
      });
      const label = document.createElement('label');
      label.htmlFor = box.id;
      label.dataset.dashPrivate = '';
      label.textContent = a.text;
      const owner = document.createElement('input');
      owner.className = 'owner';
      owner.dataset.dashPrivate = '';
      owner.maxLength = 40;
      owner.value = a.owner;
      owner.placeholder = 'Owner';
      owner.setAttribute('aria-label', `Owner of: ${a.text}`);
      owner.addEventListener('input', () => {
        a.owner = owner.value.slice(0, 40);
        save('actions');
      });
      const from = document.createElement('span');
      from.className = 'from';
      from.textContent = showDay(a.from);
      from.title = `From the retro of ${showDay(a.from)}`;
      const del = button(
        '×',
        `Remove action: ${a.text}`,
        () => {
          actions = actions.filter((x) => x !== a);
          save('actions');
          renderActions();
          renderMeta();
          aText.focus();
        },
        'x',
      );
      li.append(box, label, owner, from, del);
      return li;
    }),
  );
  if (focusId) $(focusId)?.focus();
}

function svg(tag, attrs, text) {
  const e = /** @type {SVGElement} */ (document.createElementNS(SVG, tag));
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

function renderPast() {
  const recent = past.slice(-8);
  const chart = $('chart');
  chart.hidden = recent.length === 0;
  $('p-empty').hidden = past.length > 0;
  const top = Math.max(1, ...recent.map((r) => r.counts[0] + r.counts[1] + r.counts[2]));
  const slot = 300 / 8;
  const fills = ['#c9f24d', '#1a1c1f', '#e3f7a8'];
  const parts = [svg('line', { x1: 10, x2: 310, y1: 78, y2: 78, class: 'axis' })];
  // A small key for the three columns, top left.
  columns.forEach((name, c) => {
    parts.push(
      svg('rect', {
        x: 10,
        y: 4 + c * 11,
        width: 7,
        height: 7,
        fill: fills[c],
        stroke: '#1a1c1f',
        'stroke-width': 0.6,
      }),
    );
    parts.push(svg('text', { x: 21, y: 10.5 + c * 11 }, name));
  });
  recent.forEach((r, i) => {
    const x = 10 + ((8 - recent.length) * slot) / 2 + i * slot + slot * 0.2;
    let y = 78;
    r.counts.forEach((n, c) => {
      const h = (n / top) * 64;
      if (h > 0)
        parts.push(
          svg('rect', {
            x,
            y: y - h,
            width: slot * 0.6,
            height: h,
            fill: fills[c],
            stroke: '#1a1c1f',
            'stroke-width': 0.6,
          }),
        );
      y -= h;
    });
    const total = r.counts[0] + r.counts[1] + r.counts[2];
    parts.push(
      svg('text', { x: x + slot * 0.3, y: y - 3, 'text-anchor': 'middle' }, String(total)),
    );
    parts.push(svg('text', { x: x + slot * 0.3, y: 92, 'text-anchor': 'middle' }, showDay(r.date)));
  });
  chart.setAttribute(
    'aria-label',
    `Cards per retro: ${recent.map((r) => `${showDay(r.date)} ${String(r.counts[0] + r.counts[1] + r.counts[2])}`).join(', ')}`,
  );
  chart.replaceChildren(...parts);

  $('past').replaceChildren(
    ...[...past].reverse().map((r) => {
      const details = document.createElement('details');
      const summary = document.createElement('summary');
      const total = r.counts[0] + r.counts[1] + r.counts[2];
      summary.textContent = `${showDay(r.date)} · ${plural(total, 'card')} · ${plural(r.actions, 'action')}`;
      const ul = document.createElement('ul');
      for (const c of r.top) {
        const li = document.createElement('li');
        const col = document.createElement('span');
        col.className = `tag t${String(c.col)}`;
        col.textContent = r.columns[c.col] || columns[c.col];
        const text = document.createElement('span');
        text.textContent = c.text;
        text.dataset.dashPrivate = '';
        const votes = document.createElement('span');
        votes.className = 'votes';
        votes.textContent = c.votes ? `+${String(c.votes)}` : '';
        li.append(col, text, votes);
        ul.append(li);
      }
      details.append(summary, ul);
      return details;
    }),
  );
}

function show(name) {
  tab = name;
  for (const b of document.querySelectorAll('[data-tab]'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-tab') === tab));
  for (const v of ['board', 'actions', 'past']) $(`v-${v}`).hidden = v !== tab;
  if (tab === 'actions') renderActions();
  if (tab === 'past') renderPast();
}

for (const b of document.querySelectorAll('[data-tab]'))
  b.addEventListener('click', () => show(b.getAttribute('data-tab')));

sortButton.addEventListener('click', () => {
  sorted = !sorted;
  columns.forEach((_, col) => renderCards(col));
  renderMeta();
});

// Finishing asks once more in the pane, then keeps the top cards and clears the board.
finishButton.addEventListener('click', () => {
  clearTimeout(disarm);
  if (board.cards.length === 0) return;
  if (!armed) {
    armed = true;
    renderMeta();
    disarm = setTimeout(() => {
      armed = false;
      renderMeta();
    }, 4000);
    return;
  }
  armed = false;
  past.push({
    date: board.started,
    columns: [...columns],
    counts: [0, 1, 2].map((c) => board.cards.filter((x) => x.col === c).length),
    top: [...board.cards]
      .sort((a, b) => b.votes - a.votes || a.id - b.id)
      .slice(0, 9)
      .map(({ col, text, votes }) => ({ col, text, votes })),
    actions: actions.filter((a) => a.from === board.started).length,
  });
  past = past.slice(-KEEP_PAST);
  board = { started: dayKey(new Date()), cards: [] };
  // Finished actions from earlier retros are let go; open ones carry over.
  actions = actions.filter((a) => !a.done || a.from === past[past.length - 1].date);
  save('board', 'past', 'actions');
  buildBoard();
  show('past');
});

$('a-add').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = aText.value.trim();
  if (text === '' || actions.length >= MAX_ACTIONS) return;
  actions.push({
    id: nextId++,
    text: text.slice(0, 140),
    owner: aOwner.value.trim().slice(0, 40),
    done: false,
    from: board.started,
  });
  aText.value = '';
  aOwner.value = '';
  save('actions');
  renderActions();
  renderMeta();
  aText.focus();
});

dash.onProps((props) => {
  columns = columnsFrom(props);
  buildBoard();
});
buildBoard();
