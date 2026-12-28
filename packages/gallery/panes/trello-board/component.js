// Shows the open cards of a Trello board every 5 minutes, list by list, with labels and due
// dates. One call reads the board with its lists and cards.
const lists = document.getElementById('lists');
const title = document.getElementById('title');
const count = document.getElementById('count');
const message = document.getElementById('message');

/** Trello's label colours; "_dark" and "_light" variants use the same base. */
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

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function problem(err) {
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Trello key and token in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'Trello did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach Trello (${code}).`
    : 'Trello sent an answer the pane could not read.';
}

function statusText(status) {
  if (status === 401) return 'Trello answered 401; check the key and token.';
  if (status === 404 || status === 400) return `Trello answered ${status}; check the board link.`;
  return `Trello answered ${status}.`;
}

/** The board's short ID from a link like trello.com/b/nC8QJJoZ/name, or the ID itself. */
function boardId(value) {
  const text = String(value ?? '').trim();
  return (
    text.match(/trello\.com\/b\/([A-Za-z0-9]+)/)?.[1] ??
    (/^[A-Za-z0-9]{8,24}$/.test(text) ? text : '')
  );
}

function labelColor(color) {
  return typeof color === 'string' ? (COLORS[color.split('_')[0]] ?? '#dcdfe4') : '#dcdfe4';
}

function dueText(card) {
  if (typeof card.due !== 'string') return { text: '', className: 'due' };
  const due = new Date(card.due);
  if (Number.isNaN(due.getTime())) return { text: '', className: 'due' };
  const text = due.toLocaleDateString([], { day: 'numeric', month: 'short' });
  if (card.dueComplete) return { text: `✓ ${text}`, className: 'due done' };
  return { text, className: due.getTime() < Date.now() ? 'due late' : 'due' };
}

async function load() {
  const id = boardId(dash.props.board);
  if (id === '') {
    lists.replaceChildren();
    return say('Paste a Trello board link in settings.');
  }
  const params =
    'fields=name&lists=open&list_fields=name,pos&cards=open' +
    '&card_fields=name,idList,due,dueComplete,labels,pos';
  try {
    const res = await dash.fetch(
      `https://api.trello.com/1/boards/${id}?${params}&key={{secrets.TRELLO_KEY}}&token={{secrets.TRELLO_TOKEN}}`,
    );
    if (!res.ok) return say(statusText(res.status));
    /** @type {{ name: string, lists: { id: string, name: string, pos: number }[], cards: { id: string, name: string, idList: string, due: string | null, dueComplete: boolean, labels: { name: string, color: string | null }[], pos: number }[] }} */
    const board = /** @type {any} */ (/** @type {any} */ (await res.json()));
    const wanted = Array.isArray(dash.props.lists)
      ? dash.props.lists.map((s) => String(s).trim().toLowerCase()).filter(Boolean)
      : [];
    const shown = [...(board.lists ?? [])]
      .sort((a, b) => a.pos - b.pos)
      .filter((l) => wanted.length === 0 || wanted.includes(String(l.name).toLowerCase()));
    const cards = board.cards ?? [];
    title.textContent = board.name ?? 'Trello';
    let total = 0;
    const parts = [];
    for (const list of shown) {
      const mine = cards.filter((c) => c.idList === list.id).sort((a, b) => a.pos - b.pos);
      total += mine.length;
      const h = document.createElement('h3');
      const name = document.createElement('span');
      name.dataset.dashPrivate = '';
      name.textContent = list.name ?? '';
      const n = document.createElement('span');
      n.textContent = String(mine.length);
      h.append(name, n);
      const ol = document.createElement('ol');
      for (const card of mine) {
        const li = document.createElement('li');
        const cardName = document.createElement('span');
        cardName.dataset.dashPrivate = '';
        cardName.className = 'name';
        cardName.textContent = card.name ?? '';
        const due = document.createElement('span');
        const info = dueText(card);
        due.className = info.className;
        due.textContent = info.text;
        li.append(cardName, due);
        if (Array.isArray(card.labels) && card.labels.length > 0) {
          const labels = document.createElement('span');
          labels.className = 'labels';
          for (const l of card.labels) {
            const label = document.createElement('span');
            label.dataset.dashPrivate = '';
            label.className = 'label';
            label.style.background = labelColor(l.color);
            label.textContent = l.name ?? '';
            if (!l.name) label.setAttribute('aria-label', `${l.color ?? 'grey'} label`);
            labels.append(label);
          }
          li.append(labels);
        }
        ol.append(li);
      }
      parts.push(h, ol);
    }
    count.textContent = `${total} cards`;
    say(shown.length === 0 ? 'No lists to show.' : '');
    lists.replaceChildren(...parts);
  } catch (err) {
    dash.log('Trello call failed:', err?.code ?? err);
    say(problem(err));
  }
}

dash.refresh(300, load);
dash.onProps(load);
