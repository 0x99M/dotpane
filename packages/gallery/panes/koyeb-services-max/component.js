// Every 10 minutes: your Koyeb services and the last 20 deployments of the picked one, with a chart
// of how long each took to go live. Redeploy, pause and resume post to the API after a second click.
const API = 'https://app.koyeb.com/v1';
const AUTH = { authorization: 'Bearer {{secrets.KOYEB_TOKEN}}', accept: 'application/json' };
const STATUS = {
  HEALTHY: ['Healthy', 'ok'],
  STARTING: ['Starting', 'warn'],
  RESUMING: ['Resuming', 'warn'],
  PAUSING: ['Pausing', 'warn'],
  DELETING: ['Deleting', 'warn'],
  DEGRADED: ['Degraded', 'bad'],
  UNHEALTHY: ['Unhealthy', 'bad'],
  PAUSED: ['Paused', 'off'],
  DELETED: ['Deleted', 'off'],
};
const DEPLOY = {
  PENDING: ['Pending', 'warn'],
  PROVISIONING: ['Building', 'warn'],
  SCHEDULED: ['Scheduled', 'warn'],
  ALLOCATING: ['Allocating', 'warn'],
  STARTING: ['Starting', 'warn'],
  CANCELING: ['Canceling', 'warn'],
  STOPPING: ['Stopping', 'warn'],
  ERRORING: ['Erroring', 'bad'],
  HEALTHY: ['Healthy', 'ok'],
  DEGRADED: ['Degraded', 'bad'],
  UNHEALTHY: ['Unhealthy', 'bad'],
  ERROR: ['Error', 'bad'],
  CANCELED: ['Canceled', 'off'],
  STOPPED: ['Stopped', 'off'],
  STASHED: ['Stashed', 'off'],
  SLEEPING: ['Sleeping', 'info'],
};
const TYPES = { WEB: 'Web', WORKER: 'Worker', DATABASE: 'Database', SANDBOX: 'Sandbox' };
const SVG_NS = 'http://www.w3.org/2000/svg';

const picker = document.getElementById('picker');
const msg = document.getElementById('msg');
const note = document.getElementById('note');
const buttons = {
  redeploy: /** @type {HTMLButtonElement} */ (document.getElementById('redeploy')),
  pause: /** @type {HTMLButtonElement} */ (document.getElementById('pause')),
};
let services = [];
let picked = '';
let appNames = { at: 0, map: new Map() };
const history = new Map();

/** Marks a value that is private to the user, so a shared picture can blur it. */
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

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

function why(err) {
  dash.log('Koyeb call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Koyeb API token in settings.';
  return err.code ? `Could not reach Koyeb (${String(err.code)}).` : String(err.message);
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

/** Seconds from creation until the deployment went live, or null if it never did. */
function took(d) {
  const start = Date.parse(String(d?.created_at ?? ''));
  const end = Date.parse(String(d?.succeeded_at ?? ''));
  return Number.isFinite(start) && Number.isFinite(end) && end >= start
    ? (end - start) / 1000
    : null;
}

const span = (s) => (s >= 90 ? `${Math.round(s / 60)} min` : `${Math.round(s)} s`);
const statusOf = (d) => DEPLOY[d?.status] ?? [String(d?.status ?? 'Unknown'), 'off'];

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH });
  if (!res.ok) throw new Error(`Koyeb answered ${res.status}. Check the API token.`);
  return /** @type {Promise<any>} */ (res.json());
}

async function readApps() {
  if (Date.now() - appNames.at < 3600000) return;
  try {
    const data = await get('/apps?limit=100');
    const map = new Map();
    for (const a of Array.isArray(data?.apps) ? data.apps : []) if (a?.id) map.set(a.id, a.name);
    appNames = { at: Date.now(), map };
  } catch (err) {
    dash.log('Koyeb apps failed:', err.code ?? err.message);
  }
}

async function loadHistory(id, force) {
  const known = history.get(id);
  if (!force && known && Date.now() - known.at < 600000) return;
  try {
    const data = await get(`/deployments?service_id=${encodeURIComponent(id)}&limit=20`);
    const list = (Array.isArray(data?.deployments) ? data.deployments : []).filter((d) => d?.id);
    history.set(id, { at: Date.now(), list });
  } catch (err) {
    history.set(id, { at: Date.now(), list: [], error: why(err) });
  }
}

function chart(list) {
  const svg = document.getElementById('chart');
  const rows = list.filter((d) => took(d) !== null).reverse();
  const w = 300;
  const h = 60;
  const max = Math.max(...rows.map((d) => took(d)), 1);
  const bw = w / Math.max(rows.length, 1);
  const avg = rows.length ? rows.reduce((a, d) => a + took(d), 0) / rows.length : 0;
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute(
    'aria-label',
    rows.length ? `Time to go live of ${rows.length} deployments` : 'No live deployments',
  );
  document.getElementById('chart-label').textContent = rows.length
    ? `Time to go live · average ${span(avg)} · longest ${span(max)}`
    : 'Time to go live: no finished deployments yet';
  svg.replaceChildren(
    ...rows.map((d, i) => {
      const bar = document.createElementNS(SVG_NS, 'rect');
      const bh = Math.max((took(d) / max) * (h - 4), 2);
      bar.setAttribute('x', (i * bw + 1).toFixed(1));
      bar.setAttribute('width', Math.max(bw - 2, 1).toFixed(1));
      bar.setAttribute('y', (h - bh).toFixed(1));
      bar.setAttribute('height', bh.toFixed(1));
      bar.setAttribute('class', i === rows.length - 1 ? 'bar hi' : 'bar');
      const title = document.createElementNS(SVG_NS, 'title');
      title.textContent = `${statusOf(d)[0]} · ${span(took(d))} · ${ago(d.created_at)}`;
      bar.append(title);
      return bar;
    }),
  );
}

