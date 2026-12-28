// Lists the latest runs of a GitHub Actions deploy workflow every minute, in a table that
// sorts by any column.
const rows = document.getElementById('rows');
const note = document.getElementById('note');
const heads = [...document.querySelectorAll('th')];
let runs = [];
let sortKey = 'started';
let dir = -1; // newest first

/** What went wrong, in words, under the data (LR-89): a pane's log isn't shown on a canvas. */
function problem(status) {
  if (status === 401) return 'GitHub answered 401 — check the token';
  if (status === 403) return 'GitHub answered 403 — the token has no access';
  if (status === 404) return 'GitHub answered 404 — check the repository and workflow name';
  if (status === 429) return 'GitHub answered 429 — too many calls, trying again soon';
  return `GitHub answered ${status}`;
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
      return err?.code ? `Could not reach GitHub (${err.code})` : 'Could not read GitHub’s answer';
  }
}

async function load() {
  const repo = String(dash.props.repo);
  const workflow = encodeURIComponent(String(dash.props.workflow));
  document.getElementById('repo').textContent = repo;
  try {
    const res = await dash.fetch(
      `https://api.github.com/repos/${repo}/actions/workflows/${workflow}/runs?per_page=10`,
      {
        headers: {
          accept: 'application/vnd.github+json',
          authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
        },
      },
    );
    if (!res.ok) {
      note.textContent = problem(res.status);
      return dash.log('GitHub answered', res.status);
    }

    /** @type {{ workflow_runs: { head_branch: string, status: string, conclusion: string | null, run_started_at: string, updated_at: string }[] }} */
    const { workflow_runs } = await res.json();
    runs = workflow_runs.map((r) => {
      const done = r.status === 'completed';
      const started = Date.parse(r.run_started_at);
      return {
        branch: r.head_branch,
        status: done ? (r.conclusion ?? 'unknown') : 'running',
        took: done ? (Date.parse(r.updated_at) - started) / 1000 : Infinity,
        started,
      };
    });
    render();
    note.textContent = '';
  } catch (err) {
    note.textContent = failure(err);
    dash.log('GitHub call failed:', err.code ?? err);
  }
}

function duration(s) {
  if (!isFinite(s)) return '–';
  return s < 60 ? `${Math.floor(s)} s` : `${Math.floor(s / 60)} m ${Math.floor(s % 60)} s`;
}

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (min < 1) return 'Just now';
  if (min < 60) return `${min} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function render() {
  const sorted = [...runs].sort(
    (a, b) => (a[sortKey] < b[sortKey] ? -1 : a[sortKey] > b[sortKey] ? 1 : 0) * dir,
  );
  rows.replaceChildren(
    ...sorted.map((r) => {
      const tr = document.createElement('tr');
      tr.innerHTML = '<td></td><td><span class="pill"></span></td><td></td><td></td>';
      const [branch, , took, started] = tr.children;
      const pill = tr.querySelector('.pill');
      branch.textContent = r.branch;
      pill.textContent = r.status.replaceAll('_', ' ');
      pill.setAttribute('data-status', r.status);
      took.textContent = duration(r.took);
      started.textContent = ago(r.started);
      return tr;
    }),
  );
  for (const th of heads) {
    const on = th.dataset.key === sortKey;
    th.setAttribute('aria-sort', on ? (dir === 1 ? 'ascending' : 'descending') : 'none');
  }
}

for (const th of heads) {
  th.querySelector('button').addEventListener('click', () => {
    dir = th.dataset.key === sortKey ? -dir : 1;
    sortKey = th.dataset.key;
    render();
  });
}

dash.refresh(60, load);
dash.onProps(load);
