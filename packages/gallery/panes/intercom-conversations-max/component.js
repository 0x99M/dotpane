// Intercom team inbox every 5 minutes: open and snoozed conversations with wait times, counts per
// teammate and per team, and buttons to snooze or close a conversation. Teammates, teams and
// your own admin id are read once an hour.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.intercom.io';
const HEADERS = {
  authorization: 'Bearer {{secrets.INTERCOM_TOKEN}}',
  'intercom-version': '2.11',
  accept: 'application/json',
  'content-type': 'application/json',
};
const TABS = ['queue', 'people', 'teams', 'waits'];
/** Wait-time buckets: label and upper bound in seconds. @type {[string, number][]} */
const BUCKETS = [
  ['Under 1 hour', 3600],
  ['1–4 hours', 4 * 3600],
  ['4–24 hours', 86400],
  ['1–3 days', 3 * 86400],
  ['Over 3 days', Infinity],
];
let tab = 'queue';
let meta = null;
let metaAt = 0;
let convs = [];

class Answer extends Error {}

async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, { ...init, headers: HEADERS });
  if (!res.ok)
    throw new Answer(
      `Intercom answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the access token and its permissions' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

function plain(html) {
  return String(html ?? '')
    .replace(/<[^>]*>/gu, ' ')
    .replace(/&nbsp;/gu, ' ')
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&quot;/gu, '"')
    .replace(/&#39;/gu, "'")
    .replace(/&amp;/gu, '&')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Marks a value that is private to the user, so a shared picture can blur it. */
function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
}

function span(cls, text) {
  const s = document.createElement('span');
  s.className = cls;
  s.textContent = text;
  return s;
}

function length(seconds) {
  const min = Math.round(seconds / 60);
  if (!Number.isFinite(min)) return '–';
  if (min < 60) return `${String(Math.max(min, 1))} min`;
  return min < 2880 ? `${String(Math.round(min / 60))} h` : `${String(Math.round(min / 1440))} d`;
}

const now = () => Date.now() / 1000;
const waitOf = (c) => (Number.isFinite(c.waiting_since) ? now() - c.waiting_since : NaN);
const isOpen = (c) => c.state !== 'snoozed';

async function loadMeta() {
  if (meta && Date.now() - metaAt < 3_600_000) return;
  // Names are a nicety: without them the queue still loads, and the search reports a bad token.
  const [me, admins, teams] = await Promise.all(
    ['/me', '/admins', '/teams'].map((p) => call(p).catch(() => null)),
  );
  meta = {
    me: me?.id ? String(me.id) : '',
    admins: new Map(
      (Array.isArray(admins?.admins) ? admins.admins : []).map((a) => [
        String(a.id),
        String(a.name || a.email || 'Teammate'),
      ]),
    ),
    teams: new Map(
      (Array.isArray(teams?.teams) ? teams.teams : []).map((t) => [
        String(t.id),
        String(t.name || 'Team'),
      ]),
    ),
  };
  if (me?.id) metaAt = Date.now();
}

async function load() {
  try {
    const [, body] = await Promise.all([
      loadMeta(),
      call('/conversations/search', {
        method: 'POST',
        body: JSON.stringify({
          query: {
            operator: 'OR',
            value: [
              { field: 'state', operator: '=', value: 'open' },
              { field: 'state', operator: '=', value: 'snoozed' },
            ],
          },
          pagination: { per_page: 150 },
        }),
      }),
    ]);
    convs = (Array.isArray(body?.conversations) ? body.conversations : []).filter(
      (c) => c && /^\d+$/u.test(String(c.id)),
    );
    const more = Number(body?.total_count) > convs.length;
    render();
    note.textContent =
      (more ? `Showing the newest ${String(convs.length)} of ${String(body.total_count)} · ` : '') +
      `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Intercom (${String(err?.code ?? 'error')}).`;
  }
}

const adminName = (id) => (id ? (meta?.admins.get(String(id)) ?? 'Teammate') : 'Unassigned');
const teamName = (id) => (id ? (meta?.teams.get(String(id)) ?? 'Team') : 'No team');

function render() {
  const open = convs.filter(isOpen);
  const waiting = open.filter((c) => Number.isFinite(c.waiting_since));
  const longest = Math.max(0, ...waiting.map(waitOf));
  $('count').textContent = `${String(open.length)} open`;
  $('t-open').textContent = String(open.length);
  $('t-waiting').textContent = String(waiting.length);
  $('t-unassigned').textContent = String(
    open.filter((c) => !c.admin_assignee_id && !c.team_assignee_id).length,
  );
  $('t-snoozed').textContent = String(convs.length - open.length);
  $('t-longest').textContent = waiting.length ? length(longest) : '–';

  for (const name of TABS) $(`tab-${name}`).setAttribute('aria-selected', String(name === tab));
  const list = $('list');
  list.className = tab === 'queue' ? 'list' : 'list bars';
  let rows;
  if (tab === 'queue') {
    rows = [...open]
      .sort((a, b) => (waitOf(b) || -1) - (waitOf(a) || -1))
      .concat(convs.filter((c) => !isOpen(c)))
      .map(row);
  } else if (tab === 'waits') {
    const counts = BUCKETS.map(() => 0);
    for (const c of waiting) {
      const w = waitOf(c);
      counts[BUCKETS.findIndex(([, max]) => w < max)] += 1;
    }
    const top = Math.max(1, ...counts);
    rows = BUCKETS.map(([label], i) => bar(label, `${String(counts[i])} waiting`, counts[i] / top));
  } else {
    const key = tab === 'people' ? 'admin_assignee_id' : 'team_assignee_id';
    const name = tab === 'people' ? adminName : teamName;
    const groups = new Map();
    for (const c of open) {
      const k = c[key] ? String(c[key]) : '';
      const g = groups.get(k) ?? { n: 0, w: 0, oldest: 0 };
      g.n += 1;
      if (Number.isFinite(c.waiting_since)) {
        g.w += 1;
        g.oldest = Math.max(g.oldest, waitOf(c));
      }
      groups.set(k, g);
    }
    const top = Math.max(1, ...[...groups.values()].map((g) => g.n));
    rows = [...groups.entries()]
      .sort((a, b) => b[1].n - a[1].n)
      .map(([k, g]) =>
        bar(
          name(k),
          `${String(g.n)} open · ${String(g.w)} waiting${g.w ? ` · oldest ${length(g.oldest)}` : ''}`,
          g.n / top,
        ),
      );
  }
  if (rows.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No open conversations.';
    rows = [li];
  }
  list.replaceChildren(...rows);
}

function bar(label, value, share) {
  const li = document.createElement('li');
  const fill = span('fill', '');
  fill.style.width = `${String(Math.max(2, Math.round(share * 100)))}%`;
  li.append(span('main', label), span('amount', value), fill);
  return li;
}

function row(c) {
  const li = document.createElement('li');
  const author = c.source?.author ?? {};
  const wait = waitOf(c);
  const snoozed = !isOpen(c);
  li.append(
    priv(span('main', String(author.name || author.email || 'Customer'))),
    span(
      `amount${Number.isFinite(wait) && !snoozed ? ' wait' : ''}`,
      snoozed
        ? `Snoozed till ${new Date(c.snoozed_until * 1000).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`
        : Number.isFinite(wait)
          ? `waiting ${length(wait)}`
          : 'Replied',
    ),
    priv(span('text', plain(c.title || c.source?.subject || c.source?.body) || 'No message text')),
    priv(
      span(
        'meta',
        `${adminName(c.admin_assignee_id)}${c.team_assignee_id ? ` · ${teamName(c.team_assignee_id)}` : ''}${c.priority === 'priority' ? ' · Priority' : ''}`,
      ),
    ),
  );
  if (snoozed || !meta?.me) return li;
  const actions = document.createElement('div');
  actions.className = 'move';
  const until = document.createElement('select');
  until.setAttribute('aria-label', 'Snooze for');
  for (const [value, text] of [
    ['1h', '1 hour'],
    ['4h', '4 hours'],
    ['tomorrow', 'Tomorrow 9:00'],
    ['monday', 'Monday 9:00'],
  ]) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = text;
    until.append(option);
  }
  const snooze = button('Snooze');
  snooze.addEventListener('click', () => void act(c, 'snooze', snooze, until.value));
  const close = button('Close');
  close.className = 'danger';
  close.addEventListener('click', () => {
    if (close.dataset.armed !== 'true') {
      close.dataset.armed = 'true';
      close.textContent = 'Click again to close';
      setTimeout(() => {
        close.dataset.armed = 'false';
        close.textContent = 'Close';
      }, 4000);
      return;
    }
    void act(c, 'close', close, '');
  });
  actions.append(until, snooze, close);
  li.append(actions);
  return li;
}

function button(text) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  return b;
}

function snoozeTime(choice) {
  const d = new Date();
  if (choice === '1h') return Math.floor(d.getTime() / 1000) + 3600;
  if (choice === '4h') return Math.floor(d.getTime() / 1000) + 4 * 3600;
  d.setHours(9, 0, 0, 0);
  if (choice === 'monday') d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7));
  else d.setDate(d.getDate() + 1);
  return Math.floor(d.getTime() / 1000);
}

async function act(c, kind, btn, choice) {
  if (!meta?.me) return;
  btn.disabled = true;
  btn.textContent = kind === 'close' ? 'Closing…' : 'Snoozing…';
  try {
    await call(`/conversations/${String(c.id)}/parts`, {
      method: 'POST',
      body: JSON.stringify(
        kind === 'close'
          ? { message_type: 'close', type: 'admin', admin_id: meta.me }
          : { message_type: 'snoozed', admin_id: meta.me, snoozed_until: snoozeTime(choice) },
      ),
    });
    note.textContent = kind === 'close' ? 'Conversation closed.' : 'Conversation snoozed.';
    await load();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? `${err.message} Snooze and close need Write conversations access.`
        : `Couldn't reach Intercom (${String(err?.code ?? 'error')}).`;
    btn.disabled = false;
    btn.textContent = kind === 'close' ? 'Close' : 'Snooze';
  }
}

for (const name of TABS)
  $(`tab-${name}`).addEventListener('click', () => {
    tab = name;
    render();
  });

dash.refresh(300, load);
