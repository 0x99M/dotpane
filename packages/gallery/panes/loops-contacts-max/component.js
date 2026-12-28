// Every hour asks Loops for your mailing lists, your latest campaigns (with metrics for the 5
// newest sent ones) and each watched contact. Contacts can be looked up, subscribed or unsubscribed,
// moved between lists (PUT /contacts/update) and added (POST /contacts/create). Removals need a
// second click.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://app.loops.so/api/v1/';
const HEADERS = { authorization: 'Bearer {{secrets.LOOPS_KEY}}', accept: 'application/json' };
const VIEWS = ['Contacts', 'Add', 'Lists', 'Campaigns'];
const number = (n) => new Intl.NumberFormat().format(n);
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const pct = (part, whole) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : '–');

class Answer extends Error {}

let view = VIEWS.includes(String(dash.props.view)) ? String(dash.props.view) : 'Contacts';
let lists = [];
let watched = [];
let found = null;
let campaigns = [];
let loaded = false;

const explain = (status) =>
  `Loops answered ${String(status)}${status === 401 || status === 403 ? ' — check the API key' : status === 409 ? ' — that contact already exists' : status === 429 ? ' — too many calls, try again in a moment' : ''}.`;

async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS, cache });
  if (!res.ok) throw new Answer(explain(res.status));
  return /** @type {Promise<any>} */ (res.json());
}

