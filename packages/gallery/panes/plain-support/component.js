// Lists your open Plain support threads every 5 minutes: how many wait, and the 25 newest with
// customer, priority, assignee and time since their status changed.
const $ = (id) => document.getElementById(id);
const note = $('note');
const PRIORITY = ['Urgent', 'High', 'Normal', 'Low'];
const QUERY = `query threads($filters: ThreadsFilter, $sortBy: ThreadsSort, $first: Int) {
  threads(filters: $filters, sortBy: $sortBy, first: $first) {
    totalCount
    edges { node {
      id title previewText priority
      statusChangedAt { iso8601 }
      customer { fullName email { email } }
      assignedTo { __typename ... on User { fullName } ... on MachineUser { fullName } }
    } }
  }
}`;

class Answer extends Error {}

function ago(iso) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (!Number.isFinite(s)) return '';
  if (s < 3600) return `${String(Math.max(1, Math.floor(s / 60)))} min`;
  if (s < 86400) return `${String(Math.floor(s / 3600))} h`;
  return `${String(Math.floor(s / 86400))} d`;
}

function span(cls, text) {
  const el = document.createElement('span');
  el.className = cls;
  el.textContent = text;
  return el;
}

async function load() {
  const status = dash.props.status === 'Snoozed' ? 'SNOOZED' : 'TODO';
  $('title').textContent = `Plain · ${status === 'TODO' ? 'Todo' : 'Snoozed'}`;
  try {
    const res = await dash.fetch('https://core-api.uk.plain.com/graphql/v1', {
      method: 'POST',
      headers: {
        authorization: 'Bearer {{secrets.PLAIN_KEY}}',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        query: QUERY,
        operationName: 'threads',
        variables: {
          filters: { statuses: [status] },
          sortBy: { field: 'STATUS_CHANGED_AT', direction: 'DESC' },
          first: 25,
        },
      }),
    });
    if (!res.ok)
      throw new Answer(
        `Plain answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API key' : ''}.`,
      );
    /** @type {any} */
    const body = await res.json();
    if (Array.isArray(body?.errors) && body.errors.length)
      throw new Answer(`Plain said: ${String(body.errors[0]?.message ?? 'error')}`);
    const conn = body?.data?.threads;
    const threads = (Array.isArray(conn?.edges) ? conn.edges : [])
      .map((e) => e?.node)
      .filter(Boolean);
    $('total').textContent = new Intl.NumberFormat().format(Number(conn?.totalCount) || 0);
    const hot = threads.filter((t) => t.priority <= 1).length;
    $('urgent').textContent = hot ? `${String(hot)} urgent or high` : '';
    const rows = threads.map((t) => {
      const li = document.createElement('li');
      const who = t.customer?.fullName || t.customer?.email?.email || 'Customer';
      const owner = t.assignedTo?.fullName ? String(t.assignedTo.fullName) : 'Unassigned';
      const meta = span('meta', `${String(who)} · ${owner} · ${ago(t.statusChangedAt?.iso8601)}`);
      li.append(
        span('name', String(t.title || t.previewText || 'Untitled thread')),
        span(`state${t.priority <= 1 ? ' seen' : ''}`, PRIORITY[t.priority] ?? 'Normal'),
        meta,
      );
      return li;
    });
    if (rows.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = status === 'TODO' ? 'Inbox zero. Nothing waiting.' : 'No snoozed threads.';
      rows.push(li);
    }
    $('list').replaceChildren(...rows);
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Plain (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(300, load);
dash.onProps(() => void load());
