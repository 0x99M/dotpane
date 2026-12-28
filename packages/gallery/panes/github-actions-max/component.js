// Reads the 50 newest GitHub Actions runs of a repository every 5 minutes. Per workflow it shows
// the success rate, median duration and a bar per run; failed runs can be re-run (POST).
const flows = document.getElementById('flows');
const failedList = document.getElementById('failed');
const note = document.getElementById('note');
const SVG = 'http://www.w3.org/2000/svg';
const REPO = /^[\w.-]+\/[\w.-]+$/u;
const FAILED = new Set(['failure', 'timed_out', 'startup_failure']);
const HEADERS = {
  accept: 'application/vnd.github+json',
  authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
};
/** Runs this pane asked to re-run, so their button stays done until GitHub reports them. */
const rerun = new Set();

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function duration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '–';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

function problem(status) {
  if (status === 401) return 'GitHub answered 401 — check the token';
  if (status === 403 || status === 429)
    return `GitHub answered ${status} — the token has no access or hit its rate limit`;
  if (status === 404) return 'GitHub answered 404 — check the repository name and token access';
  return `GitHub answered ${status}`;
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
      return err?.code ? `Could not reach GitHub (${err.code})` : 'Could not read GitHub’s answer';
  }
}

function kind(run) {
  if (run.status !== 'completed') return run.status === 'in_progress' ? 'running' : 'other';
  if (run.conclusion === 'success') return 'success';
  return FAILED.has(run.conclusion) ? 'failure' : 'other';
}

function took(run) {
  if (run.status !== 'completed' && run.status !== 'in_progress') return 0;
  const start = Date.parse(run.run_started_at);
  const end = run.status === 'completed' ? Date.parse(run.updated_at) : Date.now();
  return end - start;
}

function median(values) {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function runBars(runs, name, slots) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 100 28');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'img');
  const times = runs.map((r) => Math.max(took(r), 0) || 0);
  const high = Math.max(...times, 1);
  const width = 100 / Math.max(slots, 12);
  runs.forEach((run, i) => {
    const h = Math.max((times[i] / high) * 26, 2);
    const rect = document.createElementNS(SVG, 'rect');
    rect.setAttribute('x', (i * width + 0.4).toFixed(2));
    rect.setAttribute('y', (28 - h).toFixed(2));
    rect.setAttribute('width', Math.max(width - 0.8, 0.4).toFixed(2));
    rect.setAttribute('height', h.toFixed(2));
    rect.setAttribute('class', kind(run));
    svg.append(rect);
  });
  const failed = runs.filter((r) => kind(r) === 'failure').length;
  svg.setAttribute(
    'aria-label',
    `${name}: ${runs.length} runs, ${failed} failed, longest ${duration(high)}`,
  );
  return svg;
}

function renderFlows(runs) {
  /** @type {Map<string, object[]>} */
  const byFlow = new Map();
  for (const run of runs) {
    const key = String(run.name ?? 'Workflow');
    byFlow.set(key, [...(byFlow.get(key) ?? []), run]);
  }
  const slots = Math.max(...[...byFlow.values()].map((l) => l.length), 1);
  flows.replaceChildren(
    ...[...byFlow].map(([name, list]) => {
      const oldestFirst = [...list].reverse();
      const finished = list.filter((r) => ['success', 'failure'].includes(kind(r)));
      const passed = finished.filter((r) => kind(r) === 'success').length;
      const rate = finished.length ? Math.round((passed / finished.length) * 100) : NaN;
      const li = document.createElement('li');
      const wf = document.createElement('span');
      wf.className = 'wf';
      wf.textContent = name;
      wf.title = name;
      const rateEl = document.createElement('span');
      rateEl.className = `rate${rate < 80 ? ' low' : ''}`;
      rateEl.textContent = Number.isFinite(rate) ? `${rate}%` : '–';
      const med = document.createElement('span');
      med.className = 'median';
      med.textContent = duration(
        median(list.filter((r) => r.status === 'completed').map((r) => took(r))),
      );
      li.append(wf, rateEl, med, runBars(oldestFirst, name, slots));
      return li;
    }),
  );
}

function rerunButton(repo, run) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = rerun.has(run.id) ? 'Started' : 'Re-run';
  button.disabled = rerun.has(run.id);
  button.setAttribute('aria-label', `Re-run ${run.name ?? 'workflow'} #${run.run_number}`);
  button.addEventListener('click', async () => {
    const id = Number(run.id);
    if (!Number.isInteger(id)) return;
    // LR-91: a re-run starts real jobs, so it asks for a second click.
    if (button.dataset.armed !== 'true') {
      button.dataset.armed = 'true';
      button.textContent = 'Click again to re-run';
      return;
    }
    button.disabled = true;
    button.textContent = 'Starting…';
    try {
      const res = await dash.fetch(
        `https://api.github.com/repos/${repo}/actions/runs/${id}/rerun`,
        { method: 'POST', headers: HEADERS },
      );
      if (res.ok) {
        rerun.add(id);
        button.textContent = 'Started';
        note.textContent = `Re-run of ${run.name ?? 'workflow'} #${run.run_number} started`;
        return;
      }
      note.textContent = problem(res.status);
    } catch (err) {
      note.textContent = failure(err);
    }
    button.disabled = false;
    button.textContent = 'Re-run';
  });
  return button;
}

function renderFailed(repo, runs) {
  const failed = runs.filter((r) => kind(r) === 'failure').slice(0, 8);
  document.getElementById('failed-title').textContent = `Failed runs · ${failed.length}`;
  if (failed.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No failed runs in the last 50.';
    failedList.replaceChildren(li);
    return;
  }
  failedList.replaceChildren(
    ...failed.map((run) => {
      const li = document.createElement('li');
      const title = document.createElement('span');
      title.className = 'title';
      title.textContent = `${run.name ?? 'Workflow'} · ${run.display_title ?? ''}`;
      title.title = title.textContent;
      const detail = document.createElement('span');
      detail.className = 'detail';
      detail.textContent = [
        run.head_branch ?? '',
        `#${run.run_number}`,
        ago(Date.parse(run.run_started_at)),
      ]
        .filter(Boolean)
        .join(' · ');
      li.append(title, rerunButton(repo, run), detail);
      return li;
    }),
  );
}

async function load() {
  const repo = String(dash.props.repo ?? '').trim();
  document.getElementById('repo').textContent = repo || 'Actions health';
  if (!REPO.test(repo)) {
    note.textContent = 'Set the repository as owner/repo in the pane settings';
    return;
  }
  try {
    const res = await dash.fetch(`https://api.github.com/repos/${repo}/actions/runs?per_page=50`, {
      headers: HEADERS,
    });
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {{ workflow_runs: { id: number, name: string, display_title: string, head_branch: string | null, status: string, conclusion: string | null, run_number: number, run_started_at: string, updated_at: string }[] }} */
    const data = await res.json();
    const runs = data.workflow_runs ?? [];
    for (const id of rerun)
      if (runs.some((r) => r.id === id && r.status !== 'completed')) rerun.delete(id);
    const finished = runs.filter((r) => ['success', 'failure'].includes(kind(r)));
    const passed = finished.filter((r) => kind(r) === 'success').length;
    const running = runs.filter((r) => kind(r) === 'running').length;
    document.getElementById('summary').textContent = [
      `${runs.length} runs`,
      finished.length ? `${Math.round((passed / finished.length) * 100)}% passed` : '',
      running ? `${running} running` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    note.textContent = runs.length === 0 ? 'No workflow runs yet.' : '';
    renderFlows(runs);
    renderFailed(repo, runs);
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(300, load);
dash.onProps(load);
