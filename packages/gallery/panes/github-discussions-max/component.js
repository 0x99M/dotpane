// A GitHub repository's discussions from one GraphQL call every 15 minutes: the latest 30, the 30
// newest unanswered questions, categories as filters, the answer rate and new open questions.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const list = document.getElementById('list');
const note = document.getElementById('note');
const catsBar = document.getElementById('cats');
const tabs = {
  latest: document.getElementById('tab-latest'),
  unanswered: document.getElementById('tab-unanswered'),
};
const REPO = /^[\w.-]+\/[\w.-]+$/u;
const fmt = new Intl.NumberFormat('en');
const QUERY = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    latest: discussions(first: 30, orderBy: { field: UPDATED_AT, direction: DESC }) {
      totalCount
      nodes { ...d }
    }
    unanswered: discussions(first: 30, answered: false, states: [OPEN], orderBy: { field: CREATED_AT, direction: DESC }) {
      totalCount
      nodes { ...d }
    }
    discussionCategories(first: 25) { nodes { id name isAnswerable } }
  }
}
fragment d on Discussion {
  id number title url createdAt updatedAt isAnswered closed upvoteCount
  author { login }
  category { id name isAnswerable }
  comments { totalCount }
}`;

let tab = 'latest';
let onlyCat = '';
/** @type {{ latest: any[], unanswered: any[] }} */
let data = { latest: [], unanswered: [] };
/** @type {any[]} */
let categories = [];
let loaded = false;

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '–';
  if (min < 60) return `${String(Math.max(min, 1))} min`;
  return min < 1440 ? `${String(Math.round(min / 60))} h` : `${String(Math.round(min / 1440))} d`;
}

function problem(status) {
  if (status === 401) return 'GitHub answered 401 — check the token';
  if (status === 403) return 'GitHub answered 403 — the token needs Discussions read access';
  return `GitHub answered ${String(status)}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a GitHub token in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'GitHub took too long to answer';
    default:
      return err?.code
        ? `Could not reach GitHub (${String(err.code)})`
        : 'Could not read GitHub’s answer';
  }
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

const clean = (conn) =>
  (Array.isArray(conn?.nodes) ? conn.nodes : []).filter((d) => d && typeof d.number === 'number');

function row(d) {
  const li = el('li');
  const mark = el('span', 'mark');
  if (d.category?.isAnswerable) {
    mark.className = d.isAnswered ? 'mark answered' : 'mark open';
    mark.textContent = d.isAnswered ? '✓' : '?';
    mark.setAttribute('role', 'img');
    mark.setAttribute('aria-label', d.isAnswered ? 'Answered' : 'Not answered yet');
  }
  const title = el('span', 'title');
  const text = String(d.title ?? '');
  const url = String(d.url ?? '');
  if (url.startsWith('https://github.com/')) {
    const a = el('a', '', text);
    a.setAttribute('href', url);
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener noreferrer');
    title.append(a);
  } else title.textContent = text;
  title.title = text;
  title.dataset.dashPrivate = '';
  const comments = Number(d.comments?.totalCount) || 0;
  const ups = Number(d.upvoteCount) || 0;
  const meta = el('span', 'meta');
  meta.dataset.dashPrivate = '';
  meta.append(
    el('span', 'cat', String(d.category?.name ?? 'General')),
    el(
      'span',
      'by',
      [
        `#${String(d.number)}`,
        String(d.author?.login ?? 'ghost'),
        `${String(comments)} comment${comments === 1 ? '' : 's'}`,
        ups ? `▲ ${String(ups)}` : '',
        d.closed === true ? 'closed' : '',
      ]
        .filter(Boolean)
        .join(' · '),
    ),
  );
  const when = tab === 'unanswered' ? Date.parse(d.createdAt) : Date.parse(d.updatedAt);
  const age = el('span', 'age', ago(when));
  age.title = tab === 'unanswered' ? 'Waiting since asked' : 'Last activity';
  li.append(mark, title, age, meta);
  return li;
}

