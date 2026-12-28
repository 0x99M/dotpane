// Asks the DigitalOcean API for your droplets every 5 minutes and lists each with its state,
// region, size and public address; the header adds up the monthly list price.
const STATUS = {
  active: ['Running', 'ok'],
  new: ['Creating', 'warn'],
  off: ['Off', 'bad'],
  archive: ['Archived', 'off'],
};

const list = document.getElementById('list');
const msg = document.getElementById('msg');
const dollars = new Intl.NumberFormat(undefined, {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});

const priv = (node) => {
  node.dataset.dashPrivate = '';
  return node;
};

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

function render(droplets) {
  const running = droplets.filter((d) => d.status === 'active').length;
  const monthly = droplets.reduce((sum, d) => sum + (Number(d.size?.price_monthly) || 0), 0);
  document.getElementById('summary').textContent =
    `${running} of ${droplets.length} running · ${dollars.format(monthly)}/mo`;
  if (droplets.length === 0)
    return list.replaceChildren(el('li', 'msg', 'No droplets on this account.'));
  list.replaceChildren(
    ...droplets.map((d) => {
      const [label, tone] = STATUS[d.status] ?? [String(d.status ?? 'Unknown'), 'off'];
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = tone;
      li.append(
        dot,
        priv(el('span', 'name', String(d.name ?? 'Droplet'))),
        el('span', 'side', `${label} · ${String(d.region?.slug ?? '')}`),
      );
      const v4 = Array.isArray(d.networks?.v4) ? d.networks.v4 : [];
      const ip = v4.find((n) => n?.type === 'public')?.ip_address;
      const parts = [
        String(d.size_slug ?? ''),
        Number(d.vcpus) > 0 ? `${Number(d.vcpus)} vCPU` : '',
        Number(d.memory) > 0 ? memory(Number(d.memory)) : '',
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
    const res = await dash.fetch('https://api.digitalocean.com/v2/droplets?per_page=100', {
      headers: { authorization: 'Bearer {{secrets.DO_TOKEN}}' },
    });
    if (!res.ok) return show(`DigitalOcean answered ${res.status}. Check the token.`);
    const data = /** @type {any} */ (await res.json());
    render((Array.isArray(data.droplets) ? data.droplets : []).filter(Boolean));
  } catch (err) {
    dash.log('DigitalOcean call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your DigitalOcean token in settings.');
    show(`Could not reach DigitalOcean (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.refresh(300, load);
dash.onProps(load);
