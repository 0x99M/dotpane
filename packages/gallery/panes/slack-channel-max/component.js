// Several Slack channels as tabs. Only the open channel is asked for its 30 latest messages, every
// 3 minutes. Channel names become IDs once (conversations.list) and people's names are looked up
// once (users.info), both kept in dash.storage. Threads open on demand; Post sends chat.postMessage.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://slack.com/api/';
const HEADERS = { authorization: 'Bearer {{secrets.SLACK_BOT_TOKEN}}' };
const ERRORS = {
  not_in_channel: 'Invite the bot to the channel first: /invite @your-bot',
  channel_not_found: "Slack can't find that channel; check the name, or use its ID",
  invalid_auth: 'Slack rejected the token — check the bot token',
  not_authed: 'Slack rejected the token — check the bot token',
  token_revoked: 'The bot token was revoked — add a new one',
  missing_scope:
    'The bot token is missing a scope (channels:history, channels:read, users:read, chat:write)',
  ratelimited: 'Slack asked to slow down; it will try again',
  msg_too_long: 'That message is too long for Slack',
  is_archived: 'That channel is archived',
};

class Answer extends Error {}

/** @type {Record<string, {id: string, topic: string}>} channel name → ID and topic */
let known = {};
/** @type {Record<string, string>} user ID → display name */
let people = {};
let open = '';
/** @type {Map<string, any[]>} thread ts → replies, for opened threads */
const threads = new Map();

async function call(method, query, cache) {
  const res = await dash.fetch(`${API}${method}?${query}`, { headers: HEADERS, cache });
  if (!res.ok) throw new Answer(`Slack answered ${String(res.status)}.`);
  /** @type {any} */
  const body = await res.json();
  if (!body?.ok) {
    const code = String(body?.error ?? 'error');
    throw new Answer(ERRORS[code] ?? `Slack said ${code}.`);
  }
  return body;
}

const why = (err) =>
  err instanceof Answer ? err.message : `Couldn't reach Slack (${String(err?.code ?? 'error')}).`;

