// Open Dependabot alerts across up to five GitHub repositories every 30 minutes, filtered by
// severity, ecosystem and repository; an alert can be dismissed with GitHub's reasons (PATCH).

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
const summary = document.getElementById('summary');
const reposBar = document.getElementById('repos');
const ecoSelect = /** @type {HTMLSelectElement} */ (document.getElementById('eco'));
const levelButtons = [...document.querySelectorAll('.levels button')].map(
  (b) => /** @type {HTMLButtonElement} */ (b),
);
const REPO = /^[\w.-]+\/[\w.-]+$/u;
const LEVELS = ['critical', 'high', 'medium', 'low'];
const HEADERS = {
  accept: 'application/vnd.github+json',
  authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
};
const REASONS = [
  ['fix_started', 'A fix has started'],
  ['inaccurate', 'Inaccurate'],
  ['no_bandwidth', 'No bandwidth to fix'],
  ['not_used', 'Code is not used'],
  ['tolerable_risk', 'Risk is tolerable'],
];

/** @type {{ repo: string, a: any }[]} */
let alerts = [];
let level = 'all';
let onlyRepo = '';
let dismissing = '';
let loaded = false;

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min`;
  return min < 1440 ? `${String(Math.round(min / 60))} h` : `${String(Math.round(min / 1440))} d`;
}

function problem(status, repo) {
  const where = repo ? ` for ${repo}` : '';
  if (status === 401) return 'GitHub answered 401 — check the token';
  if (status === 403)
    return `GitHub answered 403${where} — the token needs Dependabot alerts access, or alerts are off`;
  if (status === 404) return `GitHub answered 404${where} — check the name and token access`;
  if (status === 422) return 'GitHub answered 422 — that alert can no longer be dismissed';
  return `GitHub answered ${String(status)}${where}`;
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
      return err?.code
        ? `Could not reach GitHub (${String(err.code)})`
        : 'Could not read GitHub’s answer';
  }
}

function severity(a) {
  const s = String(a.security_advisory?.severity ?? a.security_vulnerability?.severity ?? 'low');
  return LEVELS.includes(s) ? s : 'low';
}

const keyOf = (x) => `${x.repo}#${String(x.a.number)}`;

function button(text, go, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = go ? 'act go' : 'act';
  b.textContent = text;
  b.addEventListener('click', onClick);
  return b;
}

function dismissForm(x) {
  const form = document.createElement('div');
  form.className = 'dismiss';
  const reason = document.createElement('select');
  reason.setAttribute('aria-label', 'Reason');
  for (const [value, label] of REASONS) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    reason.append(option);
  }
  const comment = document.createElement('input');
  comment.type = 'text';
  comment.maxLength = 280;
  comment.placeholder = 'Comment (optional)';
  comment.setAttribute('aria-label', 'Comment');
  form.append(
    reason,
    comment,
    button('Dismiss alert', true, () => dismiss(x, reason.value, comment.value.trim())),
    button('Cancel', false, () => {
      dismissing = '';
      render();
    }),
  );
  return form;
}

async function dismiss(x, reason, comment) {
  for (const b of list.querySelectorAll('button')) b.disabled = true;
  try {
    const res = await dash.fetch(
      `https://api.github.com/repos/${x.repo}/dependabot/alerts/${String(Number(x.a.number))}`,
      {
        method: 'PATCH',
        headers: { ...HEADERS, 'content-type': 'application/json' },
        body: JSON.stringify(
          comment
            ? { state: 'dismissed', dismissed_reason: reason, dismissed_comment: comment }
            : { state: 'dismissed', dismissed_reason: reason },
        ),
      },
    );
    if (res.ok) {
      alerts = alerts.filter((y) => keyOf(y) !== keyOf(x));
      note.textContent = `Dismissed ${String(x.a.dependency?.package?.name ?? 'alert')} in ${x.repo}`;
      dismissing = '';
    } else note.textContent = problem(res.status, '');
  } catch (err) {
    note.textContent = failure(err);
  }
  render();
}

function row(x) {
  const a = x.a;
  const lvl = severity(a);
  const li = document.createElement('li');
  li.className = 'alert';
  const sev = document.createElement('span');
  sev.className = `sev ${lvl}`;
  sev.textContent = lvl;
  const pkg = document.createElement('span');
  pkg.className = 'pkg';
  const name = `${String(a.dependency?.package?.name ?? 'package')} (${String(a.dependency?.package?.ecosystem ?? '')})`;
  const url = String(a.html_url ?? '');
  if (url.startsWith('https://github.com/')) {
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = name;
    pkg.append(link);
  } else pkg.textContent = name;
  pkg.title = name;
  const patched = a.security_vulnerability?.first_patched_version?.identifier;
  const fix = document.createElement('span');
  fix.className = patched ? 'fix' : 'fix none';
  fix.textContent = patched ? `fix: ${String(patched)}` : 'no fix yet';
  const open = button('Dismiss', false, () => {
    dismissing = keyOf(x);
    render();
  });
  open.setAttribute('aria-label', `Dismiss the ${lvl} alert for ${name} in ${x.repo}`);
  const detail = document.createElement('span');
  detail.className = 'detail';
  detail.textContent = [
    `${x.repo}#${String(a.number)}`,
    String(a.security_advisory?.summary ?? ''),
    String(a.security_vulnerability?.vulnerable_version_range ?? ''),
    String(a.dependency?.manifest_path ?? ''),
    ago(Date.parse(a.created_at)),
  ]
    .filter(Boolean)
    .join(' · ');
  detail.title = detail.textContent;
  detail.dataset.dashPrivate = '';
  li.append(sev, pkg, fix, open, detail);
  if (dismissing === keyOf(x)) li.append(dismissForm(x));
  return li;
}

