// Finds your BugSnag project once an hour, then every 5 minutes lists its open errors from the Data
// Access API: class, message, context, events, users and when each was last seen.
const HOSTS = {
  'app.bugsnag.com': 'api.bugsnag.com',
  'app.bugsnag.smartbear.com': 'api.bugsnag.smartbear.com',
};
const SORTS = { 'Last seen': 'last_seen', Events: 'events', Users: 'users' };
const TONES = { error: 'bad', warning: 'warn', info: 'info' };
const AUTH = {
  authorization: 'token {{secrets.BUGSNAG_TOKEN}}',
  'x-version': '2',
  accept: 'application/json',
};

const list = document.getElementById('list');
const msg = document.getElementById('msg');
let found = { key: '', at: 0, project: null };

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (['name', 'sub'].includes(className)) node.dataset.dashPrivate = '';
  if (text !== undefined) node.textContent = text;
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

function ago(iso) {
  const t = Date.parse(String(iso ?? ''));
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

const num = (n) => (Number(n) || 0).toLocaleString();
const host = () => HOSTS[String(dash.props.region)] ?? 'api.bugsnag.com';

async function call(path, cache) {
  const res = await dash.fetch(`https://${host()}${path}`, { headers: AUTH, cache });
  if (res.status === 401) throw new Error('BugSnag answered 401. Check the auth token.');
  if (res.status === 429) throw new Error('BugSnag is rate limiting. It will retry shortly.');
  if (!res.ok) throw new Error(`BugSnag answered ${res.status}.`);
  return res;
}

async function findProject() {
  const want = String(dash.props.project ?? '').trim();
  const key = `${host()}|${want.toLowerCase()}`;
  if (found.project && found.key === key && Date.now() - found.at < 3600000) return found.project;
  const orgs = /** @type {any} */ (
    await (await call('/user/organizations?per_page=10', 3600)).json()
  );
  for (const org of Array.isArray(orgs) ? orgs : []) {
    if (!org?.id) continue;
    const q = want && !/^[0-9a-f]{24}$/u.test(want) ? `&q=${encodeURIComponent(want)}` : '';
    const res = await call(
      `/organizations/${encodeURIComponent(org.id)}/projects?per_page=100&sort=name&direction=asc${q}`,
      3600,
    );
    const projects = /** @type {any} */ (await res.json());
    const all = (Array.isArray(projects) ? projects : []).filter((p) => p && p.id);
    const hit = want
      ? (all.find((p) => p.id === want || String(p.name).toLowerCase() === want.toLowerCase()) ??
        all.find((p) => String(p.name).toLowerCase().includes(want.toLowerCase())))
      : all[0];
    if (hit) {
      found = { key, at: Date.now(), project: hit };
      return hit;
    }
  }
  return null;
}

function render(project, errors, total) {
  document.getElementById('title').textContent = String(project.name ?? 'BugSnag errors');
  document.getElementById('summary').textContent = `${num(total)} open`;
  if (errors.length === 0) return list.replaceChildren(el('li', 'msg', 'No open errors. Nice.'));
  list.replaceChildren(
    ...errors.map((e) => {
      const li = el('li');
      const dot = el('span', 'dot');
      const severity = String(e.overridden_severity ?? e.severity ?? e.original_severity ?? '');
      dot.dataset.tone = TONES[severity] ?? 'off';
      dot.title = severity;
      const side = el('span', 'side');
      side.append(el('b', '', num(e.events)), ` ev · ${num(e.users)} users`);
      li.append(dot, el('span', 'name', String(e.error_class ?? 'Error')), side);
      const where = [String(e.message ?? ''), String(e.context ?? '')].filter(Boolean).join(' · ');
      li.append(el('span', 'sub', where || 'No message'));
      const stages = Array.isArray(e.release_stages) ? e.release_stages.map(String) : [];
      const when = [
        e.last_seen ? `last seen ${ago(e.last_seen)}` : '',
        e.first_seen ? `first ${ago(e.first_seen)}` : '',
        stages.join(', '),
      ];
      li.append(el('span', 'sub', when.filter(Boolean).join(' · ')));
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  try {
    const project = await findProject();
    if (!project) {
      list.replaceChildren();
      return show(
        dash.props.project
          ? `No BugSnag project matches "${String(dash.props.project)}".`
          : 'No BugSnag projects found for this token.',
      );
    }
    const sort = SORTS[String(dash.props.sort)] ?? 'last_seen';
    const res = await call(
      `/projects/${encodeURIComponent(project.id)}/errors?filters%5Berror.status%5D%5B%5D%5Btype%5D=eq&filters%5Berror.status%5D%5B%5D%5Bvalue%5D=open&sort=${sort}&direction=desc&per_page=30`,
    );
    const data = /** @type {any} */ (await res.json());
    const errors = (Array.isArray(data) ? data : []).filter((e) => e && e.id);
    const total = Number(res.headers['x-total-count']) || errors.length;
    render(project, errors, total);
  } catch (err) {
    dash.log('BugSnag call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your BugSnag auth token in settings.');
    show(err.code ? `Could not reach BugSnag (${String(err.code)}).` : String(err.message));
  }
}

dash.refresh(300, load);
dash.onProps(load);
