// Compares installs of several Homebrew formulae and casks over 30, 90 or 365 days, with trends and
// details of the one picked, from formulae.brew.sh. Analytics change daily; it asks every 6 hours.
const NAME = /^[a-z0-9][a-z0-9@+._-]{0,99}$/iu;
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('en');
const note = document.getElementById('note');

/** @type {{ key: string, name: string, cask: boolean, body: any, error: string }[]} */
let items = [];
let picked = '';
let period = '30d';

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'Homebrew took too long to answer';
    default:
      return err?.code
        ? `Could not reach Homebrew (${err.code})`
        : 'Could not read Homebrew’s answer';
  }
}

function sum(p) {
  if (!p || typeof p !== 'object') return NaN;
  return Object.values(p).reduce((a, b) => a + (Number(b) || 0), 0);
}

const installs = (item, p) => sum(item.body?.analytics?.install?.[p]);

async function loadOne(key) {
  const cask = key.toLowerCase().startsWith('cask:');
  const name = cask ? key.slice(5).trim() : key;
  const item = { key, name, cask, body: null, error: '' };
  if (!NAME.test(name)) return { ...item, error: 'not a valid name' };
  try {
    const res = await dash.fetch(
      `https://formulae.brew.sh/api/${cask ? 'cask' : 'formula'}/${encodeURIComponent(name)}.json`,
      { cache: 3600 },
    );
    if (res.status === 404) item.error = `no such ${cask ? 'cask' : 'formula'}`;
    else if (!res.ok) item.error = `answered ${res.status}`;
    else item.body = await res.json();
  } catch (err) {
    item.error = failure(err);
  }
  return item;
}

function drawRows() {
  for (const b of document.querySelectorAll('[data-period]'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-period') === period));
  const values = items.map((i) => installs(i, period));
  const high = Math.max(...values.filter(Number.isFinite), 1);
  const best = values.indexOf(Math.max(...values.map((v) => (Number.isFinite(v) ? v : -1))));
  document.getElementById('rows').replaceChildren(
    ...items.map((item, at) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = at === best && Number.isFinite(values[at]) ? 'row top' : 'row';
      b.setAttribute('aria-pressed', String(item.key === picked));
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = item.name;
      name.title = item.name;
      if (item.cask) {
        const k = document.createElement('span');
        k.className = 'kind';
        k.textContent = 'cask';
        name.append(k);
      }
      const track = document.createElement('span');
      track.className = 'track';
      const fill = document.createElement('span');
      fill.className = 'fill';
      const v = values[at];
      fill.style.width = `${Math.max(((Number.isFinite(v) ? v : 0) / high) * 100, 0.5).toFixed(1)}%`;
      track.append(fill);
      const num = document.createElement('span');
      num.className = 'num';
      num.textContent = Number.isFinite(v) ? compact.format(v) : '–';
      num.title = Number.isFinite(v) ? full.format(v) : '';
      const trend = document.createElement('span');
      trend.className = 'trend';
      const d30 = installs(item, '30d');
      const d365 = installs(item, '365d');
      if (item.error) {
        trend.className = 'trend muted';
        trend.textContent = item.error;
        trend.title = item.error;
      } else if (d365 > 0 && Number.isFinite(d30)) {
        const pct = Math.round((d30 / 30 / (d365 / 365) - 1) * 100);
        trend.className = `trend ${pct >= 0 ? 'up' : 'down'}`;
        trend.textContent = `${pct >= 0 ? '↑' : '↓'} ${Math.abs(pct)}%`;
        trend.title = 'Last 30 days’ daily rate against the 365-day daily rate';
      }
      b.append(name, track, num, trend);
      b.addEventListener('click', () => {
        picked = item.key;
        drawRows();
        drawDetail();
      });
      li.append(b);
      return li;
    }),
  );
}

function fact(label, value) {
  const div = document.createElement('div');
  const dt = document.createElement('dt');
  dt.textContent = label;
  const dd = document.createElement('dd');
  if (value instanceof Node) dd.append(value);
  else dd.textContent = value;
  if (typeof value === 'string') dd.title = value;
  div.append(dt, dd);
  return div;
}

function drawDetail() {
  const item = items.find((i) => i.key === picked);
  const facts = document.getElementById('facts');
  document.getElementById('pick').textContent = item ? item.name : 'Pick a row';
  const desc = document.getElementById('desc');
  if (!item?.body) {
    desc.textContent = item?.error ?? '';
    facts.replaceChildren();
    return;
  }
  const body = item.body;
  desc.textContent = String(body.desc ?? '');
  desc.title = desc.textContent;
  const list = [];
  const version = item.cask ? body.version : body.versions?.stable;
  if (version) list.push(fact('Version', String(version)));
  if (body.deprecated || body.disabled)
    list.push(fact('Status', body.disabled ? 'Disabled' : 'Deprecated'));
  if (!item.cask) {
    if (body.license) list.push(fact('License', String(body.license)));
    list.push(fact('Dependencies', String((body.dependencies ?? []).length)));
    const asked = sum(body.analytics?.install_on_request?.['30d']);
    const all = installs(item, '30d');
    if (all > 0 && Number.isFinite(asked))
      list.push(fact('Asked for directly', `${Math.round((asked / all) * 100)}%`));
    list.push(
      fact('Build errors, 30 d', full.format(sum(body.analytics?.build_error?.['30d']) || 0)),
    );
  }
  for (const p of ['30d', '90d', '365d']) {
    const n = installs(item, p);
    if (Number.isFinite(n)) list.push(fact(`${p.replace('d', '')} days`, full.format(n)));
  }
  const host = URL.canParse(String(body.homepage ?? '')) ? new URL(body.homepage) : null;
  if (host?.protocol === 'https:') {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = host.hostname;
    b.addEventListener('click', () => void dash.openLink(body.homepage));
    list.push(fact('Homepage', b));
  }
  facts.replaceChildren(...list);
}

for (const b of document.querySelectorAll('[data-period]'))
  b.addEventListener('click', () => {
    period = b.getAttribute('data-period') ?? '30d';
    drawRows();
  });

async function load() {
  const keys = (Array.isArray(dash.props.names) ? dash.props.names : [])
    .map((n) => String(n).trim())
    .filter(Boolean);
  const wanted = [...new Set(keys)].slice(0, 10);
  if (wanted.length === 0) {
    items = [];
    drawRows();
    drawDetail();
    note.textContent = 'Add formula or cask names in the pane settings';
    return;
  }
  items = await Promise.all(wanted.map(loadOne));
  if (!items.some((i) => i.key === picked)) picked = (items.find((i) => i.body) ?? items[0]).key;
  note.textContent = items.every((i) => i.error) ? `Homebrew: ${items[0].error}` : '';
  drawRows();
  drawDetail();
}

dash.refresh(21_600, load);
dash.onProps(load);
