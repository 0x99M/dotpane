// Your PandaDoc documents as a status board every 10 minutes, with signing speed and expiry, and a
// list of documents waiting to be signed where you see who has signed and send a reminder.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.pandadoc.com/public/v1/documents';
const HEADERS = { authorization: 'API-Key {{secrets.PANDADOC_KEY}}' };
const DOC_ID = /^[A-Za-z0-9]{10,40}$/u;
const DAY = 86_400_000;
const TABS = ['board', 'waiting'];
const COLUMNS = [
  { name: 'Draft', states: ['draft', 'uploaded'] },
  { name: 'Approval', states: ['waiting_approval', 'approved', 'rejected', 'external_review'] },
  { name: 'Sent', states: ['sent', 'scheduled'], hi: true },
  { name: 'Viewed', states: ['viewed'], hi: true },
  { name: 'Completed', states: ['completed', 'paid', 'waiting_pay'] },
  { name: 'Declined or void', states: ['declined', 'voided', 'error'] },
];
const WAITING = ['sent', 'viewed'];
let tab = 'board';
let docs = null;
const open = { id: '', recipients: null, confirm: false, busy: false };

class Answer extends Error {}

async function call(url, init = {}) {
  const res = await dash.fetch(url, {
    ...init,
    headers: { ...HEADERS, ...(init.body ? { 'content-type': 'application/json' } : {}) },
  });
  if (!res.ok)
    throw new Answer(
      `PandaDoc answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API key' : res.status === 429 ? ' — too many requests, try again in a minute' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

const state = (d) => String(d?.status ?? '').replace(/^document\./u, '');

function span(cls, text) {
  const el = document.createElement('span');
  el.className = cls;
  el.textContent = text;
  return el;
}

function button(text, cls, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `small ${cls}`;
  b.textContent = text;
  b.addEventListener('click', onClick);
  return b;
}

function short(t) {
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

async function load() {
  try {
    const body = await call(`${API}?count=100&order_by=-date_modified`);
    docs = (Array.isArray(body?.results) ? body.results : []).filter((d) => d && d.id);
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach PandaDoc (${String(err?.code ?? 'error')}).`;
  }
}

