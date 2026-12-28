// Shows a GitHub repository's stars, forks, open issues and watchers every 10 minutes, and how
// long ago someone last pushed to it.
const note = document.getElementById('note');
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('en');
const REPO = /^[\w.-]+\/[\w.-]+$/u;

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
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

function count(id, value) {
  const el = document.getElementById(id);
  const n = Number(value);
  el.textContent = Number.isFinite(n) ? compact.format(n) : '–';
  el.title = Number.isFinite(n) ? full.format(n) : '';
}

async function load() {
  const repo = String(dash.props.repo ?? '').trim();
  document.getElementById('repo').textContent = repo || 'Repository';
  if (!REPO.test(repo)) {
    note.textContent = 'Set the repository as owner/repo in the pane settings';
    return;
  }
  try {
    const res = await dash.fetch(`https://api.github.com/repos/${repo}`, {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
      },
    });
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {{ full_name: string, description: string | null, stargazers_count: number, forks_count: number, open_issues_count: number, subscribers_count: number, pushed_at: string | null, archived: boolean }} */
    const data = await res.json();
    document.getElementById('repo').textContent = data.full_name ?? repo;
    document.getElementById('about').textContent =
      (data.archived ? 'Archived · ' : '') + (data.description ?? '');
    count('stars', data.stargazers_count);
    count('forks', data.forks_count);
    count('issues', data.open_issues_count);
    count('watchers', data.subscribers_count);
    const pushed = data.pushed_at ? ago(Date.parse(data.pushed_at)) : '';
    document.getElementById('pushed').textContent = pushed ? `Pushed ${pushed}` : '';
    note.textContent = '';
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(600, load);
dash.onProps(load);
