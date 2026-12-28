// The open issues and milestones of a Codeberg repository every 10 minutes (Forgejo API): label
// and milestone filters, milestone progress, and a comment box and a confirmed Close per issue.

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
const labelsBar = document.getElementById('labels');
const msList = document.getElementById('milestones');
const REPO = /^[\w.-]+\/[\w.-]+$/u;
const HEX = /^[0-9a-f]{6}$/iu;
const HEADERS = { authorization: 'token {{secrets.CODEBERG_TOKEN}}', accept: 'application/json' };
const fmt = new Intl.NumberFormat('en');
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });

let repo = '';
/** @type {any[]} */
let issues = [];
/** @type {any[]} */
let milestones = [];
let total = NaN;
let onlyLabel = '';
let onlyMilestone = 0;
let opened = 0;
let confirming = 0;
let draft = '';
let loaded = false;

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min`;
  return min < 1440 ? `${String(Math.round(min / 60))} h` : `${String(Math.round(min / 1440))} d`;
}

function problem(status) {
  if (status === 401) return 'Codeberg answered 401 — check the access token';
  if (status === 403) return 'Codeberg answered 403 — the token needs the write:issue scope';
  if (status === 404) return 'Codeberg answered 404 — check the repository name';
  if (status === 422) return 'Codeberg answered 422 — it did not accept that change';
  if (status === 429) return 'Codeberg answered 429 — too many calls, trying again later';
  return `Codeberg answered ${String(status)}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a Codeberg access token in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'Codeberg took too long to answer';
    default:
      return err?.code
        ? `Could not reach Codeberg (${String(err.code)})`
        : 'Could not read Codeberg’s answer';
  }
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (['title', 'ms-name'].includes(cls)) node.dataset.dashPrivate = '';
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(text, cls, onClick) {
  const b = /** @type {HTMLButtonElement} */ (el('button', cls, text));
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

function paint(node, color) {
  const hex = String(color ?? '').replace(/^#/u, '');
  if (!HEX.test(hex)) return;
  const [r, g, b] = [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  node.style.background = `#${hex}`;
  node.style.color = 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#1a1c1f' : '#fff';
}

const labelsOf = (i) => (Array.isArray(i.labels) ? i.labels.filter((l) => l && l.name) : []);

async function send(issue, path, method, payload, done) {
  for (const b of list.querySelectorAll('button, textarea'))
    /** @type {HTMLButtonElement} */ (b).disabled = true;
  try {
    const res = await dash.fetch(
      `https://codeberg.org/api/v1/repos/${repo}/issues/${String(Number(issue.number))}${path}`,
      {
        method,
        headers: { ...HEADERS, 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      },
    );
    if (res.ok) {
      note.textContent = `${done} #${String(issue.number)}`;
      if (path === '') issues = issues.filter((i) => i.number !== issue.number);
      else issue.comments = (Number(issue.comments) || 0) + 1;
      opened = 0;
      confirming = 0;
      draft = '';
    } else note.textContent = problem(res.status);
  } catch (err) {
    note.textContent = failure(err);
  }
  render();
}

function details(issue) {
  const box = el('div', 'details');
  if (confirming === issue.number) {
    box.append(
      el('span', 'ask', `Close #${String(issue.number)}?`),
      button('Close issue', 'act danger', () =>
        send(issue, '', 'PATCH', { state: 'closed' }, 'Closed'),
      ),
      button('Cancel', 'act', () => {
        confirming = 0;
        render();
      }),
    );
    return box;
  }
  const text = /** @type {HTMLTextAreaElement} */ (el('textarea', 'comment'));
  text.rows = 2;
  text.maxLength = 4000;
  text.placeholder = 'Write a comment';
  text.setAttribute('aria-label', `Comment on #${String(issue.number)}`);
  text.value = draft;
  text.addEventListener('input', () => {
    draft = text.value;
  });
  box.append(
    text,
    button('Comment', 'act go', () => {
      if (draft.trim())
        void send(issue, '/comments', 'POST', { body: draft.trim() }, 'Commented on');
    }),
    button('Close…', 'act', () => {
      confirming = issue.number;
      render();
    }),
  );
  return box;
}

function row(issue) {
  const li = el('li', 'issue');
  const toggle = button(opened === issue.number ? '▾' : '▸', 'toggle', () => {
    opened = opened === issue.number ? 0 : issue.number;
    confirming = 0;
    draft = '';
    render();
  });
  toggle.setAttribute('aria-expanded', String(opened === issue.number));
  toggle.setAttribute('aria-label', `Comment on or close #${String(issue.number)}`);
  const title = el('span', 'title');
  const text = String(issue.title ?? '');
  const url = String(issue.html_url ?? '');
  if (url.startsWith('https://codeberg.org/')) {
    const a = el('a', '', text);
    a.setAttribute('href', url);
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener noreferrer');
    title.append(a);
  } else title.textContent = text;
  title.title = text;
  const meta = el('span', 'meta');
  for (const l of labelsOf(issue).slice(0, 4)) {
    const chip = el('span', 'label', String(l.name));
    paint(chip, l.color);
    meta.append(chip);
  }
  const comments = Number(issue.comments) || 0;
  meta.append(
    el(
      'span',
      'by',
      [
        `#${String(issue.number)}`,
        String(issue.user?.login ?? 'someone'),
        comments ? `${String(comments)} comment${comments === 1 ? '' : 's'}` : '',
      ]
        .filter(Boolean)
        .join(' · '),
    ),
  );
  li.append(toggle, title, el('span', 'age', ago(Date.parse(issue.created_at))), meta);
  if (opened === issue.number) li.append(details(issue));
  return li;
}

function renderLabels() {
  /** @type {Map<string, { n: number, color: string }>} */
  const seen = new Map();
  for (const i of issues)
    for (const l of labelsOf(i)) {
      const s = seen.get(l.name) ?? { n: 0, color: String(l.color ?? '') };
      s.n += 1;
      seen.set(l.name, s);
    }
  const top = [...seen.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 8);
  if (onlyLabel && !seen.has(onlyLabel)) onlyLabel = '';
  const chip = (name, n, color) => {
    const b = button(name ? `${name} · ${String(n)}` : 'All labels', 'chip', () => {
      onlyLabel = onlyLabel === name ? '' : name;
      renderLabels();
      render();
    });
    b.setAttribute('aria-pressed', String(onlyLabel === name));
    if (color && onlyLabel !== name) {
      const dot = el('span', 'dot');
      paint(dot, color);
      b.prepend(dot);
    }
    return b;
  };
  labelsBar.replaceChildren(
    ...(top.length ? [chip('', 0, ''), ...top.map(([name, s]) => chip(name, s.n, s.color))] : []),
  );
}

function renderMilestones() {
  if (milestones.length === 0) {
    msList.replaceChildren(el('li', 'none', 'No open milestones.'));
    return;
  }
  msList.replaceChildren(
    ...milestones.map((m) => {
      const open = Number(m.open_issues) || 0;
      const closed = Number(m.closed_issues) || 0;
      const pct = open + closed > 0 ? Math.round((closed / (open + closed)) * 100) : 0;
      const li = el('li');
      const b = button('', 'ms', () => {
        onlyMilestone = onlyMilestone === m.id ? 0 : m.id;
        renderMilestones();
        render();
      });
      b.setAttribute('aria-pressed', String(onlyMilestone === m.id));
      const bar = el('span', 'bar');
      const fill = el('span');
      fill.style.width = `${String(pct)}%`;
      bar.append(fill);
      const due = Date.parse(m.due_on);
      const late = Number.isFinite(due) && due < Date.now();
      b.append(
        el('span', 'ms-name', String(m.title ?? 'Milestone')),
        el('span', 'ms-pct', `${String(pct)}%`),
        bar,
        el(
          'span',
          late ? 'ms-due late' : 'ms-due',
          [
            `${String(open)} open · ${String(closed)} closed`,
            Number.isFinite(due) ? `${late ? 'was due' : 'due'} ${day.format(due)}` : '',
          ]
            .filter(Boolean)
            .join(' · '),
        ),
      );
      li.append(b);
      return li;
    }),
  );
}

function render() {
  const shown = issues.filter(
    (i) =>
      (!onlyLabel || labelsOf(i).some((l) => l.name === onlyLabel)) &&
      (!onlyMilestone || i.milestone?.id === onlyMilestone),
  );
  if (loaded && shown.length === 0)
    list.replaceChildren(
      el('li', 'empty', issues.length ? 'No loaded issue matches this filter.' : 'No open issues.'),
    );
  else list.replaceChildren(...shown.map(row));
  if (loaded)
    document.getElementById('repo').textContent =
      `${repo} · ${fmt.format(Number.isFinite(total) && total > 0 ? total : issues.length)} open${shown.length < issues.length ? ` · ${String(shown.length)} shown` : ''}`;
}

async function load() {
  repo = String(dash.props.repo ?? '').trim();
  document.getElementById('repo').textContent = repo;
  if (!REPO.test(repo)) {
    note.textContent = 'Set the repository as owner/repository in the pane settings';
    return;
  }
  try {
    const base = `https://codeberg.org/api/v1/repos/${repo}`;
    const [res, msRes] = await Promise.all([
      dash.fetch(`${base}/issues?state=open&type=issues&limit=50`, { headers: HEADERS }),
      dash.fetch(`${base}/milestones?state=open&limit=20`, { headers: HEADERS }),
    ]);
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {any} */
    const body = await res.json();
    issues = (Array.isArray(body) ? body : []).filter(
      (i) => i && typeof i.number === 'number' && !i.pull_request,
    );
    total = Number(res.headers['x-total-count']);
    /** @type {any} */
    const msBody = msRes.ok ? await msRes.json() : [];
    milestones = (Array.isArray(msBody) ? msBody : [])
      .filter((m) => m && typeof m.id === 'number')
      .sort((a, b) => (Date.parse(a.due_on) || Infinity) - (Date.parse(b.due_on) || Infinity));
    if (onlyMilestone && !milestones.some((m) => m.id === onlyMilestone)) onlyMilestone = 0;
    loaded = true;
    renderLabels();
    renderMilestones();
    render();
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(600, load);
dash.onProps(load);
