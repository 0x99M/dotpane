// Asks the Better Stack Uptime API for your monitors every 5 minutes and lists them with their
// state, the ones that are down first.
const STATUS = {
  down: ['Down', 'bad', 0],
  validating: ['Recovering', 'warn', 1],
  up: ['Up', 'ok', 2],
  maintenance: ['Maintenance', 'info', 3],
  pending: ['Pending', 'off', 4],
  paused: ['Paused', 'off', 4],
};

const list = document.getElementById('list');
const msg = document.getElementById('msg');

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

function ago(time) {
  if (!Number.isFinite(time)) return 'not checked yet';
  const min = Math.round((Date.now() - time) / 60000);
  if (min < 60) return `checked ${Math.max(min, 1)} min ago`;
  return min < 1440
    ? `checked ${Math.round(min / 60)} h ago`
    : `checked ${Math.round(min / 1440)} d ago`;
}

function render(monitors) {
  const rows = monitors
    .map((m) => ({
      a: m.attributes ?? {},
      s: STATUS[m.attributes?.status] ?? ['Unknown', 'off', 5],
    }))
    .sort((x, y) => x.s[2] - y.s[2]);
  const up = rows.filter((r) => r.a.status === 'up').length;
  const down = rows.filter((r) => r.a.status === 'down').length;
  document.getElementById('counts').textContent = `${up} up · ${down} down`;
  if (rows.length === 0) return list.replaceChildren(el('li', 'msg', 'No monitors yet.'));
  list.replaceChildren(
    ...rows.map(({ a, s }) => {
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = s[1];
      li.append(dot, priv(el('span', 'name', String(a.pronounceable_name || a.url || 'Monitor'))));
      li.append(el('span', 'side', s[0]));
      li.append(
        priv(el('span', 'sub', `${String(a.url ?? '')} · ${ago(Date.parse(a.last_checked_at))}`)),
      );
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  try {
    const res = await dash.fetch('https://uptime.betterstack.com/api/v2/monitors?per_page=100', {
      headers: { authorization: 'Bearer {{secrets.BETTERSTACK_TOKEN}}' },
    });
    if (!res.ok) return show(`Better Stack answered ${res.status}. Check the API token.`);
    const data = /** @type {any} */ (await res.json());
    render((Array.isArray(data.data) ? data.data : []).filter(Boolean));
  } catch (err) {
    dash.log('Better Stack call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your Better Stack API token in settings.');
    show(`Could not reach Better Stack (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.refresh(300, load);
dash.onProps(load);
