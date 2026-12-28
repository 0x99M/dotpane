// A Trello board as columns, refreshed every 5 minutes. Cards move between lists and due dates
// are ticked off through Trello's API; the filter shows one member's or label's cards, or what
// is due this week.
const API = 'https://api.trello.com/1';
const AUTH = 'key={{secrets.TRELLO_KEY}}&token={{secrets.TRELLO_TOKEN}}';
const boardEl = document.getElementById('board');
const title = document.getElementById('title');
const summary = document.getElementById('summary');
const message = document.getElementById('message');
const filter = /** @type {HTMLSelectElement} */ (document.getElementById('filter'));
const WEEK = 7 * 86400_000;

const COLORS = {
  green: '#4bce97',
  yellow: '#f5cd47',
  orange: '#fea362',
  red: '#f87168',
  purple: '#9f8fef',
  blue: '#579dff',
  sky: '#6cc3e0',
  lime: '#94c748',
  pink: '#e774bb',
  black: '#8590a2',
};

let board = null;

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function statusText(status) {
  if (status === 401)
    return 'Trello answered 401; check the key and token (they need write access to move cards).';
  if (status === 404 || status === 400) return `Trello answered ${status}; check the board link.`;
  return `Trello answered ${status}.`;
}

function problem(err) {
  if (err?.status) return statusText(err.status);
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Trello key and token in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'Trello did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach Trello (${code}).`
    : 'Trello sent an answer the pane could not read.';
}

function boardId(value) {
  const text = String(value ?? '').trim();
  return (
    text.match(/trello\.com\/b\/([A-Za-z0-9]+)/)?.[1] ??
    (/^[A-Za-z0-9]{8,24}$/.test(text) ? text : '')
  );
}

const labelColor = (color) =>
  typeof color === 'string' ? (COLORS[color.split('_')[0]] ?? '#dcdfe4') : '#dcdfe4';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
}

function dueTime(card) {
  const t = typeof card.due === 'string' ? Date.parse(card.due) : NaN;
  return Number.isNaN(t) ? null : t;
}

function dueState(card) {
  const t = dueTime(card);
  if (t === null) return '';
  if (card.dueComplete) return 'done';
  if (t < Date.now()) return 'late';
  return t - Date.now() < WEEK ? 'soon' : '';
}

function fillFilter() {
  const chosen = filter.value;
  const option = (value, text) => {
    const o = el('option', '', text);
    o.value = value;
    return o;
  };
  filter.replaceChildren(
    option('', 'All cards'),
    option('due:week', 'Due this week'),
    option('due:late', 'Overdue'),
    ...(board?.members ?? []).map((m) =>
      option(`member:${m.id}`, m.fullName ?? m.username ?? 'Member'),
    ),
    ...(board?.labels ?? [])
      .filter((l) => l.name)
      .map((l) => option(`label:${l.id}`, `Label: ${l.name}`)),
  );
  filter.value = [...filter.options].some((o) => o.value === chosen) ? chosen : '';
}

function matches(card) {
  const [kind, id] = filter.value.split(':');
  if (kind === 'due')
    return id === 'late' ? dueState(card) === 'late' : ['late', 'soon'].includes(dueState(card));
  if (kind === 'member') return (card.idMembers ?? []).includes(id);
  if (kind === 'label') return (card.labels ?? []).some((l) => l.id === id);
  return true;
}

