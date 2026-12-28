// Open pull requests across up to five Bitbucket Cloud repositories every 15 minutes, split by
// review state, with each reviewer's state and Approve, Request changes and Decline (confirmed).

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
const summary = document.getElementById('summary');
const reposBar = document.getElementById('repos');
const tabButtons = [...document.querySelectorAll('.tabs button')].map(
  (b) => /** @type {HTMLButtonElement} */ (b),
);
const REPO = /^[\w.-]+\/[\w.-]+$/u;
const API = 'https://api.bitbucket.org/2.0/repositories';
const HEADERS = {
  authorization: 'Bearer {{secrets.BITBUCKET_TOKEN}}',
  accept: 'application/json',
};
const FIELDS = [
  'size',
  'values.id',
  'values.title',
  'values.draft',
  'values.created_on',
  'values.updated_on',
  'values.comment_count',
  'values.task_count',
  'values.author.display_name',
  'values.source.branch.name',
  'values.destination.branch.name',
  'values.links.html.href',
  'values.participants.role',
  'values.participants.approved',
  'values.participants.state',
  'values.participants.user.display_name',
].join(',');
const LABELS = {
  all: 'All',
  waiting: 'Waiting',
  approved: 'Approved',
  changes: 'Changes',
  draft: 'Drafts',
};

/** @type {{ repo: string, p: any }[]} */
let prs = [];
/** @type {string[]} */
let repos = [];
let tab = 'all';
let onlyRepo = '';
let opened = '';
let confirming = '';
let loaded = false;

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min`;
  return min < 1440 ? `${String(Math.round(min / 60))} h` : `${String(Math.round(min / 1440))} d`;
}

function problem(status, repo) {
  const where = repo ? ` for ${repo}` : '';
  if (status === 401) return 'Bitbucket answered 401 — check the access token';
  if (status === 403)
    return `Bitbucket answered 403${where} — the token lacks access or write rights`;
  if (status === 404) return `Bitbucket answered 404${where} — check the workspace and repository`;
  if (status === 409) return 'Bitbucket answered 409 — that was already done';
  if (status === 429) return 'Bitbucket answered 429 — too many calls, trying again later';
  return `Bitbucket answered ${String(status)}${where}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a Bitbucket access token in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'Bitbucket took too long to answer';
    default:
      return err?.code
        ? `Could not reach Bitbucket (${String(err.code)})`
        : 'Could not read Bitbucket’s answer';
  }
}

const people = (p) => (Array.isArray(p.participants) ? p.participants.filter(Boolean) : []);
const keyOf = (x) => `${x.repo}#${String(x.p.id)}`;

function stateOf(p) {
  if (p.draft === true) return 'draft';
  const all = people(p);
  if (all.some((x) => x.state === 'changes_requested')) return 'changes';
  if (all.some((x) => x.approved === true || x.state === 'approved')) return 'approved';
  return 'waiting';
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (['title', 'where'].includes(cls)) node.dataset.dashPrivate = '';
  if (text !== undefined) node.textContent = text;
  return node;
}

const priv = (node) => {
  node.dataset.dashPrivate = '';
  return node;
};

