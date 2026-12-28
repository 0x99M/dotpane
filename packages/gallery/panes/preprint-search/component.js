// The newest preprints that match a search, from Europe PMC's keyless REST API (SRC:PPR covers
// bioRxiv, medRxiv, Research Square and other servers), once an hour.
const list = document.getElementById('list');
const count = document.getElementById('count');
const status = document.getElementById('status');

function ago(day) {
  const days = Math.floor((Date.now() - Date.parse(`${day.slice(0, 10)}T00:00:00Z`)) / 86400000);
  if (!Number.isFinite(days)) return '';
  if (days < 1) return 'today';
  if (days < 30) return `${days} d ago`;
  return days < 365 ? `${Math.round(days / 30)} mo ago` : `${Math.round(days / 365)} y ago`;
}

const plain = (s) =>
  String(s ?? '')
    .replace(/<[^>]*>/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();

function authors(s) {
  const names = plain(s).replace(/\.$/u, '').split(', ').filter(Boolean);
  return names.slice(0, 3).join(', ') + (names.length > 3 ? ' et al.' : '');
}

function failure(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'RATE_LIMITED') return 'Too many calls, retrying soon';
  if (code === 'QUOTA_EXCEEDED') return 'Monthly call limit used up';
  if (code === 'PROXY_TIMEOUT') return 'Europe PMC took too long';
  return code ? `Could not load (${code})` : 'Could not load';
}

function row(p) {
  const li = document.createElement('li');
  const title = document.createElement('button');
  title.type = 'button';
  title.className = 'title';
  title.textContent = plain(p.title);
  const id = String(p.id ?? '');
  title.addEventListener('click', () => {
    void dash.openLink(`https://europepmc.org/article/PPR/${encodeURIComponent(id)}`);
  });
  const age = document.createElement('span');
  age.className = 'age';
  age.textContent = ago(String(p.firstPublicationDate ?? ''));
  const meta = document.createElement('div');
  meta.className = 'meta';
  const server = plain(p.bookOrReportDetails?.publisher);
  if (server) {
    const badge = document.createElement('span');
    badge.className = 'server';
    badge.textContent = server;
    meta.append(badge);
  }
  meta.append(authors(p.authorString));
  li.append(title, age, meta);
  return li;
}

async function load() {
  const query =
    String(dash.props.query ?? '')
      .trim()
      .slice(0, 200) || 'single-cell sequencing';
  document.getElementById('query').textContent = query;
  const q = encodeURIComponent(`(${query}) AND SRC:PPR sort_date:y`);
  try {
    const res = await dash.fetch(
      `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${q}&format=json&pageSize=25&resultType=lite`,
      { cache: 3600 },
    );
    if (!res.ok) {
      status.textContent = `Europe PMC answered ${res.status}`;
      return;
    }
    /** @type {any} */
    const data = await res.json();
    const found = Array.isArray(data?.resultList?.result) ? data.resultList.result : [];
    const total = Number(data?.hitCount) || 0;
    count.textContent = `Preprints · ${total.toLocaleString()}`;
    const rows = found.filter((p) => p && p.title).map(row);
    if (rows.length === 0) {
      const li = document.createElement('li');
      li.className = 'meta';
      li.textContent = 'No preprints match these words.';
      list.replaceChildren(li);
    } else list.replaceChildren(...rows);
    status.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    status.textContent = failure(err);
  }
}

dash.refresh(3600, load);
dash.onProps(() => void load());
