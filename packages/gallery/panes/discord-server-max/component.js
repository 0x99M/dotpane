// Every 5 minutes asks Discord (as your bot) for the open channel's 30 latest messages; every 15
// minutes also for the server (member and online counts) and its channels. Click a text channel to
// read it; Post sends a message there (POST /channels/{id}/messages).
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://discord.com/api/v10/';
const HEADERS = { authorization: 'Bot {{secrets.DISCORD_BOT_TOKEN}}', accept: 'application/json' };
const KINDS = { 0: '#', 2: '♪', 5: '!', 13: '◎', 15: '≡', 16: '▣' };
const READABLE = new Set([0, 5]);
const number = (n) => new Intl.NumberFormat().format(n);
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

class Answer extends Error {}

let picked = '';
let guildId = '';
let channels = [];
let open = '';
let runs = 0;

const explain = (status) =>
  `Discord answered ${String(status)}${status === 401 ? ' — check the bot token' : status === 403 ? ' — the bot is missing a permission here' : status === 404 ? ' — is the bot in that server?' : status === 429 ? ' — too many calls, it will try again' : ''}.`;

const why = (err) =>
  err instanceof Answer ? err.message : `Couldn't reach Discord (${String(err?.code ?? 'error')}).`;

async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS, cache });
  if (!res.ok) throw new Answer(explain(res.status));
  return /** @type {Promise<any>} */ (res.json());
}

async function keep(key, value) {
  try {
    await dash.storage.set(key, value);
  } catch (err) {
    dash.log('could not keep', key, err?.code ?? err);
  }
}

async function resolveGuild() {
  const set = String(dash.props.guild ?? '').trim();
  if (/^\d{5,25}$/u.test(set)) return set;
  if (picked) return picked;
  const guilds = await get('users/@me/guilds?limit=10', 3600);
  const first = Array.isArray(guilds) ? guilds[0] : null;
  if (!first) throw new Answer('The bot is not in any server yet; invite it first.');
  picked = String(first.id);
  await keep('guild', picked);
  return picked;
}

const priv = (node) => {
  node.dataset.dashPrivate = '';
  return node;
};

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function drawGuild(g) {
  const icon = g?.icon
    ? Object.assign(document.createElement('img'), {
        src: `https://cdn.discordapp.com/icons/${String(g.id)}/${String(g.icon)}.png?size=64`,
        alt: '',
      })
    : el(
        'span',
        'initial',
        String(g?.name ?? '?')
          .slice(0, 1)
          .toUpperCase(),
      );
  $('guild').firstElementChild?.replaceWith(icon);
  $('name').textContent = String(g?.name || 'Discord server');
  const boosts = num(g?.premium_subscription_count);
  $('desc').textContent =
    boosts > 0
      ? `${number(boosts)} boosts · level ${String(num(g?.premium_tier))}`
      : 'Discord server';
  $('online').textContent = number(num(g?.approximate_presence_count));
  $('members').textContent = number(num(g?.approximate_member_count));
}

const byPos = (a, b) => num(a?.position) - num(b?.position);

function drawChannels() {
  const cats = channels.filter((c) => c?.type === 4).sort(byPos);
  const kids = (parent) =>
    channels.filter((c) => c?.type !== 4 && (c?.parent_id ?? null) === parent).sort(byPos);
  const row = (c) => {
    const li = el('li');
    const readable = READABLE.has(c?.type);
    const node = readable
      ? /** @type {HTMLButtonElement} */ (el('button', 'ch'))
      : el('span', 'ch');
    node.append(
      el('span', 'kind', KINDS[c?.type] ?? '·'),
      priv(el('span', '', String(c?.name ?? 'channel'))),
    );
    if (node instanceof HTMLButtonElement) {
      node.type = 'button';
      node.setAttribute('aria-pressed', String(String(c.id) === open));
      node.addEventListener('click', () => {
        open = String(c.id);
        drawChannels();
        void loadMessages(0);
      });
    }
    li.append(node);
    return li;
  };
  const items = [...kids(null).map(row)];
  for (const cat of cats) {
    const children = kids(cat.id);
    if (children.length)
      items.push(priv(el('li', 'cat', String(cat.name ?? 'Category'))), ...children.map(row));
  }
  $('channels').replaceChildren(
    ...(items.length ? items : [el('li', 'empty', 'No channels the bot can see.')]),
  );
}