function render() {
  const scoped = alerts.filter((x) => !onlyRepo || x.repo === onlyRepo);
  const eco = ecoSelect.value;
  const byEco = scoped.filter((x) => !eco || x.a.dependency?.package?.ecosystem === eco);
  for (const b of levelButtons) {
    const l = b.dataset.level ?? 'all';
    const n = l === 'all' ? byEco.length : byEco.filter((x) => severity(x.a) === l).length;
    b.textContent = `${l === 'all' ? 'All' : l[0].toUpperCase() + l.slice(1)}${loaded ? ` · ${String(n)}` : ''}`;
    b.setAttribute('aria-pressed', String(l === level));
  }
  const shown = byEco
    .filter((x) => level === 'all' || severity(x.a) === level)
    .sort(
      (p, q) =>
        LEVELS.indexOf(severity(p.a)) - LEVELS.indexOf(severity(q.a)) ||
        Date.parse(p.a.created_at) - Date.parse(q.a.created_at),
    );
  const fixable = shown.filter((x) => x.a.security_vulnerability?.first_patched_version).length;
  summary.textContent = loaded
    ? shown.length
      ? `${String(shown.length)} open · ${String(fixable)} with a fix available`
      : 'No open alerts here. Nice.'
    : '';
  list.replaceChildren(...shown.map(row));
}

function renderFilters(repos) {
  const ecos = [...new Set(alerts.map((x) => String(x.a.dependency?.package?.ecosystem ?? '')))]
    .filter(Boolean)
    .sort();
  const current = ecoSelect.value;
  const all = document.createElement('option');
  all.value = '';
  all.textContent = 'All';
  ecoSelect.replaceChildren(
    all,
    ...ecos.map((e) => {
      const o = document.createElement('option');
      o.value = e;
      o.textContent = e;
      return o;
    }),
  );
  ecoSelect.value = ecos.includes(current) ? current : '';
  if (repos.length < 2) {
    reposBar.replaceChildren();
    return;
  }
  const chip = (label, value) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (value) b.dataset.dashPrivate = '';
    b.setAttribute('aria-pressed', String(onlyRepo === value));
    b.addEventListener('click', () => {
      onlyRepo = value;
      renderFilters(repos);
      render();
    });
    return b;
  };
  reposBar.replaceChildren(
    chip('All repositories', ''),
    ...repos.map((r) =>
      chip(`${r.split('/')[1]} · ${String(alerts.filter((x) => x.repo === r).length)}`, r),
    ),
  );
}

async function load() {
  const repos = (Array.isArray(dash.props.repos) ? dash.props.repos : [])
    .map((r) => String(r).trim())
    .filter((r) => REPO.test(r) && r !== 'owner/repo')
    .slice(0, 5);
  if (repos.length === 0) {
    note.textContent = 'Add repositories as owner/repo in the pane settings';
    return;
  }
  try {
    const answers = await Promise.all(
      repos.map(async (repo) => {
        const res = await dash.fetch(
          `https://api.github.com/repos/${repo}/dependabot/alerts?state=open&per_page=100`,
          { headers: HEADERS },
        );
        if (!res.ok) return { repo, error: problem(res.status, repo), list: [] };
        /** @type {any} */
        const body = await res.json();
        return {
          repo,
          error: '',
          list: Array.isArray(body) ? body.filter((a) => a && a.number) : [],
        };
      }),
    );
    alerts = answers.flatMap((r) => r.list.map((a) => ({ repo: r.repo, a })));
    if (onlyRepo && !repos.includes(onlyRepo)) onlyRepo = '';
    loaded = true;
    const errors = answers.filter((r) => r.error).map((r) => r.error);
    note.textContent =
      errors[0] ??
      `Updated ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date())}`;
    renderFilters(repos);
    render();
  } catch (err) {
    note.textContent = failure(err);
  }
}

for (const b of levelButtons)
  b.addEventListener('click', () => {
    level = b.dataset.level ?? 'all';
    render();
  });
ecoSelect.addEventListener('change', render);

render();
dash.refresh(1800, load);
dash.onProps(load);
