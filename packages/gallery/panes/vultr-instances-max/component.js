// Every 10 minutes: your Vultr instances; hourly: the balance, pending charges and account
// bandwidth; every 30 minutes: the picked instance's daily bandwidth. Reboot and Start post after a second click.
const API = 'https://api.vultr.com/v2';
const AUTH = { authorization: 'Bearer {{secrets.VULTR_KEY}}' };
const SVG_NS = 'http://www.w3.org/2000/svg';

const picker = document.getElementById('picker');
const msg = document.getElementById('msg');
const note = document.getElementById('note');
const dollars = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' });
let instances = [];
let picked = '';
let accountAt = 0;
const bandwidth = new Map();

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

function why(err) {
  dash.log('Vultr call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Vultr API key in settings.';
  return err.code ? `Could not reach Vultr (${String(err.code)}).` : String(err.message);
}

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
const gb = (b) => (Number(b) || 0) / 1e9;
const nameOf = (i) => String(i.label || i.hostname || i.main_ip || 'Instance');

async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH, cache });
  if (res.status === 401 || res.status === 403)
    throw new Error(
      `Vultr answered ${res.status}. Check the key and that its access control allows all IPv4.`,
    );
  if (!res.ok) throw new Error(`Vultr answered ${res.status} for ${path.split('?')[0]}.`);
  return /** @type {Promise<any>} */ (res.json());
}

function tile(label, value, title, hide = false) {
  const box = el('div');
  if (title) box.title = title;
  const dd = el('dd', '', value);
  if (hide) dd.dataset.dashPrivate = '';
  box.append(el('dt', '', label), dd);
  return box;
}

async function loadAccount() {
  if (Date.now() - accountAt < 3600000) return;
  accountAt = Date.now();
  const [account, usage] = await Promise.allSettled([
    get('/account', 3600),
    get('/account/bandwidth', 3600),
  ]);
  const tiles = [];
  if (account.status === 'fulfilled') {
    const a = account.value.account ?? {};
    const balance = Number(a.balance);
    if (Number.isFinite(balance))
      tiles.push(
        tile(
          balance <= 0 ? 'Credit' : 'Balance due',
          dollars.format(Math.abs(balance)),
          undefined,
          true,
        ),
      );
    if (Number.isFinite(Number(a.pending_charges)))
      tiles.push(
        tile(
          'Pending charges',
          dollars.format(Number(a.pending_charges)),
          'Charged so far this month',
          true,
        ),
      );
  }
  if (usage.status === 'fulfilled') {
    const now = usage.value.bandwidth?.current_month_to_date ?? {};
    const projected = usage.value.bandwidth?.current_month_projected ?? {};
    tiles.push(
      tile(
        'Bandwidth so far',
        `${(Number(now.gb_in) || 0) + (Number(now.gb_out) || 0)} GB`,
        `In ${Number(now.gb_in) || 0} GB, out ${Number(now.gb_out) || 0} GB`,
      ),
    );
    tiles.push(
      tile('Projected', `${(Number(projected.gb_in) || 0) + (Number(projected.gb_out) || 0)} GB`),
    );
    if (Number(now.overage_cost) > 0)
      tiles.push(tile('Overage', dollars.format(Number(now.overage_cost)), undefined, true));
  }
  if (tiles.length === 0) {
    const failed =
      account.status === 'rejected'
        ? account.reason
        : usage.status === 'rejected'
          ? usage.reason
          : null;
    tiles.push(
      tile('Account', failed ? (failed.code ? why(failed) : 'Not available') : 'Not available'),
    );
  }
  document.getElementById('account').replaceChildren(...tiles);
}

async function loadBandwidth(id, force) {
  const known = bandwidth.get(id);
  if (!force && known && Date.now() - known.at < 1800000) return;
  try {
    const data = await get(`/instances/${encodeURIComponent(id)}/bandwidth`, 1800);
    const days = Object.entries(data.bandwidth ?? {})
      .filter(([day]) => /^\d{4}-\d{2}-\d{2}$/u.test(day))
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([day, v]) => ({ day, in: gb(v?.incoming_bytes), out: gb(v?.outgoing_bytes) }));
    bandwidth.set(id, { at: Date.now(), days });
  } catch (err) {
    bandwidth.set(id, {
      at: Date.now(),
      days: [],
      error: err.code ? why(err) : String(err.message),
    });
  }
}

