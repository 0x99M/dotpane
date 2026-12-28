// What you are playing now and your latest 15 listens on ListenBrainz, every 10 minutes, with your
// user token as a placeholder. Cover art comes straight from the Cover Art Archive.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const API = 'https://api.listenbrainz.org/1';
const HEADERS = { authorization: 'Token {{secrets.LISTENBRAINZ_TOKEN}}' };
const fmt = new Intl.NumberFormat('en');
let owner = '';

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function problem(status) {
  if (status === 401) return 'ListenBrainz answered 401 — check the token.';
  if (status === 404) return 'ListenBrainz has no user with that name.';
  if (status === 429) return 'ListenBrainz asked us to slow down. Trying again later.';
  return `ListenBrainz answered ${String(status)} — trying again later.`;
}

function ago(unix) {
  const min = Math.round((Date.now() / 1000 - unix) / 60);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min`;
  if (min < 1440) return `${String(Math.round(min / 60))} h`;
  return `${String(Math.round(min / 1440))} d`;
}

/** A Cover Art Archive thumbnail for a listen, when ListenBrainz knows the release. */
function cover(meta) {
  const m = meta?.mbid_mapping;
  const mbid = String(m?.caa_release_mbid ?? '');
  const id = String(m?.caa_id ?? '');
  return /^[0-9a-f-]{36}$/u.test(mbid) && /^\d+$/u.test(id)
    ? `https://coverartarchive.org/release/${mbid}/${id}-250.jpg`
    : '';
}

async function user() {
  const wanted = String(dash.props.username ?? '').trim();
  if (wanted) return wanted;
  if (owner) return owner;
  const res = await dash.fetch(`${API}/validate-token`, { headers: HEADERS });
  /** @type {any} */
  const body = res.ok ? await res.json() : null;
  if (!body?.valid || !body.user_name) throw Object.assign(new Error('token'), { status: 401 });
  owner = String(body.user_name);
  return owner;
}

async function load() {
  try {
    const name = await user();
    if (!/^[\w.@+-]{1,64}$/u.test(name)) return say('That ListenBrainz user name looks wrong.');
    $('user').textContent = name;
    const base = `${API}/user/${encodeURIComponent(name)}`;
    const [listens, now] = await Promise.all([
      dash.fetch(`${base}/listens?count=15`, { headers: HEADERS }),
      dash.fetch(`${base}/playing-now`, { headers: HEADERS }),
    ]);
    if (!listens.ok) return say(problem(listens.status));
    /** @type {any} */
    const body = await listens.json();
    /** @type {any} */
    const playing = now.ok ? await now.json().catch(() => null) : null;
    const current = playing?.payload?.listens?.[0]?.track_metadata;
    $('now').hidden = !current;
    if (current) {
      $('now-track').textContent = String(current.track_name ?? 'Unknown track');
      $('now-artist').textContent = String(current.artist_name ?? '');
    }
    const list = Array.isArray(body?.payload?.listens) ? body.payload.listens : [];
    $('count').textContent = Number.isFinite(Number(body?.payload?.count))
      ? `Latest ${fmt.format(list.length)}`
      : '';
    say(list.length === 0 ? 'No listens yet.' : '');
    $('list').replaceChildren(
      ...list.map((l) => {
        const m = l?.track_metadata ?? {};
        const li = document.createElement('li');
        const img = document.createElement('img');
        img.alt = '';
        const src = cover(m);
        if (src) img.src = src;
        const text = document.createElement('div');
        const t = document.createElement('p');
        t.className = 'title';
        t.textContent = String(m.track_name ?? 'Unknown track');
        const a = document.createElement('p');
        a.className = 'sub';
        a.textContent = [m.artist_name, m.release_name].filter(Boolean).join(' · ');
        text.append(t, a);
        const when = document.createElement('span');
        when.className = 'when';
        when.textContent = ago(Number(l?.listened_at));
        li.append(img, text, when);
        return li;
      }),
    );
  } catch (err) {
    say(
      err?.status
        ? problem(err.status)
        : `Could not reach ListenBrainz (${String(err?.code ?? 'error')}).`,
    );
  }
}

dash.refresh(600, load);
dash.onProps(load);
