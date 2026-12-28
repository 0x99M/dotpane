// Lists the newest open issues of a GitLab.com project every 5 minutes, with coloured labels,
// assignees, due dates (red when passed) and comment counts.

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
const HEX = /^#[0-9a-f]{6}$/iu;
const fmt = new Intl.NumberFormat('en');
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });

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

function label(l) {
  const span = document.createElement('span');
  span.className = 'label';
  const name = String(typeof l === 'string' ? l : (l?.name ?? ''));
  span.textContent = name;
  span.title = name;
  const bg = String(l?.color ?? '');
  const fg = String(l?.text_color ?? '');
  if (HEX.test(bg)) span.style.background = bg;
  if (HEX.test(fg)) span.style.color = fg;
  return span;
}

function row(issue) {
  const li = document.createElement('li');
  const number = document.createElement('span');
  number.className = 'number';
  number.textContent = `#${String(issue.iid)}`;
  const title = document.createElement('span');
  title.className = 'title';
  const text = String(issue.title ?? '');
  const url = String(issue.web_url ?? '');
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
  age.textContent = ago(Date.parse(issue.created_at));
  const meta = document.createElement('span');
  meta.className = 'meta';
  for (const l of (Array.isArray(issue.labels) ? issue.labels : []).slice(0, 3))
    meta.append(label(l));
  const due = Date.parse(issue.due_date);
  if (Number.isFinite(due)) {
    const span = document.createElement('span');
    const late = due + 86_400_000 < Date.now();
    span.className = late ? 'due late' : 'due';
    span.textContent = `due ${day.format(due)}`;
    meta.append(span);
  }
  const who = (Array.isArray(issue.assignees) ? issue.assignees : [])
    .map((a) => String(a?.username ?? ''))
    .filter(Boolean);
  const notes = Number(issue.user_notes_count) || 0;
  const by = document.createElement('span');
  by.className = 'by';
  by.dataset.dashPrivate = '';
  by.textContent = [
    who.length
      ? `→ ${who.slice(0, 2).join(', ')}${who.length > 2 ? ` +${String(who.length - 2)}` : ''}`
      : 'unassigned',
    notes ? `${String(notes)} comment${notes === 1 ? '' : 's'}` : '',
    issue.confidential === true ? 'confidential' : '',
  ]
    .filter(Boolean)
    .join(' · ');
  meta.append(by);
  li.append(number, title, age, meta);
  return li;
}

async function load() {
  const project = String(dash.props.project ?? '').trim();
  document.getElementById('repo').textContent = project;
  if (!PROJECT.test(project)) {
    note.textContent = 'Set the project path (group/project) or ID in the pane settings';
    return;
  }
  try {
    const res = await dash.fetch(
      `https://gitlab.com/api/v4/projects/${encodeURIComponent(project)}/issues?state=opened&order_by=created_at&sort=desc&per_page=30&with_labels_details=true`,
      { headers: { authorization: 'Bearer {{secrets.GITLAB_TOKEN}}' } },
    );
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {any} */
    const body = await res.json();
    const issues = (Array.isArray(body) ? body : []).filter((i) => i && typeof i.iid === 'number');
    const total = Number(res.headers['x-total']);
    count.textContent = `Open issues · ${fmt.format(Number.isFinite(total) && total > 0 ? total : issues.length)}`;
    list.replaceChildren(...issues.map(row));
    note.textContent = issues.length === 0 ? 'No open issues.' : '';
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(300, load);
dash.onProps(load);
