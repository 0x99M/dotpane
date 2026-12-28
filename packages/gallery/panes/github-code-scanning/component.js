// The open code scanning alerts of a GitHub repository every 30 minutes, counted by security
// severity (or error/warning/note for other findings), the worst first with rule, file and line.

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
const levelsEl = document.getElementById('levels');
const REPO = /^[\w.-]+\/[\w.-]+$/u;
const LEVELS = ['critical', 'high', 'medium', 'low', 'error', 'warning', 'note'];
const NAMES = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  error: 'Error',
  warning: 'Warning',
  note: 'Note',
};

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min`;
  return min < 1440 ? `${String(Math.round(min / 60))} h` : `${String(Math.round(min / 1440))} d`;
}

function problem(status) {
  if (status === 401) return 'GitHub answered 401 — check the token';
  if (status === 403)
    return 'GitHub answered 403 — the token needs Code scanning alerts access, or scanning is off';
  if (status === 404) return 'GitHub answered 404 — check the repository and token access';
  if (status === 429) return 'GitHub answered 429 — too many calls, trying again later';
  return `GitHub answered ${String(status)}`;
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

function level(a) {
  const sec = String(a.rule?.security_severity_level ?? '');
  if (LEVELS.includes(sec)) return sec;
  const sev = String(a.rule?.severity ?? 'note');
  return LEVELS.includes(sev) ? sev : 'note';
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function row(a) {
  const lvl = level(a);
  const li = el('li');
  const name = String(a.rule?.description || a.rule?.name || a.rule?.id || 'Alert');
  const title = el('span', 'title');
  const url = String(a.html_url ?? '');
  if (url.startsWith('https://github.com/')) {
    const link = el('a', '', name);
    link.setAttribute('href', url);
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
    title.append(link);
  } else title.textContent = name;
  title.title = name;
  const loc = a.most_recent_instance?.location;
  const where = loc?.path
    ? `${String(loc.path)}${loc.start_line ? `:${String(loc.start_line)}` : ''}`
    : '';
  const meta = el(
    'span',
    'meta',
    [`#${String(a.number)}`, String(a.tool?.name ?? ''), where].filter(Boolean).join(' · '),
  );
  meta.title = meta.textContent;
  meta.dataset.dashPrivate = '';
  li.append(
    el('span', `sev ${lvl}`, NAMES[lvl]),
    title,
    el('span', 'age', ago(Date.parse(a.created_at))),
    meta,
  );
  return li;
}

async function load() {
  const repo = String(dash.props.repo ?? '').trim();
  document.getElementById('repo').textContent = repo;
  if (!REPO.test(repo)) {
    levelsEl.replaceChildren();
    list.replaceChildren();
    note.textContent = 'Set the repository as owner/repo in the pane settings';
    return;
  }
  try {
    const res = await dash.fetch(
      `https://api.github.com/repos/${repo}/code-scanning/alerts?state=open&per_page=100`,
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
    /** @type {any} */
    const body = await res.json();
    const alerts = (Array.isArray(body) ? body : [])
      .filter((a) => a && typeof a.number === 'number')
      .sort(
        (p, q) =>
          LEVELS.indexOf(level(p)) - LEVELS.indexOf(level(q)) ||
          Date.parse(p.created_at) - Date.parse(q.created_at),
      );
    const counts = Object.fromEntries(
      LEVELS.map((l) => [l, alerts.filter((a) => level(a) === l).length]),
    );
    levelsEl.replaceChildren(
      ...LEVELS.filter((l, i) => i < 4 || counts[l] > 0).map((l) => {
        const li = el('li', `tile ${l}${counts[l] ? '' : ' zero'}`);
        li.append(el('span', 'n', String(counts[l])), el('span', 'l', NAMES[l]));
        return li;
      }),
    );
    list.replaceChildren(...alerts.map(row));
    note.textContent = alerts.length
      ? `${String(alerts.length)}${alerts.length === 100 ? '+' : ''} open alerts`
      : 'No open code scanning alerts. Nice.';
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(1800, load);
dash.onProps(load);
