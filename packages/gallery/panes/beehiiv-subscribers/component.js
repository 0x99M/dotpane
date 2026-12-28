// Asks beehiiv for a publication and its stats every 15 minutes: active subscribers (free and
// premium), the change since yesterday from counts kept in dash.storage, and average rates.
const $ = (id) => document.getElementById(id);
const note = $('note');
const number = (n) => new Intl.NumberFormat().format(n);

/** beehiiv sends rates as percentages (45.2); take fractions (0.452) too. */
function rate(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '–';
  return `${(n > 0 && n <= 1 ? n * 100 : n).toFixed(1)}%`;
}

function dayKey(time) {
  const d = new Date(time);
  const pad = (n) => String(n).padStart(2, '0');
  return `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Keeps the latest count of each day (8 days) and returns the change since an earlier day. */
async function change(publication, active) {
  /** @type {any} */
  let saved = null;
  try {
    saved = await dash.storage.get('counts');
  } catch {
    // nothing kept yet
  }
  const days = saved?.publication === publication && saved.days ? saved.days : {};
  const today = dayKey(Date.now());
  days[today] = active;
  const keep = Object.keys(days).sort().slice(-8);
  const trimmed = Object.fromEntries(keep.map((k) => [k, days[k]]));
  try {
    await dash.storage.set('counts', { publication, days: trimmed });
  } catch (err) {
    dash.log('could not keep the daily count:', err?.code ?? err);
  }
  const earlier = keep.filter((k) => k < today);
  if (earlier.length === 0) return 'Active subscribers';
  const last = earlier[earlier.length - 1];
  const diff = active - Number(trimmed[last]);
  if (!Number.isFinite(diff)) return 'Active subscribers';
  const since = last === dayKey(Date.now() - 86_400_000) ? 'yesterday' : last;
  return `Active · ${diff >= 0 ? '+' : '−'}${number(Math.abs(diff))} since ${since}`;
}

async function load() {
  const publication = String(dash.props.publicationId ?? '').trim();
  if (!/^pub_[A-Za-z0-9-]{4,64}$/u.test(publication)) {
    note.textContent = 'Add your publication ID (pub_…) in the settings.';
    return;
  }
  try {
    const res = await dash.fetch(
      `https://api.beehiiv.com/v2/publications/${publication}?expand%5B%5D=stats`,
      { headers: { authorization: 'Bearer {{secrets.BEEHIIV_KEY}}' }, cache: 300 },
    );
    if (!res.ok) {
      note.textContent = `beehiiv answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API key' : res.status === 404 ? ' — check the publication ID' : ''}.`;
      return;
    }
    /** @type {any} */
    const body = await res.json();
    const pub = body?.data ?? {};
    const stats = pub.stats ?? {};
    const active = Number(stats.active_subscriptions);
    $('name').textContent = String(pub.name || 'beehiiv');
    $('active').textContent = Number.isFinite(active) ? number(active) : '–';
    const free = Number(stats.active_free_subscriptions);
    const premium = Number(stats.active_premium_subscriptions);
    $('free').textContent = Number.isFinite(free) ? number(free) : '–';
    $('premium').textContent = Number.isFinite(premium) ? number(premium) : '–';
    $('open').textContent = rate(stats.average_open_rate);
    $('click').textContent = rate(stats.average_click_rate);
    $('change').textContent = Number.isFinite(active)
      ? await change(publication, active)
      : 'Active subscribers';
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent = `Couldn't reach beehiiv (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(900, load);
dash.onProps(() => void load());
