// Lists the 15 newest GitHub Actions workflow runs of a repository every 5 minutes, each with
// its status, workflow, branch, start time and duration.
const list = document.getElementById('list');
const note = document.getElementById('note');
const REPO = /^[\w.-]+\/[\w.-]+$/u;

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function duration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

function problem(status) {
  if (status === 401) return 'GitHub answered 401 — check the token';
  if (status === 403 || status === 429)
    return `GitHub answered ${status} — the token has no access or hit its rate limit`;
  if (status === 404) return 'GitHub answered 404 — check the repository name and token access';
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

/** The mark for a run: [class, symbol, words]. */
function markOf(run) {
  if (run.status !== 'completed')
    return run.status === 'in_progress' ? ['running', '•', 'Running'] : ['other', '…', 'Queued'];
  switch (run.conclusion) {
    case 'success':
      return ['success', '✓', 'Passed'];
    case 'failure':
    case 'timed_out':
    case 'startup_failure':
      return ['failure', '✕', 'Failed'];
    case 'cancelled':
      return ['other', '–', 'Cancelled'];
    default:
      return ['other', '–', String(run.conclusion ?? 'Done').replace(/_/gu, ' ')];
  }
}

async function load() {
  const repo = String(dash.props.repo ?? '').trim();
  document.getElementById('repo').textContent = repo || 'Workflow runs';
  if (!REPO.test(repo)) {
    note.textContent = 'Set the repository as owner/repo in the pane settings';
    return;
  }
  try {
    const res = await dash.fetch(`https://api.github.com/repos/${repo}/actions/runs?per_page=15`, {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
      },
    });
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {{ workflow_runs: { id: number, name: string, display_title: string, head_branch: string | null, event: string, status: string, conclusion: string | null, run_number: number, run_started_at: string, updated_at: string }[] }} */
    const data = await res.json();
    const runs = data.workflow_runs ?? [];
    const failed = runs.filter((r) => markOf(r)[0] === 'failure').length;
    const running = runs.filter((r) => markOf(r)[0] === 'running').length;
    document.getElementById('summary').textContent =
      [running ? `${running} running` : '', failed ? `${failed} failed` : '']
        .filter(Boolean)
        .join(' · ') || (runs.length ? 'All good' : '');
    note.textContent = runs.length === 0 ? 'No workflow runs yet.' : '';
    list.replaceChildren(
      ...runs.map((run) => {
        const [kind, symbol, words] = markOf(run);
        const li = document.createElement('li');
        const mark = document.createElement('span');
        mark.className = `mark ${kind}`;
        mark.textContent = symbol;
        mark.title = words;
        mark.setAttribute('aria-label', words);
        const name = document.createElement('span');
        name.className = 'name';
        name.textContent = `${run.name ?? 'Workflow'} · ${run.display_title ?? ''}`;
        name.title = name.textContent;
        const time = document.createElement('span');
        time.className = 'time';
        const started = Date.parse(run.run_started_at);
        if (run.status === 'completed')
          time.textContent = duration(Date.parse(run.updated_at) - started);
        else if (run.status === 'in_progress') time.textContent = duration(Date.now() - started);
        else time.textContent = 'Queued';
        const detail = document.createElement('span');
        detail.className = 'detail';
        detail.textContent = [
          run.head_branch ?? '',
          `#${run.run_number}`,
          String(run.event ?? '').replace(/_/gu, ' '),
          ago(started),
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
