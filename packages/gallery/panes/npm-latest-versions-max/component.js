// npm packages every hour (registry search: latest version, date, weekly downloads), and for the
// picked one its release history and deprecations (deps.dev), dist-tags and a year of downloads.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const pkgList = document.getElementById('packages');
const versionsList = document.getElementById('versions');
const note = document.getElementById('note');
const NAME = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/u;
const SVG = 'http://www.w3.org/2000/svg';
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const PRE = /-/u;

/** @type {{ name: string, version: string, date: number, weekly: number }[]} */
let packages = [];
let picked = '';
/** Detail per package name. @type {Map<string, any>} */
const details = new Map();

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min ago`;
  if (min < 1440) return `${String(Math.round(min / 60))} h ago`;
  const days = Math.round(min / 1440);
  return days < 60 ? `${String(days)} d ago` : `${String(Math.round(days / 30))} mo ago`;
}

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'npm took too long to answer';
    default:
      return err?.code
        ? `Could not reach npm (${String(err.code)})`
        : 'Could not read npm’s answer';
  }
}

async function getJson(url) {
  const res = await dash.fetch(url, { cache: 3600 });
  if (!res.ok) return null;
  /** @type {any} */
  const body = await res.json();
  return body;
}

async function summary(name) {
  const body = await getJson(
    `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(name)}&size=5`,
  );
  const hit = (body?.objects ?? []).find((o) => o?.package?.name === name);
  if (hit?.package?.version)
    return {
      name,
      version: String(hit.package.version),
      date: Date.parse(hit.package.date),
      weekly: Number(hit.downloads?.weekly),
    };
  const doc = await getJson(`https://registry.npmjs.org/${name.replace('/', '%2F')}/latest`);
  return doc?.version ? { name, version: String(doc.version), date: NaN, weekly: NaN } : null;
}

async function detail(name) {
  const [deps, tags, range] = await Promise.all([
    getJson(`https://api.deps.dev/v3/systems/npm/packages/${encodeURIComponent(name)}`).catch(
      () => null,
    ),
    getJson(`https://registry.npmjs.org/-/package/${name.replace('/', '%2F')}/dist-tags`).catch(
      () => null,
    ),
    getJson(`https://api.npmjs.org/downloads/range/last-year/${name}`).catch(() => null),
  ]);
  const versions = (Array.isArray(deps?.versions) ? deps.versions : [])
    .map((v) => ({
      version: String(v?.versionKey?.version ?? ''),
      date: Date.parse(v?.publishedAt),
      latest: v?.isDefault === true,
      deprecated: v?.isDeprecated === true,
      reason: String(v?.deprecatedReason ?? ''),
    }))
    .filter((v) => v.version && Number.isFinite(v.date))
    .sort((a, b) => b.date - a.date);
  const days = (Array.isArray(range?.downloads) ? range.downloads : [])
    .map((d) => ({ t: Date.parse(d.day), n: Number(d.downloads) || 0 }))
    .filter((d) => Number.isFinite(d.t))
    .sort((a, b) => a.t - b.t);
  /** @type {number[]} */
  const weeks = [];
  for (let i = days.length % 7; i + 7 <= days.length; i += 7)
    weeks.push(days.slice(i, i + 7).reduce((s, d) => s + d.n, 0));
  const tagList =
    tags && typeof tags === 'object'
      ? Object.entries(tags)
          .filter(([, v]) => typeof v === 'string')
          .map(([tag, v]) => [tag, String(v)])
      : [];
  return { versions, weeks, tags: tagList };
}

function renderPackages() {
  pkgList.replaceChildren(
    ...packages.map((p) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(p.name === picked));
      const name = document.createElement('span');
      name.className = 'p-name';
      name.textContent = p.name;
      const version = document.createElement('span');
      version.className = 'mono';
      version.textContent = p.version;
      const meta = document.createElement('span');
      meta.className = 'p-meta';
      meta.textContent = [
        ago(p.date),
        Number.isFinite(p.weekly) ? `${compact.format(p.weekly)} a week` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      b.append(name, version, meta);
      b.addEventListener('click', () => pick(p.name));
      li.append(b);
      return li;
    }),
  );
}

function releaseBars(versions) {
  const svg = document.getElementById('releases');
  const now = new Date();
  const months = Array.from({ length: 24 }, (_, i) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 23 + i, 1));
    return { start: d.getTime(), stable: 0, pre: 0 };
  });
  const newestFirst = [...months].reverse();
  for (const v of versions) {
    const m = newestFirst.find((x) => v.date >= x.start);
    if (!m) continue;
    if (PRE.test(v.version)) m.pre += 1;
    else m.stable += 1;
  }
  const high = Math.max(...months.map((m) => m.stable + m.pre), 1);
  const w = 240 / 24;
  const rects = [];
  months.forEach((m, i) => {
    let y = 60;
    for (const [kind, n] of [
      ['stable', m.stable],
      ['pre', m.pre],
    ]) {
      if (!n) continue;
      const h = (Number(n) / high) * 56;
      y -= h;
      const r = document.createElementNS(SVG, 'rect');
      r.setAttribute('x', (i * w + 1).toFixed(1));
      r.setAttribute('y', y.toFixed(1));
      r.setAttribute('width', (w - 2).toFixed(1));
      r.setAttribute('height', h.toFixed(1));
      r.setAttribute('class', String(kind));
      rects.push(r);
    }
  });
  svg.replaceChildren(...rects);
  const stable = months.reduce((s, m) => s + m.stable, 0);
  const pre = months.reduce((s, m) => s + m.pre, 0);
  svg.setAttribute(
    'aria-label',
    `${String(stable)} stable releases and ${String(pre)} prereleases in the last 24 months, at most ${String(high)} in one month`,
  );
}

