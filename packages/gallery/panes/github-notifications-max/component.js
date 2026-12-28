// Shows the token owner's unread GitHub notifications every 5 minutes, grouped by repository and
// filtered by reason or repository, with Read (PATCH a thread) and Mark all read (PUT a repo).
const groupsEl = document.getElementById('groups');
const note = document.getElementById('note');
const reasonSelect = /** @type {HTMLSelectElement} */ (document.getElementById('reason'));
const repoSelect = /** @type {HTMLSelectElement} */ (document.getElementById('repo'));
const REPO = /^[\w.-]+\/[\w.-]+$/u;
const HEADERS = {
  accept: 'application/vnd.github+json',
  authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
};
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
const REASONS = {
  approval_requested: 'Approval requested',
  assign: 'Assigned',
  author: 'You opened it',
  ci_activity: 'CI activity',
  comment: 'You commented',
  invitation: 'Invitation',
  manual: 'Subscribed',
  member_feature_requested: 'Feature request',
  mention: 'Mentioned',
  review_requested: 'Review requested',
  security_alert: 'Security alert',
  security_advisory_credit: 'Advisory credit',
  state_change: 'State changed',
  subscribed: 'Watching',
  team_mention: 'Team mentioned',
};
let items = [];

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

const reasonOf = (n) => REASONS[n.reason] ?? String(n.reason ?? 'other').replace(/_/gu, ' ');
const repoOf = (n) => String(n.repository?.full_name ?? '');

/** Refills a select with the given values, keeping the choice when it is still there. */
function option(text, value) {
  const el = document.createElement('option');
  el.textContent = text;
  el.value = value;
  return el;
}

function fill(select, values, label) {
  const keep = select.value;
  select.replaceChildren(
    option('All', ''),
    ...values.map(([value, count]) => option(`${label(value)} (${count})`, value)),
  );
  select.value = values.some(([v]) => v === keep) ? keep : '';
}

function tally(list, key) {
  const counts = new Map();
  for (const n of list) counts.set(key(n), (counts.get(key(n)) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

async function send(url, method, body) {
  try {
    const res = await dash.fetch(url, {
      method,
      headers: body ? { ...HEADERS, 'content-type': 'application/json' } : HEADERS,
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (res.ok) return true;
    note.textContent = problem(res.status);
  } catch (err) {
    note.textContent = failure(err);
  }
  return false;
}

function readButton(n) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Mark read';
  button.setAttribute('aria-label', `Mark “${n.subject?.title ?? 'notification'}” as read`);
  button.addEventListener('click', async () => {
    const id = String(n.id ?? '');
    if (!/^\d+$/u.test(id)) return;
    button.disabled = true;
    if (await send(`https://api.github.com/notifications/threads/${id}`, 'PATCH')) {
      items = items.filter((i) => i.id !== n.id);
      render();
    } else button.disabled = false;
  });
  return button;
}

function repoButton(repo) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Mark all read';
  button.setAttribute('aria-label', `Mark all of ${repo} as read`);
  button.addEventListener('click', async () => {
    if (!REPO.test(repo)) return;
    button.disabled = true;
    const at = new Date().toISOString();
    if (
      await send(`https://api.github.com/repos/${repo}/notifications`, 'PUT', { last_read_at: at })
    ) {
      items = items.filter((i) => repoOf(i) !== repo);
      note.textContent = `Marked ${repo} as read`;
      render();
    } else button.disabled = false;
  });
  return button;
}

function row(n) {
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
  detail.textContent = `${reasonOf(n)} · ${ago(Date.parse(n.updated_at))}`;
  li.append(kind, title, readButton(n), detail);
  return li;
}

function render() {
  const count = items.length;
  document.getElementById('count').textContent = `${count}${count >= 50 ? '+' : ''}`;
  document.getElementById('label').textContent = 'unread';
  fill(
    reasonSelect,
    tally(items, (n) => String(n.reason ?? 'other')),
    (r) => REASONS[r] ?? r,
  );
  fill(repoSelect, tally(items, repoOf), (r) => r);
  const shown = items.filter(
    (n) =>
      (!reasonSelect.value || n.reason === reasonSelect.value) &&
      (!repoSelect.value || repoOf(n) === repoSelect.value),
  );
  if (shown.length === 0) {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = count === 0 ? 'Inbox zero.' : 'Nothing matches these filters.';
    groupsEl.replaceChildren(p);
    return;
  }
  groupsEl.replaceChildren(
    ...tally(shown, repoOf).map(([repo, n]) => {
      const section = document.createElement('section');
      const h2 = document.createElement('h2');
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = repo || 'Other';
      name.dataset.dashPrivate = '';
      const badge = document.createElement('span');
      badge.className = 'n';
      badge.textContent = String(n);
      h2.append(name, badge);
      if (!reasonSelect.value && REPO.test(repo)) h2.append(repoButton(repo));
      const ol = document.createElement('ol');
      ol.append(...shown.filter((i) => repoOf(i) === repo).map(row));
      section.append(h2, ol);
      return section;
    }),
  );
}

async function load() {
  try {
    const res = await dash.fetch('https://api.github.com/notifications?per_page=50', {
      headers: HEADERS,
    });
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {{ id: string, reason: string, unread: boolean, updated_at: string, subject: { title: string, type: string }, repository: { full_name: string } }[]} */
    const list = await res.json();
    items = list.filter((n) => n.unread !== false);
    note.textContent = '';
    render();
  } catch (err) {
    note.textContent = failure(err);
  }
}

reasonSelect.addEventListener('change', render);
repoSelect.addEventListener('change', render);
dash.refresh(300, load);
dash.onProps(load);
