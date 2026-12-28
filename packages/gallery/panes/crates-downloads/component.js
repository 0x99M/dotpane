// Shows a Rust crate's downloads from crates.io (last 90 days and all time) with its latest
// version. crates.io counts once a day and asks for light use; it asks every 6 hours, cached 1 hour.
const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/iu;
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('en');
const day = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric' });

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'crates.io took too long to answer';
    default:
      return err?.code
        ? `Could not reach crates.io (${err.code})`
        : 'Could not read crates.io’s answer';
  }
}

function ago(time) {
  const days = Math.floor((Date.now() - time) / 86_400_000);
  if (days < 1) return 'today';
  if (days < 2) return 'yesterday';
  if (days < 60) return `${days} days ago`;
  if (days < 730) return `${Math.round(days / 30.4)} months ago`;
  return `${Math.round(days / 365.25)} years ago`;
}

function number(id, value) {
  const el = document.getElementById(id);
  const n = Number(value);
  el.textContent = Number.isFinite(n) ? compact.format(n) : '–';
  el.title = Number.isFinite(n) ? full.format(n) : '';
}

function say(message) {
  number('recent', NaN);
  number('total', NaN);
  document.getElementById('version').textContent = '–';
  document.getElementById('recent-label').textContent = message;
  document.getElementById('foot').textContent = '';
}

async function load() {
  const name = String(dash.props.crate ?? '').trim();
  document.getElementById('name').textContent = name || 'crates.io';
  if (!NAME.test(name)) return say('Set a crate name in the pane settings');
  try {
    const res = await dash.fetch(
      `https://crates.io/api/v1/crates/${encodeURIComponent(name)}?include=default_version,downloads`,
      { cache: 3600 },
    );
    if (res.status === 404) return say('crates.io has no crate by that name');
    if (res.status === 429) return say('crates.io is busy — trying again later');
    if (!res.ok) return say(`crates.io answered ${res.status}`);
    /** @type {{ crate: { name: string, downloads: number, recent_downloads: number | null, default_version?: string, max_stable_version?: string | null, description?: string | null }, versions?: { num: string, created_at: string, license?: string | null, yanked?: boolean }[] }} */
    const body = await res.json();
    const crate = body.crate ?? /** @type {any} */ ({});
    number('recent', crate.recent_downloads);
    number('total', crate.downloads);
    document.getElementById('recent-label').textContent = 'downloads in the last 90 days';
    const versionNum = crate.default_version ?? crate.max_stable_version ?? '';
    const version = (body.versions ?? []).find((v) => v.num === versionNum) ?? body.versions?.[0];
    const versionEl = document.getElementById('version');
    versionEl.textContent = versionNum || '–';
    const published = Date.parse(version?.created_at ?? '');
    versionEl.title = Number.isFinite(published) ? `Published ${day.format(published)}` : '';
    const foot = [];
    if (Number.isFinite(published)) foot.push(`Released ${ago(published)}`);
    if (version?.license) foot.push(version.license);
    if (version?.yanked) foot.push('yanked');
    const footEl = document.getElementById('foot');
    footEl.textContent = foot.join(' · ');
    footEl.title = String(crate.description ?? '').trim();
  } catch (err) {
    say(failure(err));
  }
}

dash.refresh(21_600, load);
dash.onProps(load);
