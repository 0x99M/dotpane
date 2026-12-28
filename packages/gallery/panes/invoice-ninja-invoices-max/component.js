// Your Invoice Ninja receivables every 10 minutes: what is owed by age bucket and by client, every
// unpaid invoice, and your drafts, which you can mark as sent (after a confirm) from the pane.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://invoicing.co/api/v1/invoices';
const HEADERS = {
  'x-api-token': '{{secrets.INVOICE_NINJA_TOKEN}}',
  'x-requested-with': 'XMLHttpRequest',
  accept: 'application/json',
};
const ID = /^[A-Za-z0-9]{6,32}$/u;
const DAY = 86_400_000;
const TABS = ['aging', 'clients', 'unpaid', 'drafts'];
const BUCKETS = [
  { name: 'Not due yet', min: -Infinity, max: 0 },
  { name: '1–30 days late', min: 1, max: 30 },
  { name: '31–60 days late', min: 31, max: 60 },
  { name: '61–90 days late', min: 61, max: 90 },
  { name: 'Over 90 days late', min: 91, max: Infinity },
];
let tab = 'aging';
let view = null;
let confirming = '';

class Answer extends Error {}

async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, {
    ...init,
    headers: { ...HEADERS, ...(init.body ? { 'content-type': 'application/json' } : {}) },
  });
  if (!res.ok)
    throw new Answer(
      `Invoice Ninja answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API token' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

function money(amount, compact = false) {
  const currency = String(dash.props.currency || 'USD')
    .trim()
    .toUpperCase();
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      notation: compact && Math.abs(amount) >= 100_000 ? 'compact' : 'standard',
      maximumFractionDigits: compact ? (Math.abs(amount) >= 100_000 ? 1 : 0) : 2,
    }).format(amount);
  } catch {
    return `${new Intl.NumberFormat().format(amount)} ${currency}`;
  }
}

function dueOf(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(String(text ?? ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : NaN;
}

const clientOf = (i) => String(i.client?.display_name || i.client?.name || 'Client');
const sum = (list, key = 'balance') => list.reduce((s, i) => s + (Number(i[key]) || 0), 0);

/** Marks a value that is private to the user, so a shared picture can blur it. */
function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
}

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
  b.addEventListener('click', () => onClick(b));
  return b;
}

async function load() {
  try {
    const [unpaid, drafts] = await Promise.all([
      call('?client_status=unpaid&status=active&include=client&per_page=500&sort=due_date%7Casc'),
      call('?status_id=1&status=active&include=client&per_page=50&sort=date%7Cdesc'),
    ]);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const list = (Array.isArray(unpaid?.data) ? unpaid.data : [])
      .filter((i) => i && !i.is_deleted && (Number(i.balance) || 0) > 0)
      .map((i) => {
        const due = dueOf(i.due_date);
        return {
          ...i,
          due,
          late: Number.isFinite(due) ? Math.round((today.getTime() - due) / DAY) : 0,
        };
      })
      .sort((a, b) => b.late - a.late);
    view = {
      unpaid: list,
      more: Number(unpaid?.meta?.pagination?.total) > list.length,
      drafts: (Array.isArray(drafts?.data) ? drafts.data : []).filter(
        (i) => i && !i.is_deleted && String(i.status_id) === '1',
      ),
    };
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Invoice Ninja (${String(err?.code ?? 'error')}).`;
  }
}

