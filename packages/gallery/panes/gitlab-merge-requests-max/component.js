// Open merge requests across up to five GitLab.com projects, from one GraphQL call every 5
// minutes: approvals left, head pipeline, merge status and conflicts, with quick filters.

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
const projectsBar = document.getElementById('projects');
const filterButtons = [...document.querySelectorAll('.filters button')].map(
  (b) => /** @type {HTMLButtonElement} */ (b),
);
const PROJECT = /^[\w.-]+(\/[\w.-]+)+$/u;

const QUERY = `query($paths: [String!]) {
  projects(fullPaths: $paths, first: 5) {
    nodes {
      fullPath
      mergeRequests(state: opened, first: 20, sort: CREATED_ASC) {
        count
        nodes {
          iid title draft createdAt webUrl conflicts userNotesCount detailedMergeStatus
          approved approvalsLeft approvalsRequired
          author { username }
          headPipeline { status }
        }
      }
    }
  }
}`;

const STATUS = {
  MERGEABLE: ['Ready to merge', 'good'],
  NOT_APPROVED: ['Needs approval', ''],
  REQUESTED_CHANGES: ['Changes requested', 'bad'],
  DISCUSSIONS_NOT_RESOLVED: ['Open threads', ''],
  CONFLICT: ['Conflicts', 'bad'],
  CI_MUST_PASS: ['Pipeline must pass', ''],
  CI_STILL_RUNNING: ['Pipeline running', ''],
  NEED_REBASE: ['Needs rebase', 'bad'],
  BLOCKED_STATUS: ['Blocked', 'bad'],
  DRAFT_STATUS: ['Draft', ''],
};
const PIPELINE = {
  SUCCESS: 'pipeline passed',
  FAILED: 'pipeline failed',
  RUNNING: 'pipeline running',
  PENDING: 'pipeline pending',
  CANCELED: 'pipeline cancelled',
  SKIPPED: 'pipeline skipped',
  MANUAL: 'pipeline waiting for a manual job',
};
const FILTERS = {
  all: () => true,
  approval: (m) => m.approvalsLeft > 0,
  failed: (m) => m.pipeline === 'FAILED',
  conflict: (m) => m.conflicts,
  ready: (m) => m.status === 'MERGEABLE',
};
const EMPTY = {
  all: 'No open merge requests.',
  approval: 'Nothing is waiting for approval.',
  failed: 'No merge request has a failed pipeline.',
  conflict: 'No merge request has conflicts.',
  ready: 'Nothing is ready to merge yet.',
};

let filter = 'all';
let onlyProject = '';
/** @type {{ project: string, iid: string, title: string, url: string, draft: boolean, created: number, author: string, conflicts: boolean, notes: number, status: string, approved: boolean, approvalsLeft: number, approvalsRequired: number, pipeline: string }[]} */
let mrs = [];
/** @type {Map<string, number>} */
let totals = new Map();
let loaded = false;

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min`;
  return min < 1440 ? `${String(Math.round(min / 60))} h` : `${String(Math.round(min / 1440))} d`;
}

function problem(status) {
  if (status === 401) return 'GitLab answered 401 — check the token';
  if (status === 403) return 'GitLab answered 403 — the token has no access';
  if (status === 429) return 'GitLab answered 429 — too many calls, trying again later';
  return `GitLab answered ${String(status)}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a GitLab token in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'GitLab took too long to answer';
    default:
      return err?.code
        ? `Could not reach GitLab (${String(err.code)})`
        : 'Could not read GitLab’s answer';
  }
}

function chip(text, kind) {
  const span = document.createElement('span');
  span.className = `chip${kind ? ` ${kind}` : ''}`;
  span.textContent = text;
  return span;
}

function row(m) {
  const li = document.createElement('li');
  const dot = document.createElement('span');
  dot.className = 'dot';
  dot.dataset.state = m.pipeline || 'NONE';
  dot.setAttribute('role', 'img');
  dot.setAttribute(
    'aria-label',
    m.pipeline ? (PIPELINE[m.pipeline] ?? `pipeline ${m.pipeline.toLowerCase()}`) : 'no pipeline',
  );
  const title = document.createElement('span');
  title.className = 'title';
  if (m.url) {
    const a = document.createElement('a');
    a.href = m.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = m.title;
    title.append(a);
  } else title.textContent = m.title;
  title.title = m.title;
  title.dataset.dashPrivate = '';
  const age = document.createElement('span');
  age.className = 'age';
  age.textContent = ago(m.created);
  const meta = document.createElement('span');
  meta.className = 'meta';
  const where = document.createElement('span');
  where.textContent = `${m.project}!${m.iid} · ${m.author}`;
  where.dataset.dashPrivate = '';
  meta.append(where);
  if (m.approvalsRequired > 0)
    meta.append(
      m.approvalsLeft > 0
        ? chip(
            `${String(m.approvalsRequired - m.approvalsLeft)} of ${String(m.approvalsRequired)} approvals`,
          )
        : chip('Approved', 'good'),
    );
  const status = STATUS[m.status];
  if (status) meta.append(chip(status[0], status[1]));
  else if (m.draft) meta.append(chip('Draft'));
  if (m.conflicts && m.status !== 'CONFLICT') meta.append(chip('Conflicts', 'bad'));
  if (m.notes > 0) {
    const notes = document.createElement('span');
    notes.textContent = `${String(m.notes)} comments`;
    meta.append(notes);
  }
  li.append(dot, title, age, meta);
  return li;
}

