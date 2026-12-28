// Every 10 minutes: the Cloudflare Pages projects of an account with their latest deployment:
// live, building or failed, with branch and commit. With no account set, the first one is used.
const API = 'https://api.cloudflare.com/client/v4';
const AUTH = { authorization: 'Bearer {{secrets.CLOUDFLARE_TOKEN}}', accept: 'application/json' };
const STAGES = {
  queued: 'Queued',
  initialize: 'Starting',
  clone_repo: 'Cloning',
  build: 'Building',
  deploy: 'Deploying',
};

const list = document.getElementById('list');
const msg = document.getElementById('msg');
let account = { prop: null, id: '' };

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
  const data = /** @type {any} */ (await res.json().catch(() => ({})));
  if (!res.ok || data?.success === false)
    throw new Error(
      `Cloudflare answered ${res.status}: ${String(data?.errors?.[0]?.message ?? 'check the token')}`,
    );
  return data;
}

async function findAccount(prop) {
  if (account.prop === prop && account.id) return account.id;
  let id = prop;
  if (!id) {
    const data = await get('/accounts?per_page=50');
    id = String((Array.isArray(data.result) ? data.result : []).find((a) => a?.id)?.id ?? '');
    if (!id) throw new Error('This token sees no account. Set the account ID in settings.');
  }
  account = { prop, id };
  return id;
}

/** Label and tone of a deployment from its latest stage. */
function stateOf(d) {
  if (!d) return ['No deployments', 'off'];
  if (d.is_skipped) return ['Skipped', 'off'];
  const stage = d.latest_stage ?? {};
  const name = STAGES[stage.name] ?? String(stage.name ?? '');
  if (stage.status === 'success') return [stage.name === 'deploy' ? 'Live' : name, 'ok'];
  if (stage.status === 'failure')
    return [`Failed at ${String(stage.name ?? 'a stage').replace('_', ' ')}`, 'bad'];
  if (stage.status === 'canceled') return ['Canceled', 'off'];
  if (stage.status === 'skipped') return ['Skipped', 'off'];
  return [name || 'Queued', 'warn'];
}

function render(projects) {
  const failed = projects.filter((p) => stateOf(p.latest_deployment)[1] === 'bad').length;
  document.getElementById('summary').textContent = [
    `${projects.length} ${projects.length === 1 ? 'project' : 'projects'}`,
    failed ? `${failed} failed` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (projects.length === 0)
    return list.replaceChildren(el('li', 'msg', 'No Pages projects on this account.'));
  list.replaceChildren(
    ...projects.map((p) => {
      const d = p.latest_deployment;
      const [label, tone] = stateOf(d);
      const meta = d?.deployment_trigger?.metadata ?? {};
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = tone;
      li.append(
        dot,
        el('span', 'name', String(p.name ?? p.id)),
        el('span', 'side', [label, ago(d?.created_on)].filter(Boolean).join(' · ')),
        el(
          'span',
          'sub',
          [
            d?.environment === 'preview' ? 'Preview' : d ? 'Production' : '',
            meta.branch ? String(meta.branch) : '',
            meta.commit_message ? `“${String(meta.commit_message).split('\n')[0]}”` : '',
            Array.isArray(p.domains) && p.domains[0]
              ? String(p.domains[0])
              : String(p.subdomain ?? ''),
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
  const prop = String(dash.props.account ?? '').trim();
  try {
    const id = await findAccount(prop);
    const data = await get(`/accounts/${encodeURIComponent(id)}/pages/projects`);
    const projects = (Array.isArray(data.result) ? data.result : []).filter((p) => p?.name);
    const when = (p) => String(p.latest_deployment?.created_on ?? p.created_on ?? '');
    projects.sort((a, b) => when(b).localeCompare(when(a)));
    render(projects);
  } catch (err) {
    dash.log('Cloudflare call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your Cloudflare API token in settings.');
    show(err.code ? `Could not reach Cloudflare (${String(err.code)}).` : String(err.message));
  }
}

dash.refresh(600, load);
dash.onProps(load);
