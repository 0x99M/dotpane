// Shows the track a Last.fm user is playing now, or the last one they scrobbled, with its
// cover. It asks Last.fm every 2 minutes, with the user's own API key as a placeholder.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
// Last.fm's grey star, sent when a track has no cover.
const NO_COVER = '2a96cbd8b46e442fc41c2b86b821562f';

function ago(ms) {
  const min = Math.round((Date.now() - ms) / 60000);
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  if (min < 1440) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 1440)} d ago`;
}

function text(value) {
  if (typeof value === 'string') return value;
  return typeof value?.['#text'] === 'string' ? value['#text'] : '';
}

function coverOf(images) {
  const list = Array.isArray(images) ? images : [];
  const url = text(list.at(-1));
  return url.startsWith('https://') && !url.includes(NO_COVER) ? url : '';
}

function say(message) {
  $('msg').textContent = message;
  $('msg').hidden = message === '';
  $('track').hidden = message !== '';
  if (message !== '') {
    $('bars').hidden = true;
    $('status').textContent = 'Last.fm';
  }
}

function lastfmError(status, data, user) {
  const code = Number(data?.error);
  if (code === 10 || code === 26 || status === 403)
    return 'Last.fm refused the API key — check it in settings.';
  if (code === 6) return `Last.fm has no user called "${user}".`;
  if (code === 17) return `${user} keeps their listening private.`;
  if (code === 29) return 'Last.fm is busy (rate limit). Trying again soon.';
  return `Last.fm answered ${status} — trying again soon.`;
}

function dashError(err) {
  if (err?.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Last.fm API key in settings.';
  if (err?.code === 'RATE_LIMITED') return 'Too many calls right now. Trying again soon.';
  return `Could not reach Last.fm (${err?.code ?? 'error'}).`;
}

async function load() {
  const user = String(dash.props.user ?? '').trim();
  $('user').textContent = user;
  if (user === '') return say('Add a Last.fm username in settings.');
  try {
    const res = await dash.fetch(
      `https://ws.audioscrobbler.com/2.0/?method=user.getrecenttracks&user=${encodeURIComponent(user)}&limit=1&format=json&api_key={{secrets.LASTFM_API_KEY}}`,
    );
    const data = /** @type {any} */ (await res.json().catch(() => ({})));
    if (!res.ok || data?.error) return say(lastfmError(res.status, data, user));
    const track = [data?.recenttracks?.track ?? []].flat()[0];
    if (!track) return say(`${user} has not scrobbled anything yet.`);

    const playing = track['@attr']?.nowplaying === 'true';
    const when = Number(track.date?.uts) * 1000;
    $('bars').hidden = !playing;
    $('status').textContent = playing
      ? 'Now playing'
      : Number.isFinite(when) && when > 0
        ? `Last played ${ago(when)}`
        : 'Last played';
    $('name').textContent = text(track.name) || 'Unknown track';
    $('artist').textContent = text(track.artist);
    $('album').textContent = text(track.album);
    const url = coverOf(track.image);
    $('cover').hidden = url === '';
    $('noart').hidden = url !== '';
    if (url !== '') {
      $('cover').src = url;
      $('cover').alt = `Cover of ${text(track.album) || text(track.name)}`;
    }
    say('');
  } catch (err) {
    say(dashError(err));
  }
}

dash.refresh(120, load);
dash.onProps(load);
