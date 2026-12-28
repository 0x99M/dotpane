// Lists the open merge requests of a GitLab.com project every 5 minutes, the longest waiting
// first, with author, target branch, comments and draft or conflict marks.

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
const count = document.getElementById('count');
const PROJECT = /^(\d+|[\w.-]+(\/[\w.-]+)+)$/u;

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min`;
  return min < 1440 ? `${String(Math.round(min / 60))} h` : `${String(Math.round(min / 1440))} d`;
}

function problem(status) {
  if (status === 401) return 'GitLab answered 401 — check the token';
  if (status === 403) return 'GitLab answered 403 — the token has no access to this project';
  if (status === 404) return 'GitLab answered 404 — check the project path and token access';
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

function chip(text, extra) {
  const span = document.createElement('span');
  span.className = `chip${extra ? ` ${extra}` : ''}`;
  span.textContent = text;
  return span;
}

function row(mr) {
  const li = document.createElement('li');
  const iid = document.createElement('span');
  iid.className = 'iid';
  iid.textContent = `!${String(mr.iid)}`;
  const title = document.createElement('span');
  title.className = 'title';
  const text = String(mr.title ?? '').replace(/^Draft:\s*/iu, '');
  const url = String(mr.web_url ?? '');
  if (url.startsWith('https://gitlab.com/')) {
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = text;
    title.append(a);
  } else title.textContent = text;
  title.title = text;
  title.dataset.dashPrivate = '';
  const age = document.createElement('span');
  age.className = 'age';
  age.textContent = ago(Date.parse(mr.created_at));
  const meta = document.createElement('span');
  meta.className = 'meta';
  const by = document.createElement('span');
  by.dataset.dashPrivate = '';
  by.textContent = [
    mr.author?.username ? `by ${String(mr.author.username)}` : '',
    mr.target_branch ? `→ ${String(mr.target_branch)}` : '',
    Number(mr.user_notes_count) > 0 ? `${String(mr.user_notes_count)} comments` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  meta.append(by);
  if (mr.draft === true) meta.append(chip('Draft'));
  if (mr.has_conflicts === true) meta.append(chip('Conflicts', 'conflict'));
  li.append(iid, title, age, meta);
  return li;
}

async function load() {
  const project = String(dash.props.project ?? '').trim();
  document.getElementById('project').textContent = project || 'Merge requests';
  if (!PROJECT.test(project)) {
    note.textContent = 'Set the project as group/project in the pane settings';
    return;
  }
  try {
    const res = await dash.fetch(
      `https://gitlab.com/api/v4/projects/${encodeURIComponent(project)}/merge_requests?state=opened&order_by=created_at&sort=asc&per_page=30`,
      { headers: { 'private-token': '{{secrets.GITLAB_TOKEN}}' } },
    );
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {any} */
    const body = await res.json();
    const mrs = Array.isArray(body) ? body.filter((m) => m && Number.isFinite(Number(m.iid))) : [];
    const total = Number(res.headers['x-total']);
    count.textContent =
      Number.isFinite(total) && total >= mrs.length
        ? `${String(total)} open`
        : `${String(mrs.length)}${mrs.length === 30 ? '+' : ''} open`;
    note.textContent = mrs.length === 0 ? 'No open merge requests.' : '';
    list.replaceChildren(...mrs.map(row));
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(300, load);
dash.onProps(load);
