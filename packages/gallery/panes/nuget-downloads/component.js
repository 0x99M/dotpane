// Shows a .NET package's total downloads on nuget.org, its latest version and its most downloaded
// versions, from NuGet's search API. Counts update a few times a day; it asks every 6 hours.
const ID = /^[a-z0-9_][a-z0-9_.-]{0,99}$/iu;
const HOSTS = ['azuresearch-usnc.nuget.org', 'azuresearch-ussc.nuget.org'];
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('en');

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'NuGet took too long to answer';
    default:
      return err?.code ? `Could not reach NuGet (${err.code})` : 'Could not read NuGet’s answer';
  }
}

/** Asks the first search region, and the second if the first fails or errors. */
async function search(query) {
  let last;
  for (const host of HOSTS) {
    try {
      const res = await dash.fetch(`https://${host}/query?${query}`, { cache: 3600 });
      if (res.ok || res.status < 500) return res;
      last = res;
    } catch (err) {
      if (err?.code === 'RATE_LIMITED' || err?.code === 'QUOTA_EXCEEDED') throw err;
      last = err;
    }
  }
  if (last instanceof Error || !last?.status) throw last;
  return last;
}

function number(id, value) {
  const el = document.getElementById(id);
  const n = Number(value);
  el.textContent = Number.isFinite(n) ? compact.format(n) : '–';
  el.title = Number.isFinite(n) ? full.format(n) : '';
}

function say(message) {
  number('total', NaN);
  number('version-downloads', NaN);
  document.getElementById('version').textContent = '–';
  document.getElementById('label').textContent = message;
  document.getElementById('top').replaceChildren();
  document.getElementById('icon').hidden = true;
  document.getElementById('verified').hidden = true;
}

document.getElementById('icon').addEventListener('error', (e) => {
  /** @type {HTMLImageElement} */ (e.currentTarget).hidden = true;
});

async function load() {
  const id = String(dash.props.package ?? '').trim();
  document.getElementById('name').textContent = id || 'NuGet';
  if (!ID.test(id)) return say('Set a NuGet package ID in the pane settings');
  try {
    const res = await search(
      `q=packageid:${encodeURIComponent(id)}&prerelease=false&semVerLevel=2.0.0&take=1`,
    );
    if (!res.ok) return say(`NuGet answered ${res.status}`);
    /** @type {{ data?: { id: string, version: string, totalDownloads: number, verified?: boolean, iconUrl?: string, versions?: { version: string, downloads: number }[] }[] }} */
    const body = await res.json();
    const pkg = body.data?.[0];
    if (!pkg) return say('nuget.org has no package with that ID');
    document.getElementById('name').textContent = pkg.id;
    document.getElementById('verified').hidden = pkg.verified !== true;
    const icon = /** @type {HTMLImageElement} */ (document.getElementById('icon'));
    if (/^https:\/\//u.test(pkg.iconUrl ?? '')) {
      icon.src = pkg.iconUrl;
      icon.hidden = false;
    } else icon.hidden = true;
    number('total', pkg.totalDownloads);
    document.getElementById('label').textContent = 'downloads of every version';
    const versions = pkg.versions ?? [];
    document.getElementById('version').textContent = pkg.version || '–';
    number(
      'version-downloads',
      versions.find((v) => v.version.toLowerCase() === String(pkg.version).toLowerCase())
        ?.downloads,
    );
    const top = [...versions].sort((a, b) => b.downloads - a.downloads).slice(0, 3);
    const high = Math.max(top[0]?.downloads ?? 0, 1);
    document.getElementById('top').replaceChildren(
      ...top.map((v) => {
        const li = document.createElement('li');
        const name = document.createElement('span');
        name.className = 'v';
        name.textContent = v.version;
        const track = document.createElement('span');
        track.className = 'track';
        const fill = document.createElement('span');
        fill.className = 'fill';
        fill.style.width = `${Math.max((v.downloads / high) * 100, 1).toFixed(1)}%`;
        track.append(fill);
        const n = document.createElement('span');
        n.className = 'n';
        n.textContent = compact.format(Number(v.downloads) || 0);
        n.title = full.format(Number(v.downloads) || 0);
        li.append(name, track, n);
        return li;
      }),
    );
  } catch (err) {
    say(failure(err));
  }
}

dash.refresh(21_600, load);
dash.onProps(load);
