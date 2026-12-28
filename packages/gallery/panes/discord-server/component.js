// Every 10 minutes asks Discord (as your bot) for the server with approximate member and online
// counts, and for its channels. With no server ID set, the bot's first server is used and kept.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://discord.com/api/v10/';
const HEADERS = { authorization: 'Bot {{secrets.DISCORD_BOT_TOKEN}}', accept: 'application/json' };
const KINDS = { 0: '#', 2: '♪', 5: '!', 13: '◎', 15: '≡', 16: '▣' };
const number = (n) => new Intl.NumberFormat().format(n);
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

class Answer extends Error {}

let picked = '';

async function get(path, cache) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS, cache });
  if (!res.ok)
    throw new Answer(
      `Discord answered ${String(res.status)}${res.status === 401 ? ' — check the bot token' : res.status === 403 ? ' — the bot is missing a permission' : res.status === 404 ? ' — is the bot in that server?' : res.status === 429 ? ' — too many calls, it will try again' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

async function guildId() {
  const set = String(dash.props.guild ?? '').trim();
  if (/^\d{5,25}$/u.test(set)) return set;
  if (picked) return picked;
  const guilds = await get('users/@me/guilds?limit=10', 3600);
  const first = Array.isArray(guilds) ? guilds[0] : null;
  if (!first) throw new Answer('The bot is not in any server yet; invite it first.');
  picked = String(first.id);
  try {
    await dash.storage.set('guild', picked);
  } catch (err) {
    dash.log('could not keep the server:', err?.code ?? err);
  }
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
  const box = $('guild');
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
  box.firstElementChild?.replaceWith(icon);
  $('name').textContent = String(g?.name || 'Discord server');
  const boosts = num(g?.premium_subscription_count);
  $('desc').textContent =
    [
      String(g?.description ?? ''),
      boosts > 0 ? `${number(boosts)} boosts · level ${String(num(g?.premium_tier))}` : '',
    ]
      .filter(Boolean)
      .join(' · ') || 'Discord server';
  $('online').textContent = number(num(g?.approximate_presence_count));
  $('members').textContent = number(num(g?.approximate_member_count));
}

function drawChannels(list) {
  const all = Array.isArray(list) ? list : [];
  const byPos = (a, b) => num(a?.position) - num(b?.position);
  const cats = all.filter((c) => c?.type === 4).sort(byPos);
  const kids = (parent) =>
    all.filter((c) => c?.type !== 4 && (c?.parent_id ?? null) === parent).sort(byPos);
  const row = (c) => {
    const li = el('li', 'ch');
    li.append(
      el('span', 'kind', KINDS[c?.type] ?? '·'),
      priv(el('span', '', String(c?.name ?? 'channel'))),
    );
    if (c?.topic) li.append(priv(el('span', 'topic', `· ${String(c.topic)}`)));
    return li;
  };
  const items = [...kids(null).map(row)];
  for (const cat of cats) {
    const children = kids(cat.id);
    if (children.length === 0) continue;
    items.push(priv(el('li', 'cat', String(cat.name ?? 'Category'))), ...children.map(row));
  }
  $('channels').replaceChildren(
    ...(items.length ? items : [el('li', 'empty', 'No channels the bot can see.')]),
  );
}

async function load() {
  try {
    const id = await guildId();
    const [guild, channels] = await Promise.all([
      get(`guilds/${id}?with_counts=true`, 300),
      get(`guilds/${id}/channels`, 300),
    ]);
    drawGuild(guild);
    drawChannels(channels);
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Discord (${String(err?.code ?? 'error')}).`;
  }
}

async function start() {
  try {
    /** @type {any} */
    const kept = await dash.storage.get('guild');
    if (typeof kept === 'string') picked = kept;
  } catch {
    // nothing kept yet
  }
  dash.onProps(() => void load());
  dash.refresh(600, load);
}

void start();
