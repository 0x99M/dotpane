// Reads the 50 newest Vercel deployments every 5 minutes: each project's latest production and
// preview state, a chart of build times, and a list with URLs, failed deployments highlighted.
const list = document.getElementById('list');
const projects = document.getElementById('projects');
const chart = document.getElementById('chart');
const note = document.getElementById('note');
const onlyErrors = /** @type {HTMLInputElement} */ (document.getElementById('only-errors'));
const SVG = 'http://www.w3.org/2000/svg';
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
let deployments = [];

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
  if (!Number.isFinite(ms) || ms < 0) return '–';
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

function problem(status) {
  if (status === 401) return 'Vercel answered 401 — check the token';
  if (status === 403) return 'Vercel answered 403 — the token cannot see this team';
  if (status === 404) return 'Vercel answered 404 — check the team name';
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

const buildTime = (d) => time(d.ready) - time(d.buildingAt);

function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function envLine(label, d) {
  const line = el('span', 'env');
  const dot = el('span', `dot ${d ? stateOf(d) : ''}`);
  const text = el(
    'span',
    'env-text',
    d ? `${label}: ${STATES[stateOf(d)]} · ${ago(time(d.created))}` : `${label}: none recently`,
  );
  line.append(dot, text);
  return line;
}

function renderProjects() {
  /** @type {Map<string, object[]>} */
  const byProject = new Map();
  for (const d of deployments)
    byProject.set(String(d.name ?? ''), [...(byProject.get(String(d.name ?? '')) ?? []), d]);
  projects.replaceChildren(
    ...[...byProject].map(([name, items]) => {
      const li = el('li');
      const prod = items.find((d) => d.target === 'production');
      const preview = items.find((d) => d.target !== 'production');
      const errors = items.filter((d) => stateOf(d) === 'ERROR').length;
      if (prod && stateOf(prod) === 'ERROR') li.className = 'failing';
      li.append(
        priv(el('span', 'pname', name)),
        envLine('Production', prod),
        envLine('Preview', preview),
      );
      if (errors) li.append(el('span', 'env', `${errors} failed of the last ${items.length}`));
      return li;
    }),
  );
}

function renderChart() {
  const builds = deployments
    .filter(
      (d) =>
        ['READY', 'ERROR'].includes(stateOf(d)) &&
        Number.isFinite(buildTime(d)) &&
        buildTime(d) >= 0,
    )
    .slice(0, 40)
    .reverse();
  chart.replaceChildren();
  const times = builds.map(buildTime);
  const sorted = [...times].sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : NaN;
  document.getElementById('builds-title').textContent = builds.length
    ? `Build times, last ${builds.length} · median ${duration(median)}`
    : 'Build times';
  if (builds.length === 0) return;
  const high = Math.max(...times, 1);
  const width = 300 / Math.max(builds.length, 20);
  builds.forEach((d, i) => {
    const rect = document.createElementNS(SVG, 'rect');
    const h = Math.max((times[i] / high) * 56, 1);
    rect.setAttribute('x', (i * width + 0.6).toFixed(2));
    rect.setAttribute('y', (60 - h).toFixed(2));
    rect.setAttribute('width', Math.max(width - 1.2, 0.5).toFixed(2));
    rect.setAttribute('height', h.toFixed(2));
    rect.setAttribute(
      'class',
      i === builds.length - 1 && stateOf(d) === 'READY' ? 'last' : stateOf(d),
    );
    const title = document.createElementNS(SVG, 'title');
    title.textContent = `${d.name}: ${duration(times[i])}`;
    rect.append(title);
    chart.append(rect);
  });
  const y = (60 - (median / high) * 56).toFixed(2);
  const line = document.createElementNS(SVG, 'line');
  line.setAttribute('class', 'median');
  line.setAttribute('x1', '0');
  line.setAttribute('x2', '300');
  line.setAttribute('y1', y);
  line.setAttribute('y2', y);
  chart.append(line);
  chart.setAttribute(
    'aria-label',
    `Build times of the last ${builds.length} builds: median ${duration(median)}, longest ${duration(high)}, ${builds.filter((d) => stateOf(d) === 'ERROR').length} failed`,
  );
}

function renderList() {
  const shown = onlyErrors.checked
    ? deployments.filter((d) => stateOf(d) === 'ERROR')
    : deployments;
  list.replaceChildren(
    ...shown.map((d) => {
      const state = stateOf(d);
      const li = el('li', state === 'ERROR' ? 'ERROR' : '');
      const dot = el('span', `dot ${state}`);
      dot.setAttribute('aria-label', STATES[state]);
      dot.title = STATES[state];
      const message = String(
        d.meta?.githubCommitMessage ?? d.meta?.gitlabCommitMessage ?? '',
      ).split('\n')[0];
      const what = priv(
        el('span', 'what', `${d.name ?? 'deployment'}${message ? ` · ${message}` : ''}`),
      );
      what.title = what.textContent;
      const ref = d.meta?.githubCommitRef ?? d.meta?.gitlabCommitRef ?? '';
      const when = el(
        'span',
        'when',
        [d.target === 'production' ? 'Production' : ref, ago(time(d.created))]
          .filter(Boolean)
          .join(' · '),
      );
      li.append(dot, what, when);
      if (d.url && /^[\w.-]+$/u.test(String(d.url)))
        li.append(priv(el('span', 'url', `https://${d.url}`)));
      if (state === 'ERROR')
        li.append(
          el(
            'span',
            'err',
            String(d.errorMessage ?? d.errorCode ?? 'The build failed').slice(0, 200),
          ),
        );
      return li;
    }),
  );
  if (shown.length === 0)
    list.append(
      el('li', '', onlyErrors.checked ? 'No failed deployments.' : 'No deployments yet.'),
    );
}

async function load() {
  const team = String(dash.props.team ?? '').trim();
  if (team && !ID.test(team)) {
    note.textContent = 'The team is a name or ID without spaces';
    return;
  }
  const url = new URL('https://api.vercel.com/v7/deployments');
  url.searchParams.set('limit', '50');
  if (team) url.searchParams.set(team.startsWith('team_') ? 'teamId' : 'slug', team);
  document.getElementById('title').textContent = team ? `Vercel · ${team}` : 'Vercel overview';
  try {
    const res = await dash.fetch(url.toString(), {
      headers: { authorization: 'Bearer {{secrets.VERCEL_TOKEN}}' },
    });
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {{ deployments: object[] }} */
    const data = await res.json();
    deployments = data.deployments ?? [];
    const errors = deployments.filter((d) => stateOf(d) === 'ERROR').length;
    const building = deployments.filter((d) =>
      ['BUILDING', 'INITIALIZING'].includes(stateOf(d)),
    ).length;
    document.getElementById('summary').textContent = [
      `${deployments.length} deployments`,
      building ? `${building} building` : '',
      errors ? `${errors} failed` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    note.textContent = '';
    renderProjects();
    renderChart();
    renderList();
  } catch (err) {
    note.textContent = failure(err);
  }
}

onlyErrors.addEventListener('change', renderList);
dash.refresh(300, load);
dash.onProps(load);