function render() {
  for (const name of TABS) $(`tab-${name}`).setAttribute('aria-selected', String(name === tab));
  $('board').hidden = tab !== 'board';
  $('list').hidden = tab !== 'waiting';
  if (!docs) return;
  const now = Date.now();
  const waiting = docs.filter((d) => WAITING.includes(state(d)));
  const signed = docs.filter(
    (d) =>
      Date.parse(d.date_completed) > now - 30 * DAY &&
      ['completed', 'paid', 'waiting_pay'].includes(state(d)),
  );
  const speeds = signed
    .map((d) => (Date.parse(d.date_completed) - Date.parse(d.date_sent)) / DAY)
    .filter((x) => Number.isFinite(x) && x >= 0)
    .sort((a, b) => a - b);
  const expiring = waiting.filter((d) => {
    const e = Date.parse(d.expiration_date);
    return Number.isFinite(e) && e - now < 7 * DAY;
  });
  $('count').textContent =
    `${String(docs.length)}${docs.length === 100 ? '+' : ''} recent documents`;
  $('waiting').textContent = String(waiting.length);
  $('signed').textContent = String(signed.length);
  $('speed').textContent = speeds.length ? speeds[Math.floor(speeds.length / 2)].toFixed(1) : '–';
  $('expiring').textContent = String(expiring.length);

  if (tab === 'board') {
    $('board').replaceChildren(
      ...COLUMNS.map((c) => {
        const mine = docs.filter((d) => c.states.includes(state(d)));
        const col = document.createElement('section');
        col.className = `col${c.hi ? ' hi' : ''}`;
        const h = document.createElement('h3');
        h.append(span('', c.name), span('', String(mine.length)));
        const ul = document.createElement('ul');
        ul.setAttribute('aria-label', c.name);
        for (const d of mine.slice(0, 30)) {
          const li = document.createElement('li');
          const when = Date.parse(d.date_modified);
          li.textContent = String(d.name || 'Untitled document');
          li.title = String(d.name || '');
          const small = document.createElement('small');
          small.textContent = `${state(d).replaceAll('_', ' ')}${Number.isFinite(when) ? ` · ${short(when)}` : ''}`;
          li.append(small);
          ul.append(li);
        }
        col.append(h, ul);
        return col;
      }),
    );
  } else {
    const rows = waiting
      .sort((a, b) => Date.parse(a.date_sent) - Date.parse(b.date_sent))
      .map((d) => waitingRow(d, now));
    if (rows.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'Nothing is waiting for a signature.';
      rows.push(li);
    }
    $('list').replaceChildren(...rows);
  }
  if (!open.busy)
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

function waitingRow(d, now) {
  const li = document.createElement('li');
  const sent = Date.parse(d.date_sent);
  const exp = Date.parse(d.expiration_date);
  const meta = span(
    'meta',
    `${state(d) === 'viewed' ? 'Viewed' : 'Not opened'}${Number.isFinite(sent) ? ` · sent ${short(sent)}` : ''}${Number.isFinite(exp) ? ` · expires ${short(exp)}` : ''}`,
  );
  li.append(
    span('main', String(d.name || 'Untitled document')),
    span(
      'amount',
      Number.isFinite(sent)
        ? `${String(Math.max(0, Math.floor((now - sent) / DAY)))} d waiting`
        : '',
    ),
    meta,
  );
  if (!DOC_ID.test(String(d.id))) return li;
  const act = document.createElement('div');
  act.className = 'act';
  if (open.id !== d.id) {
    act.append(button('Recipients', '', () => void showRecipients(d)));
    li.append(act);
    return li;
  }
  if (!open.recipients) {
    act.append(span('meta', 'Loading recipients…'));
    li.append(act);
    return li;
  }
  const who = document.createElement('ul');
  who.className = 'who';
  for (const r of open.recipients) {
    const row = document.createElement('li');
    const name =
      `${String(r.first_name ?? '')} ${String(r.last_name ?? '')}`.trim() ||
      String(r.email || 'Recipient');
    row.append(
      span('', `${name} · ${String(r.recipient_type || 'signer')}`),
      span(`tag ${r.has_completed ? 'ok' : ''}`, r.has_completed ? 'Done' : 'Waiting'),
    );
    who.append(row);
  }
  const pending = open.recipients.filter(
    (r) => !r.has_completed && r.id && String(r.recipient_type).toLowerCase() !== 'cc',
  );
  if (pending.length && !open.confirm) {
    act.append(
      button(`Remind ${String(pending.length)}`, 'go', () => {
        open.confirm = true;
        render();
      }),
    );
  } else if (pending.length) {
    act.append(
      span(
        'meta',
        `Email a reminder to ${String(pending.length)} ${pending.length === 1 ? 'person' : 'people'}?`,
      ),
      button(
        'Send',
        'go',
        (e) => void remind(d, pending, /** @type {HTMLButtonElement} */ (e.currentTarget)),
      ),
      button('Cancel', '', () => {
        open.confirm = false;
        render();
      }),
    );
  }
  act.append(
    button('Close', '', () => {
      open.id = '';
      open.recipients = null;
      open.confirm = false;
      render();
    }),
  );
  li.append(who, act);
  return li;
}

async function showRecipients(d) {
  open.id = d.id;
  open.recipients = null;
  open.confirm = false;
  render();
  try {
    const body = await call(`${API}/${String(d.id)}/details`);
    if (open.id !== d.id) return;
    open.recipients = Array.isArray(body?.recipients) ? body.recipients : [];
    render();
  } catch (err) {
    open.id = '';
    render();
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach PandaDoc (${String(err?.code ?? 'error')}).`;
  }
}

async function remind(d, pending, b) {
  b.disabled = true;
  open.busy = true;
  try {
    const body = await call(`${API}/${String(d.id)}/send-reminder`, {
      method: 'POST',
      body: JSON.stringify({
        reminders: pending.map((r) => ({
          recipient_id: String(r.id),
          delivery_methods: { email: true, sms: false },
        })),
      }),
    });
    const results = Array.isArray(body?.result) ? body.result : [];
    const ok = results.filter((r) => r?.email?.status === 'sent').length;
    const failed = results.find((r) => r?.email?.status === 'error');
    open.confirm = false;
    render();
    note.textContent = failed
      ? `Sent ${String(ok)}; PandaDoc said: ${String(failed.email.detail || 'one could not be sent')}`
      : `Reminder sent to ${String(ok)} ${ok === 1 ? 'person' : 'people'}.`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach PandaDoc (${String(err?.code ?? 'error')}).`;
    b.disabled = false;
  } finally {
    open.busy = false;
  }
}

for (const name of TABS)
  $(`tab-${name}`).addEventListener('click', () => {
    tab = name;
    render();
  });

dash.refresh(600, load);
