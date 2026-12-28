// Asks the Hetzner Cloud API every 5 minutes for the servers of your project and lists each with
// its state, location, type and public address; the header adds up the monthly gross price.
const STATUS = {
  running: ['Running', 'ok'],
  off: ['Off', 'bad'],
  initializing: ['Initializing', 'warn'],
  starting: ['Starting', 'warn'],
  stopping: ['Stopping', 'warn'],
  migrating: ['Migrating', 'warn'],
  rebuilding: ['Rebuilding', 'warn'],
  deleting: ['Deleting', 'off'],
  unknown: ['Unknown', 'off'],
};

const list = document.getElementById('list');
const msg = document.getElementById('msg');
const euros = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'EUR' });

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

/** The gross monthly price of the server's type at its location. */
function monthly(s) {
  const prices = Array.isArray(s.server_type?.prices) ? s.server_type.prices : [];
  const here = prices.find((p) => p?.location === s.location?.name) ?? prices[0];
  const value = Number.parseFloat(here?.price_monthly?.gross);
  return Number.isFinite(value) ? value : 0;
}

function render(servers) {
  const running = servers.filter((s) => s.status === 'running').length;
  const total = servers.reduce((sum, s) => sum + monthly(s), 0);
  document.getElementById('summary').textContent =
    `${running} of ${servers.length} running · ${euros.format(total)}/mo`;
  if (servers.length === 0)
    return list.replaceChildren(el('li', 'msg', 'No servers in this project.'));
  list.replaceChildren(
    ...servers.map((s) => {
      const [label, tone] = STATUS[s.status] ?? [String(s.status ?? 'Unknown'), 'off'];
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = tone;
      li.append(
        dot,
        priv(el('span', 'name', String(s.name ?? s.id))),
        el('span', 'side', `${label} · ${String(s.location?.name ?? '')}`),
      );
      const t = s.server_type ?? {};
      const parts = [
        String(t.name ?? '').toUpperCase(),
        Number(t.cores) > 0 ? `${Number(t.cores)} vCPU` : '',
        Number(t.memory) > 0 ? `${Number(t.memory)} GB` : '',
        s.public_net?.ipv4?.ip ? String(s.public_net.ipv4.ip) : '',
        monthly(s) > 0 ? `${euros.format(monthly(s))}/mo` : '',
        s.locked ? 'locked' : '',
      ];
      li.append(priv(el('span', 'sub', parts.filter(Boolean).join(' · '))));
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  try {
    const res = await dash.fetch('https://api.hetzner.cloud/v1/servers?per_page=50&sort=name', {
      headers: { authorization: 'Bearer {{secrets.HCLOUD_TOKEN}}' },
    });
    if (!res.ok) return show(`Hetzner answered ${res.status}. Check the API token.`);
    const data = /** @type {any} */ (await res.json());
    render((Array.isArray(data.servers) ? data.servers : []).filter((s) => s && s.id));
  } catch (err) {
    dash.log('Hetzner call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your Hetzner Cloud token in settings.');
    show(`Could not reach Hetzner (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.refresh(300, load);
dash.onProps(load);
