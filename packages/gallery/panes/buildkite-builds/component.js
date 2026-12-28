// Lists the 15 newest Buildkite builds of a pipeline (or of every pipeline in the organization)
// every 5 minutes: state, branch, commit message, creator and duration.
const list = document.getElementById('list');
const note = document.getElementById('note');
const SLUG = /^[a-z0-9][a-z0-9-]*$/u;
const API = 'https://api.buildkite.com/v2';
const HEADERS = { authorization: 'Bearer {{secrets.BUILDKITE_TOKEN}}' };
let firstOrg = '';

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
  if (status === 401) return 'Buildkite answered 401 — check the token';
  if (status === 403) return 'Buildkite answered 403 — the token is missing a scope';
  if (status === 404) return 'Buildkite answered 404 — check the organization and pipeline slugs';
  if (status === 429) return 'Buildkite answered 429 — too many calls, trying again later';
  return `Buildkite answered ${String(status)}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a Buildkite token in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'Buildkite took too long to answer';
    default:
      return err?.code
        ? `Could not reach Buildkite (${String(err.code)})`
        : 'Could not read Buildkite’s answer';
  }
}

/** [class, symbol, words] for a build state. */
function markOf(state) {
  switch (state) {
    case 'passed':
      return ['success', '✓', 'Passed'];
    case 'failed':
    case 'failing':
      return ['failure', '✕', state === 'failed' ? 'Failed' : 'Failing'];
    case 'running':
      return ['running', '•', 'Running'];
    case 'blocked':
      return ['other', '‖', 'Blocked'];
    case 'canceled':
    case 'canceling':
      return ['other', '–', 'Cancelled'];
    case 'skipped':
    case 'not_run':
      return ['other', '–', 'Skipped'];
    default:
      return ['other', '…', 'Scheduled'];
  }
}

async function orgSlug() {
  const set = String(dash.props.org ?? '').trim();
  if (set) return set;
  if (firstOrg) return firstOrg;
  const res = await dash.fetch(`${API}/organizations`, { headers: HEADERS, cache: 3600 });
  if (!res.ok) throw new Error(problem(res.status));
  /** @type {any} */
  const orgs = await res.json();
  firstOrg = String((Array.isArray(orgs) ? orgs[0]?.slug : '') ?? '');
  return firstOrg;
}

async function load() {
  const pipeline = String(dash.props.pipeline ?? '').trim();
  const branch = String(dash.props.branch ?? '').trim();
  try {
    const org = await orgSlug();
    if (!SLUG.test(org) || (pipeline && !SLUG.test(pipeline))) {
      note.textContent = org
        ? 'Check the organization and pipeline slugs in the pane settings'
        : 'Your token belongs to no organization';
      return;
    }
    document.getElementById('project').textContent = pipeline ? `${org}/${pipeline}` : org;
    const q = new URLSearchParams({ per_page: '15', exclude_jobs: 'true' });
    if (pipeline) q.set('exclude_pipeline', 'true');
    if (branch) q.set('branch', branch);
    const path = pipeline
      ? `organizations/${org}/pipelines/${pipeline}/builds`
      : `organizations/${org}/builds`;
    const res = await dash.fetch(`${API}/${path}?${q.toString()}`, { headers: HEADERS });
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {any} */
    const body = await res.json();
    const builds = Array.isArray(body)
      ? body.filter((b) => b && Number.isFinite(Number(b.number)))
      : [];
    const failed = builds.filter((b) => b.state === 'failed' || b.state === 'failing').length;
    const running = builds.filter((b) => b.state === 'running').length;
    document.getElementById('summary').textContent =
      [running ? `${String(running)} running` : '', failed ? `${String(failed)} failed` : '']
        .filter(Boolean)
        .join(' · ') || (builds.length ? 'All good' : '');
    note.textContent = builds.length === 0 ? 'No builds yet.' : '';
    list.replaceChildren(
      ...builds.map((b) => {
        const [kind, symbol, words] = markOf(b.state);
        const li = document.createElement('li');
        const mark = document.createElement('span');
        mark.className = `mark ${kind}`;
        mark.textContent = symbol;
        mark.title = words;
        mark.setAttribute('aria-label', words);
        const name = document.createElement('span');
        name.dataset.dashPrivate = '';
        name.className = 'name';
        const message = String(b.message ?? '').split('\n')[0];
        name.textContent = `${pipeline ? '' : `${String(b.pipeline?.name ?? '')} `}#${String(b.number)} · ${message}`;
        name.title = name.textContent;
        const time = document.createElement('span');
        time.className = 'time';
        const start = Date.parse(b.started_at);
        time.textContent = b.finished_at
          ? duration(Date.parse(b.finished_at) - start)
          : b.state === 'running'
            ? duration(Date.now() - start)
            : '';
        const detail = document.createElement('span');
        detail.dataset.dashPrivate = '';
        detail.className = 'detail';
        detail.textContent = [
          String(b.branch ?? ''),
          String(b.commit ?? '').slice(0, 7),
          String(b.creator?.name ?? b.author?.name ?? ''),
          ago(Date.parse(b.created_at)),
        ]
          .filter(Boolean)
          .join(' · ');
        li.append(mark, name, time, detail);
        return li;
      }),
    );
  } catch (err) {
    note.textContent = err instanceof Error && !('code' in err) ? err.message : failure(err);
  }
}

dash.refresh(300, load);
dash.onProps(load);
