// Every 5 minutes one call to the Jira Cloud search API with the JQL in settings (by default your
// open issues, highest priority first). Jira takes Basic sign-in: the email and API token are two
// secrets, joined on the server by the {{basic:…}} placeholder (FR-07.9).

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const FIELDS = 'summary,status,priority,duedate';
const SITE = /^[a-z0-9][a-z0-9-]{0,62}$/u;
const TONE = { new: 'info', indeterminate: 'warn', done: 'ok' };

const list = document.getElementById('list');
const msg = document.getElementById('msg');
const dayFormat = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

/** Marks a value that is private to the user, so a shared picture can blur it. */
function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
}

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

/** `your-team`, `your-team.atlassian.net` or a full URL: the site's first label, or ''. */
function siteOf(value) {
  const text = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//u, '')
    .replace(/\/.*$/u, '')
    .replace(/\.atlassian\.net$/u, '');
  return SITE.test(text) ? text : '';
}

const due = (i) => (i.fields?.duedate ? Date.parse(String(i.fields.duedate).slice(0, 10)) : NaN);
const today = () => Date.parse(new Date().toISOString().slice(0, 10));

function problem(status) {
  if (status === 401) return 'Jira did not accept the email and API token. Check them in settings.';
  if (status === 403) return 'Jira answered 403: the account cannot search this site.';
  if (status === 400) return 'Jira could not run the JQL. Check it in settings.';
  if (status === 404) return 'No Jira site at that address. Check the site in settings.';
  if (status === 429) return 'Jira is limiting calls. Trying again later.';
  return `Jira answered ${String(status)}.`;
}

function render(site, issues, more = false) {
  // LR-91: the search asks for 50; past that, the count says there are more.
  document.getElementById('count').textContent =
    `${String(issues.length)}${more ? '+' : ''} issues`;
  if (issues.length === 0) return list.replaceChildren(el('li', 'msg', 'Nothing matches. Nice.'));
  list.replaceChildren(
    ...issues.map((i) => {
      const f = i.fields ?? {};
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = TONE[f.status?.statusCategory?.key] ?? '';
      const name = priv(el('span', 'name'));
      const key = String(i.key ?? '');
      name.append(el('span', 'key', key));
      const summary = String(f.summary ?? '');
      if (/^[A-Z][A-Z0-9_]*-\d+$/u.test(key)) {
        const a = el('a', '', summary);
        a.href = `https://${site}.atlassian.net/browse/${key}`;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        name.append(a);
      } else name.append(summary);
      name.title = summary;
      const date = due(i);
      const side = el('span', 'side', Number.isFinite(date) ? dayFormat.format(date) : '');
      if (Number.isFinite(date) && date < today()) side.classList.add('late');
      li.append(dot, name, side);
      li.append(
        el(
          'span',
          'sub',
          `${String(f.status?.name ?? '')} · ${String(f.priority?.name ?? 'No priority')}`,
        ),
      );
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  const site = siteOf(dash.props.site);
  if (site === '') return show('Set your Jira site (your-team.atlassian.net) in settings.');
  const jql = String(dash.props.jql ?? '').trim();
  if (jql === '') return show('Set a JQL search in settings.');
  try {
    const res = await dash.fetch(
      `https://${site}.atlassian.net/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&fields=${FIELDS}&maxResults=50`,
      {
        headers: {
          authorization: 'Basic {{basic:JIRA_EMAIL:JIRA_TOKEN}}',
          accept: 'application/json',
        },
      },
    );
    if (!res.ok) return show(problem(res.status));
    const data = /** @type {any} */ (await res.json());
    const issues = Array.isArray(data?.issues) ? data.issues : [];
    render(
      site,
      issues.filter((i) => i && typeof i.key === 'string'),
      data?.isLast === false,
    );
  } catch (err) {
    dash.log('Jira call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your Atlassian email and API token in settings.');
    if (err.code === 'PROXY_SECRET_HOST_MISMATCH')
      return show('Allow your Jira site for both secrets on the Secrets page.');
    show(`Could not reach Jira (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.refresh(300, load);
dash.onProps(load);
