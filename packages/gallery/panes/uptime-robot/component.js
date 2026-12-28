// Asks UptimeRobot (API v2 getMonitors) for your monitors every 5 minutes and lists them, the
// ones that are down first. The read-only key travels as a placeholder in the POST body.
const STATUS = {
  0: ['Paused', 'off', 3],
  1: ['Not checked yet', 'off', 3],
  2: ['Up', 'ok', 2],
  8: ['Seems down', 'warn', 1],
  9: ['Down', 'bad', 0],
};
const TYPE = { 1: 'HTTP', 2: 'Keyword', 3: 'Ping', 4: 'Port', 5: 'Heartbeat' };

const list = document.getElementById('list');
const msg = document.getElementById('msg');
const counts = document.getElementById('counts');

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

function every(seconds) {
  const s = Number(seconds) || 0;
  if (s <= 0) return '';
  return s < 3600 ? `every ${Math.round(s / 60)} min` : `every ${Math.round(s / 3600)} h`;
}

function render(monitors, total = monitors.length) {
  const rows = monitors
    .map((m) => ({ m, s: STATUS[m.status] ?? ['Unknown', 'off', 3] }))
    .sort(
      (a, b) =>
        a.s[2] - b.s[2] || String(a.m.friendly_name).localeCompare(String(b.m.friendly_name)),
    );
  const up = rows.filter((r) => r.m.status === 2).length;
  const down = rows.filter((r) => r.m.status === 8 || r.m.status === 9).length;
  // LR-91: UptimeRobot sends 50 monitors a call; past that, say how many there are in all.
  counts.textContent =
    `${up} up · ${down} down` +
    (total > monitors.length ? ` · ${monitors.length} of ${total} shown` : '');
  if (rows.length === 0) return list.replaceChildren(el('li', 'msg', 'No monitors yet.'));
  list.replaceChildren(
    ...rows.map(({ m, s }) => {
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = s[1];
      const where = [TYPE[m.type] ?? 'Monitor', String(m.url ?? ''), every(m.interval)];
      li.append(
        dot,
        priv(el('span', 'name', String(m.friendly_name ?? 'Monitor'))),
        el('span', 'side', s[0]),
      );
      li.append(priv(el('span', 'sub', where.filter(Boolean).join(' · '))));
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  try {
    const res = await dash.fetch('https://api.uptimerobot.com/v2/getMonitors', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'cache-control': 'no-cache',
      },
      body: 'api_key={{secrets.UPTIMEROBOT_KEY}}&format=json',
    });
    if (!res.ok) return show(`UptimeRobot answered ${res.status}. Check the API key.`);
    const data = /** @type {any} */ (await res.json());
    if (data.stat !== 'ok')
      return show(`UptimeRobot: ${String(data.error?.message ?? 'the call failed')}`);
    const monitors = Array.isArray(data.monitors) ? data.monitors : [];
    const total = Number(data.pagination?.total);
    render(monitors, Number.isFinite(total) ? total : monitors.length);
  } catch (err) {
    dash.log('UptimeRobot call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your UptimeRobot API key in settings.');
    show(`Could not reach UptimeRobot (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.refresh(300, load);
dash.onProps(load);
