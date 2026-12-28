// Watches the latest versions of a list of npm packages every hour (npm's public registry, no key,
// cached) and marks the ones released since you last pressed "Mark seen".

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const list = document.getElementById('list');
const note = document.getElementById('note');
const seenButton = /** @type {HTMLButtonElement} */ (document.getElementById('seen'));
const NAME = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/u;
const REGISTRY = 'https://registry.npmjs.org';

/** @type {{ name: string, version: string, date: number, description: string }[]} */
let rows = [];
/** @type {Record<string, string>} */
let seen = {};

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

/** The latest version of one package: from the registry search, or its /latest document. */
async function latest(name) {
  const res = await dash.fetch(`${REGISTRY}/-/v1/search?text=${encodeURIComponent(name)}&size=5`, {
    cache: 3600,
  });
  if (res.ok) {
    /** @type {any} */
    const body = await res.json();
    const hit = (body?.objects ?? []).find((o) => o?.package?.name === name)?.package;
    if (hit?.version)
      return {
        name,
        version: String(hit.version),
        date: Date.parse(hit.date),
        description: String(hit.description ?? ''),
      };
  }
  const doc = await dash.fetch(`${REGISTRY}/${name.replace('/', '%2F')}/latest`, { cache: 3600 });
  if (!doc.ok) return null;
  /** @type {any} */
  const body = await doc.json();
  return body?.version
    ? {
        name,
        version: String(body.version),
        date: NaN,
        description: String(body.description ?? ''),
      }
    : null;
}

function render() {
  const fresh = rows.filter((r) => seen[r.name] !== r.version);
  seenButton.hidden = fresh.length === 0;
  list.replaceChildren(
    ...rows.map((r) => {
      const isNew = seen[r.name] !== r.version;
      const li = document.createElement('li');
      if (isNew) li.className = 'fresh';
      const pkg = document.createElement('span');
      pkg.className = 'pkg';
      const a = document.createElement('a');
      a.href = `https://www.npmjs.com/package/${r.name}`;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = r.name;
      pkg.append(a);
      if (isNew) {
        const chip = document.createElement('span');
        chip.className = 'new';
        chip.textContent = 'New';
        chip.title = `was ${seen[r.name] ?? 'not seen'}`;
        pkg.append(chip);
      }
      const version = document.createElement('span');
      version.className = 'version';
      version.textContent = r.version;
      const desc = document.createElement('span');
      desc.className = 'desc';
      desc.textContent = r.description;
      desc.title = r.description;
      const age = document.createElement('span');
      age.className = 'age';
      age.textContent = ago(r.date);
      li.append(pkg, version, desc, age);
      return li;
    }),
  );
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
    /** @type {any} */
    const stored = await dash.storage.get('seen').catch(() => undefined);
    seen = stored && typeof stored === 'object' ? stored : {};
    const found = await Promise.all(names.map((n) => latest(n).catch(() => null)));
    rows = found
      .filter((r) => r !== null)
      .sort(
        (a, b) => (Number.isFinite(b.date) ? b.date : 0) - (Number.isFinite(a.date) ? a.date : 0),
      );
    const firstTime = stored === undefined;
    /** @type {Record<string, string>} */
    const next = {};
    for (const r of rows) next[r.name] = firstTime || !(r.name in seen) ? r.version : seen[r.name];
    if (JSON.stringify(next) !== JSON.stringify(seen)) {
      seen = next;
      await dash.storage.set('seen', seen).catch(() => undefined);
    }
    const missing = names.filter((n) => !rows.some((r) => r.name === n));
    note.textContent = missing.length ? `Not found on npm: ${missing.join(', ')}` : '';
    render();
  } catch (err) {
    note.textContent = failure(err);
  }
}

seenButton.addEventListener('click', () => {
  seen = Object.fromEntries(rows.map((r) => [r.name, r.version]));
  dash.storage.set('seen', seen).catch(() => undefined);
  render();
});

dash.refresh(3600, load);
dash.onProps(load);
