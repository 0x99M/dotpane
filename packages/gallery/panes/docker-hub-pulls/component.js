// Reads a public image from Docker Hub's API every hour (keyless, cached an hour by the proxy)
// and shows its pull count, stars and when it was last updated.
const NAME = /^[a-z0-9]+(?:[._-][a-z0-9]+)*\/[a-z0-9]+(?:[._-][a-z0-9]+)*$/u;
const msg = document.getElementById('msg');
const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 2 });
const full = new Intl.NumberFormat();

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

/** "nginx" is the official image library/nginx. */
function imageName(prop) {
  const name = String(prop ?? '')
    .trim()
    .toLowerCase()
    .replace(/^docker\.io\//u, '');
  const path = name.includes('/') ? name : `library/${name}`;
  return NAME.test(path) ? path : null;
}

async function load() {
  msg.hidden = true;
  const image = imageName(dash.props.image);
  if (!image) return show('Type an image such as nginx or grafana/grafana in settings.');
  document.getElementById('image').textContent = image.replace(/^library\//u, '');
  document.getElementById('official').textContent = image.startsWith('library/')
    ? 'Official image'
    : '';
  try {
    const res = await dash.fetch(`https://hub.docker.com/v2/repositories/${image}/`, {
      cache: 3600,
    });
    if (res.status === 404) return show(`Docker Hub has no public image ${image}.`);
    if (!res.ok) return show(`Docker Hub answered ${res.status}. Trying again later.`);
    const repo = /** @type {any} */ (await res.json());
    const pulls = Number(repo.pull_count) || 0;
    const big = document.getElementById('pulls');
    big.textContent = compact.format(pulls);
    big.title = full.format(pulls);
    document.getElementById('meta').textContent =
      `★ ${full.format(Number(repo.star_count) || 0)} · updated ${ago(Date.parse(repo.last_updated))}`;
    document.getElementById('about').textContent = String(repo.description || 'No description.');
  } catch (err) {
    dash.log('Docker Hub call failed:', err.code ?? err);
    show(`Could not reach Docker Hub (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.refresh(3600, load);
dash.onProps(load);
