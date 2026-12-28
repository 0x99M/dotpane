// Shows a YouTube channel's subscribers, views and video count, asked from the YouTube Data
// API every 30 minutes with the user's own API key (1 quota unit per call).
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const short = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('en');

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
  $('stats').hidden = text !== '';
}

function number(el, value) {
  const n = Number(value);
  el.textContent = Number.isFinite(n) ? short.format(n) : '—';
  el.title = Number.isFinite(n) ? full.format(n) : '';
}

// A channel ID is "UC" and 22 more characters; anything else is taken as a handle.
function lookup(channel) {
  return /^UC[\w-]{22}$/.test(channel)
    ? `id=${channel}`
    : `forHandle=${encodeURIComponent(channel.startsWith('@') ? channel : `@${channel}`)}`;
}

async function load() {
  const channel = String(dash.props.channel ?? '').trim();
  if (channel === '') return say('Add a channel handle or ID in settings.');
  try {
    const res = await dash.fetch(
      `https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&${lookup(channel)}&key={{secrets.YOUTUBE_API_KEY}}`,
      { cache: 1800 },
    );
    if (!res.ok) {
      const body = /** @type {any} */ (await res.json().catch(() => ({})));
      const reason = String(body?.error?.errors?.[0]?.reason ?? '');
      if (reason === 'quotaExceeded')
        return say('The API key has used its daily quota. Back tomorrow.');
      if (res.status === 400 || res.status === 403)
        return say(
          `YouTube answered ${res.status} — check the API key and that YouTube Data API v3 is enabled.`,
        );
      return say(`YouTube answered ${res.status} — trying again later.`);
    }
    const data = /** @type {any} */ (await res.json());
    const item = Array.isArray(data?.items) ? data.items[0] : undefined;
    if (!item) return say(`YouTube has no channel "${channel}".`);
    const snippet = item.snippet ?? {};
    const stats = item.statistics ?? {};
    $('title').textContent = String(snippet.title ?? channel);
    $('handle').textContent = String(snippet.customUrl ?? '');
    const avatar = String(snippet.thumbnails?.default?.url ?? '');
    $('avatar').hidden = !avatar.startsWith('https://');
    if (!$('avatar').hidden) $('avatar').src = avatar;
    if (stats.hiddenSubscriberCount) $('subs').textContent = 'Hidden';
    else number($('subs'), stats.subscriberCount);
    number($('views'), stats.viewCount);
    number($('videos'), stats.videoCount);
    say('');
  } catch (err) {
    if (err?.code === 'PROXY_SECRET_NOT_BOUND') return say('Add your YouTube API key in settings.');
    say(`Could not reach YouTube (${err?.code ?? 'error'}).`);
  }
}

dash.refresh(1800, load);
dash.onProps(load);