function renderCats() {
  const pool = [...data.latest, ...data.unanswered];
  const counts = new Map();
  for (const d of new Map(pool.map((x) => [x.number, x])).values()) {
    const id = String(d.category?.id ?? '');
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const chip = (id, label) => {
    const b = /** @type {HTMLButtonElement} */ (el('button', '', label));
    b.type = 'button';
    b.setAttribute('aria-pressed', String(onlyCat === id));
    b.addEventListener('click', () => {
      onlyCat = onlyCat === id ? '' : id;
      renderCats();
      render();
    });
    return b;
  };
  catsBar.replaceChildren(
    chip('', 'All categories'),
    ...categories
      .filter((c) => counts.has(String(c.id)))
      .map((c) => chip(String(c.id), `${String(c.name)} · ${String(counts.get(String(c.id)))}`)),
  );
}

function render() {
  for (const [name, button] of Object.entries(tabs))
    button.setAttribute('aria-selected', String(name === tab));
  list.setAttribute('aria-labelledby', tabs[tab].id);
  const source =
    tab === 'unanswered'
      ? data.unanswered
          .filter((d) => d.category?.isAnswerable)
          .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
      : data.latest;
  const shown = source.filter((d) => !onlyCat || String(d.category?.id ?? '') === onlyCat);
  if (loaded && shown.length === 0)
    list.replaceChildren(
      el(
        'li',
        'empty',
        tab === 'unanswered' ? 'Every recent question has an answer.' : 'No discussions here.',
      ),
    );
  else list.replaceChildren(...shown.map(row));
}

async function load() {
  const repo = String(dash.props.repo ?? '').trim();
  document.getElementById('repo').textContent = repo || 'Discussion desk';
  if (!REPO.test(repo)) {
    note.textContent = 'Set the repository as owner/repo in the pane settings';
    return;
  }
  const [owner, name] = repo.split('/');
  try {
    const res = await dash.fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: {
        authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ query: QUERY, variables: { owner, name } }),
    });
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {any} */
    const body = await res.json();
    const r = body?.data?.repository;
    if (!r) {
      note.textContent = `GitHub: ${String(body?.errors?.[0]?.message ?? 'no discussions here')}`;
      return;
    }
    data = { latest: clean(r.latest), unanswered: clean(r.unanswered) };
    categories = Array.isArray(r.discussionCategories?.nodes)
      ? r.discussionCategories.nodes.filter((c) => c && c.id)
      : [];
    if (onlyCat && !categories.some((c) => String(c.id) === onlyCat)) onlyCat = '';
    loaded = true;
    document.getElementById('total').textContent = fmt.format(Number(r.latest?.totalCount) || 0);
    const waiting = data.unanswered.filter((d) => d.category?.isAnswerable);
    document.getElementById('unanswered').textContent = fmt.format(
      Number(r.unanswered?.totalCount) || waiting.length,
    );
    const questions = data.latest.filter((d) => d.category?.isAnswerable);
    const answered = questions.filter((d) => d.isAnswered === true).length;
    document.getElementById('rate').textContent = questions.length
      ? `${String(Math.round((answered / questions.length) * 100))}%`
      : '–';
    document.getElementById('rate').title =
      `${String(answered)} of the ${String(questions.length)} latest questions`;
    const week = waiting.filter((d) => Date.parse(d.createdAt) > Date.now() - 7 * 86_400_000);
    document.getElementById('week').textContent =
      String(week.length) + (week.length === 30 ? '+' : '');
    document.getElementById('week').title =
      'Open questions asked in the last 7 days that have no answer yet';
    document.getElementById('summary').textContent = `${String(categories.length)} categories`;
    note.textContent = `Updated ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date())}`;
    renderCats();
    render();
  } catch (err) {
    note.textContent = failure(err);
  }
}

for (const [name, button] of Object.entries(tabs))
  button.addEventListener('click', () => {
    tab = name;
    render();
  });

render();
dash.refresh(900, load);
dash.onProps(load);
