// Lists the open GitHub issues assigned to the token's owner every 5 minutes, across every
// repository the token can see, the most recently updated first. Pull requests are left out.
const list = document.getElementById('list');
const note = document.getElementById('note');
const count = document.getElementById('count');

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

/** "https://api.github.com/repos/owner/repo" → "owner/repo". */
function repoOf(issue) {
  if (issue.repository?.full_name) return String(issue.repository.full_name);
  const match = /\/repos\/([^/]+\/[^/]+)$/u.exec(String(issue.repository_url ?? ''));
  return match ? match[1] : '';
}

async function load() {
  try {
    const res = await dash.fetch(
      'https://api.github.com/issues?filter=assigned&state=open&sort=updated&direction=desc&per_page=50',
      {
        headers: {
          accept: 'application/vnd.github+json',
          authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
        },
      },
    );
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {{ number: number, title: string, updated_at: string, pull_request?: object, repository_url: string, repository?: { full_name: string } }[]} */
    const all = await res.json();
    const issues = all.filter((i) => !i.pull_request);
    const more = all.length === 50 ? '+' : '';
    count.textContent = `Assigned to you · ${issues.length}${more}`;
    document.getElementById('updated').textContent = `Updated ${ago(Date.now())}`;
    note.textContent = issues.length === 0 ? 'No open issues assigned to you.' : '';
    list.replaceChildren(
      ...issues.map((issue) => {
        const li = document.createElement('li');
        const title = document.createElement('span');
        title.className = 'title';
        title.textContent = String(issue.title ?? '');
        title.dataset.dashPrivate = '';
        const age = document.createElement('span');
        age.className = 'age';
        age.textContent = ago(Date.parse(issue.updated_at));
        const where = document.createElement('span');
        where.className = 'where';
        where.textContent = `${repoOf(issue)} #${issue.number}`;
        where.dataset.dashPrivate = '';
        li.append(title, age, where);
        return li;
      }),
    );
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(300, load);
dash.onProps(load);
