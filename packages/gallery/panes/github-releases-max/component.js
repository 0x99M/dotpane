// Shows the 5 newest releases of up to five GitHub repositories every 30 minutes: a timeline of
// the last 90 days, and for a picked release its notes (as plain text) and download counts.
const lanes = document.getElementById('lanes');
const list = document.getElementById('list');
const note = document.getElementById('note');
const REPO = /^[\w.-]+\/[\w.-]+$/u;
const DAY = 86_400_000;
const SPAN = 90 * DAY;
const number = new Intl.NumberFormat('en');
const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
let releases = [];
let picked = '';

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a GitHub token in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'GitHub took too long to answer';
    default:
      return err?.code ? `Could not reach GitHub (${err.code})` : 'Could not read GitHub’s answer';
  }
}

function size(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024 * 1024) return `${Math.max(Math.round(n / 1024), 1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Markdown and HTML reduced to readable plain lines. The result only ever goes to textContent. */
function plainLines(markdown) {
  const text = String(markdown ?? '')
    .slice(0, 6000)
    .replace(/<!--[\s\S]*?-->/gu, '')
    .replace(/<[^>]*>/gu, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/gu, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/gu, '$1')
    .replace(/\\([\\`*_[\]{}()#+\-.!>])/gu, '$1')
    .replace(/(\*\*|__|`)/gu, '');
  const lines = [];
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.trimEnd();
    if (line === '' && (lines.length === 0 || lines[lines.length - 1].text === '')) continue;
    const heading = /^\s*#{1,6}\s+(.*)$/u.exec(line);
    if (heading) lines.push({ text: heading[1], heading: true });
    else lines.push({ text: line.replace(/^(\s*)[-*+]\s+/u, '$1• ') });
  }
  return lines.slice(0, 120);
}

async function fetchRepo(repo) {
  const res = await dash.fetch(`https://api.github.com/repos/${repo}/releases?per_page=5`, {
    headers: {
      accept: 'application/vnd.github+json',
      authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
    },
    cache: 900,
  });
  if (!res.ok) return { repo, status: res.status, items: [] };
  /** @type {{ id: number, tag_name: string, name: string | null, body: string | null, prerelease: boolean, draft: boolean, published_at: string | null, assets: { name: string, size: number, download_count: number }[] }[]} */
  const items = await res.json();
  return {
    repo,
    items: items
      .filter((r) => !r.draft)
      .map((r) => ({ ...r, repo, key: `${repo}#${r.id}`, time: Date.parse(r.published_at ?? '') })),
  };
}

function drawLanes(groups) {
  const now = Date.now();
  lanes.replaceChildren(
    ...groups.flatMap((g) => {
      const name = document.createElement('span');
      name.className = 'lane-name';
      name.textContent = g.repo;
      name.dataset.dashPrivate = '';
      const lane = document.createElement('span');
      lane.className = 'lane';
      for (const r of g.items) {
        if (!(now - r.time <= SPAN)) continue;
        const dot = document.createElement('span');
        dot.className = `dot${r.prerelease ? ' pre' : ''}${r.key === picked ? ' on' : ''}`;
        dot.style.left = `${(100 - ((now - r.time) / SPAN) * 100).toFixed(2)}%`;
        dot.title = `${r.tag_name} · ${ago(r.time)}`;
        lane.append(dot);
      }
      return [name, lane];
    }),
  );
  const count = groups.reduce((n, g) => n + g.items.filter((r) => now - r.time <= SPAN).length, 0);
  lanes.setAttribute(
    'aria-label',
    `Release timeline, last 90 days: ${count} releases in ${groups.length} repositories`,
  );
}

function showDetail(release) {
  const tag = document.getElementById('tag');
  const meta = document.getElementById('meta');
  const notes = document.getElementById('notes');
  const files = document.getElementById('files');
  const filesTitle = document.getElementById('files-title');
  if (!release) {
    tag.textContent = '';
    meta.textContent = '';
    notes.replaceChildren();
    files.replaceChildren();
    filesTitle.hidden = true;
    return;
  }
  tag.textContent = String(release.tag_name ?? '');
  const title = String(release.name ?? '').trim();
  meta.textContent = [
    release.repo,
    title && title !== release.tag_name ? title : '',
    release.prerelease ? 'Pre-release' : '',
    Number.isFinite(release.time) ? dateFormat.format(release.time) : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const lines = plainLines(release.body);
  notes.replaceChildren(
    ...(lines.length ? lines : [{ text: 'No release notes.' }]).map((line) => {
      const div = document.createElement('div');
      if (line.heading) div.className = 'h';
      div.textContent = line.text;
      return div;
    }),
  );
  const assets = (release.assets ?? []).slice(0, 20);
  filesTitle.hidden = assets.length === 0;
  const total = assets.reduce((n, a) => n + (Number(a.download_count) || 0), 0);
  filesTitle.textContent = `Downloads · ${number.format(total)}`;
  const top = Math.max(...assets.map((a) => Number(a.download_count) || 0), 1);
  files.replaceChildren(
    ...assets.map((a) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'file';
      name.textContent = `${a.name ?? 'file'} · ${size(a.size)}`;
      const count = document.createElement('span');
      count.className = 'count';
      count.textContent = number.format(Number(a.download_count) || 0);
      const bar = document.createElement('span');
      bar.className = 'bar';
      bar.style.width = `${Math.max(((Number(a.download_count) || 0) / top) * 100, 1).toFixed(1)}%`;
      li.append(name, count, bar);
      return li;
    }),
  );
}

function render(groups) {
  if (!releases.some((r) => r.key === picked)) picked = releases[0]?.key ?? '';
  drawLanes(groups);
  list.replaceChildren(
    ...releases.map((r) => {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(r.key === picked));
      const t = document.createElement('span');
      t.className = 't';
      t.textContent = String(r.tag_name ?? '');
      if (r.prerelease) {
        const pre = document.createElement('span');
        pre.className = 'pre-mark';
        pre.textContent = 'pre';
        t.append(pre);
      }
      const a = document.createElement('span');
      a.className = 'a';
      a.textContent = ago(r.time);
      const repo = document.createElement('span');
      repo.className = 'r';
      repo.textContent = r.repo;
      repo.dataset.dashPrivate = '';
      button.append(t, a, repo);
      button.addEventListener('click', () => {
        picked = r.key;
        render(groups);
      });
      li.append(button);
      return li;
    }),
  );
  showDetail(releases.find((r) => r.key === picked));
}

async function load() {
  const repos = (Array.isArray(dash.props.repos) ? dash.props.repos : [])
    .map((r) => String(r).trim())
    .filter((r) => REPO.test(r))
    .slice(0, 5);
  const withPre = dash.props.prereleases !== false;
  if (repos.length === 0) {
    note.textContent = 'Add repositories as owner/repo in the pane settings';
    return;
  }
  try {
    const groups = await Promise.all(repos.map(fetchRepo));
    for (const g of groups) if (!withPre) g.items = g.items.filter((r) => !r.prerelease);
    releases = groups.flatMap((g) => g.items).sort((a, b) => (b.time || 0) - (a.time || 0));
    const failed = groups.filter((g) => g.status);
    note.textContent = failed
      .map((g) =>
        g.status === 404
          ? `${g.repo}: not found or no access`
          : `${g.repo}: GitHub answered ${g.status}${g.status === 401 ? ' — check the token' : ''}`,
      )
      .join(' · ');
    document.getElementById('title').textContent =
      `Releases · ${repos.length} ${repos.length === 1 ? 'repository' : 'repositories'}`;
    render(groups);
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(1800, load);
dash.onProps(load);
