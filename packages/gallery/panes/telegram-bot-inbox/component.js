// Every 3 minutes asks Telegram for your bot's new updates (getUpdates). Messages are kept in
// dash.storage (the last 100), and the next call passes offset = last update + 1, which tells
// Telegram they arrived, so the inbox outlives Telegram's 24-hour window.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.telegram.org/bot{{secrets.TELEGRAM_BOT_TOKEN}}/';
const KEEP = 100;
const ALLOWED = encodeURIComponent(JSON.stringify(['message', 'edited_message', 'channel_post']));

class Answer extends Error {}

/** @type {{ offset: number, messages: any[] }} */
let inbox = { offset: 0, messages: [] };

function explain(status, body) {
  if (status === 401 || status === 404) return 'Telegram rejected the token — check the bot token.';
  if (status === 409)
    return 'This bot has a webhook set; getUpdates works only without one (deleteWebhook).';
  if (status === 429) return 'Telegram asked to slow down; it will try again.';
  return `Telegram answered ${String(status)}${body?.description ? `: ${String(body.description)}` : ''}.`;
}

const name = (u) =>
  [u?.first_name, u?.last_name].filter(Boolean).join(' ') ||
  (u?.username ? `@${String(u.username)}` : '');

/** The parts of an update we keep, small enough for storage. */
function slim(update) {
  const m = update?.message ?? update?.edited_message ?? update?.channel_post;
  if (!m) return null;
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
    update: Number(update.update_id),
    id: Number(m.message_id),
    chat: Number(m.chat?.id),
    chatName: String(m.chat?.title || name(m.chat) || 'Chat'),
    chatType: String(m.chat?.type ?? 'private'),
    from: name(m.from) || String(m.chat?.title ?? 'Someone'),
    date: Number(m.date),
    text: (text || (kind ? `(${kind})` : '(no text)')).slice(0, 400),
    edited: Boolean(update.edited_message),
  };
}

async function load() {
  try {
    const offset = inbox.offset > 0 ? `offset=${String(inbox.offset)}&` : '';
    const res = await dash.fetch(
      `${API}getUpdates?${offset}limit=100&timeout=0&allowed_updates=${ALLOWED}`,
      {
        cache: 15,
      },
    );
    /** @type {any} */
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.ok) throw new Answer(explain(res.status, body));
    const updates = Array.isArray(body.result) ? body.result : [];
    if (updates.length > 0) {
      const fresh = updates.map(slim).filter(Boolean);
      const byKey = new Map(inbox.messages.map((m) => [`${String(m.chat)}:${String(m.id)}`, m]));
      for (const m of fresh) byKey.set(`${String(m.chat)}:${String(m.id)}`, m);
      inbox = {
        offset: Math.max(...updates.map((u) => Number(u.update_id) || 0)) + 1,
        messages: [...byKey.values()].sort((a, b) => a.date - b.date || a.id - b.id).slice(-KEEP),
      };
      try {
        await dash.storage.set('inbox', inbox);
      } catch (err) {
        dash.log('could not keep the inbox:', err?.code ?? err);
      }
    }
    render();
    note.textContent = `Checked ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}${updates.length ? ` · ${String(updates.length)} new` : ''}`;
  } catch (err) {
    render();
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Telegram (${String(err?.code ?? 'error')}).`;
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

function render() {
  const feed = $('feed');
  const list = inbox.messages;
  $('count').textContent = list.length ? `${String(list.length)} kept` : '';
  feed.replaceChildren(
    ...(list.length
      ? list.map((m) => {
          const li = el('li');
          const who = el('div', 'who');
          who.append(priv(el('b', '', m.from)), el('time', '', when(m.date)));
          if (m.chatType !== 'private') who.append(priv(el('span', 'chip', m.chatName)));
          if (m.edited) who.append(el('span', 'extra', 'edited'));
          li.append(who, priv(el('p', 'text', m.text)));
          return li;
        })
      : [el('li', 'empty', 'No messages yet. Say hi to your bot in Telegram.')]),
  );
  feed.scrollTop = feed.scrollHeight;
}

async function start() {
  try {
    /** @type {any} */
    const kept = await dash.storage.get('inbox');
    if (kept && Array.isArray(kept.messages) && Number.isFinite(kept.offset))
      inbox = {
        offset: kept.offset,
        messages: kept.messages.filter((m) => m && typeof m === 'object'),
      };
  } catch {
    // nothing kept yet
  }
  render();
  dash.refresh(180, load);
}

void start();
