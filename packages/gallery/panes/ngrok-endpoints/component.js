// Every 10 minutes: the endpoints online on your ngrok account, with their public URL, where they
// forward to, region and how long they have been up.
const API = 'https://api.ngrok.com';
const AUTH = {
  authorization: 'Bearer {{secrets.NGROK_API_KEY}}',
  'ngrok-version': '2',
  accept: 'application/json',
};
const TYPES = { ephemeral: 'Agent', agent: 'Agent', edge: 'Edge', cloud: 'Cloud' };

const list = document.getElementById('list');
const msg = document.getElementById('msg');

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

function since(value) {
  const t = Date.parse(String(value ?? ''));
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'up just now';
  if (s < 3600) return `up ${Math.floor(s / 60)} min`;
  if (s < 86400) return `up ${Math.floor(s / 3600)} h`;
  return `up ${Math.floor(s / 86400)} d`;
}

function render(endpoints) {
  const cloud = endpoints.filter((e) => e.type === 'cloud').length;
  document.getElementById('summary').textContent = [
    `${endpoints.length - cloud} online`,
    cloud ? `${cloud} cloud` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (endpoints.length === 0)
    return list.replaceChildren(
      el('li', 'msg', 'No endpoints are online. Start an agent to see one here.'),
    );
  list.replaceChildren(
    ...endpoints.map((e) => {
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = e.type === 'cloud' ? 'info' : 'ok';
      const url = String(e.url ?? e.public_url ?? e.hostport ?? '');
      li.append(
        dot,
        el('span', 'name', url.replace(/^https:\/\//u, '')),
        el('span', 'side', since(e.created_at)),
        el(
          'span',
          'sub',
          [
            TYPES[e.type] ?? String(e.type ?? ''),
            e.upstream_url ? `→ ${String(e.upstream_url)}` : '',
            String(e.region ?? ''),
            String(e.name || e.description || e.metadata || ''),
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
    const res = await dash.fetch(`${API}/endpoints?limit=100`, { headers: AUTH });
    if (!res.ok) return show(`ngrok answered ${res.status}. Check the API key.`);
    const data = /** @type {any} */ (await res.json());
    const endpoints = (Array.isArray(data?.endpoints) ? data.endpoints : []).filter((e) => e?.id);
    endpoints.sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
    render(endpoints);
  } catch (err) {
    dash.log('ngrok call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND') return show('Add your ngrok API key in settings.');
    show(err.code ? `Could not reach ngrok (${String(err.code)}).` : String(err.message));
  }
}

dash.refresh(600, load);
dash.onProps(load);
