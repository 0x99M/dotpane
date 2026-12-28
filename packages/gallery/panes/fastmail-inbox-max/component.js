// Fastmail over JMAP: your mailboxes with their unread counts, the newest messages of the one you
// pick or of everything flagged, and buttons to mark read and to flag or unflag (Email/set).
// One JMAP request every 5 minutes reads the counts and the open list together.
const SESSION = 'https://api.fastmail.com/jmap/session';
const HEADERS = { authorization: 'Bearer {{secrets.FASTMAIL_TOKEN}}' };
const USING = ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'];
const FLAGGED = '@flagged';
const ROLE_ORDER = ['inbox', 'drafts', 'sent', 'archive', 'junk', 'trash'];

const boxes = document.getElementById('boxes');
const list = document.getElementById('list');
const msg = document.getElementById('msg');
const heading = document.getElementById('heading');
const readAll = /** @type {HTMLButtonElement} */ (document.getElementById('read-all'));

let account = '';
let apiUrl = '';
let mailboxes = [];
let mails = [];
let flaggedCount = 0;
let view = '';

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
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${Math.max(min, 1)} min`;
  return min < 1440 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} d`;
}

function check(res) {
  if (res.status === 401 || res.status === 403)
    throw new Error('Fastmail did not accept the API token. Check it in settings.');
  if (!res.ok) throw new Error(`Fastmail answered ${res.status}.`);
}

async function jmap(calls) {
  const res = await dash.fetch(apiUrl, {
    method: 'POST',
    headers: { ...HEADERS, 'content-type': 'application/json' },
    body: JSON.stringify({ using: USING, methodCalls: calls }),
  });
  check(res);
  const data = /** @type {any} */ (await res.json());
  const out = {};
  for (const [name, args, id] of Array.isArray(data.methodResponses) ? data.methodResponses : []) {
    if (name === 'error')
      throw new Error(`Fastmail: ${String(args?.type ?? 'the request failed')}`);
    out[id] = args ?? {};
  }
  return out;
}

