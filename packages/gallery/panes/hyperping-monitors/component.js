// Every 5 minutes: your Hyperping monitors, down ones first, with a note when a monitor's
// certificate or domain is inside its alert window.
const API = 'https://api.hyperping.io';
const AUTH = { authorization: 'Bearer {{secrets.HYPERPING_TOKEN}}' };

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

/** @returns {[string, string, number]} label, tone, sort rank */
function stateOf(m) {
  if (m.paused) return ['Paused', 'off', 2];
  if (m.status === 'down') return ['Down', 'bad', 0];
  if (m.status === 'up') return ['Up', 'ok', 1];
  return ['Pending', 'off', 3];
}

function every(seconds) {
  const s = Number(seconds);
  if (!Number.isFinite(s) || s <= 0) return '';
  if (s < 60) return `every ${s} s`;
  return s < 3600 ? `every ${Math.round(s / 60)} min` : `every ${Math.round(s / 3600)} h`;
}

function target(m) {
  const url = String(m.url ?? '');
  const port = m.protocol === 'port' && Number(m.port) > 0 ? `:${m.port}` : '';
  return url ? `${url}${port}` : String(m.protocol ?? '');
}

/** A warning when the certificate or domain expires inside the monitor's alert window. */
function expiry(m) {
  const notes = [];
  const ssl = Number(m.ssl_expiration);
  if (m.ssl_expiration !== null && Number.isFinite(ssl) && ssl <= (Number(m.ssl_alert_days) || 30))
    notes.push(ssl <= 0 ? 'Certificate expired' : `Certificate expires in ${ssl} d`);
  const domain = Number(m.domain_expiration);
  if (
    m.domain_expiration !== null &&
    Number.isFinite(domain) &&
    domain <= (Number(m.domain_alert_days) || 30)
  )
    notes.push(domain <= 0 ? 'Domain expired' : `Domain expires in ${domain} d`);
  return notes.join(' · ');
}

function render(monitors) {
  const counts = { Up: 0, Down: 0, Paused: 0 };
  for (const m of monitors) {
    const label = stateOf(m)[0];
    if (label in counts) counts[label] += 1;
  }
  document.getElementById('counts').textContent =
    `${counts.Up} up · ${counts.Down} down · ${counts.Paused} paused`;
  const onlyTrouble = dash.props.show === 'Only down or paused';
  const shown = monitors
    .filter((m) => !onlyTrouble || stateOf(m)[2] !== 1)
    .sort((a, b) => stateOf(a)[2] - stateOf(b)[2]);
  if (shown.length === 0) {
    list.replaceChildren(
      el('li', 'msg', monitors.length ? 'Every monitor is up.' : 'No monitors in this project.'),
    );
    return;
  }
  list.replaceChildren(
    ...shown.map((m) => {
      const [label, tone] = stateOf(m);
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = tone;
      const chip = el('span', 'chip', label);
      chip.dataset.tone = tone;
      const regions = Array.isArray(m.regions) ? m.regions.length : 0;
      const where = regions ? `from ${regions} ${regions === 1 ? 'region' : 'regions'}` : '';
      li.append(
        dot,
        priv(el('span', 'name', String(m.name || m.url || 'Monitor'))),
        chip,
        priv(
          el(
            'span',
            'sub',
            [target(m), every(m.check_frequency), where].filter(Boolean).join(' · '),
          ),
        ),
      );
      const note = expiry(m);
      if (note) li.append(el('span', 'warn', note));
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  try {
    const res = await dash.fetch(`${API}/v1/monitors`, { headers: AUTH });
    if (res.status === 401 || res.status === 403)
      return show(`Hyperping answered ${res.status}. Check the API token in settings.`);
    if (!res.ok) return show(`Hyperping answered ${res.status}. Trying again in 5 minutes.`);
    const data = /** @type {any} */ (await res.json());
    render(Array.isArray(data) ? data.filter(Boolean) : []);
  } catch (err) {
    dash.log('Hyperping call failed:', err.code ?? err);
    show(
      err.code === 'PROXY_SECRET_NOT_BOUND'
        ? 'Add your Hyperping API token in settings.'
        : `Could not reach Hyperping (${String(err.code ?? 'bad answer')}).`,
    );
  }
}

dash.refresh(300, load);
dash.onProps(load);
