// Every 10 minutes: your Render services. The latest deploy of the five most recently changed
// services is read again every 30 minutes, or on every refresh while it is still running.
const API = 'https://api.render.com/v1';
const AUTH = { authorization: 'Bearer {{secrets.RENDER_TOKEN}}', accept: 'application/json' };
const DEPLOY = {
  live: ['Live', 'ok'],
  created: ['Queued', 'warn'],
  queued: ['Queued', 'warn'],
  build_in_progress: ['Building', 'warn'],
  update_in_progress: ['Deploying', 'warn'],
  pre_deploy_in_progress: ['Pre-deploy', 'warn'],
  build_failed: ['Build failed', 'bad'],
  update_failed: ['Deploy failed', 'bad'],
  pre_deploy_failed: ['Pre-deploy failed', 'bad'],
  canceled: ['Canceled', 'off'],
  deactivated: ['Replaced', 'off'],
};
const TYPES = {
  web_service: 'Web service',
  static_site: 'Static site',
  private_service: 'Private service',
  background_worker: 'Worker',
  cron_job: 'Cron job',
};
const WATCH = 5;

const list = document.getElementById('list');
const msg = document.getElementById('msg');
const deploys = new Map();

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
  if (!res.ok) throw new Error(`Render answered ${res.status}. Check the API key.`);
  return /** @type {Promise<any>} */ (res.json());
}

async function latestDeploy(id) {
  const known = deploys.get(id);
  const busy = known && DEPLOY[known.deploy?.status]?.[1] === 'warn';
  if (known && !busy && Date.now() - known.at < 1800000) return;
  try {
    const data = await get(`/services/${encodeURIComponent(id)}/deploys?limit=1`);
    deploys.set(id, { at: Date.now(), deploy: Array.isArray(data) ? data[0]?.deploy : undefined });
  } catch (err) {
    dash.log('Render deploys failed:', err.code ?? err.message);
  }
}

function render(services) {
  const known = services.map((s) => deploys.get(s.id)?.deploy).filter(Boolean);
  const failing = known.filter((d) => DEPLOY[d.status]?.[1] === 'bad').length;
  const suspended = services.filter((s) => s.suspended === 'suspended').length;
  document.getElementById('summary').textContent = [
    `${services.length} ${services.length === 1 ? 'service' : 'services'}`,
    failing ? `${failing} failed` : '',
    suspended ? `${suspended} suspended` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (services.length === 0)
    return list.replaceChildren(el('li', 'msg', 'No services on this account.'));
  list.replaceChildren(
    ...services.map((s) => {
      const deploy = deploys.get(s.id)?.deploy;
      let [label, tone] = deploy
        ? (DEPLOY[deploy.status] ?? [String(deploy.status), 'off'])
        : ['', 'off'];
      if (s.suspended === 'suspended') [label, tone] = ['Suspended', 'off'];
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = tone;
      const when = deploy ? ago(deploy.finishedAt ?? deploy.createdAt) : '';
      li.append(
        dot,
        el('span', 'name', String(s.name ?? s.id)),
        el('span', 'side', [label, when].filter(Boolean).join(' · ') || TYPES[s.type] || ''),
      );
      const commit = String(deploy?.commit?.message ?? '').split('\n')[0];
      const parts = [
        TYPES[s.type] ?? String(s.type ?? ''),
        String(s.serviceDetails?.region ?? ''),
        String(s.serviceDetails?.plan ?? ''),
        commit ? `“${commit}”` : '',
      ];
      li.append(el('span', 'sub', parts.filter(Boolean).join(' · ')));
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  try {
    const data = await get('/services?limit=100&includePreviews=false');
    const services = (Array.isArray(data) ? data : [])
      .map((row) => row?.service)
      .filter((s) => s?.id);
    services.sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')));
    await Promise.all(
      services
        .filter((s) => s.suspended !== 'suspended')
        .slice(0, WATCH)
        .map((s) => latestDeploy(s.id)),
    );
    render(services);
  } catch (err) {
    dash.log('Render call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND') return show('Add your Render API key in settings.');
    show(err.code ? `Could not reach Render (${String(err.code)}).` : String(err.message));
  }
}

dash.refresh(600, load);
dash.onProps(load);
