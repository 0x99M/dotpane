// Asks the Vultr API every 5 minutes for your instances and lists each with its power and
// install state, region, plan, CPUs, memory, operating system and main IPv4 address.
const list = document.getElementById('list');
const msg = document.getElementById('msg');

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

/** One label and tone from Vultr's three state fields. */
function stateOf(i) {
  if (i.status === 'suspended') return ['Suspended', 'bad'];
  if (i.status === 'pending') return ['Installing', 'warn'];
  if (i.status === 'resizing') return ['Resizing', 'warn'];
  if (i.power_status === 'stopped') return ['Stopped', 'bad'];
  if (i.server_status === 'locked') return ['Locked', 'warn'];
  if (i.server_status === 'installingbooting') return ['Booting', 'warn'];
  if (i.power_status === 'running') return ['Running', 'ok'];
  return [String(i.power_status ?? i.status ?? 'Unknown'), 'off'];
}

const memory = (mb) => (mb >= 1024 ? `${Math.round((mb / 1024) * 10) / 10} GB` : `${mb} MB`);

function render(instances) {
  const running = instances.filter((i) => stateOf(i)[1] === 'ok').length;
  document.getElementById('summary').textContent = `${running} of ${instances.length} running`;
  if (instances.length === 0)
    return list.replaceChildren(el('li', 'msg', 'No instances on this account.'));
  list.replaceChildren(
    ...instances.map((i) => {
      const [label, tone] = stateOf(i);
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = tone;
      li.append(
        dot,
        priv(el('span', 'name', String(i.label || i.hostname || i.main_ip || 'Instance'))),
        el('span', 'side', `${label} · ${String(i.region ?? '')}`),
      );
      const parts = [
        String(i.plan ?? ''),
        Number(i.vcpu_count) > 0 ? `${Number(i.vcpu_count)} vCPU` : '',
        Number(i.ram) > 0 ? memory(Number(i.ram)) : '',
        String(i.os ?? ''),
        i.main_ip && i.main_ip !== '0.0.0.0' ? String(i.main_ip) : '',
      ];
      li.append(priv(el('span', 'sub', parts.filter(Boolean).join(' · '))));
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  try {
    const res = await dash.fetch('https://api.vultr.com/v2/instances?per_page=100', {
      headers: { authorization: 'Bearer {{secrets.VULTR_KEY}}' },
    });
    if (res.status === 401 || res.status === 403)
      return show(
        `Vultr answered ${res.status}. Check the key and that its access control allows all IPv4.`,
      );
    if (!res.ok) return show(`Vultr answered ${res.status}.`);
    const data = /** @type {any} */ (await res.json());
    render((Array.isArray(data.instances) ? data.instances : []).filter((i) => i && i.id));
  } catch (err) {
    dash.log('Vultr call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND') return show('Add your Vultr API key in settings.');
    show(`Could not reach Vultr (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.refresh(300, load);
dash.onProps(load);
