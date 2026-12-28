// Pull requests waiting for your review and your own open ones, across repositories, from one
// GitHub GraphQL call every 5 minutes: checks, review decision, size and age for each.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const list = document.getElementById('list');
const empty = document.getElementById('empty');
const note = document.getElementById('note');
const summary = document.getElementById('summary');
const tabs = {
  waiting: document.getElementById('tab-waiting'),
  mine: document.getElementById('tab-mine'),
};
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u;

const QUERY = `query($waiting: String!, $mine: String!) {
  waiting: search(query: $waiting, type: ISSUE, first: 30) { issueCount nodes { ...pr } }
  mine: search(query: $mine, type: ISSUE, first: 30) { issueCount nodes { ...pr } }
}
fragment pr on PullRequest {
  number title url isDraft createdAt additions deletions reviewDecision
  repository { nameWithOwner }
  author { login }
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
}`;

let tab = 'waiting';
let data = { waiting: [], mine: [] };
let loaded = false;

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (min < 60) return `${String(Math.max(min, 1))} min`;
  return min < 1440 ? `${String(Math.round(min / 60))} h` : `${String(Math.round(min / 1440))} d`;
}

function filters(props) {
  const repos = (Array.isArray(props.repos) ? props.repos : [])
    .map((r) => String(r).trim())
    .filter((r) => REPO.test(r))
    .slice(0, 10);
  return `is:open is:pr archived:false sort:created-asc ${repos.map((r) => `repo:${r}`).join(' ')}`.trim();
}

function rows(search, hideDrafts) {
  const nodes = Array.isArray(search?.nodes) ? search.nodes : [];
  return nodes
    .filter((n) => n && typeof n.number === 'number')
    .filter((n) => !(hideDrafts && n.isDraft))
    .map((n) => ({
      repo: n.repository?.nameWithOwner ?? '',
      number: n.number,
      title: String(n.title ?? ''),
      url: typeof n.url === 'string' && n.url.startsWith('https://github.com/') ? n.url : '',
      draft: n.isDraft === true,
      created: Date.parse(n.createdAt),
      author: n.author?.login ?? 'ghost',
      review: n.reviewDecision ?? null,
      checks: n.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state ?? null,
      add: Number(n.additions) || 0,
      del: Number(n.deletions) || 0,
    }));
}

const REVIEW = {
  APPROVED: 'Approved',
  CHANGES_REQUESTED: 'Changes requested',
  REVIEW_REQUIRED: 'Review required',
};
const CHECKS = {
  SUCCESS: 'checks passed',
  FAILURE: 'checks failed',
  ERROR: 'checks errored',
  PENDING: 'checks running',
  EXPECTED: 'checks expected',
};

function render() {
  for (const [name, button] of Object.entries(tabs)) {
    button.setAttribute('aria-selected', String(name === tab));
    const count = data[name].length;
    button.textContent = `${name === 'waiting' ? 'Waiting on you' : 'Yours'}${loaded ? ` · ${String(count)}` : ''}`;
  }
  list.setAttribute('aria-labelledby', tabs[tab].id);
  const shown = data[tab];
  const failing = shown.filter((p) => p.checks === 'FAILURE' || p.checks === 'ERROR').length;
  const changes = shown.filter((p) => p.review === 'CHANGES_REQUESTED').length;
  summary.textContent = loaded
    ? [
        failing > 0 ? `${String(failing)} failing` : '',
        changes > 0 ? `${String(changes)} with changes requested` : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : '';
  empty.hidden = !loaded || shown.length > 0;
  empty.textContent =
    tab === 'waiting' ? 'Nobody is waiting for your review.' : 'You have no open pull requests.';
  list.replaceChildren(
    ...shown.map((p) => {
      const li = document.createElement('li');
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.dataset.state = p.checks ?? 'NONE';
      dot.setAttribute('role', 'img');
      dot.setAttribute('aria-label', p.checks ? (CHECKS[p.checks] ?? 'checks') : 'no checks');
      const title = document.createElement('span');
      title.dataset.dashPrivate = '';
      title.className = 'title';
      const text = `${p.title}`;
      if (p.url) {
        const a = document.createElement('a');
        a.href = p.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = text;
        title.append(a);
      } else title.textContent = text;
      const age = document.createElement('span');
      age.className = 'age';
      age.textContent = Number.isFinite(p.created) ? ago(p.created) : '';
      const meta = document.createElement('span');
      meta.className = 'meta';
      const where = document.createElement('span');
      where.textContent = `${p.repo}#${String(p.number)} · ${p.author}`;
      where.dataset.dashPrivate = '';
      meta.append(where);
      if (p.draft) meta.append(chip('Draft', 'DRAFT'));
      if (p.review && REVIEW[p.review]) meta.append(chip(REVIEW[p.review], p.review));
      const size = document.createElement('span');
      size.className = 'size';
      size.innerHTML = '<span class="add"></span> <span class="del"></span>';
      size.firstElementChild.textContent = `+${String(p.add)}`;
      size.lastElementChild.textContent = `−${String(p.del)}`;
      meta.append(size);
      li.append(dot, title, age, meta);
      return li;
    }),
  );
}

function chip(text, kind) {
  const span = document.createElement('span');
  span.className = 'chip';
  span.dataset.kind = kind;
  span.textContent = text;
  return span;
}

async function load() {
  const base = filters(dash.props);
  const hideDrafts = dash.props.hideDrafts === true;
  try {
    const res = await dash.fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: {
        authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        query: QUERY,
        variables: { waiting: `${base} review-requested:@me`, mine: `${base} author:@me` },
      }),
    });
    if (!res.ok) {
      note.textContent = `GitHub answered ${String(res.status)}${res.status === 401 ? ' — check the token' : ''}.`;
      return;
    }
    /** @type {any} */
    const body = await res.json();
    if (Array.isArray(body.errors) && body.errors.length > 0 && !body.data) {
      note.textContent = `GitHub: ${String(body.errors[0]?.message ?? 'the query failed')}`;
      return;
    }
    data = {
      waiting: rows(body.data?.waiting, hideDrafts),
      mine: rows(body.data?.mine, hideDrafts),
    };
    loaded = true;
    note.textContent = `Updated ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date())}`;
    render();
  } catch (err) {
    note.textContent = `Couldn't reach GitHub (${String(err?.code ?? 'error')}).`;
  }
}

for (const [name, button] of Object.entries(tabs))
  button.addEventListener('click', () => {
    tab = name;
    render();
  });

render();
dash.refresh(300, load);
dash.onProps(load);
