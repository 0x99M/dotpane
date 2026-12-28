// Front across up to three inboxes every 10 minutes: one queue of open conversations, the longest
// waiting first, with counts per inbox, tag and teammate, and an Archive button on each
// conversation. The list of inboxes is read once an hour.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api2.frontapp.com';
const HEADERS = { authorization: 'Bearer {{secrets.FRONT_TOKEN}}', accept: 'application/json' };
const OPEN = 'q%5Bstatuses%5D%5B%5D=unassigned&q%5Bstatuses%5D%5B%5D=assigned';
const MAX_INBOXES = 3;
const TABS = ['queue', 'inboxes', 'tags', 'people'];
let tab = 'queue';
let inboxes = null;
let inboxesAt = 0;
/** @type {{ inbox: any, list: any[], more: boolean }[]} */
let boxes = [];
const archived = new Set();

class Answer extends Error {}

/** @param {string} path @param {DashFetchInit} [init] */
async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, {
    ...init,
    headers: { ...HEADERS, ...init.headers },
  });
  if (!res.ok)
    throw new Answer(
      `Front answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API token and its inbox access' : ''}.`,
    );
  return res.status === 204 ? null : /** @type {Promise<any>} */ (res.json());
}

function length(seconds) {
  const min = Math.round(seconds / 60);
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

const waitOf = (c) =>
  Number.isFinite(c.waiting_since) ? Date.now() / 1000 - c.waiting_since : NaN;
const personOf = (c) =>
  c.assignee
    ? String(c.assignee.first_name || c.assignee.username || c.assignee.email || 'Teammate')
    : 'Unassigned';

function chosen() {
  const wanted = (Array.isArray(dash.props.inboxes) ? dash.props.inboxes : [])
    .map((x) => String(x).trim().toLowerCase())
    .filter(Boolean);
  if (wanted.length === 0) return { picked: inboxes.slice(0, MAX_INBOXES), missing: [] };
  const picked = [];
  const missing = [];
  for (const w of wanted) {
    const i = inboxes.find(
      (x) => String(x.id).toLowerCase() === w || String(x.name).toLowerCase() === w,
    );
    if (i && !picked.includes(i)) picked.push(i);
    else if (!i) missing.push(w);
  }
  return { picked: picked.slice(0, MAX_INBOXES), missing };
}

async function load() {
  try {
    if (!inboxes || Date.now() - inboxesAt > 3_600_000) {
      const body = await call('/inboxes');
      inboxes = (Array.isArray(body?._results) ? body._results : []).filter((i) =>
        /^inb_[a-z0-9]+$/iu.test(String(i?.id)),
      );
      inboxesAt = Date.now();
    }
    const { picked, missing } = chosen();
    boxes = await Promise.all(
      picked.map(async (inbox) => {
        const body = await call(`/inboxes/${String(inbox.id)}/conversations?${OPEN}&limit=100`);
        return {
          inbox,
          list: (Array.isArray(body?._results) ? body._results : []).filter((c) =>
            /^cnv_[a-z0-9]+$/iu.test(String(c?.id)),
          ),
          more: Boolean(body?._pagination?.next),
        };
      }),
    );
    archived.clear();
    render();
    note.textContent =
      (picked.length === 0 ? 'No inboxes for this token. ' : '') +
      (missing.length ? `Not found: ${missing.join(', ')}. ` : '') +
      `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Front (${String(err?.code ?? 'error')}).`;
  }
}

function render() {
  const all = boxes.flatMap((b) =>
    b.list.filter((c) => !archived.has(c.id)).map((c) => ({ c, inbox: b.inbox })),
  );
  const waits = all.map(({ c }) => waitOf(c)).filter(Number.isFinite);
  const more = boxes.some((b) => b.more);
  $('count').textContent = boxes.map((b) => String(b.inbox.name || 'Inbox')).join(' · ');
  $('t-open').textContent = `${String(all.length)}${more ? '+' : ''}`;
  $('t-unassigned').textContent = String(all.filter(({ c }) => !c.assignee).length);
  $('t-day').textContent = String(waits.filter((w) => w > 86400).length);
  $('t-longest').textContent = waits.length ? length(Math.max(...waits)) : '–';

  for (const name of TABS) $(`tab-${name}`).setAttribute('aria-selected', String(name === tab));
  const list = $('list');
  list.className = tab === 'queue' ? 'list' : 'list bars';
  let rows;
  if (tab === 'queue') {
    rows = all
      .sort((a, b) => (waitOf(b.c) || -1) - (waitOf(a.c) || -1))
      .slice(0, 150)
      .map(({ c, inbox }) => row(c, inbox));
  } else {
    const groups = new Map();
    const bump = (key, c) => {
      const g = groups.get(key) ?? { n: 0, u: 0 };
      g.n += 1;
      if (!c.assignee) g.u += 1;
      groups.set(key, g);
    };
    if (tab === 'inboxes')
      for (const b of boxes) {
        groups.set(String(b.inbox.name || 'Inbox'), { n: 0, u: 0 });
        for (const c of b.list) if (!archived.has(c.id)) bump(String(b.inbox.name || 'Inbox'), c);
      }
    for (const { c } of all) {
      if (tab === 'people') bump(personOf(c), c);
      if (tab === 'tags') {
        const names = (Array.isArray(c.tags) ? c.tags : [])
          .map((t) => String(t?.name ?? ''))
          .filter(Boolean);
        for (const n of names.length ? names : ['No tag']) bump(n, c);
      }
    }
    const top = Math.max(1, ...[...groups.values()].map((g) => g.n));
    rows = [...groups.entries()]
      .sort((a, b) => b[1].n - a[1].n)
      .map(([name, g]) => {
        const li = document.createElement('li');
        const fill = span('fill', '');
        fill.style.width = `${String(Math.max(2, Math.round((g.n / top) * 100)))}%`;
        li.append(
          span('main', name),
          span(
            'amount',
            `${String(g.n)} open${tab === 'people' ? '' : ` · ${String(g.u)} unassigned`}`,
          ),
          fill,
        );
        return li;
      });
  }
  if (rows.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No open conversations.';
    rows = [li];
  }
  list.replaceChildren(...rows);
}

function row(c, inbox) {
  const li = document.createElement('li');
  const wait = waitOf(c);
  const tags = (Array.isArray(c.tags) ? c.tags : [])
    .map((t) => String(t?.name ?? ''))
    .filter(Boolean)
    .join(', ');
  li.append(
    span('main', String(c.subject || 'No subject')),
    span(`amount${wait > 3600 ? ' wait' : ''}`, Number.isFinite(wait) ? length(wait) : ''),
    span(
      'meta',
      [
        String(inbox.name || 'Inbox'),
        String(c.recipient?.name || c.recipient?.handle || 'Unknown contact'),
        personOf(c),
        tags && `# ${tags}`,
      ]
        .filter(Boolean)
        .join(' · '),
    ),
  );
  const actions = document.createElement('div');
  actions.className = 'move';
  const archive = document.createElement('button');
  archive.type = 'button';
  archive.className = 'danger';
  archive.textContent = 'Archive';
  archive.addEventListener('click', () => {
    if (archive.dataset.armed !== 'true') {
      archive.dataset.armed = 'true';
      archive.textContent = 'Click again to archive';
      setTimeout(() => {
        if (archive.disabled) return;
        archive.dataset.armed = 'false';
        archive.textContent = 'Archive';
      }, 4000);
      return;
    }
    void archiveIt(c, archive);
  });
  actions.append(archive);
  li.append(actions);
  return li;
}

async function archiveIt(c, button) {
  button.disabled = true;
  button.textContent = 'Archiving…';
  try {
    await call(`/conversations/${String(c.id)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'archived' }),
    });
    archived.add(c.id);
    note.textContent = `Archived "${String(c.subject || 'No subject')}".`;
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? `${err.message} Archiving needs a token that can write conversations.`
        : `Couldn't reach Front (${String(err?.code ?? 'error')}).`;
    button.disabled = false;
    button.dataset.armed = 'false';
    button.textContent = 'Archive';
  }
}

for (const name of TABS)
  $(`tab-${name}`).addEventListener('click', () => {
    tab = name;
    render();
  });

dash.refresh(600, load);
dash.onProps(() => void load());
