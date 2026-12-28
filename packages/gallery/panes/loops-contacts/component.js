// Every 30 minutes asks Loops for your mailing lists and for each watched email's contact record;
// the form looks up any other email on demand. Loops has no "list all contacts" call.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://app.loops.so/api/v1/';
const HEADERS = { authorization: 'Bearer {{secrets.LOOPS_KEY}}', accept: 'application/json' };

class Answer extends Error {}

/** @type {Record<string, string>} list id → name */
let listNames = {};
/** @type {any} the contact found with the form, shown on top */
let found = null;
let watched = [];

const explain = (status) =>
  `Loops answered ${String(status)}${status === 401 || status === 403 ? ' — check the API key' : status === 429 ? ' — too many calls, it will try again' : ''}.`;

async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS, cache });
  if (!res.ok) throw new Answer(explain(res.status));
  return /** @type {Promise<any>} */ (res.json());
}

function emails() {
  const raw = Array.isArray(dash.props.emails) ? dash.props.emails : [];
  return [
    ...new Set(raw.map((e) => String(e).trim().toLowerCase()).filter((e) => e.includes('@'))),
  ].slice(0, 10);
}

/** One contact (or null) for an email. Loops answers an array. */
async function find(email) {
  const body = await get(`contacts/find?email=${encodeURIComponent(email)}`, 300);
  return Array.isArray(body) && body.length > 0
    ? { email, contact: body[0] }
    : { email, contact: null };
}

async function load() {
  try {
    const want = emails();
    const [lists, ...people] = await Promise.all([get('lists', 3600), ...want.map(find)]);
    listNames = Object.fromEntries(
      (Array.isArray(lists) ? lists : []).map((l) => [String(l?.id), String(l?.name || 'List')]),
    );
    watched = people;
    $('lists').textContent = `${String(Object.keys(listNames).length)} lists`;
    note.textContent =
      want.length === 0
        ? 'Add emails to watch in settings, or look one up above.'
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

function card(entry, highlight) {
  const li = el('li', highlight ? 'found' : '');
  const c = entry.contact;
  if (!c) {
    li.append(
      el('span', 'main', entry.email),
      el('span', 'amount', ''),
      el('span', 'meta', 'Not in your Loops audience'),
    );
    return li;
  }
  const name = [c.firstName, c.lastName].filter(Boolean).join(' ');
  const state = el('span', 'amount');
  const chip = el(
    'span',
    c.subscribed ? 'chip good' : 'chip bad',
    c.subscribed ? 'Subscribed' : 'Unsubscribed',
  );
  state.append(chip);
  li.append(
    el('span', 'main', name || String(c.email ?? entry.email)),
    state,
    el(
      'span',
      'meta',
      [
        name ? String(c.email ?? entry.email) : '',
        c.userGroup ? `group ${String(c.userGroup)}` : '',
        c.source ? `from ${String(c.source)}` : '',
        c.optInStatus ? `opt-in ${String(c.optInStatus)}` : '',
      ]
        .filter(Boolean)
        .join(' · ') || 'No details',
    ),
  );
  const ids =
    c.mailingLists && typeof c.mailingLists === 'object'
      ? Object.entries(c.mailingLists)
          .filter(([, on]) => on === true)
          .map(([id]) => id)
      : [];
  if (ids.length > 0) {
    const tags = el('span', 'tags');
    tags.append(...ids.map((id) => el('span', 'chip', listNames[id] ?? 'Unknown list')));
    li.append(tags);
  }
  return li;
}

function render() {
  const rows = [];
  if (found) rows.push(card(found, true));
  rows.push(...watched.filter((w) => w.email !== found?.email).map((w) => card(w, false)));
  if (rows.length === 0) rows.push(el('li', 'empty', 'No contacts to show yet.'));
  $('list').replaceChildren(...rows);
}

$('find').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = /** @type {HTMLInputElement} */ ($('email'));
  const email = input.value.trim().toLowerCase();
  if (!email.includes('@')) {
    note.textContent = 'Type a whole email address.';
    return;
  }
  note.textContent = 'Looking up…';
  try {
    found = await find(email);
    note.textContent = found.contact ? `Found ${email}.` : `${email} isn't in your audience.`;
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Loops (${String(err?.code ?? 'error')}).`;
  }
});

dash.onProps(() => void load());
dash.refresh(1800, load);