function renderProjects() {
  if (totals.size < 2) {
    projectsBar.replaceChildren();
    return;
  }
  const make = (label, value) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (value) b.dataset.dashPrivate = '';
    b.setAttribute('aria-pressed', String(onlyProject === value));
    b.addEventListener('click', () => {
      onlyProject = value;
      render();
    });
    return b;
  };
  projectsBar.replaceChildren(
    make('All projects', ''),
    ...[...totals].map(([path, n]) => make(`${path.split('/').pop()} · ${String(n)}`, path)),
  );
}

function render() {
  for (const b of filterButtons)
    b.setAttribute('aria-pressed', String(b.dataset.filter === filter));
  renderProjects();
  if (!loaded) return;
  const scoped = mrs.filter((m) => !onlyProject || m.project === onlyProject);
  const shown = scoped.filter(FILTERS[filter] ?? FILTERS.all);
  const needs = scoped.filter(FILTERS.approval).length;
  const failed = scoped.filter(FILTERS.failed).length;
  summary.textContent = [
    `${String(scoped.length)} open`,
    needs ? `${String(needs)} need approval` : '',
    failed ? `${String(failed)} failed` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  empty.hidden = shown.length > 0;
  empty.textContent = EMPTY[filter] ?? EMPTY.all;
  list.replaceChildren(...shown.map(row));
}

async function load() {
  const paths = (Array.isArray(dash.props.projects) ? dash.props.projects : [])
    .map((p) => String(p).trim())
    .filter((p) => PROJECT.test(p))
    .slice(0, 5);
  if (paths.length === 0) {
    note.textContent = 'Add projects as group/project in the pane settings';
    return;
  }
  const hideDrafts = dash.props.hideDrafts === true;
  try {
    const res = await dash.fetch('https://gitlab.com/api/graphql', {
      method: 'POST',
      headers: {
        authorization: 'Bearer {{secrets.GITLAB_TOKEN}}',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ query: QUERY, variables: { paths } }),
    });
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {any} */
    const body = await res.json();
    const nodes = body?.data?.projects?.nodes;
    if (!Array.isArray(nodes)) {
      note.textContent = `GitLab: ${String(body?.errors?.[0]?.message ?? 'the query failed')}`;
      return;
    }
    totals = new Map();
    mrs = [];
    for (const p of nodes) {
      const path = String(p?.fullPath ?? '');
      if (!path) continue;
      totals.set(path, Number(p.mergeRequests?.count) || 0);
      for (const n of p.mergeRequests?.nodes ?? []) {
        if (!n || (hideDrafts && n.draft)) continue;
        const url = String(n.webUrl ?? '');
        mrs.push({
          project: path,
          iid: String(n.iid ?? ''),
          title: String(n.title ?? '').replace(/^Draft:\s*/iu, ''),
          url: url.startsWith('https://gitlab.com/') ? url : '',
          draft: n.draft === true,
          created: Date.parse(n.createdAt),
          author: String(n.author?.username ?? 'ghost'),
          conflicts: n.conflicts === true,
          notes: Number(n.userNotesCount) || 0,
          status: String(n.detailedMergeStatus ?? ''),
          approved: n.approved === true,
          approvalsLeft: Number(n.approvalsLeft) || 0,
          approvalsRequired: Number(n.approvalsRequired) || 0,
          pipeline: String(n.headPipeline?.status ?? ''),
        });
      }
    }
    mrs.sort((a, b) => (a.created || 0) - (b.created || 0));
    if (onlyProject && !totals.has(onlyProject)) onlyProject = '';
    const found = [...totals.keys()].map((k) => k.toLowerCase());
    const missing = paths.filter((p) => !found.includes(p.toLowerCase()));
    loaded = true;
    note.textContent = missing.length
      ? `Not found or no access: ${missing.join(', ')}`
      : `Updated ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date())}`;
    render();
  } catch (err) {
    note.textContent = failure(err);
  }
}

for (const b of filterButtons)
  b.addEventListener('click', () => {
    filter = b.dataset.filter ?? 'all';
    render();
  });

render();
dash.refresh(300, load);
dash.onProps(load);
