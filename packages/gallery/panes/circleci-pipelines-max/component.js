// CircleCI for one project: Insights per workflow (success rate, runs, median and p95 duration)
// every 30 minutes, a chart of the picked workflow's recent runs, and the latest pipelines every
// 5 minutes with a confirmed "Rerun from failed" for failed workflows.
const flowsList = document.getElementById('flows');
const bars = document.getElementById('bars');
const legend = document.getElementById('legend');
const pipesList = document.getElementById('pipelines');
const note = document.getElementById('note');
const SLUG = /^(gh|github|bb|bitbucket|gl|gitlab|circleci)\/[\w.-]+\/[\w.-]+$/u;
const API = 'https://circleci.com/api/v2';
const HEADERS = { 'circle-token': '{{secrets.CIRCLECI_TOKEN}}', accept: 'application/json' };
const FINISHED = new Set(['success', 'failed', 'error', 'canceled', 'unauthorized', 'not_run']);
const BAD = new Set(['failed', 'error', 'failing', 'unauthorized']);
const WINDOWS = ['last-7-days', 'last-30-days', 'last-90-days'];
const WORDS = {
  success: 'passed',
  failed: 'failed',
  error: 'errored',
  failing: 'failing',
  running: 'running',
  on_hold: 'on hold',
  canceled: 'cancelled',
  not_run: 'not run',
  unauthorized: 'unauthorized',
};
const INSIGHTS_EVERY = 30 * 60 * 1000;

let scope = '';
/** Finished workflows per pipeline id. */
let known = {};
/** @type {any[]} */
let insights = [];
let insightsAt = 0;
let picked = '';
/** @type {any[]} */
let runs = [];
/** @type {{ p: any, flows: any[] | null }[]} */
let pipes = [];
let confirm = '';
const rerunDone = new Set();

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 1) return 'just now';
  if (min < 60) return `${String(min)} min ago`;
  return min < 1440
    ? `${String(Math.round(min / 60))} h ago`
    : `${String(Math.round(min / 1440))} d ago`;
}

function duration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '–';
  const s = Math.round(seconds);
  if (s < 60) return `${String(s)}s`;
  const m = Math.floor(s / 60);
  return m < 60
    ? `${String(m)}m ${String(s % 60)}s`
    : `${String(Math.floor(m / 60))}h ${String(m % 60)}m`;
}

