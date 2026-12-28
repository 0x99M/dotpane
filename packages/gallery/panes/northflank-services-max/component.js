// Every 10 minutes: the services of a Northflank project and the last 20 builds of the picked one,
// with a chart of build times. Restart and Build post to the API after a second click.
const API = 'https://api.northflank.com/v1';
const AUTH = { authorization: 'Bearer {{secrets.NORTHFLANK_TOKEN}}', accept: 'application/json' };
const BUILD = {
  SUCCESS: ['Built', 'ok'],
  FAILURE: ['Failed', 'bad'],
  CRASHED: ['Crashed', 'bad'],
  SUBMISSION_FAILURE: ['Not submitted', 'bad'],
  ABORTED: ['Aborted', 'off'],
};
const DEPLOY = {
  COMPLETED: ['Running', 'ok'],
  IN_PROGRESS: ['Deploying', 'warn'],
  PENDING: ['Pending', 'warn'],
  FAILED: ['Deploy failed', 'bad'],
};
const TYPES = { combined: 'Combined', build: 'Build', deployment: 'Deployment' };
const RANK = { bad: 3, warn: 2, ok: 1, off: 0 };
const SVG_NS = 'http://www.w3.org/2000/svg';

const picker = document.getElementById('picker');
const msg = document.getElementById('msg');
const note = document.getElementById('note');
const buttons = {
  restart: /** @type {HTMLButtonElement} */ (document.getElementById('restart')),
  build: /** @type {HTMLButtonElement} */ (document.getElementById('build')),
};
let project = { prop: null, id: '', name: '' };
let services = [];
let picked = '';
const history = new Map();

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

