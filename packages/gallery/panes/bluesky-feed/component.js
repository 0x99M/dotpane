// The latest posts of one Bluesky account from Bluesky's keyless public API (public.api.bsky.app),
// every 10 minutes and cached for 5, with replies, reposts and likes for each post.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function ago(iso) {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))}m`;
  if (min < 1440) return `${String(Math.round(min / 60))}h`;
  if (min < 43200) return `${String(Math.round(min / 1440))}d`;
  return new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short' }).format(Date.parse(iso));
}

/** The bsky.app web link of a post, from its at:// URI. */
function link(post) {
  const m = /^at:\/\/([^/]+)\/app\.bsky\.feed\.post\/([\w~.:-]+)$/u.exec(String(post?.uri ?? ''));
  return m ? `https://bsky.app/profile/${m[1]}/post/${m[2]}` : '';
}

function count(label, n) {
  const s = document.createElement('span');
  s.textContent = `${label} ${compact.format(Number(n) || 0)}`;
  return s;
}

function item(entry) {
  const post = entry?.post ?? {};
  const li = document.createElement('li');
  if (entry?.reason?.$type === 'app.bsky.feed.defs#reasonRepost') {
    const r = document.createElement('p');
    r.className = 'repost';
    r.textContent = `Reposted from @${String(post.author?.handle ?? 'someone')}`;
    li.append(r);
  }
  const text = document.createElement('p');
  text.className = 'text';
  text.textContent = String(post.record?.text ?? '');
  if (!text.textContent) text.textContent = post.embed ? '(media post)' : '(empty post)';
  const meta = document.createElement('p');
  meta.className = 'meta';
  const when = document.createElement('a');
  when.textContent = ago(post.record?.createdAt ?? post.indexedAt);
  const href = link(post);
  if (href) {
    when.href = href;
    when.target = '_blank';
    when.rel = 'noopener noreferrer';
    when.title = 'Open on Bluesky';
  }
  meta.append(
    when,
    count('Replies', post.replyCount),
    count('Reposts', post.repostCount),
    count('Likes', post.likeCount),
  );
  li.append(text, meta);
  return li;
}

async function load() {
  const handle = String(dash.props.handle ?? '')
    .trim()
    .replace(/^@/u, '');
  if (!/^([a-z0-9-]+\.)+[a-z0-9-]+$|^did:plc:[a-z2-7]{24}$/iu.test(handle))
    return say('Add a Bluesky handle such as bsky.app in settings.');
  const filter = dash.props.replies ? 'posts_with_replies' : 'posts_no_replies';
  try {
    const res = await dash.fetch(
      `https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(handle)}&limit=20&filter=${filter}`,
      { cache: 300 },
    );
    if (res.status === 400) return say(`Bluesky has no account called ${handle}.`);
    if (res.status === 429) return say('Bluesky asked us to slow down. Trying again later.');
    if (!res.ok) return say(`Bluesky answered ${String(res.status)} — trying again later.`);
    /** @type {any} */
    const body = await res.json();
    const feed = Array.isArray(body?.feed) ? body.feed : [];
    const own = feed.find((f) => !f?.reason)?.post?.author;
    $('name').textContent = String(own?.displayName || own?.handle || handle);
    $('handle').textContent = `@${String(own?.handle ?? handle)}`;
    const avatar = String(own?.avatar ?? '');
    $('avatar').hidden = !avatar.startsWith('https://');
    if (avatar.startsWith('https://')) $('avatar').src = avatar;
    $('posts').replaceChildren(...feed.map(item));
    say(feed.length === 0 ? 'No posts yet.' : '');
  } catch (err) {
    say(`Could not reach Bluesky (${String(err?.code ?? 'error')}).`);
  }
}

dash.refresh(600, load);
dash.onProps(load);