function channels() {
  const raw = Array.isArray(dash.props.channels) ? dash.props.channels : [];
  const names = raw.map((c) => String(c).trim().replace(/^#/u, '')).filter(Boolean);
  return [...new Set(names.length ? names : ['general'])].slice(0, 8);
}

const isId = (s) => /^[CG][A-Z0-9]{6,}$/u.test(s);

async function keep(key, value) {
  try {
    await dash.storage.set(key, value);
  } catch (err) {
    dash.log('could not keep', key, err?.code ?? err);
  }
}

async function resolve(name) {
  if (isId(name)) return { id: name, topic: known[name]?.topic ?? '' };
  if (known[name]) return known[name];
  const body = await call(
    'conversations.list',
    'types=public_channel,private_channel&exclude_archived=true&limit=1000',
    300,
  );
  const want = new Set(channels());
  for (const c of Array.isArray(body.channels) ? body.channels : [])
    if (want.has(String(c?.name)))
      known[String(c.name)] = { id: String(c.id), topic: String(c?.topic?.value ?? '') };
  await keep('channels', known);
  if (!known[name]) throw new Answer(`No channel called #${name} that the bot can see.`);
  return known[name];
}

async function learnPeople(messages) {
  const unknown = [...new Set(messages.map((m) => m?.user).filter((u) => u && !people[u]))].slice(
    0,
    10,
  );
  if (unknown.length === 0) return;
  const found = await Promise.all(
    unknown.map((u) =>
      call('users.info', `user=${encodeURIComponent(String(u))}`, 3600).catch(() => null),
    ),
  );
  found.forEach((body, i) => {
    const p = body?.user?.profile ?? {};
    people[unknown[i]] = String(p.display_name || p.real_name || body?.user?.name || unknown[i]);
  });
  const ids = Object.keys(people);
  if (ids.length > 300) people = Object.fromEntries(ids.slice(-300).map((k) => [k, people[k]]));
  await keep('people', people);
}

/** Slack markup to plain text: <@U1>, <#C1|name>, <url|label>, <!here>, &amp;. */
function plain(text) {
  return String(text ?? '')
    .replace(/<@([A-Z0-9]+)(?:\|[^>]*)?>/gu, (_m, id) => `@${people[id] ?? 'someone'}`)
    .replace(/<#[A-Z0-9]+\|([^>]*)>/gu, '#$1')
    .replace(/<!(here|channel|everyone)[^>]*>/gu, '@$1')
    .replace(/<!subteam\^[A-Z0-9]+\|?([^>]*)>/gu, '$1')
    .replace(/<([^>|]+)\|([^>]+)>/gu, '$2')
    .replace(/<([^>]+)>/gu, '$1')
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&amp;/gu, '&');
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function when(ts) {
  const t = Number(String(ts ?? '')) * 1000;
  if (!Number.isFinite(t) || t <= 0) return '';
  const d = new Date(t);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function messageItem(m, channelId, inThread) {
  const li = el('li', inThread ? 'reply' : '');
  const who = el('div', 'who');
  const name = m?.user
    ? (people[m.user] ?? 'Someone')
    : String(m?.bot_profile?.name || m?.username || 'App');
  who.append(el('b', '', name), el('time', '', when(m?.ts)));
  if (m?.edited) who.append(el('span', 'extra', 'edited'));
  const text =
    plain(m?.text) || (Array.isArray(m?.files) && m.files.length ? '(shared a file)' : '(no text)');
  li.append(who, el('p', 'text', text));
  const extra = el('div', 'extra');
  const count = Number(m?.reply_count);
  if (!inThread && count > 0) {
    const ts = String(m.ts);
    const b = /** @type {HTMLButtonElement} */ (
      el(
        'button',
        'act',
        threads.has(ts) ? 'Hide thread' : `${String(count)} ${count === 1 ? 'reply' : 'replies'}`,
      )
    );
    b.type = 'button';
    b.addEventListener('click', () => void toggleThread(channelId, ts));
    extra.append(b);
  }
  if (Array.isArray(m?.reactions))
    for (const r of m.reactions.slice(0, 8))
      extra.append(
        el('span', 'chip', `:${String(r?.name ?? '')}: ${String(Number(r?.count) || 1)}`),
      );
  if (extra.childElementCount) li.append(extra);
  if (!inThread && threads.has(String(m?.ts))) {
    const list = el('ul', 'feed thread');
    list.append(...(threads.get(String(m.ts)) ?? []).map((r) => messageItem(r, channelId, true)));
    li.append(list);
  }
  return li;
}

let current = [];

function draw(channelId, stick) {
  const feed = $('feed');
  feed.replaceChildren(
    ...(current.length
      ? current.map((m) => messageItem(m, channelId, false))
      : [el('li', 'empty', 'No messages yet.')]),
  );
  if (stick) feed.scrollTop = feed.scrollHeight;
}

async function toggleThread(channelId, ts) {
  if (threads.has(ts)) {
    threads.delete(ts);
    draw(channelId, false);
    return;
  }
  try {
    const body = await call(
      'conversations.replies',
      `channel=${encodeURIComponent(channelId)}&ts=${encodeURIComponent(ts)}&limit=50`,
      30,
    );
    const replies = (Array.isArray(body.messages) ? body.messages : []).filter(
      (r) => String(r?.ts) !== ts,
    );
    await learnPeople(replies);
    threads.set(ts, replies);
    draw(channelId, false);
  } catch (err) {
    note.textContent = why(err);
  }
}

function drawTabs() {
  $('tabs').replaceChildren(
    ...channels().map((name) => {
      const b = /** @type {HTMLButtonElement} */ (el('button', '', isId(name) ? name : `#${name}`));
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(name === open));
      b.addEventListener('click', () => {
        if (open === name) return;
        open = name;
        threads.clear();
        drawTabs();
        void load(0);
      });
      return b;
    }),
  );
}

async function load(cache = 30) {
  const list = channels();
  if (!list.includes(open)) open = list[0];
  drawTabs();
  const name = open;
  try {
    $('title').textContent = isId(name) ? `Slack · ${name}` : `Slack · #${name}`;
    const ch = await resolve(name);
    $('topic').textContent = ch.topic;
    const body = await call(
      'conversations.history',
      `channel=${encodeURIComponent(ch.id)}&limit=30`,
      cache,
    );
    if (name !== open) return;
    const messages = (Array.isArray(body.messages) ? body.messages : [])
      .filter((m) => m?.subtype !== 'channel_join' && m?.subtype !== 'channel_leave')
      .reverse();
    await learnPeople(messages);
    current = messages;
    draw(ch.id, true);
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent = why(err);
  }
}

$('compose').addEventListener('submit', async (e) => {
  e.preventDefault();
  const box = /** @type {HTMLTextAreaElement} */ ($('text'));
  const text = box.value.trim();
  if (!text) return;
  const button = /** @type {HTMLButtonElement} */ ($('post'));
  button.disabled = true;
  note.textContent = 'Posting…';
  try {
    const ch = await resolve(open);
    const res = await dash.fetch(`${API}chat.postMessage`, {
      method: 'POST',
      headers: { ...HEADERS, 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ channel: ch.id, text }),
    });
    if (!res.ok) throw new Answer(`Slack answered ${String(res.status)}.`);
    /** @type {any} */
    const body = await res.json();
    if (!body?.ok)
      throw new Answer(
        ERRORS[String(body?.error)] ?? `Slack said ${String(body?.error ?? 'error')}.`,
      );
    box.value = '';
    await load(0);
    note.textContent = 'Posted.';
  } catch (err) {
    note.textContent = why(err);
  }
  button.disabled = false;
});

$('text').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    /** @type {HTMLFormElement} */ ($('compose')).requestSubmit();
  }
});

async function start() {
  try {
    /** @type {any} */
    const c = await dash.storage.get('channels');
    if (c && typeof c === 'object') known = c;
    /** @type {any} */
    const p = await dash.storage.get('people');
    if (p && typeof p === 'object') people = p;
  } catch {
    // nothing kept yet
  }
  open = channels()[0];
  dash.onProps(() => void load());
  dash.refresh(180, () => load());
}

void start();
