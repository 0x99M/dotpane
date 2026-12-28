// Lists your unpaid Invoice Ninja invoices every 10 minutes, oldest due date first: the open total,
// the overdue part, and each invoice's client, number, balance and due date.
const $ = (id) => document.getElementById(id);
const note = $('note');

class Answer extends Error {}

function money(amount) {
  const currency = String(dash.props.currency || 'USD')
    .trim()
    .toUpperCase();
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount);
  } catch {
    return `${new Intl.NumberFormat().format(amount)} ${currency}`;
  }
}

/** Due dates are plain "YYYY-MM-DD" dates; read them as local midnight. */
function dueOf(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(String(text ?? ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : NaN;
}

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

async function load() {
  try {
    const res = await dash.fetch(
      'https://invoicing.co/api/v1/invoices?client_status=unpaid&status=active&include=client&per_page=200',
      {
        headers: {
          'x-api-token': '{{secrets.INVOICE_NINJA_TOKEN}}',
          'x-requested-with': 'XMLHttpRequest',
          accept: 'application/json',
        },
      },
    );
    if (!res.ok)
      throw new Answer(
        `Invoice Ninja answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API token' : ''}.`,
      );
    /** @type {any} */
    const body = await res.json();
    const invoices = (Array.isArray(body?.data) ? body.data : [])
      .filter((i) => i && !i.is_deleted && (Number(i.balance) || 0) > 0)
      .map((i) => ({ ...i, due: dueOf(i.due_date) }))
      .sort(
        (a, b) =>
          (Number.isFinite(a.due) ? a.due : Infinity) - (Number.isFinite(b.due) ? b.due : Infinity),
      );
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const overdue = invoices.filter((i) => i.due < today.getTime());
    const sum = (list) => list.reduce((s, i) => s + (Number(i.balance) || 0), 0);
    const more = Number(body?.meta?.pagination?.total) > invoices.length ? '+' : '';
    $('total').textContent = `${money(sum(invoices))}${more}`;
    $('count').textContent = `${String(invoices.length)}${more} open`;
    $('sub').textContent = overdue.length
      ? `${String(overdue.length)} overdue · ${money(sum(overdue))}`
      : invoices.length
        ? 'Nothing overdue'
        : 'Every invoice is paid.';
    const rows = invoices.slice(0, 50).map((i) => {
      const li = document.createElement('li');
      const client = i.client?.display_name || i.client?.name || 'Client';
      const meta = span(
        'meta',
        `${String(i.number || 'Invoice')}${Number.isFinite(i.due) ? ` · due ${new Date(i.due).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : ' · no due date'}${String(i.status_id) === '3' ? ' · part paid' : ''}`,
      );
      if (i.due < today.getTime())
        meta.append(
          span('late', `${String(Math.round((today.getTime() - i.due) / 86_400_000))} d late`),
        );
      li.append(
        priv(span('name', String(client))),
        priv(span('value', money(Number(i.balance) || 0))),
        meta,
      );
      return li;
    });
    $('list').replaceChildren(...rows);
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Invoice Ninja (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(600, load);
dash.onProps(() => void load());
