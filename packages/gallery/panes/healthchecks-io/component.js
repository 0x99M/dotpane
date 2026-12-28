// Asks the Healthchecks.io API every 5 minutes for the checks of your project and lists them
// down and late first, with the last ping, the schedule or period, and tags.
const STATUS = {
  down: ['Down', 'bad', 0],
  grace: ['Late', 'warn', 1],
  up: ['Up', 'ok', 3],
  new: ['New', 'info', 2],
  paused: ['Paused', 'off', 4],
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

function ago(value) {
  const t = Date.parse(String(value ?? ''));
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

function period(seconds) {
  const s = Number(seconds);
  if (!Number.isFinite(s) || s <= 0) return '';
  if (s % 86400 === 0) return s === 86400 ? 'daily' : `every ${s / 86400} days`;
  if (s % 3600 === 0) return s === 3600 ? 'hourly' : `every ${s / 3600} h`;
  return `every ${Math.round(s / 60)} min`;
}

const statusOf = (c) => STATUS[c?.status] ?? [String(c?.status ?? 'Unknown'), 'off', 5];

function render(checks) {
  const count = (s) => checks.filter((c) => c.status === s).length;
  const down = count('down');
  const late = count('grace');
  document.getElementById('summary').textContent = [
    down ? `${down} down` : '',
    late ? `${late} late` : '',
    `${count('up')} up`,
  ]
    .filter(Boolean)
    .join(' · ');
  if (checks.length === 0)
    return list.replaceChildren(el('li', 'msg', 'No checks in this project.'));
  checks.sort(
    (a, b) => statusOf(a)[2] - statusOf(b)[2] || String(a.name).localeCompare(String(b.name)),
  );
  list.replaceChildren(
    ...checks.map((c) => {
      const [label, tone] = statusOf(c);
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = tone;
      li.append(
        dot,
        priv(el('span', 'name', String(c.name || c.slug || 'Unnamed check'))),
        el('span', 'side', c.started && c.status !== 'paused' ? `${label} · running` : label),
      );
      const parts = [
        c.last_ping ? `pinged ${ago(c.last_ping)}` : 'never pinged',
        c.schedule
          ? `cron ${String(c.schedule)}${c.tz && c.tz !== 'UTC' ? ` ${String(c.tz)}` : ''}`
          : period(c.timeout),
        String(c.tags ?? '')
          .split(' ')
          .filter(Boolean)
          .map((t) => `#${t}`)
          .join(' '),
      ];
      li.append(el('span', 'sub', parts.filter(Boolean).join(' · ')));
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  try {
    const res = await dash.fetch('https://healthchecks.io/api/v3/checks/', {
      headers: { 'x-api-key': '{{secrets.HC_KEY}}' },
    });
    if (!res.ok) return show(`Healthchecks.io answered ${res.status}. Check the API key.`);
    const data = /** @type {any} */ (await res.json());
    render((Array.isArray(data.checks) ? data.checks : []).filter(Boolean));
  } catch (err) {
    dash.log('Healthchecks.io call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your Healthchecks.io API key in settings.');
    show(`Could not reach Healthchecks.io (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.refresh(300, load);
dash.onProps(load);
