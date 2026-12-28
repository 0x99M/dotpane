// Fastmail over JMAP every 5 minutes: how many unread messages wait in your Inbox and the newest
// of them (sender, subject, preview). The session and the Inbox's ID are read once.
const SESSION = 'https://api.fastmail.com/jmap/session';
const HEADERS = { authorization: 'Bearer {{secrets.FASTMAIL_TOKEN}}' };
const USING = ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'];

const list = document.getElementById('list');
const msg = document.getElementById('msg');
const unread = document.getElementById('unread');
const total = document.getElementById('total');

let account = '';
let apiUrl = '';
let inboxId = '';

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

/** Sends JMAP method calls and returns their answers by call ID. */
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

async function load() {
  msg.hidden = true;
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
      if (!account) return show('This token has no mail access. Give it Mail (read) access.');
    }
    if (!inboxId) {
      const r = await jmap([
        ['Mailbox/query', { accountId: account, filter: { role: 'inbox' } }, 'q'],
      ]);
      inboxId = String(r.q?.ids?.[0] ?? '');
      if (!inboxId) return show('Fastmail found no Inbox.');
    }
    const filter = {
      inMailbox: inboxId,
      ...(dash.props.unreadOnly === false ? {} : { notKeyword: '$seen' }),
    };
    const r = await jmap([
      [
        'Mailbox/get',
        { accountId: account, ids: [inboxId], properties: ['name', 'unreadEmails', 'totalEmails'] },
        'm',
      ],
      [
        'Email/query',
        {
          accountId: account,
          filter,
          sort: [{ property: 'receivedAt', isAscending: false }],
          limit: 15,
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
    ]);
    const box = r.m?.list?.[0] ?? {};
    unread.textContent = String(Number(box.unreadEmails) || 0);
    total.textContent = `unread of ${Number(box.totalEmails) || 0} in the Inbox`;
    const mails = (Array.isArray(r.g?.list) ? r.g.list : []).filter(Boolean);
    list.replaceChildren(
      ...mails.map((m) => {
        const li = el('li');
        const from = m.from?.[0];
        const dot = el('span', 'dot');
        if (!m.keywords?.$seen) {
          dot.classList.add('unread');
          li.classList.add('is-unread');
        }
        li.append(
          dot,
          el('span', 'name', String(from?.name || from?.email || 'Unknown sender')),
          el('span', 'side', ago(Date.parse(m.receivedAt))),
          el('span', 'subject', String(m.subject ?? '') || '(no subject)'),
        );
        if (m.preview) li.append(el('span', 'sub', String(m.preview)));
        return li;
      }),
    );
    if (mails.length === 0) show('Nothing unread. Inbox calm.');
  } catch (err) {
    dash.log('Fastmail call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your Fastmail API token in settings.');
    show(err.code ? `Could not reach Fastmail (${String(err.code)}).` : String(err.message));
  }
}

dash.refresh(300, load);
dash.onProps(load);
