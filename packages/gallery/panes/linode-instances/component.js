// Asks the Linode API every 5 minutes for your instances and lists each with its state,
// region, plan, CPUs, memory, image and first public IPv4 address.
const STATUS = {
  running: ['Running', 'ok'],
  offline: ['Offline', 'bad'],
  stopped: ['Stopped', 'bad'],
  booting: ['Booting', 'warn'],
  rebooting: ['Rebooting', 'warn'],
  shutting_down: ['Shutting down', 'warn'],
  provisioning: ['Provisioning', 'warn'],
  migrating: ['Migrating', 'warn'],
  rebuilding: ['Rebuilding', 'warn'],
  cloning: ['Cloning', 'warn'],
  restoring: ['Restoring', 'warn'],
  resizing: ['Resizing', 'warn'],
  busy: ['Busy', 'warn'],
  deleting: ['Deleting', 'off'],
  billing_suspension: ['Suspended', 'bad'],
};

const list = document.getElementById('list');
const msg = document.getElementById('msg');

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

const memory = (mb) => (mb >= 1024 ? `${Math.round((mb / 1024) * 10) / 10} GB` : `${mb} MB`);
const isPrivate = (ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/u.test(ip);

function render(linodes) {
  const running = linodes.filter((l) => l.status === 'running').length;
  document.getElementById('summary').textContent = `${running} of ${linodes.length} running`;
  if (linodes.length === 0)
    return list.replaceChildren(el('li', 'msg', 'No Linodes on this account.'));
  list.replaceChildren(
    ...linodes.map((l) => {
      const [label, tone] = STATUS[l.status] ?? [String(l.status ?? 'Unknown'), 'off'];
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = tone;
      li.append(
        dot,
        priv(el('span', 'name', String(l.label ?? l.id))),
        el('span', 'side', `${label} · ${String(l.region ?? '')}`),
      );
      const ip = (Array.isArray(l.ipv4) ? l.ipv4 : []).find(
        (a) => typeof a === 'string' && !isPrivate(a),
      );
      const parts = [
        String(l.type ?? ''),
        Number(l.specs?.vcpus) > 0 ? `${Number(l.specs.vcpus)} vCPU` : '',
        Number(l.specs?.memory) > 0 ? memory(Number(l.specs.memory)) : '',
        l.image ? String(l.image).replace(/^linode\//u, '') : '',
        ip ? String(ip) : '',
      ];
      li.append(priv(el('span', 'sub', parts.filter(Boolean).join(' · '))));
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  try {
    const res = await dash.fetch('https://api.linode.com/v4/linode/instances?page_size=100', {
      headers: { authorization: 'Bearer {{secrets.LINODE_TOKEN}}' },
    });
    if (!res.ok) return show(`Linode answered ${res.status}. Check the token.`);
    const data = /** @type {any} */ (await res.json());
    render((Array.isArray(data.data) ? data.data : []).filter((l) => l && l.id));
  } catch (err) {
    dash.log('Linode call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND') return show('Add your Linode token in settings.');
    show(`Could not reach Linode (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.refresh(300, load);
dash.onProps(load);