function problem(status) {
  if (status === 401) return 'CircleCI answered 401 — check the token';
  if (status === 403) return 'CircleCI answered 403 — the token cannot do that';
  if (status === 404) return 'CircleCI answered 404 — check the project slug and token access';
  if (status === 429) return 'CircleCI answered 429 — too many calls, trying again later';
  return `CircleCI answered ${String(status)}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a CircleCI token in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'CircleCI took too long to answer';
    default:
      return err?.code
        ? `Could not reach CircleCI (${String(err.code)})`
        : 'Could not read CircleCI’s answer';
  }
}

function markOf(flows, state) {
  if (state === 'errored') return ['failure', '!', 'Config error'];
  if (!flows) return ['other', '?', 'Unknown'];
  if (flows.length === 0) return ['other', '–', 'No workflows'];
  const s = new Set(flows.map((w) => w.status));
  if ([...s].some((x) => BAD.has(x))) return ['failure', '✕', 'Failed'];
  if (s.has('running')) return ['running', '•', 'Running'];
  if (s.has('on_hold')) return ['other', '‖', 'On hold'];
  if (s.has('canceled')) return ['other', '–', 'Cancelled'];
  if ([...s].every((x) => x === 'success')) return ['success', '✓', 'Passed'];
  return ['other', '–', 'Not run'];
}

async function getJson(url, cache) {
  const res = await dash.fetch(url, cache ? { headers: HEADERS, cache } : { headers: HEADERS });
  if (!res.ok) throw new Error(problem(res.status));
  /** @type {any} */
  const body = await res.json();
  return body;
}

function say(err) {
  note.textContent = err instanceof Error && !('code' in err) ? err.message : failure(err);
}

async function workflowsOf(id) {
  if (known[id]) return known[id];
  const body = await getJson(`${API}/pipeline/${encodeURIComponent(id)}/workflow`);
  const items = (Array.isArray(body?.items) ? body.items : []).map((w) => ({
    id: String(w.id ?? ''),
    pipeline: String(w.pipeline_id ?? ''),
    name: String(w.name ?? 'workflow'),
    status: String(w.status ?? ''),
    created_at: String(w.created_at ?? ''),
    stopped_at: w.stopped_at ? String(w.stopped_at) : '',
  }));
  if (items.length > 0 && items.every((w) => FINISHED.has(w.status))) known[id] = items;
  return items;
}

function renderFlows() {
  if (insights.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = insightsAt ? 'No workflow runs in this window.' : 'Loading insights…';
    flowsList.replaceChildren(li);
    return;
  }
  flowsList.replaceChildren(
    ...insights.map((w) => {
      const m = w.metrics ?? {};
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'flow';
      b.setAttribute('aria-pressed', String(w.name === picked));
      const rate = Number(m.success_rate);
      const cells = [
        String(w.name ?? 'workflow'),
        Number.isFinite(rate) ? `${String(Math.round(rate * 100))}%` : '–',
        String(Number(m.total_runs) || 0),
        duration(Number(m.duration_metrics?.median)),
        duration(Number(m.duration_metrics?.p95)),
      ];
      b.replaceChildren(
        ...cells.map((text, i) => {
          const span = document.createElement('span');
          span.textContent = text;
          if (i === 0) span.className = 'name';
          if (i === 1 && rate < 0.8) span.className = 'low';
          return span;
        }),
      );
      b.addEventListener('click', () => {
        picked = String(w.name ?? '');
        renderFlows();
        loadRuns().catch(say);
      });
      li.append(b);
      return li;
    }),
  );
}

function renderRuns() {
  document.getElementById('chart-title').textContent = picked
    ? `Recent runs of ${picked}, oldest to newest`
    : 'Recent runs';
  const list = [...runs]
    .filter((r) => Number.isFinite(Number(r.duration)))
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
    .slice(-40);
  const high = Math.max(...list.map((r) => Number(r.duration)), 1);
  bars.replaceChildren(
    ...list.map((r) => {
      const span = document.createElement('span');
      span.className = r.status === 'success' ? 'success' : BAD.has(r.status) ? 'failure' : '';
      span.style.height = `${String(Math.max((Number(r.duration) / high) * 100, 3))}%`;
      span.title = `${r.status ?? ''} · ${duration(Number(r.duration))} · ${ago(Date.parse(r.created_at))}`;
      return span;
    }),
  );
  const failed = list.filter((r) => BAD.has(r.status)).length;
  const credits = list.reduce((sum, r) => sum + (Number(r.credits_used) || 0), 0);
  const summary = list.length
    ? `${String(list.length)} runs, ${String(failed)} failed, longest ${duration(high)}`
    : 'No runs yet';
  bars.setAttribute('aria-label', `${picked || 'Workflow'}: ${summary}`);
  legend.textContent = list.length
    ? `${summary}${credits ? ` · ${credits.toLocaleString('en-US')} credits` : ''}`
    : '';
}

function actionsFor(p, failedFlow) {
  const box = document.createElement('span');
  box.className = 'actions';
  if (!failedFlow) return box;
  const make = (text, go, onClick) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    if (go) b.className = 'go';
    b.addEventListener('click', onClick);
    return b;
  };
  if (rerunDone.has(failedFlow.id)) {
    box.textContent = 'Rerun started';
    return box;
  }
  if (confirm !== failedFlow.id) {
    const b = make('Rerun', false, () => {
      confirm = failedFlow.id;
      renderPipes();
    });
    b.setAttribute(
      'aria-label',
      `Rerun ${failedFlow.name} of pipeline ${String(p.number)} from failed`,
    );
    box.append(b);
    return box;
  }
  const ask = document.createElement('span');
  ask.textContent = 'From failed?';
  box.append(
    ask,
    make('Rerun', true, () => rerun(failedFlow)),
    make('Cancel', false, () => {
      confirm = '';
      renderPipes();
    }),
  );
  return box;
}

async function rerun(flow) {
  confirm = '';
  for (const b of pipesList.querySelectorAll('button')) b.disabled = true;
  try {
    const res = await dash.fetch(`${API}/workflow/${encodeURIComponent(flow.id)}/rerun`, {
      method: 'POST',
      headers: { ...HEADERS, 'content-type': 'application/json' },
      body: JSON.stringify({ from_failed: true }),
    });
    if (res.ok) {
      rerunDone.add(flow.id);
      known = Object.fromEntries(Object.entries(known).filter(([k]) => k !== flow.pipeline));
      note.textContent = `Rerun of ${flow.name} started`;
    } else note.textContent = problem(res.status);
  } catch (err) {
    note.textContent = failure(err);
  }
  renderPipes();
}

function renderPipes() {
  if (pipes.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No pipelines yet.';
    pipesList.replaceChildren(li);
    return;
  }
  pipesList.replaceChildren(
    ...pipes.map(({ p, flows }) => {
      const [kind, symbol, words] = markOf(flows, p.state);
      const li = document.createElement('li');
      li.className = 'pipe';
      const mark = document.createElement('span');
      mark.className = `mark ${kind}`;
      mark.textContent = symbol;
      mark.title = words;
      mark.setAttribute('aria-label', words);
      const title = document.createElement('span');
      title.dataset.dashPrivate = '';
      title.className = 'title';
      const subject = String(p.vcs?.commit?.subject ?? '');
      title.textContent = `#${String(p.number)} · ${subject || String(p.vcs?.branch ?? '')}`;
      title.title = title.textContent;
      const failedFlow = (flows ?? []).find((w) => BAD.has(w.status) && w.status !== 'failing');
      const detail = document.createElement('span');
      detail.dataset.dashPrivate = '';
      detail.className = 'detail';
      detail.textContent = [
        String(p.vcs?.branch ?? (p.vcs?.tag ? `tag ${String(p.vcs.tag)}` : '')),
        p.trigger?.actor?.login ? String(p.trigger.actor.login) : '',
        ago(Date.parse(p.created_at)),
        (flows ?? [])
          .map((w) => `${w.name} ${WORDS[w.status] ?? w.status.replace(/_/gu, ' ')}`)
          .join(', '),
      ]
        .filter(Boolean)
        .join(' · ');
      detail.title = detail.textContent;
      li.append(mark, title, actionsFor(p, failedFlow), detail);
      return li;
    }),
  );
}

