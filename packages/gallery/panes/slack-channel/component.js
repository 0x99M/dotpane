// Every 3 minutes asks Slack for a channel's 20 latest messages. A channel name is turned into its
// ID once (conversations.list) and people's names are looked up once (users.info); both are kept
// in dash.storage so later runs make a single call.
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
  missing_scope: 'The bot token is missing a scope (channels:history, channels:read, users:read)',
  ratelimited: 'Slack asked to slow down; it will try again',
};

class Answer extends Error {}

/** @type {Record<string, string>} channel name → ID */
let channelIds = {};
/** @type {Record<string, string>} user ID → display name */
let people = {};

async function call(method, query) {
  const res = await dash.fetch(`${API}${method}?${query}`, { headers: HEADERS, cache: 60 });
  if (!res.ok) throw new Answer(`Slack answered ${String(res.status)}.`);
  /** @type {any} */
  const body = await res.json();
  if (!body?.ok) {
    const code = String(body?.error ?? 'error');
    throw new Answer(ERRORS[code] ?? `Slack said ${code}.`);
  }
  return body;
}

const wanted = () =>
  String(dash.props.channel ?? '')
    .trim()
    .replace(/^#/u, '') || 'general';
const isId = (s) => /^[CG][A-Z0-9]{6,}$/u.test(s);

async function channelId(name) {
  if (isId(name)) return name;
  if (channelIds[name]) return channelIds[name];
  const body = await call(
    'conversations.list',
    'types=public_channel,private_channel&exclude_archived=true&limit=1000',
  );
  const hit = (Array.isArray(body.channels) ? body.channels : []).find((c) => c?.name === name);
  if (!hit) throw new Answer(`No channel called #${name} that the bot can see.`);
  channelIds = { ...channelIds, [name]: String(hit.id) };
  await keep('channels', channelIds);
  return String(hit.id);
}

async function keep(key, value) {
  try {
    await dash.storage.set(key, value);
  } catch (err) {
    dash.log('could not keep', key, err?.code ?? err);
  }
}

async function learnPeople(messages) {
  const unknown = [...new Set(messages.map((m) => m?.user).filter((u) => u && !people[u]))].slice(
    0,
    10,
  );
  if (unknown.length === 0) return;
  const found = await Promise.all(
    unknown.map((u) =>
      call('users.info', `user=${encodeURIComponent(String(u))}`).catch(() => null),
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

function messageItem(m) {
  const li = el('li');
  const who = el('div', 'who');
  const name = m?.user
    ? (people[m.user] ?? 'Someone')
    : String(m?.bot_profile?.name || m?.username || 'App');
  const time = el('time', '', when(m?.ts));
  who.append(el('b', '', name), time);
  const text =
    plain(m?.text) || (Array.isArray(m?.files) && m.files.length ? '(shared a file)' : '(no text)');
  li.append(who, el('p', 'text', text));
  const extra = [];
  if (Number(m?.reply_count) > 0)
    extra.push(
      el(
        'span',
        'chip good',
        `${String(m.reply_count)} ${Number(m.reply_count) === 1 ? 'reply' : 'replies'}`,
      ),
    );
  if (Array.isArray(m?.reactions))
    for (const r of m.reactions.slice(0, 6))
      extra.push(el('span', 'chip', `:${String(r?.name ?? '')}: ${String(Number(r?.count) || 1)}`));
  if (extra.length) {
    const row = el('div', 'extra');
    row.append(...extra);
    li.append(row);
  }
  return li;
}

async function load() {
  try {
    const name = wanted();
    $('title').textContent = isId(name) ? `Slack · ${name}` : `Slack · #${name}`;
    const id = await channelId(name);
    const body = await call('conversations.history', `channel=${encodeURIComponent(id)}&limit=20`);
    const messages = (Array.isArray(body.messages) ? body.messages : [])
      .filter((m) => m?.subtype !== 'channel_join' && m?.subtype !== 'channel_leave')
      .reverse();
    await learnPeople(messages);
    const feed = $('feed');
    feed.replaceChildren(
      ...(messages.length ? messages.map(messageItem) : [el('li', 'empty', 'No messages yet.')]),
    );
    feed.scrollTop = feed.scrollHeight;
    $('count').textContent = `${String(messages.length)} latest`;
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Slack (${String(err?.code ?? 'error')}).`;
  }
}

async function start() {
  try {
    /** @type {any} */
    const c = await dash.storage.get('channels');
    if (c && typeof c === 'object') channelIds = c;
    /** @type {any} */
    const p = await dash.storage.get('people');
    if (p && typeof p === 'object') people = p;
  } catch {
    // nothing kept yet
  }
  dash.onProps(() => void load());
  dash.refresh(180, load);
}

void start();
