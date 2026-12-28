// Every 10 minutes: the workspaces of an HCP Terraform organization with their current run, and the
// last 20 runs of the picked one with planned changes per run. A run waiting for confirmation can be
// applied or discarded after a second click.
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
const SVG_NS = 'http://www.w3.org/2000/svg';

const picker = document.getElementById('picker');
const msg = document.getElementById('msg');
const note = document.getElementById('note');
const buttons = {
  apply: /** @type {HTMLButtonElement} */ (document.getElementById('apply')),
  discard: /** @type {HTMLButtonElement} */ (document.getElementById('discard')),
};
let org = { prop: null, name: '' };
let workspaces = [];
let currentRuns = new Map();
let picked = '';
const history = new Map();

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

function why(err) {
  dash.log('HCP Terraform call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your HCP Terraform API token in settings.';
  return err.code ? `Could not reach HCP Terraform (${String(err.code)}).` : String(err.message);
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

function stateOf(run) {
  const a = run?.attributes;
  if (!a) return ['No runs', 'off'];
  if (DONE[a.status]) return DONE[a.status];
  if (a.actions?.['is-confirmable']) return ['Needs confirm', 'info'];
  const s = String(a.status ?? 'pending').replace(/_/gu, ' ');
  return [`${s[0].toUpperCase()}${s.slice(1)}`, 'warn'];
}

async function findOrg(prop) {
  if (org.prop === prop && org.name) return org.name;
  let name = prop;
  if (!name) {
    const data = await get('/organizations?page%5Bsize%5D=20');
    name = String((Array.isArray(data?.data) ? data.data : []).find((x) => x?.id)?.id ?? '');
    if (!name) throw new Error('This token sees no organization. Set it in settings.');
  }
  org = { prop, name };
  return name;
}

async function loadHistory(id, force) {
  const known = history.get(id);
  if (!force && known && Date.now() - known.at < 600000) return;
  try {
    const data = await get(
      `/workspaces/${encodeURIComponent(id)}/runs?page%5Bsize%5D=20&include=plan`,
    );
    const plans = new Map();
    for (const p of Array.isArray(data?.included) ? data.included : [])
      if (p?.type === 'plans') plans.set(p.id, p.attributes ?? {});
    const runs = (Array.isArray(data?.data) ? data.data : []).filter((r) => r?.id);
    history.set(id, { at: Date.now(), runs, plans });
  } catch (err) {
    history.set(id, { at: Date.now(), runs: [], plans: new Map(), error: why(err) });
  }
}

function changesOf(run, plans) {
  const p = plans.get(run.relationships?.plan?.data?.id);
  if (!p) return null;
  return {
    add: Number(p['resource-additions']) || 0,
    change: Number(p['resource-changes']) || 0,
    destroy: Number(p['resource-destructions']) || 0,
  };
}

function chart(runs, plans) {
  const svg = document.getElementById('chart');
  const rows = runs
    .map((r) => ({ r, c: changesOf(r, plans) }))
    .filter((x) => x.c)
    .reverse();
  const w = 300;
  const h = 60;
  const max = Math.max(...rows.map((x) => x.c.add + x.c.change + x.c.destroy), 1);
  const bw = w / Math.max(rows.length, 1);
  const total = rows.reduce((a, x) => a + x.c.add + x.c.change + x.c.destroy, 0);
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute(
    'aria-label',
    `Planned resource changes of ${rows.length} runs, ${total} in total: additions lime, changes dark, destructions red`,
  );
  document.getElementById('chart-label').textContent = rows.length
    ? `Planned changes per run · ${total} resources in ${rows.length} runs`
    : 'Planned changes per run: no plans yet';
  const bars = [];
  rows.forEach((x, i) => {
    let y = h;
    for (const [n, cls] of /** @type {const} */ ([
      [x.c.add, 'bar hi'],
      [x.c.change, 'bar'],
      [x.c.destroy, 'bar bad'],
    ])) {
      const bh = (n / max) * (h - 4);
      if (bh <= 0) continue;
      y -= bh;
      const bar = document.createElementNS(SVG_NS, 'rect');
      bar.setAttribute('x', (i * bw + 1).toFixed(1));
      bar.setAttribute('width', Math.max(bw - 2, 1).toFixed(1));
      bar.setAttribute('y', y.toFixed(1));
      bar.setAttribute('height', bh.toFixed(1));
      bar.setAttribute('class', cls);
      bars.push(bar);
    }
  });
  svg.replaceChildren(...bars);
}

function renderDetail() {
  const ws = workspaces.find((x) => x.id === picked);
  if (!ws) return;
  const a = ws.attributes ?? {};
  const data = history.get(ws.id) ?? { runs: [], plans: new Map() };
  const latest = data.runs[0] ?? currentRuns.get(ws.relationships?.['current-run']?.data?.id);
  const [label, tone] = stateOf(latest);
  document.getElementById('dot').dataset.tone = tone;
  document.getElementById('name').textContent = String(a.name ?? ws.id);
  const state = document.getElementById('state');
  state.textContent = label;
  state.dataset.tone = tone;
  document.getElementById('specs').textContent = [
    Number.isFinite(Number(a['resource-count'])) ? `${a['resource-count']} resources` : '',
    a['terraform-version'] ? `Terraform ${String(a['terraform-version'])}` : '',
    a['execution-mode'] ? `${String(a['execution-mode'])} execution` : '',
    a['auto-apply'] ? 'auto-apply' : '',
    a.locked ? 'locked' : '',
    a['vcs-repo-identifier'] ? String(a['vcs-repo-identifier']) : '',
    a['latest-change-at'] ? `changed ${ago(a['latest-change-at'])}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const actions = latest?.attributes?.actions ?? {};
  buttons.apply.disabled = !actions['is-confirmable'];
  buttons.discard.disabled = !actions['is-discardable'];
  buttons.apply.textContent = 'Apply';
  buttons.discard.textContent = 'Discard';
  for (const b of Object.values(buttons)) b.dataset.armed = 'false';
  chart(data.runs, data.plans);
  const box = document.getElementById('runs');
  if (data.error) return box.replaceChildren(el('li', 'msg', data.error));
  if (data.runs.length === 0) return box.replaceChildren(el('li', 'msg', 'No runs yet.'));
  box.replaceChildren(
    ...data.runs.map((run) => {
      const r = run.attributes ?? {};
      const [l, t] = stateOf(run);
      const c = changesOf(run, data.plans);
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = t;
      li.append(
        dot,
        priv(el('span', 'name', String(r.message ?? '').split('\n')[0] || 'Run')),
        el('span', 'side', ago(r['created-at'])),
        el(
          'span',
          'sub',
          [
            l,
            r['is-destroy'] ? 'destroy' : '',
            c ? `+${c.add} ~${c.change} −${c.destroy}` : '',
            String(r['trigger-reason'] ?? '').replace(/_/gu, ' '),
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
  const states = workspaces.map((w) =>
    stateOf(currentRuns.get(w.relationships?.['current-run']?.data?.id)),
  );
  const waiting = states.filter((s) => s[1] === 'info').length;
  const failed = states.filter((s) => s[1] === 'bad').length;
  document.getElementById('summary').textContent = [
    org.name,
    `${workspaces.length} ${workspaces.length === 1 ? 'workspace' : 'workspaces'}`,
    waiting ? `${waiting} waiting` : '',
    failed ? `${failed} failed` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (workspaces.length === 0) {
    document.getElementById('name').textContent = 'No workspaces in this organization';
    for (const b of Object.values(buttons)) b.hidden = true;
    return;
  }
  picker.replaceChildren(
    ...workspaces.map((w, i) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(w.id === picked));
      const dot = el('span', 'dot');
      dot.dataset.tone = states[i][1];
      button.append(
        dot,
        priv(el('span', 'name', String(w.attributes?.name ?? w.id))),
        el('span', 'side', String(w.attributes?.['resource-count'] ?? '')),
      );
      button.addEventListener('click', async () => {
        picked = w.id;
        note.textContent = '';
        render();
        await loadHistory(w.id, false);
        render();
      });
      li.append(button);
      return li;
    }),
  );
  renderDetail();
}

async function act(kind) {
  const ws = workspaces.find((x) => x.id === picked);
  const run = history.get(picked)?.runs?.[0];
  const button = buttons[kind];
  if (!ws || !run) return;
  if (button.dataset.armed !== 'true') {
    for (const b of Object.values(buttons)) b.dataset.armed = 'false';
    button.dataset.armed = 'true';
    button.textContent = `Click again to ${kind} this run`;
    return;
  }
  button.disabled = true;
  button.textContent = 'Sending…';
  try {
    const res = await dash.fetch(`${API}/runs/${encodeURIComponent(run.id)}/actions/${kind}`, {
      method: 'POST',
      headers: { ...AUTH, 'content-type': 'application/vnd.api+json' },
      body: JSON.stringify({
        comment: `${kind === 'apply' ? 'Applied' : 'Discarded'} from a Dotpane pane`,
      }),
    });
    note.textContent = res.ok
      ? `${kind === 'apply' ? 'Apply' : 'Discard'} queued for ${String(ws.attributes?.name ?? '')}.`
      : res.status === 409
        ? 'The run is no longer waiting for confirmation.'
        : `HCP Terraform answered ${res.status}. Use a user or team token that can apply.`;
    if (res.ok) await loadHistory(ws.id, true);
  } catch (err) {
    note.textContent = why(err);
  }
  render();
}

for (const kind of /** @type {const} */ (['apply', 'discard']))
  buttons[kind].addEventListener('click', () => act(kind));

async function load() {
  msg.hidden = true;
  const prop = String(dash.props.organization ?? '').trim();
  try {
    const name = await findOrg(prop);
    const data = await get(
      `/organizations/${encodeURIComponent(name)}/workspaces?page%5Bsize%5D=50&include=current_run`,
    );
    workspaces = (Array.isArray(data?.data) ? data.data : []).filter((w) => w?.id);
    currentRuns = new Map();
    for (const r of Array.isArray(data?.included) ? data.included : [])
      if (r?.type === 'runs') currentRuns.set(r.id, r);
    const when = (w) => String(w.attributes?.['latest-change-at'] ?? '');
    workspaces.sort((a, b) => when(b).localeCompare(when(a)));
    const wanted = String(dash.props.workspace ?? '').trim();
    const named = workspaces.find((w) => w.attributes?.name === wanted);
    if (named && !history.has(named.id)) picked = named.id;
    if (!workspaces.some((w) => w.id === picked)) picked = workspaces[0]?.id ?? '';
    if (picked) await loadHistory(picked, true);
    render();
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(600, load);
dash.onProps(load);
