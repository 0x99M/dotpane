// Lists the open conversations of one Front inbox every 5 minutes, the longest waiting first, with
// the contact, the assignee and the tags. The list of inboxes is read once an hour.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api2.frontapp.com';
const HEADERS = { authorization: 'Bearer {{secrets.FRONT_TOKEN}}', accept: 'application/json' };
const OPEN = 'q%5Bstatuses%5D%5B%5D=unassigned&q%5Bstatuses%5D%5B%5D=assigned';
let inboxes = null;
let inboxesAt = 0;

class Answer extends Error {}

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS });
  if (!res.ok)
    throw new Answer(
      `Front answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API token and its inbox access' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

function ago(seconds) {
  const min = Math.round((Date.now() / 1000 - seconds) / 60);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min`;
  return min < 2880 ? `${String(Math.round(min / 60))} h` : `${String(Math.round(min / 1440))} d`;
}

function span(cls, text) {
  const s = document.createElement('span');
  s.className = cls;
  s.textContent = text;
  return s;
}

async function load() {
  const wanted = String(dash.props.inbox ?? '')
    .trim()
    .toLowerCase();
  try {
    if (!inboxes || Date.now() - inboxesAt > 3_600_000) {
      const body = await get('/inboxes');
      inboxes = (Array.isArray(body?._results) ? body._results : []).filter((i) =>
        /^inb_[a-z0-9]+$/iu.test(String(i?.id)),
      );
      inboxesAt = Date.now();
    }
    const inbox =
      inboxes.find(
        (i) => String(i.id).toLowerCase() === wanted || String(i.name).toLowerCase() === wanted,
      ) ?? (wanted ? undefined : inboxes[0]);
    if (!inbox) {
      $('inbox').textContent = 'Front inbox';
      note.textContent = wanted
        ? `No inbox called "${String(dash.props.inbox)}" for this token.`
        : 'No inboxes for this token.';
      $('list').replaceChildren();
      return;
    }
    $('inbox').textContent = String(inbox.name || 'Front inbox');
    const body = await get(`/inboxes/${String(inbox.id)}/conversations?${OPEN}&limit=50`);
    const list = (Array.isArray(body?._results) ? body._results : []).filter((c) => c?.id);
    const waitOf = (c) => (Number.isFinite(c.waiting_since) ? c.waiting_since : Infinity);
    list.sort((a, b) => waitOf(a) - waitOf(b));
    const unassigned = list.filter((c) => !c.assignee).length;
    const more = Boolean(body?._pagination?.next);
    $('count').textContent = `${String(list.length)}${more ? '+' : ''} open`;
    const oldest = list.find((c) => Number.isFinite(c.waiting_since));
    $('summary').textContent =
      `${String(unassigned)} unassigned` +
      (oldest ? ` · longest wait ${ago(oldest.waiting_since)}` : '');
    const rows = list.map((c) => {
      const li = document.createElement('li');
      const subject = span('subject', String(c.subject || 'No subject'));
      if (!c.assignee) subject.append(span('tag', 'Unassigned'));
      const who = String(c.recipient?.name || c.recipient?.handle || 'Unknown contact');
      const owner = c.assignee
        ? `→ ${String(c.assignee.first_name || c.assignee.username || c.assignee.email || 'Teammate')}`
        : '';
      const tags = (Array.isArray(c.tags) ? c.tags : [])
        .map((t) => String(t?.name ?? ''))
        .filter(Boolean)
        .join(', ');
      li.append(
        subject,
        span('wait', Number.isFinite(c.waiting_since) ? ago(c.waiting_since) : ''),
        span('meta', [who, owner, tags && `# ${tags}`].filter(Boolean).join(' · ')),
      );
      return li;
    });
    if (rows.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No open conversations.';
      rows.push(li);
    }
    $('list').replaceChildren(...rows);
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Front (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(300, load);
dash.onProps(() => void load());
