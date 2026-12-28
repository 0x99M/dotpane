// Searches Intercom for open conversations every 5 minutes and lists them, the customer who has
// waited longest for a reply first, with the first words of the message and an Unassigned tag.
const $ = (id) => document.getElementById(id);
const note = $('note');
const SHOWN = 50;

/** Intercom bodies are HTML: keep the words only (shown with textContent, never as HTML). */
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

function ago(unix) {
  const min = Math.round((Date.now() / 1000 - unix) / 60);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min`;
  return min < 2880 ? `${String(Math.round(min / 60))} h` : `${String(Math.round(min / 1440))} d`;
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

async function load() {
  try {
    const res = await dash.fetch('https://api.intercom.io/conversations/search', {
      method: 'POST',
      headers: {
        authorization: 'Bearer {{secrets.INTERCOM_TOKEN}}',
        'intercom-version': '2.11',
        accept: 'application/json',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        query: { field: 'state', operator: '=', value: 'open' },
        pagination: { per_page: SHOWN },
      }),
    });
    if (!res.ok) {
      note.textContent = `Intercom answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the access token' : ''}.`;
      return;
    }
    /** @type {any} */
    const body = await res.json();
    const list = (Array.isArray(body?.conversations) ? body.conversations : []).filter(
      (c) => c && c.id !== undefined,
    );
    const total = Number.isFinite(body?.total_count) ? body.total_count : list.length;
    const waiting = list
      .filter((c) => Number.isFinite(c.waiting_since))
      .sort((a, b) => a.waiting_since - b.waiting_since);
    const answered = list
      .filter((c) => !Number.isFinite(c.waiting_since))
      .sort((a, b) => (b.updated_at ?? 0) - (a.updated_at ?? 0));
    const unassigned = list.filter((c) => !c.admin_assignee_id && !c.team_assignee_id).length;

    $('count').textContent = `${String(total)} open`;
    $('summary').textContent =
      `${String(waiting.length)} waiting for you · ${String(unassigned)} unassigned` +
      (waiting[0] ? ` · longest ${ago(waiting[0].waiting_since)}` : '');
    const rows = [...waiting, ...answered].map((c) => {
      const li = document.createElement('li');
      const author = c.source?.author ?? {};
      const who = priv(span('who', String(author.name || author.email || 'Customer')));
      if (!c.admin_assignee_id && !c.team_assignee_id) who.append(span('tag', 'Unassigned'));
      const isWaiting = Number.isFinite(c.waiting_since);
      if (isWaiting) li.className = 'waiting';
      li.append(
        who,
        span('wait', isWaiting ? ago(c.waiting_since) : 'Replied'),
        priv(
          span('text', plain(c.title || c.source?.subject || c.source?.body) || 'No message text'),
        ),
      );
      return li;
    });
    if (rows.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No open conversations.';
      rows.push(li);
    }
    $('list').replaceChildren(...rows);
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent = `Couldn't reach Intercom (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(300, load);