async function send(method, path, payload) {
  const res = await dash.fetch(`${API}${path}`, {
    method,
    headers: { ...HEADERS, 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  /** @type {any} */
  const body = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new Answer(body?.message ? `Loops: ${String(body.message)}` : explain(res.status));
  return body;
}

function watchList() {
  const raw = Array.isArray(dash.props.emails) ? dash.props.emails : [];
  return [
    ...new Set(raw.map((e) => String(e).trim().toLowerCase()).filter((e) => e.includes('@'))),
  ].slice(0, 10);
}

async function find(email) {
  const body = await get(`contacts/find?email=${encodeURIComponent(email)}`, 0);
  return { email, contact: Array.isArray(body) && body.length > 0 ? body[0] : null };
}

async function load() {
  try {
    const want = watchList();
    const [ls, cs, ...people] = await Promise.all([
      get('lists', 3600),
      get('campaigns?perPage=20', 300),
      ...want.map(find),
    ]);
    lists = Array.isArray(ls) ? ls : [];
    watched = people;
    const all = Array.isArray(cs?.data) ? cs.data : [];
    const sent = all.filter((c) => c?.status === 'Sent').slice(0, 5);
    const metrics = await Promise.all(
      sent.map((c) => get(`campaigns/${encodeURIComponent(String(c.id))}/metrics`, 600)),
    );
    const byId = new Map(sent.map((c, i) => [c.id, metrics[i]]));
    campaigns = all.map((c) => ({ c, m: byId.get(c.id) ?? null }));
    loaded = true;
    note.textContent =
      want.length === 0 && !found
        ? 'Add emails to watch in settings, or look one up.'
        : `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Loops (${String(err?.code ?? 'error')}).`;
  }
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(cls, text) {
  const b = /** @type {HTMLButtonElement} */ (el('button', cls, text));
  b.type = 'button';
  return b;
}

const listName = (id) => String(lists.find((l) => String(l?.id) === id)?.name ?? 'Unknown list');

/** Runs `patch` on the contact in Loops, then shows the new state. */
async function update(entry, patch, done) {
  try {
    await send('PUT', 'contacts/update', {
      email: String(entry.contact.email ?? entry.email),
      ...patch,
    });
    if (patch.mailingLists)
      entry.contact.mailingLists = { ...(entry.contact.mailingLists ?? {}), ...patch.mailingLists };
    if ('subscribed' in patch) entry.contact.subscribed = patch.subscribed;
    note.textContent = done;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Loops (${String(err?.code ?? 'error')}).`;
  }
  render();
}

/** A button that needs a second click when `risky` says so. */
function guarded(b, risky, confirmText, run) {
  b.dataset.armed = 'false';
  b.addEventListener('click', () => {
    if (risky() && b.dataset.armed !== 'true') {
      b.dataset.armed = 'true';
      b.textContent = confirmText;
      return;
    }
    b.disabled = true;
    void run();
  });
  return b;
}

function card(entry, highlight) {
  const li = el('li', highlight ? 'found' : '');
  const c = entry.contact;
  if (!c) {
    li.append(
      el('span', 'main', entry.email),
      el('span', 'amount', ''),
      el('span', 'meta', 'Not in your Loops audience · add it in the Add tab'),
    );
    return li;
  }
  const name = [c.firstName, c.lastName].filter(Boolean).join(' ');
  const right = el('span', 'amount');
  const toggle = guarded(
    button(c.subscribed ? 'act' : 'act primary', c.subscribed ? 'Unsubscribe' : 'Subscribe'),
    () => c.subscribed === true,
    'Click again to unsubscribe',
    () =>
      update(
        entry,
        { subscribed: !c.subscribed },
        `${String(c.email)} is now ${c.subscribed ? 'unsubscribed' : 'subscribed'}.`,
      ),
  );
  right.append(
    el(
      'span',
      c.subscribed ? 'chip good' : 'chip bad',
      c.subscribed ? 'Subscribed' : 'Unsubscribed',
    ),
    ' ',
    toggle,
  );
  li.append(
    el('span', 'main', name || String(c.email ?? entry.email)),
    right,
    el(
      'span',
      'meta',
      [
        name ? String(c.email ?? entry.email) : '',
        c.userGroup ? `group ${String(c.userGroup)}` : '',
        c.source ? `from ${String(c.source)}` : '',
        c.optInStatus ? `opt-in ${String(c.optInStatus)}` : '',
        c.userId ? `user ${String(c.userId)}` : '',
      ]
        .filter(Boolean)
        .join(' · ') || 'No details',
    ),
  );
  if (lists.length > 0) {
    const tags = el('span', 'tags');
    const on = c.mailingLists && typeof c.mailingLists === 'object' ? c.mailingLists : {};
    tags.append(
      ...lists.map((l) => {
        const id = String(l?.id);
        const member = on[id] === true;
        const b = button('chip', String(l?.name || 'List'));
        b.setAttribute('aria-pressed', String(member));
        b.title = member ? 'On this list · click to remove' : 'Not on this list · click to add';
        return guarded(
          b,
          () => member,
          `Remove from ${listName(id)}?`,
          () =>
            update(
              entry,
              { mailingLists: { [id]: !member } },
              `${member ? 'Removed from' : 'Added to'} ${listName(id)}.`,
            ),
        );
      }),
    );
    li.append(tags);
  }
  return li;
}

function contactRows() {
  const rows = [];
  if (found) rows.push(card(found, true));
  rows.push(...watched.filter((w) => w.email !== found?.email).map((w) => card(w, false)));
  return rows.length
    ? rows
    : [el('li', 'empty', 'Look up an email, or add emails to watch in settings.')];
}

function listRows() {
  if (lists.length === 0) return [el('li', 'empty', 'No mailing lists yet.')];
  return lists.map((l) => {
    const li = el('li');
    const members = [...watched, ...(found ? [found] : [])].filter(
      (w) => w.contact?.mailingLists?.[String(l?.id)] === true,
    ).length;
    li.append(
      el('span', 'main', String(l?.name || 'List')),
      el('span', l?.isPublic ? 'chip good' : 'chip', l?.isPublic ? 'Public' : 'Private'),
      el(
        'span',
        'meta',
        [
          String(l?.description ?? ''),
          members > 0 ? `${String(members)} of the contacts shown` : '',
        ]
          .filter(Boolean)
          .join(' · ') || 'No description',
      ),
    );
    return li;
  });
}

function campaignRows() {
  if (campaigns.length === 0) return [el('li', 'empty', 'No campaigns yet.')];
  return campaigns.map(({ c, m }) => {
    const li = el('li');
    const sends = num(m?.sends);
    const right = el('span', 'amount');
    right.append(
      m
        ? `${pct(num(m.opens), sends)} open`
        : el('span', c?.status === 'Sent' ? 'chip good' : 'chip', String(c?.status ?? 'Draft')),
    );
    const t = Date.parse(String(c?.scheduling?.timestamp ?? c?.updatedAt ?? ''));
    li.append(
      el('span', 'main', String(c?.name || 'Campaign')),
      right,
      el(
        'span',
        'meta',
        [
          Number.isFinite(t)
            ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
            : '',
          m ? `${number(sends)} sends` : '',
          m ? `${pct(num(m.clicks), sends)} click` : '',
          m ? `${number(num(m.unsubscribes))} unsubscribed` : '',
          m ? `${number(num(m.hardBounces) + num(m.softBounces))} bounced` : '',
          c?.mailingListId ? listName(String(c.mailingListId)) : '',
        ]
          .filter(Boolean)
          .join(' · '),
      ),
    );
    if (m) {
      const fill = el('span', 'fill');
      fill.style.width = `${String(Math.min(sends > 0 ? (num(m.opens) / sends) * 100 : 0, 100))}%`;
      li.append(fill);
    }
    return li;
  });
}

function renderChecks() {
  $('add-lists').replaceChildren(
    el('legend', '', 'Mailing lists'),
    ...(lists.length === 0
      ? [el('span', 'empty', 'No lists yet')]
      : lists.map((l) => {
          const label = el('label');
          const box = document.createElement('input');
          box.type = 'checkbox';
          box.value = String(l?.id);
          label.append(box, String(l?.name || 'List'));
          return label;
        })),
  );
}

function render() {
  for (const name of VIEWS) $(`tab-${name}`).setAttribute('aria-selected', String(view === name));
  $('find').hidden = view !== 'Contacts';
  $('add').hidden = view !== 'Add';
  $('list').hidden = view === 'Add';
  if (!loaded) return;
  const withMetrics = campaigns.filter((x) => x.m);
  const total = (key) => withMetrics.reduce((s, x) => s + num(x.m[key]), 0);
  $('sends').textContent = number(total('sends'));
  $('open').textContent = pct(total('opens'), total('sends'));
  $('click').textContent = pct(total('clicks'), total('sends'));
  $('unsubs').textContent = number(total('unsubscribes'));
  $('when').textContent = `${String(lists.length)} lists · ${String(campaigns.length)} campaigns`;
  if (view === 'Add') {
    if ($('add-lists').querySelectorAll('input').length !== lists.length) renderChecks();
    return;
  }
  $('list').replaceChildren(
    ...(view === 'Contacts' ? contactRows() : view === 'Lists' ? listRows() : campaignRows()),
  );
}

$('find').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = /** @type {HTMLInputElement} */ ($('email')).value.trim().toLowerCase();
  if (!email.includes('@')) {
    note.textContent = 'Type a whole email address.';
    return;
  }
  note.textContent = 'Looking up…';
  try {
    found = await find(email);
    note.textContent = found.contact ? `Found ${email}.` : `${email} isn't in your audience.`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Loops (${String(err?.code ?? 'error')}).`;
  }
  render();
});

$('add').addEventListener('submit', async (e) => {
  e.preventDefault();
  const value = (id) => /** @type {HTMLInputElement} */ ($(id)).value.trim();
  const email = value('add-email').toLowerCase();
  if (!email.includes('@')) {
    note.textContent = 'Type a whole email address.';
    return;
  }
  /** @type {Record<string, unknown>} */
  const payload = { email };
  if (value('add-first')) payload.firstName = value('add-first');
  if (value('add-last')) payload.lastName = value('add-last');
  if (value('add-group')) payload.userGroup = value('add-group');
  const picked = [...$('add-lists').querySelectorAll('input')].filter((b) => b.checked);
  if (picked.length > 0)
    payload.mailingLists = Object.fromEntries(picked.map((b) => [b.value, true]));
  note.textContent = 'Adding…';
  try {
    await send('POST', 'contacts/create', payload);
    /** @type {HTMLFormElement} */ ($('add')).reset();
    found = await find(email);
    view = 'Contacts';
    note.textContent = `Added ${email}.`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Loops (${String(err?.code ?? 'error')}).`;
  }
  render();
});

for (const name of VIEWS)
  $(`tab-${name}`).addEventListener('click', () => {
    view = name;
    render();
  });

dash.onProps(() => {
  if (VIEWS.includes(String(dash.props.view))) view = String(dash.props.view);
  void load();
});
render();
dash.refresh(3600, load);
