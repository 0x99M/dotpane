// Every 3 minutes asks Telegram for your bot's new updates (getUpdates) and keeps the last 100
// messages, with your replies, in dash.storage; the next call's offset confirms what was kept.
// Chats show unread counts; Send replies as the bot (sendMessage), quoting a message if picked.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.telegram.org/bot{{secrets.TELEGRAM_BOT_TOKEN}}/';
const KEEP = 100;
const ALLOWED = encodeURIComponent(JSON.stringify(['message', 'edited_message', 'channel_post']));

class Answer extends Error {}

/** @type {{ offset: number, messages: any[], seen: Record<string, number>, bot: string }} */
let inbox = { offset: 0, messages: [], seen: {}, bot: '' };
let open = null;
let quote = null;

function explain(status, body) {
  if (status === 401 || status === 404) return 'Telegram rejected the token — check the bot token.';
  if (status === 409)
    return 'This bot has a webhook set; getUpdates works only without one (deleteWebhook).';
  if (status === 429) return 'Telegram asked to slow down; it will try again.';
  if (status === 403) return 'The person blocked the bot, or it was removed from the chat.';
  return `Telegram answered ${String(status)}${body?.description ? `: ${String(body.description)}` : ''}.`;
}

const why = (err) =>
  err instanceof Answer
    ? err.message
    : `Couldn't reach Telegram (${String(err?.code ?? 'error')}).`;

async function tg(method, query, init) {
  const res = await dash.fetch(`${API}${method}${query ? `?${query}` : ''}`, init);
  /** @type {any} */
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.ok) throw new Answer(explain(res.status, body));
  return body.result;
}

const name = (u) =>
  [u?.first_name, u?.last_name].filter(Boolean).join(' ') ||
  (u?.username ? `@${String(u.username)}` : '');

function slim(m, update, edited) {
  const text = String(m.text ?? m.caption ?? '');
  const kind = m.photo
    ? 'photo'
    : m.sticker
      ? 'sticker'
      : m.voice
        ? 'voice message'
        : m.document
          ? 'file'
          : m.location
            ? 'location'
            : '';
  return {
    update,
    id: Number(m.message_id),
    chat: Number(m.chat?.id),
    chatName: String(m.chat?.title || name(m.chat) || 'Chat'),
    chatType: String(m.chat?.type ?? 'private'),
    from: name(m.from) || String(m.chat?.title ?? 'Someone'),
    out: Boolean(m.from?.is_bot && inbox.bot && m.from?.username === inbox.bot),
    date: Number(m.date),
    text: (text || (kind ? `(${kind})` : '(no text)')).slice(0, 400),
    edited,
  };
}

function fromUpdate(u) {
  const m = u?.message ?? u?.edited_message ?? u?.channel_post;
  return m ? slim(m, Number(u.update_id), Boolean(u.edited_message)) : null;
}

const key = (m) => `${String(m.chat)}:${String(m.id)}`;

function merge(fresh) {
  const byKey = new Map(inbox.messages.map((m) => [key(m), m]));
  for (const m of fresh) byKey.set(key(m), m);
  inbox.messages = [...byKey.values()].sort((a, b) => a.date - b.date || a.id - b.id).slice(-KEEP);
}

async function save() {
  try {
    await dash.storage.set('inbox', inbox);
  } catch (err) {
    dash.log('could not keep the inbox:', err?.code ?? err);
  }
}

async function load() {
  try {
    if (!inbox.bot) {
      const me = await tg('getMe', '', { cache: 3600 });
      inbox.bot = String(me?.username ?? '');
      $('bot').textContent = inbox.bot ? `@${inbox.bot}` : 'Telegram bot desk';
    }
    const offset = inbox.offset > 0 ? `offset=${String(inbox.offset)}&` : '';
    const updates = await tg(
      'getUpdates',
      `${offset}limit=100&timeout=0&allowed_updates=${ALLOWED}`,
      { cache: 15 },
    );
    const list = Array.isArray(updates) ? updates : [];
    if (list.length > 0) {
      merge(list.map(fromUpdate).filter(Boolean));
      inbox.offset = Math.max(...list.map((u) => Number(u.update_id) || 0)) + 1;
      await save();
    }
    render();
    note.textContent = `Checked ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}${list.length ? ` · ${String(list.length)} new` : ''}`;
  } catch (err) {
    render();
    note.textContent = why(err);
  }
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
}

