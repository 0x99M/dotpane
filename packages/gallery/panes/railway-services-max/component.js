// Every 5 minutes one Railway GraphQL call with a project token: services, their latest deployment
// and the environment's last 60 deployments, drawn as a timeline per service. Redeploy is a mutation.
const API = 'https://backboard.railway.com/graphql/v2';
const HEADERS = {
  'project-access-token': '{{secrets.RAILWAY_TOKEN}}',
  'content-type': 'application/json',
};
const QUERY = `{ projectToken { project { name } environment { name
  serviceInstances { edges { node { serviceId serviceName latestDeployment { id status createdAt staticUrl canRedeploy } } } }
  deployments(first: 60) { edges { node { id serviceId status createdAt staticUrl meta creator { name } } } }
} } }`;
const REDEPLOY = 'mutation ($id: String!) { deploymentRedeploy(id: $id) { id status } }';
const STATUS = {
  CRASHED: ['Crashed', 'bad', 0],
  FAILED: ['Failed', 'bad', 0],
  NEEDS_APPROVAL: ['Needs approval', 'warn', 1],
  WAITING: ['Waiting', 'warn', 1],
  QUEUED: ['Queued', 'warn', 1],
  INITIALIZING: ['Starting', 'warn', 1],
  BUILDING: ['Building', 'warn', 1],
  DEPLOYING: ['Deploying', 'warn', 1],
  SUCCESS: ['Active', 'ok', 2],
  SLEEPING: ['Sleeping', 'info', 3],
  SKIPPED: ['Skipped', 'off', 4],
  REMOVING: ['Removing', 'off', 4],
  REMOVED: ['Removed', 'off', 4],
};

const picker = document.getElementById('picker');
const msg = document.getElementById('msg');
const redeploy = /** @type {HTMLButtonElement} */ (document.getElementById('redeploy'));
let services = [];
let deployments = [];
let picked = null;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function dot(tone) {
  const node = el('span', 'dot');
  node.dataset.tone = tone;
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

function ago(time) {
  if (!Number.isFinite(time)) return '';
  const min = Math.round((Date.now() - time) / 60000);
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

const statusOf = (s) => STATUS[s] ?? ['Not deployed', 'off', 5];
const historyOf = (id) =>
  deployments
    .filter((d) => d.serviceId === id)
    .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));

async function gql(query, variables) {
  const res = await dash.fetch(API, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`Railway answered ${res.status}. Check the project token.`);
  const data = /** @type {any} */ (await res.json());
  if (Array.isArray(data.errors) && data.errors.length > 0) {
    const text = String(data.errors[0]?.message ?? 'the query failed');
    throw new Error(
      /token/iu.test(text)
        ? 'Railway does not know this project token. Check it in settings.'
        : `Railway: ${text}`,
    );
  }
  return data.data ?? {};
}

