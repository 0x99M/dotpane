// Every 10 minutes: your Cloudflare Pages projects and the last 20 deployments of the picked one,
// all or production or preview, with a chart of build times. Retry and Roll back post to the API
// after a second click.
const API = 'https://api.cloudflare.com/client/v4';
const AUTH = { authorization: 'Bearer {{secrets.CLOUDFLARE_TOKEN}}', accept: 'application/json' };
const STAGES = {
  queued: 'Queued',
  initialize: 'Starting',
  clone_repo: 'Cloning',
  build: 'Building',
  deploy: 'Deploying',
};
const SVG_NS = 'http://www.w3.org/2000/svg';

const picker = document.getElementById('picker');
const msg = document.getElementById('msg');
const note = document.getElementById('note');
const buttons = {
  retry: /** @type {HTMLButtonElement} */ (document.getElementById('retry')),
  rollback: /** @type {HTMLButtonElement} */ (document.getElementById('rollback')),
};
let account = { prop: null, id: '' };
let projects = [];
let picked = '';
let env = '';
const history = new Map();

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

function why(err) {
  dash.log('Cloudflare call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Cloudflare API token in settings.';
  return err.code ? `Could not reach Cloudflare (${String(err.code)}).` : String(err.message);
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

/** Seconds from the first stage's start to the last stage's end, or null while it runs. */
function took(d) {
  const stages = Array.isArray(d?.stages) ? d.stages : [];
  const start = Date.parse(String(stages[0]?.started_on ?? d?.created_on ?? ''));
  const end = Date.parse(String(d?.latest_stage?.ended_on ?? ''));
  return Number.isFinite(start) && Number.isFinite(end) && end >= start
    ? (end - start) / 1000
    : null;
}

const span = (s) => (s >= 90 ? `${Math.round(s / 60)} min` : `${Math.round(s)} s`);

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

const base = (name) =>
  `/accounts/${encodeURIComponent(account.id)}/pages/projects/${encodeURIComponent(name)}`;

async function loadHistory(name, force) {
  const key = `${name}|${env}`;
  const known = history.get(key);
  if (!force && known && Date.now() - known.at < 600000) return;
  try {
    const data = await get(`${base(name)}/deployments?per_page=20${env ? `&env=${env}` : ''}`);
    const list = (Array.isArray(data.result) ? data.result : []).filter((d) => d?.id);
    history.set(key, { at: Date.now(), list });
  } catch (err) {
    history.set(key, { at: Date.now(), list: [], error: why(err) });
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
    rows.length ? `Time of the last ${rows.length} deployments` : 'No finished deployments',
  );
  document.getElementById('chart-label').textContent = rows.length
    ? `Build and deploy time · average ${span(avg)} · longest ${span(max)}`
    : 'Build and deploy time: no finished deployments';
  svg.replaceChildren(
    ...rows.map((d, i) => {
      const bar = document.createElementNS(SVG_NS, 'rect');
      const bh = Math.max((took(d) / max) * (h - 4), 2);
      bar.setAttribute('x', (i * bw + 1).toFixed(1));
      bar.setAttribute('width', Math.max(bw - 2, 1).toFixed(1));
      bar.setAttribute('y', (h - bh).toFixed(1));
      bar.setAttribute('height', bh.toFixed(1));
      const tone = stateOf(d)[1];
      bar.setAttribute(
        'class',
        tone === 'bad' ? 'bar bad' : i === rows.length - 1 ? 'bar hi' : 'bar',
      );
      const title = document.createElementNS(SVG_NS, 'title');
      title.textContent = `${stateOf(d)[0]} · ${span(took(d))} · ${ago(d.created_on)}`;
      bar.append(title);
      return bar;
    }),
  );
}

/** The production deployment to roll back to: the newest live one that is not the current one. */
function rollbackTarget(p, list) {
  const current = p.canonical_deployment?.id;
  return list.find(
    (d) =>
      d.environment === 'production' &&
      d.id !== current &&
      stateOf(d)[1] === 'ok' &&
      Date.parse(String(d.created_on)) <
        Date.parse(String(p.canonical_deployment?.created_on ?? d.created_on)),
  );
}

function renderDetail() {
  const p = projects.find((x) => x.name === picked);
  if (!p) return;
  const data = history.get(`${p.name}|${env}`) ?? { list: [] };
  const [label, tone] = stateOf(p.latest_deployment);
  document.getElementById('dot').dataset.tone = tone;
  document.getElementById('name').textContent = String(p.name);
  const state = document.getElementById('state');
  state.textContent = label;
  state.dataset.tone = tone;
  const cfg = p.source?.config ?? {};
  document.getElementById('specs').textContent = [
    Array.isArray(p.domains) ? p.domains.join(', ') : String(p.subdomain ?? ''),
    cfg.owner && cfg.repo_name ? `${String(cfg.owner)}/${String(cfg.repo_name)}` : '',
    p.production_branch ? `production branch ${String(p.production_branch)}` : '',
    p.framework ? String(p.framework) : '',
    p.canonical_deployment?.created_on
      ? `live since ${ago(p.canonical_deployment.created_on)}`
      : '',
  ]
    .filter(Boolean)
    .join(' · ');
  for (const tab of document.querySelectorAll('#tabs button'))
    tab.setAttribute('aria-selected', String(tab.getAttribute('data-env') === env));
  const latest = data.list[0];
  const target = rollbackTarget(p, data.list);
  buttons.retry.disabled = !latest;
  buttons.rollback.disabled = !target;
  buttons.retry.textContent = 'Retry latest';
  buttons.rollback.textContent = target
    ? `Roll back to ${String(target.short_id ?? '')}`
    : 'Roll back';
  for (const b of Object.values(buttons)) b.dataset.armed = 'false';
  chart(data.list);
  const box = document.getElementById('deploys');
  if (data.error) return box.replaceChildren(el('li', 'msg', data.error));
  if (data.list.length === 0) return box.replaceChildren(el('li', 'msg', 'No deployments yet.'));
  box.replaceChildren(
    ...data.list.map((d) => {
      const [l, t] = stateOf(d);
      const meta = d.deployment_trigger?.metadata ?? {};
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = t;
      li.append(
        dot,
        el(
          'span',
          'name',
          String(meta.commit_message ?? '').split('\n')[0] || String(d.short_id ?? d.id),
        ),
        el('span', 'side', ago(d.created_on)),
        el(
          'span',
          'sub',
          [
            d.id === p.canonical_deployment?.id ? 'Current production' : l,
            d.environment === 'preview' ? 'preview' : 'production',
            meta.branch ? String(meta.branch) : '',
            meta.commit_hash ? String(meta.commit_hash).slice(0, 7) : '',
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
  const failed = projects.filter((p) => stateOf(p.latest_deployment)[1] === 'bad').length;
  document.getElementById('summary').textContent = [
    `${projects.length} ${projects.length === 1 ? 'project' : 'projects'}`,
    failed ? `${failed} failed` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (projects.length === 0) {
    document.getElementById('name').textContent = 'No Pages projects on this account';
    for (const b of Object.values(buttons)) b.hidden = true;
    return;
  }
  picker.replaceChildren(
    ...projects.map((p) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(p.name === picked));
      const dot = el('span', 'dot');
      dot.dataset.tone = stateOf(p.latest_deployment)[1];
      button.append(
        dot,
        el('span', 'name', String(p.name)),
        el('span', 'side', ago(p.latest_deployment?.created_on)),
      );
      button.addEventListener('click', async () => {
        picked = p.name;
        note.textContent = '';
        render();
        await loadHistory(p.name, false);
        render();
      });
      li.append(button);
      return li;
    }),
  );
  renderDetail();
}

for (const tab of document.querySelectorAll('#tabs button'))
  tab.addEventListener('click', async () => {
    env = tab.getAttribute('data-env') ?? '';
    render();
    if (picked) await loadHistory(picked, false);
    render();
  });

async function act(kind) {
  const p = projects.find((x) => x.name === picked);
  const button = buttons[kind];
  const list = history.get(`${picked}|${env}`)?.list ?? [];
  const target = kind === 'retry' ? list[0] : rollbackTarget(p, list);
  if (!p || !target) return;
  if (button.dataset.armed !== 'true') {
    for (const b of Object.values(buttons)) b.dataset.armed = 'false';
    button.dataset.armed = 'true';
    button.textContent =
      kind === 'retry'
        ? `Click again to retry ${String(target.short_id ?? '')}`
        : `Click again to make ${String(target.short_id ?? '')} live`;
    return;
  }
  button.disabled = true;
  button.textContent = 'Sending…';
  try {
    const res = await dash.fetch(
      `${API}${base(p.name)}/deployments/${encodeURIComponent(target.id)}/${kind}`,
      { method: 'POST', headers: AUTH },
    );
    note.textContent = res.ok
      ? kind === 'retry'
        ? `Retry started for ${String(target.short_id ?? '')}.`
        : `Production rolled back to ${String(target.short_id ?? '')}.`
      : `Cloudflare answered ${res.status}. The token needs Cloudflare Pages Edit.`;
    if (res.ok) await loadHistory(p.name, true);
  } catch (err) {
    note.textContent = why(err);
  }
  button.disabled = false;
  render();
}

for (const kind of /** @type {const} */ (['retry', 'rollback']))
  buttons[kind].addEventListener('click', () => act(kind));

async function load() {
  msg.hidden = true;
  const prop = String(dash.props.account ?? '').trim();
  try {
    const id = await findAccount(prop);
    const data = await get(`/accounts/${encodeURIComponent(id)}/pages/projects`);
    projects = (Array.isArray(data.result) ? data.result : []).filter((p) => p?.name);
    const when = (p) => String(p.latest_deployment?.created_on ?? p.created_on ?? '');
    projects.sort((a, b) => when(b).localeCompare(when(a)));
    if (!projects.some((p) => p.name === picked)) picked = projects[0]?.name ?? '';
    if (picked) await loadHistory(picked, true);
    render();
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(600, load);
dash.onProps(load);
