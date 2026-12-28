// Lists the 15 newest Vercel deployments every 5 minutes (of one team or project when set), with
// their state, project, commit, branch, age and build time.
const list = document.getElementById('list');
const note = document.getElementById('note');
const ID = /^[\w.-]{1,100}$/u;
const STATES = {
  READY: 'Ready',
  ERROR: 'Error',
  BUILDING: 'Building',
  INITIALIZING: 'Starting',
  QUEUED: 'Queued',
  CANCELED: 'Cancelled',
  BLOCKED: 'Blocked',
  DELETED: 'Deleted',
};

/** Vercel times are milliseconds; accept numbers, numeric strings and ISO strings. */
const time = (v) =>
  typeof v === 'number' ? v : /^\d+$/u.test(String(v)) ? Number(v) : Date.parse(v);

function ago(t) {
  const min = Math.round((Date.now() - t) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function duration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

function problem(status) {
  if (status === 401) return 'Vercel answered 401 — check the token';
  if (status === 403) return 'Vercel answered 403 — the token cannot see this team or project';
  if (status === 404) return 'Vercel answered 404 — check the team and project names';
  return `Vercel answered ${status}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a Vercel token in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'Vercel took too long to answer';
    default:
      return err?.code ? `Could not reach Vercel (${err.code})` : 'Could not read Vercel’s answer';
  }
}

function stateOf(d) {
  const state = String(d.readyState ?? d.state ?? '');
  return STATES[state] ? state : 'QUEUED';
}

async function load() {
  const team = String(dash.props.team ?? '').trim();
  const project = String(dash.props.project ?? '').trim();
  if ((team && !ID.test(team)) || (project && !ID.test(project))) {
    note.textContent = 'Team and project are names or IDs without spaces';
    return;
  }
  const url = new URL('https://api.vercel.com/v7/deployments');
  url.searchParams.set('limit', '15');
  if (team) url.searchParams.set(team.startsWith('team_') ? 'teamId' : 'slug', team);
  if (project) url.searchParams.set('projectId', project);
  document.getElementById('title').textContent = project || team || 'Vercel deployments';
  try {
    const res = await dash.fetch(url.toString(), {
      headers: { authorization: 'Bearer {{secrets.VERCEL_TOKEN}}' },
    });
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {{ deployments: { uid: string, name: string, url: string | null, created: number, state?: string, readyState?: string, target?: string | null, buildingAt?: number, ready?: number, meta?: Record<string, string> }[] }} */
    const data = await res.json();
    const deployments = data.deployments ?? [];
    const errors = deployments.filter((d) => stateOf(d) === 'ERROR').length;
    const building = deployments.filter((d) =>
      ['BUILDING', 'INITIALIZING'].includes(stateOf(d)),
    ).length;
    document.getElementById('summary').textContent =
      [building ? `${building} building` : '', errors ? `${errors} failed` : '']
        .filter(Boolean)
        .join(' · ') || (deployments.length ? 'All good' : '');
    note.textContent = deployments.length === 0 ? 'No deployments yet.' : '';
    list.replaceChildren(
      ...deployments.map((d) => {
        const state = stateOf(d);
        const li = document.createElement('li');
        const dot = document.createElement('span');
        dot.className = `dot ${state}`;
        dot.title = STATES[state];
        dot.setAttribute('aria-label', STATES[state]);
        const name = document.createElement('span');
        name.dataset.dashPrivate = '';
        name.className = 'name';
        const message = String(
          d.meta?.githubCommitMessage ?? d.meta?.gitlabCommitMessage ?? '',
        ).split('\n')[0];
        name.textContent = `${d.name ?? 'deployment'}${message ? ` · ${message}` : ''}`;
        name.title = name.textContent;
        const when = document.createElement('span');
        when.className = 'time';
        when.textContent = ago(time(d.created));
        const detail = document.createElement('span');
        detail.dataset.dashPrivate = '';
        detail.className = 'detail';
        const built =
          state === 'READY' || state === 'ERROR'
            ? duration(time(d.ready) - time(d.buildingAt))
            : '';
        detail.textContent = [
          STATES[state],
          d.target === 'production' ? 'Production' : 'Preview',
          d.meta?.githubCommitRef ?? d.meta?.gitlabCommitRef ?? '',
          built ? `built in ${built}` : '',
        ]
          .filter(Boolean)
          .join(' · ');
        li.append(dot, name, when, detail);
        return li;
      }),
    );
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(300, load);
dash.onProps(load);