function downloadLine(weeks) {
  const line = document.getElementById('dl-line');
  const area = document.getElementById('dl-area');
  const svg = document.getElementById('downloads');
  if (weeks.length < 2) {
    line.setAttribute('points', '');
    area.setAttribute('d', '');
    svg.setAttribute('aria-label', 'No download counts');
    document.getElementById('dl-caption').textContent = 'Weekly downloads, 1 year';
    return;
  }
  const high = Math.max(...weeks, 1);
  const pts = weeks.map(
    (n, i) => `${((i / (weeks.length - 1)) * 240).toFixed(1)},${(58 - (n / high) * 54).toFixed(1)}`,
  );
  line.setAttribute('points', pts.join(' '));
  area.setAttribute('d', `M0,60 L${pts.join(' L')} L240,60 Z`);
  const last = weeks[weeks.length - 1];
  const first = weeks[0];
  document.getElementById('dl-caption').textContent =
    `Weekly downloads, 1 year · ${compact.format(last)} last week`;
  svg.setAttribute(
    'aria-label',
    `Weekly downloads over a year: from ${compact.format(first)} to ${compact.format(last)}, peak ${compact.format(high)}`,
  );
}

function renderDetail() {
  const p = packages.find((x) => x.name === picked);
  const d = details.get(picked);
  const h2 = document.getElementById('name');
  const facts = document.getElementById('facts');
  const dep = document.getElementById('deprecated');
  const tags = document.getElementById('tags');
  if (!p) {
    h2.textContent = 'Pick a package';
    facts.textContent = '';
    dep.hidden = true;
    tags.replaceChildren();
    versionsList.replaceChildren();
    return;
  }
  const a = document.createElement('a');
  a.href = `https://www.npmjs.com/package/${p.name}`;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = `${p.name} ${p.version}`;
  a.style.color = 'inherit';
  h2.replaceChildren(a);
  if (!d) {
    facts.textContent = 'Loading history…';
    return;
  }
  facts.textContent = [
    Number.isFinite(p.date) ? `published ${ago(p.date)}` : '',
    d.versions.length ? `${String(d.versions.length)} versions` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const latest = d.versions.find((v) => v.latest);
  dep.hidden = !latest?.deprecated;
  dep.textContent = latest?.deprecated
    ? `Deprecated: ${latest.reason || 'the author marked this package deprecated'}`
    : '';
  const order = ['latest', 'next', 'beta', 'rc', 'canary', 'experimental'];
  const sortedTags = [...d.tags].sort(
    (x, y) =>
      (order.includes(x[0]) ? order.indexOf(x[0]) : 99) -
      (order.includes(y[0]) ? order.indexOf(y[0]) : 99),
  );
  tags.replaceChildren(
    ...sortedTags.slice(0, 6).map(([tag, version]) => {
      const span = document.createElement('span');
      span.className = `tag${tag === 'latest' ? ' latest' : ''}`;
      const b = document.createElement('b');
      b.textContent = tag;
      span.append(b, version);
      span.title = `${tag}: ${version}`;
      return span;
    }),
  );
  releaseBars(d.versions);
  downloadLine(d.weeks);
  const showPre = dash.props.prereleases === true;
  versionsList.replaceChildren(
    ...d.versions
      .filter((v) => showPre || !PRE.test(v.version))
      .slice(0, 15)
      .map((v) => {
        const li = document.createElement('li');
        const ver = document.createElement('span');
        ver.className = 'mono';
        ver.textContent = v.version;
        const mid = document.createElement('span');
        if (v.deprecated) {
          const chip = document.createElement('span');
          chip.className = 'chip';
          chip.textContent = 'Deprecated';
          const why = document.createElement('span');
          why.className = 'why';
          why.textContent = v.reason ? ` ${v.reason}` : '';
          why.title = v.reason;
          mid.append(chip, why);
          mid.className = 'why';
        }
        const when = document.createElement('span');
        when.className = 'when';
        when.textContent = new Intl.DateTimeFormat('en-GB', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        }).format(new Date(v.date));
        li.append(ver, mid, when);
        return li;
      }),
  );
}

async function pick(name) {
  picked = name;
  renderPackages();
  renderDetail();
  try {
    const d = await detail(name);
    details.set(name, d);
    if (picked === name) renderDetail();
  } catch (err) {
    note.textContent = failure(err);
  }
}

async function load() {
  const names = [
    ...new Set(
      (Array.isArray(dash.props.packages) ? dash.props.packages : [])
        .map((p) => String(p).trim().toLowerCase())
        .filter((p) => NAME.test(p)),
    ),
  ].slice(0, 10);
  if (names.length === 0) {
    note.textContent = 'Add npm packages in the pane settings';
    return;
  }
  try {
    const found = await Promise.all(names.map((n) => summary(n).catch(() => null)));
    packages = found.filter((p) => p !== null);
    const missing = names.filter((n) => !packages.some((p) => p.name === n));
    note.textContent = missing.length ? `Not found on npm: ${missing.join(', ')}` : '';
    if (!packages.some((p) => p.name === picked)) picked = packages[0]?.name ?? '';
    renderPackages();
    if (picked) await pick(picked);
    else renderDetail();
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(3600, load);
dash.onProps(load);
