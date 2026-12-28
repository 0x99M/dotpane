// Shows what happened on today's date in history: Wikipedia's selected anniversaries from its
// public REST feed, read once an hour (the list only changes once a day). No key is needed.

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
const count = document.getElementById('count');
const day = document.getElementById('day');

/** Sets an https link that opens in a new tab; anything else stays plain text. */
function link(el, url) {
  try {
    const u = new URL(String(url));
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
  if (code === 'RATE_LIMITED') return 'Too many calls right now. Trying again soon.';
  if (code === 'QUOTA_EXCEEDED') return 'This month’s call limit is used up.';
  if (code === 'PROXY_TIMEOUT') return 'Wikipedia took too long to answer.';
  return code ? `Could not reach Wikipedia (${code}).` : 'Could not reach Wikipedia.';
}

function row(event) {
  const li = document.createElement('li');
  const year = document.createElement('span');
  year.className = 'year';
  year.textContent = Number.isInteger(event.year) ? String(event.year) : '';
  const text = document.createElement('p');
  text.className = 'text';
  // The pane shows no pictures, so drop the main page's picture notes.
  text.textContent = event.text.replace(/\s*\((?:pictured|shown)\)/gu, '');
  li.append(year, text);
  const page = Array.isArray(event.pages) ? event.pages[0] : undefined;
  const title = page?.titles?.normalized;
  const read = document.createElement('a');
  read.className = 'read';
  if (typeof title === 'string' && link(read, page.content_urls?.desktop?.page)) {
    read.textContent = `Read: ${title}`;
    li.append(read);
  }
  return li;
}

async function load() {
  const now = new Date();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  day.textContent = `On this day · ${now.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}`;
  try {
    const res = await dash.fetch(
      `https://en.wikipedia.org/api/rest_v1/feed/onthisday/selected/${mm}/${dd}`,
      { cache: 3600 },
    );
    if (!res.ok) {
      status.textContent = `Wikipedia answered ${res.status}. Trying again later.`;
      return;
    }
    const body = /** @type {any} */ (await res.json());
    const events = (Array.isArray(body?.selected) ? body.selected : [])
      .filter((e) => e && typeof e.text === 'string')
      .sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0));
    list.replaceChildren(...events.map(row));
    count.textContent = `${events.length} events`;
    status.textContent = events.length ? '' : 'Nothing listed for today.';
  } catch (err) {
    status.textContent = failure(err);
  }
}

link(
  document.getElementById('credit'),
  'https://en.wikipedia.org/wiki/Wikipedia:Selected_anniversaries',
);
dash.refresh(3600, load);
dash.onProps(load);
