// Your Readwise Reader queue every 10 minutes: how much waits in the Inbox and in Later, and the
// newest Inbox documents with their site, type, length and how far you read.
const API = 'https://readwise.io/api/v3/list/';
const HEADERS = { authorization: 'Token {{secrets.READWISE_TOKEN}}' };
const SKIP = new Set(['highlight', 'note']);

const list = document.getElementById('list');
const msg = document.getElementById('msg');
const inbox = document.getElementById('inbox');
const later = document.getElementById('later');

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

async function get(query) {
  const res = await dash.fetch(`${API}?${query}`, { headers: HEADERS });
  if (res.status === 401 || res.status === 403)
    throw new Error('Readwise did not accept the token. Check it in settings.');
  if (res.status === 429) throw new Error('Readwise is rate limiting. Try again in a minute.');
  if (!res.ok) throw new Error(`Readwise answered ${res.status}.`);
  return /** @type {any} */ (await res.json());
}

function docRow(d) {
  const li = el('li');
  const progress = Math.min(Math.max(Number(d.reading_progress) || 0, 0), 1);
  const dot = el('span', 'dot');
  if (progress > 0) dot.classList.add('started');
  const bits = [String(d.category ?? ''), String(d.reading_time ?? '')];
  if (progress > 0) bits.push(`${Math.round(progress * 100)}% read`);
  li.append(
    dot,
    el('span', 'name', String(d.title ?? '') || 'Untitled'),
    el('span', 'side', String(d.site_name ?? d.author ?? '')),
    el('span', 'sub', bits.filter(Boolean).join(' · ')),
  );
  return li;
}

async function load() {
  msg.hidden = true;
  try {
    const [news, saved] = await Promise.all([
      get('location=new&limit=20'),
      get('location=later&limit=1'),
    ]);
    const docs = (Array.isArray(news.results) ? news.results : []).filter(
      (d) => d && !SKIP.has(d.category) && !d.parent_id,
    );
    inbox.textContent = String(Number(news.count) || 0);
    later.textContent = String(Number(saved.count) || 0);
    list.replaceChildren(...docs.map(docRow));
    if (docs.length === 0) show('Inbox zero. Nothing new to read.');
  } catch (err) {
    dash.log('Readwise call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND') return show('Add your Readwise token in settings.');
    show(err.code ? `Could not reach Readwise (${String(err.code)}).` : String(err.message));
  }
}

dash.refresh(600, load);
dash.onProps(load);
