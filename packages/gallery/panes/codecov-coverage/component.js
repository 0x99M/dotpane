// Shows the Codecov coverage of a repository (or of a branch's latest commit) every 15 minutes:
// the percentage and how many lines are covered, partly covered and missed.
const note = document.getElementById('note');
const REPO = /^[\w.-]+\/[\w.-]+$/u;
const SERVICES = ['github', 'gitlab', 'bitbucket'];
const fmt = new Intl.NumberFormat('en-US');

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 1) return 'just now';
  if (min < 60) return `${String(min)} min ago`;
  return min < 1440
    ? `${String(Math.round(min / 60))} h ago`
    : `${String(Math.round(min / 1440))} d ago`;
}

function problem(status) {
  if (status === 401) return 'Codecov answered 401 — check the token';
  if (status === 403) return 'Codecov answered 403 — the token has no access to this repository';
  if (status === 404) return 'Codecov answered 404 — check the repository, branch and code host';
  if (status === 429) return 'Codecov answered 429 — too many calls, trying again later';
  return `Codecov answered ${String(status)}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a Codecov token in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'Codecov took too long to answer';
    default:
      return err?.code
        ? `Could not reach Codecov (${String(err.code)})`
        : 'Could not read Codecov’s answer';
  }
}

function show(totals, branch, updated) {
  const hits = Number(totals?.hits) || 0;
  const partials = Number(totals?.partials) || 0;
  const misses = Number(totals?.misses) || 0;
  const lines = Number(totals?.lines) || hits + partials + misses;
  const pct = Number(totals?.coverage);
  document.getElementById('pct').textContent = Number.isFinite(pct) ? pct.toFixed(2) : '–';
  document.getElementById('hits').textContent = fmt.format(hits);
  document.getElementById('partials').textContent = fmt.format(partials);
  document.getElementById('misses').textContent = fmt.format(misses);
  const meter = document.getElementById('meter');
  const parts = [hits, partials, misses];
  [...meter.children].forEach((el, i) => {
    /** @type {HTMLElement} */ (el).style.width = lines
      ? `${String((parts[i] / lines) * 100)}%`
      : '0';
  });
  meter.setAttribute(
    'aria-label',
    `${Number.isFinite(pct) ? pct.toFixed(2) : 'unknown'}% covered: ${fmt.format(hits)} lines covered, ${fmt.format(partials)} partly, ${fmt.format(misses)} missed`,
  );
  document.getElementById('branch').textContent = branch;
  note.textContent = [
    totals?.files ? `${fmt.format(Number(totals.files))} files` : '',
    updated ? `updated ${ago(updated)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

async function load() {
  const service = SERVICES.includes(String(dash.props.service))
    ? String(dash.props.service)
    : 'github';
  const repo = String(dash.props.repo ?? '').trim();
  const branch = String(dash.props.branch ?? '').trim();
  document.getElementById('repo').textContent = repo || 'Code coverage';
  if (!REPO.test(repo)) {
    note.textContent = 'Set the repository as owner/repo in the pane settings';
    return;
  }
  const [owner, name] = repo.split('/');
  const base = `https://api.codecov.io/api/v2/${service}/${owner}/repos/${name}`;
  try {
    const res = await dash.fetch(
      branch ? `${base}/branches/${encodeURIComponent(branch)}/` : `${base}/`,
      {
        headers: { authorization: 'Bearer {{secrets.CODECOV_TOKEN}}', accept: 'application/json' },
      },
    );
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {any} */
    const body = await res.json();
    if (branch) show(body?.head_commit?.totals, branch, Date.parse(body?.updatestamp));
    else show(body?.totals, String(body?.branch ?? ''), Date.parse(body?.updatestamp));
    if (!(branch ? body?.head_commit?.totals : body?.totals))
      note.textContent = 'No coverage uploaded yet.';
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(900, load);
dash.onProps(load);
