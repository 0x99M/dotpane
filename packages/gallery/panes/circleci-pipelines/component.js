// Lists the 10 newest CircleCI pipelines of a project every 5 minutes with the result of each
// workflow. Workflows are fetched only while new or running; finished ones are kept in storage.
const list = document.getElementById('list');
const note = document.getElementById('note');
const SLUG = /^(gh|github|bb|bitbucket|gl|gitlab|circleci)\/[\w.-]+\/[\w.-]+$/u;
const API = 'https://circleci.com/api/v2';
const HEADERS = { 'circle-token': '{{secrets.CIRCLECI_TOKEN}}', accept: 'application/json' };
const FINISHED = new Set(['success', 'failed', 'error', 'canceled', 'unauthorized', 'not_run']);

/** Workflows per pipeline id, for pipelines whose workflows have all finished. */
let known = {};
let knownFor = '';

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 1) return 'just now';
  if (min < 60) return `${String(min)} min ago`;
  return min < 1440
    ? `${String(Math.round(min / 60))} h ago`
    : `${String(Math.round(min / 1440))} d ago`;
}

function duration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${String(s)}s`;
  const m = Math.floor(s / 60);
  return m < 60
    ? `${String(m)}m ${String(s % 60)}s`
    : `${String(Math.floor(m / 60))}h ${String(m % 60)}m`;
}

function problem(status) {
  if (status === 401) return 'CircleCI answered 401 — check the token';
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

/** [class, symbol, words] for the worst workflow status of a pipeline. */
function markOf(workflows, state) {
  if (state === 'errored') return ['failure', '!', 'Config error'];
  if (!workflows) return ['other', '?', 'Unknown'];
  if (workflows.length === 0) return ['other', '–', 'No workflows'];
  const s = new Set(workflows.map((w) => w.status));
  if (s.has('failed') || s.has('error') || s.has('failing') || s.has('unauthorized'))
    return ['failure', '✕', 'Failed'];
  if (s.has('running')) return ['running', '•', 'Running'];
  if (s.has('on_hold')) return ['other', '‖', 'On hold'];
  if (s.has('canceled')) return ['other', '–', 'Cancelled'];
  if ([...s].every((x) => x === 'success')) return ['success', '✓', 'Passed'];
  return ['other', '–', 'Not run'];
}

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

async function workflowsOf(id) {
  if (known[id]) return known[id];
  const res = await dash.fetch(`${API}/pipeline/${encodeURIComponent(id)}/workflow`, {
    headers: HEADERS,
  });
  if (!res.ok) return null;
  /** @type {any} */
  const body = await res.json();
  const items = (Array.isArray(body?.items) ? body.items : []).map((w) => ({
    id: String(w.id ?? ''),
    name: String(w.name ?? 'workflow'),
    status: String(w.status ?? ''),
    created_at: String(w.created_at ?? ''),
    stopped_at: w.stopped_at ? String(w.stopped_at) : '',
  }));
  if (items.length > 0 && items.every((w) => FINISHED.has(w.status))) known[id] = items;
  return items;
}

async function load() {
  const project = String(dash.props.project ?? '').trim();
  const branch = String(dash.props.branch ?? '').trim();
  document.getElementById('project').textContent =
    project.split('/').slice(1).join('/') || 'CircleCI pipelines';
  if (!SLUG.test(project)) {
    note.textContent = 'Set the project slug, such as gh/org/repo, in the pane settings';
    return;
  }
  if (knownFor !== project) {
    knownFor = project;
    /** @type {any} */
    const saved = await dash.storage.get('workflows').catch(() => undefined);
    known = saved && saved.project === project && saved.byId ? saved.byId : {};
  }
  try {
    const res = await dash.fetch(
      `${API}/project/${project}/pipeline${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`,
      { headers: HEADERS },
    );
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {any} */
    const body = await res.json();
    const pipelines = (Array.isArray(body?.items) ? body.items : []).slice(0, 10);
    const flows = await Promise.all(
      pipelines.map((p) => workflowsOf(String(p.id)).catch(() => null)),
    );
    const keep = {};
    for (const p of pipelines) if (known[p.id]) keep[p.id] = known[p.id];
    if (JSON.stringify(keep) !== JSON.stringify(known)) {
      known = keep;
      await dash.storage.set('workflows', { project, byId: keep }).catch(() => undefined);
    }
    const marks = pipelines.map((p, i) => markOf(flows[i], p.state));
    const failed = marks.filter((m) => m[0] === 'failure').length;
    const running = marks.filter((m) => m[0] === 'running').length;
    document.getElementById('summary').textContent =
      [running ? `${String(running)} running` : '', failed ? `${String(failed)} failed` : '']
        .filter(Boolean)
        .join(' · ') || (pipelines.length ? 'All good' : '');
    note.textContent = pipelines.length === 0 ? 'No pipelines yet.' : '';
    list.replaceChildren(
      ...pipelines.map((p, i) => {
        const [kind, symbol, words] = marks[i];
        const wf = flows[i] ?? [];
        const li = document.createElement('li');
        const mark = document.createElement('span');
        mark.className = `mark ${kind}`;
        mark.textContent = symbol;
        mark.title = words;
        mark.setAttribute('aria-label', words);
        const name = document.createElement('span');
        name.dataset.dashPrivate = '';
        name.className = 'name';
        const subject = String(p.vcs?.commit?.subject ?? '');
        name.textContent = `#${String(p.number)} · ${subject || String(p.vcs?.branch ?? p.vcs?.tag ?? '')}`;
        name.title = name.textContent;
        const time = document.createElement('span');
        time.className = 'time';
        const start = Math.min(...wf.map((w) => Date.parse(w.created_at)).filter(Number.isFinite));
        const ends = wf.map((w) => (w.stopped_at ? Date.parse(w.stopped_at) : Date.now()));
        time.textContent = wf.length ? duration(Math.max(...ends) - start) : '';
        const detail = document.createElement('span');
        detail.dataset.dashPrivate = '';
        detail.className = 'detail';
        detail.textContent = [
          p.vcs?.branch ? String(p.vcs.branch) : p.vcs?.tag ? `tag ${String(p.vcs.tag)}` : '',
          p.trigger?.actor?.login ? String(p.trigger.actor.login) : '',
          ago(Date.parse(p.created_at)),
          wf.map((w) => `${w.name} ${WORDS[w.status] ?? w.status.replace(/_/gu, ' ')}`).join(', '),
        ]
          .filter(Boolean)
          .join(' · ');
        detail.title = detail.textContent;
        li.append(mark, name, time, detail);
        return li;
      }),
    );
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(300, load);
dash.onProps(load);