function chart(days) {
  const svg = document.getElementById('bw');
  const w = 300;
  const h = 60;
  const max = Math.max(...days.map((d) => Math.max(d.in, d.out)), 1e-6);
  const slot = w / Math.max(days.length, 1);
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  const bars = [];
  days.forEach((d, i) => {
    for (const { k, cls, dx } of [
      { k: 'out', cls: 'bar', dx: 0 },
      { k: 'in', cls: 'bar hi', dx: 0.5 },
    ]) {
      const v = d[k];
      const bh = v > 0 ? Math.max((v / max) * (h - 2), 1) : 0;
      const bar = document.createElementNS(SVG_NS, 'rect');
      bar.setAttribute('x', (i * slot + dx * slot).toFixed(2));
      bar.setAttribute('width', Math.max(slot / 2 - 0.5, 0.4).toFixed(2));
      bar.setAttribute('y', (h - bh).toFixed(2));
      bar.setAttribute('height', bh.toFixed(2));
      bar.setAttribute('class', cls);
      const title = document.createElementNS(SVG_NS, 'title');
      title.textContent = `${d.day}: ${k} ${v.toFixed(2)} GB`;
      bar.append(title);
      bars.push(bar);
    }
  });
  svg.replaceChildren(...bars);
}

async function act(i, kind, button) {
  if (button.dataset.armed !== 'true') {
    for (const b of document.querySelectorAll('#actions button'))
      /** @type {HTMLButtonElement} */ (b).dataset.armed = 'false';
    button.dataset.armed = 'true';
    button.textContent = `Click again to ${kind} ${nameOf(i)}`;
    return;
  }
  button.disabled = true;
  button.textContent = 'Sending…';
  try {
    const res = await dash.fetch(`${API}/instances/${encodeURIComponent(i.id)}/${kind}`, {
      method: 'POST',
      headers: AUTH,
    });
    note.textContent = res.ok
      ? `${kind === 'reboot' ? 'Reboot' : 'Start'} sent to ${nameOf(i)}.`
      : `Vultr answered ${res.status}.`;
  } catch (err) {
    note.textContent = why(err);
  }
  renderDetail();
}

function renderDetail() {
  const i = instances.find((x) => x.id === picked);
  if (!i) return;
  const [label, tone] = stateOf(i);
  document.getElementById('dot').dataset.tone = tone;
  document.getElementById('name').textContent = nameOf(i);
  const state = document.getElementById('state');
  state.textContent = label;
  state.dataset.tone = tone;
  document.getElementById('specs').textContent = [
    String(i.region ?? ''),
    String(i.plan ?? ''),
    Number(i.vcpu_count) > 0 ? `${Number(i.vcpu_count)} vCPU` : '',
    Number(i.ram) > 0 ? memory(Number(i.ram)) : '',
    Number(i.disk) > 0 ? `${Number(i.disk)} GB disk` : '',
    String(i.os ?? ''),
    i.main_ip && i.main_ip !== '0.0.0.0' ? String(i.main_ip) : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const data = bandwidth.get(i.id) ?? { days: [] };
  const month = new Date().toISOString().slice(0, 7);
  const thisMonth = data.days.filter((d) => d.day.startsWith(month));
  const used = thisMonth.reduce((s, d) => s + d.in + d.out, 0);
  const allowed = Number(i.allowed_bandwidth) || 0;
  document.getElementById('bw-label').textContent =
    data.error ??
    (data.days.length
      ? `Bandwidth, last ${data.days.length} days · out (ink) and in (lime) · ${used.toFixed(1)} GB this month${allowed ? ` of ${allowed} GB` : ''}`
      : 'Bandwidth: no data yet');
  document
    .getElementById('bw')
    .setAttribute(
      'aria-label',
      data.days.length
        ? `Daily bandwidth over ${data.days.length} days, ${used.toFixed(1)} GB this month`
        : 'No bandwidth data',
    );
  chart(data.days);
  const kinds =
    stateOf(i)[0] === 'Stopped' ? ['start'] : i.power_status === 'running' ? ['reboot'] : [];
  document.getElementById('actions').replaceChildren(
    ...kinds.map((kind) => {
      const button = el('button', 'act', kind === 'reboot' ? 'Reboot' : 'Start');
      button.type = 'button';
      button.addEventListener('click', () => act(i, kind, button));
      return button;
    }),
  );
}

function render() {
  const running = instances.filter((i) => stateOf(i)[1] === 'ok').length;
  document.getElementById('summary').textContent = `${running} of ${instances.length} running`;
  if (instances.length === 0) {
    document.getElementById('name').textContent = 'No instances on this account';
    return;
  }
  picker.replaceChildren(
    ...instances.map((i) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(i.id === picked));
      const dot = el('span', 'dot');
      dot.dataset.tone = stateOf(i)[1];
      button.append(
        dot,
        priv(el('span', 'name', nameOf(i))),
        el('span', 'side', String(i.region ?? '')),
      );
      button.addEventListener('click', async () => {
        picked = i.id;
        note.textContent = '';
        render();
        await loadBandwidth(i.id, false);
        renderDetail();
      });
      li.append(button);
      return li;
    }),
  );
  renderDetail();
}

async function load() {
  msg.hidden = true;
  try {
    const data = await get('/instances?per_page=100');
    instances = (Array.isArray(data.instances) ? data.instances : []).filter((i) => i && i.id);
    if (!instances.some((i) => i.id === picked)) picked = instances[0]?.id ?? '';
    await Promise.all([loadAccount(), picked ? loadBandwidth(picked, false) : null]);
    render();
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(600, load);
dash.onProps(load);
