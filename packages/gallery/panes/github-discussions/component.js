// The 15 most recently active discussions of a GitHub repository, from one GraphQL call every
// 15 minutes: category, author, comments, last activity and an answered mark for questions.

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
const count = document.getElementById('count');
const REPO = /^[\w.-]+\/[\w.-]+$/u;
const fmt = new Intl.NumberFormat('en');
const QUERY = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    discussions(first: 15, orderBy: { field: UPDATED_AT, direction: DESC }) {
      totalCount
      nodes {
        number title url createdAt updatedAt isAnswered closed upvoteCount
        author { login }
        category { name isAnswerable }
        comments { totalCount }
      }
    }
  }
}`;

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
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
  const meta = el('span', 'meta');
  meta.dataset.dashPrivate = '';
  meta.append(el('span', 'cat', String(d.category?.name ?? 'General')));
  meta.append(
    el(
      'span',
      'by',
      [
        String(d.author?.login ?? 'ghost'),
        `${String(comments)} comment${comments === 1 ? '' : 's'}`,
        d.closed === true ? 'closed' : '',
      ]
        .filter(Boolean)
        .join(' · '),
    ),
  );
  li.append(mark, title, el('span', 'age', ago(Date.parse(d.updatedAt))), meta);
  return li;
}

async function load() {
  const repo = String(dash.props.repo ?? '').trim();
  document.getElementById('repo').textContent = repo;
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
    const conn = body?.data?.repository?.discussions;
    if (!conn) {
      note.textContent = `GitHub: ${String(body?.errors?.[0]?.message ?? 'no discussions here')}`;
      list.replaceChildren();
      return;
    }
    const nodes = (Array.isArray(conn.nodes) ? conn.nodes : []).filter(
      (d) => d && typeof d.number === 'number',
    );
    count.textContent = `Discussions · ${fmt.format(Number(conn.totalCount) || nodes.length)}`;
    list.replaceChildren(...nodes.map(row));
    note.textContent = nodes.length ? '' : 'No discussions yet.';
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(900, load);
dash.onProps(load);
