// Counts and lists the token owner's unread GitHub notifications every 5 minutes: the kind,
// title, repository, why it was sent and when.
const list = document.getElementById('list');
const note = document.getElementById('note');
const KINDS = {
  Issue: 'Issue',
  PullRequest: 'PR',
  Release: 'Release',
  Discussion: 'Discussion',
  Commit: 'Commit',
  CheckSuite: 'CI',
  RepositoryVulnerabilityAlert: 'Alert',
  RepositoryDependabotAlertsThread: 'Alert',
};

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function problem(status) {
  if (status === 401) return 'GitHub answered 401 — check the token';
  if (status === 403 || status === 404)
    return `GitHub answered ${status} — notifications need a classic token with the notifications scope`;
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
  try {
    const res = await dash.fetch('https://api.github.com/notifications?per_page=50', {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
      },
    });
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {{ id: string, reason: string, unread: boolean, updated_at: string, subject: { title: string, type: string }, repository: { full_name: string } }[]} */
    const all = await res.json();
    const items = all.filter((n) => n.unread !== false);
    document.getElementById('count').textContent =
      `${items.length}${items.length === 50 ? '+' : ''}`;
    document.getElementById('label').textContent =
      items.length === 1 ? 'unread notification' : 'unread notifications';
    note.textContent = items.length === 0 ? 'Inbox zero.' : '';
    list.replaceChildren(
      ...items.map((n) => {
        const li = document.createElement('li');
        const type = String(n.subject?.type ?? '');
        const kind = document.createElement('span');
        kind.className = `kind ${/^\w+$/u.test(type) ? type : ''}`;
        kind.textContent = KINDS[type] ?? (type || 'Other');
        const title = document.createElement('span');
        title.className = 'title';
        title.textContent = String(n.subject?.title ?? '');
        title.title = title.textContent;
        title.dataset.dashPrivate = '';
        const detail = document.createElement('span');
        detail.className = 'detail';
        detail.dataset.dashPrivate = '';
        detail.textContent = [
          n.repository?.full_name ?? '',
          String(n.reason ?? '').replace(/_/gu, ' '),
          ago(Date.parse(n.updated_at)),
        ]
          .filter(Boolean)
          .join(' · ');
        li.append(kind, title, detail);
        return li;
      }),
    );
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(300, load);
dash.onProps(load);
