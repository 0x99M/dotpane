// Every 10 minutes: your Heroku apps. The dynos of the six most recently released apps are read
// again every 30 minutes, or on every refresh while one of them is starting or crashed.
const API = 'https://api.heroku.com';
const AUTH = {
  authorization: 'Bearer {{secrets.HEROKU_TOKEN}}',
  accept: 'application/vnd.heroku+json; version=3',
};
const STATES = {
  up: ['up', 'ok'],
  starting: ['starting', 'warn'],
  crashed: ['crashed', 'bad'],
  idle: ['asleep', 'info'],
  down: ['down', 'off'],
};
const ORDER = ['crashed', 'starting', 'up', 'idle', 'down'];
const WATCH = 6;

const list = document.getElementById('list');
const msg = document.getElementById('msg');
const dynos = new Map();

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
  if (!res.ok) throw new Error(`Heroku answered ${res.status}. Check the API key.`);
  return /** @type {Promise<any>} */ (res.json());
}

/** The worst state among the dynos sets the tone: crashed, starting, up, asleep, down. */
function summarize(rows) {
  if (!rows) return { label: '', tone: 'off' };
  if (rows.length === 0) return { label: 'No dynos running', tone: 'off' };
  const counts = {};
  for (const d of rows) {
    const state = STATES[d?.state] ? d.state : 'down';
    counts[state] = (counts[state] ?? 0) + 1;
  }
  const worst = ORDER.find((s) => counts[s]) ?? 'down';
  const label = ORDER.filter((s) => counts[s])
    .map((s) => `${counts[s]} ${STATES[s][0]}`)
    .join(' · ');
  return { label, tone: STATES[worst][1] };
}

async function readDynos(name) {
  const known = dynos.get(name);
  const tone = summarize(known?.rows).tone;
  if (known && tone !== 'bad' && tone !== 'warn' && Date.now() - known.at < 1800000) return;
  try {
    const data = await get(`/apps/${encodeURIComponent(name)}/dynos`);
    dynos.set(name, { at: Date.now(), rows: Array.isArray(data) ? data : [] });
  } catch (err) {
    dash.log('Heroku dynos failed:', err.code ?? err.message);
  }
}

function render(apps) {
  const crashed = apps.filter((a) => summarize(dynos.get(a.name)?.rows).tone === 'bad').length;
  document.getElementById('summary').textContent = [
    `${apps.length} ${apps.length === 1 ? 'app' : 'apps'}`,
    crashed ? `${crashed} crashed` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (apps.length === 0) return list.replaceChildren(el('li', 'msg', 'No apps on this account.'));
  list.replaceChildren(
    ...apps.map((a) => {
      const state = summarize(dynos.get(a.name)?.rows);
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = a.maintenance ? 'warn' : state.tone;
      const released = ago(a.released_at);
      li.append(
        dot,
        priv(el('span', 'name', String(a.name))),
        el('span', 'side', a.maintenance ? 'Maintenance' : state.label),
        el(
          'span',
          'sub',
          [
            String(a.region?.name ?? '').toUpperCase(),
            String(a.stack?.name ?? ''),
            a.team?.name ? `team ${String(a.team.name)}` : '',
            released ? `released ${released}` : '',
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
    const data = await get('/apps');
    const apps = (Array.isArray(data) ? data : []).filter((a) => a?.name);
    const when = (a) => String(a.released_at ?? a.updated_at ?? '');
    apps.sort((a, b) => when(b).localeCompare(when(a)));
    await Promise.all(apps.slice(0, WATCH).map((a) => readDynos(a.name)));
    render(apps);
  } catch (err) {
    dash.log('Heroku call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND') return show('Add your Heroku API key in settings.');
    show(err.code ? `Could not reach Heroku (${String(err.code)}).` : String(err.message));
  }
}

dash.refresh(600, load);
dash.onProps(load);
