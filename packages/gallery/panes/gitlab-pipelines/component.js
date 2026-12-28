// Lists the 15 newest CI/CD pipelines of a GitLab.com project every 5 minutes, from one GraphQL
// call: status, branch or merge request, commit, who started it, when, and how long it ran.
const list = document.getElementById('list');
const note = document.getElementById('note');
const PROJECT = /^[\w.-]+(\/[\w.-]+)+$/u;

const QUERY = `query($path: ID!) {
  project(fullPath: $path) {
    pipelines(first: 15) {
      nodes { iid status ref sha duration createdAt source user { username } }
    }
  }
}`;

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 1) return 'just now';
  if (min < 60) return `${String(min)} min ago`;
  return min < 1440
    ? `${String(Math.round(min / 60))} h ago`
    : `${String(Math.round(min / 1440))} d ago`;
}

function duration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  const s = Math.round(seconds);
  if (s < 60) return `${String(s)}s`;
  const m = Math.floor(s / 60);
  return m < 60
    ? `${String(m)}m ${String(s % 60)}s`
    : `${String(Math.floor(m / 60))}h ${String(m % 60)}m`;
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

/** The mark for a pipeline status: [class, symbol, words]. */
function markOf(status) {
  switch (status) {
    case 'SUCCESS':
      return ['success', '✓', 'Passed'];
    case 'FAILED':
      return ['failure', '✕', 'Failed'];
    case 'RUNNING':
      return ['running', '•', 'Running'];
    case 'CANCELED':
    case 'CANCELING':
      return ['other', '–', 'Cancelled'];
    case 'SKIPPED':
      return ['other', '–', 'Skipped'];
    case 'MANUAL':
      return ['other', '…', 'Waiting for a manual job'];
    default:
      return ['other', '…', 'Waiting'];
  }
}

/** "main", or "MR !4399" for a merge request pipeline. */
function refName(ref) {
  const text = String(ref ?? '');
  const mr = /^refs\/merge-requests\/(\d+)\//u.exec(text);
  return mr ? `MR !${mr[1]}` : text;
}

async function load() {
  const project = String(dash.props.project ?? '').trim();
  document.getElementById('project').textContent = project || 'GitLab pipelines';
  if (!PROJECT.test(project)) {
    note.textContent = 'Set the project as group/project in the pane settings';
    return;
  }
  try {
    const res = await dash.fetch('https://gitlab.com/api/graphql', {
      method: 'POST',
      headers: {
        authorization: 'Bearer {{secrets.GITLAB_TOKEN}}',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ query: QUERY, variables: { path: project } }),
    });
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {any} */
    const body = await res.json();
    if (!body?.data?.project) {
      note.textContent = body?.errors?.[0]?.message
        ? `GitLab: ${String(body.errors[0].message)}`
        : 'Project not found, or the token has no access to it';
      return;
    }
    const runs = (body.data.project.pipelines?.nodes ?? []).filter((p) => p && p.iid);
    const failed = runs.filter((p) => p.status === 'FAILED').length;
    const running = runs.filter((p) => p.status === 'RUNNING').length;
    document.getElementById('summary').textContent =
      [running ? `${String(running)} running` : '', failed ? `${String(failed)} failed` : '']
        .filter(Boolean)
        .join(' · ') || (runs.length ? 'All good' : '');
    note.textContent = runs.length === 0 ? 'No pipelines yet.' : '';
    list.replaceChildren(
      ...runs.map((p) => {
        const [kind, symbol, words] = markOf(p.status);
        const li = document.createElement('li');
        const mark = document.createElement('span');
        mark.className = `mark ${kind}`;
        mark.textContent = symbol;
        mark.title = words;
        mark.setAttribute('aria-label', words);
        const name = document.createElement('span');
        name.className = 'name';
        name.textContent = `#${String(p.iid)} · ${refName(p.ref)}`;
        name.title = name.textContent;
        const time = document.createElement('span');
        time.className = 'time';
        time.textContent =
          p.status === 'RUNNING'
            ? duration((Date.now() - Date.parse(p.createdAt)) / 1000)
            : duration(p.duration ?? NaN);
        const detail = document.createElement('span');
        detail.className = 'detail';
        detail.dataset.dashPrivate = '';
        detail.textContent = [
          String(p.sha ?? '').slice(0, 8),
          String(p.source ?? '').replace(/_/gu, ' '),
          p.user?.username ? String(p.user.username) : '',
          ago(Date.parse(p.createdAt)),
        ]
          .filter(Boolean)
          .join(' · ');
        li.append(mark, name, time, detail);
        return li;
      }),
    );
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(300, load);
dash.onProps(load);
