// Template: a list from an API. Every 5 minutes one secret-free GET. Each title is a button that
// asks Dotpane to open the link (the user confirms; panes can't open windows themselves). Build
// rows with textContent, never innerHTML, for anything that came from the API.
const list = document.getElementById('list');
const msg = document.getElementById('msg');
const REPO = /^[\w.-]+\/[\w.-]+$/u;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

function ago(iso) {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min`;
  return min < 1440 ? `${String(Math.round(min / 60))} h` : `${String(Math.round(min / 1440))} d`;
}

function row(issue) {
  const li = el('li');
  const open = el('button', 'item', String(issue.title ?? ''));
  open.type = 'button';
  open.title = String(issue.title ?? '');
  const url = String(issue.html_url ?? '');
  open.addEventListener('click', () => {
    if (url.startsWith('https://github.com/')) void dash.openLink(url);
  });
  const labels = (Array.isArray(issue.labels) ? issue.labels : [])
    .map((l) => String(l?.name ?? ''))
    .filter(Boolean)
    .slice(0, 3);
  li.append(
    el('span', 'dot'),
    open,
    el('span', 'side', ago(issue.created_at)),
    el(
      'span',
      'sub',
      [`#${String(issue.number)}`, String(issue.user?.login ?? ''), ...labels].join(' · '),
    ),
  );
  return li;
}

async function load() {
  msg.hidden = true;
  const repo = String(dash.props.repo ?? '').trim();
  if (!REPO.test(repo)) return show('Set the repository as owner/name in settings.');
  document.getElementById('title').textContent = repo;
  try {
    const res = await dash.fetch(
      `https://api.github.com/repos/${repo}/issues?state=open&per_page=30`,
      { headers: { accept: 'application/vnd.github+json' }, cache: 120 },
    );
    if (res.status === 404) return show('No such repository, or it is private.');
    if (!res.ok) return show(`GitHub answered ${String(res.status)}.`);
    const data = /** @type {any} */ (await res.json());
    // The issues endpoint also returns pull requests; keep the issues.
    const issues = (Array.isArray(data) ? data : []).filter((i) => i && !i.pull_request);
    document.getElementById('count').textContent = `${String(issues.length)} shown`;
    if (issues.length === 0) return list.replaceChildren(el('li', 'msg', 'No open issues.'));
    list.replaceChildren(...issues.map(row));
  } catch (err) {
    show(`Could not reach GitHub (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.refresh(300, load);
dash.onProps(load);
