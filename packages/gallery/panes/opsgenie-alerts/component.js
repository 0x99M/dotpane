// Runs your Opsgenie alert search (open alerts by default) every 5 minutes on the US or EU API,
// counts the alerts by priority and lists them highest priority first, then newest.
const HOSTS = {
  'US (api.opsgenie.com)': 'api.opsgenie.com',
  'EU (api.eu.opsgenie.com)': 'api.eu.opsgenie.com',
};
const PRIORITY = { P1: 'bad', P2: 'bad', P3: 'warn', P4: 'info', P5: 'off' };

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

function age(iso) {
  const t = Date.parse(String(iso ?? ''));
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  return `${Math.floor(s / 86400)} d`;
}

const prio = (a) => (typeof a?.priority === 'string' && a.priority in PRIORITY ? a.priority : 'P3');

function render(data) {
  const alerts = (Array.isArray(data?.data) ? data.data : []).filter((a) => a && a.id);
  const unacked = alerts.filter((a) => !a.acknowledged && a.status !== 'closed').length;
  document.getElementById('summary').textContent = `${alerts.length}${
    data?.paging?.next ? '+' : ''
  } alerts${unacked ? ` · ${unacked} unacknowledged` : ''}`;
  const counts = new Map();
  for (const a of alerts) counts.set(prio(a), (counts.get(prio(a)) ?? 0) + 1);
  document.getElementById('counts').replaceChildren(
    ...Object.keys(PRIORITY)
      .filter((p) => counts.has(p))
      .map((p) => {
        const chip = el('span', 'chip', `${p} ${counts.get(p)}`);
        chip.dataset.tone = PRIORITY[p];
        return chip;
      }),
  );
  if (alerts.length === 0)
    return list.replaceChildren(el('li', 'msg', 'No alerts match. All quiet.'));
  alerts.sort(
    (a, b) =>
      prio(a).localeCompare(prio(b)) ||
      (Date.parse(String(b.createdAt)) || 0) - (Date.parse(String(a.createdAt)) || 0),
  );
  list.replaceChildren(
    ...alerts.map((a) => {
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = PRIORITY[prio(a)];
      li.append(
        dot,
        el('span', 'name', String(a.message ?? 'Alert')),
        el('span', 'side', age(a.createdAt)),
      );
      const acked = a.acknowledged
        ? `acked${a.report?.acknowledgedBy ? ` by ${String(a.report.acknowledgedBy)}` : ''}`
        : 'not acked';
      const count = Number(a.count) > 1 ? `${Number(a.count)}×` : '';
      const tags = (Array.isArray(a.tags) ? a.tags : []).slice(0, 2).map(String).join(' ');
      li.append(
        el(
          'span',
          'sub',
          [
            a.tinyId ? `#${String(a.tinyId)} ${prio(a)}` : prio(a),
            a.status === 'closed' ? 'closed' : acked,
            a.snoozed ? 'snoozed' : '',
            count,
            String(a.source ?? ''),
            tags,
          ]
            .filter(Boolean)
            .join(' · '),
        ),
      );
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  const host = HOSTS[String(dash.props.region)] ?? 'api.opsgenie.com';
  const query = String(dash.props.query ?? '').trim();
  const q = query ? `&query=${encodeURIComponent(query)}` : '';
  try {
    const res = await dash.fetch(
      `https://${host}/v2/alerts?limit=100&sort=createdAt&order=desc${q}`,
      { headers: { authorization: 'GenieKey {{secrets.OPSGENIE_API_KEY}}' } },
    );
    if (res.status === 401 || res.status === 403)
      return show(`Opsgenie answered ${res.status}. Check the API key and the US/EU setting.`);
    if (res.status === 422) return show('Opsgenie could not read the search query in settings.');
    if (!res.ok) return show(`Opsgenie answered ${res.status}. Try again later.`);
    render(/** @type {any} */ (await res.json()));
  } catch (err) {
    dash.log('Opsgenie call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your Opsgenie API key in settings.');
    show(`Could not reach Opsgenie (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.refresh(300, load);
dash.onProps(load);
