// Shows what a Trakt user is watching now and their last ten plays, from their public profile.
// Every 10 minutes, two calls with your Trakt app's Client ID as a placeholder; no sign-in.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const HEADERS = {
  'content-type': 'application/json',
  'trakt-api-version': '2',
  'trakt-api-key': '{{secrets.TRAKT_CLIENT_ID}}',
};

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function problem(status) {
  if (status === 401) return 'This Trakt profile is private. Only public profiles can be shown.';
  if (status === 403) return 'Trakt answered 403 — check the Client ID.';
  if (status === 404) return 'Trakt has no user with that name.';
  if (status === 429) return 'Trakt asked us to slow down. Trying again later.';
  return `Trakt answered ${String(status)} — trying again later.`;
}

function ago(iso) {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min ago`;
  if (min < 1440) return `${String(Math.round(min / 60))} h ago`;
  const days = Math.round(min / 1440);
  return days < 60
    ? `${String(days)} d ago`
    : new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric' }).format(
        Date.parse(iso),
      );
}

const pad = (n) => String(n).padStart(2, '0');

/** Title and a second line for a movie or an episode. */
function describe(item) {
  if (item?.type === 'episode' && item.show) {
    const e = item.episode ?? {};
    return {
      title: String(item.show.title ?? 'A show'),
      sub: `S${pad(e.season ?? 0)}E${pad(e.number ?? 0)}${e.title ? ` · ${String(e.title)}` : ''}`,
    };
  }
  const m = item?.movie ?? {};
  return {
    title: String(m.title ?? 'A movie'),
    sub: m.year ? `Movie · ${String(m.year)}` : 'Movie',
  };
}

async function load() {
  const user = String(dash.props.username ?? '').trim();
  if (!/^[\w.-]{1,64}$/u.test(user)) return say('Add a Trakt username in settings.');
  $('user').textContent = user;
  const base = `https://api.trakt.tv/users/${encodeURIComponent(user)}`;
  try {
    const [now, history] = await Promise.all([
      dash.fetch(`${base}/watching`, { headers: HEADERS }),
      dash.fetch(`${base}/history?limit=10`, { headers: HEADERS }),
    ]);
    if (!history.ok) {
      $('list').replaceChildren();
      $('now').hidden = true;
      return say(problem(history.status));
    }
    /** @type {any} */
    const watching = now.ok && now.status === 200 ? await now.json().catch(() => null) : null;
    $('now').hidden = !watching;
    if (watching) {
      const d = describe(watching);
      $('now-title').textContent = d.title;
      $('now-sub').textContent = d.sub;
    }
    /** @type {any[]} */
    const plays = await history.json();
    const list = Array.isArray(plays) ? plays : [];
    say(list.length === 0 && !watching ? 'Nothing watched yet.' : '');
    $('list').replaceChildren(
      ...list.map((item) => {
        const d = describe(item);
        const li = document.createElement('li');
        const t = document.createElement('span');
        t.dataset.dashPrivate = '';
        t.className = 'title';
        t.textContent = d.title;
        const when = document.createElement('span');
        when.className = 'when';
        when.textContent = ago(item.watched_at);
        const s = document.createElement('span');
        s.dataset.dashPrivate = '';
        s.className = 'sub';
        s.textContent = d.sub;
        li.append(t, when, s);
        return li;
      }),
    );
  } catch (err) {
    say(`Could not reach Trakt (${String(err?.code ?? 'error')}).`);
  }
}

dash.refresh(600, load);
dash.onProps(load);