function why(err) {
  dash.log('Railway call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Railway project token in settings.';
  return err.code
    ? `Could not reach Railway (${String(err.code)}).`
    : String(err.message ?? 'Railway call failed.');
}

function renderDetail() {
  const s = services.find((x) => x.serviceId === picked);
  if (!s) return;
  const latest = s.latestDeployment;
  const [label, tone] = statusOf(latest?.status);
  document.getElementById('dot').dataset.tone = tone;
  document.getElementById('name').textContent = String(s.serviceName ?? 'Service');
  const state = document.getElementById('state');
  state.textContent = label;
  state.dataset.tone = tone;
  document.getElementById('url').textContent = latest?.staticUrl
    ? `https://${String(latest.staticUrl)}`
    : 'No public address';
  redeploy.hidden = !latest?.id || latest.canRedeploy === false;
  redeploy.disabled = false;
  redeploy.dataset.armed = 'false';
  redeploy.textContent = 'Redeploy';

  const history = historyOf(s.serviceId).slice(0, 15);
  const list = document.getElementById('history');
  if (history.length === 0)
    return list.replaceChildren(el('li', '', 'No deployments in the latest 60.'));
  list.replaceChildren(
    ...history.map((d) => {
      const [text, t] = statusOf(d.status);
      const li = el('li');
      const meta = d.meta && typeof d.meta === 'object' ? d.meta : {};
      const title =
        typeof meta.commitMessage === 'string' && meta.commitMessage
          ? meta.commitMessage.split('\n')[0]
          : text;
      li.append(
        dot(t),
        el('span', 'name', title),
        el('span', 'side', ago(Date.parse(d.createdAt))),
      );
      const parts = [
        title === text ? '' : text,
        typeof meta.branch === 'string' ? meta.branch : '',
        typeof meta.commitHash === 'string' ? meta.commitHash.slice(0, 7) : '',
        d.creator?.name ? `by ${String(d.creator.name)}` : '',
      ];
      li.append(el('span', 'sub', parts.filter(Boolean).join(' · ')));
      return li;
    }),
  );
}

function render() {
  services.sort(
    (a, b) =>
      statusOf(a.latestDeployment?.status)[2] - statusOf(b.latestDeployment?.status)[2] ||
      String(a.serviceName).localeCompare(String(b.serviceName)),
  );
  if (!services.some((s) => s.serviceId === picked)) picked = services[0]?.serviceId ?? null;
  if (services.length === 0) {
    document.getElementById('name').textContent = 'No services in this environment';
    picker.replaceChildren();
    return;
  }
  picker.replaceChildren(
    ...services.map((s) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(s.serviceId === picked));
      const [label, tone] = statusOf(s.latestDeployment?.status);
      button.append(
        dot(tone),
        el('span', 'name', String(s.serviceName ?? 'Service')),
        el('span', 'side', label),
      );
      const recent = historyOf(s.serviceId).slice(0, 12).reverse();
      const strip = el('span', 'strip');
      strip.setAttribute('role', 'img');
      strip.setAttribute(
        'aria-label',
        `Last ${recent.length} deployments, oldest first: ${recent.map((d) => statusOf(d.status)[0]).join(', ') || 'none'}`,
      );
      strip.append(
        ...recent.map((d) => {
          const square = el('span');
          square.dataset.tone = statusOf(d.status)[1];
          square.title = `${statusOf(d.status)[0]} · ${ago(Date.parse(d.createdAt))}`;
          return square;
        }),
      );
      button.append(strip);
      button.addEventListener('click', () => {
        picked = s.serviceId;
        render();
      });
      li.append(button);
      return li;
    }),
  );
  renderDetail();
}

redeploy.addEventListener('click', async () => {
  const s = services.find((x) => x.serviceId === picked);
  const id = s?.latestDeployment?.id;
  if (!id) return;
  if (redeploy.dataset.armed !== 'true') {
    redeploy.dataset.armed = 'true';
    redeploy.textContent = `Click again to redeploy ${String(s.serviceName ?? '')}`;
    return;
  }
  redeploy.disabled = true;
  redeploy.textContent = 'Redeploying…';
  try {
    await gql(REDEPLOY, { id: String(id) });
    await load();
  } catch (err) {
    redeploy.disabled = false;
    redeploy.dataset.armed = 'false';
    redeploy.textContent = 'Redeploy';
    show(why(err));
  }
});

async function load() {
  msg.hidden = true;
  try {
    const data = await gql(QUERY, {});
    const token = data.projectToken ?? {};
    document.getElementById('project').textContent = String(
      token.project?.name ?? 'Railway project',
    );
    document.getElementById('env').textContent = String(token.environment?.name ?? '');
    const nodes = (conn) =>
      (Array.isArray(conn?.edges) ? conn.edges : []).map((e) => e?.node).filter(Boolean);
    services = nodes(token.environment?.serviceInstances);
    deployments = nodes(token.environment?.deployments);
    render();
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(300, load);
dash.onProps(load);
