// Every 10 minutes: your Koyeb services with their status, type and app. App names are read
// once an hour, since they rarely change.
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
const TYPES = { WEB: 'Web', WORKER: 'Worker', DATABASE: 'Database', SANDBOX: 'Sandbox' };

const list = document.getElementById('list');
const msg = document.getElementById('msg');
let appNames = { at: 0, map: new Map() };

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

function render(services) {
  const bad = services.filter((s) => STATUS[s.status]?.[1] === 'bad').length;
  const paused = services.filter((s) => s.status === 'PAUSED').length;
  document.getElementById('summary').textContent = [
    `${services.length} ${services.length === 1 ? 'service' : 'services'}`,
    bad ? `${bad} unhealthy` : '',
    paused ? `${paused} paused` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (services.length === 0)
    return list.replaceChildren(el('li', 'msg', 'No services on this account.'));
  list.replaceChildren(
    ...services.map((s) => {
      const [label, tone] = STATUS[s.status] ?? [String(s.status ?? 'Unknown'), 'off'];
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = tone;
      const message = Array.isArray(s.messages) ? String(s.messages[0] ?? '') : '';
      li.append(
        dot,
        priv(el('span', 'name', String(s.name ?? s.id))),
        el('span', 'side', [label, ago(s.updated_at)].filter(Boolean).join(' · ')),
        el(
          'span',
          'sub',
          [
            TYPES[s.type] ?? String(s.type ?? ''),
            appNames.map.get(s.app_id) ? `app ${String(appNames.map.get(s.app_id))}` : '',
            tone === 'bad' ? message : '',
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
  try {
    const [data] = await Promise.all([get('/services?limit=100'), readApps()]);
    const services = (Array.isArray(data?.services) ? data.services : []).filter((s) => s?.id);
    services.sort((a, b) => String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')));
    render(services);
  } catch (err) {
    dash.log('Koyeb call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND') return show('Add your Koyeb API token in settings.');
    show(err.code ? `Could not reach Koyeb (${String(err.code)}).` : String(err.message));
  }
}

dash.refresh(600, load);
dash.onProps(load);
