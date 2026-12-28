// Up to five Ruby gems compared from the RubyGems.org API every hour, and for the chosen gem its
// versions: downloads per release on a chart, releases per year and the latest releases.
const NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/u;
const SVG = 'http://www.w3.org/2000/svg';
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('en');
const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const note = document.getElementById('note');
const gemsList = document.getElementById('gems');
const chart = document.getElementById('chart');

/** @type {{ name: string, total: number, version: string, latest: number, released: number, error: string }[]} */
let gems = [];
let picked = '';
let seq = 0;

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'RubyGems.org took too long to answer';
    case 'PROXY_RESPONSE_TOO_LARGE':
      return 'This gem has too many versions to read';
    default:
      return err?.code
        ? `Could not reach RubyGems.org (${String(err.code)})`
        : 'Could not read RubyGems.org’s answer';
  }
}

function problem(status) {
  if (status === 404) return 'no gem by that name';
  if (status === 429) return 'RubyGems.org is busy';
  return `RubyGems.org answered ${String(status)}`;
}

function ago(time) {
  const days = Math.floor((Date.now() - time) / 86_400_000);
  if (!Number.isFinite(days)) return '';
  if (days < 1) return 'today';
  if (days < 60) return `${String(days)} d ago`;
  if (days < 730) return `${String(Math.round(days / 30.4))} mo ago`;
  return `${String(Math.round(days / 365))} y ago`;
}

const num = (n) => (Number.isFinite(n) ? compact.format(n) : '–');

function cell(text, cls) {
  const span = document.createElement('span');
  span.className = cls;
  span.textContent = text;
  return span;
}

function renderGems() {
  const top = Math.max(1, ...gems.map((g) => (Number.isFinite(g.total) ? g.total : 0)));
  gemsList.replaceChildren(
    ...gems.map((g) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'gem';
      b.setAttribute('aria-pressed', String(g.name === picked));
      b.addEventListener('click', () => {
        if (g.error || g.name === picked) return;
        picked = g.name;
        renderGems();
        void versions(g.name);
      });
      const bar = document.createElement('span');
      bar.className = 'bar';
      const fill = document.createElement('span');
      fill.style.width = `${String(g.error ? 0 : Math.max(2, (g.total / top) * 100))}%`;
      bar.append(fill);
      b.append(
        cell(g.name, 'name'),
        cell(g.error ? '' : `v${g.version}`, 'ver'),
        cell(g.error ? g.error : num(g.total), g.error ? 'err' : 'total'),
        bar,
        cell(g.error ? '' : `${num(g.latest)} on this version · ${ago(g.released)}`.trim(), 'meta'),
      );
      b.title = g.error ? g.error : `${full.format(g.total)} downloads`;
      li.append(b);
      return li;
    }),
  );
}

function clearDetail(text) {
  chart.replaceChildren();
  chart.setAttribute('aria-label', text);
  document.getElementById('range').textContent = text;
  document.getElementById('years').replaceChildren();
  document.getElementById('recent').replaceChildren();
}

function drawBars(releases, current) {
  // The version RubyGems.org calls latest is drawn in lime; older branches may come out later.
  const shown = releases.slice(-20);
  const top = Math.max(1, ...shown.map((r) => r.downloads));
  const w = 300 / shown.length;
  const found = shown.findIndex((r) => r.version === current);
  const mark = found === -1 ? shown.length - 1 : found;
  chart.replaceChildren(
    ...shown.map((r, i) => {
      const h = Math.max(1, (r.downloads / top) * 96);
      const rect = /** @type {SVGElement} */ (document.createElementNS(SVG, 'rect'));
      rect.setAttribute('x', (i * w + w * 0.12).toFixed(2));
      rect.setAttribute('y', (100 - h).toFixed(2));
      rect.setAttribute('width', (w * 0.76).toFixed(2));
      rect.setAttribute('height', h.toFixed(2));
      rect.setAttribute('class', i === mark ? 'newest' : 'col');
      const title = /** @type {SVGElement} */ (document.createElementNS(SVG, 'title'));
      title.textContent = `${r.version}: ${full.format(r.downloads)} downloads`;
      rect.append(title);
      return rect;
    }),
  );
  const first = shown[0];
  const last = shown[shown.length - 1];
  const most = shown.reduce((a, b) => (b.downloads > a.downloads ? b : a));
  chart.setAttribute(
    'aria-label',
    `Downloads of the last ${String(shown.length)} releases, ${first.version} to ${last.version}; most downloaded ${most.version} with ${full.format(most.downloads)}`,
  );
  document.getElementById('range').textContent =
    `${first.version} → ${last.version} · most used: ${most.version} (${num(most.downloads)})`;
}