function why(err) {
  dash.log('Northflank call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Northflank API token in settings.';
  return err.code ? `Could not reach Northflank (${String(err.code)}).` : String(err.message);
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

/** Seconds a build took: createdAt is ISO, buildConcludedAt Unix seconds. */
function took(b) {
  const start = Date.parse(String(b?.createdAt ?? ''));
  const end = Number(b?.buildConcludedAt) * 1000;
  return Number.isFinite(start) && end > start ? (end - start) / 1000 : null;
}

const span = (s) => (s >= 90 ? `${Math.round(s / 60)} min` : `${Math.round(s)} s`);
const cap = (s) => `${s.slice(0, 1)}${s.slice(1).toLowerCase().replace('_', ' ')}`;
const buildOf = (b) => BUILD[b?.status] ?? [cap(String(b?.status ?? 'Queued')), 'warn'];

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

function stateOf(s) {
  const build = s.status?.build?.status;
  const deploy = s.status?.deployment?.status;
  const b = build ? buildOf({ status: build }) : null;
  const d = deploy ? (DEPLOY[deploy] ?? [String(deploy), 'off']) : null;
  const parts = [b, d].filter(Boolean);
  if (parts.length === 0) return ['No status yet', 'off'];
  const worst = parts.reduce((a, x) => (RANK[x[1]] > RANK[a[1]] ? x : a));
  return worst[1] === 'ok' ? (d ?? b) : worst;
}

async function loadHistory(id, force) {
  const known = history.get(id);
  if (!force && known && Date.now() - known.at < 600000) return;
  const s = services.find((x) => x.id === id);
  if (s?.serviceType === 'deployment') return history.set(id, { at: Date.now(), list: [] });
  try {
    const data = await get(
      `/projects/${encodeURIComponent(project.id)}/services/${encodeURIComponent(id)}/build?per_page=20`,
    );
    const list = (Array.isArray(data?.data?.builds) ? data.data.builds : []).filter((b) => b?.id);
    history.set(id, { at: Date.now(), list });
  } catch (err) {
    history.set(id, { at: Date.now(), list: [], error: why(err) });
  }
}

function chart(list) {
  const svg = document.getElementById('chart');
  const rows = list.filter((b) => took(b) !== null).reverse();
  const w = 300;
  const h = 60;
  const max = Math.max(...rows.map((b) => took(b)), 1);
  const bw = w / Math.max(rows.length, 1);
  const avg = rows.length ? rows.reduce((a, b) => a + took(b), 0) / rows.length : 0;
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute(
    'aria-label',
    rows.length ? `Time of the last ${rows.length} builds, average ${span(avg)}` : 'No builds',
  );
  document.getElementById('chart-label').textContent = rows.length
    ? `Build time · average ${span(avg)} · longest ${span(max)}`
    : 'Build time: no finished builds';
  svg.replaceChildren(
    ...rows.map((b, i) => {
      const bar = document.createElementNS(SVG_NS, 'rect');
      const bh = Math.max((took(b) / max) * (h - 4), 2);
      bar.setAttribute('x', (i * bw + 1).toFixed(1));
      bar.setAttribute('width', Math.max(bw - 2, 1).toFixed(1));
      bar.setAttribute('y', (h - bh).toFixed(1));
      bar.setAttribute('height', bh.toFixed(1));
      const tone = buildOf(b)[1];
      bar.setAttribute(
        'class',
        tone === 'bad' ? 'bar bad' : i === rows.length - 1 ? 'bar hi' : 'bar',
      );
      const title = document.createElementNS(SVG_NS, 'title');
      title.textContent = `${buildOf(b)[0]} · ${span(took(b))} · ${ago(b.createdAt)}`;
      bar.append(title);
      return bar;
    }),
  );
}

function renderDetail() {
  const s = services.find((x) => x.id === picked);
  if (!s) return;
  const data = history.get(s.id) ?? { list: [] };
  const [label, tone] = stateOf(s);
  document.getElementById('dot').dataset.tone = tone;
  document.getElementById('name').textContent = String(s.name ?? s.id);
  const state = document.getElementById('state');
  state.textContent = label;
  state.dataset.tone = tone;
  const deploy = s.status?.deployment;
  document.getElementById('specs').textContent = [
    TYPES[s.serviceType] ?? String(s.serviceType ?? ''),
    s.status?.build?.status
      ? `build ${buildOf({ status: s.status.build.status })[0].toLowerCase()}`
      : '',
    deploy?.status ? `deployment ${String(deploy.status).toLowerCase().replace('_', ' ')}` : '',
    deploy?.reason ? String(deploy.reason).toLowerCase() : '',
    s.disabledCI ? 'CI off' : 'CI on',
    s.serviceType !== 'build' ? (s.disabledCD ? 'CD off' : 'CD on') : '',
    Array.isArray(s.tags) && s.tags.length ? s.tags.join(', ') : '',
  ]
    .filter(Boolean)
    .join(' · ');
  buttons.restart.hidden = s.serviceType === 'build';
  buttons.build.hidden = s.serviceType === 'deployment';
  buttons.restart.textContent = 'Restart';
  buttons.build.textContent = data.list[0]?.branch
    ? `Build ${String(data.list[0].branch)}`
    : 'Build latest';
  for (const b of Object.values(buttons)) b.dataset.armed = 'false';
  chart(data.list);
  const box = document.getElementById('builds');
  if (data.error) return box.replaceChildren(el('li', 'msg', data.error));
  if (data.list.length === 0)
    return box.replaceChildren(
      el(
        'li',
        'msg',
        s.serviceType === 'deployment'
          ? 'This service deploys an image; it has no builds.'
          : 'No builds yet.',
      ),
    );
  box.replaceChildren(
    ...data.list.map((b) => {
      const [l, t] = buildOf(b);
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = t;
      li.append(
        dot,
        el('span', 'name', String(b.message ?? '').split('\n')[0] || l),
        el('span', 'side', ago(b.createdAt)),
        el(
          'span',
          'sub',
          [
            l,
            b.branch ? String(b.branch) : '',
            b.sha ? String(b.sha).slice(0, 7) : '',
            took(b) !== null ? span(took(b)) : '',
          ]
            .filter(Boolean)
            .join(' · '),
        ),
      );
      return li;
    }),
  );
}

function render() {
  const bad = services.filter((s) => stateOf(s)[1] === 'bad').length;
  document.getElementById('summary').textContent = [
    project.name,
    `${services.length} ${services.length === 1 ? 'service' : 'services'}`,
    bad ? `${bad} failing` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (services.length === 0) {
    document.getElementById('name').textContent = 'No services in this project';
    for (const b of Object.values(buttons)) b.hidden = true;
    return;
  }
  picker.replaceChildren(
    ...services.map((s) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(s.id === picked));
      const dot = el('span', 'dot');
      dot.dataset.tone = stateOf(s)[1];
      button.append(
        dot,
        el('span', 'name', String(s.name ?? s.id)),
        el('span', 'side', TYPES[s.serviceType] ?? ''),
      );
      button.addEventListener('click', async () => {
        picked = s.id;
        note.textContent = '';
        render();
        await loadHistory(s.id, false);
        render();
      });
      li.append(button);
      return li;
    }),
  );
  renderDetail();
}

async function act(kind) {
  const s = services.find((x) => x.id === picked);
  const button = buttons[kind];
  if (!s) return;
  const branch = String(history.get(s.id)?.list?.[0]?.branch ?? '');
  if (button.dataset.armed !== 'true') {
    for (const b of Object.values(buttons)) b.dataset.armed = 'false';
    button.dataset.armed = 'true';
    button.textContent = kind === 'restart' ? 'Click again to restart' : 'Click again to build';
    return;
  }
  button.disabled = true;
  button.textContent = 'Sending…';
  const path = `${API}/projects/${encodeURIComponent(project.id)}/services/${encodeURIComponent(s.id)}`;
  try {
    const res = await dash.fetch(`${path}/${kind}`, {
      method: 'POST',
      headers: { ...AUTH, 'content-type': 'application/json' },
      body: kind === 'build' && branch ? JSON.stringify({ branch }) : '{}',
    });
    note.textContent = res.ok
      ? kind === 'restart'
        ? `Restart requested for ${String(s.name)}.`
        : `Build started for ${String(s.name)}${branch ? ` on ${branch}` : ''}.`
      : `Northflank answered ${res.status}. The token may not allow this.`;
    if (res.ok && kind === 'build') await loadHistory(s.id, true);
  } catch (err) {
    note.textContent = why(err);
  }
  button.disabled = false;
  render();
}

for (const kind of /** @type {const} */ (['restart', 'build']))
  buttons[kind].addEventListener('click', () => act(kind));

async function load() {
  msg.hidden = true;
  const prop = String(dash.props.project ?? '').trim();
  try {
    const p = await findProject(prop);
    const data = await get(`/projects/${encodeURIComponent(p.id)}/services?per_page=100`);
    services = (Array.isArray(data?.data?.services) ? data.data.services : []).filter((s) => s?.id);
    services.sort((a, b) => RANK[stateOf(b)[1]] - RANK[stateOf(a)[1]]);
    if (!services.some((s) => s.id === picked))
      picked = (services.find((s) => s.serviceType !== 'deployment') ?? services[0])?.id ?? '';
    if (picked) await loadHistory(picked, true);
    render();
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(600, load);
dash.onProps(load);
