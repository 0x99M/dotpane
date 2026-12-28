// Counts the open Dependabot alerts of a GitHub repository by severity every 15 minutes and lists
// them, most severe first, with the vulnerable package and the first version that fixes it.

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
const REPO = /^[\w.-]+\/[\w.-]+$/u;
const LEVELS = ['critical', 'high', 'medium', 'low'];

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min`;
  return min < 1440 ? `${String(Math.round(min / 60))} h` : `${String(Math.round(min / 1440))} d`;
}

function problem(status) {
  if (status === 401) return 'GitHub answered 401 — check the token';
  if (status === 403)
    return 'GitHub answered 403 — the token needs Dependabot alerts access, or alerts are off';
  if (status === 404) return 'GitHub answered 404 — check the repository name and token access';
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

function severity(a) {
  const s = String(a.security_advisory?.severity ?? a.security_vulnerability?.severity ?? 'low');
  return LEVELS.includes(s) ? s : 'low';
}

function row(a) {
  const level = severity(a);
  const li = document.createElement('li');
  li.className = 'alert';
  const sev = document.createElement('span');
  sev.className = `sev ${level}`;
  sev.textContent = level;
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
  const fix = document.createElement('span');
  const patched = a.security_vulnerability?.first_patched_version?.identifier;
  fix.className = patched ? 'fix' : 'fix none';
  fix.textContent = patched ? `fix: ${String(patched)}` : 'no fix yet';
  const summary = document.createElement('span');
  summary.className = 'summary';
  summary.textContent = [
    String(a.security_advisory?.summary ?? ''),
    String(a.security_vulnerability?.vulnerable_version_range ?? ''),
    ago(Date.parse(a.created_at)),
  ]
    .filter(Boolean)
    .join(' · ');
  summary.title = summary.textContent;
  li.append(sev, pkg, fix, summary);
  return li;
}

async function load() {
  const repo = String(dash.props.repo ?? '').trim();
  document.getElementById('repo').textContent = repo || 'Dependabot alerts';
  if (!REPO.test(repo) || repo === 'owner/repo') {
    note.textContent = 'Set the repository as owner/repo in the pane settings';
    return;
  }
  try {
    const res = await dash.fetch(
      `https://api.github.com/repos/${repo}/dependabot/alerts?state=open&per_page=100`,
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
    const alerts = (Array.isArray(body) ? body : []).filter((a) => a && a.number);
    for (const level of LEVELS)
      document.getElementById(`n-${level}`).textContent = String(
        alerts.filter((a) => severity(a) === level).length,
      );
    document.getElementById('total').textContent =
      `${String(alerts.length)}${alerts.length === 100 ? '+' : ''} open`;
    alerts.sort(
      (a, b) =>
        LEVELS.indexOf(severity(a)) - LEVELS.indexOf(severity(b)) ||
        Date.parse(a.created_at) - Date.parse(b.created_at),
    );
    note.textContent = alerts.length === 0 ? 'No open alerts. Nice.' : '';
    list.replaceChildren(...alerts.map(row));
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(900, load);
dash.onProps(load);