function pickChannel() {
  if (channels.some((c) => String(c.id) === open)) return;
  const want = String(dash.props.channel ?? '')
    .trim()
    .replace(/^#/u, '')
    .toLowerCase();
  const text = channels.filter((c) => READABLE.has(c?.type)).sort(byPos);
  const hit =
    text.find((c) => want && (String(c.id) === want || String(c.name).toLowerCase() === want)) ??
    text.find((c) => String(c.name) === 'general') ??
    text[0];
  open = hit ? String(hit.id) : '';
}

function when(text) {
  const t = Date.parse(String(text ?? ''));
  if (!Number.isFinite(t)) return '';
  const d = new Date(t);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function messageItem(m) {
  const li = el('li');
  const who = el('div', 'who');
  const a = m?.author ?? {};
  if (a.avatar && a.id)
    who.append(
      Object.assign(document.createElement('img'), {
        src: `https://cdn.discordapp.com/avatars/${String(a.id)}/${String(a.avatar)}.png?size=32`,
        alt: '',
      }),
    );
  who.append(
    priv(el('b', '', String(a.global_name || a.username || 'Someone'))),
    el('time', '', when(m?.timestamp)),
  );
  if (a.bot) who.append(el('span', 'chip', 'bot'));
  if (m?.edited_timestamp) who.append(el('span', 'extra', 'edited'));
  const files = Array.isArray(m?.attachments) ? m.attachments.length : 0;
  const embeds = Array.isArray(m?.embeds) ? m.embeds.length : 0;
  const text =
    String(m?.content ?? '') ||
    (files
      ? `(${String(files)} attachment${files === 1 ? '' : 's'})`
      : embeds
        ? '(embed)'
        : '(no text — enable the Message Content intent)');
  li.append(who, priv(el('p', 'text', text)));
  if (Array.isArray(m?.reactions) && m.reactions.length) {
    const extra = el('div', 'extra');
    extra.append(
      ...m.reactions
        .slice(0, 8)
        .map((r) =>
          el('span', 'chip', `${String(r?.emoji?.name ?? '?')} ${String(num(r?.count))}`),
        ),
    );
    li.append(extra);
  }
  return li;
}

async function loadMessages(cache) {
  const ch = channels.find((c) => String(c.id) === open);
  $('title').textContent = ch ? `#${String(ch.name)}` : 'Messages';
  $('topic').textContent = ch?.topic ? String(ch.topic) : '';
  if (!ch) {
    $('feed').replaceChildren(el('li', 'empty', 'No text channel to show.'));
    return;
  }
  try {
    const list = await get(`channels/${String(ch.id)}/messages?limit=30`, cache);
    if (String(ch.id) !== open) return;
    const messages = (Array.isArray(list) ? list : [])
      .filter((m) => num(m?.type) === 0 || num(m?.type) === 19)
      .reverse();
    const feed = $('feed');
    feed.replaceChildren(
      ...(messages.length ? messages.map(messageItem) : [el('li', 'empty', 'No messages yet.')]),
    );
    feed.scrollTop = feed.scrollHeight;
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent = why(err);
  }
}

async function load() {
  try {
    const id = await resolveGuild();
    if (runs % 3 === 0 || id !== guildId || channels.length === 0) {
      const [guild, list] = await Promise.all([
        get(`guilds/${id}?with_counts=true`, 300),
        get(`guilds/${id}/channels`, 300),
      ]);
      guildId = id;
      channels = Array.isArray(list) ? list : [];
      drawGuild(guild);
      pickChannel();
      drawChannels();
    }
    runs += 1;
    await loadMessages(30);
  } catch (err) {
    note.textContent = why(err);
  }
}

$('compose').addEventListener('submit', async (e) => {
  e.preventDefault();
  const box = /** @type {HTMLTextAreaElement} */ ($('text'));
  const content = box.value.trim();
  if (!content || !open) return;
  const button = /** @type {HTMLButtonElement} */ ($('post'));
  button.disabled = true;
  note.textContent = 'Posting…';
  try {
    const res = await dash.fetch(`${API}channels/${open}/messages`, {
      method: 'POST',
      headers: { ...HEADERS, 'content-type': 'application/json' },
      body: JSON.stringify({ content: content.slice(0, 2000) }),
    });
    if (!res.ok) throw new Answer(explain(res.status));
    box.value = '';
    await loadMessages(0);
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
    const kept = await dash.storage.get('guild');
    if (typeof kept === 'string') picked = kept;
  } catch {
    // nothing kept yet
  }
  dash.onProps(() => {
    runs = 0;
    open = '';
    void load();
  });
  dash.refresh(300, load);
}

void start();
