// Shows the latest version of a Go module and its newest tagged releases with their dates, from
// the public Go module proxy. Releases are rare, so it asks every hour, cached for an hour.
const list = document.getElementById('list');
const note = document.getElementById('note');
const PATH = /^[a-z0-9][a-z0-9._~/-]*$/iu;
const SEMVER = /^v(\d+)\.(\d+)\.(\d+)(?:-([0-9a-z.-]+))?(?:\+[0-9a-z.-]+)?$/iu;
const PSEUDO = /\d{14}-[0-9a-f]{12}$/u;
const BASE = 'https://proxy.golang.org/';
const day = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric' });

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'The Go proxy took too long to answer';
    default:
      return err?.code
        ? `Could not reach the Go proxy (${err.code})`
        : 'Could not read the Go proxy’s answer';
  }
}

/** The proxy's case encoding: each capital letter becomes "!" and the lower-case letter. */
function escape(text) {
  return text.replace(/[A-Z]/gu, (c) => `!${c.toLowerCase()}`);
}

function parse(v) {
  const m = SEMVER.exec(v);
  return m ? { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ?? '' } : null;
}

/** Semantic version order, oldest first. */
function compare(a, b) {
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) if (pa.nums[i] !== pb.nums[i]) return pa.nums[i] - pb.nums[i];
  if (pa.pre === pb.pre) return 0;
  if (!pa.pre) return 1;
  if (!pb.pre) return -1;
  const xa = pa.pre.split('.');
  const xb = pb.pre.split('.');
  for (let i = 0; i < Math.max(xa.length, xb.length); i++) {
    if (xa[i] === undefined) return -1;
    if (xb[i] === undefined) return 1;
    const na = /^\d+$/u.test(xa[i]);
    const nb = /^\d+$/u.test(xb[i]);
    if (na && nb && Number(xa[i]) !== Number(xb[i])) return Number(xa[i]) - Number(xb[i]);
    if (na !== nb) return na ? -1 : 1;
    if (xa[i] !== xb[i]) return xa[i] < xb[i] ? -1 : 1;
  }
  return 0;
}

function ago(time) {
  const days = Math.floor((Date.now() - time) / 86_400_000);
  if (days < 1) return 'today';
  if (days < 2) return 'yesterday';
  if (days < 60) return `${days} days ago`;
  if (days < 730) return `${Math.round(days / 30.4)} months ago`;
  return `${Math.round(days / 365.25)} years ago`;
}

async function info(base, version) {
  try {
    const res = await dash.fetch(`${base}/@v/${escape(version)}.info`, { cache: 3600 });
    if (!res.ok) return NaN;
    /** @type {{ Version: string, Time: string }} */
    const body = await res.json();
    return Date.parse(body.Time);
  } catch {
    return NaN;
  }
}

function row(version, time) {
  const li = document.createElement('li');
  const v = document.createElement('span');
  v.className = 'v';
  v.textContent = version;
  const d = document.createElement('span');
  d.className = 'd';
  d.textContent = Number.isFinite(time) ? day.format(time) : '';
  if (Number.isFinite(time)) d.title = ago(time);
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
  const module = String(dash.props.module ?? '').trim();
  document.getElementById('module').textContent = module || 'Go module';
  if (!PATH.test(module) || module.includes('..') || module.includes('//') || module.endsWith('/'))
    return say('Set a Go module path in the pane settings');
  const base = BASE + escape(module);
  try {
    const [latestRes, listRes] = await Promise.all([
      dash.fetch(`${base}/@latest`, { cache: 3600 }),
      dash.fetch(`${base}/@v/list`, { cache: 3600 }),
    ]);
    if (latestRes.status === 404 || latestRes.status === 410)
      return say('The Go proxy has no module at that path');
    if (!latestRes.ok) return say(`The Go proxy answered ${latestRes.status}`);
    /** @type {{ Version: string, Time: string }} */
    const latest = await latestRes.json();
    const text = listRes.ok ? await listRes.text() : '';
    const withPre = dash.props.prereleases === true;
    const tagged = [...new Set(text.split('\n').map((l) => l.trim()))]
      .filter((v) => parse(v) && !PSEUDO.test(v))
      .filter((v) => withPre || !parse(v).pre)
      .sort((a, b) => compare(b, a));

    const version = String(latest.Version ?? '');
    const time = Date.parse(latest.Time);
    const big = document.getElementById('latest');
    big.textContent = version || '–';
    big.title = version;
    const when = document.getElementById('when');
    when.replaceChildren(
      Number.isFinite(time) ? `latest version · ${ago(time)}` : 'latest version',
    );
    if (Number.isFinite(time) && Date.now() - time < 14 * 86_400_000) {
      const fresh = document.createElement('span');
      fresh.className = 'fresh';
      fresh.textContent = 'New';
      when.append(fresh);
    }
    document.getElementById('count').textContent =
      `Recent releases · ${tagged.length} tagged version${tagged.length === 1 ? '' : 's'}`;

    const others = tagged.filter((v) => v !== version).slice(0, 3);
    const times = await Promise.all(others.map((v) => info(base, v)));
    const rows = [];
    if (version) rows.push(row(version, time));
    for (const [i, v] of others.entries()) rows.push(row(v, times[i]));
    for (const v of tagged.filter((x) => x !== version).slice(3, 12)) rows.push(row(v, NaN));
    list.replaceChildren(...rows);
    note.textContent =
      PSEUDO.test(version) && tagged.length === 0
        ? 'No tagged release yet — this is the newest commit'
        : '';
  } catch (err) {
    say(failure(err));
  }
}

dash.refresh(3600, load);
dash.onProps(load);