function cardEl(card, lists) {
  const div = el('div', 'card');
  if (Array.isArray(card.labels) && card.labels.length > 0) {
    const labels = el('div', 'labels');
    for (const l of card.labels) {
      const label = priv(el('span', 'label', l.name ?? ''));
      label.style.background = labelColor(l.color);
      if (!l.name) label.setAttribute('aria-label', `${l.color ?? 'grey'} label`);
      labels.append(label);
    }
    div.append(labels);
  }
  div.append(priv(el('span', 'name', card.name ?? '')));
  const foot = el('div', 'foot');
  const t = dueTime(card);
  if (t !== null) {
    const state = dueState(card);
    const date = new Date(t).toLocaleDateString([], {
      day: 'numeric',
      month: 'short',
    });
    const due = el('button', `due ${state}`, card.dueComplete ? `✓ ${date}` : date);
    due.type = 'button';
    due.setAttribute('aria-pressed', String(Boolean(card.dueComplete)));
    due.setAttribute(
      'aria-label',
      `Due ${date}, ${card.dueComplete ? 'complete' : 'not complete'}; toggle`,
    );
    due.addEventListener(
      'click',
      () => void update(card, { dueComplete: String(!card.dueComplete) }),
    );
    foot.append(due);
  }
  const move = el('select');
  move.setAttribute('aria-label', 'Move to list');
  for (const l of lists) {
    const o = el('option', '', l.name ?? '');
    o.value = l.id;
    o.selected = l.id === card.idList;
    move.append(o);
  }
  move.addEventListener('change', () => void update(card, { idList: move.value, pos: 'bottom' }));
  foot.append(move);
  const people = (card.idMembers ?? [])
    .map((id) => (board?.members ?? []).find((m) => m.id === id))
    .filter(Boolean);
  if (people.length > 0) {
    const members = el('span', 'members');
    for (const m of people.slice(0, 4)) {
      const avatar = priv(el('span', 'member', m.initials ?? ''));
      avatar.title = m.fullName ?? '';
      members.append(avatar);
    }
    foot.append(members);
  }
  div.append(foot);
  return div;
}

function render() {
  if (!board) return;
  const lists = [...(board.lists ?? [])].sort((a, b) => a.pos - b.pos);
  const cards = board.cards ?? [];
  const late = cards.filter((c) => dueState(c) === 'late').length;
  const soon = cards.filter((c) => dueState(c) === 'soon').length;
  summary.textContent = `${cards.length} cards${late > 0 ? ` · ${late} overdue` : ''}${soon > 0 ? ` · ${soon} due this week` : ''}`;
  const columns = lists.map((list) => {
    const mine = cards
      .filter((c) => c.idList === list.id && matches(c))
      .sort((a, b) => a.pos - b.pos);
    const section = el('section', 'column');
    const h = el('h3');
    h.append(priv(el('span', '', list.name ?? '')), el('span', '', String(mine.length)));
    section.append(h, ...mine.map((c) => cardEl(c, lists)));
    return section;
  });
  boardEl.replaceChildren(
    ...(columns.length > 0 ? columns : [el('p', 'empty', 'This board has no open lists.')]),
  );
}

async function load() {
  const id = boardId(dash.props.board);
  if (id === '') {
    boardEl.replaceChildren();
    return say('Paste a Trello board link in settings.');
  }
  const params =
    'fields=name&lists=open&list_fields=name,pos&cards=open' +
    '&card_fields=name,idList,due,dueComplete,labels,idMembers,pos' +
    '&members=all&member_fields=fullName,username,initials&labels=all&label_fields=name,color';
  try {
    const res = await dash.fetch(`${API}/boards/${id}?${params}&${AUTH}`);
    if (!res.ok) return say(statusText(res.status));
    board = /** @type {any} */ (/** @type {any} */ (await res.json()));
    title.textContent = board.name ?? 'Trello';
    say('');
    fillFilter();
    render();
  } catch (err) {
    dash.log('Trello call failed:', err?.code ?? err);
    say(problem(err));
  }
}

async function update(card, changes) {
  const query = new URLSearchParams(changes).toString();
  try {
    const res = await dash.fetch(`${API}/cards/${encodeURIComponent(card.id)}?${query}&${AUTH}`, {
      method: 'PUT',
    });
    if (!res.ok) throw Object.assign(new Error('trello'), { status: res.status });
    const updated = /** @type {any} */ (/** @type {any} */ (await res.json()));
    board.cards = board.cards.map((c) => (c.id === card.id ? { ...c, ...pick(updated) } : c));
    say('');
  } catch (err) {
    say(problem(err));
  }
  render();
}

function pick(card) {
  const out = {};
  for (const key of ['idList', 'pos', 'due', 'dueComplete', 'labels', 'idMembers', 'name'])
    if (card[key] !== undefined) out[key] = card[key];
  return out;
}

filter.addEventListener('change', render);
dash.refresh(300, load);
dash.onProps(load);
