// GitLab.com CI/CD over the last 30 pipelines of a project, from one GraphQL call every 5 minutes:
// a duration chart by result, the stages and jobs of a picked pipeline, and retry for failed ones.
const bars = document.getElementById('bars');
const legend = document.getElementById('legend');
const picked = document.getElementById('picked');
const actions = document.getElementById('actions');
const stagesList = document.getElementById('stages');
const note = document.getElementById('note');
const PROJECT = /^[\w.-]+(\/[\w.-]+)+$/u;
const ENDPOINT = 'https://gitlab.com/api/graphql';
const STAGES = 'stages { nodes { name status jobs { nodes { name status duration } } } }';
const LIST = `query($path: ID!, $ref: String) {
  project(fullPath: $path) {
    pipelines(first: 30, ref: $ref) {
      nodes { id iid status ref sha duration createdAt source user { username } }
    }
    latest: pipelines(first: 1, ref: $ref) { nodes { iid ${STAGES} } }
  }
}`;
const ONE = `query($path: ID!, $iid: ID!) {
  project(fullPath: $path) { pipeline(iid: $iid) { iid status duration ${STAGES} } }
}`;
const RETRY = `mutation($id: CiPipelineID!) {
  pipelineRetry(input: { id: $id }) { pipeline { iid status } errors }
}`;
const DONE = new Set(['SUCCESS', 'FAILED', 'CANCELED', 'SKIPPED']);

let project = '';
let scope = '';
/** @type {any[]} */
let pipelines = [];
let selected = '';
/** Stages per pipeline iid. @type {Map<string, any[]>} */
const stagesOf = new Map();
let confirming = false;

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

function median(values) {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function problem(status) {
  if (status === 401) return 'GitLab answered 401 — check the token';
  if (status === 403) return 'GitLab answered 403 — the token has no access';
  if (status === 429) return 'GitLab answered 429 — too many calls, trying again later';
  return `GitLab answered ${String(status)}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a GitLab token in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'GitLab took too long to answer';
    default:
      return err?.code
        ? `Could not reach GitLab (${String(err.code)})`
        : 'Could not read GitLab’s answer';
  }
}

/** [class, symbol, words] for a pipeline or job status. */
function markOf(status) {
  switch (String(status ?? '').toUpperCase()) {
    case 'SUCCESS':
      return ['success', '✓', 'passed'];
    case 'FAILED':
      return ['failure', '✕', 'failed'];
    case 'RUNNING':
      return ['running', '•', 'running'];
    case 'CANCELED':
    case 'CANCELING':
      return ['other', '–', 'cancelled'];
    case 'SKIPPED':
      return ['other', '–', 'skipped'];
    case 'MANUAL':
      return ['other', '…', 'manual'];
    default:
      return ['other', '…', 'waiting'];
  }
}

function refName(ref) {
  const text = String(ref ?? '');
  const mr = /^refs\/merge-requests\/(\d+)\//u.exec(text);
  return mr ? `MR !${mr[1]}` : text;
}

function took(p) {
  if (p.status === 'RUNNING') return (Date.now() - Date.parse(p.createdAt)) / 1000;
  return Number(p.duration);
}

async function graphql(query, variables) {
  const res = await dash.fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      authorization: 'Bearer {{secrets.GITLAB_TOKEN}}',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(problem(res.status));
  /** @type {any} */
  const body = await res.json();
  if (!body?.data)
    throw new Error(`GitLab: ${String(body?.errors?.[0]?.message ?? 'the query failed')}`);
  return body.data;
}

function say(err) {
  note.textContent = err instanceof Error && !('code' in err) ? err.message : failure(err);
}

function renderBars() {
  const oldestFirst = [...pipelines].reverse();
  const times = oldestFirst.map((p) => (Number.isFinite(took(p)) ? took(p) : 0));
  const high = Math.max(...times, 1);
  bars.replaceChildren(
    ...oldestFirst.map((p, i) => {
      const [kind, , words] = markOf(p.status);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = kind;
      b.style.height = `${String(Math.max((times[i] / high) * 100, 3))}%`;
      b.setAttribute('aria-pressed', String(String(p.iid) === selected));
      const label = `#${String(p.iid)} ${refName(p.ref)}, ${words}, ${duration(took(p))}`;
      b.setAttribute('aria-label', label);
      b.title = label;
      b.addEventListener('click', () => pick(String(p.iid)));
      return b;
    }),
  );
  const finished = pipelines.filter((p) => p.status === 'SUCCESS' || p.status === 'FAILED');
  const passed = finished.filter((p) => p.status === 'SUCCESS').length;
  const med = median(
    pipelines
      .filter((p) => DONE.has(p.status) && Number.isFinite(Number(p.duration)))
      .map((p) => Number(p.duration)),
  );
  document.getElementById('summary').textContent = finished.length
    ? `${String(Math.round((passed / finished.length) * 100))}% passed`
    : '';
  legend.textContent = [
    `${String(pipelines.length)} pipelines`,
    Number.isFinite(med) ? `median ${duration(med)}` : '',
    `${String(finished.length - passed)} failed`,
    `longest ${duration(high)}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

function renderDetail() {
  const p = pipelines.find((x) => String(x.iid) === selected);
  if (!p) {
    picked.textContent = 'Pipeline';
    actions.replaceChildren();
    stagesList.replaceChildren();
    return;
  }
  const [, , words] = markOf(p.status);
  picked.textContent = `#${String(p.iid)} · ${refName(p.ref)} · ${words}`;
  picked.title = `${picked.textContent} · ${ago(Date.parse(p.createdAt))}`;
  renderActions(p);
  const stages = stagesOf.get(selected);
  if (!stages) {
    const li = document.createElement('li');
    li.className = 'muted';
    li.textContent = 'Loading jobs…';
    stagesList.replaceChildren(li);
    return;
  }
  stagesList.replaceChildren(
    ...stages.map((s) => {
      const li = document.createElement('li');
      li.className = 'stage';
      const head = document.createElement('div');
      head.className = 'stage-name';
      const name = document.createElement('span');
      name.textContent = String(s.name ?? 'stage');
      const state = document.createElement('span');
      state.className = 'muted';
      state.textContent = markOf(s.status)[2];
      head.append(name, state);
      const jobs = document.createElement('ul');
      for (const j of s.jobs?.nodes ?? []) {
        const [kind, symbol, jobWords] = markOf(j.status);
        const row = document.createElement('li');
        row.className = 'job';
        const mark = document.createElement('span');
        mark.className = `mark ${kind}`;
        mark.textContent = symbol;
        mark.setAttribute('aria-label', jobWords);
        mark.title = jobWords;
        const jobName = document.createElement('span');
        jobName.className = 'name';
        jobName.textContent = String(j.name ?? 'job');
        jobName.title = jobName.textContent;
        const time = document.createElement('span');
        time.className = 'time';
        time.textContent = j.duration == null ? '' : duration(Number(j.duration));
        row.append(mark, jobName, time);
        jobs.append(row);
      }
      li.append(head, jobs);
      return li;
    }),
  );
}

