// Lists the open work items of a Plane Cloud project every 10 minutes, most urgent first, with
// their state, priority and target date. The project's ID is looked up once per settings change.
const API = 'https://api.plane.so/api/v1/workspaces';
const AUTH = { 'x-api-key': '{{secrets.PLANE_KEY}}' };
const PRIORITY = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 };
const list = document.getElementById('list');
const title = document.getElementById('title');
const note = document.getElementById('note');
const message = document.getElementById('message');

let project = null;

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function problem(err) {
  if (err?.status === 401 || err?.status === 403)
    return `Plane answered ${err.status}; check the API key and workspace.`;
  if (err?.status === 404) return 'Plane has no such workspace or project for this key.';
  if (err?.status === 429) return 'Plane is limiting calls; trying again soon.';
  if (err?.status) return `Plane answered ${err.status}.`;
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Plane API key in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'Plane did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach Plane (${code}).`
    : 'Plane sent an answer the pane could not read.';
}

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: AUTH });
  if (!res.ok) throw Object.assign(new Error('plane'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

const results = (data) => (Array.isArray(data) ? data : (data?.results ?? []));
const slug = () =>
  String(dash.props.workspace ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '');

/** The project named by its identifier (e.g. WEB) in settings, or the first project. */
async function findProject(ws) {
  const wanted = String(dash.props.project ?? '')
    .trim()
    .toUpperCase();
  if (project && project.ws === ws && project.wanted === wanted) return project;
  const all = results(await get(`/${ws}/projects/`));
  const p =
    all.find(
      (x) =>
        String(x.identifier).toUpperCase() === wanted || String(x.name).toUpperCase() === wanted,
    ) ?? (wanted ? null : all[0]);
  if (!p) throw Object.assign(new Error('none'), { status: 404 });
  project = { ws, wanted, id: p.id, name: p.name || 'Project', identifier: p.identifier || '' };
  return project;
}

function chip(text, className = 'chip') {
  const span = document.createElement('span');
  span.className = className;
  span.textContent = text;
  return span;
}

async function load() {
  const ws = slug();
  if (ws === '') {
    list.replaceChildren();
    return say('Add your Plane workspace slug in settings (the part after app.plane.so/).');
  }
  try {
    const p = await findProject(ws);
    const items = results(
      await get(
        `/${ws}/projects/${p.id}/work-items/?expand=state&per_page=100&order_by=-updated_at`,
      ),
    );
    const open = items.filter(
      (i) => i.state?.group !== 'completed' && i.state?.group !== 'cancelled',
    );
    const rank = (i) => PRIORITY[i.priority] ?? 4;
    const target = (i) => (typeof i.target_date === 'string' ? i.target_date : '9999-12-31');
    open.sort((a, b) => rank(a) - rank(b) || target(a).localeCompare(target(b)));
    const day = new Date().toISOString().slice(0, 10);
    const late = open.filter((i) => target(i) < day).length;
    title.textContent = `${p.name} · ${open.length} open`;
    note.textContent = late > 0 ? `${late} overdue` : '';
    note.className = late > 0 ? 'late' : '';
    say(open.length === 0 ? 'No open work items in this project.' : '');
    list.replaceChildren(
      ...open.map((i) => {
        const li = document.createElement('li');
        const meta = chip('', 'meta');
        if (i.state?.name) {
          const state = chip(i.state.name, 'chip status');
          if (typeof i.state.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(i.state.color))
            state.style.setProperty('--dot', i.state.color);
          meta.append(state);
        }
        if (i.priority === 'urgent' || i.priority === 'high')
          meta.append(chip(i.priority === 'urgent' ? 'Urgent' : 'High', 'chip hot'));
        else if (i.priority === 'medium' || i.priority === 'low')
          meta.append(chip(i.priority === 'medium' ? 'Medium' : 'Low'));
        if (typeof i.target_date === 'string' && i.target_date)
          meta.append(
            chip(
              `Due ${new Date(`${i.target_date.slice(0, 10)}T12:00:00`).toLocaleDateString([], { day: 'numeric', month: 'short' })}`,
              target(i) < day ? 'chip hot' : 'chip',
            ),
          );
        li.append(
          chip(i.name || 'Untitled', 'name'),
          chip(i.sequence_id ? `${p.identifier}-${i.sequence_id}` : '', 'side'),
          meta,
        );
        return li;
      }),
    );
  } catch (err) {
    project = null;
    dash.log('Plane call failed:', err?.status ?? err?.code ?? err);
    say(problem(err));
  }
}

dash.refresh(600, load);
dash.onProps(load);
