// The newest bookmarks in a Raindrop.io collection every 5 minutes: title, site, address (as
// text, since links can't open from a pane), tags and when it was saved.
const API = 'https://api.raindrop.io/rest/v1';
const HEADERS = { authorization: 'Bearer {{secrets.RAINDROP_TOKEN}}' };

const list = document.getElementById('list');
const msg = document.getElementById('msg');
const title = document.getElementById('title');
const count = document.getElementById('count');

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
  if (min < 1440) return `${Math.round(min / 60)} h`;
  return min < 43200 ? `${Math.round(min / 1440)} d` : `${Math.round(min / 43200)} mo`;
}

function collectionId() {
  const raw = String(dash.props.collection ?? '0').trim();
  return /^-?\d+$/u.test(raw) ? raw : '0';
}

async function load() {
  msg.hidden = true;
  const id = collectionId();
  const perPage = Math.min(Math.max(Number(dash.props.limit) || 25, 1), 50);
  try {
    const res = await dash.fetch(`${API}/raindrops/${id}?perpage=${perPage}&sort=-created`, {
      headers: HEADERS,
    });
    if (res.status === 401 || res.status === 403)
      return show('Raindrop.io did not accept the token. Check it in settings.');
    if (res.status === 404) return show('Raindrop.io has no collection with that ID.');
    if (!res.ok) return show(`Raindrop.io answered ${res.status}.`);
    const data = /** @type {any} */ (await res.json());
    const items = (Array.isArray(data.items) ? data.items : []).filter(Boolean);
    title.textContent =
      id === '0' ? 'All bookmarks' : id === '-1' ? 'Unsorted' : `Collection ${id}`;
    count.textContent = `${Number(data.count) || items.length} saved`;
    list.replaceChildren(
      ...items.map((b) => {
        const li = el('li');
        const dot = el('span', 'dot');
        if (b.important) dot.classList.add('fav');
        const url = el('span', 'url', String(b.link ?? ''));
        const tags = el('span', 'tags');
        for (const t of Array.isArray(b.tags) ? b.tags.slice(0, 4) : [])
          tags.append(el('span', 'chip', `#${String(t)}`));
        li.append(
          dot,
          el('span', 'name', String(b.title ?? '') || String(b.domain ?? 'Untitled')),
          el('span', 'side', `${String(b.domain ?? '')} · ${ago(Date.parse(b.created))}`),
          url,
        );
        if (tags.childElementCount > 0) li.append(tags);
        return li;
      }),
    );
    if (items.length === 0) show('Nothing saved in this collection yet.');
  } catch (err) {
    dash.log('Raindrop.io call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your Raindrop.io test token in settings.');
    show(`Could not reach Raindrop.io (${String(err.code ?? 'error')}).`);
  }
}

dash.refresh(300, load);
dash.onProps(load);
