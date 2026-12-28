// Lists the New York Times top stories for one section every 15 minutes, through the Top
// Stories API with your own key (NYT allows 500 calls a day per key; this uses 96).

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const list = document.getElementById('list');
const status = document.getElementById('status');
const updated = document.getElementById('updated');
const sectionLabel = document.getElementById('section');
const SECTION = /^[a-z]{2,20}(?:[-/][a-z]{2,20})?$/u;

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function link(el, href) {
  try {
    const u = new URL(String(href));
    if (u.protocol !== 'https:') return false;
    el.href = u.href;
    el.target = '_blank';
    el.rel = 'noopener noreferrer';
    return true;
  } catch {
    return false;
  }
}

function failure(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your NYT API key in the pane settings.';
  if (code === 'RATE_LIMITED') return 'Too many calls right now. Trying again soon.';
  if (code === 'QUOTA_EXCEEDED') return 'This month’s call limit is used up.';
  if (code === 'PROXY_TIMEOUT') return 'The NYT took too long to answer.';
  return code ? `Could not reach the NYT (${code}).` : 'Could not reach the NYT.';
}

function answered(status_) {
  if (status_ === 401) return 'NYT answered 401 — check the API key.';
  if (status_ === 429) return 'NYT rate limit reached (500 calls a day per key).';
  return `NYT answered ${status_}. Trying again later.`;
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function row(story) {
  const li = document.createElement('li');
  const kicker = text(story.kicker) || text(story.subsection) || text(story.section);
  if (kicker) {
    const k = document.createElement('span');
    k.className = 'kicker';
    k.textContent = kicker;
    li.append(k);
  }
  const title = document.createElement('a');
  title.className = 'title';
  title.textContent = text(story.title);
  link(title, story.url);
  li.append(title);
  if (text(story.abstract)) {
    const abstract = document.createElement('p');
    abstract.className = 'abstract';
    abstract.style.margin = '0';
    abstract.textContent = text(story.abstract);
    li.append(abstract);
  }
  const meta = document.createElement('div');
  meta.className = 'meta';
  const when = Date.parse(text(story.published_date));
  meta.textContent = [text(story.byline), Number.isFinite(when) ? ago(when) : '']
    .filter(Boolean)
    .join(' · ');
  li.append(meta);
  return li;
}

async function load() {
  const section = SECTION.test(String(dash.props.section)) ? String(dash.props.section) : 'home';
  sectionLabel.textContent = section.charAt(0).toUpperCase() + section.slice(1).replace('/', ' ');
  try {
    const res = await dash.fetch(
      `https://api.nytimes.com/svc/topstories/v2/${section}.json?api-key={{secrets.NYT_API_KEY}}`,
      { cache: 600 },
    );
    if (!res.ok) {
      status.textContent = answered(res.status);
      return;
    }
    const body = /** @type {any} */ (await res.json());
    const stories = (Array.isArray(body?.results) ? body.results : []).filter(
      (s) => s && text(s.title),
    );
    list.replaceChildren(...stories.slice(0, 30).map(row));
    status.textContent = stories.length ? '' : 'No stories in this section right now.';
    updated.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    status.textContent = failure(err);
  }
}

dash.refresh(900, load);
dash.onProps(load);