function renderDetail() {
  const s = services.find((x) => x.id === picked);
  if (!s) return;
  const data = history.get(s.id) ?? { list: [] };
  const [label, tone] = STATUS[s.status] ?? [String(s.status ?? 'Unknown'), 'off'];
  document.getElementById('dot').dataset.tone = tone;
  document.getElementById('name').textContent = String(s.name ?? s.id);
  const state = document.getElementById('state');
  state.textContent = label;
  state.dataset.tone = tone;
  const active = data.list.find((d) => d.id === s.active_deployment_id) ?? data.list[0];
  const def = active?.definition ?? {};
  document.getElementById('specs').textContent = [
    TYPES[s.type] ?? String(s.type ?? ''),
    appNames.map.get(s.app_id) ? `app ${String(appNames.map.get(s.app_id))}` : '',
    Array.isArray(def.regions) ? def.regions.join(', ') : '',
    String(def.instance_types?.[0]?.type ?? ''),
    def.git?.repository ? `${String(def.git.repository)}@${String(def.git.branch ?? '')}` : '',
    def.docker?.image ? String(def.docker.image) : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const problem = Array.isArray(s.messages) && tone === 'bad' ? String(s.messages[0] ?? '') : '';
  document.getElementById('problem').textContent = problem;
  const paused = s.status === 'PAUSED';
  buttons.redeploy.disabled = paused;
  buttons.redeploy.textContent = 'Redeploy';
  buttons.pause.textContent = paused ? 'Resume' : 'Pause';
  for (const b of Object.values(buttons)) b.dataset.armed = 'false';
  chart(data.list);
  const box = document.getElementById('deploys');
  if (data.error) return box.replaceChildren(el('li', 'msg', data.error));
  if (data.list.length === 0) return box.replaceChildren(el('li', 'msg', 'No deployments yet.'));
  box.replaceChildren(
    ...data.list.map((d) => {
      const [l, t] = statusOf(d);
      const git = d.metadata?.trigger?.git ?? {};
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = t;
      li.append(
        dot,
        priv(
          el(
            'span',
            'name',
            String(git.message ?? '').split('\n')[0] || `Version ${String(d.version ?? '')}`,
          ),
        ),
        el('span', 'side', ago(d.created_at)),
        el(
          'span',
          'sub',
          [
            d.id === s.active_deployment_id ? 'Active' : l,
            git.sha ? String(git.sha).slice(0, 7) : '',
            git.sender_username ? `by ${String(git.sender_username)}` : '',
            took(d) !== null ? span(took(d)) : '',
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
  const bad = services.filter((s) => STATUS[s.status]?.[1] === 'bad').length;
  document.getElementById('summary').textContent = [
    `${services.length} ${services.length === 1 ? 'service' : 'services'}`,
    bad ? `${bad} unhealthy` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (services.length === 0) {
    document.getElementById('name').textContent = 'No services on this account';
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
      dot.dataset.tone = STATUS[s.status]?.[1] ?? 'off';
      button.append(
        dot,
        priv(el('span', 'name', String(s.name ?? s.id))),
        el('span', 'side', TYPES[s.type] ?? ''),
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
  const paused = s.status === 'PAUSED';
  const verb = kind === 'redeploy' ? 'redeploy' : paused ? 'resume' : 'pause';
  if (button.dataset.armed !== 'true') {
    for (const b of Object.values(buttons)) b.dataset.armed = 'false';
    button.dataset.armed = 'true';
    button.textContent = `Click again to ${verb}`;
    return;
  }
  button.disabled = true;
  button.textContent = 'Sending…';
  try {
    const res = await dash.fetch(`${API}/services/${encodeURIComponent(s.id)}/${verb}`, {
      method: 'POST',
      headers: { ...AUTH, 'content-type': 'application/json' },
      body: '{}',
    });
    note.textContent = res.ok
      ? `${verb[0].toUpperCase()}${verb.slice(1)} requested for ${String(s.name)}.`
      : `Koyeb answered ${res.status}. The token may not allow this.`;
    if (res.ok) {
      if (verb === 'pause') s.status = 'PAUSING';
      if (verb === 'resume') s.status = 'RESUMING';
      await loadHistory(s.id, true);
    }
  } catch (err) {
    note.textContent = why(err);
  }
  button.disabled = false;
  render();
}

for (const kind of /** @type {const} */ (['redeploy', 'pause']))
  buttons[kind].addEventListener('click', () => act(kind));

async function load() {
  msg.hidden = true;
  try {
    const [data] = await Promise.all([get('/services?limit=100'), readApps()]);
    services = (Array.isArray(data?.services) ? data.services : []).filter((s) => s?.id);
    services.sort((a, b) => String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')));
    if (!services.some((s) => s.id === picked)) picked = services[0]?.id ?? '';
    if (picked) await loadHistory(picked, true);
    render();
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(600, load);
dash.onProps(load);