function when(seconds) {
  const t = Number(seconds) * 1000;
  if (!Number.isFinite(t) || t <= 0) return '';
  const d = new Date(t);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function chats() {
  const by = new Map();
  for (const m of inbox.messages) {
    const c = by.get(m.chat) ?? { id: m.chat, name: m.chatName, last: m, unread: 0 };
    if (!m.out) c.name = m.chatName;
    c.last = m;
    if (!m.out && m.date > (inbox.seen[String(m.chat)] ?? 0)) c.unread += 1;
    by.set(m.chat, c);
  }
  return [...by.values()].sort((a, b) => b.last.date - a.last.date);
}

function markSeen(chat) {
  const latest = Math.max(0, ...inbox.messages.filter((m) => m.chat === chat).map((m) => m.date));
  if ((inbox.seen[String(chat)] ?? 0) >= latest) return;
  inbox.seen = { ...inbox.seen, [String(chat)]: latest };
  void save();
}

function render() {
  const list = chats();
  if (open === null || !list.some((c) => c.id === open)) open = list[0]?.id ?? null;
  const unread = list.reduce((s, c) => s + (c.id === open ? 0 : c.unread), 0);
  $('count').textContent =
    `${String(list.length)} chats${unread ? ` · ${String(unread)} unread` : ''}`;
  $('chats').replaceChildren(
    ...(list.length
      ? list.map((c) => {
          const li = el('li');
          const b = /** @type {HTMLButtonElement} */ (el('button'));
          b.type = 'button';
          b.setAttribute('aria-pressed', String(c.id === open));
          const badge =
            c.unread && c.id !== open
              ? el('span', 'chip good', String(c.unread))
              : el('span', 'extra', when(c.last.date));
          b.append(
            priv(el('span', 'main', c.name)),
            badge,
            priv(el('span', 'last', `${c.last.out ? 'You: ' : ''}${String(c.last.text)}`)),
          );
          b.addEventListener('click', () => {
            open = c.id;
            quote = null;
            render();
          });
          li.append(b);
          return li;
        })
      : [el('li', 'empty', 'No chats yet. Say hi to your bot in Telegram.')]),
  );
  drawConversation(list.find((c) => c.id === open));
}

function drawConversation(chat) {
  const feed = $('feed');
  $('title').textContent = chat ? chat.name : 'Pick a chat';
  /** @type {HTMLButtonElement} */ ($('send')).disabled = !chat;
  $('quote').hidden = !quote;
  $('quote-text').textContent = quote
    ? `Replying to ${String(quote.from)}: ${String(quote.text)}`
    : '';
  if (!chat) {
    feed.replaceChildren();
    return;
  }
  markSeen(chat.id);
  const messages = inbox.messages.filter((m) => m.chat === chat.id);
  feed.replaceChildren(
    ...messages.map((m) => {
      const li = el('li', m.out ? 'out' : 'pick');
      if (quote && quote.id === m.id) li.classList.add('quoted');
      const who = el('div', 'who');
      who.append(priv(el('b', '', m.out ? 'You' : m.from)), el('time', '', when(m.date)));
      if (m.edited) who.append(el('span', 'extra', 'edited'));
      li.append(who, priv(el('p', 'text', m.text)));
      if (!m.out) {
        li.title = 'Click to quote this message in your reply';
        li.addEventListener('click', () => {
          quote = quote?.id === m.id ? null : m;
          drawConversation(chat);
        });
      }
      return li;
    }),
  );
  feed.scrollTop = feed.scrollHeight;
}

$('unquote').addEventListener('click', () => {
  quote = null;
  render();
});

$('compose').addEventListener('submit', async (e) => {
  e.preventDefault();
  const box = /** @type {HTMLTextAreaElement} */ ($('text'));
  const text = box.value.trim();
  if (!text || open === null) return;
  const button = /** @type {HTMLButtonElement} */ ($('send'));
  button.disabled = true;
  note.textContent = 'Sending…';
  try {
    /** @type {Record<string, unknown>} */
    const payload = { chat_id: open, text: text.slice(0, 4096) };
    if (quote && quote.chat === open)
      payload.reply_parameters = { message_id: quote.id, allow_sending_without_reply: true };
    const sent = await tg('sendMessage', '', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const mine = slim(sent ?? {}, 0, false);
    mine.out = true;
    if (Number.isFinite(mine.id)) merge([mine]);
    await save();
    box.value = '';
    quote = null;
    note.textContent = 'Sent.';
    render();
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
    const kept = await dash.storage.get('inbox');
    if (kept && Array.isArray(kept.messages) && Number.isFinite(kept.offset))
      inbox = {
        offset: kept.offset,
        messages: kept.messages.filter((m) => m && typeof m === 'object'),
        seen: kept.seen && typeof kept.seen === 'object' ? kept.seen : {},
        bot: typeof kept.bot === 'string' ? kept.bot : '',
      };
  } catch {
    // nothing kept yet
  }
  if (inbox.bot) $('bot').textContent = `@${inbox.bot}`;
  render();
  dash.refresh(180, load);
}

void start();
