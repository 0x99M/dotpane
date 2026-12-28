// Every 10 minutes: the last 10 runs of an HCP Terraform workspace with their status and planned
// changes. With no organization or workspace set, the first organization and its most recently
// changed workspace are used (looked up once an hour).
const API = 'https://app.terraform.io/api/v2';
const AUTH = {
  authorization: 'Bearer {{secrets.TFC_TOKEN}}',
  accept: 'application/vnd.api+json',
};
const DONE = {
  applied: ['Applied', 'ok'],
  planned_and_finished: ['No changes', 'ok'],
  planned_and_saved: ['Plan saved', 'ok'],
  errored: ['Errored', 'bad'],
  policy_soft_failed: ['Policy failed', 'bad'],
  discarded: ['Discarded', 'off'],
  canceled: ['Canceled', 'off'],
  force_canceled: ['Canceled', 'off'],
};

const list = document.getElementById('list');
const msg = document.getElementById('msg');
let target = { key: '', at: 0, org: '', id: '', name: '', ws: null };

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function priv(node) {
  node.dataset.dashPrivate = '';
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
  if (!res.ok) throw new Error(`HCP Terraform answered ${res.status}. Check the token and names.`);
  return /** @type {Promise<any>} */ (res.json());
}

/** A run's label and tone. Runs paused for confirmation count as their own state. */
function stateOf(run) {
  const a = run?.attributes ?? {};
  if (DONE[a.status]) return DONE[a.status];
  if (a.actions?.['is-confirmable']) return ['Needs confirm', 'info'];
  return [String(a.status ?? 'pending').replace(/_/gu, ' '), 'warn'];
}

async function findWorkspace(org, name) {
  const key = `${org}|${name}`;
  if (target.key === key && target.id && Date.now() - target.at < 3600000) return target;
  let o = org;
  if (!o) {
    const data = await get('/organizations?page%5Bsize%5D=20');
    o = String((Array.isArray(data?.data) ? data.data : []).find((x) => x?.id)?.id ?? '');
    if (!o) throw new Error('This token sees no organization. Set it in settings.');
  }
  const path = `/organizations/${encodeURIComponent(o)}/workspaces`;
  let ws;
  if (name) {
    ws = (await get(`${path}/${encodeURIComponent(name)}`))?.data;
  } else {
    const data = await get(`${path}?page%5Bsize%5D=50`);
    const rows = (Array.isArray(data?.data) ? data.data : []).filter((w) => w?.id);
    const when = (w) =>
      String(w.attributes?.['latest-change-at'] ?? w.attributes?.['updated-at'] ?? '');
    ws = rows.sort((a, b) => when(b).localeCompare(when(a)))[0];
  }
  if (!ws?.id) throw new Error('No workspace found. Set the workspace name in settings.');
  target = {
    key,
    at: Date.now(),
    org: o,
    id: String(ws.id),
    name: String(ws.attributes?.name ?? ws.id),
    ws,
  };
  return target;
}

function render(t, runs, plans) {
  const a = t.ws?.attributes ?? {};
  document.getElementById('summary').textContent = [
    `${t.org}/${t.name}`,
    Number.isFinite(Number(a['resource-count'])) ? `${a['resource-count']} resources` : '',
    a.locked ? 'locked' : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (runs.length === 0)
    return list.replaceChildren(el('li', 'msg', 'No runs in this workspace yet.'));
  list.replaceChildren(
    ...runs.map((run) => {
      const r = run.attributes ?? {};
      const [label, tone] = stateOf(run);
      const plan = plans.get(run.relationships?.plan?.data?.id)?.attributes;
      const changes = plan
        ? `+${Number(plan['resource-additions']) || 0} ~${Number(plan['resource-changes']) || 0} −${Number(plan['resource-destructions']) || 0}`
        : '';
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = tone;
      li.append(
        dot,
        priv(el('span', 'name', String(r.message ?? '').split('\n')[0] || 'Run')),
        el('span', 'side', `${label[0].toUpperCase()}${label.slice(1)} · ${ago(r['created-at'])}`),
        el(
          'span',
          'sub',
          [
            r['is-destroy'] ? 'destroy' : '',
            r['plan-only'] ? 'plan only' : '',
            changes,
            String(r['trigger-reason'] ?? '').replace(/_/gu, ' '),
            { 'tfe-ui': 'from the UI', 'tfe-api': 'from the API' }[r.source] ?? '',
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
  const org = String(dash.props.organization ?? '').trim();
  const name = String(dash.props.workspace ?? '').trim();
  try {
    const t = await findWorkspace(org, name);
    const data = await get(
      `/workspaces/${encodeURIComponent(t.id)}/runs?page%5Bsize%5D=10&include=plan`,
    );
    const runs = (Array.isArray(data?.data) ? data.data : []).filter((r) => r?.id);
    const plans = new Map();
    for (const p of Array.isArray(data?.included) ? data.included : [])
      if (p?.type === 'plans') plans.set(p.id, p);
    render(t, runs, plans);
  } catch (err) {
    dash.log('HCP Terraform call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your HCP Terraform API token in settings.');
    show(err.code ? `Could not reach HCP Terraform (${String(err.code)}).` : String(err.message));
  }
}

dash.refresh(600, load);
dash.onProps(load);
