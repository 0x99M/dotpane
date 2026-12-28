// Asks incident.io every 5 minutes for the incidents in triage, active or paused, and lists them
// by severity with reference, status, lead and how long each has been open.
const URL_OPEN =
  'https://api.incident.io/v2/incidents?page_size=50' +
  '&status_category%5Bone_of%5D=triage&status_category%5Bone_of%5D=live&status_category%5Bone_of%5D=paused' +
  '&mode%5Bone_of%5D=standard&mode%5Bone_of%5D=retrospective';
const CATEGORY = { triage: 'warn', live: 'bad', paused: 'info' };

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

function open(value) {
  const t = Date.parse(String(value ?? ''));
  if (!Number.isFinite(t)) return '';
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (m < 60) return `open ${m} min`;
  if (m < 2880) return `open ${Math.floor(m / 60)} h ${m % 60} min`;
  return `open ${Math.floor(m / 1440)} d`;
}

function lead(incident) {
  const roles = Array.isArray(incident.incident_role_assignments)
    ? incident.incident_role_assignments
    : [];
  const found = roles.find((r) => r?.role?.role_type === 'lead' && r.assignee);
  return found ? String(found.assignee.name ?? '') : '';
}

function render(incidents) {
  const live = incidents.filter((i) => i.incident_status?.category === 'live').length;
  document.getElementById('summary').textContent = incidents.length
    ? `${incidents.length} open · ${live} active`
    : 'All clear';
  if (incidents.length === 0)
    return list.replaceChildren(el('li', 'msg', 'No open incidents. Nothing is on fire.'));
  incidents.sort(
    (a, b) =>
      (Number(b.severity?.rank) || 0) - (Number(a.severity?.rank) || 0) ||
      String(a.created_at).localeCompare(String(b.created_at)),
  );
  list.replaceChildren(
    ...incidents.map((i) => {
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = CATEGORY[i.incident_status?.category] ?? 'off';
      const name = el('span', 'name');
      name.dataset.dashPrivate = '';
      if (i.severity?.name) {
        const chip = el('span', 'chip', String(i.severity.name));
        const rank = Number(i.severity.rank) || 0;
        if (rank >= 2) chip.dataset.tone = rank >= 3 ? 'bad' : 'warn';
        name.append(chip, ' ');
      }
      name.append(`${String(i.reference ?? '')} ${String(i.name ?? 'Incident')}`.trim());
      li.append(dot, name, el('span', 'side', String(i.incident_status?.name ?? '')));
      const who = lead(i);
      const parts = [
        open(i.created_at),
        who ? `lead ${who}` : 'no lead yet',
        i.incident_type?.name ? String(i.incident_type.name) : '',
        i.visibility === 'private' ? 'private' : '',
      ];
      li.append(priv(el('span', 'sub', parts.filter(Boolean).join(' · '))));
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  try {
    const res = await dash.fetch(URL_OPEN, {
      headers: { authorization: 'Bearer {{secrets.INCIDENT_IO_KEY}}' },
    });
    if (!res.ok) return show(`incident.io answered ${res.status}. Check the API key.`);
    const data = /** @type {any} */ (await res.json());
    render((Array.isArray(data.incidents) ? data.incidents : []).filter((i) => i && i.id));
  } catch (err) {
    dash.log('incident.io call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your incident.io API key in settings.');
    show(`Could not reach incident.io (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.refresh(300, load);
dash.onProps(load);
