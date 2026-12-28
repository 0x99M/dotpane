// Every 10 minutes: your online ngrok agents and endpoints; reserved domains once an hour. Each
// agent can be restarted or stopped through the API after a second click.
const API = 'https://api.ngrok.com';
const AUTH = {
  authorization: 'Bearer {{secrets.NGROK_API_KEY}}',
  'ngrok-version': '2',
  accept: 'application/json',
};
const TYPES = { ephemeral: 'Agent', agent: 'Agent', edge: 'Edge', cloud: 'Cloud' };

const list = document.getElementById('list');
const msg = document.getElementById('msg');
const note = document.getElementById('note');
let tab = 'agents';
let sessions = [];
let endpoints = [];
let domains = { at: 0, rows: [] };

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
  dash.log('ngrok call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your ngrok API key in settings.';
  return err.code ? `Could not reach ngrok (${String(err.code)}).` : String(err.message);
}

function since(value) {
  const t = Date.parse(String(value ?? ''));
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'up just now';
  if (s < 3600) return `up ${Math.floor(s / 60)} min`;
  if (s < 86400) return `up ${Math.floor(s / 3600)} h`;
  return `up ${Math.floor(s / 86400)} d`;
}

function until(value) {
  const t = Date.parse(String(value ?? ''));
  if (!Number.isFinite(t)) return '';
  const d = Math.round((t - Date.now()) / 86400000);
  return d < 0 ? 'certificate expired' : `certificate renews in ${d} d`;
}

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH });
  if (!res.ok) throw new Error(`ngrok answered ${res.status}. Check the API key.`);
  return /** @type {Promise<any>} */ (res.json());
}

async function readDomains() {
  if (Date.now() - domains.at < 3600000) return;
  try {
    const data = await get('/reserved_domains?limit=100');
    domains = {
      at: Date.now(),
      rows: (Array.isArray(data?.reserved_domains) ? data.reserved_domains : []).filter(
        (d) => d?.id,
      ),
    };
  } catch (err) {
    dash.log('ngrok domains failed:', err.code ?? err.message);
  }
}

const urlOf = (e) => String(e.url ?? e.public_url ?? e.hostport ?? '').replace(/^https:\/\//u, '');

function agentRow(s) {
  const served = endpoints.filter((e) => e.tunnel_session?.id === s.id);
  const li = el('li');
  const dot = el('span', 'dot');
  dot.dataset.tone = 'ok';
  const actions = el('span', 'row-actions');
  for (const kind of ['restart', 'stop']) {
    const b = /** @type {HTMLButtonElement} */ (
      el('button', 'act', kind === 'restart' ? 'Restart' : 'Stop')
    );
    b.type = 'button';
    b.addEventListener('click', () => act(s, kind, b));
    actions.append(b);
  }
  li.append(
    dot,
    el('span', 'name', [String(s.os ?? 'agent'), String(s.ip ?? '')].filter(Boolean).join(' · ')),
    el('span', 'side', since(s.started_at)),
    el(
      'span',
      'sub',
      [
        s.agent_version ? `agent ${String(s.agent_version)}` : '',
        String(s.region ?? ''),
        String(s.metadata ?? ''),
        served.length ? served.map(urlOf).join(', ') : 'no endpoints',
      ]
        .filter(Boolean)
        .join(' · '),
    ),
    actions,
  );
  return li;
}

function endpointRow(e) {
  const li = el('li');
  const dot = el('span', 'dot');
  dot.dataset.tone = e.type === 'cloud' ? 'info' : 'ok';
  li.append(
    dot,
    el('span', 'name', urlOf(e)),
    el('span', 'side', since(e.created_at)),
    el(
      'span',
      'sub',
      [
        TYPES[e.type] ?? String(e.type ?? ''),
        e.upstream_url ? `→ ${String(e.upstream_url)}` : '',
        e.traffic_policy ? 'traffic policy' : '',
        String(e.region ?? ''),
        String(e.name || e.description || e.metadata || ''),
      ]
        .filter(Boolean)
        .join(' · '),
    ),
  );
  return li;
}

function domainRow(d) {
  const online = endpoints.some(
    (e) => e.host === d.domain || urlOf(e).startsWith(String(d.domain)),
  );
  const li = el('li');
  const dot = el('span', 'dot');
  dot.dataset.tone = online ? 'ok' : 'off';
  li.append(
    dot,
    el('span', 'name', String(d.domain ?? d.id)),
    el('span', 'side', online ? 'online' : 'idle'),
    el(
      'span',
      'sub',
      [
        d.cname_target ? `CNAME ${String(d.cname_target)}` : '',
        d.certificate_management_status?.renews_at
          ? until(d.certificate_management_status.renews_at)
          : '',
        String(d.region ?? ''),
        String(d.description ?? ''),
      ]
        .filter(Boolean)
        .join(' · '),
    ),
  );
  return li;
}

function render() {
  document.getElementById('summary').textContent = [
    `${sessions.length} ${sessions.length === 1 ? 'agent' : 'agents'}`,
    `${endpoints.length} ${endpoints.length === 1 ? 'endpoint' : 'endpoints'}`,
    `${domains.rows.length} ${domains.rows.length === 1 ? 'domain' : 'domains'}`,
  ].join(' · ');
  for (const b of document.querySelectorAll('#tabs button'))
    b.setAttribute('aria-selected', String(b.getAttribute('data-tab') === tab));
  const rows =
    tab === 'agents'
      ? sessions.map(agentRow)
      : tab === 'endpoints'
        ? endpoints.map(endpointRow)
        : domains.rows.map(domainRow);
  const empty = {
    agents: 'No agents are online.',
    endpoints: 'No endpoints are online.',
    domains: 'No reserved domains.',
  };
  list.replaceChildren(...(rows.length ? rows : [el('li', 'msg', empty[tab])]));
}

async function act(s, kind, button) {
  if (button.dataset.armed !== 'true') {
    for (const b of list.querySelectorAll('button')) b.dataset.armed = 'false';
    button.dataset.armed = 'true';
    button.textContent = `Click again to ${kind}`;
    return;
  }
  button.disabled = true;
  button.textContent = 'Sending…';
  try {
    const res = await dash.fetch(`${API}/tunnel_sessions/${encodeURIComponent(s.id)}/${kind}`, {
      method: 'POST',
      headers: { ...AUTH, 'content-type': 'application/json' },
      body: '{}',
    });
    note.textContent = res.ok
      ? `${kind === 'restart' ? 'Restart' : 'Stop'} sent to the agent on ${String(s.os ?? '')} ${String(s.ip ?? '')}.`
      : `ngrok answered ${res.status}. The agent may not allow remote ${kind}.`;
  } catch (err) {
    note.textContent = why(err);
  }
  render();
}

for (const b of document.querySelectorAll('#tabs button'))
  b.addEventListener('click', () => {
    tab = b.getAttribute('data-tab') ?? 'agents';
    render();
  });

async function load() {
  msg.hidden = true;
  try {
    const [s, e] = await Promise.all([
      get('/tunnel_sessions?limit=100'),
      get('/endpoints?limit=100'),
      readDomains(),
    ]);
    sessions = (Array.isArray(s?.tunnel_sessions) ? s.tunnel_sessions : []).filter((x) => x?.id);
    endpoints = (Array.isArray(e?.endpoints) ? e.endpoints : []).filter((x) => x?.id);
    sessions.sort((a, b) => String(b.started_at ?? '').localeCompare(String(a.started_at ?? '')));
    endpoints.sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
    render();
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(600, load);
dash.onProps(load);
