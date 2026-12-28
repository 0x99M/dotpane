// Every 10 minutes: your Render services and the last 20 deploys of the picked one, with a chart
// of deploy times. Deploy, clear-cache deploy, suspend and resume post to the API after a second click.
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
const TRIGGERS = {
  new_commit: 'new commit',
  manual: 'manual',
  api: 'API',
  deploy_hook: 'deploy hook',
  blueprint_sync: 'Blueprint',
  rollback: 'rollback',
  service_resumed: 'resume',
  service_updated: 'settings change',
  deployed_by_render: 'Render',
};
const SVG_NS = 'http://www.w3.org/2000/svg';

const picker = document.getElementById('picker');
const msg = document.getElementById('msg');
const note = document.getElementById('note');
const buttons = {
  deploy: /** @type {HTMLButtonElement} */ (document.getElementById('deploy')),
  clear: /** @type {HTMLButtonElement} */ (document.getElementById('clear')),
  suspend: /** @type {HTMLButtonElement} */ (document.getElementById('suspend')),
};
let services = [];
let picked = '';
const history = new Map();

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
  dash.log('Render call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Render API key in settings.';
  return err.code ? `Could not reach Render (${String(err.code)}).` : String(err.message);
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

/** Seconds from start to finish of a deploy, or null while it runs. */
function took(d) {
  const start = Date.parse(String(d?.startedAt ?? d?.createdAt ?? ''));
  const end = Date.parse(String(d?.finishedAt ?? ''));
  return Number.isFinite(start) && Number.isFinite(end) && end >= start
    ? (end - start) / 1000
    : null;
}

const span = (s) => (s >= 90 ? `${Math.round(s / 60)} min` : `${Math.round(s)} s`);
const statusOf = (d) =>
  d ? (DEPLOY[d.status] ?? [String(d.status ?? 'Unknown'), 'off']) : ['No deploys', 'off'];

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH });
  if (!res.ok) throw new Error(`Render answered ${res.status}. Check the API key.`);
  return /** @type {Promise<any>} */ (res.json());
}

async function loadHistory(id, force) {
  const known = history.get(id);
  if (!force && known && Date.now() - known.at < 600000) return;
  try {
    const data = await get(`/services/${encodeURIComponent(id)}/deploys?limit=20`);
    const list = (Array.isArray(data) ? data : []).map((r) => r?.deploy).filter((d) => d?.id);
    history.set(id, { at: Date.now(), list });
  } catch (err) {
    history.set(id, { at: Date.now(), list: [], error: why(err) });
  }
}

function chart(list) {
  const svg = document.getElementById('chart');
  const rows = list.filter((d) => took(d) !== null).reverse();
  const w = 300;
  const h = 60;
  const max = Math.max(...rows.map((d) => took(d)), 1);
  const bw = w / Math.max(rows.length, 1);
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  const avg = rows.length ? rows.reduce((a, d) => a + took(d), 0) / rows.length : 0;
  svg.setAttribute(
    'aria-label',
    rows.length
      ? `Time of the last ${rows.length} deploys, average ${span(avg)}`
      : 'No finished deploys',
  );
  document.getElementById('chart-label').textContent = rows.length
    ? `Build and deploy time · average ${span(avg)} · longest ${span(max)}`
    : 'Build and deploy time: no finished deploys yet';
  svg.replaceChildren(
    ...rows.map((d, i) => {
      const bar = document.createElementNS(SVG_NS, 'rect');
      const bh = Math.max((took(d) / max) * (h - 4), 2);
      bar.setAttribute('x', (i * bw + 1).toFixed(1));
      bar.setAttribute('width', Math.max(bw - 2, 1).toFixed(1));
      bar.setAttribute('y', (h - bh).toFixed(1));
      bar.setAttribute('height', bh.toFixed(1));
      const tone = statusOf(d)[1];
      bar.setAttribute(
        'class',
        tone === 'bad' ? 'bar bad' : i === rows.length - 1 ? 'bar hi' : 'bar',
      );
      const title = document.createElementNS(SVG_NS, 'title');
      title.textContent = `${statusOf(d)[0]} · ${span(took(d))} · ${ago(d.createdAt)}`;
      bar.append(title);
      return bar;
    }),
  );
}