function render() {
  for (const name of TABS) $(`tab-${name}`).setAttribute('aria-selected', String(name === tab));
  $('list').setAttribute('aria-labelledby', `tab-${tab}`);
  if (!view) return;
  const { unpaid, more, drafts } = view;
  const late = unpaid.filter((i) => i.late > 0);
  const plus = more ? '+' : '';
  const weight = sum(late);
  $('count').textContent = `${String(unpaid.length)}${plus} unpaid`;
  $('open').textContent = `${money(sum(unpaid), true)}${plus}`;
  $('late').textContent = money(sum(late), true);
  $('days').textContent = weight
    ? String(Math.round(late.reduce((s, i) => s + i.late * (Number(i.balance) || 0), 0) / weight))
    : '–';
  $('drafts').textContent = `${String(drafts.length)} · ${money(sum(drafts, 'amount'), true)}`;

  let rows;
  if (tab === 'aging' || tab === 'clients') {
    const groups =
      tab === 'aging'
        ? BUCKETS.map((b) => {
            const mine = unpaid.filter((i) => i.late >= b.min && i.late <= b.max);
            return { name: b.name, n: mine.length, v: sum(mine) };
          })
        : [
            ...unpaid
              .reduce((m, i) => {
                const g = m.get(clientOf(i)) ?? { name: clientOf(i), n: 0, v: 0, late: 0 };
                g.n += 1;
                g.v += Number(i.balance) || 0;
                g.late = Math.max(g.late, i.late);
                return m.set(g.name, g);
              }, new Map())
              .values(),
          ]
            .sort((a, b) => b.v - a.v)
            .slice(0, 30);
    const top = Math.max(1, ...groups.map((g) => g.v));
    rows = groups.map((g) => {
      const li = document.createElement('li');
      const fill = span('fill', '');
      fill.style.width = `${String(Math.max(g.n ? 2 : 0, (g.v / top) * 100))}%`;
      li.append(
        priv(span('main', g.name)),
        priv(span('amount', money(g.v))),
        fill,
        span(
          'meta',
          `${String(g.n)} ${g.n === 1 ? 'invoice' : 'invoices'}${g.late > 0 ? ` · oldest ${String(g.late)} days late` : ''}`,
        ),
      );
      return li;
    });
  } else if (tab === 'unpaid') {
    rows = unpaid.slice(0, 100).map((i) => {
      const li = document.createElement('li');
      const meta = span(
        'meta',
        `${String(i.number || 'Invoice')}${Number.isFinite(i.due) ? ` · due ${new Date(i.due).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : ' · no due date'}${String(i.status_id) === '3' ? ' · part paid' : ''}`,
      );
      if (i.late > 0) meta.append(span('tag', `${String(i.late)} d late`));
      li.append(
        priv(span('main', clientOf(i))),
        priv(span('amount', money(Number(i.balance) || 0))),
        meta,
      );
      return li;
    });
  } else {
    rows = drafts.map((i) => draftRow(i));
  }
  if (rows.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = tab === 'drafts' ? 'No draft invoices.' : 'Every invoice is paid.';
    rows = [li];
  }
  $('list').replaceChildren(...rows);
  if (!confirming)
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

function draftRow(i) {
  const li = document.createElement('li');
  const date = dueOf(i.date);
  li.append(
    span('main', clientOf(i)),
    span('amount', money(Number(i.amount) || 0)),
    span(
      'meta',
      `${String(i.number || 'Draft')}${Number.isFinite(date) ? ` · dated ${new Date(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : ''}`,
    ),
  );
  if (!ID.test(String(i.id))) return li;
  const act = document.createElement('div');
  act.className = 'act';
  if (confirming !== i.id) {
    act.append(
      button('Mark sent', '', () => {
        confirming = String(i.id);
        render();
        note.textContent = 'Marking as sent does not email the client.';
      }),
    );
  } else {
    act.append(
      span('meta', `Mark ${String(i.number || 'this draft')} as sent?`),
      button('Yes, mark sent', 'go', (b) => void markSent(i, b)),
      button('Cancel', '', () => {
        confirming = '';
        render();
      }),
    );
  }
  li.append(act);
  return li;
}

async function markSent(i, b) {
  b.disabled = true;
  b.textContent = 'Saving…';
  try {
    await call('/bulk', {
      method: 'POST',
      body: JSON.stringify({ action: 'mark_sent', ids: [String(i.id)] }),
    });
    confirming = '';
    await load();
    note.textContent = `${String(i.number || 'Invoice')} is marked as sent.`;
  } catch (err) {
    confirming = '';
    render();
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Invoice Ninja (${String(err?.code ?? 'error')}).`;
  }
}

for (const name of TABS)
  $(`tab-${name}`).addEventListener('click', () => {
    tab = name;
    confirming = '';
    render();
  });

dash.refresh(600, load);
dash.onProps(() => void load());
