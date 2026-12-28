// Lists the most downloaded Hugging Face models of an account (the token's own by default) every
// 15 minutes: downloads over the last 30 days, likes, task and when each last changed.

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
const AUTHOR = /^[\w.-]+$/u;
const HUB = 'https://huggingface.co';
const HEADERS = { authorization: 'Bearer {{secrets.HF_TOKEN}}' };
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min ago`;
  if (min < 1440) return `${String(Math.round(min / 60))} h ago`;
  const days = Math.round(min / 1440);
  return days < 60 ? `${String(days)} d ago` : `${String(Math.round(days / 30))} mo ago`;
}

function problem(status) {
  if (status === 401) return 'Hugging Face answered 401 — check the token';
  if (status === 404) return 'Hugging Face answered 404 — check the account name';
  if (status === 429) return 'Hugging Face answered 429 — too many calls, trying again later';
  return `Hugging Face answered ${String(status)}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a Hugging Face token in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'Hugging Face took too long to answer';
    default:
      return err?.code
        ? `Could not reach Hugging Face (${String(err.code)})`
        : 'Could not read Hugging Face’s answer';
  }
}

async function whoAmI() {
  const res = await dash.fetch(`${HUB}/api/whoami-v2`, { headers: HEADERS, cache: 3600 });
  if (!res.ok) throw new Error(problem(res.status));
  /** @type {any} */
  const me = await res.json();
  return String(me?.name ?? '');
}

function row(m, author) {
  const id = String(m.id ?? '');
  const li = document.createElement('li');
  const name = document.createElement('span');
  name.className = 'model';
  const a = document.createElement('a');
  a.href = `${HUB}/${id}`;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = id.startsWith(`${author}/`) ? id.slice(author.length + 1) : id;
  name.append(a);
  name.title = id;
  const dl = document.createElement('span');
  dl.className = 'num dl';
  dl.dataset.dashPrivate = '';
  dl.textContent = compact.format(Number(m.downloads) || 0);
  const likes = document.createElement('span');
  likes.className = 'num';
  likes.dataset.dashPrivate = '';
  likes.textContent = compact.format(Number(m.likes) || 0);
  const meta = document.createElement('span');
  meta.className = 'meta';
  if (m.private === true) {
    const p = document.createElement('span');
    p.className = 'private';
    p.textContent = 'Private';
    meta.append(p);
  }
  meta.append(
    [
      String(m.pipeline_tag ?? '').replace(/-/gu, ' '),
      m.lastModified ? `updated ${ago(Date.parse(m.lastModified))}` : '',
    ]
      .filter(Boolean)
      .join(' · '),
  );
  li.append(name, dl, likes, meta);
  return li;
}

async function load() {
  try {
    const set = String(dash.props.author ?? '').trim();
    const author = set || (await whoAmI());
    document.getElementById('author').textContent = author || 'Hugging Face models';
    if (!AUTHOR.test(author)) {
      note.textContent = 'Set the account name in the pane settings';
      return;
    }
    const q = [
      `author=${encodeURIComponent(author)}`,
      'sort=downloads',
      'direction=-1',
      'limit=20',
      ...['downloads', 'likes', 'pipeline_tag', 'lastModified', 'private'].map(
        (f) => `expand%5B%5D=${f}`,
      ),
    ].join('&');
    const res = await dash.fetch(`${HUB}/api/models?${q}`, { headers: HEADERS });
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {any} */
    const body = await res.json();
    const models = Array.isArray(body) ? body.filter((m) => m && m.id) : [];
    const downloads = models.reduce((s, m) => s + (Number(m.downloads) || 0), 0);
    const likes = models.reduce((s, m) => s + (Number(m.likes) || 0), 0);
    document.getElementById('totals').textContent = models.length
      ? `${compact.format(downloads)} downloads · ${compact.format(likes)} likes`
      : '';
    note.textContent = models.length === 0 ? 'No models on this account yet.' : '';
    list.replaceChildren(...models.map((m) => row(m, author)));
  } catch (err) {
    note.textContent = err instanceof Error && !('code' in err) ? err.message : failure(err);
  }
}

dash.refresh(900, load);
dash.onProps(load);
