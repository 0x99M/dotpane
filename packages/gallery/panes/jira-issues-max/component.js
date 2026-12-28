// Every 5 minutes one call to the Jira Cloud search API with the JQL in settings, shown by status
// category (To do, In progress, Done). Each issue's menu asks Jira for the transitions it allows
// when opened, and picking one sends it. Jira takes Basic sign-in: the email and API token are two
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
const KEY = /^[A-Z][A-Z0-9_]*-\d+$/u;
const HEADERS = {
  authorization: 'Basic {{basic:JIRA_EMAIL:JIRA_TOKEN}}',
  accept: 'application/json',
};
const NAMES = { new: 'To do', indeterminate: 'In progress', done: 'Done' };
const TONE = { new: 'info', indeterminate: 'warn', done: 'ok' };

const view = document.getElementById('view');
const msg = document.getElementById('msg');
const tabs = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-tab]')]);
const dayFormat = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
/** @type {any[]} */
let issues = [];
let tab = 'new';
let site = '';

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

const category = (i) => {
  const key = String(i.fields?.status?.statusCategory?.key ?? 'new');
  return key in NAMES ? key : 'new';
};
const due = (i) => (i.fields?.duedate ? Date.parse(String(i.fields.duedate).slice(0, 10)) : NaN);
const today = () => Date.parse(new Date().toISOString().slice(0, 10));

function problem(status) {
  if (status === 401) return 'Jira did not accept the email and API token. Check them in settings.';
  if (status === 403) return 'Jira answered 403: the account cannot do that on this site.';
  if (status === 400) return 'Jira could not run the JQL. Check it in settings.';
  if (status === 404) return 'No Jira site or issue at that address. Check the site in settings.';
  if (status === 429) return 'Jira is limiting calls. Trying again later.';
  return `Jira answered ${String(status)}.`;
}

function failure(err) {
  dash.log('Jira call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND')
    return 'Add your Atlassian email and API token in settings.';
  if (err.code === 'PROXY_SECRET_HOST_MISMATCH')
    return 'Allow your Jira site for both secrets on the Secrets page.';
  return `Could not reach Jira (${String(err.code ?? 'bad answer')}).`;
}

const api = (path) => `https://${site}.atlassian.net/rest/api/3/${path}`;

/** The issue's transitions, asked for when its menu is first opened. */
async function fillMenu(select, key) {
  if (select.dataset.loaded === 'true') return;
  select.dataset.loaded = 'true';
  try {
    const res = await dash.fetch(api(`issue/${key}/transitions`), { headers: HEADERS });
    if (!res.ok) return show(problem(res.status));
    const data = /** @type {any} */ (await res.json());
    const options = (Array.isArray(data?.transitions) ? data.transitions : [])
      .filter((t) => t && /^\d+$/u.test(String(t.id)))
      .map((t) => {
        const option = el('option', '', String(t.name ?? t.to?.name ?? ''));
        option.value = String(t.id);
        return option;
      });
    select.append(...options);
    if (options.length === 0) select.append(el('option', '', 'No moves allowed'));
  } catch (err) {
    select.dataset.loaded = 'false';
    show(failure(err));
  }
}

async function move(select, key) {
  if (!/^\d+$/u.test(select.value)) return;
  select.disabled = true;
  msg.hidden = true;
  try {
    const res = await dash.fetch(api(`issue/${key}/transitions`), {
      method: 'POST',
      headers: { ...HEADERS, 'content-type': 'application/json' },
      body: JSON.stringify({ transition: { id: select.value } }),
    });
    if (res.status !== 204 && !res.ok) {
      select.disabled = false;
      return show(problem(res.status));
    }
    await load();
  } catch (err) {
    select.disabled = false;
    show(failure(err));
  }
}

function row(i) {
  const f = i.fields ?? {};
  const key = String(i.key);
  const li = el('li');
  const dot = el('span', 'dot');
  dot.dataset.tone = TONE[category(i)];
  const name = priv(el('span', 'name'));
  name.append(el('span', 'key', key));
  const summary = String(f.summary ?? '');
  const a = el('a', '', summary);
  a.href = `https://${site}.atlassian.net/browse/${key}`;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  name.append(a);
  name.title = summary;
  const select = el('select');
  select.setAttribute('aria-label', `Move ${key}`);
  const first = el('option', '', String(f.status?.name ?? 'Move'));
  first.value = '';
  select.append(first);
  select.addEventListener('focus', () => void fillMenu(select, key));
  select.addEventListener('pointerdown', () => void fillMenu(select, key));
  // LR-91: arrow keys change a closed menu in some browsers; choosing shows Move, which moves.
  const go = el('button', 'go', 'Move');
  go.type = 'button';
  go.hidden = true;
  go.setAttribute('aria-label', `Move ${key} to the chosen status`);
  select.addEventListener('change', () => {
    go.hidden = select.value === '';
  });
  go.addEventListener('click', () => {
    go.hidden = true;
    void move(select, key);
  });
  li.append(dot, name, select, go);
  const date = due(i);
  const late = Number.isFinite(date) && date < today() && category(i) !== 'done';
  const sub = el(
    'span',
    late ? 'sub late' : 'sub',
    [
      String(f.priority?.name ?? 'No priority'),
      Number.isFinite(date) ? `due ${dayFormat.format(date)}` : '',
    ]
      .filter(Boolean)
      .join(' · '),
  );
  li.append(sub);
  return li;
}

function render() {
  const total = issues.length;
  for (const button of tabs) {
    const kind = String(button.dataset.tab);
    const n = issues.filter((i) => category(i) === kind).length;
    button.textContent = `${NAMES[kind]} ${String(n)}`;
    button.setAttribute('aria-selected', String(kind === tab));
  }
  document.getElementById('count').textContent = `${String(total)} issues`;
  const shown = issues.filter((i) => category(i) === tab);
  const group = el('section', 'group');
  const head = el('h3', '', NAMES[tab]);
  const meter = el('span', 'meter');
  const fill = el('span');
  fill.style.width = `${String(total === 0 ? 0 : Math.round((shown.length / total) * 100))}%`;
  meter.append(fill);
  head.append(meter, el('span', '', `${String(shown.length)} of ${String(total)}`));
  const ul = el('ul');
  if (shown.length === 0) ul.append(el('li', 'msg', 'Nothing here.'));
  else ul.append(...shown.map(row));
  group.append(head, ul);
  view.replaceChildren(group);
}

for (const button of tabs)
  button.addEventListener('click', () => {
    tab = String(button.dataset.tab);
    render();
  });

async function load() {
  msg.hidden = true;
  site = siteOf(dash.props.site);
  if (site === '') return show('Set your Jira site (your-team.atlassian.net) in settings.');
  const jql = String(dash.props.jql ?? '').trim();
  if (jql === '') return show('Set a JQL search in settings.');
  try {
    const res = await dash.fetch(
      api(`search/jql?jql=${encodeURIComponent(jql)}&fields=${FIELDS}&maxResults=100`),
      { headers: HEADERS },
    );
    if (!res.ok) return show(problem(res.status));
    const data = /** @type {any} */ (await res.json());
    issues = (Array.isArray(data?.issues) ? data.issues : []).filter(
      (i) => i && typeof i.key === 'string' && KEY.test(i.key),
    );
    render();
  } catch (err) {
    show(failure(err));
  }
}

dash.refresh(300, load);
dash.onProps(load);
