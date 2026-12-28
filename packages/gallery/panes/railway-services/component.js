// Every 5 minutes one Railway GraphQL call with a project token: the token's project and
// environment, and each service with the state of its latest deployment.
const QUERY = `{ projectToken { project { name } environment { name serviceInstances { edges { node {
  serviceId serviceName latestDeployment { id status createdAt staticUrl }
} } } } } }`;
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

function ago(time) {
  if (!Number.isFinite(time)) return '';
  const min = Math.round((Date.now() - time) / 60000);
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function render(token) {
  document.getElementById('project').textContent = String(token.project?.name ?? 'Railway project');
  document.getElementById('env').textContent = String(token.environment?.name ?? '');
  const edges = token.environment?.serviceInstances?.edges;
  const services = (Array.isArray(edges) ? edges : [])
    .map((e) => e?.node)
    .filter(Boolean)
    .map((n) => ({ n, s: STATUS[n.latestDeployment?.status] ?? ['Not deployed', 'off', 5] }))
    .sort(
      (a, b) => a.s[2] - b.s[2] || String(a.n.serviceName).localeCompare(String(b.n.serviceName)),
    );
  if (services.length === 0)
    return list.replaceChildren(el('li', 'msg', 'No services in this environment.'));
  list.replaceChildren(
    ...services.map(({ n, s }) => {
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = s[1];
      const when = ago(Date.parse(n.latestDeployment?.createdAt));
      li.append(
        dot,
        el('span', 'name', String(n.serviceName ?? 'Service')),
        el('span', 'side', when ? `${s[0]} · ${when}` : s[0]),
      );
      if (n.latestDeployment?.staticUrl)
        li.append(el('span', 'sub', String(n.latestDeployment.staticUrl)));
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  try {
    const res = await dash.fetch('https://backboard.railway.com/graphql/v2', {
      method: 'POST',
      headers: {
        'project-access-token': '{{secrets.RAILWAY_TOKEN}}',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ query: QUERY }),
    });
    if (!res.ok) return show(`Railway answered ${res.status}. Check the project token.`);
    const data = /** @type {any} */ (await res.json());
    if (Array.isArray(data.errors) && data.errors.length > 0) {
      const text = String(data.errors[0]?.message ?? 'the query failed');
      return show(
        /token/iu.test(text)
          ? 'Railway does not know this project token. Check it in settings.'
          : `Railway: ${text}`,
      );
    }
    render(data.data?.projectToken ?? {});
  } catch (err) {
    dash.log('Railway call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your Railway project token in settings.');
    show(`Could not reach Railway (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.refresh(300, load);
dash.onProps(load);
