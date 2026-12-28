// A Raindrop.io library: pick a collection, search it (Raindrop's own search, #tag works), browse
// its tags and add a bookmark. Bookmarks reload every 5 minutes; collections and tags hourly.
const API = 'https://api.raindrop.io/rest/v1';
const HEADERS = { authorization: 'Bearer {{secrets.RAINDROP_TOKEN}}' };

const list = document.getElementById('list');
const msg = document.getElementById('msg');
const count = document.getElementById('count');
const tagBar = document.getElementById('tags');
const picker = /** @type {HTMLSelectElement} */ (document.getElementById('collection'));
const searchForm = /** @type {HTMLFormElement} */ (document.getElementById('search-form'));
const searchInput = /** @type {HTMLInputElement} */ (document.getElementById('search'));
const addForm = /** @type {HTMLFormElement} */ (document.getElementById('add'));
const linkInput = /** @type {HTMLInputElement} */ (document.getElementById('link'));
const tagsInput = /** @type {HTMLInputElement} */ (document.getElementById('new-tags'));

let collections = [];
let collectionsAt = 0;
let tags = [];
let tagsKey = '';
let tagsAt = 0;
let current = '';
let query = '';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function option(text, value) {
  const o = el('option', '', text);
  o.value = value;
  return o;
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

async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, {
    ...init,
    headers: init.body ? { ...HEADERS, 'content-type': 'application/json' } : HEADERS,
  });
  if (res.status === 401 || res.status === 403)
    throw new Error('Raindrop.io did not accept the token. Check it in settings.');
  if (res.status === 404) throw new Error('Raindrop.io has no collection with that ID.');
  if (res.status === 429) throw new Error('Raindrop.io is rate limiting. Try again in a minute.');
  if (!res.ok) throw new Error(`Raindrop.io answered ${res.status}.`);
  return /** @type {any} */ (await res.json());
}

function why(err) {
  dash.log('Raindrop.io call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Raindrop.io test token in settings.';
  return err.code ? `Could not reach Raindrop.io (${String(err.code)}).` : String(err.message);
}

const tagQuery = (t) => (/\s/u.test(t) ? `#"${t}"` : `#${t}`);

function searchFor(text) {
  query = text;
  searchInput.value = text;
  void load();
}

function tagChip(t, n) {
  const b = el('button', 'chip', n === undefined ? `#${t}` : `#${t} ${n}`);
  b.type = 'button';
  b.setAttribute('aria-label', `Show bookmarks tagged ${t}`);
  if (query === tagQuery(t)) b.dataset.tone = 'ok';
  b.addEventListener('click', () => searchFor(query === tagQuery(t) ? '' : tagQuery(t)));
  return b;
}

function renderPicker() {
  picker.replaceChildren(
    option('All bookmarks', '0'),
    option('Unsorted', '-1'),
    ...collections.map((c) =>
      option(`${String(c.title ?? '')} (${Number(c.count) || 0})`, String(c._id)),
    ),
  );
  picker.value = current;
  if (picker.value !== current) picker.value = '0';
}

async function load(keepMessage) {
  if (keepMessage !== true) msg.hidden = true;
  try {
    if (Date.now() - collectionsAt > 3_600_000) {
      const [root, children] = await Promise.all([
        call('/collections'),
        call('/collections/childrens'),
      ]);
      collections = [...(root.items ?? []), ...(children.items ?? [])].filter(
        (c) => c && c._id !== undefined,
      );
      collectionsAt = Date.now();
      renderPicker();
    }
    const id = /^-?\d+$/u.test(current) ? current : '0';
    if (tagsKey !== id || Date.now() - tagsAt > 3_600_000) {
      const data = await call(id === '0' ? '/tags' : `/tags/${id}`);
      tags = (Array.isArray(data.items) ? data.items : [])
        .filter((t) => t && t._id)
        .sort((a, b) => (Number(b.count) || 0) - (Number(a.count) || 0))
        .slice(0, 20);
      tagsKey = id;
      tagsAt = Date.now();
    }
    tagBar.replaceChildren(...tags.map((t) => tagChip(String(t._id), Number(t.count) || 0)));
    tagBar.hidden = tags.length === 0;
    const search = query ? `&search=${encodeURIComponent(query)}&sort=score` : '&sort=-created';
    const data = await call(`/raindrops/${id}?perpage=50${search}`);
    const items = (Array.isArray(data.items) ? data.items : []).filter(Boolean);
    count.textContent = query
      ? `${Number(data.count) || items.length} found`
      : `${Number(data.count) || items.length} saved`;
    list.replaceChildren(
      ...items.map((b) => {
        const li = el('li');
        const dot = el('span', 'dot');
        if (b.important) dot.classList.add('fav');
        li.append(
          dot,
          el('span', 'name', String(b.title ?? '') || String(b.domain ?? 'Untitled')),
          el('span', 'side', `${String(b.domain ?? '')} · ${ago(Date.parse(b.created))}`),
          el('span', 'url', String(b.link ?? '')),
        );
        if (b.excerpt) li.append(el('span', 'sub', String(b.excerpt)));
        const chips = el('span', 'tags');
        for (const t of Array.isArray(b.tags) ? b.tags.slice(0, 6) : [])
          chips.append(tagChip(String(t)));
        if (chips.childElementCount > 0) li.append(chips);
        return li;
      }),
    );
    if (items.length === 0)
      show(query ? 'No bookmarks match.' : 'Nothing saved in this collection yet.');
  } catch (err) {
    show(why(err));
  }
}

picker.addEventListener('change', () => {
  current = picker.value;
  query = '';
  searchInput.value = '';
  void load();
});
searchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  searchFor(searchInput.value.trim());
});
addForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const link = linkInput.value.trim();
  if (!/^https?:\/\/\S+$/iu.test(link))
    return show('Enter a full address that starts with https://');
  const button = /** @type {HTMLButtonElement} */ (addForm.querySelector('button'));
  button.disabled = true;
  const id = Number(current) || 0;
  try {
    await call('/raindrop', {
      method: 'POST',
      body: JSON.stringify({
        link,
        tags: tagsInput.value
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        ...(id === 0 ? {} : { collection: { $id: id } }),
        pleaseParse: {},
      }),
    });
    linkInput.value = '';
    tagsInput.value = '';
    show('Saved. Raindrop.io fills in the title in a moment.');
    tagsAt = 0;
    await load(true);
  } catch (err) {
    show(why(err));
  }
  button.disabled = false;
});

current = String(dash.props.collection ?? '0').trim();
dash.refresh(300, load);
dash.onProps((props) => {
  current = String(props.collection ?? '0').trim();
  collectionsAt = 0;
  query = '';
  searchInput.value = '';
  void load();
});