function renderActions(p) {
  if (p.status !== 'FAILED' && p.status !== 'CANCELED') {
    actions.replaceChildren();
    confirming = false;
    return;
  }
  const button = (text, go, onClick) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    if (go) b.className = 'go';
    b.addEventListener('click', onClick);
    return b;
  };
  if (!confirming) {
    actions.replaceChildren(
      button('Retry', false, () => {
        confirming = true;
        renderActions(p);
      }),
    );
    return;
  }
  const ask = document.createElement('span');
  ask.textContent = 'Run failed jobs again?';
  actions.replaceChildren(
    ask,
    button('Retry', true, () => retry(p)),
    button('Cancel', false, () => {
      confirming = false;
      renderActions(p);
    }),
  );
}

async function retry(p) {
  confirming = false;
  for (const b of actions.querySelectorAll('button')) b.disabled = true;
  try {
    const data = await graphql(RETRY, { id: String(p.id) });
    const errors = data.pipelineRetry?.errors ?? [];
    if (errors.length > 0) {
      note.textContent = `GitLab: ${String(errors[0])}`;
      renderActions(p);
      return;
    }
    note.textContent = `Retry of #${String(p.iid)} started`;
    p.status = String(data.pipelineRetry?.pipeline?.status ?? 'RUNNING');
    stagesOf.delete(String(p.iid));
    render();
    await loadStages(String(p.iid));
  } catch (err) {
    say(err);
    renderActions(p);
  }
}

async function loadStages(iid) {
  try {
    const data = await graphql(ONE, { path: project, iid });
    stagesOf.set(iid, data.project?.pipeline?.stages?.nodes ?? []);
    if (iid === selected) renderDetail();
  } catch (err) {
    say(err);
  }
}

function pick(iid) {
  selected = iid;
  confirming = false;
  render();
  const p = pipelines.find((x) => String(x.iid) === iid);
  if (!stagesOf.has(iid) || (p && !DONE.has(p.status))) loadStages(iid);
}

function render() {
  renderBars();
  renderDetail();
}

async function load() {
  const next = `${String(dash.props.project ?? '').trim()}|${String(dash.props.ref ?? '').trim()}`;
  if (next !== scope) {
    scope = next;
    stagesOf.clear();
    selected = '';
  }
  project = String(dash.props.project ?? '').trim();
  document.getElementById('project').textContent = project || 'Pipeline board';
  if (!PROJECT.test(project)) {
    note.textContent = 'Set the project as group/project in the pane settings';
    return;
  }
  const ref = String(dash.props.ref ?? '').trim();
  try {
    const data = await graphql(LIST, { path: project, ref: ref || null });
    if (!data.project) {
      note.textContent = 'Project not found, or the token has no access to it';
      return;
    }
    pipelines = (data.project.pipelines?.nodes ?? []).filter((p) => p && p.iid);
    const latest = data.project.latest?.nodes?.[0];
    if (latest?.iid) stagesOf.set(String(latest.iid), latest.stages?.nodes ?? []);
    if (!pipelines.some((p) => String(p.iid) === selected))
      selected = String(pipelines[0]?.iid ?? '');
    note.textContent = pipelines.length === 0 ? 'No pipelines yet.' : '';
    render();
    const current = pipelines.find((p) => String(p.iid) === selected);
    if (
      current &&
      current.iid !== latest?.iid &&
      (!stagesOf.has(selected) || !DONE.has(current.status))
    )
      await loadStages(selected);
  } catch (err) {
    say(err);
  }
}

dash.refresh(300, load);
dash.onProps(load);
