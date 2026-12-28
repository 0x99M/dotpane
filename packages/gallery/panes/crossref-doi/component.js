// Looks up a DOI in Crossref's keyless REST API and shows the work's title, authors, venue, date
// and counts. The last DOI looked up is kept in storage; the record refreshes every 6 hours.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const input = /** @type {HTMLInputElement} */ ($('doi'));
const status = $('status');

let current = '';

/** A bare DOI from a DOI, a doi: prefix or a doi.org link, or '' if it isn't one. */
function clean(value) {
  const doi = String(value ?? '')
    .trim()
    .replace(/^(https?:\/\/)?(dx\.)?doi\.org\//iu, '')
    .replace(/^doi:\s*/iu, '');
  return /^10\.\d{4,9}\/\S+$/u.test(doi) ? doi.slice(0, 200) : '';
}

const path = (doi) => doi.split('/').map(encodeURIComponent).join('/');
const plain = (s) =>
  String(s ?? '')
    .replace(/<[^>]*>/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();

function failure(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'RATE_LIMITED') return 'Too many calls, try again in a minute';
  if (code === 'QUOTA_EXCEEDED') return 'Monthly call limit used up';
  if (code === 'PROXY_TIMEOUT') return 'Crossref took too long';
  return code ? `Could not load (${code})` : 'Could not load';
}

function dateOf(w) {
  const parts = (w.published ?? w.issued)?.['date-parts']?.[0];
  if (!Array.isArray(parts) || !Number.isFinite(Number(parts[0]))) return { year: '–', full: '' };
  const [y, m, d] = parts.map(Number);
  if (!m) return { year: String(y), full: String(y) };
  const date = new Date(Date.UTC(y, m - 1, d || 1));
  return {
    year: String(y),
    full: date.toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      ...(d ? { day: 'numeric' } : {}),
      timeZone: 'UTC',
    }),
  };
}

function show(w) {
  const kind = String(w.type ?? '').replace(/-/gu, ' ');
  $('kind').textContent = kind;
  $('title').textContent = plain(w.title?.[0]) || 'Untitled';
  const people = (Array.isArray(w.author) ? w.author : []).map((a) =>
    plain([a.given, a.family].filter(Boolean).join(' ') || a.name),
  );
  $('authors').textContent = people.length
    ? people.slice(0, 8).join(', ') + (people.length > 8 ? ` and ${people.length - 8} more` : '')
    : 'No authors listed';
  const when = dateOf(w);
  const venue = plain(w['container-title']?.[0]);
  const vol = [
    w.volume ? `vol. ${plain(w.volume)}` : '',
    w.issue ? `no. ${plain(w.issue)}` : '',
    w.page ? `pp. ${plain(w.page)}` : '',
  ]
    .filter(Boolean)
    .join(', ');
  $('venue').textContent = [venue, vol, when.full].filter(Boolean).join(' · ');
  $('cited').textContent = (Number(w['is-referenced-by-count']) || 0).toLocaleString();
  $('refs').textContent = (
    Number(w['references-count'] ?? w['reference-count']) || 0
  ).toLocaleString();
  $('year').textContent = when.year;
  $('publisher').textContent = plain(w.publisher);
  $('work').hidden = false;
}

async function lookup(doi, quiet = false) {
  if (!doi) {
    status.textContent = 'That does not look like a DOI (10.xxxx/…).';
    return;
  }
  current = doi;
  input.value = doi;
  if (!quiet) status.textContent = 'Looking up…';
  try {
    const res = await dash.fetch(`https://api.crossref.org/works/${path(doi)}`, { cache: 3600 });
    if (res.status === 404) {
      status.textContent =
        'Crossref has no record of this DOI (it may be registered elsewhere, such as DataCite).';
      $('work').hidden = true;
      return;
    }
    if (!res.ok) {
      status.textContent = `Crossref answered ${res.status}`;
      return;
    }
    /** @type {any} */
    const data = await res.json();
    if (!data?.message) {
      status.textContent = 'Crossref sent something unexpected';
      return;
    }
    show(data.message);
    status.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    status.textContent = failure(err);
  }
}

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const doi = clean(input.value);
  void lookup(doi);
  if (doi)
    dash.storage
      .set('doi', doi)
      .catch((err) => dash.log('could not keep the DOI:', err.code ?? err));
});

$('open').addEventListener('click', () => {
  if (current) void dash.openLink(`https://doi.org/${path(current)}`);
});

async function start() {
  let doi = clean(dash.props.doi) || '10.1038/nature12373';
  try {
    const kept = clean(await dash.storage.get('doi'));
    if (kept) doi = kept;
  } catch (err) {
    dash.log('storage unavailable:', err.code ?? err);
  }
  current = doi;
  dash.refresh(21600, () => lookup(current, true));
}

dash.onProps((props) => {
  const doi = clean(props.doi);
  if (doi) {
    void lookup(doi);
    dash.storage.remove('doi').catch(() => undefined);
  }
});
void start();