function button(text, cls, onClick) {
  const b = /** @type {HTMLButtonElement} */ (el('button', cls, text));
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

async function act(x, action, method, done) {
  for (const b of list.querySelectorAll('button'))
    /** @type {HTMLButtonElement} */ (b).disabled = true;
  try {
    const res = await dash.fetch(
      `${API}/${x.repo}/pullrequests/${String(Number(x.p.id))}/${action}`,
      {
        method,
        headers: HEADERS,
      },
    );
    if (res.ok) {
      note.textContent = `${done} #${String(x.p.id)} in ${x.repo}`;
      confirming = '';
      await load(true);
      return;
    }
    note.textContent = problem(res.status, '');
  } catch (err) {
    note.textContent = failure(err);
  }
  render();
}

function details(x) {
  const box = el('div', 'details');
  const reviewers = el('ul', 'reviewers');
  const all = people(x.p).filter((r) => r.role === 'REVIEWER' || r.approved || r.state);
  if (all.length === 0) reviewers.append(el('li', 'none', 'No reviewers yet'));
  for (const r of all) {
    const state =
      r.state === 'changes_requested'
        ? 'changes'
        : r.approved || r.state === 'approved'
          ? 'approved'
          : 'waiting';
    const li = el('li', state);
    li.append(
      el('span', 'mark', state === 'approved' ? '✓' : state === 'changes' ? '✗' : '•'),
      priv(el('span', '', String(r.user?.display_name ?? 'Someone'))),
      el(
        'span',
        'what',
        state === 'approved' ? 'approved' : state === 'changes' ? 'asked for changes' : 'not yet',
      ),
    );
    reviewers.append(li);
  }
  const actions = el('div', 'actions');
  if (confirming === keyOf(x)) {
    actions.append(
      el('span', 'ask', `Decline #${String(x.p.id)}? It closes the pull request.`),
      button('Decline', 'act danger', () => act(x, 'decline', 'POST', 'Declined')),
      button('Cancel', 'act', () => {
        confirming = '';
        render();
      }),
    );
  } else {
    actions.append(
      button('Approve', 'act go', () => act(x, 'approve', 'POST', 'Approved')),
      button('Request changes', 'act', () =>
        act(x, 'request-changes', 'POST', 'Asked for changes on'),
      ),
      button('Decline…', 'act', () => {
        confirming = keyOf(x);
        render();
      }),
    );
  }
  box.append(reviewers, actions);
  return box;
}

function row(x) {
  const p = x.p;
  const li = el('li', `pr ${stateOf(p)}`);
  const toggle = button(opened === keyOf(x) ? '▾' : '▸', 'toggle', () => {
    opened = opened === keyOf(x) ? '' : keyOf(x);
    confirming = '';
    render();
  });
  toggle.setAttribute('aria-expanded', String(opened === keyOf(x)));
  toggle.setAttribute('aria-label', `Reviewers and actions for #${String(p.id)}`);
  const title = el('span', 'title');
  const url = String(p.links?.html?.href ?? '');
  if (url.startsWith('https://bitbucket.org/')) {
    const a = el('a', '', String(p.title ?? ''));
    a.setAttribute('href', url);
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener noreferrer');
    title.append(a);
  } else title.textContent = String(p.title ?? '');
  title.title = String(p.title ?? '');
  const all = people(p);
  const reviewers = all.filter((r) => r.role === 'REVIEWER').length;
  const approved = all.filter((r) => r.approved === true || r.state === 'approved').length;
  const meta = el('span', 'meta');
  meta.append(
    el(
      'span',
      'where',
      [
        `${repos.length > 1 ? x.repo.split('/')[1] : ''}#${String(p.id)}`,
        String(p.author?.display_name ?? 'someone'),
        `${String(p.source?.branch?.name ?? '?')} → ${String(p.destination?.branch?.name ?? '?')}`,
      ].join(' · '),
    ),
  );
  const s = stateOf(p);
  if (s === 'draft') meta.append(el('span', 'chip', 'Draft'));
  if (s === 'changes') meta.append(el('span', 'chip changes', 'Changes requested'));
  meta.append(
    el(
      'span',
      `chip ${approved > 0 ? 'ok' : 'plain'}`,
      `✓ ${String(approved)}${reviewers ? `/${String(reviewers)}` : ''}`,
    ),
  );
  const comments = Number(p.comment_count) || 0;
  const tasks = Number(p.task_count) || 0;
  if (comments)
    meta.append(
      el('span', 'chip plain', `${String(comments)} comment${comments === 1 ? '' : 's'}`),
    );
  if (tasks)
    meta.append(el('span', 'chip plain', `${String(tasks)} task${tasks === 1 ? '' : 's'}`));
  li.append(toggle, title, el('span', 'age', ago(Date.parse(p.created_on))), meta);
  if (opened === keyOf(x)) li.append(details(x));
  return li;
}

function render() {
  const scoped = prs.filter((x) => !onlyRepo || x.repo === onlyRepo);
  for (const b of tabButtons) {
    const t = b.dataset.tab ?? 'all';
    const n = t === 'all' ? scoped.length : scoped.filter((x) => stateOf(x.p) === t).length;
    b.textContent = `${LABELS[t] ?? t}${loaded ? ` · ${String(n)}` : ''}`;
    b.setAttribute('aria-selected', String(t === tab));
  }
  const shown = scoped
    .filter((x) => tab === 'all' || stateOf(x.p) === tab)
    .sort((a, b) => Date.parse(a.p.created_on) - Date.parse(b.p.created_on));
  const waiting = scoped.filter((x) => stateOf(x.p) === 'waiting');
  const oldest = waiting.length ? Math.min(...waiting.map((x) => Date.parse(x.p.created_on))) : NaN;
  summary.textContent = loaded
    ? `${String(scoped.length)} open${Number.isFinite(oldest) ? ` · oldest waiting ${ago(oldest)}` : ''}`
    : '';
  if (loaded && shown.length === 0) {
    list.replaceChildren(
      el('li', 'empty', tab === 'all' ? 'No open pull requests.' : 'Nothing here.'),
    );
    return;
  }
  list.replaceChildren(...shown.map(row));
}

function renderRepos() {
  if (repos.length < 2) {
    reposBar.replaceChildren();
    return;
  }
  const chip = (label, value) => {
    const b = button(label, '', () => {
      onlyRepo = value;
      renderRepos();
      render();
    });
    b.setAttribute('aria-pressed', String(onlyRepo === value));
    return b;
  };
  reposBar.replaceChildren(
    chip('All repositories', ''),
    ...repos.map((r) =>
      chip(`${r.split('/')[1]} · ${String(prs.filter((x) => x.repo === r).length)}`, r),
    ),
  );
}

async function load(quiet = false) {
  repos = [
    ...new Set(
      (Array.isArray(dash.props.repos) ? dash.props.repos : [])
        .map((r) => String(r).trim())
        .filter((r) => REPO.test(r)),
    ),
  ].slice(0, 5);
  if (repos.length === 0) {
    note.textContent = 'Add repositories as workspace/repository in the pane settings';
    return;
  }
  try {
    const answers = await Promise.all(
      repos.map(async (repo) => {
        const res = await dash.fetch(
          `${API}/${repo}/pullrequests?state=OPEN&pagelen=50&sort=created_on&fields=${FIELDS}`,
          { headers: HEADERS },
        );
        if (!res.ok) return { repo, error: problem(res.status, repo), list: [] };
        /** @type {any} */
        const body = await res.json();
        const values = Array.isArray(body?.values) ? body.values : [];
        return { repo, error: '', list: values.filter((p) => p && typeof p.id === 'number') };
      }),
    );
    prs = answers.flatMap((a) => a.list.map((p) => ({ repo: a.repo, p })));
    if (onlyRepo && !repos.includes(onlyRepo)) onlyRepo = '';
    loaded = true;
    const errors = answers.filter((a) => a.error).map((a) => a.error);
    if (!quiet || errors.length)
      note.textContent =
        errors[0] ??
        `Updated ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date())}`;
    renderRepos();
    render();
  } catch (err) {
    note.textContent = failure(err);
  }
}

for (const b of tabButtons)
  b.addEventListener('click', () => {
    tab = b.dataset.tab ?? 'all';
    render();
  });

render();
dash.refresh(900, () => load());
dash.onProps(() => load());
