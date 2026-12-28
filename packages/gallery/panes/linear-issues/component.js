// Every 5 minutes one Linear GraphQL call: your assigned issues that are not completed or
// canceled, sorted by priority (urgent first) and then due date.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const QUERY = `query { viewer { assignedIssues(first: 50, orderBy: updatedAt,
  filter: { state: { type: { nin: ["completed", "canceled"] } } }) {
  nodes { id identifier title priority priorityLabel dueDate url state { name type color } }
} } }`;
const RANK = { 1: 0, 2: 1, 3: 2, 4: 3, 0: 4 };

const list = document.getElementById('list');
const msg = document.getElementById('msg');
const dayFormat = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

/** Marks a value that is private to the user, so a shared picture can blur it. */
function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

const due = (i) =>
  i.dueDate ? Date.parse(String(i.dueDate).slice(0, 10)) : Number.POSITIVE_INFINITY;
const today = () => Date.parse(new Date().toISOString().slice(0, 10));

function render(issues) {
  issues.sort((a, b) => (RANK[a.priority] ?? 4) - (RANK[b.priority] ?? 4) || due(a) - due(b));
  document.getElementById('count').textContent = `${issues.length} open`;
  if (issues.length === 0)
    return list.replaceChildren(el('li', 'msg', 'Nothing assigned to you. Nice.'));
  list.replaceChildren(
    ...issues.map((i) => {
      const li = el('li');
      const dot = el('span', 'dot');
      const color = /^#[0-9a-f]{3,8}$/iu.test(String(i.state?.color ?? ''))
        ? i.state.color
        : '#c3c8d0';
      dot.style.background = color;
      const name = priv(el('span', 'name'));
      name.append(el('span', 'key', String(i.identifier ?? '')));
      if (typeof i.url === 'string' && i.url.startsWith('https://linear.app/')) {
        const a = el('a', '', String(i.title ?? ''));
        a.href = i.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        name.append(a);
      } else name.append(String(i.title ?? ''));
      const date = due(i);
      const side = el('span', 'side', Number.isFinite(date) ? dayFormat.format(date) : '');
      if (Number.isFinite(date) && date < today()) side.classList.add('late');
      li.append(dot, name, side);
      li.append(
        el(
          'span',
          'sub',
          `${String(i.state?.name ?? '')} · ${String(i.priorityLabel ?? 'No priority')}`,
        ),
      );
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  try {
    const res = await dash.fetch('https://api.linear.app/graphql', {
      method: 'POST',
      headers: { authorization: '{{secrets.LINEAR_KEY}}', 'content-type': 'application/json' },
      body: JSON.stringify({ query: QUERY }),
    });
    if (res.status === 401 || res.status === 403)
      return show('Linear did not accept the API key. Check it in settings.');
    const data = /** @type {any} */ (await res.json());
    if (Array.isArray(data.errors) && data.errors.length > 0)
      return show(`Linear: ${String(data.errors[0]?.message ?? 'the query failed')}`);
    if (!res.ok) return show(`Linear answered ${res.status}.`);
    const nodes = data.data?.viewer?.assignedIssues?.nodes;
    render((Array.isArray(nodes) ? nodes : []).filter(Boolean));
  } catch (err) {
    dash.log('Linear call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND') return show('Add your Linear API key in settings.');
    show(`Could not reach Linear (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.refresh(300, load);
dash.onProps(load);