async function loadInsights(project, branch, windowName) {
  const q = new URLSearchParams({ 'reporting-window': windowName });
  if (branch) q.set('branch', branch);
  const body = await getJson(`${API}/insights/${project}/workflows?${q.toString()}`, 1800);
  insights = (Array.isArray(body?.items) ? body.items : []).filter((w) => w && w.name);
  insightsAt = Date.now();
  if (!insights.some((w) => w.name === picked)) picked = String(insights[0]?.name ?? '');
  renderFlows();
  await loadRuns();
}

async function loadRuns() {
  const [project, branch] = scope.split('|');
  if (!picked) {
    runs = [];
    renderRuns();
    return;
  }
  const q = branch ? `?branch=${encodeURIComponent(branch)}` : '';
  const body = await getJson(
    `${API}/insights/${project}/workflows/${encodeURIComponent(picked)}${q}`,
    1800,
  );
  runs = Array.isArray(body?.items) ? body.items : [];
  renderRuns();
}

async function load() {
  const project = String(dash.props.project ?? '').trim();
  const branch = String(dash.props.branch ?? '').trim();
  const windowName = WINDOWS.includes(String(dash.props.window))
    ? String(dash.props.window)
    : 'last-30-days';
  document.getElementById('project').textContent =
    project.split('/').slice(1).join('/') || 'CircleCI insights';
  if (!SLUG.test(project)) {
    note.textContent = 'Set the project slug, such as gh/org/repo, in the pane settings';
    return;
  }
  const next = `${project}|${branch}|${windowName}`;
  if (next !== scope) {
    scope = next;
    insightsAt = 0;
    /** @type {any} */
    const saved = await dash.storage.get('workflows').catch(() => undefined);
    known = saved && saved.project === project && saved.byId ? saved.byId : {};
  }
  try {
    if (Date.now() - insightsAt > INSIGHTS_EVERY) await loadInsights(project, branch, windowName);
    const body = await getJson(
      `${API}/project/${project}/pipeline${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`,
    );
    const items = (Array.isArray(body?.items) ? body.items : []).slice(0, 10);
    const flows = await Promise.all(items.map((p) => workflowsOf(String(p.id)).catch(() => null)));
    pipes = items.map((p, i) => ({ p, flows: flows[i] }));
    const keep = {};
    for (const p of items) if (known[p.id]) keep[p.id] = known[p.id];
    if (JSON.stringify(keep) !== JSON.stringify(known)) {
      known = keep;
      await dash.storage.set('workflows', { project, byId: keep }).catch(() => undefined);
    }
    const total = insights.reduce((s, w) => s + (Number(w.metrics?.total_runs) || 0), 0);
    const ok = insights.reduce((s, w) => s + (Number(w.metrics?.successful_runs) || 0), 0);
    document.getElementById('summary').textContent = total
      ? `${String(Math.round((ok / total) * 100))}% of ${String(total)} runs passed · ${windowName.replace(/^last-|-/gu, ' ').trim()}`
      : '';
    note.textContent = '';
    renderPipes();
  } catch (err) {
    say(err);
  }
}

renderFlows();
dash.refresh(300, load);
dash.onProps(load);
