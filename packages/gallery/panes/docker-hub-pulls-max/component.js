// Every hour: up to 5 public Docker Hub images and their 10 newest tags (keyless, cached an hour
// by the proxy). The first pull count seen and one count a day are kept in dash.storage.
const NAME = /^[a-z0-9]+(?:[._-][a-z0-9]+)*\/[a-z0-9]+(?:[._-][a-z0-9]+)*$/u;
const HUB = 'https://hub.docker.com/v2/repositories';
const MAX = 5;
const KEEP_DAYS = 30;

const picker = document.getElementById('picker');
const msg = document.getElementById('msg');
const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 2 });
const full = new Intl.NumberFormat();
const dayFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
let images = [];
let history = {};
let picked = '';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Bars in a 300 × 80 box; each item is { value, tone } with tone '', 'hi' or 'bad'. */
function barChart(svg, items, label) {
  const w = 300;
  const h = 80;
  const max = Math.max(...items.map((i) => i.value), 1);
  const step = w / Math.max(items.length, 1);
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-label', label);
  svg.replaceChildren(
    ...items.map((item, i) => {
      const bar = document.createElementNS(SVG_NS, 'rect');
      const height = Math.max((item.value / max) * (h - 4), item.value > 0 ? 2 : 1);
      bar.setAttribute('class', `bar ${item.tone}`.trim());
      bar.setAttribute('x', (i * step + step * 0.15).toFixed(1));
      bar.setAttribute('width', (step * 0.7).toFixed(1));
      bar.setAttribute('y', (h - height).toFixed(1));
      bar.setAttribute('height', height.toFixed(1));
      return bar;
    }),
  );
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

function ago(time) {
  if (!Number.isFinite(time)) return 'never';
  const min = Math.round((Date.now() - time) / 60000);
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function size(bytes) {
  const mb = bytes / 1e6;
  return mb >= 1000 ? `${(mb / 1000).toFixed(2)} GB` : `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
}

/** "nginx" is the official image library/nginx. */
function imageName(value) {
  const name = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/^docker\.io\//u, '');
  const path = name.includes('/') ? name : `library/${name}`;
  return NAME.test(path) ? path : null;
}

async function read(image) {
  try {
    const [repoRes, tagsRes] = await Promise.all([
      dash.fetch(`${HUB}/${image}/`, { cache: 3600 }),
      dash.fetch(`${HUB}/${image}/tags?page_size=10&ordering=last_updated`, { cache: 3600 }),
    ]);
    if (repoRes.status === 404) return { image, error: 'No such public image.' };
    if (!repoRes.ok) return { image, error: `Docker Hub answered ${repoRes.status}.` };
    const repo = /** @type {any} */ (await repoRes.json());
    const tags = tagsRes.ok ? /** @type {any} */ (await tagsRes.json()).results : [];
    return { image, repo, tags: (Array.isArray(tags) ? tags : []).filter(Boolean) };
  } catch (err) {
    dash.log('Docker Hub call failed:', err.code ?? err);
    return { image, error: `Could not reach Docker Hub (${String(err.code ?? 'bad answer')}).` };
  }
}

/** One point per day per image; the first count ever seen stays as the baseline. */
async function remember() {
  const day = new Date().toISOString().slice(0, 10);
  let changed = false;
  for (const i of images) {
    const pulls = Number(i.repo?.pull_count);
    if (!Number.isFinite(pulls) || pulls <= 0) continue;
    const h = history[i.image] ?? { first: { at: new Date().toISOString(), pulls }, points: [] };
    const points = (Array.isArray(h.points) ? h.points : []).filter(
      (p) => Array.isArray(p) && String(p[0]).slice(0, 10) !== day,
    );
    points.push([day, pulls]);
    history[i.image] = { first: h.first, points: points.slice(-KEEP_DAYS) };
    changed = true;
  }
  history = Object.fromEntries(
    Object.entries(history).filter(([key]) => images.some((i) => i.image === key)),
  );
  if (changed) await dash.storage.set('history', history);
}

function gainOf(i) {
  const h = history[i.image];
  const pulls = Number(i.repo?.pull_count) || 0;
  const first = Number(h?.first?.pulls);
  return Number.isFinite(first) && h
    ? { gained: Math.max(pulls - first, 0), since: Date.parse(h.first.at) }
    : null;
}

function renderDetail() {
  const i = images.find((x) => x.image === picked);
  if (!i) return;
  document.getElementById('name').textContent = i.image.replace(/^library\//u, '');
  if (i.error) {
    document.getElementById('about').textContent = i.error;
    return;
  }
  document.getElementById('about').textContent =
    `${String(i.repo.description || 'No description.')} · updated ${ago(Date.parse(i.repo.last_updated))}`;
  document.getElementById('pulls').textContent = compact.format(Number(i.repo.pull_count) || 0);
  document.getElementById('stars').textContent = full.format(Number(i.repo.star_count) || 0);
  const g = gainOf(i);
  document.getElementById('gain-label').textContent =
    g && Number.isFinite(g.since) ? `Since ${dayFormat.format(g.since)}` : 'Gained';
  document.getElementById('gain').textContent = g ? `+${compact.format(g.gained)}` : '–';

  const points = (history[i.image]?.points ?? []).filter((p) => Array.isArray(p));
  const daily = [];
  for (let k = 1; k < points.length; k += 1)
    daily.push(Math.max((Number(points[k][1]) || 0) - (Number(points[k - 1][1]) || 0), 0));
  const avg = daily.length > 0 ? daily.reduce((a, b) => a + b, 0) / daily.length : 0;
  document.getElementById('daily').textContent = daily.length > 0 ? compact.format(avg) : '–';
  document.getElementById('chart-label').textContent =
    daily.length > 0
      ? `Pulls per day, last ${daily.length} days`
      : 'Pulls per day: the chart fills in from tomorrow';
  barChart(
    document.getElementById('chart'),
    daily.map((v, k) => ({ value: v, tone: k === daily.length - 1 ? 'hi' : '' })),
    daily.length > 0
      ? `Pulls per day over ${daily.length} days, about ${compact.format(avg)} a day`
      : 'No daily counts yet',
  );

  const list = document.getElementById('tags');
  if (i.tags.length === 0) return list.replaceChildren(el('li', '', 'No tags.'));
  list.replaceChildren(
    ...i.tags.map((t) => {
      const li = el('li');
      li.append(el('span', 'dot'), el('span', 'name', String(t.name ?? '')));
      const bytes = Number(t.full_size);
      li.append(
        el(
          'span',
          'side',
          `${bytes > 0 ? size(bytes) : '?'} · ${ago(Date.parse(t.tag_last_pushed ?? t.last_updated))}`,
        ),
      );
      return li;
    }),
  );
}

function render() {
  if (!images.some((i) => i.image === picked)) picked = images[0]?.image ?? '';
  picker.replaceChildren(
    ...images.map((i) => {
      const li = el('li');
      const button = el('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(i.image === picked));
      const mark = el('span', 'dot');
      mark.dataset.tone = i.error ? 'bad' : 'ok';
      button.append(mark, el('span', 'name', i.image.replace(/^library\//u, '')));
      button.append(
        el('span', 'side', i.error ? 'Error' : compact.format(Number(i.repo.pull_count) || 0)),
      );
      const g = i.error ? null : gainOf(i);
      button.append(
        el(
          'span',
          'sub',
          i.error ??
            (g
              ? `+${compact.format(g.gained)} since first seen`
              : `★ ${full.format(Number(i.repo.star_count) || 0)}`),
        ),
      );
      button.addEventListener('click', () => {
        picked = i.image;
        render();
      });
      li.append(button);
      return li;
    }),
  );
  renderDetail();
}

async function load() {
  msg.hidden = true;
  const asked = (Array.isArray(dash.props.images) ? dash.props.images : []).map((s) => String(s));
  const names = [...new Set(asked.map(imageName).filter(Boolean))];
  const bad = asked.filter((s) => s.trim() && !imageName(s));
  const notes = [];
  if (bad.length > 0) notes.push(`Not an image name: ${bad.join(', ')}`);
  if (names.length > MAX) notes.push(`showing the first ${MAX}`);
  document.getElementById('note').textContent = notes.join(' · ');
  if (names.length === 0) return show('List images such as nginx or grafana/grafana in settings.');
  try {
    const stored = await dash.storage.get('history');
    history = stored && typeof stored === 'object' ? stored : {};
  } catch (err) {
    dash.log('storage read failed:', err.code ?? err);
  }
  images = await Promise.all(names.slice(0, MAX).map(read));
  render();
  try {
    await remember();
  } catch (err) {
    dash.log('storage write failed:', err.code ?? err);
  }
  render();
}

dash.refresh(3600, load);
dash.onProps(load);
