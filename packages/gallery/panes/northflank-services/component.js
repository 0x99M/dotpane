// Every 10 minutes: the services of a Northflank project with their build and deployment status.
// With no project set, the first project of the token's team is used (looked up once).
const API = 'https://api.northflank.com/v1';
const AUTH = { authorization: 'Bearer {{secrets.NORTHFLANK_TOKEN}}', accept: 'application/json' };
const BUILD = {
  SUCCESS: ['Built', 'ok'],
  FAILURE: ['Build failed', 'bad'],
  CRASHED: ['Build crashed', 'bad'],
  SUBMISSION_FAILURE: ['Build not submitted', 'bad'],
  ABORTED: ['Build aborted', 'off'],
};
const DEPLOY = {
  COMPLETED: ['Running', 'ok'],
  IN_PROGRESS: ['Deploying', 'warn'],
  PENDING: ['Pending', 'warn'],
  FAILED: ['Deploy failed', 'bad'],
};
const TYPES = { combined: 'Combined', build: 'Build', deployment: 'Deployment' };
const RANK = { bad: 3, warn: 2, ok: 1, off: 0 };

const list = document.getElementById('list');
const msg = document.getElementById('msg');
let project = { prop: null, id: '', name: '' };

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

function ago(value) {
  const t = Date.parse(String(value ?? ''));
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH });
  if (!res.ok) throw new Error(`Northflank answered ${res.status}. Check the token and project.`);
  return /** @type {Promise<any>} */ (res.json());
}

async function findProject(prop) {
  if (project.prop === prop && project.id) return project;
  if (prop) {
    project = { prop, id: prop, name: prop };
    return project;
  }
  const data = await get('/projects?per_page=100');
  const found = (Array.isArray(data?.data?.projects) ? data.data.projects : []).find((p) => p?.id);
  if (!found) throw new Error('This token sees no projects.');
  project = { prop, id: String(found.id), name: String(found.name ?? found.id) };
  return project;
}

/** Combine build and deployment status into one label and tone, the worse one winning. */
function stateOf(s) {
  const build = s.status?.build?.status;
  const deploy = s.status?.deployment;
  const step = String(build ?? '');
  const b = build
    ? (BUILD[build] ?? [
        `${step.slice(0, 1)}${step.slice(1).toLowerCase().replace('_', ' ')}`,
        'warn',
      ])
    : null;
  let d = deploy?.status ? (DEPLOY[deploy.status] ?? [String(deploy.status), 'off']) : null;
  if (d && deploy.status === 'IN_PROGRESS' && deploy.reason === 'SCALING') d = ['Scaling', 'warn'];
  const parts = [b, d].filter(Boolean);
  if (parts.length === 0) return { label: 'No status yet', tone: 'off', when: '' };
  const worst = parts.reduce((a, x) => (RANK[x[1]] > RANK[a[1]] ? x : a));
  const label = worst[1] === 'ok' ? (d ?? b)[0] : worst[0];
  const when = [s.status?.deployment?.lastTransitionTime, s.status?.build?.lastTransitionTime]
    .map((v) => String(v ?? ''))
    .sort()
    .pop();
  return { label, tone: worst[1], when };
}

function render(services) {
  const states = services.map(stateOf);
  const bad = states.filter((x) => x.tone === 'bad').length;
  document.getElementById('summary').textContent = [
    project.name,
    `${services.length} ${services.length === 1 ? 'service' : 'services'}`,
    bad ? `${bad} failing` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (services.length === 0)
    return list.replaceChildren(el('li', 'msg', 'No services in this project.'));
  list.replaceChildren(
    ...services.map((s, i) => {
      const st = states[i];
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = st.tone;
      li.append(
        dot,
        el('span', 'name', String(s.name ?? s.id)),
        el('span', 'side', [st.label, ago(st.when)].filter(Boolean).join(' · ')),
        el(
          'span',
          'sub',
          [
            TYPES[s.serviceType] ?? String(s.serviceType ?? ''),
            s.disabledCI ? 'CI off' : '',
            s.disabledCD ? 'CD off' : '',
            Array.isArray(s.tags) ? s.tags.join(', ') : '',
            String(s.description ?? ''),
          ]
            .filter(Boolean)
            .join(' · '),
        ),
      );
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  const prop = String(dash.props.project ?? '').trim();
  try {
    const p = await findProject(prop);
    const data = await get(`/projects/${encodeURIComponent(p.id)}/services?per_page=100`);
    const services = (Array.isArray(data?.data?.services) ? data.data.services : []).filter(
      (s) => s?.id,
    );
    services.sort((a, b) => RANK[stateOf(b).tone] - RANK[stateOf(a).tone]);
    render(services);
  } catch (err) {
    dash.log('Northflank call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your Northflank API token in settings.');
    show(err.code ? `Could not reach Northflank (${String(err.code)}).` : String(err.message));
  }
}

dash.refresh(600, load);
dash.onProps(load);
