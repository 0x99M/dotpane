// Lists the PandaDoc documents still waiting for a signature (Sent or Viewed) every 15 minutes,
// longest waiting first, with whether they were opened and when they expire.
const $ = (id) => document.getElementById(id);
const note = $('note');
const DAY = 86_400_000;

class Answer extends Error {}

async function list(status) {
  const res = await dash.fetch(
    `https://api.pandadoc.com/public/v1/documents?status=${String(status)}&count=100&order_by=date_sent`,
    { headers: { authorization: 'API-Key {{secrets.PANDADOC_KEY}}' } },
  );
  if (!res.ok)
    throw new Answer(
      `PandaDoc answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API key' : res.status === 429 ? ' — too many requests, it will retry' : ''}.`,
    );
  /** @type {any} */
  const body = await res.json();
  return Array.isArray(body?.results) ? body.results : [];
}

function days(ms) {
  const d = Math.floor(ms / DAY);
  return d <= 0 ? 'today' : d === 1 ? '1 day' : `${String(d)} days`;
}

function span(cls, text) {
  const el = document.createElement('span');
  el.className = cls;
  el.textContent = text;
  return el;
}

async function load() {
  try {
    const [sent, viewed] = await Promise.all([list(1), list(5)]);
    const docs = [...sent, ...viewed]
      .filter((d) => d && d.id)
      .map((d) => ({ ...d, at: Date.parse(d.date_sent || d.date_modified || d.date_created) }))
      .sort((a, b) => (a.at || 0) - (b.at || 0));
    const more = sent.length === 100 || viewed.length === 100 ? '+' : '';
    $('total').textContent = `${String(docs.length)}${more}`;
    $('sub').textContent = docs.length
      ? `${String(viewed.length)} viewed · ${String(sent.length)} not opened yet`
      : 'Nothing is waiting for a signature.';
    const now = Date.now();
    const rows = docs.slice(0, 50).map((d) => {
      const li = document.createElement('li');
      const seen = d.status === 'document.viewed';
      const exp = Date.parse(d.expiration_date);
      const meta = span(
        'meta',
        `${Number.isFinite(d.at) ? `sent ${days(now - d.at)}${now - d.at >= DAY ? ' ago' : ''}` : 'not sent yet'}${Number.isFinite(exp) ? ` · expires ${new Date(exp).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : ''}`,
      );
      if (Number.isFinite(exp) && exp - now < 7 * DAY)
        meta.append(span('late', exp < now ? 'expired' : 'expires soon'));
      li.append(
        span('name', String(d.name || 'Untitled document')),
        span(`state${seen ? ' seen' : ''}`, seen ? 'Viewed' : 'Not opened'),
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
        : `Couldn't reach PandaDoc (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(900, load);