function why(err) {
  dash.log('Fastmail call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Fastmail API token in settings.';
  return err.code ? `Could not reach Fastmail (${String(err.code)}).` : String(err.message);
}

const MAILBOX_GET = () => [
  'Mailbox/get',
  { accountId: account, properties: ['name', 'role', 'unreadEmails', 'totalEmails', 'sortOrder'] },
  'm',
];

function listCalls() {
  const filter = view === FLAGGED ? { hasKeyword: '$flagged' } : { inMailbox: view };
  return [
    MAILBOX_GET(),
    [
      'Email/query',
      {
        accountId: account,
        filter,
        sort: [{ property: 'receivedAt', isAscending: false }],
        limit: 25,
      },
      'e',
    ],
    [
      'Email/get',
      {
        accountId: account,
        '#ids': { resultOf: 'e', name: 'Email/query', path: '/ids' },
        properties: ['subject', 'from', 'receivedAt', 'preview', 'keywords'],
      },
      'g',
    ],
    [
      'Email/query',
      { accountId: account, filter: { hasKeyword: '$flagged' }, calculateTotal: true, limit: 0 },
      'f',
    ],
  ];
}

async function update(patches, done) {
  try {
    const r = await jmap([['Email/set', { accountId: account, update: patches }, 's']]);
    const failed = Object.keys(r.s?.notUpdated ?? {}).length;
    show(failed ? `${failed} message(s) could not be changed.` : done);
    await load(true);
  } catch (err) {
    show(why(err));
  }
}

function shown() {
  const wanted = (Array.isArray(dash.props.mailboxes) ? dash.props.mailboxes : [])
    .map((n) => String(n).trim().toLowerCase())
    .filter(Boolean);
  const rank = (m) => {
    const i = ROLE_ORDER.indexOf(String(m.role ?? ''));
    return i === -1 ? ROLE_ORDER.length : i;
  };
  return mailboxes
    .filter(
      (m) =>
        wanted.length === 0 || wanted.includes(String(m.name ?? '').toLowerCase()) || m.id === view,
    )
    .sort((a, b) => rank(a) - rank(b) || (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0));
}

function renderBoxes() {
  const pick = (id) => {
    view = id;
    msg.hidden = true;
    void load(true);
  };
  const button = (id, name, unread, title) => {
    const b = el('button', 'box');
    b.type = 'button';
    b.setAttribute('aria-pressed', String(view === id));
    b.title = title;
    b.append(el('span', 'box-name', name));
    if (unread > 0) b.append(el('span', 'badge', String(unread)));
    b.addEventListener('click', () => pick(id));
    return b;
  };
  boxes.replaceChildren(
    ...shown().map((m) =>
      button(
        String(m.id),
        String(m.name ?? ''),
        Number(m.unreadEmails) || 0,
        `${Number(m.unreadEmails) || 0} unread of ${Number(m.totalEmails) || 0}`,
      ),
    ),
    button(FLAGGED, 'Flagged', flaggedCount, `${flaggedCount} flagged messages`),
  );
}

function renderList() {
  const box = mailboxes.find((m) => m.id === view);
  heading.textContent = view === FLAGGED ? 'Flagged' : String(box?.name ?? 'Mailbox');
  const unread = mails.filter((m) => !m.keywords?.$seen);
  readAll.hidden = unread.length === 0;
  readAll.textContent = `Mark ${unread.length} read`;
  list.replaceChildren(
    ...mails.map((m) => {
      const li = el('li');
      const from = m.from?.[0];
      const seen = m.keywords?.$seen === true;
      const flagged = m.keywords?.$flagged === true;
      const dot = el('span', 'dot');
      if (!seen) {
        dot.classList.add('unread');
        li.classList.add('is-unread');
      }
      const actions = el('span', 'actions');
      if (!seen) {
        const read = el('button', 'act', 'Read');
        read.type = 'button';
        read.setAttribute('aria-label', `Mark “${String(m.subject ?? '')}” read`);
        read.addEventListener('click', () => {
          read.disabled = true;
          void update({ [m.id]: { 'keywords/$seen': true } }, 'Marked read.');
        });
        actions.append(read);
      }
      const flag = el('button', flagged ? 'act flagged' : 'act', flagged ? '★' : '☆');
      flag.type = 'button';
      flag.setAttribute('aria-pressed', String(flagged));
      flag.setAttribute(
        'aria-label',
        `${flagged ? 'Unflag' : 'Flag'} “${String(m.subject ?? '')}”`,
      );
      flag.addEventListener('click', () => {
        flag.disabled = true;
        void update(
          { [m.id]: { 'keywords/$flagged': flagged ? null : true } },
          flagged ? 'Unflagged.' : 'Flagged.',
        );
      });
      actions.append(flag);
      li.append(
        dot,
        el('span', 'name', String(from?.name || from?.email || 'Unknown sender')),
        actions,
        el(
          'span',
          'subject',
          `${String(m.subject ?? '') || '(no subject)'} · ${ago(Date.parse(m.receivedAt))}`,
        ),
      );
      if (m.preview) li.append(el('span', 'sub', String(m.preview)));
      return li;
    }),
  );
  if (mails.length === 0) show(view === FLAGGED ? 'Nothing flagged.' : 'This mailbox is empty.');
}

async function load(keepMessage) {
  if (keepMessage !== true) msg.hidden = true;
  try {
    if (!account) {
      const res = await dash.fetch(SESSION, { headers: HEADERS });
      check(res);
      const s = /** @type {any} */ (await res.json());
      account = String(s.primaryAccounts?.['urn:ietf:params:jmap:mail'] ?? '');
      const url = String(s.apiUrl ?? '');
      apiUrl = url.startsWith('https://api.fastmail.com/')
        ? url
        : 'https://api.fastmail.com/jmap/api/';
      if (!account) return show('This token has no mail access. Give it Mail access.');
    }
    if (!view) {
      const r = await jmap([MAILBOX_GET()]);
      const all = (r.m?.list ?? []).filter(Boolean);
      view = String(all.find((m) => m.role === 'inbox')?.id ?? all[0]?.id ?? FLAGGED);
    }
    const r = await jmap(listCalls());
    mailboxes = (r.m?.list ?? []).filter(Boolean);
    flaggedCount = Number(r.f?.total) || 0;
    mails = (r.g?.list ?? []).filter(Boolean);
    renderBoxes();
    renderList();
  } catch (err) {
    show(why(err));
  }
}

readAll.addEventListener('click', () => {
  const patches = {};
  for (const m of mails) if (!m.keywords?.$seen) patches[m.id] = { 'keywords/$seen': true };
  readAll.disabled = true;
  void update(patches, 'Marked read.').then(() => {
    readAll.disabled = false;
  });
});

dash.refresh(300, load);
dash.onProps(() => void load());