function drawYears(releases) {
  const now = new Date().getUTCFullYear();
  const years = Array.from({ length: 6 }, (_, i) => now - i);
  const counts = years.map((y) => releases.filter((r) => new Date(r.at).getUTCFullYear() === y));
  const top = Math.max(1, ...counts.map((c) => c.length));
  document.getElementById('years').replaceChildren(
    ...years.map((y, i) => {
      const li = document.createElement('li');
      const bar = document.createElement('span');
      bar.className = 'bar';
      const fill = document.createElement('span');
      fill.style.width = `${String((counts[i].length / top) * 100)}%`;
      bar.append(fill);
      li.append(cell(String(y), 'year'), bar, cell(String(counts[i].length), 'count'));
      li.title = `${String(counts[i].length)} releases in ${String(y)}`;
      return li;
    }),
  );
}

function drawRecent(releases) {
  document.getElementById('recent').replaceChildren(
    ...releases
      .slice(-8)
      .reverse()
      .map((r) => {
        const li = document.createElement('li');
        li.append(
          cell(r.version, 'v'),
          cell(r.pre ? 'pre' : '', 'pre'),
          cell(date.format(new Date(r.at)), 'd'),
          cell(num(r.downloads), 'n'),
        );
        return li;
      }),
  );
}

async function versions(name) {
  const mine = ++seq;
  const gem = gems.find((g) => g.name === name);
  document.getElementById('pick').textContent = name;
  document.getElementById('pick-sub').textContent = gem ? `v${gem.version}` : '';
  clearDetail('Loading versions…');
  try {
    const res = await dash.fetch(
      `https://rubygems.org/api/v1/versions/${encodeURIComponent(name)}.json`,
      { cache: 3600 },
    );
    if (mine !== seq) return;
    if (!res.ok) return clearDetail(`Versions: ${problem(res.status)}`);
    /** @type {any} */
    const body = await res.json();
    if (mine !== seq) return;
    const withPre = dash.props.prereleases === true;
    /** @type {Map<string, { version: string, at: number, downloads: number, pre: boolean }>} */
    const byNumber = new Map();
    for (const v of Array.isArray(body) ? body : []) {
      const version = String(v?.number ?? '');
      const at = Date.parse(v?.created_at);
      const downloads = Number(v?.downloads_count) || 0;
      if (!version || !Number.isFinite(at)) continue;
      if (v?.prerelease === true && !withPre) continue;
      // Gems built for several platforms list one entry per platform: add them up.
      const seen = byNumber.get(version);
      if (seen) {
        seen.downloads += downloads;
        seen.at = Math.min(seen.at, at);
      } else byNumber.set(version, { version, at, downloads, pre: v?.prerelease === true });
    }
    const releases = [...byNumber.values()].sort((a, b) => a.at - b.at);
    if (releases.length === 0) return clearDetail('No releases to show.');
    document.getElementById('pick-sub').textContent =
      `${String(releases.length)} releases · first ${date.format(new Date(releases[0].at))}`;
    drawBars(releases, gem?.version ?? '');
    drawYears(releases);
    drawRecent(releases);
  } catch (err) {
    if (mine === seq) clearDetail(failure(err));
  }
}

async function load() {
  const names = [
    ...new Set(
      (Array.isArray(dash.props.gems) ? dash.props.gems : [])
        .map((g) => String(g).trim())
        .filter((g) => NAME.test(g)),
    ),
  ].slice(0, 5);
  if (names.length === 0) {
    gems = [];
    renderGems();
    clearDetail('');
    note.textContent = 'Add gem names in the pane settings';
    return;
  }
  try {
    gems = await Promise.all(
      names.map(async (name) => {
        const res = await dash.fetch(
          `https://rubygems.org/api/v1/gems/${encodeURIComponent(name)}.json`,
          { cache: 3600 },
        );
        if (!res.ok)
          return {
            name,
            total: NaN,
            version: '',
            latest: NaN,
            released: NaN,
            error: problem(res.status),
          };
        /** @type {any} */
        const body = await res.json();
        return {
          name,
          total: Number(body?.downloads),
          version: String(body?.version ?? ''),
          latest: Number(body?.version_downloads),
          released: Date.parse(body?.version_created_at),
          error: '',
        };
      }),
    );
    gems.sort((a, b) => (Number(b.total) || 0) - (Number(a.total) || 0));
    const ok = gems.filter((g) => !g.error);
    if (!ok.some((g) => g.name === picked)) picked = ok[0]?.name ?? '';
    note.textContent = `Updated ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date())}`;
    renderGems();
    if (picked) await versions(picked);
    else clearDetail('None of these gems was found.');
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(3600, load);
dash.onProps(load);