function renderDetail() {
  const s = services.find((x) => x.id === picked);
  if (!s) return;
  const data = history.get(s.id) ?? { list: [] };
  const latest = data.list[0];
  let [label, tone] = statusOf(latest);
  if (s.suspended === 'suspended') [label, tone] = ['Suspended', 'off'];
  document.getElementById('dot').dataset.tone = tone;
  document.getElementById('name').textContent = String(s.name ?? s.id);
  const state = document.getElementById('state');
  state.textContent = label;
  state.dataset.tone = tone;
  const d = s.serviceDetails ?? {};
  document.getElementById('specs').textContent = [
    TYPES[s.type] ?? String(s.type ?? ''),
    String(d.region ?? ''),
    String(d.plan ?? ''),
    s.branch ? `branch ${String(s.branch)}` : '',
    s.autoDeploy === 'yes' ? 'auto-deploy on' : 'auto-deploy off',
    d.schedule ? `cron ${String(d.schedule)}` : '',
    d.url ? String(d.url).replace(/^https:\/\//u, '') : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const suspended = s.suspended === 'suspended';
  buttons.deploy.disabled = suspended;
  buttons.clear.disabled = suspended;
  buttons.suspend.textContent = suspended ? 'Resume' : 'Suspend';
  for (const b of Object.values(buttons)) b.dataset.armed = 'false';
  buttons.deploy.textContent = 'Deploy';
  buttons.clear.textContent = 'Clear cache & deploy';
  chart(data.list);
  const box = document.getElementById('deploys');
  if (data.error) return box.replaceChildren(el('li', 'msg', data.error));
  if (data.list.length === 0) return box.replaceChildren(el('li', 'msg', 'No deploys yet.'));
  box.replaceChildren(
    ...data.list.map((dep) => {
      const [l, t] = statusOf(dep);
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = t;
      const commit = String(dep.commit?.message ?? dep.image?.ref ?? '').split('\n')[0];
      li.append(
        dot,
        el('span', 'name', commit || l),
        el('span', 'side', ago(dep.createdAt)),
        el(
          'span',
          'sub',
          [
            l,
            TRIGGERS[dep.trigger] ? `by ${TRIGGERS[dep.trigger]}` : '',
            took(dep) !== null ? span(took(dep)) : '',
            dep.commit?.id ? String(dep.commit.id).slice(0, 7) : '',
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
  const suspended = services.filter((s) => s.suspended === 'suspended').length;
  document.getElementById('summary').textContent = [
    `${services.length} ${services.length === 1 ? 'service' : 'services'}`,
    suspended ? `${suspended} suspended` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (services.length === 0) {
    document.getElementById('name').textContent = 'No services on this account';
    for (const b of Object.values(buttons)) b.hidden = true;
    return;
  }
  picker.replaceChildren(
    ...services.map((s) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(s.id === picked));
      const known = history.get(s.id)?.list?.[0];
      const dot = el('span', 'dot');
      dot.dataset.tone = s.suspended === 'suspended' ? 'off' : known ? statusOf(known)[1] : 'off';
      button.append(
        dot,
        el('span', 'name', String(s.name ?? s.id)),
        el('span', 'side', TYPES[s.type] ?? ''),
      );
      button.addEventListener('click', async () => {
        picked = s.id;
        note.textContent = '';
        render();
        await loadHistory(s.id, false);
        render();
      });
      li.append(button);
      return li;
    }),
  );
  renderDetail();
}

async function act(kind) {
  const s = services.find((x) => x.id === picked);
  const button = buttons[kind];
  if (!s) return;
  const suspended = s.suspended === 'suspended';
  const verb = kind === 'suspend' ? (suspended ? 'resume' : 'suspend') : 'deploy';
  if (button.dataset.armed !== 'true') {
    for (const b of Object.values(buttons)) b.dataset.armed = 'false';
    button.dataset.armed = 'true';
    button.textContent = `Click again to ${kind === 'clear' ? 'clear the cache and deploy' : verb}`;
    return;
  }
  button.disabled = true;
  button.textContent = 'Sending…';
  const id = encodeURIComponent(s.id);
  try {
    const res =
      kind === 'suspend'
        ? await dash.fetch(`${API}/services/${id}/${verb}`, { method: 'POST', headers: AUTH })
        : await dash.fetch(`${API}/services/${id}/deploys`, {
            method: 'POST',
            headers: { ...AUTH, 'content-type': 'application/json' },
            body: JSON.stringify({ clearCache: kind === 'clear' ? 'clear' : 'do_not_clear' }),
          });
    note.textContent = res.ok
      ? kind === 'suspend'
        ? `${suspended ? 'Resume' : 'Suspend'} requested for ${String(s.name)}.`
        : `Deploy started for ${String(s.name)}.`
      : `Render answered ${res.status}. The key may not allow this.`;
    if (res.ok) {
      await loadHistory(s.id, true);
      if (kind === 'suspend') s.suspended = suspended ? 'not_suspended' : 'suspended';
    }
  } catch (err) {
    note.textContent = why(err);
  }
  button.disabled = false;
  render();
}

for (const kind of /** @type {const} */ (['deploy', 'clear', 'suspend']))
  buttons[kind].addEventListener('click', () => act(kind));

async function load() {
  msg.hidden = true;
  try {
    const data = await get('/services?limit=100&includePreviews=false');
    services = (Array.isArray(data) ? data : []).map((r) => r?.service).filter((s) => s?.id);
    services.sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')));
    if (!services.some((s) => s.id === picked)) picked = services[0]?.id ?? '';
    if (picked) await loadHistory(picked, true);
    render();
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(600, load);
dash.onProps(load);
