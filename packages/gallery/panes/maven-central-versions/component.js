// Shows the latest version of a Maven Central artifact and its newest releases with dates, from
// deps.dev (Open Source Insights). Releases are rare; it asks every 6 hours, cached for an hour.
const list = document.getElementById('list');
const note = document.getElementById('note');
const COORD = /^[a-z0-9_.-]+:[a-z0-9_.-]+$/iu;
const PRE = /[.-](alpha|beta|rc|cr|m|milestone|snapshot|preview|ea|dev|pr)[.-]?\d*([.-]|$)/iu;
const day = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric' });

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'deps.dev took too long to answer';
    default:
      return err?.code
        ? `Could not reach deps.dev (${err.code})`
        : 'Could not read deps.dev’s answer';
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

/** The newest of the given versions: highest release number, then latest date, then name. */
function newest(versions) {
  const nums = (v) => (/^\d+(\.\d+)*/u.exec(v)?.[0] ?? '0').split('.').map(Number);
  let best = null;
  for (const x of versions) {
    if (!best) {
      best = x;
      continue;
    }
    const a = nums(x.v);
    const b = nums(best.v);
    let diff = 0;
    for (let i = 0; i < Math.max(a.length, b.length) && !diff; i++)
      diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff > 0 || (!diff && (x.t > best.t || (x.t === best.t && x.v > best.v)))) best = x;
  }
  return best;
}

function row(version, time) {
  const li = document.createElement('li');
  const v = document.createElement('span');
  v.className = 'v';
  v.textContent = version;
  v.title = version;
  const d = document.createElement('span');
  d.className = 'd';
  d.textContent = Number.isFinite(time) ? day.format(time) : '';
  li.append(v, d);
  return li;
}

function say(message) {
  document.getElementById('latest').textContent = '–';
  document.getElementById('when').textContent = 'latest version';
  document.getElementById('count').textContent = 'Recent releases';
  list.replaceChildren();
  note.textContent = message;
}

async function load() {
  const coord = String(dash.props.artifact ?? '').trim();
  document.getElementById('artifact').textContent = coord || 'Maven artifact';
  if (!COORD.test(coord)) return say('Set an artifact as group:artifact in the pane settings');
  try {
    const res = await dash.fetch(
      `https://api.deps.dev/v3/systems/maven/packages/${encodeURIComponent(coord)}`,
      { cache: 3600 },
    );
    if (res.status === 404) return say('Maven Central has no artifact by that name');
    if (!res.ok) return say(`deps.dev answered ${res.status}`);
    /** @type {{ versions?: { versionKey: { version: string }, publishedAt?: string, isDefault?: boolean }[] }} */
    const body = await res.json();
    const all = (body.versions ?? []).map((x) => ({
      v: String(x.versionKey?.version ?? ''),
      t: Date.parse(x.publishedAt ?? ''),
      latest: x.isDefault === true,
    }));
    const withPre = dash.props.prereleases === true;
    const shown = all
      .filter((x) => x.v && (withPre || !PRE.test(x.v)))
      .sort((a, b) => (Number.isFinite(b.t) ? b.t : 0) - (Number.isFinite(a.t) ? a.t : 0));
    const def = all.find((x) => x.latest);
    const latest = def && (withPre || !PRE.test(def.v)) ? def : newest(shown);
    if (!latest) return say('No versions listed yet');
    const big = document.getElementById('latest');
    big.textContent = latest.v;
    big.title = latest.v;
    const when = document.getElementById('when');
    when.replaceChildren(
      Number.isFinite(latest.t) ? `latest version · ${ago(latest.t)}` : 'latest version',
    );
    if (Number.isFinite(latest.t) && Date.now() - latest.t < 14 * 86_400_000) {
      const fresh = document.createElement('span');
      fresh.className = 'fresh';
      fresh.textContent = 'New';
      when.append(fresh);
    }
    document.getElementById('count').textContent =
      `Recent releases · ${all.length} version${all.length === 1 ? '' : 's'} in all`;
    list.replaceChildren(...shown.slice(0, 12).map((x) => row(x.v, x.t)));
    note.textContent = '';
  } catch (err) {
    say(failure(err));
  }
}

dash.refresh(21_600, load);
dash.onProps(load);
